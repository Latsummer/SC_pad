use std::io;

use serde_json::{json, Value};
use tokio::net::TcpStream;

use super::{
    http::{request_json, send_json, HttpRequest},
    Surface,
};
use crate::hub::UiHub;

pub(super) async fn try_handle(
    stream: &mut TcpStream,
    hub: &UiHub,
    surface: Surface,
    method: &str,
    request: &HttpRequest,
) -> io::Result<bool> {
    match request.path.as_str() {
        "/api/session" if method == "GET" => {
            let snapshot = hub.snapshot().await;
            let runtime = if surface == Surface::Control {
                hub.runtime().await
            } else {
                hub.public_runtime().await
            };
            send_json(
                stream,
                "200 OK",
                &json!({
                    "revision": snapshot.revision,
                    "state": snapshot.state,
                    "meta": snapshot.meta,
                    "status": snapshot.status,
                    "runtime": runtime,
                }),
            )
            .await?;
        }
        "/api/state" if method == "GET" => {
            let snapshot = hub.snapshot().await;
            send_json(
                stream,
                "200 OK",
                &json!({
                    "revision": snapshot.revision,
                    "state": snapshot.state,
                    "meta": snapshot.meta,
                    "status": snapshot.status,
                }),
            )
            .await?;
        }
        "/api/actions" if method == "GET" => {
            let actions = hub.actions().await;
            send_json(
                stream,
                "200 OK",
                &json!(actions
                    .iter()
                    .map(|action| json!({
                        "action_name": action.action_name,
                        "category": action.category,
                        "holdable": action.holdable,
                    }))
                    .collect::<Vec<_>>()),
            )
            .await?;
        }
        "/api/actions/trigger" if method == "POST" => {
            let input = request_json(request);
            let action = input
                .get("action_name")
                .and_then(Value::as_str)
                .unwrap_or("");
            let hold_ms = input
                .get("hold_ms")
                .and_then(Value::as_u64)
                .map(|value| value.min(10_000) as u32);
            let result = if action.is_empty() {
                json!({"ok": false, "error": "action_name is required"})
            } else {
                match hub.trigger_action(action, hold_ms).await {
                    Ok(status) => {
                        json!({"ok": true, "status": status, "action_name": action})
                    }
                    Err(error) => {
                        json!({"ok": false, "error": error, "action_name": action})
                    }
                }
            };
            send_json(stream, "200 OK", &result).await?;
        }
        "/api/hotkeys" if method == "POST" => {
            let input = request_json(request);
            let name = input.get("name").and_then(Value::as_str).unwrap_or("");
            match crate::terminal::send_web_hotkey(hub, name).await {
                Ok(()) => send_json(stream, "200 OK", &json!({"ok": true})).await?,
                Err(error) => {
                    send_json(
                        stream,
                        "400 Bad Request",
                        &json!({"ok": false, "error": error}),
                    )
                    .await?;
                }
            }
        }
        _ => return Ok(false),
    }
    Ok(true)
}
