use std::error::Error;
use std::sync::Arc;
use std::time::Instant;

use sc_telemetry_client::stream;
use sc_telemetry_client::{
    ConnectionStatus, ContractLatch, Dial, Link, Passphrase, TrackedContract,
};
use sc_telemetry_proto::v1::{TelemetryStreamResponse, TriggerableAction};
use serde_json::json;
use tokio::sync::mpsc;

use super::publish::{append_recent_events, flush_pending};
use super::recording::stop_recording;
use super::status::{
    idle_status_json, measured_fps, meta_with_runtime, prune_frame_times, status_json, unix_ms,
};
use super::Service;
use crate::hub::ControlCommand;
use crate::telemetry::{meta_json, snapshot_json};

#[derive(Clone)]
pub(super) struct MockEndpoint {
    pub(super) addr: String,
    pub(super) passphrase: Passphrase,
}

pub(super) enum SourceEvent {
    Frame {
        generation: u64,
        received_at_unix_ms: u64,
        frame: Arc<TelemetryStreamResponse>,
        contract: Option<TrackedContract>,
    },
    Status {
        generation: u64,
        status: ConnectionStatus,
    },
    Actions {
        generation: u64,
        actions: Vec<TriggerableAction>,
    },
    Link {
        generation: u64,
        link: Option<Link>,
    },
}

pub(super) struct ActiveStream {
    pub(super) save_on_first_frame: Option<String>,
    pub(super) generation: u64,
    game: stream::GameTask,
    producer: tokio::task::JoinHandle<()>,
}

impl ActiveStream {
    pub(super) fn abort(self) {
        self.game.abort();
        self.producer.abort();
    }
}

pub(super) fn spawn_stream_source(
    addr: String,
    passphrase: Passphrase,
    generation: u64,
    events: mpsc::UnboundedSender<SourceEvent>,
) -> ActiveStream {
    let (senders, mut receivers) = stream::channels();
    let game = stream::spawn(
        Dial {
            addr,
            passphrase: Some(passphrase),
            after_rejection: false,
            fast_until: None,
        },
        senders,
    );
    let mut status_receiver = receivers.status.clone();
    let mut actions_receiver = receivers.actions.clone();
    let mut link_receiver = receivers.channel.clone();
    let producer = tokio::spawn(async move {
        let _ = events.send(SourceEvent::Status {
            generation,
            status: status_receiver.borrow().clone(),
        });
        let _ = events.send(SourceEvent::Actions {
            generation,
            actions: actions_receiver
                .borrow()
                .as_ref()
                .map(|items| items.iter().cloned().collect())
                .unwrap_or_default(),
        });
        let _ = events.send(SourceEvent::Link {
            generation,
            link: link_receiver.borrow().clone(),
        });
        let mut contract = ContractLatch::default();
        loop {
            tokio::select! {
                result = status_receiver.changed() => {
                    if result.is_err() {
                        break;
                    }
                    let status = status_receiver.borrow_and_update().clone();
                    if events.send(SourceEvent::Status { generation, status }).is_err() {
                        break;
                    }
                }
                result = actions_receiver.changed() => {
                    if result.is_err() {
                        break;
                    }
                    let actions = actions_receiver
                        .borrow_and_update()
                        .as_ref()
                        .map(|items| items.iter().cloned().collect())
                        .unwrap_or_default();
                    if events.send(SourceEvent::Actions { generation, actions }).is_err() {
                        break;
                    }
                }
                result = link_receiver.changed() => {
                    if result.is_err() {
                        break;
                    }
                    let link = link_receiver.borrow_and_update().clone();
                    if events.send(SourceEvent::Link { generation, link }).is_err() {
                        break;
                    }
                }
                result = receivers.frames.changed() => {
                    if result.is_err() {
                        break;
                    }
                    let frame = receivers.frames.borrow_and_update().clone();
                    let Some(frame) = frame else {
                        continue;
                    };
                    contract.absorb(&frame);
                    let event = SourceEvent::Frame {
                        generation,
                        received_at_unix_ms: unix_ms(),
                        frame: Arc::new(frame),
                        contract: contract.current().cloned(),
                    };
                    if events.send(event).is_err() {
                        break;
                    }
                }
            }
        }
    });
    ActiveStream {
        save_on_first_frame: None,
        generation,
        game,
        producer,
    }
}

