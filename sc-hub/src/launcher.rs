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

pub fn run(state: Arc<ServiceState>, stop: oneshot::Sender<()>) -> eframe::Result<()> {
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_icon(
                eframe::icon_data::from_png_bytes(include_bytes!("../icons/sc-hub.png"))
                    .expect("invalid SC Hub icon"),
            )
            .with_inner_size([420.0, 180.0])
            .with_resizable(false),
        ..Default::default()
    };
    eframe::run_native(
        "SC Hub",
        options,
        Box::new(move |creation| {
            let localized = install_cjk_font(&creation.egui_ctx);
            Ok(Box::new(LauncherApp {
                state,
                stop: Some(stop),
                localized,
                exit_requested: false,
            }))
        }),
    )
}

struct LauncherApp {
    state: Arc<ServiceState>,
    stop: Option<oneshot::Sender<()>>,
    localized: bool,
    exit_requested: bool,
}

impl eframe::App for LauncherApp {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        let done = self.state.done.load(Ordering::Acquire);
        if self.exit_requested && done {
            ctx.send_viewport_cmd(egui::ViewportCommand::Close);
        }
        let control_url = self
            .state
            .control_url
            .lock()
            .ok()
            .and_then(|current| current.clone());
        let error = self
            .state
            .error
            .lock()
            .ok()
            .and_then(|current| current.clone());
        let text = if self.exit_requested {
            if self.localized {
                "正在退出…".to_string()
            } else {
                "Exiting...".to_string()
            }
        } else if done {
            if let Some(error) = error {
                if self.localized {
                    format!("启动失败：{error}")
                } else {
                    format!("Failed to start: {error}")
                }
            } else if self.localized {
                "服务已停止".into()
            } else {
                "Service stopped".into()
            }
        } else if control_url.is_some() {
            if self.localized {
                "本地服务正在运行".into()
            } else {
                "Local service is running".into()
            }
        } else if self.localized {
            "正在启动服务…".into()
        } else {
            "Starting service...".into()
        };
        let (open_label, exit_label) = if self.localized {
            ("打开控制面板", "退出程序")
        } else {
            ("Open Control Panel", "Exit")
        };
        egui::CentralPanel::default().show(ctx, |ui| {
            ui.add_space(20.0);
            ui.vertical_centered(|ui| {
                ui.heading("SC Hub");
                ui.add_space(6.0);
                ui.label(text);
                ui.add_space(25.0);
                let width = ui.available_width();
                ui.horizontal(|ui| {
                    ui.add_space((width - 316.0).max(0.0) / 2.0);
                    let open_clicked = ui
                        .add_enabled(
                            control_url.is_some() && !self.exit_requested && !done,
                            egui::Button::new(open_label).min_size(egui::vec2(180.0, 42.0)),
                        )
                        .clicked();
                    let exit_clicked = ui
                        .add_enabled(
                            !self.exit_requested,
                            egui::Button::new(exit_label).min_size(egui::vec2(124.0, 42.0)),
                        )
                        .clicked();
                    if open_clicked {
                        if let Some(url) = &control_url {
                            crate::service::open_control_page(url);
                        }
                    }
                    if exit_clicked {
                        self.exit_requested = true;
                        if let Some(stop) = self.stop.take() {
                            let _ = stop.send(());
                        }
                        ctx.request_repaint();
                    }
                });
            });
        });
        if !done || self.exit_requested {
            ctx.request_repaint_after(Duration::from_millis(80));
        }
    }
}

impl Drop for LauncherApp {
    fn drop(&mut self) {
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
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
        for family in [egui::FontFamily::Proportional, egui::FontFamily::Monospace] {
            if let Some(entries) = fonts.families.get_mut(&family) {
                entries.push("system_cjk".into());
            }
        }
        ctx.set_fonts(fonts);
        return true;
    }
    false
}
