use std::error::Error;
use std::io;
use std::process::Command;

use tokio::net::TcpListener;
use tokio::sync::watch;

use crate::cli::Cli;
use crate::hub::UiHub;

pub(super) async fn bind_control_listener(cli: &Cli) -> Result<TcpListener, Box<dyn Error>> {
    if cli.control_port_explicit {
        return TcpListener::bind(("127.0.0.1", cli.control_port))
            .await
            .map_err(|error| format!("控制端口 {} 不可用：{error}", cli.control_port).into());
    }
    for port in 21818..=u16::MAX {
        match TcpListener::bind(("127.0.0.1", port)).await {
            Ok(listener) => {
                if port != 21818 {
                    eprintln!("控制端口 21818 已被占用，改用 {port}。");
                }
                return Ok(listener);
            }
            Err(error) if error.kind() == io::ErrorKind::AddrInUse => continue,
            Err(error) => return Err(format!("无法监听控制端口 {port}：{error}").into()),
        }
    }
    Err("没有可用的本机控制端口".into())
}

pub(super) async fn start_display_listener(
    hub: &UiHub,
    port: u16,
) -> Result<tokio::task::JoinHandle<()>, String> {
    let listener = TcpListener::bind(("0.0.0.0", port))
        .await
        .map_err(|error| format!("展示页端口 {port} 不可用：{error}"))?;
    let display_hub = hub.clone();
    Ok(tokio::spawn(async move {
        crate::server::serve_display(listener, display_hub).await;
    }))
}

pub(super) async fn start_pad_listener(
    hub: &UiHub,
    port: u16,
) -> Result<tokio::task::JoinHandle<()>, String> {
    let listener = TcpListener::bind(("127.0.0.1", port))
        .await
        .map_err(|error| format!("Pad 端口 {port} 不可用：{error}"))?;
    let terminal_hub = hub.clone();
    Ok(tokio::spawn(async move {
        crate::terminal::serve(listener, terminal_hub).await;
    }))
}

pub(super) fn start_serial_task(
    hub: &UiHub,
    port: String,
    baud: u32,
) -> (watch::Sender<bool>, tokio::task::JoinHandle<()>) {
    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    let task = tokio::spawn(crate::terminal::serve_serial(
        hub.clone(),
        port,
        baud,
        shutdown_rx,
    ));
    (shutdown_tx, task)
}

pub(super) fn open_control_page(url: &str) {
    if let Err(error) = spawn_default_browser(url) {
        eprintln!("无法打开控制面板：{error}");
    }
}

#[cfg(target_os = "windows")]
fn spawn_default_browser(url: &str) -> io::Result<()> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    Command::new("cmd")
        .arg("/C")
        .arg("start")
        .arg("")
        .arg(url)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map(|_| ())
}

#[cfg(target_os = "macos")]
fn spawn_default_browser(url: &str) -> io::Result<()> {
    Command::new("open").arg(url).spawn().map(|_| ())
}

#[cfg(all(unix, not(target_os = "macos")))]
fn spawn_default_browser(url: &str) -> io::Result<()> {
    Command::new("xdg-open").arg(url).spawn().map(|_| ())
}

#[cfg(not(any(unix, target_os = "windows")))]
fn spawn_default_browser(_url: &str) -> io::Result<()> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "当前系统不支持自动打开浏览器",
    ))
}

pub(super) fn local_display_host() -> Option<String> {
    if let Ok(interfaces) = if_addrs::get_if_addrs() {
        let mut candidates = Vec::new();
        for interface in interfaces {
            let if_addrs::IfAddr::V4(address) = interface.addr else {
                continue;
            };
            let ip = address.ip;
            if ip.is_loopback() || ip.is_link_local() || ip.is_unspecified() {
                continue;
            }
            let name = interface.name.to_ascii_lowercase();
            const VIRTUAL: &[&str] = &[
                "utun",
                "tun",
                "tap",
                "awdl",
                "llw",
                "bridge",
                "docker",
                "veth",
                "vmnet",
                "vbox",
                "tailscale",
                "zerotier",
                "wireguard",
                "wg",
                "ppp",
                "loopback",
                "anpi",
                "ap",
            ];
            if VIRTUAL.iter().any(|prefix| name.starts_with(prefix)) {
                continue;
            }
            let mut score = if name.starts_with("en") {
                let suffix: String = name
                    .chars()
                    .skip(2)
                    .take_while(char::is_ascii_digit)
                    .collect();
                1000 - suffix.parse::<i32>().unwrap_or(99)
            } else if name.contains("wi-fi") || name.contains("wlan") || name.contains("wireless") {
                900
            } else if name.contains("ethernet")
                || name.contains("以太网")
                || name.starts_with("eth")
            {
                800
            } else {
                500
            };
            if ip.is_private() {
                score += 50;
            }
            candidates.push((score, ip.to_string()));
        }
        candidates.sort_by(|left, right| right.0.cmp(&left.0).then(left.1.cmp(&right.1)));
        if let Some((_, host)) = candidates.into_iter().next() {
            return Some(host);
        }
    }
    // Fallback: choose the primary outbound address without sending packets.
    for target in ["8.8.8.8:80", "1.1.1.1:80", "192.168.1.1:80"] {
        let Ok(socket) = std::net::UdpSocket::bind("0.0.0.0:0") else {
            continue;
        };
        if socket.connect(target).is_err() {
            continue;
        }
        let Ok(address) = socket.local_addr() else {
            continue;
        };
        match address.ip() {
            std::net::IpAddr::V4(ip)
                if !ip.is_loopback() && !ip.is_link_local() && !ip.is_unspecified() =>
            {
                return Some(ip.to_string());
            }
            std::net::IpAddr::V6(ip) if !ip.is_loopback() && !ip.is_unspecified() => {
                return Some(ip.to_string());
            }
            _ => {}
        }
    }
    None
}
