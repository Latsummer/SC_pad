use std::time::Duration;

use sc_telemetry_client::{trigger_game_action, Link};
use sc_telemetry_proto::v1::TriggerableAction;
use serde_json::{json, Value};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt, ErrorKind},
    net::{TcpListener, TcpStream},
    sync::{broadcast, watch, RwLock},
    time::timeout,
};

const INDEX_HTML: &str = include_str!("../web/index.html");
const APP_JS: &str = include_str!("../web/app.js");
const STYLES_CSS: &str = include_str!("../web/styles.css");
const CSP: &str = "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; img-src 'self' data:";

#[derive(Clone)]
struct UiSnapshot {
    revision: u64,
    state: Value,
    meta: Value,
    status: Value,
}

#[derive(Clone)]
pub struct UiHub {
    latest: std::sync::Arc<RwLock<UiSnapshot>>,
    terminal_latest: std::sync::Arc<RwLock<UiSnapshot>>,
    terminal_updates: watch::Sender<u64>,
    events: broadcast::Sender<String>,
    actions: std::sync::Arc<RwLock<Vec<TriggerableAction>>>,
    link: std::sync::Arc<RwLock<Option<Link>>>,
}

impl UiHub {
    pub fn new() -> Self {
        let (events, _) = broadcast::channel(128);
        let initial = UiSnapshot {
            revision: 0,
            state: json!({}),
            meta: json!({}),
            status: json!({ "code": "connecting", "error": null }),
        };
        let (terminal_updates, _) = watch::channel(0_u64);
        Self {
            latest: std::sync::Arc::new(RwLock::new(initial.clone())),
            terminal_latest: std::sync::Arc::new(RwLock::new(initial)),
            terminal_updates,
            events,
            actions: std::sync::Arc::new(RwLock::new(Vec::new())),
            link: std::sync::Arc::new(RwLock::new(None)),
        }
    }

    fn notify_terminal(&self) {
        self.terminal_updates
            .send_modify(|version| *version = version.wrapping_add(1));
    }

    pub fn subscribe_terminal_updates(&self) -> watch::Receiver<u64> {
        self.terminal_updates.subscribe()
    }

    pub async fn set_actions(&self, actions: Vec<TriggerableAction>) {
        *self.actions.write().await = actions;
    }
    pub async fn set_link(&self, link: Option<Link>) {
        *self.link.write().await = link;
    }

    pub async fn publish_snapshot(&self, state: Value, meta: Value, status: Value) -> u64 {
        let mut latest = self.latest.write().await;
        latest.revision = latest.revision.wrapping_add(1);
        latest.state = state.clone();
        latest.meta = meta.clone();
        latest.status = status.clone();
        let revision = latest.revision;
        {
            let mut terminal = self.terminal_latest.write().await;
            terminal.revision = revision;
            terminal.state = state.clone();
            terminal.meta = meta.clone();
            terminal.status = status.clone();
        }
        self.notify_terminal();
        let payload = json!({
            "revision": revision,
            "state": state,
            "meta": meta,
            "status": status,
        });
        let _ = self.events.send(sse("snapshot", &payload));
        revision
    }

    pub async fn publish_patch(&self, state: Value, patch: Value, meta: Value) -> u64 {
        let mut latest = self.latest.write().await;
        latest.revision = latest.revision.wrapping_add(1);
        latest.state = state.clone();
        latest.meta = meta.clone();
        let revision = latest.revision;
        {
            let mut terminal = self.terminal_latest.write().await;
            terminal.revision = revision;
            terminal.state = state;
            terminal.meta = meta.clone();
        }
        self.notify_terminal();
        let payload = json!({
            "revision": revision,
            "patch": patch,
            "meta": meta,
        });
        let _ = self.events.send(sse("patch", &payload));
        revision
    }

    pub async fn update_status(&self, status: Value, meta: Value) {
        let mut latest = self.latest.write().await;
        latest.status = status.clone();
        if meta.is_object() {
            latest.meta = meta.clone();
        }
        {
            let mut terminal = self.terminal_latest.write().await;
            terminal.status = status.clone();
            if meta.is_object() {
                terminal.meta = meta.clone();
            }
        }
        self.notify_terminal();
        let payload = json!({
            "status": status,
            "meta": meta,
        });
        let _ = self.events.send(sse("status", &payload));
    }

