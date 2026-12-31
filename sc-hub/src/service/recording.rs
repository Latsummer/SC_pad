use std::{io, path::PathBuf};

use sc_telemetry_proto::v1::{TelemetryStreamResponse, TriggerableAction};
use serde_json::{json, Value};
use tokio::task::JoinError;

use super::status::unix_ms;
use super::Service;
use crate::capture::RecordingWriter;
use crate::hub::ControlCommand;

impl Service {
    pub(super) fn stop_recording(&mut self) {
        let Some(writer) = self.recorder.take() else {
            return;
        };
        self.recording_status = writer.status();
        self.recording_status["active"] = json!(false);
        self.recording_status["stopped"] = json!(true);
        self.archive_jobs.spawn_blocking(move || writer.archive());
    }

    pub(super) fn archive_finished(&mut self, result: Result<io::Result<PathBuf>, JoinError>) {
        let completed = self.archive_status["completed"].as_u64().unwrap_or(0) + 1;
        self.archive_status = match result.unwrap_or_else(|e| Err(io::Error::other(e))) {
            Ok(path) => {
                let path = std::path::absolute(&path).unwrap_or(path);
                eprintln!("录制已打包：{}", path.display());
                json!({"completed": completed, "path": path})
            }
            Err(error) => {
                let message = format!("录制打包失败，已保留原始文件：{error}");
                eprintln!("{message}");
                json!({"completed": completed, "error": message})
            }
        };
    }

    pub(super) async fn finish_archives(&mut self) {
        while let Some(result) = self.archive_jobs.join_next().await {
            self.archive_finished(result);
        }
    }

    pub(super) async fn handle_recording_command(&mut self, command: ControlCommand) {
        match command {
            ControlCommand::StartRecording { path, segment_mb } => {
                if !matches!(self.mode.as_str(), "live" | "mock") {
                    self.last_error = Some("只能在实时或模拟遥测连接时录制".to_string());
                    return;
                }
                self.stop_recording();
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
                self.stop_recording();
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
