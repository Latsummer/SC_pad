use std::error::Error;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::status::{measured_fps, meta_with_runtime};
use super::Service;
use crate::hub::UiHub;
use crate::telemetry::{frame_events, merge_patch};

pub(super) const MIN_PUBLISH_INTERVAL: Duration = Duration::from_millis(40);
pub(super) const TERMINAL_STATE_INTERVAL: Duration = Duration::from_millis(50);
pub(super) const FLUSH_TICK_INTERVAL: Duration = Duration::from_millis(20);
pub(super) const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(5);
pub(super) const RECENT_EVENT_LIMIT: usize = 30;

pub(super) fn append_recent_events(
    recent_events: &mut Vec<Value>,
    frame: &sc_telemetry_proto::v1::TelemetryStreamResponse,
    received_at: u64,
) {
    recent_events.extend(frame_events(frame, received_at));
    if recent_events.len() > RECENT_EVENT_LIMIT {
        let overflow = recent_events.len() - RECENT_EVENT_LIMIT;
        recent_events.drain(..overflow);
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn flush_pending(
    hub: &UiHub,
    pending: &mut Option<Value>,
    terminal_pending: &mut Option<Value>,
    published: &mut Option<Value>,
    last_publish_at: &mut Option<Instant>,
    last_terminal_update_at: &mut Option<Instant>,
    meta: &Value,
    status: &Value,
    ui_updates: &mut u64,
) -> Result<(), Box<dyn Error>> {
    let now = Instant::now();
    let broadcast_due = pending.is_some()
        && last_publish_at.is_none_or(|at| now.duration_since(at) >= MIN_PUBLISH_INTERVAL);
    let terminal_due = terminal_pending.is_some()
        && last_terminal_update_at
            .is_none_or(|at| now.duration_since(at) >= TERMINAL_STATE_INTERVAL);
    if !broadcast_due && !terminal_due {
        return Ok(());
    }

    let mut broadcasted = false;
    if broadcast_due {
        let snapshot = pending.take().expect("checked above");
        let mut display_meta = meta.clone();
        match published.as_ref() {
            None => {
                let next_updates = ui_updates.wrapping_add(1);
                if let Some(map) = display_meta.as_object_mut() {
                    map.insert("ui_updates".into(), json!(next_updates));
                }
                hub.publish_snapshot(snapshot.clone(), display_meta, status.clone())
                    .await;
                *published = Some(snapshot.clone());
                *ui_updates = next_updates;
                broadcasted = true;
            }
            Some(previous) => {
                if let Some(patch) = merge_patch(previous, &snapshot) {
                    let next_updates = ui_updates.wrapping_add(1);
                    if let Some(map) = display_meta.as_object_mut() {
                        map.insert("ui_updates".into(), json!(next_updates));
                    }
                    hub.publish_patch(snapshot.clone(), patch, display_meta)
                        .await;
                    *published = Some(snapshot.clone());
                    *ui_updates = next_updates;
                    broadcasted = true;
                }
            }
        }
    }

    if broadcasted {
        *last_publish_at = Some(now);
        *last_terminal_update_at = Some(now);
        *terminal_pending = None;
    } else if terminal_due {
        let snapshot = terminal_pending.take().expect("checked above");
        let mut display_meta = meta.clone();
        if let Some(map) = display_meta.as_object_mut() {
            map.insert("ui_updates".into(), json!(*ui_updates));
        }
        hub.update_terminal_snapshot(snapshot, display_meta, status.clone())
            .await;
        *last_terminal_update_at = Some(now);
    }

    Ok(())
}

impl Service {
    pub(super) async fn flush_pending(&mut self, include_fps: bool) -> Result<(), Box<dyn Error>> {
        let now = Instant::now();
        let fps = if include_fps {
            measured_fps(&mut self.frame_times, now)
        } else {
            None
        };
        let runtime_meta = meta_with_runtime(
            &self.current_meta,
            self.frames_received,
            self.ui_updates,
            fps,
            self.last_frame_at,
        );
        flush_pending(
            &self.hub,
            &mut self.pending_snapshot,
            &mut self.terminal_pending_snapshot,
            &mut self.published_snapshot,
            &mut self.last_publish_at,
            &mut self.last_terminal_update_at,
            &runtime_meta,
            &self.current_status,
            &mut self.ui_updates,
        )
        .await
    }
}