    pub async fn heartbeat(&self, meta: Value, status: Value) {
        let mut latest = self.latest.write().await;
        latest.meta = meta.clone();
        latest.status = status.clone();
        {
            let mut terminal = self.terminal_latest.write().await;
            terminal.meta = meta.clone();
            terminal.status = status.clone();
        }
        self.notify_terminal();
        let payload = json!({
            "meta": meta,
            "status": status,
        });
        let _ = self.events.send(sse("heartbeat", &payload));
    }

    pub async fn terminal_snapshot(&self) -> (Value, Value, Value) {
        let latest = self.terminal_latest.read().await.clone();
        (latest.state, latest.meta, latest.status)
    }

    pub async fn update_terminal_snapshot(&self, state: Value, meta: Value, status: Value) {
        let mut terminal = self.terminal_latest.write().await;
        terminal.state = state;
        terminal.meta = meta;
        terminal.status = status;
        drop(terminal);
        self.notify_terminal();
    }

    pub async fn trigger_action(
        &self,
        action_name: &str,
        hold_ms: Option<u32>,
    ) -> Result<String, String> {
        let link = self.link.read().await.clone();
        let Some(link) = link else {
            return Err("game telemetry is not connected".to_owned());
        };
        trigger_game_action(&link, action_name, hold_ms)
            .await
            .map(|status| format!("{status:?}"))
            .map_err(|error| error.to_string())
    }
}

fn sse(event: &str, data: &Value) -> String {
    format!("event: {event}\ndata: {data}\n\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn terminal_subscribers_wake_for_fast_snapshots() {
        let hub = UiHub::new();
        let mut updates = hub.subscribe_terminal_updates();

        hub.update_terminal_snapshot(
            json!({ "vehicle": { "health": 0.5 } }),
            json!({ "source": "live" }),
            json!({ "code": "connected" }),
        )
        .await;

        timeout(Duration::from_millis(100), updates.changed())
            .await
            .expect("terminal update should wake subscribers")
            .expect("terminal update channel should stay open");
        let (state, meta, status) = hub.terminal_snapshot().await;
        assert_eq!(state["vehicle"]["health"], 0.5);
        assert_eq!(meta["source"], "live");
        assert_eq!(status["code"], "connected");
    }
}

pub async fn serve(listener: TcpListener, hub: UiHub) {
    loop {
        match listener.accept().await {
            Ok((stream, _)) => {
                let hub = hub.clone();
                tokio::spawn(async move {
                    if let Err(error) = handle_connection(stream, hub).await {
                        if error.kind() != ErrorKind::ConnectionReset
                            && error.kind() != ErrorKind::BrokenPipe
                        {
                            eprintln!("UI connection error: {error}");
                        }
                    }
                });
            }
            Err(error) => {
                eprintln!("UI listener error: {error}");
            }
        }
    }
}

