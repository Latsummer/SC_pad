use sc_telemetry_proto::v1::{TelemetryStreamResponse, TriggerableAction};
use serde_json::{json, Value};

use super::status::unix_ms;
use super::Service;
use crate::capture::RecordingWriter;
use crate::hub::ControlCommand;

pub(super) fn stop_recording(recorder: &mut Option<RecordingWriter>, status: &mut Value) {
    if let Some(writer) = recorder.take() {
        let mut stopped = writer.status();
        if let Some(map) = stopped.as_object_mut() {
            map.insert("active".into(), json!(false));
            map.insert("stopped".into(), json!(true));
        }
        *status = stopped;
    }
}

impl Service {
    pub(super) async fn handle_recording_command(&mut self, command: ControlCommand) {
        match command {
            ControlCommand::StartRecording { path, segment_mb } => {
                if !matches!(self.mode.as_str(), "live" | "mock") {
                    self.last_error = Some("只能在实时或模拟遥测连接时录制".to_string());
                    return;
                }
                stop_recording(&mut self.recorder, &mut self.recording_status);
                match RecordingWriter::create(&path, segment_mb) {
                    Ok(writer) => {
                        eprintln!("Recording telemetry to {}.", writer.base_path().display());
                        self.recording_status = writer.status();
                        self.recorder = Some(writer);
                        self.last_error = None;
                        if let Some(directory) = path
                            .parent()
                            .filter(|parent| !parent.as_os_str().is_empty())
                            .and_then(|parent| parent.to_str())
                        {
                            self.settings.record_directory = directory.to_string();
                        }
                        self.settings.record_segment_mb = segment_mb;
                        if let Some(config_path) = self.config_path.as_deref() {
                            if let Err(error) =
                                crate::config::save_settings(config_path, &self.settings)
                            {
                                self.config_error = Some(format!("录制设置保存失败：{error}"));
                            }
                        }
                    }
                    Err(error) => {
                        self.recorder = None;
                        self.recording_status = json!({
                            "active": false,
                            "error": format!("{}: {error}", path.display()),
                        });
                        self.last_error = Some(format!("无法创建录制文件: {error}"));
                    }
                }
            }
            ControlCommand::StopRecording => {
                stop_recording(&mut self.recorder, &mut self.recording_status);
            }
            _ => {}
        }
    }

    pub(super) async fn record_actions(&mut self, actions: &[TriggerableAction]) {
        let entries: Vec<Value> = actions
            .iter()
            .map(|action| {
                json!({
                    "action_name": action.action_name,
                    "category": action.category,
                    "holdable": action.holdable,
                })
            })
            .collect();
        let source = self.mode.clone();
        let Some(writer) = self.recorder.as_mut() else {
            return;
        };
        let value = json!({
            "capture_version": 1,
            "sdk_version": "sc-5.0.4",
            "source": source,
            "record_type": "triggerable_actions",
            "received_at_unix_ms": unix_ms(),
            "actions": entries,
        });
        match writer.write_value(&value) {
            Ok(outcome) => {
                self.recording_status = writer.status();
                if outcome.rotated {
                    self.sync_runtime().await;
                }
            }
            Err(error) => {
                let last_file = writer
                    .status()
                    .get("current_file")
                    .cloned()
                    .unwrap_or(Value::Null);
                self.recorder = None;
                self.recording_status = json!({
                    "active": false,
                    "error": error.to_string(),
                    "current_file": last_file,
                });
                self.last_error = Some(format!("录制写入失败: {error}"));
                eprintln!("Recording failed: {error}");
                self.sync_runtime().await;
            }
        }
    }

    pub(super) async fn record_frame(&mut self, frame: &TelemetryStreamResponse) {
        if self.recorder.is_none() {
            return;
        }
        let source = self.mode.clone();
        let encoded = crate::capture::frame_json(frame, &source);
        let writer = self.recorder.as_mut().expect("checked above");
        match encoded {
            Ok(value) => match writer.write_value(&value) {
                Ok(outcome) => {
                    self.recording_status = writer.status();
                    if outcome.rotated {
                        self.sync_runtime().await;
                    }
                }
                Err(error) => {
                    let last_file = writer
                        .status()
                        .get("current_file")
                        .cloned()
                        .unwrap_or(Value::Null);
                    self.recorder = None;
                    self.recording_status = json!({
                        "active": false,
                        "error": error.to_string(),
                        "current_file": last_file,
                    });
                    self.last_error = Some(format!("录制写入失败: {error}"));
                    eprintln!("Recording failed: {error}");
                    self.sync_runtime().await;
                }
            },
            Err(error) => {
                self.last_error = Some(format!("录制编码失败: {error}"));
                eprintln!("Recording encode failed: {error}");
                self.sync_runtime().await;
            }
        }
    }
}