pub(super) fn telemetry_address(settings: &crate::config::Settings) -> String {
    let host = settings.telemetry_host.trim();
    if host.contains(':') && !host.starts_with('[') {
        format!("[{host}]:{}", settings.telemetry_port)
    } else {
        format!("{host}:{}", settings.telemetry_port)
    }
}

impl Service {
    pub(super) fn reset_frame_state(&mut self) {
        self.journey = Default::default();
        self.published_snapshot = None;
        self.pending_snapshot = None;
        self.terminal_pending_snapshot = None;
        self.last_publish_at = None;
        self.last_terminal_update_at = None;
        self.recent_events.clear();
        self.frame_times.clear();
        self.frames_received = 0;
        self.last_frame_at = None;
    }

    pub(super) async fn handle_source_command(&mut self, command: ControlCommand) {
        match command {
            ControlCommand::ForgetPassphrase => {
                if let Some(stream) = self.active.as_mut() {
                    stream.save_on_first_frame = None;
                }
                match crate::config::path().and_then(|path| crate::config::save(&path, None)) {
                    Ok(()) => {
                        self.saved = None;
                        self.config_error = None;
                    }
                    Err(error) => {
                        self.config_error = Some(format!("清除口令失败：{error}"));
                    }
                }
            }
            ControlCommand::ConnectLive { passphrase } => {
                let parsed = if passphrase.is_empty() {
                    self.saved.clone()
                } else {
                    Passphrase::parse(&passphrase).ok().flatten()
                };
                let Some(parsed) = parsed else {
                    self.last_error = Some("请输入有效的遥测口令".to_string());
                    return;
                };
                if let Some(stream) = self.active.take() {
                    stream.abort();
                }
                self.replay = None;
                stop_recording(&mut self.recorder, &mut self.recording_status);
                self.generation = self.generation.wrapping_add(1);
                self.reset_frame_state();
                let mut stream = spawn_stream_source(
                    telemetry_address(&self.settings),
                    parsed,
                    self.generation,
                    self.source_tx.clone(),
                );
                if !passphrase.is_empty() {
                    stream.save_on_first_frame = Some(passphrase);
                }
                self.active = Some(stream);
                self.mode = "live".to_string();
                self.source_label = "实时遥测".to_string();
                self.current_status = status_json(&ConnectionStatus::Connecting);
                self.current_meta = meta_json(None, "live", None);
                self.last_error = None;
                self.hub.set_actions(Vec::new()).await;
                self.hub.set_link(None).await;
                self.hub
                    .publish_snapshot(
                        json!({}),
                        self.current_meta.clone(),
                        self.current_status.clone(),
                    )
                    .await;
            }
            ControlCommand::ConnectMock => {
                if let Some(mock) = self.mock_endpoint.clone() {
                    if let Some(stream) = self.active.take() {
                        stream.abort();
                    }
                    self.replay = None;
                    stop_recording(&mut self.recorder, &mut self.recording_status);
                    self.generation = self.generation.wrapping_add(1);
                    self.reset_frame_state();
                    self.active = Some(spawn_stream_source(
                        mock.addr,
                        mock.passphrase,
                        self.generation,
                        self.source_tx.clone(),
                    ));
                    self.mode = "mock".to_string();
                    self.source_label = "模拟遥测".to_string();
                    self.current_status = status_json(&ConnectionStatus::Connecting);
                    self.current_meta = meta_json(None, "mock", None);
                    self.last_error = None;
                    self.hub.set_actions(Vec::new()).await;
                    self.hub.set_link(None).await;
                    self.hub
                        .publish_snapshot(
                            json!({}),
                            self.current_meta.clone(),
                            self.current_status.clone(),
                        )
                        .await;
                } else {
                    self.last_error = Some("模拟遥测服务暂不可用".to_string());
                }
            }
            ControlCommand::Demo | ControlCommand::Disconnect => {
                if let Some(stream) = self.active.take() {
                    stream.abort();
                }
                self.replay = None;
                stop_recording(&mut self.recorder, &mut self.recording_status);
                self.generation = self.generation.wrapping_add(1);
                let demo = matches!(command, ControlCommand::Demo);
                self.mode = String::from(if demo { "demo" } else { "idle" });
                self.source_label = String::from(if demo { "交互 Demo" } else { "未连接" });
                self.current_status = idle_status_json();
                self.current_meta = meta_json(None, &self.mode, None);
                self.reset_frame_state();
                self.last_error = None;
                self.hub.set_actions(Vec::new()).await;
                self.hub.set_link(None).await;
                self.published_snapshot = Some(json!({}));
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

    pub(super) async fn handle_source_event(
        &mut self,
        event: SourceEvent,
    ) -> Result<(), Box<dyn Error>> {
        let active_generation = self.active.as_ref().map(|stream| stream.generation);
        match event {
            SourceEvent::Status { generation, status } if Some(generation) == active_generation => {
                self.current_status = status_json(&status);
                if matches!(status, ConnectionStatus::Connected) {
                    self.last_error = None;
                } else if matches!(status, ConnectionStatus::Unauthenticated) {
                    self.last_error = Some("游戏拒绝了遥测口令，请重新输入".to_string());
                }
                let now = Instant::now();
                let runtime_meta = meta_with_runtime(
                    &self.current_meta,
                    self.frames_received,
                    self.ui_updates,
                    measured_fps(&mut self.frame_times, now),
                    self.last_frame_at,
                );
                self.hub
                    .update_status(self.current_status.clone(), runtime_meta)
                    .await;
                self.sync_runtime().await;
            }
            SourceEvent::Actions {
                generation,
                actions,
            } if Some(generation) == active_generation => {
                self.hub.set_actions(actions.clone()).await;
                self.record_actions(&actions).await;
            }
            SourceEvent::Link { generation, link } if Some(generation) == active_generation => {
                self.hub.set_link(link).await;
            }
            SourceEvent::Frame {
                generation,
                received_at_unix_ms,
                frame,
                contract,
            } if Some(generation) == active_generation => {
                if let Some(value) = self
                    .active
                    .as_mut()
                    .and_then(|stream| stream.save_on_first_frame.take())
                {
                    match crate::config::path()
                        .and_then(|path| crate::config::save(&path, Some(&value)))
                    {
                        Ok(()) => {
                            self.saved = Passphrase::parse(&value).ok().flatten();
                            self.config_error = None;
                        }
                        Err(error) => self.config_error = Some(format!("口令保存失败：{error}")),
                    }
                    self.sync_runtime().await;
                }
                let now = Instant::now();
                self.frames_received = self.frames_received.wrapping_add(1);
                self.last_frame_at = Some(now);
                self.frame_times.push_back(now);
                prune_frame_times(&mut self.frame_times, now);

                if self.mode == "live" {
                    let travel = frame
                        .vehicle
                        .as_ref()
                        .and_then(|v| v.state.as_ref())
                        .and_then(|s| s.quantum_travel.as_ref());
                    self.journey.check(travel, &self.notifications);
                }
                self.record_frame(frame.as_ref()).await;

                append_recent_events(&mut self.recent_events, frame.as_ref(), received_at_unix_ms);
                let snapshot =
                    snapshot_json(frame.as_ref(), contract.as_ref(), &self.recent_events);
                self.pending_snapshot = Some(snapshot.clone());
                self.terminal_pending_snapshot = Some(snapshot);
                self.current_meta =
                    meta_json(Some(frame.as_ref()), &self.mode, Some(received_at_unix_ms));
                let runtime_meta = meta_with_runtime(
                    &self.current_meta,
                    self.frames_received,
                    self.ui_updates,
                    measured_fps(&mut self.frame_times, now),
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
            }
            _ => {}
        }
        Ok(())
    }
}
