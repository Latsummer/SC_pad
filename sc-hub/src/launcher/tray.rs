use super::{Action, Shutdown};
use eframe::egui;
use std::sync::{mpsc, Weak};
use tray_icon::{
    menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem},
    Icon, TrayIcon, TrayIconBuilder, TrayIconEvent,
};

pub(super) struct Tray {
    _icon: TrayIcon,
    actions: mpsc::Receiver<Action>,
}

impl Tray {
    pub(super) fn next_action(&self) -> Option<Action> {
        self.actions.try_recv().ok()
    }
}

pub(super) fn create(
    cjk: bool,
    version: &str,
    image: &egui::IconData,
    creation: &eframe::CreationContext<'_>,
    shutdown: Weak<Shutdown>,
) -> Result<Tray, Box<dyn std::error::Error>> {
    #[cfg(windows)]
    let window = windows_window(creation).ok_or("无法取得主窗口句柄")?;
    let labels = if cjk {
        ["显示主窗口", "打开控制面板", "检查更新", "退出程序"]
    } else {
        [
            "Show SC Hub",
            "Open Control Panel",
            "Check for Updates",
            "Quit",
        ]
    };
    let title = format!("SC Hub   {version}");
    let menu = Menu::with_items(&[
        &MenuItem::new(&title, false, None),
        &PredefinedMenuItem::separator(),
        &MenuItem::with_id("show", labels[0], true, None),
        &MenuItem::with_id("open", labels[1], true, None),
        &MenuItem::with_id("update", labels[2], true, None),
        &PredefinedMenuItem::separator(),
        &MenuItem::with_id("quit", labels[3], true, None),
    ])?;
    let icon = Icon::from_rgba(image.rgba.clone(), image.width, image.height)?;
    let icon = TrayIconBuilder::new()
        .with_icon(icon)
        .with_tooltip(title)
        .with_menu_on_left_click(cfg!(target_os = "macos"))
        .with_menu(Box::new(menu))
        .build()?;
    let (send, actions) = mpsc::channel();
    let dispatch = TrayDispatch {
        send,
        ctx: creation.egui_ctx.clone(),
        shutdown,
        #[cfg(windows)]
        window: Some(window),
    };
    let menu_dispatch = dispatch.clone();
    MenuEvent::set_event_handler(Some(move |event: MenuEvent| {
        if let Some(action) = menu_action(&event.id.0) {
            menu_dispatch.handle(action);
        }
    }));
    let icon_id = icon.id().clone();
    TrayIconEvent::set_event_handler(Some(move |event: TrayIconEvent| {
        if event.id() == &icon_id && shows_window(&event) {
            dispatch.handle(Action::Show);
        }
    }));
    Ok(Tray {
        _icon: icon,
        actions,
    })
}

#[derive(Clone)]
struct TrayDispatch {
    send: mpsc::Sender<Action>,
    ctx: egui::Context,
    shutdown: Weak<Shutdown>,
    #[cfg(windows)]
    window: Option<isize>,
}

impl TrayDispatch {
    fn handle(&self, action: Action) {
        let Some(shutdown) = self.shutdown.upgrade() else {
            return;
        };
        if matches!(action, Action::Quit) {
            // Stop the service once, but let another Quit retry the native close.
            shutdown.request();
            #[cfg(windows)]
            if let Some(window) = self.window {
                close_windows_window(window);
            }
        } else {
            if shutdown.requested() {
                return;
            }
            #[cfg(windows)]
            let restore = matches!(action, Action::Show | Action::Update);
            if self.send.send(action).is_err() {
                return;
            }
            #[cfg(windows)]
            if let Some(window) = self.window.filter(|_| restore) {
                restore_windows_window(window);
            }
        }
        self.ctx.request_repaint();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tray_icon::{MouseButton, MouseButtonState};

    #[test]
    fn quit_stops_the_service_without_a_window_frame() {
        let (stop, mut stopped) = tokio::sync::oneshot::channel();
        let shutdown = std::sync::Arc::new(Shutdown::new(stop));
        let (send, actions) = mpsc::channel();
        let dispatch = TrayDispatch {
            send,
            ctx: egui::Context::default(),
            shutdown: std::sync::Arc::downgrade(&shutdown),
            #[cfg(windows)]
            window: None,
        };
        dispatch.handle(menu_action("show").unwrap());
        assert!(matches!(actions.try_recv(), Ok(Action::Show)));
        assert!(!shutdown.requested());

        dispatch.handle(menu_action("quit").unwrap());
        assert_eq!(stopped.try_recv(), Ok(()));
        assert!(shutdown.requested());
        dispatch.handle(Action::Quit);
        dispatch.handle(Action::Show);
        assert!(matches!(actions.try_recv(), Err(mpsc::TryRecvError::Empty)));
    }

    #[cfg(windows)]
    #[test]
    fn quit_wakes_hidden_window_and_retries_close_when_minimized() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            CreateWindowExW, DestroyWindow, IsIconic, IsWindowVisible, PeekMessageW, ShowWindow,
            PM_REMOVE, SW_SHOWMINNOACTIVE, WM_CLOSE, WS_EX_TOOLWINDOW, WS_POPUP,
        };

