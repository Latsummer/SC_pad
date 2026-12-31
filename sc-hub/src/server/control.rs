use std::{io, path::PathBuf, time::Duration};

use serde_json::{json, Value};
use tokio::{net::TcpStream, time::timeout};

use super::{
    http::{request_json, send_control, send_json, HttpRequest},
    Surface,
};
use crate::hub::{ControlCommand, UiHub};

pub(super) async fn try_handle(
    stream: &mut TcpStream,
    hub: &UiHub,
    surface: Surface,
    method: &str,
    request: &HttpRequest,
) -> io::Result<bool> {
    if surface != Surface::Control {
        return Ok(false);
    }

    match request.path.as_str() {
        "/api/mdns-qr.svg" | "/api/lan-qr.svg" if method == "GET" => {
            let key = if request.path == "/api/mdns-qr.svg" {
                "mdns_url"
            } else {
                "lan_url"
            };
            let runtime = hub.runtime().await;
            let Some(url) = runtime["display"][key].as_str() else {
                return Ok(false);
            };
            let Ok(code) = qrcode::QrCode::new(url) else {
                return Ok(false);
            };
            let svg = code.render::<qrcode::render::svg::Color>().build();
            super::http::write_response(stream, "200 OK", "image/svg+xml", svg.as_bytes(), true)
                .await?;
        }
        "/api/source/live" | "/api/source/forget" if method == "POST" => {
            let input = request_json(request);
            if !request.json_content {
                send_json(
                    stream,
                    "415 Unsupported Media Type",
                    &json!({"ok":false,"error":"需要 JSON 请求"}),
                )
                .await?;
                return Ok(true);
            }
            if request.path == "/api/source/forget" {
                send_control(stream, hub, ControlCommand::ForgetPassphrase).await?;
                return Ok(true);
            }
            let passphrase = input
                .get("passphrase")
                .and_then(Value::as_str)
                .map(str::trim);
            match passphrase {
                Some("") if hub.runtime().await["passphrase_saved"] != true => {
                    send_json(
                        stream,
                        "400 Bad Request",
                        &json!({"ok":false,"error":"请输入游戏遥测口令"}),
                    )
                    .await?;
                }
                Some(value) if sc_telemetry_client::Passphrase::parse(value).is_ok() => {
                    send_control(
                        stream,
                        hub,
                        ControlCommand::ConnectLive {
                            passphrase: value.to_string(),
                        },
                    )
                    .await?;
                }
                _ => {
                    send_json(
                        stream,
                        "400 Bad Request",
                        &json!({"ok":false,"error":"遥测口令格式无效"}),
                    )
                    .await?;
                }
            }
        }
        "/api/source/mock" if method == "POST" => {
            send_control(stream, hub, ControlCommand::ConnectMock).await?;
        }
        "/api/source/demo" if method == "POST" => {
            send_control(stream, hub, ControlCommand::Demo).await?;
        }
        "/api/source/disconnect" if method == "POST" => {
            send_control(stream, hub, ControlCommand::Disconnect).await?;
        }
        "/api/notifications" | "/api/notifications/test" if method == "POST" => {
            let input = request_json(request);
            if !request.json_content || !input.is_object() {
                send_json(
                    stream,
                    "415 Unsupported Media Type",
                    &json!({"ok":false,"error":"需要 JSON 请求"}),
                )
                .await?;
                return Ok(true);
            }
            let (reply, result) = tokio::sync::oneshot::channel();
            let command = if request.path == "/api/notifications/test" {
                let Some(address) = input["address"].as_str() else {
                    send_json(
                        stream,
                        "400 Bad Request",
                        &json!({"ok":false,"error":"请提供 Bark 地址或留空复用"}),
                    )
                    .await?;
                    return Ok(true);
                };
                ControlCommand::TestNotification {
                    address: address.into(),
                    reply,
                }
            } else {
                ControlCommand::SaveNotifications { input, reply }
            };
            finish_settings_update(stream, hub, command, result).await?;
        }
        "/api/settings" if method == "POST" => {
            if !request.json_content {
                send_json(
                    stream,
                    "415 Unsupported Media Type",
                    &json!({"ok": false, "error": "需要 JSON 请求"}),
                )
                .await?;
                return Ok(true);
            }
            let settings = match crate::config::Settings::from_json(&request_json(request)) {
                Ok(settings) => settings,
                Err(error) => {
                    send_json(
                        stream,
                        "400 Bad Request",
                        &json!({"ok": false, "error": error}),
                    )
                    .await?;
                    return Ok(true);
                }
            };
            let (reply, result) = tokio::sync::oneshot::channel();
            finish_settings_update(
                stream,
                hub,
                ControlCommand::UpdateSettings { settings, reply },
                result,
            )
            .await?;
        }
        "/api/settings/sdr-wide-gamut" | "/api/settings/server-debug" if method == "POST" => {
            if !request.json_content {
                send_json(
                    stream,
                    "415 Unsupported Media Type",
                    &json!({"ok": false, "error": "需要 JSON 请求"}),
                )
                .await?;
                return Ok(true);
            }
            let input = request_json(request);
            let Some(enabled) = input.get("enabled").and_then(Value::as_bool) else {
                send_json(
                    stream,
                    "400 Bad Request",
                    &json!({"ok": false, "error": "enabled 必须是布尔值"}),
                )
                .await?;
                return Ok(true);
            };
            let (reply, result) = tokio::sync::oneshot::channel();
            finish_settings_update(
                stream,
                hub,
                if request.path == "/api/settings/server-debug" {
                    ControlCommand::SetServerDebug { enabled, reply }
                } else {
                    ControlCommand::SetWideGamut { enabled, reply }
                },
                result,
            )
            .await?;
        }
        "/api/serial/ports" if method == "GET" => match serialport::available_ports() {
            Ok(ports) => {
                send_json(
                    stream,
                    "200 OK",
                    &json!({
                        "ok": true,
                        "ports": ports.into_iter().map(|port| port.port_name).collect::<Vec<_>>(),
                    }),
                )
                .await?;
            }
            Err(error) => {
                send_json(
                    stream,
                    "500 Internal Server Error",
                    &json!({"ok": false, "error": error.to_string()}),
                )
                .await?;
            }
        },
        "/api/replay" if method == "POST" => {
            let input = request_json(request);
            let action = input.get("action").and_then(Value::as_str).unwrap_or("");
            match action {
                "play" => send_control(stream, hub, ControlCommand::ReplayPlay).await?,
                "pause" => send_control(stream, hub, ControlCommand::ReplayPause).await?,
                "stop" => send_control(stream, hub, ControlCommand::StopReplay).await?,
                "speed" => {
                    let speed = input.get("speed").and_then(Value::as_f64).unwrap_or(1.0);
                    if !(0.25..=32.0).contains(&speed) {
                        send_json(
                            stream,
                            "400 Bad Request",
                            &json!({"ok": false, "error": "回放速度需要在 0.25x～32x 之间"}),
                        )
                        .await?;
                    } else {
                        send_control(stream, hub, ControlCommand::ReplaySetSpeed { speed }).await?;
                    }
                }
                "seek_frame" => {
                    let index = input.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
                    send_control(stream, hub, ControlCommand::ReplaySeekFrame { index }).await?;
                }
                "seek_stage" => {
                    let stage = input.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
                    send_control(stream, hub, ControlCommand::ReplaySeekStage { stage }).await?;
                }
                "load" => {
                    let Some(path) = input.get("path").and_then(Value::as_str).map(str::trim)
                    else {
                        send_json(
                            stream,
                            "400 Bad Request",
                            &json!({"ok": false, "error": "请选择录制文件"}),
                        )
                        .await?;
                        return Ok(true);
                    };
                    if path.is_empty() {
                        send_json(
                            stream,
                            "400 Bad Request",
                            &json!({"ok": false, "error": "请选择录制文件"}),
                        )
                        .await?;
                        return Ok(true);
                    }
                    let path = PathBuf::from(path);
                    if !path.is_file() {
                        send_json(
                            stream,
                            "404 Not Found",
                            &json!({"ok": false, "error": format!("{} 不存在", path.display())}),
                        )
                        .await?;
                        return Ok(true);
                    }
                    let speed = input
                        .get("speed")
                        .and_then(Value::as_f64)
                        .filter(|speed| (0.25..=32.0).contains(speed))
                        .unwrap_or(1.0);
                    send_control(stream, hub, ControlCommand::StartReplay { path, speed }).await?;
                }
                _ => {
                    send_json(
                        stream,
                        "400 Bad Request",
                        &json!({"ok": false, "error": "未知回放操作"}),
                    )
                    .await?;
                }
            }
        }
        _ => return Ok(false),
    }
    Ok(true)
}

async fn finish_settings_update(
    stream: &mut TcpStream,
    hub: &UiHub,
    command: ControlCommand,
    result: tokio::sync::oneshot::Receiver<Result<(), String>>,
) -> io::Result<()> {
    let testing = matches!(command, ControlCommand::TestNotification { .. });
    let seconds = if testing { 7 } else { 3 };
    if let Err(error) = hub.send_control(command) {
        send_json(
            stream,
            "503 Service Unavailable",
            &json!({"ok": false, "error": error}),
        )
        .await?;
        return Ok(());
    }
    let response = match timeout(Duration::from_secs(seconds), result).await {
        Ok(Ok(Ok(()))) => json!({"ok": true}),
        Ok(Ok(Err(error))) => json!({"ok": false, "error": error}),
        _ if testing => json!({"ok": false, "error": "测试通知发送超时"}),
        _ => json!({"ok": false, "error": "配置应用超时"}),
    };
    let status = if response["ok"] == true {
        "200 OK"
    } else {
        "400 Bad Request"
    };
    send_json(stream, status, &response).await
}
