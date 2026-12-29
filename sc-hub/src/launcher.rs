mod instance;
#[cfg(any(windows, target_os = "macos"))]
mod tray;
mod update;
mod view;

pub(crate) use instance::Instance;
use std::sync::mpsc;
use std::time::Instant;
use std::{
    fs,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

use eframe::egui;
use tokio::sync::oneshot;

pub struct ServiceState {
    control_url: Mutex<Option<String>>,
    done: AtomicBool,
    error: Mutex<Option<String>>,
}

impl ServiceState {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            control_url: Mutex::new(None),
            done: AtomicBool::new(false),
            error: Mutex::new(None),
        })
    }

    pub fn set_control_url(&self, url: String) {
        if let Ok(mut current) = self.control_url.lock() {
            *current = Some(url);
        }
    }

    pub fn finish(&self, error: Option<String>) {
        if let Ok(mut current) = self.error.lock() {
            *current = error;
        }
        self.done.store(true, Ordering::Release);
    }
}

const WIDTH: f32 = 480.;
const HEIGHT: f32 = 262.;

// The tray callback and the window share one stop signal. Taking the sender
// also marks subsequent close events as a real exit, even during cleanup.
struct Shutdown(Mutex<Option<oneshot::Sender<()>>>);

impl Shutdown {
    fn new(stop: oneshot::Sender<()>) -> Self {
        Self(Mutex::new(Some(stop)))
    }

    fn request(&self) {
        let stop = self.0.lock().unwrap().take();
        if let Some(stop) = stop {
            let _ = stop.send(());
        }
    }

    fn requested(&self) -> bool {
        self.0.lock().unwrap().is_none()
    }
}

pub fn run(
    state: Arc<ServiceState>,
    stop: oneshot::Sender<()>,
    instance: Instance,
) -> eframe::Result<()> {
    let icon = eframe::icon_data::from_png_bytes(include_bytes!("../icons/sc-hub.png"))
        .expect("invalid SC Hub icon");
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_icon(icon.clone())
            .with_inner_size([WIDTH, HEIGHT])
            .with_resizable(false)
            .with_maximize_button(false),
        ..Default::default()
    };
    eframe::run_native(
        "SC Hub",
        options,
        Box::new(move |creation| {
            let ctx = &creation.egui_ctx;
            ctx.set_visuals(egui::Visuals::dark());
            let localized = install_cjk_font(ctx);
            let version = update::current()
                .map(|v| format!("v{v}"))
                .unwrap_or_else(|| if localized { "开发版" } else { "Dev" }.into());
            let logo = ctx.load_texture(
                "sc-hub",
                egui::ColorImage::from_rgba_unmultiplied(
                    [icon.width as usize, icon.height as usize],
                    &icon.rgba,
                ),
                egui::TextureOptions::LINEAR,
            );
            let shutdown = Arc::new(Shutdown::new(stop));
            #[cfg(any(windows, target_os = "macos"))]
            let tray = tray::create(
                localized,
                &version,
                &icon,
                creation,
                Arc::downgrade(&shutdown),
            )
            .map_err(|e| eprintln!("托盘启动失败，保留窗口退出入口：{e}"))
            .ok();
            Ok(Box::new(LauncherApp {
                state,
                shutdown,
                localized,
                version,
                logo,
                instance,
                #[cfg(any(windows, target_os = "macos"))]
                tray,
                hidden: false,
                check: UpdateState::Checking {
                    rx: update::start(ctx.clone()),
                    manual: false,
                },
                next_wake: Instant::now(),
            }))
        }),
    )
}

enum Action {
    Show,
    Open,
    Update,
    Quit,
    Dismiss,
    Close,
}
enum UpdateState {
    Idle,
    Checking {
        rx: mpsc::Receiver<Option<update::Check>>,
        manual: bool,
    },
    Ready(update::Check),
    Failed,
}

impl UpdateState {
    fn finished(
        result: Option<update::Check>,
        manual: bool,
        current: Option<semver::Version>,
    ) -> Self {
        match result {
            Some(info) if manual || current.is_some_and(|v| v < info.release.version) => {
                Self::Ready(info)
            }
            None if manual => Self::Failed,
            _ => Self::Idle,
        }
    }
}

fn expand_updates(ctx: &egui::Context) {
    ctx.send_viewport_cmd(egui::ViewportCommand::InnerSize(egui::vec2(
        WIDTH,
        HEIGHT + 250.,
    )));
}

struct LauncherApp {
    state: Arc<ServiceState>,
    shutdown: Arc<Shutdown>,
    localized: bool,
    version: String,
    logo: egui::TextureHandle,
    instance: Instance,
    #[cfg(any(windows, target_os = "macos"))]
    tray: Option<tray::Tray>,
    hidden: bool,
    check: UpdateState,
    next_wake: Instant,
}

#[cfg(target_os = "macos")]
fn mac_app() -> objc2::rc::Retained<objc2_app_kit::NSApplication> {
    let main = objc2::MainThreadMarker::new().expect("AppKit runs on the main thread");
    objc2_app_kit::NSApplication::sharedApplication(main)
}

impl LauncherApp {
    fn has_tray(&self) -> bool {
        #[cfg(any(windows, target_os = "macos"))]
        {
            self.tray.is_some()
        }
        #[cfg(not(any(windows, target_os = "macos")))]
        {
            false
        }
    }

    fn show(&mut self, ctx: &egui::Context) {
        #[cfg(target_os = "macos")]
        mac_app().unhide(None);
        self.hidden = false;
        ctx.send_viewport_cmd(egui::ViewportCommand::Visible(true));
        ctx.send_viewport_cmd(egui::ViewportCommand::Minimized(false));
        ctx.send_viewport_cmd(egui::ViewportCommand::Focus);
    }

