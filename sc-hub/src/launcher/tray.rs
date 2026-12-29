use super::Action;
use tray_icon::{
    menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem},
    Icon, MouseButton, TrayIcon, TrayIconBuilder, TrayIconEvent,
};

pub(super) fn create(
    cjk: bool,
    version: &str,
    image: &eframe::egui::IconData,
) -> Result<TrayIcon, Box<dyn std::error::Error>> {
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
    Ok(TrayIconBuilder::new()
        .with_icon(icon)
        .with_tooltip(title)
        .with_menu_on_left_click(cfg!(target_os = "macos"))
        .with_menu(Box::new(menu))
        .build()?)
}

pub(super) fn next_action() -> Option<Action> {
    if let Ok(event) = MenuEvent::receiver().try_recv() {
        return match event.id.0.as_str() {
            "show" => Some(Action::Show),
            "open" => Some(Action::Open),
            "update" => Some(Action::Update),
            "quit" => Some(Action::Quit),
            _ => None,
        };
    }
    while let Ok(event) = TrayIconEvent::receiver().try_recv() {
        if matches!(
            event,
            TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            }
        ) {
            return Some(Action::Show);
        }
    }
    None
}
