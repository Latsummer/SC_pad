use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use base64::{engine::general_purpose::STANDARD, Engine};
use prost::Message;
use sc_telemetry_client::{ContractLatch, TrackedContract};
use sc_telemetry_proto::v1::TelemetryStreamResponse;
use serde_json::{json, Value};

use crate::telemetry::snapshot_json;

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

// Only recognize the exact suffix produced by RecordingWriter. Numbers in
// ordinary filenames (including timestamps) never imply a shared recording.
fn segment_key(path: &Path) -> (PathBuf, u32) {
    if let Some((stem, suffix)) = path
        .file_stem()
        .and_then(|s| s.to_str())
        .and_then(|stem| stem.rsplit_once(".part"))
    {
        if let Ok(index) = suffix.parse::<u32>() {
            let base = path.with_file_name(format!(
                "{stem}.{}",
                path.extension().unwrap_or_default().to_string_lossy()
            ));
            if index >= 2 && crate::capture::segmented_path(&base, index) == path {
                return (base, index);
            }
        }
    }
    (path.to_owned(), 1)
}

pub struct SegmentGroup {
    pub paths: Vec<PathBuf>,
    pub incomplete: bool,
}

pub fn recording_groups(directory: &Path) -> Result<Vec<SegmentGroup>, String> {
    let entries = match std::fs::read_dir(directory) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(format!("{}: {error}", directory.display())),
    };
    let mut families = std::collections::BTreeMap::<_, Vec<_>>::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("jsonl"))
            || !entry.file_type().is_ok_and(|kind| kind.is_file())
        {
            continue;
        }
        let (base, index) = segment_key(&path);
        families.entry(base).or_default().push((index, path));
    }
    let mut groups = Vec::new();
    for mut parts in families.into_values() {
        parts.sort_by_key(|(index, _)| *index);
        let incomplete = parts
            .iter()
            .enumerate()
            .any(|(i, (index, _))| i + 1 != *index as usize);
        // Never silently jump across a missing file. Keep each continuous run playable.
        for run in parts.chunk_by(|left, right| left.0.checked_add(1) == Some(right.0)) {
            groups.push(SegmentGroup {
                paths: run.iter().map(|(_, path)| path.clone()).collect(),
                incomplete,
            });
        }
    }
    Ok(groups)
}

