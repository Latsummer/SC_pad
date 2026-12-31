use std::collections::VecDeque;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use sc_telemetry_client::ConnectionStatus;
use serde_json::{json, Value};

use super::{ReplayRuntime, Service};

pub(super) const FPS_WINDOW: Duration = Duration::from_secs(2);

pub(super) fn unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

pub(super) fn status_json(status: &ConnectionStatus) -> Value {
    match status {
        ConnectionStatus::Connecting => json!({
            "code": "connecting",
            "error": null,
        }),
        ConnectionStatus::Connected => json!({
            "code": "connected",
            "error": null,
        }),
        ConnectionStatus::Disconnected { last_error } => json!({
            "code": "disconnected",
            "error": last_error,
        }),
        ConnectionStatus::Unauthenticated => json!({
            "code": "unauthenticated",
            "error": null,
        }),
        ConnectionStatus::Stale => json!({
            "code": "stale",
            "error": null,
        }),
    }
}

pub(super) fn prune_frame_times(times: &mut VecDeque<Instant>, now: Instant) {
    while let Some(first) = times.front() {
        if now.duration_since(*first) > FPS_WINDOW {
            times.pop_front();
        } else {
            break;
        }
    }
}

pub(super) fn measured_fps(times: &mut VecDeque<Instant>, now: Instant) -> Option<f64> {
    prune_frame_times(times, now);
    if times.len() < 2 {
        return None;
    }
    let first = *times.front()?;
    let last = *times.back()?;
    let elapsed = last.duration_since(first).as_secs_f64();
    if elapsed <= 0.05 {
        return None;
    }
    Some((times.len() - 1) as f64 / elapsed)
}

pub(super) fn meta_with_runtime(
    base: &Value,
    frames_received: u64,
    ui_updates: u64,
    fps: Option<f64>,
    last_frame_at: Option<Instant>,
) -> Value {
    let mut map = base.as_object().cloned().unwrap_or_default();
    map.insert("frames_received".into(), json!(frames_received));
    map.insert("ui_updates".into(), json!(ui_updates));
    map.insert(
        "fps".into(),
        fps.map_or(Value::Null, |value| json!((value * 10.0).round() / 10.0)),
    );
    map.insert(
        "frame_age_ms".into(),
        last_frame_at
            .map(|instant| json!(instant.elapsed().as_millis() as u64))
            .unwrap_or(Value::Null),
    );
    Value::Object(map)
}

pub(super) fn idle_status_json() -> Value {
    json!({ "code": "idle", "error": null })
}

pub(super) fn replay_status_json() -> Value {
    json!({ "code": "replay", "error": null })
}

fn display_url(host: &str, port: u16) -> String {
    if host.contains(':') && !host.starts_with('[') {
        format!("http://[{host}]:{port}/")
    } else {
        format!("http://{host}:{port}/")
    }
}

impl Service {
    pub(super) async fn sync_runtime(&mut self) {
        let connected = self.mode == "mock"
            || (self.mode == "live"
                && matches!(
                    self.current_status.get("code").and_then(Value::as_str),
                    Some("connected" | "stale")
                ));
        let replay_summary = self
            .replay
            .as_ref()
            .map(ReplayRuntime::summary)
            .unwrap_or_else(|| json!({ "active": false }));
        let configured_host = self.settings.display_host.trim();
        let detected_host = &self.detected_host;
        let display_host = if configured_host.is_empty() {
            detected_host.as_deref()
        } else {
            Some(configured_host)
        };
        let bound = self
            .display_task
            .as_ref()
            .is_some_and(|task| !task.is_finished());
        let mdns_host = self
            .discovery
            .refresh(
                detected_host.as_deref().filter(|_| bound),
                self.settings.display_port,
            )
            .await;
        let display_status = json!({
            "port": self.settings.display_port,
            "bound": bound,
            "mdns_url": mdns_host.map(|host| display_url(host, self.settings.display_port)),
            "lan_url": display_host.filter(|_| bound).map(|host| display_url(host, self.settings.display_port)),
            "error": self.display_error,
        });
        let pad_status = json!({
            "tcp": {
                "enabled": self.settings.pad_tcp_enabled,
                "port": self.settings.pad_port,
                "bound": self.pad_task.as_ref().is_some_and(|task| !task.is_finished()),
                "error": self.pad_error,
            },
            "serial": {
                "enabled": self.settings.pad_serial_enabled,
                "port": self.settings.pad_serial_port,
                "baud": self.settings.pad_baud,
                "running": self.serial_task.as_ref().is_some_and(|task| !task.is_finished()),
            },
        });
        let mut runtime = json!({
            "source": {
                "mode": &self.mode,
                "label": &self.source_label,
                "connected": connected,
                "status": &self.current_status,
            },
            "recording": &self.recording_status,
            "replay": &replay_summary,
            "presentation": {
                "sdr_wide_gamut": self.settings.sdr_wide_gamut,
                "show_server_debug": self.settings.show_server_debug,
            },
            "defaults": {
                "record_directory": &self.settings.record_directory,
                "segment_mb": self.settings.record_segment_mb,
                "display_port": self.settings.display_port,
                "display_host": display_host,
                "mock_available": true,
            },
            "settings": self.settings.to_json(),
            "notifications": self.notifications.summary(),
            "display": &display_status,
            "pad": &pad_status,
            "error": self.last_error.as_deref(),
        });
        runtime["passphrase_saved"] = json!(self.saved.is_some());
        runtime["config_error"] = json!(self.config_error);
        self.hub.set_runtime(runtime).await;
    }
}
