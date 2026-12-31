use std::{io, path::PathBuf, time::Duration};

use sc_telemetry_proto::v1::{TelemetryStreamResponse, TriggerableAction};
use serde_json::{json, Value};
use tokio::task::JoinError;

use super::status::unix_ms;
use super::Service;
use crate::capture::RecordingWriter;
use crate::hub::ControlCommand;

pub(super) const RECORDING_FLUSH_INTERVAL: Duration = Duration::from_millis(500);

impl Service {
    pub(super) async fn flush_recording(&mut self) {
        let Some(mut writer) = self.recorder.take() else {
            return;
        };
        // Keep disk I/O off the async worker. The service processes the next
        // command or frame only after this batch has finished.
        let flushed = tokio::task::spawn_blocking(move || {
            writer.flush()?;
            Ok::<_, io::Error>(writer)
        })
        .await
        .unwrap_or_else(|error| Err(io::Error::other(error)));
        match flushed {
            Ok(writer) => self.recorder = Some(writer),
            Err(error) => self.recording_failed(error).await,
        }
    }

    async fn recording_failed(&mut self, error: io::Error) {
        self.recorder = None;
        self.recording_status = json!({
            "active": false,
            "error": error.to_string(),
            "current_file": self.recording_status["current_file"],
        });
        self.last_error = Some(format!("录制写入失败：{error}"));
        eprintln!("录制写入失败：{error}");
        self.sync_runtime().await;
    }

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
        if self.recorder.is_none() {
            return;
        }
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
        let value = json!({
            "capture_version": 1,
            "sdk_version": "sc-5.0.4",
            "source": self.mode,
            "record_type": "triggerable_actions",
            "received_at_unix_ms": unix_ms(),
            "actions": entries,
        });
        self.write_recording_value(&value).await;
    }

    async fn write_recording_value(&mut self, value: &Value) {
        let Some(writer) = self.recorder.as_mut() else {
            return;
        };
        match writer.write_value(value) {
            Ok(outcome) => {
                self.recording_status = writer.status();
                if outcome.rotated {
                    self.sync_runtime().await;
                }
            }
            Err(error) => self.recording_failed(error).await,
        }
    }

    pub(super) async fn record_frame(&mut self, frame: &TelemetryStreamResponse) {
        if self.recorder.is_none() {
            return;
        }
        match crate::capture::frame_json(frame, &self.mode) {
            Ok(value) => self.write_recording_value(&value).await,
            Err(error) => {
                self.last_error = Some(format!("录制编码失败: {error}"));
                eprintln!("Recording encode failed: {error}");
                self.sync_runtime().await;
            }
        }
    }
}