    fn handle(&mut self, action: Action, ctx: &egui::Context, url: Option<&str>) {
        if self.shutdown.requested() {
            return;
        }
        match action {
            Action::Show => self.show(ctx),
            Action::Open => {
                if let Some(url) = url {
                    crate::service::open_control_page(url);
                } else {
                    self.show(ctx);
                }
            }
            Action::Update => {
                self.show(ctx);
                if let UpdateState::Checking { manual, .. } = &mut self.check {
                    // Reuse the startup request if the user asks before it finishes.
                    *manual = true;
                } else {
                    self.check = UpdateState::Checking {
                        rx: update::start(ctx.clone()),
                        manual: true,
                    };
                }
                expand_updates(ctx);
            }
            Action::Close => ctx.send_viewport_cmd(egui::ViewportCommand::Close),
            Action::Dismiss => {
                self.check = UpdateState::Idle;
                ctx.send_viewport_cmd(egui::ViewportCommand::InnerSize(egui::vec2(WIDTH, HEIGHT)));
            }
            Action::Quit => {
                self.shutdown.request();
                ctx.request_repaint();
            }
        }
    }
}

impl eframe::App for LauncherApp {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        let done = self.state.done.load(Ordering::Acquire);
        let exiting = self.shutdown.requested();
        let url = self.state.control_url.lock().ok().and_then(|v| v.clone());
        let error = self.state.error.lock().ok().and_then(|v| v.clone());
        // Backend shutdown (including Ctrl+C) must never be intercepted as hide.
        if done && (exiting || error.is_none()) {
            ctx.send_viewport_cmd(egui::ViewportCommand::Close);
            return;
        }
        // Dock activation unhides the app without sending a tray action.
        #[cfg(target_os = "macos")]
        if self.hidden && !mac_app().isHidden() {
            self.hidden = false;
        }
        if done && self.hidden {
            self.show(ctx);
        }
        if self.has_tray() && !done && !exiting && ctx.input(|i| i.viewport().close_requested()) {
            ctx.send_viewport_cmd(egui::ViewportCommand::CancelClose);
            // Keep the window in AppKit's window list so the Dock can restore it.
            #[cfg(target_os = "macos")]
            mac_app().hide(None);
            #[cfg(not(target_os = "macos"))]
            ctx.send_viewport_cmd(egui::ViewportCommand::Visible(false));
            self.hidden = true;
        }
        if Instant::now() >= self.next_wake {
            self.next_wake = Instant::now() + Duration::from_millis(500);
            if self.instance.take_wake() {
                self.handle(Action::Show, ctx, None);
            }
        }
        #[cfg(any(windows, target_os = "macos"))]
        while let Some(action) = self.tray.as_ref().and_then(tray::Tray::next_action) {
            self.handle(action, ctx, url.as_deref());
        }
        if let UpdateState::Checking { rx, manual } = &self.check {
            if let Ok(result) = rx.try_recv().or_else(|error| match error {
                mpsc::TryRecvError::Disconnected => Ok(None),
                other => Err(other),
            }) {
                let next = UpdateState::finished(result, *manual, update::current());
                if !manual && matches!(next, UpdateState::Ready(_)) {
                    expand_updates(ctx);
                }
                self.check = next;
            }
        }
        if !self.hidden {
            if let Some(action) = self.draw(ctx, url.as_deref(), error.as_deref()) {
                self.handle(action, ctx, url.as_deref());
            }
        }
        ctx.request_repaint_after(Duration::from_millis(if exiting { 60 } else { 250 }));
    }
}

impl Drop for LauncherApp {
    fn drop(&mut self) {
        self.shutdown.request();
    }
}
fn install_cjk_font(ctx: &egui::Context) -> bool {
    let candidates = [
        r"C:\Windows\Fonts\msyh.ttc",
        r"C:\Windows\Fonts\msyh.ttf",
        r"C:\Windows\Fonts\simhei.ttf",
        "/System/Library/Fonts/Hiragino Sans GB.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/System/Library/Fonts/PingFang.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
    ];
    for path in candidates {
        let Ok(bytes) = fs::read(path) else {
            continue;
        };
        let mut fonts = egui::FontDefinitions::default();
        fonts.font_data.insert(
            "system_cjk".into(),
            Arc::new(egui::FontData::from_owned(bytes)),
        );
        // Use the same metrics for Latin and Chinese text on mixed lines.
        if let Some(entries) = fonts.families.get_mut(&egui::FontFamily::Proportional) {
            entries.insert(0, "system_cjk".into());
        }
        ctx.set_fonts(fonts);
        return true;
    }
    false
}

#[cfg(test)]
mod startup_tests {
    use super::*;
    use semver::Version;

    #[test]
    fn automatic_checks_only_show_known_upgrades() {
        let result = || {
            Some(update::Check {
                release: update::Release {
                    version: Version::new(1, 1, 0),
                    notes: String::new(),
                },
                cnb: false,
                github: true,
            })
        };
        let current = Some(Version::new(1, 1, 0));
        for installed in [None, current.clone(), Some(Version::new(1, 2, 0))] {
            assert!(matches!(
                UpdateState::finished(result(), false, installed),
                UpdateState::Idle
            ));
        }
        assert!(matches!(
            UpdateState::finished(result(), false, Some(Version::new(1, 0, 0))),
            UpdateState::Ready(_)
        ));
        assert!(matches!(
            UpdateState::finished(None, false, current.clone()),
            UpdateState::Idle
        ));
        assert!(matches!(
            UpdateState::finished(result(), true, current),
            UpdateState::Ready(_)
        ));
        assert!(matches!(
            UpdateState::finished(None, true, None),
            UpdateState::Failed
        ));
    }
}
