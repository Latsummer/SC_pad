use std::io::Write;
use std::time::{SystemTime, UNIX_EPOCH};

use sc_telemetry_proto::v1::{
    ActorFrame, ActorLocomotionState, ActorState, FrameHeader, QuantumTravelState, VehicleFlight,
    VehicleFlightState, VehicleFrame, VehicleQuantumTravel, VehicleState,
};

use super::*;

fn record(frame: &TelemetryStreamResponse, received_at: u64) -> String {
    json!({
        "received_at_unix_ms": received_at,
        "protobuf_base64": STANDARD.encode(frame.encode_to_vec()),
    })
    .to_string()
}

fn frame(locomotion: ActorLocomotionState, quantum: QuantumTravelState) -> TelemetryStreamResponse {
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

#[test]
fn recording_zip_roundtrip_keeps_only_this_flight_and_its_timeline() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path().join("试飞.v1.jsonl");
    let part = |i| crate::capture::segmented_path(&base, i);
    let mut writer = crate::capture::RecordingWriter::create_with_limit(&base, 1).unwrap();
    for (time, state) in [
        (1000, QuantumTravelState::Traveling),
        (1100, QuantumTravelState::Cooldown),
    ] {
        let line = record(&frame(ActorLocomotionState::Seated, state), time);
        writer
            .write_value(&serde_json::from_str(&line).unwrap())
            .unwrap();
    }
    writer.flush().unwrap();
    let raw = load_recording(&base).unwrap();
    std::fs::write(part(3), b"unrelated file").unwrap();
    let path = writer.archive().unwrap();
    assert_eq!(path, dir.path().join("试飞.v1.zip"));
    assert!(!base.exists() && !part(2).exists());
    assert_eq!(std::fs::read(part(3)).unwrap(), b"unrelated file");
    let replay = load_recording(&path).unwrap();
    assert_eq!(replay.path, path);
    assert_eq!(replay.summary(1, false, 1.0, false)["segment_count"], 2);
    assert_eq!(replay.frames.len(), raw.frames.len());
    assert_eq!(replay.duration_ms, raw.duration_ms);
    assert_eq!(replay.stages[1].kind, "quantum-travel-end");
    assert_eq!(replay.stages[1].index, 1);
    assert_eq!(load_recording(&base).unwrap().path, path);
    assert!(!base.exists() && !part(2).exists());
    let next = crate::capture::RecordingWriter::create(&base, 64).unwrap();
    assert_eq!(next.base_path(), dir.path().join("试飞.v1-2.jsonl"));
}

#[test]
fn zip_replay_orders_entries_and_rejects_missing_or_mixed_parts() {
    use zip::{write::SimpleFileOptions, ZipWriter};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("renamed.ZIP");
    let make_zip = |last: &str| {
        let mut zip = ZipWriter::new(File::create(&path).unwrap());
        for (name, time) in [(last, 1500), ("flight.jsonl", 1000)] {
            zip.start_file(name, SimpleFileOptions::default()).unwrap();
            let line = record(
                &frame(ActorLocomotionState::Seated, QuantumTravelState::Traveling),
                time,
            );
            writeln!(zip, "{line}").unwrap();
        }
        zip.finish().unwrap();
    };
    make_zip("flight.part0002.jsonl");
    assert_eq!(load_recording(&path).unwrap().duration_ms, 500);
    for invalid in ["flight.part0003.jsonl", "other.jsonl", "../escape.jsonl"] {
        make_zip(invalid);
        assert!(load_recording(&path).is_err());
    }
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
}
