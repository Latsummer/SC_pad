use std::fs;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use sc_telemetry_client::{trigger_game_action, Link};
use sc_telemetry_proto::v1::TriggerableAction;
use serde_json::{json, Value};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt, ErrorKind},
    net::{TcpListener, TcpStream},
    sync::{broadcast, mpsc, oneshot, watch, RwLock},
    time::timeout,
};

const OBSERVER_INDEX_HTML: &str = include_str!("../observer/index.html");
const OBSERVER_APP_JS: &str = include_str!("../observer/app.js");
const OBSERVER_STYLES_CSS: &str = include_str!("../observer/styles.css");
const CONTROL_INDEX_HTML: &str = include_str!("../control/index.html");
const CONTROL_APP_JS: &str = include_str!("../control/app.js");
const CONTROL_STYLES_CSS: &str = include_str!("../control/styles.css");
const RSI_INDEX_HTML: &str = include_str!("../web/index.html");
const RSI_APP_JS: &str = include_str!("../web/app.js");
const RSI_STYLES_CSS: &str = include_str!("../web/styles.css");
const RSI_THEME_CSS: &str = include_str!("../web/themes/rsi.css");
const ORIGIN_CSS: &str = include_str!("../web/themes/origin.css");
const RSI_MK2_CSS: &str = include_str!("../web/themes/rsi-mk2.css");
const WALK_HOLO_CSS: &str = include_str!("../web/themes/walk-holo.css");
const RSI_REVEAL_CSS: &str = include_str!("../web/rsi-reveal.css");
const ORIGIN_LOGO_SVG: &str = include_str!("../web/assets/origin-logo.svg");
const RSI_LOGO_SVG: &str = include_str!("../web/assets/rsi-logo.svg");
const RSI_THREE_CORE_JS: &str = include_str!("../web/vendor/three.core.js");
const RSI_THREE_MODULE_JS: &str = include_str!("../web/vendor/three.module.min.js");
const CSP: &str = "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; img-src 'self' data:";
const MAX_REQUEST_BODY: usize = 64 * 1024;
const MAX_UPLOAD_BODY: usize = 128 * 1024 * 1024;
// Bound the per-client backlog to about 400 ms at 20 Hz.
const SSE_CAPACITY: usize = 8;
const MAX_SEGMENT_LIST: usize = 200;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Surface {
    Display,
    Control,
}

pub enum ControlCommand {
    ConnectLive {
        passphrase: String,
    },
    ForgetPassphrase,
    ConnectMock,
    Demo,
    Disconnect,
    StartReplay {
        path: PathBuf,
        speed: f64,
    },
    ReplayPlay,
    ReplayPause,
    ReplaySetSpeed {
        speed: f64,
    },
    ReplaySeekFrame {
        index: usize,
    },
    ReplaySeekStage {
        stage: usize,
    },
    StopReplay,
    StartRecording {
        path: PathBuf,
        segment_mb: u64,
    },
    StopRecording,
    UpdateSettings {
        settings: crate::config::Settings,
        reply: oneshot::Sender<Result<(), String>>,
    },
}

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
    control_events: broadcast::Sender<String>,
    actions: std::sync::Arc<RwLock<Vec<TriggerableAction>>>,
    link: std::sync::Arc<RwLock<Option<Link>>>,
    runtime: Arc<RwLock<Value>>,
    control_tx: mpsc::UnboundedSender<ControlCommand>,
    control_rx: Arc<std::sync::Mutex<Option<mpsc::UnboundedReceiver<ControlCommand>>>>,
}