async fn handle_connection(mut stream: TcpStream, hub: UiHub) -> std::io::Result<()> {
    let _ = stream.set_nodelay(true);

    let mut request = Vec::with_capacity(1024);
    let mut buffer = [0_u8; 1024];
    loop {
        let read = timeout(Duration::from_secs(5), stream.read(&mut buffer))
            .await
            .map_err(|_| std::io::Error::new(ErrorKind::TimedOut, "request timed out"))??;
        if read == 0 {
            break;
        }
        request.extend_from_slice(&buffer[..read]);
        if request.windows(4).any(|window| window == b"\r\n\r\n") || request.len() > 16 * 1024 {
            break;
        }
    }

    let request = String::from_utf8_lossy(&request);
    let mut request_line = request
        .lines()
        .next()
        .unwrap_or_default()
        .split_whitespace();
    let method = request_line.next().unwrap_or_default();
    let target = request_line.next().unwrap_or("/");
    let path = target.split('?').next().unwrap_or("/");

    if method != "GET" && method != "POST" {
        return write_response(
            &mut stream,
            "405 Method Not Allowed",
            "text/plain; charset=utf-8",
            b"Method Not Allowed",
            true,
        )
        .await;
    }

    match path {
        "/" | "/index.html" => {
            write_response(
                &mut stream,
                "200 OK",
                "text/html; charset=utf-8",
                INDEX_HTML.as_bytes(),
                true,
            )
            .await
        }
        "/app.js" => {
            write_response(
                &mut stream,
                "200 OK",
                "text/javascript; charset=utf-8",
                APP_JS.as_bytes(),
                true,
            )
            .await
        }
        "/styles.css" => {
            write_response(
                &mut stream,
                "200 OK",
                "text/css; charset=utf-8",
                STYLES_CSS.as_bytes(),
                true,
            )
            .await
        }
        "/events" => serve_events(stream, hub).await,
        "/api/actions" if method == "GET" => {
            let actions = hub.actions.read().await.clone();
            let body = serde_json::to_vec(&actions.iter().map(|action| json!({"action_name": action.action_name, "category": action.category, "holdable": action.holdable})).collect::<Vec<_>>()).unwrap_or_default();
            write_response(
                &mut stream,
                "200 OK",
                "application/json; charset=utf-8",
                &body,
                false,
            )
            .await
        }
        "/api/actions/trigger" if method == "POST" => {
            let body = request.split("\r\n\r\n").nth(1).unwrap_or("");
            let input: Value = serde_json::from_str(body).unwrap_or_else(|_| json!({}));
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
            } else if let Some(link) = hub.link.read().await.clone() {
                match trigger_game_action(&link, action, hold_ms).await {
                    Ok(status) => {
                        json!({"ok": true, "status": format!("{:?}", status), "action_name": action})
                    }
                    Err(error) => {
                        json!({"ok": false, "error": error.to_string(), "action_name": action})
                    }
                }
            } else {
                json!({"ok": false, "error": "game telemetry is not connected"})
            };
            let body = serde_json::to_vec(&result).unwrap_or_default();
            write_response(
                &mut stream,
                "200 OK",
                "application/json; charset=utf-8",
                &body,
                false,
            )
            .await
        }
        "/api/state" => {
            let snapshot = hub.latest.read().await.clone();
            let body = serde_json::to_vec(&json!({
                "revision": snapshot.revision,
                "state": snapshot.state,
                "meta": snapshot.meta,
                "status": snapshot.status,
            }))
            .unwrap_or_else(|_| b"{}".to_vec());
            write_response(
                &mut stream,
                "200 OK",
                "application/json; charset=utf-8",
                &body,
                false,
            )
            .await
        }
        "/favicon.ico" => {
            write_response(&mut stream, "204 No Content", "image/x-icon", &[], false).await
        }
        _ => {
            write_response(
                &mut stream,
                "404 Not Found",
                "text/plain; charset=utf-8",
                b"Not Found",
                false,
            )
            .await
        }
    }
}

async fn serve_events(mut stream: TcpStream, hub: UiHub) -> std::io::Result<()> {
    let mut receiver = hub.events.subscribe();
    let snapshot = hub.latest.read().await.clone();

    stream
        .write_all(
            b"HTTP/1.1 200 OK\r\n\
              Content-Type: text/event-stream; charset=utf-8\r\n\
              Cache-Control: no-cache, no-transform\r\n\
              Connection: keep-alive\r\n\
              X-Accel-Buffering: no\r\n\
              X-Content-Type-Options: nosniff\r\n\r\n",
        )
        .await?;

    let initial = json!({
        "revision": snapshot.revision,
        "state": snapshot.state,
        "meta": snapshot.meta,
        "status": snapshot.status,
    });
    stream
        .write_all(sse("snapshot", &initial).as_bytes())
        .await?;
    stream.flush().await?;

    loop {
        match receiver.recv().await {
            Ok(message) => {
                stream.write_all(message.as_bytes()).await?;
            }
            Err(broadcast::error::RecvError::Lagged(_)) => {
                let snapshot = hub.latest.read().await.clone();
                let payload = json!({
                    "revision": snapshot.revision,
                    "state": snapshot.state,
                    "meta": snapshot.meta,
                    "status": snapshot.status,
                });
                stream
                    .write_all(sse("snapshot", &payload).as_bytes())
                    .await?;
            }
            Err(broadcast::error::RecvError::Closed) => break,
        }
    }
    Ok(())
}

async fn write_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &[u8],
    with_csp: bool,
) -> std::io::Result<()> {
    let mut headers = format!(
        "HTTP/1.1 {status}\r\n\
         Content-Type: {content_type}\r\n\
         Content-Length: {}\r\n\
         Cache-Control: no-store\r\n\
         Connection: close\r\n\
         X-Content-Type-Options: nosniff\r\n",
        body.len()
    );
    if with_csp {
        headers.push_str("Content-Security-Policy: ");
        headers.push_str(CSP);
        headers.push_str("\r\n");
    }
    headers.push_str("\r\n");

    stream.write_all(headers.as_bytes()).await?;
    if !body.is_empty() {
        stream.write_all(body).await?;
    }
    stream.flush().await
}
