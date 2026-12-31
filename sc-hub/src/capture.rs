mod archive;

use std::fs::{self, File};
use std::io::{self, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::{engine::general_purpose::STANDARD, Engine};
use prost::Message;
use sc_telemetry_proto::v1::{Gauge, TelemetryStreamResponse};
use serde_json::{json, Value};

pub const MIN_SEGMENT_MB: u64 = 50;
pub const MAX_SEGMENT_MB: u64 = 80;
pub const DEFAULT_SEGMENT_MB: u64 = 64;
const BYTES_PER_MB: u64 = 1024 * 1024;
// Keep several typical 20 Hz batches in memory. Larger bursts may flush early.
const RECORDING_BUFFER_BYTES: usize = 64 * 1024;

#[derive(Debug)]
pub struct WriteOutcome {
    pub rotated: bool,
}

pub struct RecordingWriter {
    base_path: PathBuf,
    segment_mb: u64,
    max_bytes: u64,
    file: BufWriter<File>,
    current_path: PathBuf,
    current_bytes: u64,
    closed_sizes: Vec<u64>,
    frames: u64,
    lines: u64,
}

impl RecordingWriter {
    pub fn create(path: &Path, segment_mb: u64) -> io::Result<Self> {
        Self::create_internal(path, segment_mb, segment_mb.saturating_mul(BYTES_PER_MB))
    }

    #[cfg(test)]
    pub(crate) fn create_with_limit(path: &Path, max_bytes: u64) -> io::Result<Self> {
        Self::create_internal(path, 1, max_bytes)
    }

    fn create_internal(path: &Path, segment_mb: u64, max_bytes: u64) -> io::Result<Self> {
        if let Some(parent) = path
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
        {
            fs::create_dir_all(parent)?;
        }
        let (base_path, file) = create_recording_file(path)?;
        Ok(Self {
            current_path: base_path.clone(),
            base_path,
            segment_mb,
            max_bytes: max_bytes.max(1),
            file: BufWriter::with_capacity(RECORDING_BUFFER_BYTES, file),
            current_bytes: 0,
            closed_sizes: Vec::new(),
            frames: 0,
            lines: 0,
        })
    }

    pub fn base_path(&self) -> &Path {
        &self.base_path
    }

    pub fn write_value(&mut self, value: &Value) -> io::Result<WriteOutcome> {
        let mut line = serde_json::to_vec(value)
            .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
        line.push(b'\n');

        let mut rotated = false;
        if self.current_bytes > 0
            && self.current_bytes.saturating_add(line.len() as u64) > self.max_bytes
        {
            self.rotate()?;
            rotated = true;
        }

        self.file.write_all(&line)?;
        self.current_bytes = self.current_bytes.saturating_add(line.len() as u64);
        self.lines = self.lines.saturating_add(1);
        if value.get("record_type").is_none() {
            self.frames = self.frames.saturating_add(1);
        }
        Ok(WriteOutcome { rotated })
    }

    pub(crate) fn flush(&mut self) -> io::Result<()> {
        self.file.flush()
    }

    fn rotate(&mut self) -> io::Result<()> {
        self.flush()?;
        let next_index = self.closed_sizes.len() as u32 + 2;
        let next_path = segmented_path(&self.base_path, next_index);
        let file = File::create_new(&next_path)?;
        self.closed_sizes.push(self.current_bytes);
        self.file = BufWriter::with_capacity(RECORDING_BUFFER_BYTES, file);
        self.current_path = next_path;
        self.current_bytes = 0;
        Ok(())
    }

    pub fn status(&self) -> Value {
        json!({
            "active": true,
            "base_path": self.base_path,
            "current_file": self.current_path,
            "segment_mb": self.segment_mb,
            "current_bytes": self.current_bytes,
            "segment_index": self.closed_sizes.len() + 1,
            "frames": self.frames,
            "lines": self.lines,
        })
    }
}

fn create_recording_file(path: &Path) -> io::Result<(PathBuf, File)> {
    let mut candidate = path.to_path_buf();
    let mut suffix = 2;
    loop {
        // A leftover second part would be joined to the new recording on replay.
        if !candidate.with_extension("zip").try_exists()?
            && !segmented_path(&candidate, 2).try_exists()?
        {
            match File::create_new(&candidate) {
                Ok(file) => return Ok((candidate, file)),
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
                Err(error) => return Err(error),
            }
        }
        let mut name = path.file_stem().unwrap_or_default().to_owned();
        name.push(format!("-{suffix}"));
        if let Some(extension) = path.extension() {
            name.push(".");
            name.push(extension);
        }
        candidate = path.with_file_name(name);
        suffix += 1;
    }
}

pub fn segmented_path(base: &Path, index: u32) -> PathBuf {
    if index <= 1 {
        return base.to_path_buf();
    }
    let parent = base.parent().unwrap_or_else(|| Path::new(""));
    let stem = base
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("recording");
    let extension = base.extension().and_then(|value| value.to_str());
    let file_name = match extension {
        Some(extension) if !extension.is_empty() => {
            format!("{stem}.part{index:04}.{extension}")
        }
        _ => format!("{stem}.part{index:04}"),
    };
    parent.join(file_name)
}

pub fn validate_segment_mb(segment_mb: u64) -> Result<u64, String> {
    if (MIN_SEGMENT_MB..=MAX_SEGMENT_MB).contains(&segment_mb) {
        Ok(segment_mb)
    } else {
        Err(format!(
            "单片大小需要在 {MIN_SEGMENT_MB}～{MAX_SEGMENT_MB} MB 之间"
        ))
    }
}

fn gauge_json(gauge: Option<&Gauge>) -> Option<Value> {
    gauge.map(|value| json!({ "current": value.current, "max": value.max }))
}

pub(crate) fn frame_json(
    frame: &TelemetryStreamResponse,
    source: &str,
) -> Result<Value, Box<dyn std::error::Error>> {
    let header = frame.header.as_ref();
    let vitals = frame.actor.as_ref().and_then(|actor| actor.vitals.as_ref());
    let flight = frame
        .vehicle
        .as_ref()
        .and_then(|vehicle| vehicle.state.as_ref())
        .and_then(|state| state.flight.as_ref());
    let flight_state = flight.and_then(|flight| flight.state.as_ref());
    Ok(json!({
        "capture_version": 1,
        "sdk_version": "sc-5.0.4",
        "source": source,
        "received_at_unix_ms": SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis(),
        "sequence": header.map(|header| header.sequence),
        "game_time_unix_ms": header.map(|header| header.game_time_unix_ms),
        "vitals": vitals.map(|vitals| json!({
            "heart_rate_bpm": vitals.heart_rate,
            "health": gauge_json(vitals.health.as_ref()),
            "oxygen": gauge_json(vitals.oxygen.as_ref()),
        })),
        "flight": flight_state.map(|state| json!({
            "landed": state.is_landed,
            "gear": state.gear,
            "vtol": state.vtol,
        })),
        "protobuf_base64": STANDARD.encode(frame.encode_to_vec()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_path(name: &str) -> PathBuf {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        std::env::temp_dir().join(format!(
            "sc-pad-capture-{name}-{}-{nonce}",
            std::process::id()
        ))
    }

    #[test]
    fn segments_use_the_requested_base_for_the_first_file() {
        let base = PathBuf::from("/tmp/flight.jsonl");
        assert_eq!(segmented_path(&base, 1), base);
        assert_eq!(
            segmented_path(&base, 2),
            PathBuf::from("/tmp/flight.part0002.jsonl")
        );
    }

    #[test]
    fn batches_frames_and_actions_until_flush_and_drains_before_rotation() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().join("buffered.jsonl");
        let mut writer = RecordingWriter::create_with_limit(&base, 64).unwrap();
        writer.write_value(&json!(1)).unwrap();
        writer
            .write_value(&json!({"record_type":"triggerable_actions"}))
            .unwrap();
        assert_eq!(writer.status()["frames"], 1);
        assert_eq!(writer.status()["lines"], 2);
        assert_eq!(fs::metadata(&base).unwrap().len(), 0);
        writer.flush().unwrap();
        assert_eq!(
            fs::read(&base).unwrap(),
            b"1\n{\"record_type\":\"triggerable_actions\"}\n"
        );

        writer.write_value(&json!(2)).unwrap();
        assert!(writer.write_value(&json!("a".repeat(32))).unwrap().rotated);
        assert!(fs::read(&base).unwrap().ends_with(b"2\n"));
        assert_eq!(fs::metadata(segmented_path(&base, 2)).unwrap().len(), 0);
        writer.flush().unwrap();
        assert_eq!(fs::metadata(segmented_path(&base, 2)).unwrap().len(), 35);
    }

    #[test]
    fn repeated_starts_keep_previous_recordings_and_use_distinct_segments() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("2026-1231-123045.jsonl");
        fs::write(&path, b"first").unwrap();
        fs::write(segmented_path(&path, 2), b"first part 2").unwrap();
        let mut second = RecordingWriter::create_with_limit(&path, 1).unwrap();
        let second_path = dir.path().join("2026-1231-123045-2.jsonl");
        assert_eq!(second.status()["base_path"], json!(second_path));
        second.write_value(&json!(1)).unwrap();
        second.write_value(&json!(2)).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"first");
        assert_eq!(fs::read(segmented_path(&path, 2)).unwrap(), b"first part 2");
        second.flush().unwrap();
        assert_eq!(fs::read(segmented_path(&second_path, 2)).unwrap(), b"2\n");
        let third = RecordingWriter::create(&path, 64).unwrap();
        assert_eq!(
            third.base_path(),
            dir.path().join("2026-1231-123045-3.jsonl")
        );
        assert_eq!(
            crate::replay::recording_groups(dir.path()).unwrap().len(),
            3
        );
    }

    #[test]
    fn skips_orphaned_segments_and_never_overwrites_a_late_conflict() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("试飞.v1.jsonl");
        fs::write(segmented_path(&path, 2), b"old").unwrap();
        let mut writer = RecordingWriter::create_with_limit(&path, 1).unwrap();
        assert_eq!(writer.base_path(), dir.path().join("试飞.v1-2.jsonl"));
        writer.write_value(&json!(1)).unwrap();
        let conflict = segmented_path(writer.base_path(), 2);
        fs::write(&conflict, b"existing").unwrap();
        let error = writer.write_value(&json!(2)).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read(conflict).unwrap(), b"existing");
        assert_eq!(writer.status()["segment_index"], 1);
    }

    #[test]
    fn rotates_before_a_line_would_exceed_the_limit() {
        let path = temp_path("rotate").join("flight.jsonl");
        let mut writer = RecordingWriter::create_with_limit(&path, 220).expect("writer");
        let value = json!({"value": "0123456789012345678901234567890123456789"});
        let mut rotated = false;
        for _ in 0..12 {
            rotated |= writer.write_value(&value).expect("write").rotated;
        }
        assert!(rotated);
        assert!(path.is_file());
        assert!(segmented_path(&path, 2).is_file());
        assert!(writer.current_bytes <= 220);

        drop(writer);
        fs::remove_dir_all(path.parent().expect("parent")).expect("cleanup");
    }

    #[test]
    fn segment_validation_stays_within_fifty_to_eighty_mb() {
        assert!(validate_segment_mb(49).is_err());
        assert_eq!(validate_segment_mb(50), Ok(50));
        assert_eq!(validate_segment_mb(80), Ok(80));
        assert!(validate_segment_mb(81).is_err());
    }
}
