use std::error::Error;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::publish::{flush_pending, RECENT_EVENT_LIMIT};
use super::recording::stop_recording;
use super::status::{idle_status_json, meta_with_runtime, replay_status_json};
use super::Service;
use crate::hub::ControlCommand;
use crate::replay;
use crate::telemetry::{frame_events, meta_json, snapshot_json};

pub(super) const REPLAY_TICK_INTERVAL: Duration = Duration::from_millis(5);
pub(super) const REPLAY_MAX_STEPS_PER_TICK: usize = 128;

pub(super) struct ReplayRuntime {
    pub(super) recording: replay::ReplayRecording,
    pub(super) position: usize,
    pub(super) playing: bool,
    pub(super) speed: f64,
    pub(super) ended: bool,
    pub(super) recent_events: Vec<Value>,
    pub(super) next_due: Option<Instant>,
}

impl ReplayRuntime {
    fn new(recording: replay::ReplayRecording, speed: f64) -> Self {
        Self {
            recording,
            position: 0,
            playing: false,
            speed,
            ended: false,
            recent_events: Vec::new(),
            next_due: None,
        }
    }

    pub(super) fn summary(&self) -> Value {
        self.recording
            .summary(self.position, self.playing, self.speed, self.ended)
    }

    fn delay_after_current(&self) -> Duration {
        let Some(next) = self.recording.frames.get(self.position + 1) else {
            return Duration::from_millis(1);
        };
        let current = &self.recording.frames[self.position];
        let recorded_ms = next
            .received_at_unix_ms
            .saturating_sub(current.received_at_unix_ms)
            .clamp(1, 5_000);
        Duration::from_secs_f64(recorded_ms as f64 / 1000.0 / self.speed)
            .max(Duration::from_millis(1))
    }

    fn snapshot_at_position(&mut self) -> (Value, Value) {
        let index = self
            .position
            .min(self.recording.frames.len().saturating_sub(1));
        let (frame, received_at, contract) = {
            let entry = &self.recording.frames[index];
            (
                std::sync::Arc::clone(&entry.frame),
                entry.received_at_unix_ms,
                entry.contract.clone(),
            )
        };
        self.recent_events
            .extend(frame_events(frame.as_ref(), received_at));
        if self.recent_events.len() > RECENT_EVENT_LIMIT {
            let overflow = self.recent_events.len() - RECENT_EVENT_LIMIT;
            self.recent_events.drain(..overflow);
        }
        let snapshot = snapshot_json(frame.as_ref(), contract.as_ref(), &self.recent_events);
        let mut meta = meta_json(Some(frame.as_ref()), "replay", Some(received_at));
        if let Some(map) = meta.as_object_mut() {
            map.insert("replay_position".into(), json!(index));
            map.insert(
                "replay_frame_count".into(),
                json!(self.recording.frames.len()),
            );
        }
        (snapshot, meta)
    }
}

