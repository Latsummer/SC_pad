use std::sync::Arc;

use sc_telemetry_client::{trigger_game_action, Link};
use sc_telemetry_proto::v1::TriggerableAction;
use serde_json::{json, Value};
use tokio::sync::{broadcast, mpsc, oneshot, watch, RwLock};

pub(crate) const SSE_CAPACITY: usize = 8;

pub enum ControlCommand {
    ConnectLive {
        passphrase: String,
    },
    ForgetPassphrase,
    ConnectMock,
    Demo,
    Disconnect,
    StartReplay {
        path: std::path::PathBuf,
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
        path: std::path::PathBuf,
        segment_mb: u64,
    },
    StopRecording,
    UpdateSettings {
        settings: crate::config::Settings,
        reply: oneshot::Sender<Result<(), String>>,
    },
    SaveNotifications {
        input: Value,
        reply: oneshot::Sender<Result<(), String>>,
    },
    TestNotification {
        address: String,
        reply: oneshot::Sender<Result<(), String>>,
    },
    SetWideGamut {
        enabled: bool,
        reply: oneshot::Sender<Result<(), String>>,
    },
    SetServerDebug {
        enabled: bool,
        reply: oneshot::Sender<Result<(), String>>,
    },
}

#[derive(Clone)]
pub(crate) struct UiSnapshot {
    pub(crate) revision: u64,
    pub(crate) state: Value,
    pub(crate) meta: Value,
    pub(crate) status: Value,
}

#[derive(Clone)]
pub struct UiHub {
    latest: Arc<RwLock<UiSnapshot>>,
    terminal_latest: Arc<RwLock<UiSnapshot>>,
    terminal_updates: watch::Sender<u64>,
    events: broadcast::Sender<String>,
    control_events: broadcast::Sender<String>,
    actions: Arc<RwLock<Vec<TriggerableAction>>>,
    link: Arc<RwLock<Option<Link>>>,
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
            latest: Arc::new(RwLock::new(initial.clone())),
            terminal_latest: Arc::new(RwLock::new(initial)),
            terminal_updates,
            events,
            control_events,
            actions: Arc::new(RwLock::new(Vec::new())),
            link: Arc::new(RwLock::new(None)),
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
            .map_err(|_| "遥测控制循环已经停止".to_string())
    }

    pub(crate) fn subscribe_display_events(&self) -> broadcast::Receiver<String> {
        self.events.subscribe()
    }

    pub(crate) fn subscribe_control_events(&self) -> broadcast::Receiver<String> {
        self.control_events.subscribe()
    }

    pub async fn snapshot(&self) -> UiSnapshot {
        self.latest.read().await.clone()
    }

    pub async fn runtime(&self) -> Value {
        self.runtime.read().await.clone()
    }

    pub(crate) fn runtime_snapshot(&self) -> Value {
        self.runtime
            .try_read()
            .map(|runtime| runtime.clone())
            .unwrap_or_else(|_| json!({}))
    }

    pub async fn set_runtime(&self, runtime: Value) {
        *self.runtime.write().await = runtime.clone();
        let _ = self.events.send(sse("runtime", &public_runtime(&runtime)));
        let _ = self.control_events.send(sse("runtime", &runtime));
    }

    pub(crate) async fn public_runtime(&self) -> Value {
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

    pub async fn actions(&self) -> Vec<TriggerableAction> {
        self.actions.read().await.clone()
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
            terminal.state = state.clone();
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
            return Err("game telemetry is not connected".to_string());
        };
        trigger_game_action(&link, action_name, hold_ms)
            .await
            .map(|status| format!("{status:?}"))
            .map_err(|error| error.to_string())
    }
}

pub(crate) fn sse(event: &str, data: &Value) -> String {
    format!("event: {event}\ndata: {data}\n\n")
}

fn public_runtime(runtime: &Value) -> Value {
    let replay = runtime.get("replay").cloned().unwrap_or_else(|| json!({}));
    json!({
        "source": runtime.get("source").cloned().unwrap_or_else(|| {
            json!({ "mode": "idle", "label": "未连接", "connected": false })
        }),
        "presentation": runtime.get("presentation").cloned().unwrap_or_else(|| {
            json!({ "sdr_wide_gamut": false })
        }),
        "replay": {
            "active": replay.get("active").and_then(Value::as_bool).unwrap_or(false),
            "playing": replay.get("playing").and_then(Value::as_bool).unwrap_or(false),
            "state": replay.get("state").cloned().unwrap_or(Value::Null),
            "name": replay.get("name").cloned().unwrap_or(Value::Null),
        },
    })
}
