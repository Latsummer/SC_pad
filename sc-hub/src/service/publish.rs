use std::error::Error;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::status::{measured_fps, meta_with_runtime};
use super::Service;
use crate::hub::UiHub;
use crate::telemetry::{frame_events, merge_patch};

pub(super) const MIN_PUBLISH_INTERVAL: Duration = Duration::from_millis(40);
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

pub(super) async fn flush_pending(
    hub: &UiHub,
    pending: &mut Option<Value>,
    published: &mut Option<Value>,
    last_publish_at: &mut Option<Instant>,
    meta: &Value,
    status: &Value,
    ui_updates: &mut u64,
) -> Result<(), Box<dyn Error>> {
    let now = Instant::now();
    if last_publish_at.is_some_and(|at| now.duration_since(at) < MIN_PUBLISH_INTERVAL) {
        return Ok(());
    }
    let Some(snapshot) = pending.take() else {
        return Ok(());
    };
    let patch = match published.as_ref() {
        Some(previous) => match merge_patch(previous, &snapshot) {
            Some(patch) => Some(patch),
            None => return Ok(()),
        },
        None => None,
    };

    *ui_updates = ui_updates.wrapping_add(1);
    let mut display_meta = meta.clone();
    if let Some(map) = display_meta.as_object_mut() {
        map.insert("ui_updates".into(), json!(*ui_updates));
    }
    if let Some(patch) = patch {
        hub.publish_patch(snapshot.clone(), patch, display_meta)
            .await;
    } else {
        hub.publish_snapshot(snapshot.clone(), display_meta, status.clone())
            .await;
    }
    *published = Some(snapshot);
    *last_publish_at = Some(now);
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
            &mut self.published_snapshot,
            &mut self.last_publish_at,
            &runtime_meta,
            &self.current_status,
            &mut self.ui_updates,
        )
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn display_coalesces_pending_changes_and_skips_identical_frames() {
        let hub = UiHub::new();
        let mut events = hub.subscribe_display_events();
        let mut published = None;
        let mut last = None;
        let mut updates = 0;
        for (speed, throttled, expected) in [
            (1, false, Some("snapshot")),
            (1, false, None),
            (2, true, None),
            (3, false, Some("patch")),
        ] {
            let mut pending = Some(json!({"speed": speed}));
            if throttled {
                last = Some(Instant::now());
            }
            flush_pending(
                &hub,
                &mut pending,
                &mut published,
                &mut last,
                &json!({}),
                &json!({"code":"connected"}),
                &mut updates,
            )
            .await
            .unwrap();
            assert_eq!(pending.is_some(), throttled);
            if let Some(kind) = expected {
                assert!(events
                    .try_recv()
                    .unwrap()
                    .starts_with(&format!("event: {kind}")));
                assert_eq!(hub.snapshot().await.state["speed"], speed);
                assert_eq!(hub.snapshot().await.meta["ui_updates"], updates);
                assert!(last.is_some());
            } else {
                assert!(events.is_empty());
                assert_eq!(last.is_some(), throttled);
            }
            last = None;
        }
        assert_eq!(updates, 2);
    }
}