impl Service {
    pub(super) async fn handle_replay_command(&mut self, command: ControlCommand) {
        match command {
            ControlCommand::StartReplay { path, speed } => {
                if let Some(stream) = self.active.take() {
                    stream.abort();
                }
                stop_recording(&mut self.recorder, &mut self.recording_status);
                self.generation = self.generation.wrapping_add(1);
                self.pending_snapshot = None;
                self.terminal_pending_snapshot = None;
                self.last_publish_at = None;
                self.last_terminal_update_at = None;
                self.recent_events.clear();
                self.frame_times.clear();
                self.frames_received = 0;
                self.last_frame_at = None;
                self.last_error = None;
                self.hub.set_actions(Vec::new()).await;
                self.hub.set_link(None).await;
                // Release the previous decoded flight before loading a multi-part one.
                self.replay = None;
                self.mode = "loading".to_string();
                self.source_label = "正在载入回放".to_string();
                self.current_status = json!({"code": "loading"});
                self.sync_runtime().await;
                let input = path.clone();
                let loaded = tokio::task::spawn_blocking(move || replay::load_recording(&input))
                    .await
                    .unwrap_or_else(|error| Err(format!("载入回放失败: {error}")));
                match loaded {
                    Ok(recording) => {
                        let label = recording
                            .path
                            .file_name()
                            .and_then(|value| value.to_str())
                            .unwrap_or("recording")
                            .to_string();
                        let mut player = ReplayRuntime::new(recording, speed.clamp(0.25, 32.0));
                        let (snapshot, meta) = player.snapshot_at_position();
                        let frame_count = player.recording.frames.len();
                        let stage_count = player.recording.stages.len();
                        self.replay = Some(player);
                        self.mode = "replay".to_string();
                        self.source_label = label;
                        self.current_status = replay_status_json();
                        self.current_meta = meta;
                        self.hub
                            .publish_snapshot(
                                snapshot.clone(),
                                self.current_meta.clone(),
                                self.current_status.clone(),
                            )
                            .await;
                        self.published_snapshot = Some(snapshot);
                        self.last_publish_at = Some(Instant::now());
                        self.last_terminal_update_at = Some(Instant::now());
                        eprintln!(
                            "Replay loaded: {} ({frame_count} frames, {stage_count} stages)",
                            path.display()
                        );
                    }
                    Err(error) => {
                        self.replay = None;
                        self.mode = "idle".to_string();
                        self.source_label = "未连接".to_string();
                        self.current_status = idle_status_json();
                        self.current_meta = meta_json(None, "idle", None);
                        self.last_error = Some(error.clone());
                        self.published_snapshot = Some(json!({}));
                        self.hub
                            .publish_snapshot(
                                json!({}),
                                self.current_meta.clone(),
                                self.current_status.clone(),
                            )
                            .await;
                    }
                }
            }
            ControlCommand::ReplayPlay => {
                if let Some(player) = self.replay.as_mut() {
                    if player.ended || player.position + 1 >= player.recording.frames.len() {
                        player.position = 0;
                        player.ended = false;
                        player.recent_events.clear();
                        let (snapshot, meta) = player.snapshot_at_position();
                        self.pending_snapshot = Some(snapshot);
                        self.terminal_pending_snapshot = self.pending_snapshot.clone();
                        self.current_meta = meta;
                        self.last_publish_at = None;
                    }
                    player.playing = true;
                    player.next_due = Some(Instant::now() + player.delay_after_current());
                }
            }
            ControlCommand::ReplayPause => {
                if let Some(player) = self.replay.as_mut() {
                    player.playing = false;
                    player.next_due = None;
                }
            }
            ControlCommand::ReplaySetSpeed { speed } => {
                if let Some(player) = self.replay.as_mut() {
                    player.speed = speed.clamp(0.25, 32.0);
                    if player.playing {
                        player.next_due = Some(Instant::now() + player.delay_after_current());
                    }
                }
            }
            ControlCommand::ReplaySeekFrame { index } => {
                if let Some(player) = self.replay.as_mut() {
                    let maximum = player.recording.frames.len().saturating_sub(1);
                    let target = index.min(maximum);
                    if target != player.position {
                        player.position = target;
                        player.recent_events.clear();
                        let (snapshot, meta) = player.snapshot_at_position();
                        self.pending_snapshot = Some(snapshot);
                        self.terminal_pending_snapshot = self.pending_snapshot.clone();
                        self.current_meta = meta;
                        self.last_publish_at = None;
                    }
                    player.ended = false;
                    if player.playing {
                        player.next_due = Some(Instant::now() + player.delay_after_current());
                    }
                }
            }
            ControlCommand::ReplaySeekStage { stage } => {
                if let Some(player) = self.replay.as_mut() {
                    if let Some(target) =
                        player.recording.stages.get(stage).map(|stage| stage.index)
                    {
                        player.position =
                            target.min(player.recording.frames.len().saturating_sub(1));
                        player.recent_events.clear();
                        let (snapshot, meta) = player.snapshot_at_position();
                        self.pending_snapshot = Some(snapshot);
                        self.terminal_pending_snapshot = self.pending_snapshot.clone();
                        self.current_meta = meta;
                        player.ended = false;
                        self.last_publish_at = None;
                        if player.playing {
                            player.next_due = Some(Instant::now() + player.delay_after_current());
                        }
                    }
                }
            }
            ControlCommand::StopReplay => {
                self.replay = None;
                self.mode = "idle".to_string();
                self.source_label = "未连接".to_string();
                self.current_status = idle_status_json();
                self.current_meta = meta_json(None, "idle", None);
                self.published_snapshot = Some(json!({}));
                self.pending_snapshot = None;
                self.terminal_pending_snapshot = None;
                self.last_publish_at = None;
                self.last_terminal_update_at = None;
                self.hub
                    .publish_snapshot(
                        json!({}),
                        self.current_meta.clone(),
                        self.current_status.clone(),
                    )
                    .await;
            }
            _ => {}
        }
    }

    pub(super) async fn tick_replay(&mut self) -> Result<(), Box<dyn Error>> {
        let now = Instant::now();
        let mut steps = 0_usize;
        let mut ended = false;
        while steps < REPLAY_MAX_STEPS_PER_TICK {
            let Some(player) = self.replay.as_mut() else {
                break;
            };
            if !player.playing {
                break;
            }
            let due = player.next_due.unwrap_or(now);
            if now < due {
                break;
            }
            if player.position + 1 >= player.recording.frames.len() {
                player.playing = false;
                player.ended = true;
                player.next_due = None;
                ended = true;
                break;
            }
            player.position += 1;
            let (snapshot, meta) = player.snapshot_at_position();
            let delay = player.delay_after_current();
            player.next_due = Some(due + delay);
            self.pending_snapshot = Some(snapshot.clone());
            self.terminal_pending_snapshot = Some(snapshot);
            self.current_meta = meta;
            self.last_frame_at = Some(now);
            steps += 1;
        }
        if steps > 0 || ended {
            self.last_frame_at = Some(now);
            let runtime_meta = meta_with_runtime(
                &self.current_meta,
                self.frames_received,
                self.ui_updates,
                None,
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
            .await?;
            if ended || self.last_runtime_broadcast.elapsed() >= Duration::from_millis(50) {
                self.last_runtime_broadcast = Instant::now();
                self.sync_runtime().await;
            }
        }
        Ok(())
    }
}