pub fn load_recording(path: &Path) -> Result<ReplayRecording, String> {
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
        .unwrap_or_else(|| vec![path.to_owned()]);
    let mut frames: Vec<ReplayFrame> = Vec::new();
    let mut latch = ContractLatch::default();
    let mut stages = StageDetector::default();
    let mut segment_starts = Vec::new();
    for path in &paths {
        let input = File::open(path).map_err(|error| format!("{}: {error}", path.display()))?;
        let start = frames.len();
        segment_starts.push(start);
        for (line_index, line) in BufReader::new(input).lines().enumerate() {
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

        if frames.len() == start && path.metadata().is_ok_and(|meta| meta.len() == 0) {
            return Err(format!("{} 是空分片", path.display()));
        }
    }
    if frames.is_empty() {
        return Err(format!("{} 中没有可回放的遥测帧", path.display()));
    }
    let base_time = frames[0].received_at_unix_ms;
    let duration_ms = frames
        .last()
        .map(|frame| frame.received_at_unix_ms.saturating_sub(base_time))
        .unwrap_or(0);
    Ok(ReplayRecording {
        path: paths[0].clone(),
        segment_starts,
        frames,
        stages: stages.finish(),
        duration_ms,
    })
}

#[derive(Clone, Default)]
struct ReplayContext {
    game_state: String,
    locomotion: String,
    seat_name: String,
    vehicle_name: String,
    vehicle_class: String,
    landed: Option<bool>,
    gear: String,
    door_open: String,
    door_lock: String,
    quantum_state: String,
    spool_ratio: f64,
    calibration_ratio: f64,
    operator_mode: String,
    coupled: Option<bool>,
    cruise: Option<bool>,
    hull: Option<f64>,
}

#[derive(Default)]
struct StageDetector {
    stages: Vec<ReplayStage>,
    previous: Option<ReplayContext>,
    base_time: Option<u64>,
}

impl StageDetector {
    fn observe(&mut self, index: usize, received_at: u64, snapshot: &Value) {
        let context = context_from_snapshot(snapshot);
        let base = *self.base_time.get_or_insert(received_at);
        let offset_ms = received_at.saturating_sub(base);
        if self.previous.is_none() {
            let label = if context.locomotion == "SEATED" && !context.vehicle_name.is_empty() {
                format!(
                    "录制开始 · {} · {}",
                    vehicle_label(&context.vehicle_name),
                    seat_label(&context.seat_name)
                )
            } else {
                "录制开始".to_owned()
            };
            self.add(index, offset_ms, label, "start");
            self.previous = Some(context);
            return;
        }

        let previous = self.previous.as_ref().expect("checked above");
        let mut changes: Vec<(String, &'static str)> = Vec::new();

        if context.game_state != previous.game_state && !context.game_state.is_empty() {
            match context.game_state.as_str() {
                "IN_GAME" => changes.push(("进入游戏".into(), "game")),
                "FRONT_END" => changes.push(("离开游戏 · 主菜单".into(), "game")),
                _ => changes.push((format!("游戏状态 · {}", context.game_state), "game")),
            }
        }

        let seated = context.locomotion == "SEATED";
        let was_seated = previous.locomotion == "SEATED";
        let same_vehicle = !context.vehicle_name.is_empty()
            && context.vehicle_name == previous.vehicle_name
            && context.vehicle_class == previous.vehicle_class;
        if seated && !was_seated {
            let label = if context.vehicle_name.is_empty() {
                "上座位".into()
            } else {
                format!(
                    "上座位 · {} · {}",
                    vehicle_label(&context.vehicle_name),
                    seat_label(&context.seat_name)
                )
            };
            changes.push((label, "seat-enter"));
        } else if seated && was_seated && !context.vehicle_name.is_empty() {
            if previous.vehicle_name.is_empty() {
                changes.push((
                    format!(
                        "仪表接通 · {} · {}",
                        vehicle_label(&context.vehicle_name),
                        seat_label(&context.seat_name)
                    ),
                    "vehicle-ready",
                ));
            } else if !same_vehicle {
                changes.push((
                    format!("更换载具 · {}", vehicle_label(&context.vehicle_name)),
                    "vehicle",
                ));
            } else if context.seat_name != previous.seat_name {
                changes.push((
                    format!("换座 · {}", seat_label(&context.seat_name)),
                    "seat-change",
                ));
            }
        } else if !context.locomotion.is_empty()
            && !seated
            && previous.locomotion != context.locomotion
        {
            if was_seated {
                changes.push((
                    format!("下座位 · {}", locomotion_label(&context.locomotion)),
                    "seat-leave",
                ));
            }
            if previous.locomotion != "EVA" && context.locomotion == "EVA" {
                changes.push(("进入 EVA".into(), "eva"));
            } else if previous.locomotion == "EVA" && context.locomotion != "EVA" {
                changes.push((
                    format!("退出 EVA · {}", locomotion_label(&context.locomotion)),
                    "eva",
                ));
            }
        }

        // First readings after boarding are a baseline, not a burst of actions.
        if same_vehicle && seated {
            match (previous.landed, context.landed) {
                (Some(true), Some(false)) => changes.push(("起飞".into(), "takeoff")),
                (Some(false), Some(true)) => changes.push(("着陆".into(), "landing")),
                _ => {}
            }
            if !context.gear.is_empty() && context.gear != previous.gear {
                changes.push((gear_label(&context.gear).into(), "gear"));
            }
            if context.door_open != previous.door_open && !context.door_open.is_empty() {
                changes.push((door_open_label(&context.door_open).into(), "door"));
            }
            if context.door_lock != previous.door_lock && !context.door_lock.is_empty() {
                changes.push((door_lock_label(&context.door_lock).into(), "door-lock"));
            }

            if context.quantum_state != previous.quantum_state && !context.quantum_state.is_empty()
            {
                if previous.quantum_state == "COOLDOWN" {
                    changes.push(("量子冷却结束".into(), "quantum-cooled"));
                }
                if context.quantum_state == "TRAVELING" {
                    changes.push(("量子航行开始".into(), "quantum-travel"));
                } else if previous.quantum_state == "TRAVELING" {
                    changes.push(("量子航行结束".into(), "quantum-travel-end"));
                }
                if context.quantum_state == "COOLDOWN" {
                    changes.push(("量子冷却开始".into(), "quantum-cooling"));
                }
            }
            if previous.spool_ratio <= 0.0 && context.spool_ratio > 0.0 {
                changes.push(("量子预热开始".into(), "quantum-spool"));
            } else if previous.spool_ratio < 0.999 && context.spool_ratio >= 0.999 {
                changes.push(("量子预热完成".into(), "quantum-spooled"));
            }
            if previous.calibration_ratio <= 0.0 && context.calibration_ratio > 0.0 {
                changes.push(("量子校准开始".into(), "quantum-calibration"));
            } else if previous.calibration_ratio < 0.999 && context.calibration_ratio >= 0.999 {
                changes.push(("量子校准完成".into(), "quantum-calibrated"));
            }

            if context.operator_mode != previous.operator_mode && !context.operator_mode.is_empty()
            {
                let label = match context.operator_mode.as_str() {
                    "QUANTUM_NAVIGATION" => Some(("量子模式开启".to_owned(), "quantum-on")),
                    "SCANNING" => Some(("扫描模式".to_owned(), "operator-mode")),
                    "MISSILE" => Some(("导弹模式".to_owned(), "operator-mode")),
                    "MINING" => Some(("采矿模式".to_owned(), "operator-mode")),
                    "SALVAGE" => Some(("打捞模式".to_owned(), "operator-mode")),
                    "COMBAT" if !previous.operator_mode.is_empty() => {
                        Some(("战斗模式".to_owned(), "operator-mode"))
                    }
                    _ => None,
                };
                if let Some(change) = label {
                    changes.push(change);
                }
            }
            if context.coupled != previous.coupled {
                if let Some(enabled) = context.coupled {
                    changes.push((
                        if enabled {
                            "耦合开启"
                        } else {
                            "耦合关闭"
                        }
                        .into(),
                        "ifcs",
                    ));
                }
            }
            if context.cruise != previous.cruise {
                if let Some(enabled) = context.cruise {
                    changes.push((
                        if enabled {
                            "定速巡航开启"
                        } else {
                            "定速巡航关闭"
                        }
                        .into(),
                        "cruise",
                    ));
                }
            }
            if let (Some(previous_hull), Some(current_hull)) = (previous.hull, context.hull) {
                if previous_hull > 0.0 && current_hull <= 0.001 {
                    changes.push(("飞船损毁".into(), "vehicle-destroyed"));
                }
            }
        }
        // Keep primary navigation points discoverable if several events share one frame.
        changes.sort_by_key(|(_, kind)| {
            !matches!(
                *kind,
                "quantum-travel" | "quantum-travel-end" | "takeoff" | "landing"
            )
        });
        for (label, kind) in changes {
            self.add(index, offset_ms, label, kind);
        }
        self.previous = Some(context);
    }

    fn add(&mut self, index: usize, offset_ms: u64, label: String, kind: &'static str) {
        if let Some(previous) = self.stages.last_mut().filter(|stage| stage.index == index) {
            if !previous.label.split(" · ").any(|part| part == label) {
                previous.label.push_str(" · ");
                previous.label.push_str(&label);
            }
            return;
        }
        self.stages.push(ReplayStage {
            index,
            offset_ms,
            label,
            kind: kind.to_owned(),
        });
    }

    fn finish(mut self) -> Vec<ReplayStage> {
        if self.stages.is_empty() {
            self.stages.push(ReplayStage {
                index: 0,
                offset_ms: 0,
                label: "录制开始".into(),
                kind: "start".into(),
            });
        }
        self.stages
    }
}

fn context_from_snapshot(snapshot: &Value) -> ReplayContext {
    let actor_state = snapshot.pointer("/actor/state");
    let vehicle = snapshot.get("vehicle");
    let flight = vehicle.and_then(|value| value.get("flight"));
    let settings = flight.and_then(|value| value.get("settings"));
    ReplayContext {
        game_state: text(snapshot.pointer("/game/state")),
        locomotion: text(actor_state.and_then(|value| value.get("locomotion"))),
        seat_name: text(actor_state.and_then(|value| value.get("seat_name"))),
        vehicle_name: text(vehicle.and_then(|value| value.get("name"))),
        vehicle_class: text(vehicle.and_then(|value| value.get("class_name"))),
        landed: flight
            .and_then(|v| v.pointer("/state/is_landed"))
            .and_then(Value::as_bool),
        gear: text(flight.and_then(|value| value.pointer("/state/gear"))),
        door_open: text(vehicle.and_then(|value| value.pointer("/doors/open_state"))),
        door_lock: text(vehicle.and_then(|value| value.pointer("/doors/lock_state"))),
        quantum_state: text(vehicle.and_then(|value| value.pointer("/quantum_travel/state"))),
        spool_ratio: number(vehicle.and_then(|value| value.pointer("/quantum_travel/spool_ratio")))
            .unwrap_or(0.0),
        calibration_ratio: number(
            vehicle.and_then(|value| value.pointer("/quantum_travel/calibration_ratio")),
        )
        .unwrap_or(0.0),
        operator_mode: text(actor_state.and_then(|value| value.get("operator_mode"))),
        coupled: availability(settings.and_then(|value| value.get("ifcs_coupled"))),
        cruise: availability(settings.and_then(|value| value.get("ifcs_cruise_mode"))),
        hull: number(vehicle.and_then(|value| value.get("health"))),
    }
}

fn text(value: Option<&Value>) -> String {
    value.and_then(Value::as_str).unwrap_or_default().to_owned()
}

fn number(value: Option<&Value>) -> Option<f64> {
    value.and_then(Value::as_f64)
}

fn availability(value: Option<&Value>) -> Option<bool> {
    let value = value?;
    value
        .get("active")
        .and_then(Value::as_bool)
        .or_else(|| value.get("enabled").and_then(Value::as_bool))
}

fn vehicle_label(name: &str) -> String {
    name.lines().next().unwrap_or(name).trim().to_owned()
}

fn seat_label(name: &str) -> String {
    if name.contains("TractorLeft") {
        "左牵引位".into()
    } else if name.contains("TractorRight") {
        "右牵引位".into()
    } else if name.contains("Turret") {
        "炮塔".into()
    } else if name.contains("Pilot") || name.contains("SeatDash") {
        "驾驶座".into()
    } else if name.is_empty() {
        "座位".into()
    } else {
        "座位".into()
    }
}

fn locomotion_label(locomotion: &str) -> &'static str {
    match locomotion {
        "ON_FOOT" => "步行",
        "EVA" => "EVA",
        "SEATED" => "在座",
        _ => "离开座位",
    }
}

fn gear_label(state: &str) -> &'static str {
    match state {
        "DEPLOYING" => "起落架放下中",
        "DEPLOYED" => "起落架已放下",
        "RETRACTING" => "起落架收起中",
        "RETRACTED" => "起落架已收起",
        _ => "起落架状态变化",
    }
}

