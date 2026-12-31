mod archive;
mod segments;
mod stages;
#[cfg(test)]
mod tests;

use std::fs::File;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use base64::{engine::general_purpose::STANDARD, Engine};
use prost::Message;
use sc_telemetry_client::{ContractLatch, TrackedContract};
use sc_telemetry_proto::v1::TelemetryStreamResponse;
use serde_json::{json, Value};

use crate::telemetry::snapshot_json;

pub(crate) use archive::archive_info;
pub(crate) use segments::{is_zip, recording_groups, resolve_recording_path};
use stages::StageDetector;

#[derive(Clone)]
pub struct ReplayFrame {
    pub frame: Arc<TelemetryStreamResponse>,
    pub received_at_unix_ms: u64,
    pub contract: Option<TrackedContract>,
}

#[derive(Clone)]
pub struct ReplayStage {
    pub index: usize,
    pub offset_ms: u64,
    pub label: String,
    pub kind: String,
}

pub struct ReplayRecording {
    pub path: PathBuf,
    pub frames: Vec<ReplayFrame>,
    segment_starts: Vec<usize>,
    pub stages: Vec<ReplayStage>,
    pub duration_ms: u64,
}

impl ReplayRecording {
    pub fn summary(&self, position: usize, playing: bool, speed: f64, ended: bool) -> Value {
        let frame = self.frames.get(position);
        let position_ms = frame
            .map(|frame| {
                frame
                    .received_at_unix_ms
                    .saturating_sub(self.frames[0].received_at_unix_ms)
            })
            .unwrap_or(0);
        let state = if ended {
            "ended"
        } else if playing {
            "playing"
        } else {
            "paused"
        };
        json!({
            "active": true,
            "path": self.path,
            "name": self.path.file_name().and_then(|value| value.to_str()).unwrap_or("recording"),
            "state": state,
            "playing": playing && !ended,
            "position": position,
            "frame_count": self.frames.len(),
            "segment_count": self.segment_starts.len(),
            "segment": self.segment_starts.partition_point(|start| *start <= position),
            "position_ms": position_ms,
            "duration_ms": self.duration_ms,
            "speed": speed,
            "stages": self.stages.iter().map(|stage| json!({
                "index": stage.index,
                "offset_ms": stage.offset_ms,
                "label": stage.label,
                "kind": stage.kind,
            })).collect::<Vec<_>>(),
        })
    }
}

pub fn load_recording(path: &Path) -> Result<ReplayRecording, String> {
    let path = resolve_recording_path(path);
    let mut builder = ReplayBuilder::default();
    let open =
        |part: &Path| File::open(part).map_err(|error| format!("{}: {error}", part.display()));
    if is_zip(&path) {
        builder.append_archive(open(&path)?)?;
        return builder.finish(path);
    }
    let directory = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let paths = recording_groups(directory)?
        .into_iter()
        .find(|group| {
            group
                .paths
                .iter()
                .any(|part| part.file_name() == path.file_name())
        })
        .map(|group| group.paths)
        .unwrap_or_else(|| vec![path]);
    for part in &paths {
        builder.append(part, open(part)?)?;
    }
    builder.finish(paths[0].clone())
}

#[derive(Default)]
struct ReplayBuilder {
    frames: Vec<ReplayFrame>,
    latch: ContractLatch,
    stages: StageDetector,
    segment_starts: Vec<usize>,
}

impl ReplayBuilder {
    fn append(&mut self, path: &Path, input: impl Read) -> Result<(), String> {
        let Self {
            frames,
            latch,
            stages,
            segment_starts,
        } = self;
        let mut saw_line = false;
        let start = frames.len();
        segment_starts.push(start);
        for (line_index, line) in BufReader::new(input).lines().enumerate() {
            saw_line = true;
            let line =
                line.map_err(|error| format!("{}:{}: {error}", path.display(), line_index + 1))?;
            if line.trim().is_empty() {
                continue;
            }
            let record: Value = serde_json::from_str(&line)
                .map_err(|error| format!("{}:{}: {error}", path.display(), line_index + 1))?;
            if record.get("record_type").is_some() {
                continue;
            }
            let encoded = record
                .get("protobuf_base64")
                .and_then(Value::as_str)
                .ok_or_else(|| {
                    format!(
                        "{}:{}: 缺少 protobuf_base64，可能不是原始录制文件",
                        path.display(),
                        line_index + 1
                    )
                })?;
            let raw = STANDARD.decode(encoded).map_err(|error| {
                format!(
                    "{}:{}: protobuf_base64 无效: {error}",
                    path.display(),
                    line_index + 1
                )
            })?;
            let frame = TelemetryStreamResponse::decode(raw.as_slice()).map_err(|error| {
                format!("{}:{}: 遥测帧无效: {error}", path.display(), line_index + 1)
            })?;
            latch.absorb(&frame);
            let snapshot = snapshot_json(&frame, latch.current(), &[]);
            let received_at = record
                .get("received_at_unix_ms")
                .and_then(Value::as_u64)
                .or_else(|| {
                    frame
                        .header
                        .as_ref()
                        .map(|header| header.game_time_unix_ms.max(0) as u64)
                })
                .unwrap_or_else(|| frames.len() as u64 * 50);
            let index = frames.len();
            if index == start
                && frames
                    .last()
                    .is_some_and(|prev| prev.received_at_unix_ms > received_at)
            {
                return Err(format!(
                    "{} 的时间早于上一分片末尾，请检查是否属于同一次录制",
                    path.display()
                ));
            }
            stages.observe(index, received_at, &snapshot);
            frames.push(ReplayFrame {
                frame: Arc::new(frame),
                received_at_unix_ms: received_at,
                contract: latch.current().cloned(),
            });
        }

        if !saw_line {
            return Err(format!("{} 是空分片", path.display()));
        }
        Ok(())
    }

    fn finish(self, path: PathBuf) -> Result<ReplayRecording, String> {
        let Self {
            frames,
            stages,
            segment_starts,
            ..
        } = self;
        if frames.is_empty() {
            return Err(format!("{} 中没有可回放的遥测帧", path.display()));
        }
        let base_time = frames[0].received_at_unix_ms;
        let duration_ms = frames
            .last()
            .map(|frame| frame.received_at_unix_ms.saturating_sub(base_time))
            .unwrap_or(0);
        Ok(ReplayRecording {
            path,
            segment_starts,
            frames,
            stages: stages.finish(),
            duration_ms,
        })
    }
}