        // Use a real HWND owned by this test thread, without a GPU or Explorer.
        let class = "STATIC\0".encode_utf16().collect::<Vec<_>>();
        let window = unsafe {
            CreateWindowExW(
                WS_EX_TOOLWINDOW,
                class.as_ptr(),
                std::ptr::null(),
                WS_POPUP,
                -32000,
                -32000,
                1,
                1,
                0,
                0,
                0,
                std::ptr::null(),
            )
        };
        assert_ne!(window, 0);
        let (stop, mut stopped) = tokio::sync::oneshot::channel();
        let shutdown = std::sync::Arc::new(Shutdown::new(stop));
        let (send, _actions) = mpsc::channel();
        let dispatch = TrayDispatch {
            send,
            ctx: egui::Context::default(),
            shutdown: std::sync::Arc::downgrade(&shutdown),
            window: Some(window),
        };
        let check_close = || {
            dispatch.handle(Action::Quit);
            unsafe {
                assert_ne!(IsWindowVisible(window), 0);
                assert_eq!(IsIconic(window), 0);
                let mut message = std::mem::zeroed();
                assert_ne!(
                    PeekMessageW(&mut message, window, WM_CLOSE, WM_CLOSE, PM_REMOVE),
                    0
                );
            }
        };
        assert_eq!(unsafe { IsWindowVisible(window) }, 0);
        check_close();
        assert_eq!(stopped.try_recv(), Ok(()));
        unsafe { ShowWindow(window, SW_SHOWMINNOACTIVE) };
        assert_ne!(unsafe { IsIconic(window) }, 0);
        check_close();
        unsafe { DestroyWindow(window) };
    }

    #[test]
    fn windows_left_release_shows_the_window_without_a_double_click() {
        let click = |button, button_state| TrayIconEvent::Click {
            id: Default::default(),
            position: (0.0, 0.0).into(),
            rect: Default::default(),
            button,
            button_state,
        };
        assert_eq!(
            shows_window(&click(MouseButton::Left, MouseButtonState::Up)),
            cfg!(windows)
        );
        assert!(!shows_window(&click(
            MouseButton::Left,
            MouseButtonState::Down
        )));
        assert!(!shows_window(&click(
            MouseButton::Right,
            MouseButtonState::Up
        )));
    }
}

fn menu_action(id: &str) -> Option<Action> {
    match id {
        "show" => Some(Action::Show),
        "open" => Some(Action::Open),
        "update" => Some(Action::Update),
        "quit" => Some(Action::Quit),
        _ => None,
    }
}

fn shows_window(event: &TrayIconEvent) -> bool {
    use tray_icon::{MouseButton, MouseButtonState};
    match event {
        TrayIconEvent::Click {
            button: MouseButton::Left,
            button_state: MouseButtonState::Up,
            ..
        } => cfg!(windows),
        TrayIconEvent::DoubleClick {
            button: MouseButton::Left,
            ..
        } => true,
        _ => false,
    }
}

#[cfg(windows)]
fn windows_window(creation: &eframe::CreationContext<'_>) -> Option<isize> {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    match creation.window_handle().ok()?.as_raw() {
        RawWindowHandle::Win32(handle) => Some(handle.hwnd.get()),
        _ => None,
    }
}

#[cfg(windows)]
fn close_windows_window(window: isize) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        IsIconic, IsWindowVisible, PostMessageW, ShowWindow, SW_SHOWNOACTIVATE, WM_CLOSE,
    };
    // winit translates WM_CLOSE into a cancellable request. eframe decides
    // whether to exit on the next paint, which a hidden window may never get.
    // The tray callback runs on the window thread. Don't take focus from the game.
    unsafe {
        if IsIconic(window) != 0 || IsWindowVisible(window) == 0 {
            ShowWindow(window, SW_SHOWNOACTIVATE);
        }
        if PostMessageW(window, WM_CLOSE, 0, 0) == 0 {
            eprintln!("发送窗口关闭消息失败：{}", std::io::Error::last_os_error());
        }
    }
}

#[cfg(windows)]
fn restore_windows_window(window: isize) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        IsIconic, IsWindowVisible, SetForegroundWindow, ShowWindow, SW_RESTORE,
    };
    // The tray callback runs on the window's event-loop thread.
    unsafe {
        if IsIconic(window) != 0 || IsWindowVisible(window) == 0 {
            ShowWindow(window, SW_RESTORE);
        }
        SetForegroundWindow(window);
    }
}