fn door_open_label(state: &str) -> &'static str {
    match state {
        "OPENING" => "舱门打开中",
        "OPENED" => "舱门已打开",
        "CLOSING" => "舱门关闭中",
        "CLOSED" => "舱门已关闭",
        _ => "舱门状态变化",
    }
}

fn door_lock_label(state: &str) -> &'static str {
    match state {
        "LOCKED" => "舱门已锁定",
        "UNLOCKED" => "舱门已解锁",
        _ => "舱门锁状态变化",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sc_telemetry_proto::v1::{
        ActorFrame, ActorLocomotionState, ActorState, FrameHeader, QuantumTravelState,
        VehicleFlight, VehicleFlightState, VehicleFrame, VehicleQuantumTravel, VehicleState,
    };
    use std::io::Write;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn record(frame: &TelemetryStreamResponse, received_at: u64) -> String {
        json!({
            "received_at_unix_ms": received_at,
            "protobuf_base64": STANDARD.encode(frame.encode_to_vec()),
        })
        .to_string()
    }

    fn frame(
        locomotion: ActorLocomotionState,
        quantum: QuantumTravelState,
    ) -> TelemetryStreamResponse {
        TelemetryStreamResponse {
            header: Some(FrameHeader {
                sequence: 1,
                game_time_unix_ms: 1_000,
            }),
            actor: Some(ActorFrame {
                state: Some(ActorState {
                    locomotion: locomotion as i32,
                    ..ActorState::default()
                }),
                ..ActorFrame::default()
            }),
            vehicle: Some(VehicleFrame {
                state: Some(VehicleState {
                    name: "Aurora".into(),
                    flight: Some(VehicleFlight {
                        state: Some(VehicleFlightState {
                            vtol: None,
                            ..VehicleFlightState::default()
                        }),
                        ..VehicleFlight::default()
                    }),
                    quantum_travel: Some(VehicleQuantumTravel {
                        state: quantum as i32,
                        spool_ratio: if quantum == QuantumTravelState::Traveling {
                            1.0
                        } else {
                            0.0
                        },
                        ..VehicleQuantumTravel::default()
                    }),
                    ..VehicleState::default()
                }),
            }),
            ..TelemetryStreamResponse::default()
        }
    }

    fn stage_snapshot(
        locomotion: &str,
        operator_mode: &str,
        gear: &str,
        door: &str,
        quantum: &str,
        spool: f64,
        calibration: f64,
        coupled: bool,
    ) -> Value {
        json!({
            "game": { "state": "IN_GAME" },
            "actor": {
                "state": {
                    "locomotion": locomotion,
                    "operator_mode": operator_mode,
                    "seat_name": "Pilot"
                }
            },
            "vehicle": {
                "name": "Zeus Mk II ES",
                "class_name": "RSI_Zeus_MkII_ES",
                "health": 1.0,
                "doors": { "open_state": door, "lock_state": "LOCKED" },
                "flight": {
                    "state": { "gear": gear },
                    "settings": {
                        "ifcs_coupled": { "active": coupled },
                        "ifcs_cruise_mode": { "active": false }
                    }
                },
                "quantum_travel": {
                    "state": quantum,
                    "spool_ratio": spool,
                    "calibration_ratio": calibration
                }
            }
        })
    }

    #[test]
    fn detects_and_merges_control_and_quantum_stages() {
        let mut detector = StageDetector::default();
        detector.observe(
            0,
            1_000,
            &stage_snapshot(
                "SEATED",
                "COMBAT",
                "RETRACTED",
                "CLOSED",
                "OFF",
                0.0,
                0.0,
                true,
            ),
        );
        detector.observe(
            10,
            1_500,
            &stage_snapshot(
                "SEATED",
                "COMBAT",
                "DEPLOYING",
                "OPENING",
                "OFF",
                0.0,
                0.0,
                false,
            ),
        );
        detector.observe(
            20,
            2_000,
            &stage_snapshot(
                "SEATED",
                "QUANTUM_NAVIGATION",
                "DEPLOYED",
                "OPENED",
                "IDLE",
                0.45,
                0.25,
                false,
            ),
        );
        detector.observe(
            21,
            2_100,
            &stage_snapshot(
                "SEATED",
                "QUANTUM_NAVIGATION",
                "DEPLOYED",
                "OPENED",
                "IDLE",
                0.8,
                1.0,
                false,
            ),
        );
        detector.observe(
            30,
            2_500,
            &stage_snapshot(
                "SEATED",
                "QUANTUM_NAVIGATION",
                "DEPLOYED",
                "OPENED",
                "TRAVELING",
                1.0,
                1.0,
                false,
            ),
        );
        detector.observe(
            40,
            3_000,
            &stage_snapshot(
                "SEATED",
                "QUANTUM_NAVIGATION",
                "DEPLOYED",
                "OPENED",
                "COOLDOWN",
                0.0,
                0.0,
                false,
            ),
        );

        let stages = detector.finish();
        let at = |index| {
            stages
                .iter()
                .find(|stage| stage.index == index)
                .expect("stage")
        };
        assert_eq!(stages[0].index, 0);
        assert_eq!(stages[0].offset_ms, 0);

        let controls = at(10);
        assert_eq!(controls.offset_ms, 500);
        for label in ["起落架放下中", "舱门打开中", "耦合关闭"] {
            assert!(
                controls.label.contains(label),
                "missing {label}: {}",
                controls.label
            );
        }

        let mode = at(20);
        for label in ["量子模式开启", "量子预热开始", "量子校准开始"] {
            assert!(
                mode.label.contains(label),
                "missing {label}: {}",
                mode.label
            );
        }
        assert!(at(21).label.contains("量子校准完成"));
        assert!(at(30).label.contains("量子航行开始"));
        let cooldown = at(40);
        assert!(cooldown.label.contains("量子航行结束"));
        assert!(cooldown.label.contains("量子冷却开始"));
        assert_eq!(cooldown.offset_ms, 2_000);
    }

    #[test]
    fn split_flight_keeps_one_timeline_and_never_bridges_missing_parts() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("sc-replay-{}-{nonce}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let base = dir.join("flight.v1.jsonl");
        let part = |index| crate::capture::segmented_path(&base, index);
        let line = |time, state| record(&frame(ActorLocomotionState::Seated, state), time);
        std::fs::write(&base, line(1000, QuantumTravelState::Traveling)).unwrap();
        std::fs::write(part(3), line(1100, QuantumTravelState::Cooldown)).unwrap();
        let groups = recording_groups(&dir).unwrap();
        assert_eq!(groups.len(), 2);
        assert!(groups.iter().all(|group| group.incomplete));
        assert_eq!(load_recording(&base).unwrap().frames.len(), 1);
        std::fs::write(part(2), line(1050, QuantumTravelState::Traveling)).unwrap();
        let replay = load_recording(&part(2)).unwrap();
        assert_eq!(replay.path, base);
        assert_eq!(replay.frames.len(), 3);
        assert_eq!(replay.duration_ms, 100);
        assert_eq!(replay.summary(1, false, 1.0, false)["segment"], 2);
        assert_eq!(replay.stages.len(), 2);
        assert_eq!(replay.stages[1].kind, "quantum-travel-end");
        assert_eq!(replay.stages[1].index, 2);
        std::fs::write(part(2), line(950, QuantumTravelState::Traveling)).unwrap();
        assert!(load_recording(&base).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn seat_animation_and_first_instrument_readings_are_distinct() {
        let mut detector = StageDetector::default();
        let foot = json!({"actor":{"state":{"locomotion":"ON_FOOT"}}});
        let seated = json!({"actor":{"state":{"locomotion":"SEATED"}}});
        let mut ship = seated.clone();
        ship["vehicle"] =
            json!({"name":"600i","flight":{"state":{"is_landed":true,"gear":"DEPLOYED"}}});
        let mut flying = ship.clone();
        flying["vehicle"]["flight"]["state"]["is_landed"] = json!(false);
        for (i, data) in [&foot, &seated, &ship, &flying, &ship, &seated, &foot]
            .iter()
            .enumerate()
        {
            detector.observe(i, i as u64 * 50, data);
        }
        let stages = detector.finish();
        assert_eq!(
            stages.iter().map(|s| s.kind.as_str()).collect::<Vec<_>>(),
            [
                "start",
                "seat-enter",
                "vehicle-ready",
                "takeoff",
                "landing",
                "seat-leave"
            ]
        );
        assert!(!stages[2].label.contains("起落架"));
        assert_eq!(stages.last().unwrap().index, 6);
    }

    #[test]
    fn loads_raw_recording_and_detects_replay_stages() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "sc-pad-replay-{}-{nonce}.jsonl",
            std::process::id()
        ));
        let mut file = File::create(&path).expect("create");
        writeln!(
            file,
            "{}",
            json!({"record_type":"triggerable_actions","actions":[]})
        )
        .expect("write action line");
        writeln!(
            file,
            "{}",
            record(
                &frame(ActorLocomotionState::OnFoot, QuantumTravelState::Idle),
                1_000
            )
        )
        .expect("write first");
        writeln!(
            file,
            "{}",
            record(
                &frame(ActorLocomotionState::Seated, QuantumTravelState::Traveling),
                2_000
            )
        )
        .expect("write second");
        drop(file);

        let recording = load_recording(&path).expect("recording");
        assert_eq!(recording.frames.len(), 2);
        assert_eq!(recording.duration_ms, 1000);
        assert!(recording.stages.len() >= 2);
        assert!(recording
            .stages
            .iter()
            .any(|stage| stage.label.contains("上座位")));
        assert!(recording
            .stages
            .iter()
            .any(|stage| stage.label.contains("量子航行开始")));

        std::fs::remove_file(path).expect("cleanup");
    }
}