impl UiHub {
    pub fn new() -> Self {
        let (events, _) = broadcast::channel(SSE_CAPACITY);
        let (control_events, _) = broadcast::channel(SSE_CAPACITY);
        let (control_tx, control_rx) = mpsc::unbounded_channel();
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
            control_events,
            actions: std::sync::Arc::new(RwLock::new(Vec::new())),
            link: std::sync::Arc::new(RwLock::new(None)),
            runtime: Arc::new(RwLock::new(json!({
                "source": { "mode": "idle", "label": "未连接", "connected": false },
                "recording": { "active": false },
                "replay": { "active": false },
            }))),
            control_tx,
            control_rx: Arc::new(std::sync::Mutex::new(Some(control_rx))),
        }
    }

    pub fn take_control_receiver(&self) -> Option<mpsc::UnboundedReceiver<ControlCommand>> {
        self.control_rx.lock().ok()?.take()
    }

    pub fn send_control(&self, command: ControlCommand) -> Result<(), String> {
        self.control_tx
            .send(command)
            .map_err(|_| "遥测控制循环已经停止".to_owned())
    }

    pub async fn runtime(&self) -> Value {
        self.runtime.read().await.clone()
    }

    pub async fn set_runtime(&self, runtime: Value) {
        *self.runtime.write().await = runtime.clone();
        let _ = self.events.send(sse("runtime", &public_runtime(&runtime)));
        let _ = self.control_events.send(sse("runtime", &runtime));
    }

    async fn public_runtime(&self) -> Value {
        public_runtime(&*self.runtime.read().await)
    }

    fn broadcast(&self, event: &str, payload: &Value) {
        let message = sse(event, payload);
        let _ = self.events.send(message.clone());
        let _ = self.control_events.send(message);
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
        self.broadcast("snapshot", &payload);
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
        self.broadcast("patch", &payload);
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
        self.broadcast("status", &payload);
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
        self.broadcast("heartbeat", &payload);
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

fn public_runtime(runtime: &Value) -> Value {
    let replay = runtime.get("replay").cloned().unwrap_or_else(|| json!({}));
    json!({
        "source": runtime.get("source").cloned().unwrap_or_else(|| {
            json!({ "mode": "idle", "label": "未连接", "connected": false })
        }),
        "replay": {
            "active": replay.get("active").and_then(Value::as_bool).unwrap_or(false),
            "playing": replay.get("playing").and_then(Value::as_bool).unwrap_or(false),
            "state": replay.get("state").cloned().unwrap_or(Value::Null),
            "name": replay.get("name").cloned().unwrap_or(Value::Null),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[tokio::test]
    async fn lagged_display_skips_stale_deltas_and_recovers_public_runtime() {
        let hub = UiHub::new();
        let mut receiver = hub.events.subscribe();
        hub.set_runtime(json!({"source":{"mode":"mock"}, "recording":{"dir":"private"}}))
            .await;
        for speed in 0..=SSE_CAPACITY {
            let state = json!({"speed":speed});
            hub.publish_patch(state.clone(), state, json!({})).await;
        }
        let message = next_event(&hub, Surface::Display, &mut receiver)
            .await
            .unwrap();
        assert!(message.starts_with("event: snapshot"));
        assert!(message.contains(&format!(r#""speed":{SSE_CAPACITY}"#)));
        assert!(message.contains("event: runtime"));
        assert!(message.contains("mock"));
        assert!(!message.contains("private"));
        assert!(receiver.is_empty());
        hub.publish_patch(json!({"speed":42}), json!({"speed":42}), json!({}))
            .await;
        assert!(receiver.try_recv().unwrap().starts_with("event: patch"));
    }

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

    #[tokio::test]
    async fn display_runtime_hides_local_control_details() {
        let hub = UiHub::new();
        let mut display_events = hub.events.subscribe();
        let mut control_events = hub.control_events.subscribe();

        hub.set_runtime(json!({
            "source": { "mode": "mock", "label": "模拟遥测", "connected": true },
            "recording": { "active": true, "current_file": "/private/recordings/flight.jsonl" },
            "replay": { "active": false },
            "defaults": {
                "record_directory": "/private/recordings",
                "display_port": 21919,
                "mock_available": true
            },
            "error": "local-only error"
        }))
        .await;

        let display_message = display_events.recv().await.expect("display runtime event");
        assert!(display_message.contains("模拟遥测"));
        assert!(display_message.contains("\"active\":false"));
        assert!(!display_message.contains("/private/recordings"));
        assert!(!display_message.contains("record_directory"));
        assert!(!display_message.contains("local-only error"));

        let control_message = control_events.recv().await.expect("control runtime event");
        assert!(control_message.contains("/private/recordings"));
        assert!(control_message.contains("local-only error"));

        let public = hub.public_runtime().await;
        assert!(
            public.get("defaults").is_none(),
            "display must not receive local defaults"
        );
        assert!(
            public.get("recording").is_none(),
            "display must not receive recording details"
        );
    }

    async fn request(
        addr: std::net::SocketAddr,
        method: &str,
        path: &str,
        body: &str,
    ) -> (u16, String) {
        let mut stream = TcpStream::connect(addr).await.expect("connect");
        let payload = format!(
            "{method} {path} HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        stream.write_all(payload.as_bytes()).await.expect("write");
        let mut response = Vec::new();
        stream.read_to_end(&mut response).await.expect("read");
        let response = String::from_utf8_lossy(&response).into_owned();
        let status = response
            .lines()
            .next()
            .and_then(|line| line.split_whitespace().nth(1))
            .and_then(|value| value.parse().ok())
            .unwrap_or(0);
        let body = response
            .split_once("\r\n\r\n")
            .map(|(_, body)| body.to_owned())
            .unwrap_or_default();
        (status, body)
    }

    #[tokio::test]
    async fn control_and_display_surfaces_expose_separate_routes() {
        let hub = UiHub::new();
        hub.set_runtime(json!({
            "source": { "mode": "idle", "label": "未连接", "connected": false },
            "recording": { "active": false },
            "replay": { "active": false },
            "defaults": { "record_directory": "/private/recordings", "display_port": 21919 },
            "error": null
        }))
        .await;

        let display_listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("display bind");
        let display_addr = display_listener.local_addr().expect("display addr");
        let display_task = tokio::spawn(serve_display(display_listener, hub.clone()));
        let control_listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("control bind");
        let control_addr = control_listener.local_addr().expect("control addr");
        let control_task = tokio::spawn(serve_control(control_listener, hub.clone()));

        let (status, body) = request(display_addr, "GET", "/", "").await;
        assert_eq!(status, 200);
        assert!(body.contains("飞船控制台"));
        assert!(DISPLAY_THEMES
            .iter()
            .any(|theme| body.contains(&format!(r#"data-theme="{theme}""#))));
        assert!(body.contains(r#"<meta name="sc-theme-fallback" content="1" />"#));
        let (_, body) = request(display_addr, "GET", "/?theme=origin&demo=1", "").await;
        assert!(body.contains(r#"data-theme="origin" data-view="ship""#));
        assert!(!body.contains(r#"name="sc-theme-fallback""#));
        hub.publish_snapshot(
            json!({"vehicle":{"class_name":"ORIG_600i"}}),
            json!({}),
            json!({}),
        )
        .await;
        let (_, body) = request(display_addr, "GET", "/", "").await;
        assert!(body.contains(r#"data-theme="origin""#));
        assert!(!body.contains(r#"name="sc-theme-fallback""#));
        let (_, body) = request(display_addr, "GET", "/?theme=rsi-mk2", "").await;
        assert!(body.contains(r#"data-theme="rsi-mk2""#));
        assert!(!body.contains(r#"name="sc-theme-fallback""#));
        for vehicle in [
            json!({"class_name":"DRAK_Cutlass_Black"}),
            json!({"manufacturer":"Drake Interplanetary"}),
        ] {
            assert_eq!(
                initial_theme("", &json!({"vehicle":vehicle})),
                ("drake", false)
            );
        }
        for state in [
            json!({}),
            json!({"vehicle":{"class_name":"ANVL_Arrow"}}),
            json!({"vehicle":{"manufacturer":"Anvil Aerospace"}}),
        ] {
            let (theme, fallback) = initial_theme("", &state);
            assert!(DISPLAY_THEMES.contains(&theme));
            assert!(fallback);
        }
        assert_eq!(initial_theme("demo=1", &json!({})), ("rsi-mk2", false));
        let (_, body) = request(display_addr, "GET", "/?theme=drake&demo=1", "").await;
        assert!(body.contains(r#"data-theme="drake" data-view="ship""#));
        for path in [
            "/drake-reveal.js",
            "/drake-reveal.css",
            "/themes/drake.css",
            "/assets/drake-mark.svg",
        ] {
            assert_eq!(request(display_addr, "GET", path, "").await.0, 200);
            assert_eq!(request(control_addr, "GET", path, "").await.0, 404);
        }
        let (status, _) = request(display_addr, "POST", "/api/source/forget", "{}").await;
        assert_eq!(status, 404);
        let (status, _) = request(display_addr, "GET", "/control.js", "").await;
        assert_eq!(status, 404);
        let (status, _) = request(display_addr, "GET", "/observer/", "").await;
        assert_eq!(status, 404);
        let (status, _) = request(display_addr, "POST", "/api/source/demo", "{}").await;
        assert_eq!(status, 404);
        let (status, _) = request(display_addr, "POST", "/api/source/disconnect", "{}").await;
        assert_eq!(status, 404);
        let (status, _) = request(display_addr, "POST", "/api/settings", "{}").await;
        assert_eq!(status, 404);
        let (status, _) = request(display_addr, "POST", "/api/replay", "{}").await;
        assert_eq!(status, 404);
        let (status, _) = request(display_addr, "POST", "/api/recordings", "{}").await;
        assert_eq!(status, 404);
        let (status, body) = request(display_addr, "GET", "/api/session", "").await;
        assert_eq!(status, 200);
        assert!(!body.contains("/private/recordings"));
        let (status, body) = request(
            display_addr,
            "POST",
            "/api/actions/trigger",
            r#"{"action_name":""}"#,
        )
        .await;
        assert_eq!(status, 200);
        assert!(body.contains("action_name is required"));

        let (status, body) = request(control_addr, "GET", "/", "").await;
        assert_eq!(status, 200);
        assert!(body.contains("遥测控制面"));
        assert!(body.contains("demo-source"));
        let mut commands = hub.take_control_receiver().expect("control receiver");
        let (status, _) = request(control_addr, "POST", "/api/source/demo", "{}").await;
        assert_eq!(status, 200);
        assert!(matches!(commands.try_recv(), Ok(ControlCommand::Demo)));
        let (status, _) = request(control_addr, "GET", "/control.js", "").await;
        assert_eq!(status, 200);
        let (status, _) = request(control_addr, "GET", "/observer/", "").await;
        assert_eq!(status, 200);
        let (status, _) = request(control_addr, "GET", "/app.js", "").await;
        assert_eq!(status, 404);
        let (status, body) = request(control_addr, "GET", "/api/session", "").await;
        assert_eq!(status, 200);
        assert!(body.contains("/private/recordings"));

        display_task.abort();
        control_task.abort();
    }

    #[tokio::test]
    async fn control_applies_settings_and_display_cannot_access_serial_ports() {
        let hub = UiHub::new();
        let mut commands = hub.take_control_receiver().expect("control receiver");
        let display_listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("display bind");
        let display_addr = display_listener.local_addr().expect("display addr");
        let display_task = tokio::spawn(serve_display(display_listener, hub.clone()));
        let control_listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("control bind");
        let control_addr = control_listener.local_addr().expect("control addr");
        let control_task = tokio::spawn(serve_control(control_listener, hub.clone()));

        let (status, _) = request(display_addr, "GET", "/api/serial/ports", "").await;
        assert_eq!(status, 404);
        let body = r#"{"display_port":23919,"telemetry_host":"localhost","telemetry_port":2943,"pad_tcp_enabled":true,"pad_port":4050,"pad_serial_enabled":true,"pad_serial_port":"COM7","pad_baud":115200,"record_directory":"captures","record_segment_mb":72}"#;
        let client =
            tokio::spawn(async move { request(control_addr, "POST", "/api/settings", body).await });
        let command = commands.recv().await.expect("settings command");
        match command {
            ControlCommand::UpdateSettings { settings, reply } => {
                assert_eq!(settings.display_port, 23919);
                assert_eq!(settings.telemetry_host, "localhost");
                assert_eq!(settings.telemetry_port, 2943);
                assert!(settings.pad_tcp_enabled);
                assert_eq!(settings.pad_port, 4050);
                assert!(settings.pad_serial_enabled);
                assert_eq!(settings.pad_serial_port, "COM7");
                assert_eq!(settings.record_segment_mb, 72);
                reply.send(Ok(())).expect("reply");
            }
            _ => panic!("expected UpdateSettings"),
        }
        let (status, body) = client.await.expect("client");
        assert_eq!(status, 200);
        assert!(body.contains(r#""ok":true"#));

        let (status, _) = request(
            control_addr,
            "POST",
            "/api/settings",
            r#"{"display_port":0}"#,
        )
        .await;
        assert_eq!(status, 400);
        display_task.abort();
        control_task.abort();
    }

    #[tokio::test]
    async fn control_uploads_jsonl_recordings_and_display_cannot() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let upload_dir =
            std::env::temp_dir().join(format!("sc-pad-upload-{}-{nonce}", std::process::id()));
        let hub = UiHub::new();
        let display_listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("display bind");
        let display_addr = display_listener.local_addr().expect("display addr");
        let display_task = tokio::spawn(serve_display(display_listener, hub.clone()));
        let control_listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("control bind");
        let control_addr = control_listener.local_addr().expect("control addr");
        let control_task = tokio::spawn(serve_control(control_listener, hub.clone()));

        let directory = upload_dir.to_string_lossy();
        let upload_route =
            format!("/api/recordings/upload?directory={directory}&filename=uploaded.jsonl");
        let (status, _) = request(display_addr, "POST", &upload_route, "{}\n").await;
        assert_eq!(status, 404);
        assert!(!upload_dir.join("uploaded.jsonl").exists());

        let (status, body) = request(control_addr, "POST", &upload_route, "{}\n").await;
        assert_eq!(status, 200);
        assert!(body.contains("\"ok\":true"));
        assert!(body.contains("uploaded.jsonl"));
        assert_eq!(
            fs::read_to_string(upload_dir.join("uploaded.jsonl")).expect("uploaded file"),
            "{}\n"
        );

        let (status, body) = request(control_addr, "POST", &upload_route, "{}\n").await;
        assert_eq!(status, 409);
        assert!(body.contains("同名文件"));

        let rejected_route =
            format!("/api/recordings/upload?directory={directory}&filename=..%2Fescape.jsonl");
        let (status, _) = request(control_addr, "POST", &rejected_route, "{}\n").await;
        assert_eq!(status, 400);
        assert!(!upload_dir.join("escape.jsonl").exists());

        display_task.abort();
        control_task.abort();
        fs::remove_dir_all(upload_dir).expect("cleanup");
    }
}

pub async fn serve_display(listener: TcpListener, hub: UiHub) {
    serve(listener, hub, Surface::Display).await;
}

pub async fn serve_control(listener: TcpListener, hub: UiHub) {
    serve(listener, hub, Surface::Control).await;
}

async fn serve(listener: TcpListener, hub: UiHub, surface: Surface) {
    loop {
        match listener.accept().await {
            Ok((stream, _)) => {
                let hub = hub.clone();
                tokio::spawn(async move {
                    if let Err(error) = handle_connection(stream, hub, surface).await {
                        if error.kind() != ErrorKind::ConnectionReset
                            && error.kind() != ErrorKind::BrokenPipe
                        {
                            eprintln!("UI connection error: {error}");
                        }
                    }
                });
            }
            Err(error) => {
                eprintln!("{surface:?} listener error: {error}");
            }
        }
    }
}

struct HttpRequest {
    method: String,
    path: String,
    query: String,
    json_content: bool,
    body: Vec<u8>,
}

async fn read_request(stream: &mut TcpStream) -> std::io::Result<HttpRequest> {
    let mut request = Vec::with_capacity(2048);
    let mut headers_end = None;
    let mut buffer = [0_u8; 2048];
    while headers_end.is_none() {
        let read = timeout(Duration::from_secs(5), stream.read(&mut buffer))
            .await
            .map_err(|_| std::io::Error::new(ErrorKind::TimedOut, "request timed out"))??;
        if read == 0 {
            break;
        }
        request.extend_from_slice(&buffer[..read]);
        headers_end = request
            .windows(4)
            .position(|window| window == b"\r\n\r\n")
            .map(|index| index + 4);
        if request.len() > 16 * 1024 && headers_end.is_none() {
            return Err(std::io::Error::new(
                ErrorKind::InvalidData,
                "request headers too large",
            ));
        }
    }
    let Some(headers_end) = headers_end else {
        return Err(std::io::Error::new(
            ErrorKind::UnexpectedEof,
            "incomplete request",
        ));
    };
    let header_text = String::from_utf8_lossy(&request[..headers_end]);
    let mut lines = header_text.lines();
    let mut request_line = lines.next().unwrap_or_default().split_whitespace();
    let method = request_line.next().unwrap_or_default().to_owned();
    let target = request_line.next().unwrap_or("/");
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let path = path.to_owned();
    let query = query.to_owned();
    let body_limit = if method == "POST" && path == "/api/recordings/upload" {
        MAX_UPLOAD_BODY
    } else {
        MAX_REQUEST_BODY
    };

    let json_content = lines.clone().any(|line| {
        line.split_once(':').is_some_and(|(name, value)| {
            name.eq_ignore_ascii_case("content-type")
                && value
                    .split(';')
                    .next()
                    .unwrap_or_default()
                    .trim()
                    .eq_ignore_ascii_case("application/json")
        })
    });
    let content_length = lines
        .find_map(|line| {
            let (name, value) = line.split_once(':')?;
            name.eq_ignore_ascii_case("content-length")
                .then(|| value.trim().parse::<usize>().ok())
                .flatten()
        })
        .unwrap_or(0);
    if content_length > body_limit {
        return Err(std::io::Error::new(
            ErrorKind::InvalidData,
            "request body too large",
        ));
    }
    let mut body = Vec::with_capacity(content_length);
    body.extend_from_slice(&request[headers_end..]);
    while body.len() < content_length {
        let remaining = content_length - body.len();
        let max_read = buffer.len().min(remaining);
        let read = timeout(Duration::from_secs(5), stream.read(&mut buffer[..max_read]))
            .await
            .map_err(|_| std::io::Error::new(ErrorKind::TimedOut, "request body timed out"))??;
        if read == 0 {
            break;
        }
        body.extend_from_slice(&buffer[..read]);
    }
    body.truncate(content_length);
    Ok(HttpRequest {
        method,
        path,
        query,
        json_content,
        body,
    })
}

fn request_json(request: &HttpRequest) -> Value {
    serde_json::from_slice(&request.body).unwrap_or_else(|_| json!({}))
}

async fn send_json(stream: &mut TcpStream, status: &str, value: &Value) -> std::io::Result<()> {
    let body = serde_json::to_vec(value).unwrap_or_else(|_| b"{}".to_vec());
    write_response(
        stream,
        status,
        "application/json; charset=utf-8",
        &body,
        false,
    )
    .await
}

async fn send_control(
    stream: &mut TcpStream,
    hub: &UiHub,
    command: ControlCommand,
) -> std::io::Result<()> {
    match hub.send_control(command) {
        Ok(()) => send_json(stream, "200 OK", &json!({"ok": true})).await,
        Err(error) => {
            send_json(
                stream,
                "503 Service Unavailable",
                &json!({"ok": false, "error": error}),
            )
            .await
        }
    }
}

const DISPLAY_THEMES: [&str; 3] = ["rsi-mk2", "origin", "drake"];

fn random_fallback_theme() -> &'static str {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};

    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let mut hasher = RandomState::new().build_hasher();
    hasher.write_u128(nanos);
    DISPLAY_THEMES[(hasher.finish() % DISPLAY_THEMES.len() as u64) as usize]
}

// Mirror matchedTheme() so the first paint already uses the selected theme.
// The boolean reports whether the theme came from the random unknown-ship fallback.
fn initial_theme(query: &str, state: &Value) -> (&'static str, bool) {
    match query_value(query, "theme").as_deref() {
        Some("origin") => return ("origin", false),
        Some("drake") => return ("drake", false),
        Some("rsi-mk2") => return ("rsi-mk2", false),
        _ => {}
    }
    if query_value(query, "demo").as_deref() == Some("1") {
        return ("rsi-mk2", false);
    }
    let vehicle = &state["vehicle"];
    let maker = vehicle["manufacturer"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    let class = vehicle["class_name"]
        .as_str()
        .unwrap_or_default()
        .to_ascii_lowercase();
    let prefix = class.split_once('_').map(|(prefix, _)| prefix);
    let matches_maker = |name: &str, suffix: &str| {
        maker.strip_prefix(name).is_some_and(|tail| {
            tail.is_empty() || tail.starts_with([' ', '_', '-']) || tail.starts_with(suffix)
        })
    };
    if maker.starts_with("德雷克")
        || matches_maker("drake", "interplanetary")
        || matches_maker("drak", "interplanetary")
        || matches!(prefix, Some("drak" | "drake"))
    {
        ("drake", false)
    } else if maker.starts_with("起源")
        || matches_maker("origin", "jumpworks")
        || matches_maker("orig", "jumpworks")
        || matches!(prefix, Some("orig" | "origin"))
    {
        ("origin", false)
    } else {
        (random_fallback_theme(), true)
    }
}

async fn handle_connection(
    mut stream: TcpStream,
    hub: UiHub,
    surface: Surface,
) -> std::io::Result<()> {
    let _ = stream.set_nodelay(true);
    let request = read_request(&mut stream).await?;
    let method = request.method.as_str();
    let path = request.path.as_str();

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
        "/" | "/index.html" if surface == Surface::Display => {
            let (theme, fallback) = initial_theme(&request.query, &hub.latest.read().await.state);
            let mut html = String::from(RSI_INDEX_HTML);
            if theme != "rsi-mk2" {
                let (brand, ship) = match theme {
                    "drake" => ("Drake", "黑弯刀"),
                    _ => ("Origin", "600i"),
                };
                html = html
                    .replacen(
                        r#"data-theme="rsi-mk2""#,
                        &format!(r#"data-theme="{theme}""#),
                        1,
                    )
                    .replacen("RSI 飞船控制台", &format!("{brand} 飞船控制台"), 1)
                    .replacen("宙斯 Mk II ES", ship, 1);
            }
            if fallback {
                html = html.replacen(
                    r#"<script src="./theme-init.js"#,
                    "<meta name=\"sc-theme-fallback\" content=\"1\" />\n  <script src=\"./theme-init.js",
                    1,
                );
            }
            write_response(
                &mut stream,
                "200 OK",
                "text/html; charset=utf-8",
                html.as_bytes(),
                true,
            )
            .await
        }
        "/" | "/index.html" | "/control/" if surface == Surface::Control => {
            write_response(
                &mut stream,
                "200 OK",
                "text/html; charset=utf-8",
                CONTROL_INDEX_HTML.as_bytes(),
                true,
            )
            .await
        }
        "/control.js" if surface == Surface::Control => {
            write_response(
                &mut stream,
                "200 OK",
                "text/javascript; charset=utf-8",
                CONTROL_APP_JS.as_bytes(),
                true,
            )
            .await
        }
        "/control.css" if surface == Surface::Control => {
            write_response(
                &mut stream,
                "200 OK",
                "text/css; charset=utf-8",
                CONTROL_STYLES_CSS.as_bytes(),
                true,
            )
            .await
        }
        "/app.js"
        | "/origin-glass.js"
        | "/theme-init.js"
        | "/ship-presentation.js"
        | "/rsi-reveal.js"
        | "/drake-reveal.js"
        | "/origin-reveal.js"
        | "/quantum-flight.js"
            if surface == Surface::Display =>
        {
            write_response(
                &mut stream,
                "200 OK",
                "text/javascript; charset=utf-8",
                match path {
                    "/theme-init.js" => include_bytes!("../web/theme-init.js"),
                    "/ship-presentation.js" => include_bytes!("../web/ship-presentation.js"),
                    "/quantum-flight.js" => include_bytes!("../web/quantum-flight.js"),
                    "/rsi-reveal.js" => include_bytes!("../web/rsi-reveal.js"),
                    "/drake-reveal.js" => include_bytes!("../web/drake-reveal.js"),
                    "/origin-reveal.js" => include_bytes!("../web/origin-reveal.js"),
                    "/origin-glass.js" => include_bytes!("../web/origin-glass.js"),
                    _ => RSI_APP_JS.as_bytes(),
                },
                true,
            )
            .await
        }
        "/styles.css" if surface == Surface::Display => {
            write_response(
                &mut stream,
                "200 OK",
                "text/css; charset=utf-8",
                RSI_STYLES_CSS.as_bytes(),
                true,
            )
            .await
        }
        "/themes/rsi.css"
        | "/themes/drake.css"
        | "/themes/origin.css"
        | "/themes/rsi-mk2.css"
        | "/themes/walk-holo.css"
        | "/rsi-reveal.css"
        | "/drake-reveal.css"
        | "/origin-reveal.css"
            if surface == Surface::Display =>
        {
            write_response(
                &mut stream,
                "200 OK",
                "text/css; charset=utf-8",
                match path {
                    "/themes/drake.css" => include_str!("../web/themes/drake.css"),
                    "/themes/origin.css" => ORIGIN_CSS,
                    "/themes/rsi-mk2.css" => RSI_MK2_CSS,
                    "/themes/walk-holo.css" => WALK_HOLO_CSS,
                    "/rsi-reveal.css" => RSI_REVEAL_CSS,
                    "/drake-reveal.css" => include_str!("../web/drake-reveal.css"),
                    "/origin-reveal.css" => include_str!("../web/origin-reveal.css"),
                    _ => RSI_THEME_CSS,
                }
                .as_bytes(),
                true,
            )
            .await
        }
        "/assets/shared-icons.svg"
        | "/assets/drake-mark.svg"
        | "/assets/origin-logo.svg"
        | "/assets/rsi-logo.svg"
            if surface == Surface::Display =>
        {
            write_response(
                &mut stream,
                "200 OK",
                "image/svg+xml; charset=utf-8",
                match path {
                    "/assets/shared-icons.svg" => include_bytes!("../web/assets/shared-icons.svg"),
                    "/assets/drake-mark.svg" => include_bytes!("../web/assets/drake-mark.svg"),
                    "/assets/origin-logo.svg" => ORIGIN_LOGO_SVG.as_bytes(),
                    _ => RSI_LOGO_SVG.as_bytes(),
                },
                false,
            )
            .await
        }
        "/assets/rsi-logo-revealed.svg" if surface == Surface::Display => {
            let revealed_logo = RSI_LOGO_SVG.replace("fill:#808285", "fill:#e7f1fa");
            write_response(
                &mut stream,
                "200 OK",
                "image/svg+xml; charset=utf-8",
                revealed_logo.as_bytes(),
                false,
            )
            .await
        }
        "/vendor/three.core.js" if surface == Surface::Display => {
            write_response(
                &mut stream,
                "200 OK",
                "text/javascript; charset=utf-8",
                RSI_THREE_CORE_JS.as_bytes(),
                false,
            )
            .await
        }
        "/vendor/three.module.min.js" if surface == Surface::Display => {
            write_response(
                &mut stream,
                "200 OK",
                "text/javascript; charset=utf-8",
                RSI_THREE_MODULE_JS.as_bytes(),
                false,
            )
            .await
        }
        "/observer" | "/observer/" | "/observer/index.html" if surface == Surface::Control => {
            write_response(
                &mut stream,
                "200 OK",
                "text/html; charset=utf-8",
                OBSERVER_INDEX_HTML.as_bytes(),
                true,
            )
            .await
        }
        "/observer/app.js" if surface == Surface::Control => {
            write_response(
                &mut stream,
                "200 OK",
                "text/javascript; charset=utf-8",
                OBSERVER_APP_JS.as_bytes(),
                true,
            )
            .await
        }
        "/observer/styles.css" if surface == Surface::Control => {
            write_response(
                &mut stream,
                "200 OK",
                "text/css; charset=utf-8",
                OBSERVER_STYLES_CSS.as_bytes(),
                true,
            )
            .await
        }
        "/events" => serve_events(stream, hub, surface).await,
        "/api/session" if method == "GET" => {
            let snapshot = hub.latest.read().await.clone();
            let runtime = if surface == Surface::Control {
                hub.runtime().await
            } else {
                hub.public_runtime().await
            };
            send_json(
                &mut stream,
                "200 OK",
                &json!({
                    "revision": snapshot.revision,
                    "state": snapshot.state,
                    "meta": snapshot.meta,
                    "status": snapshot.status,
                    "runtime": runtime,
                }),
            )
            .await
        }
        "/api/state" if method == "GET" => {
            let snapshot = hub.latest.read().await.clone();
            send_json(
                &mut stream,
                "200 OK",
                &json!({
                    "revision": snapshot.revision,
                    "state": snapshot.state,
                    "meta": snapshot.meta,
                    "status": snapshot.status,
                }),
            )
            .await
        }
        "/api/actions" if method == "GET" => {
            let actions = hub.actions.read().await.clone();
            send_json(
                &mut stream,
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
            .await
        }
        "/api/actions/trigger" if method == "POST" => {
            let input = request_json(&request);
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
            send_json(&mut stream, "200 OK", &result).await
        }
        "/api/hotkeys" if method == "POST" => {
            let input = request_json(&request);
            let name = input.get("name").and_then(Value::as_str).unwrap_or("");
            match crate::terminal::send_web_hotkey(&hub, name).await {
                Ok(()) => send_json(&mut stream, "200 OK", &json!({"ok": true})).await,
                Err(error) => {
                    send_json(
                        &mut stream,
                        "400 Bad Request",
                        &json!({"ok": false, "error": error}),
                    )
                    .await
                }
            }
        }
        "/api/source/live" | "/api/source/forget"
            if method == "POST" && surface == Surface::Control =>
        {
            let input = request_json(&request);
            if !request.json_content {
                return send_json(
                    &mut stream,
                    "415 Unsupported Media Type",
                    &json!({"ok":false,"error":"需要 JSON 请求"}),
                )
                .await;
            }
            if path == "/api/source/forget" {
                return send_control(&mut stream, &hub, ControlCommand::ForgetPassphrase).await;
            }
            let passphrase = input
                .get("passphrase")
                .and_then(Value::as_str)
                .map(str::trim);
            match passphrase {
                Some("") if hub.runtime.read().await["passphrase_saved"] != true => {
                    send_json(
                        &mut stream,
                        "400 Bad Request",
                        &json!({"ok":false,"error":"请输入游戏遥测口令"}),
                    )
                    .await
                }
                Some(value) if sc_telemetry_client::Passphrase::parse(value).is_ok() => {
                    send_control(
                        &mut stream,
                        &hub,
                        ControlCommand::ConnectLive {
                            passphrase: value.to_owned(),
                        },
                    )
                    .await
                }
                _ => {
                    send_json(
                        &mut stream,
                        "400 Bad Request",
                        &json!({"ok":false,"error":"遥测口令格式无效"}),
                    )
                    .await
                }
            }
        }
        "/api/source/mock" if method == "POST" && surface == Surface::Control => {
            send_control(&mut stream, &hub, ControlCommand::ConnectMock).await
        }
        "/api/source/demo" if method == "POST" && surface == Surface::Control => {
            send_control(&mut stream, &hub, ControlCommand::Demo).await
        }
        "/api/source/disconnect" if method == "POST" && surface == Surface::Control => {
            send_control(&mut stream, &hub, ControlCommand::Disconnect).await
        }
        "/api/settings" if method == "POST" && surface == Surface::Control => {
            if !request.json_content {
                return send_json(
                    &mut stream,
                    "415 Unsupported Media Type",
                    &json!({"ok": false, "error": "需要 JSON 请求"}),
                )
                .await;
            }
            let settings = match crate::config::Settings::from_json(&request_json(&request)) {
                Ok(settings) => settings,
                Err(error) => {
                    return send_json(
                        &mut stream,
                        "400 Bad Request",
                        &json!({"ok": false, "error": error}),
                    )
                    .await
                }
            };
            let (reply, result) = oneshot::channel();
            if let Err(error) = hub.send_control(ControlCommand::UpdateSettings { settings, reply })
            {
                return send_json(
                    &mut stream,
                    "503 Service Unavailable",
                    &json!({"ok": false, "error": error}),
                )
                .await;
            }
            let response = match timeout(Duration::from_secs(3), result).await {
                Ok(Ok(Ok(()))) => json!({"ok": true}),
                Ok(Ok(Err(error))) => json!({"ok": false, "error": error}),
                _ => json!({"ok": false, "error": "配置应用超时"}),
            };
            let status = if response["ok"] == true {
                "200 OK"
            } else {
                "400 Bad Request"
            };
            send_json(&mut stream, status, &response).await
        }
        "/api/serial/ports" if method == "GET" && surface == Surface::Control => {
            match serialport::available_ports() {
                Ok(ports) => send_json(
                    &mut stream,
                    "200 OK",
                    &json!({
                        "ok": true,
                        "ports": ports.into_iter().map(|port| port.port_name).collect::<Vec<_>>(),
                    }),
                )
                .await,
                Err(error) => {
                    send_json(
                        &mut stream,
                        "500 Internal Server Error",
                        &json!({"ok": false, "error": error.to_string()}),
                    )
                    .await
                }
            }
        }
        "/api/replay" if method == "POST" && surface == Surface::Control => {
            let input = request_json(&request);
            let action = input.get("action").and_then(Value::as_str).unwrap_or("");
            match action {
                "play" => send_control(&mut stream, &hub, ControlCommand::ReplayPlay).await,
                "pause" => send_control(&mut stream, &hub, ControlCommand::ReplayPause).await,
                "stop" => send_control(&mut stream, &hub, ControlCommand::StopReplay).await,
                "speed" => {
                    let speed = input.get("speed").and_then(Value::as_f64).unwrap_or(1.0);
                    if !(0.25..=32.0).contains(&speed) {
                        send_json(
                            &mut stream,
                            "400 Bad Request",
                            &json!({"ok": false, "error": "回放速度需要在 0.25x～32x 之间"}),
                        )
                        .await
                    } else {
                        send_control(&mut stream, &hub, ControlCommand::ReplaySetSpeed { speed })
                            .await
                    }
                }
                "seek_frame" => {
                    let index = input.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
                    send_control(&mut stream, &hub, ControlCommand::ReplaySeekFrame { index }).await
                }
                "seek_stage" => {
                    let stage = input.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
                    send_control(&mut stream, &hub, ControlCommand::ReplaySeekStage { stage }).await
                }
                "load" => {
                    let Some(path) = input.get("path").and_then(Value::as_str).map(str::trim)
                    else {
                        return send_json(
                            &mut stream,
                            "400 Bad Request",
                            &json!({"ok": false, "error": "请选择录制文件"}),
                        )
                        .await;
                    };
                    if path.is_empty() {
                        return send_json(
                            &mut stream,
                            "400 Bad Request",
                            &json!({"ok": false, "error": "请选择录制文件"}),
                        )
                        .await;
                    }
                    let path = PathBuf::from(path);
                    if !path.is_file() {
                        return send_json(
                            &mut stream,
                            "404 Not Found",
                            &json!({"ok": false, "error": format!("{} 不存在", path.display())}),
                        )
                        .await;
                    }
                    let speed = input
                        .get("speed")
                        .and_then(Value::as_f64)
                        .filter(|speed| (0.25..=32.0).contains(speed))
                        .unwrap_or(1.0);
                    send_control(
                        &mut stream,
                        &hub,
                        ControlCommand::StartReplay { path, speed },
                    )
                    .await
                }
                _ => {
                    send_json(
                        &mut stream,
                        "400 Bad Request",
                        &json!({"ok": false, "error": "未知回放操作"}),
                    )
                    .await
                }
            }
        }
        "/api/recordings" if method == "POST" && surface == Surface::Control => {
            let input = request_json(&request);
            let requested = input
                .get("directory")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(PathBuf::from)
                .or_else(|| {
                    hub.runtime
                        .try_read()
                        .ok()
                        .and_then(|runtime| {
                            runtime
                                .pointer("/defaults/record_directory")
                                .and_then(Value::as_str)
                                .map(str::to_owned)
                        })
                        .map(PathBuf::from)
                })
                .unwrap_or_else(|| PathBuf::from("recordings"));
            let result = list_recordings(&requested);
            match result {
                Ok(files) => {
                    send_json(
                        &mut stream,
                        "200 OK",
                        &json!({
                            "ok": true,
                            "directory": requested,
                            "files": files,
                        }),
                    )
                    .await
                }
                Err(error) => {
                    send_json(
                        &mut stream,
                        "400 Bad Request",
                        &json!({"ok": false, "error": error}),
                    )
                    .await
                }
            }
        }
        "/api/recordings/start" if method == "POST" && surface == Surface::Control => {
            let input = request_json(&request);
            let directory = input
                .get("directory")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty());
            let name = input
                .get("name")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty());
            let segment_mb = input
                .get("segment_mb")
                .and_then(Value::as_u64)
                .unwrap_or(crate::capture::DEFAULT_SEGMENT_MB);
            let (Some(directory), Some(name)) = (directory, name) else {
                return send_json(
                    &mut stream,
                    "400 Bad Request",
                    &json!({"ok": false, "error": "请填写录制目录和文件名"}),
                )
                .await;
            };
            if name.contains('/') || name.contains('\\') || name.contains("..") {
                return send_json(
                    &mut stream,
                    "400 Bad Request",
                    &json!({"ok": false, "error": "文件名不能包含路径"}),
                )
                .await;
            }
            if let Err(error) = crate::capture::validate_segment_mb(segment_mb) {
                return send_json(
                    &mut stream,
                    "400 Bad Request",
                    &json!({"ok": false, "error": error}),
                )
                .await;
            }
            let file_name = if name.ends_with(".jsonl") {
                name.to_owned()
            } else {
                format!("{name}.jsonl")
            };
            send_control(
                &mut stream,
                &hub,
                ControlCommand::StartRecording {
                    path: PathBuf::from(directory).join(file_name),
                    segment_mb,
                },
            )
            .await
        }
        "/api/recordings/stop" if method == "POST" && surface == Surface::Control => {
            send_control(&mut stream, &hub, ControlCommand::StopRecording).await
        }
        "/api/recordings/upload" if method == "POST" && surface == Surface::Control => {
            let filename = query_value(&request.query, "filename").unwrap_or_default();
            let requested_directory = query_value(&request.query, "directory")
                .filter(|value| !value.trim().is_empty())
                .map(PathBuf::from)
                .or_else(|| {
                    hub.runtime.try_read().ok().and_then(|runtime| {
                        runtime
                            .pointer("/defaults/record_directory")
                            .and_then(Value::as_str)
                            .map(PathBuf::from)
                    })
                })
                .unwrap_or_else(|| PathBuf::from("recordings"));
            match store_uploaded_recording(&requested_directory, &filename, &request.body) {
                Ok((path, size_bytes)) => {
                    send_json(
                        &mut stream,
                        "200 OK",
                        &json!({
                            "ok": true,
                            "file": {
                                "name": filename,
                                "path": path,
                                "size_bytes": size_bytes,
                            },
                        }),
                    )
                    .await
                }
                Err(UploadError::Invalid(error)) => {
                    send_json(
                        &mut stream,
                        "400 Bad Request",
                        &json!({"ok": false, "error": error}),
                    )
                    .await
                }
                Err(UploadError::Conflict(error)) => {
                    send_json(
                        &mut stream,
                        "409 Conflict",
                        &json!({"ok": false, "error": error}),
                    )
                    .await
                }
                Err(UploadError::Io(error)) => {
                    send_json(
                        &mut stream,
                        "500 Internal Server Error",
                        &json!({"ok": false, "error": error}),
                    )
                    .await
                }
            }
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

enum UploadError {
    Invalid(String),
    Conflict(String),
    Io(String),
}

fn store_uploaded_recording(
    directory: &Path,
    filename: &str,
    body: &[u8],
) -> Result<(PathBuf, u64), UploadError> {
    if filename.is_empty()
        || filename.trim() != filename
        || filename.len() > 240
        || filename.contains('/')
        || filename.contains('\\')
        || filename.contains("..")
        || filename.contains('\0')
    {
        return Err(UploadError::Invalid(
            "录制文件名无效，请选择 .jsonl 文件".to_owned(),
        ));
    }
    if !filename.to_ascii_lowercase().ends_with(".jsonl") {
        return Err(UploadError::Invalid(
            "只能上传 .jsonl 格式的遥测录制文件".to_owned(),
        ));
    }
    if body.is_empty() {
        return Err(UploadError::Invalid("录制文件是空的".to_owned()));
    }

    let resolved = if directory.is_absolute() {
        directory.to_path_buf()
    } else {
        std::env::current_dir()
            .map_err(|error| UploadError::Io(error.to_string()))?
            .join(directory)
    };
    fs::create_dir_all(&resolved)
        .map_err(|error| UploadError::Io(format!("{}: {error}", resolved.display())))?;
    let target = resolved.join(filename);
    if target.exists() {
        return Err(UploadError::Conflict(format!(
            "录制目录中已有同名文件：{filename}"
        )));
    }

    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let temp_path = resolved.join(format!(
        ".{filename}.upload-{}-{nonce}.tmp",
        std::process::id()
    ));
    let write_result = (|| -> std::io::Result<()> {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp_path)?;
        file.write_all(body)?;
        file.sync_all()
    })();
    if let Err(error) = write_result {
        let _ = fs::remove_file(&temp_path);
        return Err(UploadError::Io(format!("保存上传文件失败: {error}")));
    }
    if let Err(error) = fs::rename(&temp_path, &target) {
        let _ = fs::remove_file(&temp_path);
        return Err(UploadError::Io(format!("保存上传文件失败: {error}")));
    }
    Ok((target, body.len() as u64))
}

fn query_value(query: &str, wanted: &str) -> Option<String> {
    query.split('&').find_map(|pair| {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        (percent_decode(key) == wanted).then(|| percent_decode(value))
    })
}

fn percent_decode(value: &str) -> String {
    fn hex_digit(byte: u8) -> Option<u8> {
        match byte {
            b'0'..=b'9' => Some(byte - b'0'),
            b'a'..=b'f' => Some(byte - b'a' + 10),
            b'A'..=b'F' => Some(byte - b'A' + 10),
            _ => None,
        }
    }

    let bytes = value.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'+' => {
                decoded.push(b' ');
                index += 1;
            }
            b'%' if index + 2 < bytes.len() => {
                match (hex_digit(bytes[index + 1]), hex_digit(bytes[index + 2])) {
                    (Some(high), Some(low)) => {
                        decoded.push((high << 4) | low);
                        index += 3;
                    }
                    _ => {
                        decoded.push(b'%');
                        index += 1;
                    }
                }
            }
            byte => {
                decoded.push(byte);
                index += 1;
            }
        }
    }
    String::from_utf8_lossy(&decoded).into_owned()
}

fn list_recordings(directory: &Path) -> Result<Vec<Value>, String> {
    let resolved = if directory.is_absolute() {
        directory.to_path_buf()
    } else {
        std::env::current_dir()
            .map_err(|error| error.to_string())?
            .join(directory)
    };
    let mut files = Vec::new();
    for group in crate::replay::recording_groups(&resolved)? {
        let path = &group.paths[0];
        let mut size = 0;
        let mut modified_at_ms = 0;
        for part in &group.paths {
            let metadata = part
                .metadata()
                .map_err(|error| format!("{}: {error}", part.display()))?;
            size += metadata.len();
            if let Some(time) = metadata
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            {
                modified_at_ms = modified_at_ms.max(time.as_millis() as u64);
            }
        }
        files.push(json!({
            "name": path.file_name().unwrap_or_default().to_string_lossy(),
            "path": path,
            "parts": group.paths,
            "incomplete": group.incomplete,
            "size_bytes": size,
            "modified_at_ms": modified_at_ms,
        }));
    }
    files.sort_by(|left, right| {
        right["modified_at_ms"]
            .as_u64()
            .cmp(&left["modified_at_ms"].as_u64())
    });
    files.truncate(MAX_SEGMENT_LIST);
    Ok(files)
}

async fn sync_events(hub: &UiHub, surface: Surface) -> (broadcast::Receiver<String>, String) {
    // Subscribe before reading state so no delta can fall between the two.
    let receiver = match surface {
        Surface::Control => hub.control_events.subscribe(),
        Surface::Display => hub.events.subscribe(),
    };
    let snapshot = hub.latest.read().await.clone();
    let runtime = match surface {
        Surface::Control => hub.runtime().await,
        Surface::Display => hub.public_runtime().await,
    };
    let mut message = sse(
        "snapshot",
        &json!({
            "revision": snapshot.revision,
            "state": snapshot.state,
            "meta": snapshot.meta,
            "status": snapshot.status,
        }),
    );
    message.push_str(&sse("runtime", &runtime));
    (receiver, message)
}

async fn next_event(
    hub: &UiHub,
    surface: Surface,
    receiver: &mut broadcast::Receiver<String>,
) -> Option<String> {
    match receiver.recv().await {
        Ok(message) => Some(message),
        Err(broadcast::error::RecvError::Lagged(_)) => {
            // The old cursor still points at stale deltas. Replace it along with the baseline.
            let (fresh, message) = sync_events(hub, surface).await;
            *receiver = fresh;
            Some(message)
        }
        Err(broadcast::error::RecvError::Closed) => None,
    }
}

async fn serve_events(mut stream: TcpStream, hub: UiHub, surface: Surface) -> std::io::Result<()> {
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

    let (mut receiver, initial) = sync_events(&hub, surface).await;
    stream.write_all(initial.as_bytes()).await?;
    while let Some(message) = next_event(&hub, surface, &mut receiver).await {
        stream.write_all(message.as_bytes()).await?;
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
