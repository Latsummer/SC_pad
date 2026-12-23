use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use serde_json::Value;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{tcp::OwnedWriteHalf, TcpListener, TcpStream},
    sync::{mpsc, watch},
    time::MissedTickBehavior,
};

use crate::keyboard::{self, Hotkey};
use crate::server::UiHub;

const MAGIC: &[u8; 4] = b"SCPT";
const PROTOCOL_VERSION: u8 = 1;
const HEADER_SIZE: usize = 16;
const MAX_PAYLOAD_SIZE: usize = 2048;
const FRAME_STATE: u8 = 1;
const FRAME_ACTION: u8 = 16;
const ACTION_FLAG_TRIGGER: u16 = 1;
const STATE_HEARTBEAT_INTERVAL: Duration = Duration::from_millis(500);
const SERIAL_RETRY_DELAY: Duration = Duration::from_millis(1500);

const ACTION_GEAR_TOGGLE: u16 = 0;
const ACTION_LIGHTS_TOGGLE: u16 = 1;
const ACTION_COUPLED_TOGGLE: u16 = 2;
const ACTION_CRUISE_TOGGLE: u16 = 3;
const ACTION_DOOR_TOGGLE: u16 = 4;
const ACTION_QUANTUM_TOGGLE: u16 = 5;
const ACTION_MISSILE_MODE: u16 = 6;
const ACTION_EXTRACTION_MODE: u16 = 7;
const ACTION_REQUEST_HANGAR: u16 = 8;
const ACTION_MASTER_POWER_TOGGLE: u16 = 9;
const ACTION_SHIELD_POWER_TOGGLE: u16 = 10;
const ACTION_ENGINE_POWER_TOGGLE: u16 = 11;
const ACTION_WEAPON_POWER_TOGGLE: u16 = 12;

#[derive(Clone, Copy, PartialEq, Eq)]
enum ActionSource {
    TcpSimulator,
    SerialDevice,
}

const TAG_CONNECTION: u16 = 2;
const TAG_SHIELD_FACES: u16 = 10;
const TAG_SHIELD_VALUES: u16 = 11;
const TAG_HULL: u16 = 12;
const TAG_ANNUNCIATORS: u16 = 13;
const TAG_GEAR: u16 = 14;
const TAG_LANDED: u16 = 15;
const TAG_LIGHTS: u16 = 16;
const TAG_COUPLED: u16 = 17;
const TAG_CRUISE: u16 = 18;
const TAG_DOOR_OPEN: u16 = 19;
const TAG_DOOR_LOCK: u16 = 20;
const TAG_QUANTUM: u16 = 21;
const TAG_OPERATOR_MODE: u16 = 22;
const TAG_POWER_BITS: u16 = 23;
const TAG_HEALTH: u16 = 40;
const TAG_OXYGEN: u16 = 41;
const TAG_HUNGER: u16 = 42;
const TAG_THIRST: u16 = 43;
const TAG_BODY_TEMPERATURE: u16 = 44;
const TAG_EXTERNAL_TEMPERATURE: u16 = 45;
const TAG_BREATHABLE: u16 = 46;
const TAG_GRAVITY: u16 = 47;
const TAG_PRESSURE: u16 = 48;
const TAG_RADIATION: u16 = 49;
const TAG_INTOXICATION: u16 = 50;
const TAG_ARMISTICE: u16 = 51;
const TAG_UEC: u16 = 52;
const TAG_CRIME: u16 = 53;
const TAG_CONTRACT_COMPLETED: u16 = 54;
const TAG_CONTRACT_TOTAL: u16 = 55;
const TAG_LOCOMOTION: u16 = 56;
const TAG_PLAYER_NAME: u16 = 57;
const TAG_LOCATION_PARENTS: u16 = 58;
const TAG_LOCATION_PRIMARY: u16 = 59;
const TAG_JURISDICTION: u16 = 60;
const TAG_CONTRACT_TITLE: u16 = 61;
const TAG_CONTRACT_GIVER: u16 = 62;
const TAG_CONTRACT_OBJECTIVE: u16 = 63;
const TAG_CONTRACT_KNOWN: u16 = 64;

pub fn crc16_ccitt(data: &[u8]) -> u16 {
    let mut crc = 0xFFFF_u16;
    for byte in data {
        crc ^= u16::from(*byte) << 8;
        for _ in 0..8 {
            crc = if crc & 0x8000 != 0 {
                (crc << 1) ^ 0x1021
            } else {
                crc << 1
            };
        }
    }
    crc
}

fn push_u8(output: &mut Vec<u8>, tag: u16, value: u8) {
    push_field(output, tag, &[value]);
}

fn push_bool(output: &mut Vec<u8>, tag: u16, value: Option<bool>) {
    push_u8(output, tag, value.map_or(255, |flag| u8::from(flag)));
}

fn push_u16(output: &mut Vec<u8>, tag: u16, value: u16) {
    push_field(output, tag, &value.to_le_bytes());
}

fn push_i16(output: &mut Vec<u8>, tag: u16, value: i16) {
    push_field(output, tag, &value.to_le_bytes());
}

fn push_i32(output: &mut Vec<u8>, tag: u16, value: i32) {
    push_field(output, tag, &value.to_le_bytes());
}

fn push_i64(output: &mut Vec<u8>, tag: u16, value: i64) {
    push_field(output, tag, &value.to_le_bytes());
}

fn push_text(output: &mut Vec<u8>, tag: u16, value: &str) {
    let mut end = value.len().min(u16::MAX as usize);
    while end > 0 && !value.is_char_boundary(end) {
        end -= 1;
    }
    push_field(output, tag, &value.as_bytes()[..end]);
}

fn push_field(output: &mut Vec<u8>, tag: u16, data: &[u8]) {
    output.extend_from_slice(&tag.to_le_bytes());
    output.extend_from_slice(&(data.len() as u16).to_le_bytes());
    output.extend_from_slice(data);
}

fn finite_number(value: Option<&Value>) -> Option<f64> {
    let value = value?;
    if let Some(number) = value.as_f64() {
        return number.is_finite().then_some(number);
    }
    None
}

fn percent_value(value: Option<&Value>) -> Option<u8> {
    let value = value?;
    let ratio = if let Some(number) = value.as_f64() {
        if !number.is_finite() {
            return None;
        }
        if (0.0..=1.0).contains(&number) {
            number * 100.0
        } else {
            number
        }
    } else {
        let current = finite_number(value.get("current"))?;
        let maximum = finite_number(value.get("max")).unwrap_or(100.0);
        if maximum <= 0.0 {
            0.0
        } else {
            current / maximum * 100.0
        }
    };
    Some(ratio.round().clamp(0.0, 100.0) as u8)
}

fn path<'a>(root: &'a Value, keys: &[&str]) -> Option<&'a Value> {
    let mut cursor = root;
    for key in keys {
        cursor = cursor.get(*key)?;
    }
    Some(cursor)
}

fn bool_at(root: &Value, keys: &[&str]) -> Option<bool> {
    path(root, keys)?.as_bool()
}

fn availability_active(root: &Value, keys: &[&str]) -> Option<bool> {
    let value = path(root, keys)?;
    if let Some(flag) = value.as_bool() {
        return Some(flag);
    }
    value
        .get("active")
        .and_then(Value::as_bool)
        .or_else(|| value.get("enabled").and_then(Value::as_bool))
}

fn text_at<'a>(root: &'a Value, keys: &[&str]) -> Option<&'a str> {
    path(root, keys)?.as_str()
}

fn connection_value(meta: &Value, status: &Value) -> u8 {
    if meta.get("source").and_then(Value::as_str) == Some("mock") {
        return 3;
    }
    match status.get("code").and_then(Value::as_str) {
        Some("connected" | "stale") => 2,
        Some("connecting") => 1,
        _ => 0,
    }
}

fn gear_value(vehicle: Option<&Value>) -> u8 {
    match vehicle.and_then(|value| text_at(value, &["flight", "state", "gear"])) {
        Some("RETRACTED") => 1,
        Some("DEPLOYING") => 2,
        Some("DEPLOYED") => 3,
        Some("RETRACTING") => 4,
        _ => 255,
    }
}

fn quantum_value(actor: Option<&Value>, vehicle: Option<&Value>) -> u8 {
    let travel_state = vehicle.and_then(|value| text_at(value, &["quantum_travel", "state"]));
    let quantum_mode = actor.and_then(|value| text_at(value, &["state", "operator_mode"]))
        == Some("QUANTUM_NAVIGATION");
    if quantum_mode {
        return match travel_state {
            Some("ALIGNING") => 2,
            Some("COOLDOWN") => 3,
            Some("TRAVELING") => 4,
            Some("OFF") => 6,
            _ => 5,
        };
    }
    match travel_state {
        Some("IDLE") => 1,
        Some("ALIGNING") => 2,
        Some("COOLDOWN") => 3,
        Some("TRAVELING") => 4,
        Some("OFF") => 6,
        _ => 0,
    }
}

fn operator_mode_value(actor: Option<&Value>) -> u8 {
    match actor.and_then(|value| text_at(value, &["state", "operator_mode"])) {
        Some("COMBAT") => 1,
        Some("MINING") => 2,
        Some("SALVAGE") => 3,
        Some("MISSILE") => 4,
        Some("QUANTUM_NAVIGATION") => 5,
        _ => 0,
    }
}

fn annunciator_value(value: Option<&Value>) -> u8 {
    match value.and_then(Value::as_str) {
        Some("NOMINAL") => 1,
        Some("OFF") => 2,
        Some("MINOR_FLASHING") => 3,
        Some("MINOR_ON") => 4,
        Some("MAJOR_FLASHING") => 5,
        Some("MAJOR_ON") => 6,
        _ => 0,
    }
}

pub fn encode_state_payload(state: &Value, meta: &Value, status: &Value) -> Vec<u8> {
    let actor = state.get("actor");
    let vehicle = state.get("vehicle").filter(|value| value.is_object());
    let mut payload = Vec::with_capacity(512);

    let suggested_view = if matches!(
        actor.and_then(|value| text_at(value, &["state", "locomotion"])),
        Some("ON_FOOT" | "EVA")
    ) {
        1
    } else {
        0
    };
    push_u8(&mut payload, 1, suggested_view);
    push_u8(&mut payload, TAG_CONNECTION, connection_value(meta, status));

    let faces =
        vehicle.and_then(|value| path(value, &["shields", "faces"]).and_then(Value::as_array));
    let level = vehicle.and_then(|value| path(value, &["shields", "level"]));
    let shield_values = if let Some(faces) = faces.filter(|items| !items.is_empty()) {
        let count = faces.len().min(4);
        push_u8(&mut payload, TAG_SHIELD_FACES, count as u8);
        let mut bytes = [255_u8; 4];
        for (index, face) in faces.iter().take(4).enumerate() {
            bytes[index] = percent_value(Some(face)).unwrap_or(255);
        }
        bytes
    } else if let Some(level) = level {
        push_u8(&mut payload, TAG_SHIELD_FACES, 1);
        let mut bytes = [255_u8; 4];
        bytes[0] = percent_value(Some(level)).unwrap_or(255);
        bytes
    } else {
        push_u8(&mut payload, TAG_SHIELD_FACES, 255);
        [255_u8; 4]
    };
    push_field(&mut payload, TAG_SHIELD_VALUES, &shield_values);
    push_u8(
        &mut payload,
        TAG_HULL,
        vehicle
            .and_then(|value| percent_value(value.get("health")))
            .unwrap_or(255),
    );

    let keys = [
        "pwr", "wpn", "thr", "shld", "cool", "qdrv", "radr", "prox", "hit", "misl",
    ];
    let mut annunciators = [0_u8; 10];
    for (index, key) in keys.iter().enumerate() {
        annunciators[index] =
            annunciator_value(vehicle.and_then(|value| path(value, &["annunciators", key])));
    }
    push_field(&mut payload, TAG_ANNUNCIATORS, &annunciators);

    push_u8(&mut payload, TAG_GEAR, gear_value(vehicle));
    push_bool(
        &mut payload,
        TAG_LANDED,
        vehicle.and_then(|value| bool_at(value, &["flight", "state", "is_landed"])),
    );
    push_bool(
        &mut payload,
        TAG_LIGHTS,
        vehicle.and_then(|value| bool_at(value, &["lights_enabled"])),
    );
    push_bool(
        &mut payload,
        TAG_COUPLED,
        vehicle
            .and_then(|value| availability_active(value, &["flight", "settings", "ifcs_coupled"])),
    );
    push_bool(
        &mut payload,
        TAG_CRUISE,
        vehicle.and_then(|value| {
            availability_active(value, &["flight", "settings", "ifcs_cruise_mode"])
        }),
    );
    let door_open = vehicle.and_then(|value| text_at(value, &["doors", "open_state"]));
    push_u8(
        &mut payload,
        TAG_DOOR_OPEN,
        match door_open {
            Some("OPENED") => 1,
            Some("CLOSED") => 0,
            _ => 255,
        },
    );
    let door_lock = vehicle.and_then(|value| text_at(value, &["doors", "lock_state"]));
    push_u8(
        &mut payload,
        TAG_DOOR_LOCK,
        match door_lock {
            Some("LOCKED") => 1,
            Some("UNLOCKED") => 0,
            _ => 255,
        },
    );
    push_u8(&mut payload, TAG_QUANTUM, quantum_value(actor, vehicle));
    push_u8(&mut payload, TAG_OPERATOR_MODE, operator_mode_value(actor));

    let mut power_bits = 0_u8;
    for (bit, key) in ["powerplants", "shield_generators", "engines", "weapons"]
        .iter()
        .enumerate()
    {
        if vehicle.and_then(|value| bool_at(value, &["power", key])) == Some(true) {
            power_bits |= 1 << bit;
        }
    }
    push_u8(&mut payload, TAG_POWER_BITS, power_bits);

    let vitals = actor.and_then(|value| value.get("vitals"));
    let environment = actor.and_then(|value| value.get("environment"));
    push_u8(
        &mut payload,
        TAG_HEALTH,
        vitals
            .and_then(|value| percent_value(value.get("health")))
            .unwrap_or(255),
    );
    push_u8(
        &mut payload,
        TAG_OXYGEN,
        vitals
            .and_then(|value| percent_value(value.get("oxygen")))
            .unwrap_or(255),
    );
    push_u8(
        &mut payload,
        TAG_HUNGER,
        vitals
            .and_then(|value| percent_value(value.get("hunger")))
            .unwrap_or(255),
    );
    push_u8(
        &mut payload,
        TAG_THIRST,
        vitals
            .and_then(|value| percent_value(value.get("thirst")))
            .unwrap_or(255),
    );

    let body_temperature = vitals
        .and_then(|value| {
            value
                .get("body_temperature")
                .and_then(|temperature| temperature.get("current"))
                .or_else(|| value.get("body_temperature"))
        })
        .and_then(Value::as_f64);
    push_i16(
        &mut payload,
        TAG_BODY_TEMPERATURE,
        body_temperature
            .map(|value| {
                (value * 10.0)
                    .round()
                    .clamp(i16::MIN as f64, i16::MAX as f64) as i16
            })
            .unwrap_or(i16::MIN),
    );
    let external_temperature = environment
        .and_then(|value| value.get("external_temperature"))
        .and_then(Value::as_f64);
    push_i16(
        &mut payload,
        TAG_EXTERNAL_TEMPERATURE,
        external_temperature
            .map(|value| {
                (value * 10.0)
                    .round()
                    .clamp(i16::MIN as f64, i16::MAX as f64) as i16
            })
            .unwrap_or(i16::MIN),
    );
    push_bool(
        &mut payload,
        TAG_BREATHABLE,
        environment.and_then(|value| bool_at(value, &["breathable_atmosphere"])),
    );
    let gravity = vitals.and_then(|value| finite_number(value.get("gravity")));
    push_i32(
        &mut payload,
        TAG_GRAVITY,
        gravity.map_or(i32::MIN, |value| (value * 1000.0).round() as i32),
    );
    let pressure = vitals.and_then(|value| finite_number(value.get("pressure")));
    push_i32(
        &mut payload,
        TAG_PRESSURE,
        pressure.map_or(i32::MIN, |value| (value * 1000.0).round() as i32),
    );
    let radiation =
        environment.and_then(|value| finite_number(value.get("ambient_radiation_rate")));
    push_i32(
        &mut payload,
        TAG_RADIATION,
        radiation.map_or(i32::MIN, |value| (value * 1000.0).round() as i32),
    );
    push_u8(
        &mut payload,
        TAG_INTOXICATION,
        vitals
            .and_then(|value| value.get("intoxication_level"))
            .and_then(Value::as_u64)
            .map_or(255, |value| value.min(255) as u8),
    );
    push_bool(
        &mut payload,
        TAG_ARMISTICE,
        actor.and_then(|value| bool_at(value, &["state", "location", "armistice_zone"])),
    );

    if let Some(uec) = actor
        .and_then(|value| path(value, &["state", "uec_balance"]))
        .and_then(Value::as_i64)
    {
        push_i64(&mut payload, TAG_UEC, uec);
    }
    if let Some(crime) = actor
        .and_then(|value| path(value, &["state", "crime_stat"]))
        .and_then(Value::as_i64)
    {
        push_i32(
            &mut payload,
            TAG_CRIME,
            crime.clamp(i32::MIN as i64, i32::MAX as i64) as i32,
        );
    }

    let contract = actor.and_then(|value| path(value, &["state", "tracked_contract"]));
    if let Some(contract) = contract {
        let pending = bool_at(contract, &["pending"]).unwrap_or(false);
        push_u8(
            &mut payload,
            TAG_CONTRACT_KNOWN,
            if pending { 2 } else { 1 },
        );
        let details = contract.get("details");
        push_u16(
            &mut payload,
            TAG_CONTRACT_COMPLETED,
            details
                .and_then(|value| value.get("objectives_completed"))
                .and_then(Value::as_u64)
                .unwrap_or(0)
                .min(u16::MAX as u64) as u16,
        );
        push_u16(
            &mut payload,
            TAG_CONTRACT_TOTAL,
            details
                .and_then(|value| value.get("objectives_total"))
                .and_then(Value::as_u64)
                .unwrap_or(0)
                .min(u16::MAX as u64) as u16,
        );
        push_text(
            &mut payload,
            TAG_CONTRACT_TITLE,
            details
                .and_then(|value| text_at(value, &["title"]))
                .unwrap_or(if pending {
                    "合同同步中"
                } else {
                    "未命名合同"
                }),
        );
        push_text(
            &mut payload,
            TAG_CONTRACT_GIVER,
            details
                .and_then(|value| text_at(value, &["giver_name"]))
                .unwrap_or("UNKNOWN ISSUER"),
        );
        push_text(
            &mut payload,
            TAG_CONTRACT_OBJECTIVE,
            details
                .and_then(|value| text_at(value, &["current_objective", "text"]))
                .unwrap_or(if pending {
                    "等待合同详情同步"
                } else {
                    "无当前目标"
                }),
        );
    } else {
        push_u8(&mut payload, TAG_CONTRACT_KNOWN, 0);
        push_u16(&mut payload, TAG_CONTRACT_COMPLETED, 0);
        push_u16(&mut payload, TAG_CONTRACT_TOTAL, 0);
        push_text(&mut payload, TAG_CONTRACT_TITLE, "未追踪合同");
        push_text(&mut payload, TAG_CONTRACT_GIVER, "NO TRACKED CONTRACT");
        push_text(&mut payload, TAG_CONTRACT_OBJECTIVE, "");
    }

    let hierarchy = actor
        .and_then(|value| path(value, &["state", "location", "hierarchy"]))
        .and_then(Value::as_array);
    let location_names: Vec<&str> = hierarchy
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    item.as_str()
                        .or_else(|| text_at(item, &["display_name"]))
                        .filter(|name| !name.is_empty())
                })
                .collect()
        })
        .unwrap_or_default();
    let parents = if location_names.len() > 1 {
        location_names[..location_names.len() - 1].join("  >  ")
    } else {
        "—".to_owned()
    };
    let primary = location_names.last().copied().unwrap_or("LOCATION UNKNOWN");
    let jurisdiction = actor
        .and_then(|value| {
            text_at(
                value,
                &["state", "location", "jurisdiction", "display_name"],
            )
        })
        .unwrap_or("NONE");

    push_text(
        &mut payload,
        TAG_LOCOMOTION,
        actor
            .and_then(|value| text_at(value, &["state", "locomotion"]))
            .unwrap_or("UNKNOWN"),
    );
    push_text(
        &mut payload,
        TAG_PLAYER_NAME,
        actor
            .and_then(|value| text_at(value, &["state", "player_name"]))
            .unwrap_or("—"),
    );
    push_text(&mut payload, TAG_LOCATION_PARENTS, &parents);
    push_text(&mut payload, TAG_LOCATION_PRIMARY, primary);
    push_text(&mut payload, TAG_JURISDICTION, jurisdiction);
    payload
}

pub fn encode_state_frame(sequence: u32, payload: &[u8]) -> Vec<u8> {
    let mut frame = Vec::with_capacity(HEADER_SIZE + payload.len());
    frame.extend_from_slice(MAGIC);
    frame.push(PROTOCOL_VERSION);
    frame.push(FRAME_STATE);
    frame.extend_from_slice(&(payload.len() as u16).to_le_bytes());
    frame.extend_from_slice(&sequence.to_le_bytes());
    frame.extend_from_slice(&crc16_ccitt(payload).to_le_bytes());
    frame.extend_from_slice(&0_u16.to_le_bytes());
    frame.extend_from_slice(payload);
    frame
}

fn decode_action_payload(payload: &[u8]) -> Option<(u16, u32)> {
    if payload.len() != 8 {
        return None;
    }
    let action = u16::from_le_bytes([payload[0], payload[1]]);
    let flags = u16::from_le_bytes([payload[2], payload[3]]);
    let request_id = u32::from_le_bytes([payload[4], payload[5], payload[6], payload[7]]);
    (flags & ACTION_FLAG_TRIGGER != 0).then_some((action, request_id))
}

async fn write_frame(writer: &mut OwnedWriteHalf, frame: &[u8]) -> std::io::Result<()> {
    writer.write_all(frame).await?;
    writer.flush().await
}

fn changed_state_frame(
    sequence: &mut u32,
    payload: Vec<u8>,
    last_payload: &mut Option<Vec<u8>>,
    force: bool,
) -> Option<Vec<u8>> {
    if !force && last_payload.as_deref() == Some(payload.as_slice()) {
        return None;
    }
    let frame = encode_state_frame(*sequence, &payload);
    *sequence = sequence.wrapping_add(1);
    *last_payload = Some(payload);
    Some(frame)
}

async fn push_tcp_state(
    writer: &mut OwnedWriteHalf,
    hub: &UiHub,
    sequence: &mut u32,
    last_payload: &mut Option<Vec<u8>>,
    force: bool,
) -> std::io::Result<()> {
    let (state, meta, status) = hub.terminal_snapshot().await;
    let payload = encode_state_payload(&state, &meta, &status);
    if let Some(frame) = changed_state_frame(sequence, payload, last_payload, force) {
        write_frame(writer, &frame).await?;
    }
    Ok(())
}

async fn handle_connection(stream: TcpStream, hub: UiHub) {
    let _ = stream.set_nodelay(true);
    let (mut reader, mut writer) = stream.into_split();
    let (sender, mut actions) = mpsc::channel::<(u16, u32)>(32);

    let reader_task = tokio::spawn(async move {
        loop {
            let mut header = [0_u8; HEADER_SIZE];
            if reader.read_exact(&mut header).await.is_err() {
                break;
            }
            if &header[..4] != MAGIC || header[4] != PROTOCOL_VERSION {
                break;
            }
            let frame_type = header[5];
            let length = u16::from_le_bytes([header[6], header[7]]) as usize;
            let crc = u16::from_le_bytes([header[12], header[13]]);
            if length > MAX_PAYLOAD_SIZE {
                break;
            }
            let mut payload = vec![0_u8; length];
            if length > 0 && reader.read_exact(&mut payload).await.is_err() {
                break;
            }
            if crc16_ccitt(&payload) != crc {
                break;
            }
            if frame_type == FRAME_ACTION {
                if let Some(action) = decode_action_payload(&payload) {
                    if sender.send(action).await.is_err() {
                        break;
                    }
                }
            }
        }
    });
    let action_hub = hub.clone();
    let action_task = tokio::spawn(async move {
        while let Some((action, request_id)) = actions.recv().await {
            handle_action(&action_hub, action, request_id, ActionSource::TcpSimulator).await;
        }
    });

    let mut updates = hub.subscribe_terminal_updates();
    let mut sequence = 1_u32;
    let mut last_payload = None;
    let mut heartbeat = tokio::time::interval(STATE_HEARTBEAT_INTERVAL);
    heartbeat.set_missed_tick_behavior(MissedTickBehavior::Skip);
    loop {
        tokio::select! {
            changed = updates.changed() => {
                if changed.is_err() {
                    break;
                }
                if push_tcp_state(&mut writer, &hub, &mut sequence, &mut last_payload, false)
                    .await
                    .is_err()
                {
                    break;
                }
            }
            _ = heartbeat.tick() => {
                if push_tcp_state(&mut writer, &hub, &mut sequence, &mut last_payload, true)
                    .await
                    .is_err()
                {
                    break;
                }
            }
        }
    }
    reader_task.abort();
    action_task.abort();
}

async fn handle_action(hub: &UiHub, action: u16, request_id: u32, source: ActionSource) {
    if source == ActionSource::SerialDevice && device_hid_handles(action) {
        eprintln!(
            "Terminal action #{request_id}: {} handled by device native USB HID",
            device_hid_action_name(action)
        );
        return;
    }

    match action {
        ACTION_MISSILE_MODE => {
            if let Err(error) = keyboard_input_available(hub).await {
                eprintln!("Terminal action #{request_id}: missile mode skipped: {error}");
                return;
            }
            log_hotkey_action(request_id, Hotkey::MissileMode);
            return;
        }
        ACTION_CRUISE_TOGGLE => {
            if let Err(error) = keyboard_input_available(hub).await {
                eprintln!("Terminal action #{request_id}: cruise toggle skipped: {error}");
                return;
            }
            log_hotkey_action(request_id, Hotkey::CruiseToggle);
            return;
        }
        _ => {}
    }

    let operator_mode = current_operator_mode(hub).await.unwrap_or_default();
    let action_name = match action {
        ACTION_GEAR_TOGGLE => Some("v_toggle_landing_system"),
        ACTION_LIGHTS_TOGGLE => Some("v_lights"),
        ACTION_COUPLED_TOGGLE => Some("v_ifcs_vector_decoupling_toggle"),
        ACTION_DOOR_TOGGLE => Some("v_toggle_all_doors"),
        ACTION_QUANTUM_TOGGLE => Some(quantum_action_name(&operator_mode)),
        ACTION_EXTRACTION_MODE => Some(if operator_mode == "MINING" {
            "v_set_salvage_mode"
        } else {
            "v_set_mining_mode"
        }),
        ACTION_REQUEST_HANGAR => Some("v_atc_request"),
        ACTION_MASTER_POWER_TOGGLE => Some("v_power_toggle"),
        ACTION_SHIELD_POWER_TOGGLE => Some("v_power_toggle_shields"),
        ACTION_ENGINE_POWER_TOGGLE => Some("v_power_toggle_thrusters"),
        ACTION_WEAPON_POWER_TOGGLE => Some("v_power_toggle_weapons"),
        _ => {
            eprintln!("Terminal action #{request_id} rejected: unknown action id {action}");
            return;
        }
    };

    let Some(action_name) = action_name else {
        return;
    };

    match hub.trigger_action(action_name, None).await {
        Ok(status) => eprintln!("Terminal action #{request_id}: {action_name} -> {status}"),
        Err(error) => eprintln!("Terminal action #{request_id}: {action_name} failed: {error}"),
    }
}

async fn keyboard_input_available(hub: &UiHub) -> Result<(), &'static str> {
    let (_, meta, status) = hub.terminal_snapshot().await;
    if meta.get("source").and_then(Value::as_str) == Some("mock") {
        return Err("mock telemetry does not drive live keyboard input");
    }
    if matches!(
        status.get("code").and_then(Value::as_str),
        Some("connected" | "stale")
    ) {
        Ok(())
    } else {
        Err("game telemetry is not connected")
    }
}

pub async fn send_web_hotkey(hub: &UiHub, name: &str) -> Result<(), String> {
    let hotkey = match name {
        "missile" => Hotkey::MissileMode,
        "cruise" => Hotkey::CruiseToggle,
        _ => return Err(format!("未知快捷键动作: {name}")),
    };
    keyboard_input_available(hub).await?;
    static WEB_KEYBOARD: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let guard = WEB_KEYBOARD.try_lock().map_err(|_| "快捷键正在执行")?;
    tokio::task::spawn_blocking(move || {
        let _guard = guard;
        keyboard::send(hotkey)
    })
    .await
    .map_err(|error| error.to_string())??;
    eprintln!("Web hotkey: {}", hotkey.description());
    Ok(())
}

fn log_hotkey_action(request_id: u32, hotkey: Hotkey) {
    match keyboard::send(hotkey) {
        Ok(()) => eprintln!(
            "Terminal action #{request_id}: {} -> Ok",
            hotkey.description()
        ),
        Err(error) => eprintln!(
            "Terminal action #{request_id}: {} failed: {error}",
            hotkey.description()
        ),
    }
}

fn quantum_action_name(operator_mode: &str) -> &'static str {
    if operator_mode == "QUANTUM_NAVIGATION" {
        "v_toggle_qdrive_engagement"
    } else {
        "v_set_quantum_mode"
    }
}

fn device_hid_handles(action: u16) -> bool {
    matches!(
        action,
        ACTION_MISSILE_MODE | ACTION_CRUISE_TOGGLE | ACTION_QUANTUM_TOGGLE
    )
}

fn device_hid_action_name(action: u16) -> &'static str {
    match action {
        ACTION_MISSILE_MODE => "MISSILE",
        ACTION_CRUISE_TOGGLE => "CRUISE",
        ACTION_QUANTUM_TOGGLE => "QUANTUM",
        _ => "UNKNOWN",
    }
}

async fn current_operator_mode(hub: &UiHub) -> Option<String> {
    let (state, _, _) = hub.terminal_snapshot().await;
    state
        .get("actor")
        .and_then(|actor| actor.get("state"))
        .and_then(|state| state.get("operator_mode"))
        .and_then(Value::as_str)
        .map(str::to_owned)
}

pub async fn serve(listener: TcpListener, hub: UiHub) {
    loop {
        match listener.accept().await {
            Ok((stream, _)) => {
                let hub = hub.clone();
                tokio::spawn(async move {
                    handle_connection(stream, hub).await;
                });
            }
            Err(error) => {
                eprintln!("Terminal listener error: {error}");
            }
        }
    }
}

struct SerialFrameParser {
    buffer: Vec<u8>,
}

impl SerialFrameParser {
    fn new() -> Self {
        Self {
            buffer: Vec::with_capacity(HEADER_SIZE + MAX_PAYLOAD_SIZE),
        }
    }

    fn retain_magic_suffix(&mut self) {
        let keep = {
            let bytes = self.buffer.as_slice();
            (1..MAGIC.len())
                .rev()
                .find(|&length| bytes.ends_with(&MAGIC[..length]))
                .unwrap_or(0)
        };
        let discard = self.buffer.len() - keep;
        self.buffer.drain(..discard);
    }

    fn push(&mut self, bytes: &[u8]) -> Vec<(u16, u32)> {
        let mut actions = Vec::new();
        self.buffer.extend_from_slice(bytes);
        loop {
            if self.buffer.is_empty() {
                break;
            }
            if self.buffer.len() < MAGIC.len() {
                if !MAGIC.starts_with(&self.buffer) {
                    self.buffer.remove(0);
                    continue;
                }
                break;
            }
            let Some(position) = self
                .buffer
                .windows(MAGIC.len())
                .position(|window| window == MAGIC)
            else {
                self.retain_magic_suffix();
                break;
            };
            if position > 0 {
                self.buffer.drain(..position);
            }
            if self.buffer.len() < HEADER_SIZE {
                break;
            }

            let version = self.buffer[4];
            let frame_type = self.buffer[5];
            let length = u16::from_le_bytes([self.buffer[6], self.buffer[7]]) as usize;
            let crc = u16::from_le_bytes([self.buffer[12], self.buffer[13]]);
            if version != PROTOCOL_VERSION || length > MAX_PAYLOAD_SIZE {
                self.buffer.remove(0);
                continue;
            }
            let frame_length = HEADER_SIZE + length;
            if self.buffer.len() < frame_length {
                break;
            }
            let payload = &self.buffer[HEADER_SIZE..frame_length];
            if crc16_ccitt(payload) != crc {
                self.buffer.remove(0);
                continue;
            }
            if frame_type == FRAME_ACTION {
                if let Some(action) = decode_action_payload(payload) {
                    actions.push(action);
                }
            }
            self.buffer.drain(..frame_length);
        }
        actions
    }
}

pub async fn serve_serial(
    hub: UiHub,
    port_name: String,
    baud_rate: u32,
    mut shutdown: watch::Receiver<bool>,
) {
    loop {
        if *shutdown.borrow() {
            break;
        }
        match serialport::new(&port_name, baud_rate)
            .timeout(Duration::from_millis(50))
            .open()
        {
            Ok(port) => {
                eprintln!("SC Pad terminal serial: {port_name} @ {baud_rate}");
                if let Err(error) = run_serial_connection(port, hub.clone(), shutdown.clone()).await
                {
                    eprintln!("SC Pad terminal serial {port_name} disconnected: {error}");
                }
            }
            Err(error) => {
                eprintln!("SC Pad terminal serial {port_name} unavailable: {error}");
            }
        }
        tokio::select! {
            _ = shutdown.changed() => {}
            _ = tokio::time::sleep(SERIAL_RETRY_DELAY) => {}
        }
    }
}

async fn run_serial_connection(
    mut writer: Box<dyn serialport::SerialPort>,
    hub: UiHub,
    mut shutdown: watch::Receiver<bool>,
) -> Result<(), String> {
    let mut reader = writer.try_clone().map_err(|error| error.to_string())?;
    let (action_sender, mut actions) = mpsc::unbounded_channel::<(u16, u32)>();
    let stop = Arc::new(AtomicBool::new(false));
    let reader_stop = Arc::clone(&stop);
    let _reader_thread = thread::spawn(move || {
        let mut parser = SerialFrameParser::new();
        let mut chunk = [0_u8; 512];
        while !reader_stop.load(Ordering::Relaxed) {
            match reader.read(&mut chunk) {
                Ok(0) => break,
                Ok(count) => {
                    for action in parser.push(&chunk[..count]) {
                        if action_sender.send(action).is_err() {
                            return;
                        }
                    }
                }
                Err(error)
                    if matches!(
                        error.kind(),
                        std::io::ErrorKind::TimedOut
                            | std::io::ErrorKind::WouldBlock
                            | std::io::ErrorKind::Interrupted
                    ) =>
                {
                    continue;
                }
                Err(_) => break,
            }
        }
    });

    let action_hub = hub.clone();
    let action_task = tokio::spawn(async move {
        while let Some((action, request_id)) = actions.recv().await {
            handle_action(&action_hub, action, request_id, ActionSource::SerialDevice).await;
        }
    });
    let mut updates = hub.subscribe_terminal_updates();
    let mut sequence = 1_u32;
    let mut last_payload = None;
    let mut heartbeat = tokio::time::interval(STATE_HEARTBEAT_INTERVAL);
    heartbeat.set_missed_tick_behavior(MissedTickBehavior::Skip);
    let result = loop {
        tokio::select! {
            changed = updates.changed() => {
                if changed.is_err() {
                    break Err("terminal update channel closed".to_owned());
                }
                let (state, meta, status) = hub.terminal_snapshot().await;
                let payload = encode_state_payload(&state, &meta, &status);
                if let Some(frame) =
                    changed_state_frame(&mut sequence, payload, &mut last_payload, false)
                {
                    if let Err(error) =
                        writer.write_all(&frame).and_then(|()| writer.flush())
                    {
                        break Err(format!("write failed: {error}"));
                    }
                }
            }
            _ = heartbeat.tick() => {
                let (state, meta, status) = hub.terminal_snapshot().await;
                let payload = encode_state_payload(&state, &meta, &status);
                if let Some(frame) =
                    changed_state_frame(&mut sequence, payload, &mut last_payload, true)
                {
                    if let Err(error) =
                        writer.write_all(&frame).and_then(|()| writer.flush())
                    {
                        break Err(format!("write failed: {error}"));
                    }
                }
            }
            _ = shutdown.changed() => {
                if *shutdown.borrow() {
                    break Err("serial connection stopped".to_string());
                }
            }
        }
    };
    stop.store(true, Ordering::Relaxed);
    action_task.abort();
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn field<'a>(payload: &'a [u8], wanted: u16) -> Option<&'a [u8]> {
        let mut offset = 0;
        while offset + 4 <= payload.len() {
            let tag = u16::from_le_bytes([payload[offset], payload[offset + 1]]);
            let length = u16::from_le_bytes([payload[offset + 2], payload[offset + 3]]) as usize;
            let start = offset + 4;
            let end = start + length;
            if end > payload.len() {
                return None;
            }
            if tag == wanted {
                return Some(&payload[start..end]);
            }
            offset = end;
        }
        None
    }

    #[test]
    fn crc_matches_ccitt_reference() {
        assert_eq!(crc16_ccitt(b"123456789"), 0x29B1);
    }

    #[test]
    fn encodes_wire_header_and_trailing_tlv() {
        let payload = vec![1, 0, 5, 0, 7, 0, 9, 0, 10, 0, 11];
        let frame = encode_state_frame(0x11223344, &payload);
        assert_eq!(&frame[..4], MAGIC);
        assert_eq!(frame[4], PROTOCOL_VERSION);
        assert_eq!(frame[5], FRAME_STATE);
        assert_eq!(&frame[6..8], &(payload.len() as u16).to_le_bytes());
        assert_eq!(&frame[8..12], &[0x44, 0x33, 0x22, 0x11]);
        assert_eq!(&frame[12..14], &crc16_ccitt(&payload).to_le_bytes());
        assert_eq!(&frame[HEADER_SIZE..], payload.as_slice());
    }

    #[test]
    fn maps_snapshot_to_terminal_state() {
        let snapshot = json!({
            "actor": {
                "vitals": {
                    "health": {"current": 90, "max": 100},
                    "oxygen": {"current": 98, "max": 100},
                    "hunger": {"current": 84, "max": 100},
                    "thirst": {"current": 76, "max": 100}
                },
                "state": {
                    "locomotion": "SEATED",
                    "operator_mode": "COMBAT",
                    "uec_balance": 184920,
                    "location": {
                        "hierarchy": [{"display_name": "STANTON"}, {"display_name": "CRUSADER"}],
                        "jurisdiction": {"display_name": "UEE"},
                        "armistice_zone": true
                    }
                }
            },
            "vehicle": {
                "health": 0.8,
                "lights_enabled": true,
                "shields": {"level": 1, "faces": [1, 0.75, 0.5, 0.25]},
                "flight": {
                    "state": {"gear": "DEPLOYED", "is_landed": true},
                    "settings": {"ifcs_coupled": {"active": true}}
                },
                "doors": {"open_state": "CLOSED", "lock_state": "LOCKED"},
                "quantum_travel": {"state": "IDLE"},
                "power": {"powerplants": true, "shield_generators": true, "engines": true, "weapons": false},
                "annunciators": {"pwr": "NOMINAL", "hit": "MAJOR_FLASHING"}
            }
        });
        let payload = encode_state_payload(&snapshot, &json!({"source": "mock"}), &json!({}));
        assert_eq!(&payload[..4], &[1, 0, 1, 0]);
        assert_eq!(field(&payload, TAG_CONNECTION), Some(&[3][..]));
        assert_eq!(field(&payload, TAG_SHIELD_FACES), Some(&[4][..]));
        assert_eq!(
            field(&payload, TAG_SHIELD_VALUES),
            Some(&[100, 75, 50, 25][..])
        );
        assert_eq!(field(&payload, TAG_HULL), Some(&[80][..]));
        let annunciators = field(&payload, TAG_ANNUNCIATORS).unwrap();
        assert_eq!(annunciators.len(), 10);
        assert_eq!(annunciators[0], 1);
        assert_eq!(annunciators[8], 5);
        assert_eq!(field(&payload, TAG_GEAR), Some(&[3][..]));
        assert_eq!(field(&payload, TAG_LANDED), Some(&[1][..]));
        assert_eq!(field(&payload, TAG_LIGHTS), Some(&[1][..]));
        assert_eq!(field(&payload, TAG_COUPLED), Some(&[1][..]));
        assert_eq!(field(&payload, TAG_CRUISE), Some(&[255][..]));
        assert_eq!(field(&payload, TAG_DOOR_OPEN), Some(&[0][..]));
        assert_eq!(field(&payload, TAG_DOOR_LOCK), Some(&[1][..]));
        assert_eq!(field(&payload, TAG_QUANTUM), Some(&[1][..]));
        assert_eq!(field(&payload, TAG_OPERATOR_MODE), Some(&[1][..]));
        assert_eq!(field(&payload, TAG_POWER_BITS), Some(&[7][..]));
        assert_eq!(field(&payload, TAG_HEALTH), Some(&[90][..]));
        assert_eq!(field(&payload, TAG_ARMISTICE), Some(&[1][..]));
        assert_eq!(
            field(&payload, TAG_UEC),
            Some(184_920_i64.to_le_bytes().as_slice())
        );
        assert_eq!(field(&payload, TAG_LOCATION_PARENTS), Some(&b"STANTON"[..]));
        assert_eq!(
            field(&payload, TAG_LOCATION_PRIMARY),
            Some(&b"CRUSADER"[..])
        );
        assert_eq!(field(&payload, TAG_JURISDICTION), Some(&b"UEE"[..]));
        assert_eq!(field(&payload, TAG_CONTRACT_KNOWN), Some(&[0][..]));
        assert!(payload.len() < MAX_PAYLOAD_SIZE);
    }

    #[test]
    fn selects_walk_view_from_locomotion_even_with_stale_vehicle() {
        let snapshot = json!({
            "actor": { "state": { "locomotion": "ON_FOOT" } },
            "vehicle": { "health": 1.0 }
        });
        let payload = encode_state_payload(&snapshot, &json!({}), &json!({}));
        assert_eq!(field(&payload, 1), Some(&[1][..]));
    }

    #[test]
    fn selects_ship_view_when_seated_without_vehicle_frame() {
        let snapshot = json!({
            "actor": { "state": { "locomotion": "SEATED" } }
        });
        let payload = encode_state_payload(&snapshot, &json!({}), &json!({}));
        assert_eq!(field(&payload, 1), Some(&[0][..]));
    }

    #[test]
    fn quantum_navigation_mode_marks_idle_drive_as_ready() {
        let snapshot = json!({
            "actor": { "state": { "operator_mode": "QUANTUM_NAVIGATION" } },
            "vehicle": { "quantum_travel": { "state": "IDLE" } }
        });
        let payload = encode_state_payload(&snapshot, &json!({}), &json!({}));
        assert_eq!(field(&payload, TAG_QUANTUM), Some(&[5][..]));
    }

    #[test]
    fn quantum_travel_state_remains_visible_in_quantum_mode() {
        let snapshot = json!({
            "actor": { "state": { "operator_mode": "QUANTUM_NAVIGATION" } },
            "vehicle": { "quantum_travel": { "state": "TRAVELING" } }
        });
        let payload = encode_state_payload(&snapshot, &json!({}), &json!({}));
        assert_eq!(field(&payload, TAG_QUANTUM), Some(&[4][..]));
    }

    #[test]
    fn quantum_action_enters_mode_before_engaging_drive() {
        assert_eq!(quantum_action_name("COMBAT"), "v_set_quantum_mode");
        assert_eq!(
            quantum_action_name("QUANTUM_NAVIGATION"),
            "v_toggle_qdrive_engagement"
        );
    }

    #[tokio::test]
    async fn keyboard_input_only_runs_for_connected_live_game() {
        let hub = UiHub::new();
        hub.update_terminal_snapshot(
            json!({}),
            json!({ "source": "mock" }),
            json!({ "code": "connected" }),
        )
        .await;
        assert!(keyboard_input_available(&hub).await.is_err());

        hub.update_terminal_snapshot(
            json!({}),
            json!({ "source": "live" }),
            json!({ "code": "connecting" }),
        )
        .await;
        assert!(keyboard_input_available(&hub).await.is_err());

        hub.update_terminal_snapshot(
            json!({}),
            json!({ "source": "live" }),
            json!({ "code": "connected" }),
        )
        .await;
        assert!(keyboard_input_available(&hub).await.is_ok());

        hub.update_terminal_snapshot(
            json!({}),
            json!({ "source": "live" }),
            json!({ "code": "stale" }),
        )
        .await;
        assert!(keyboard_input_available(&hub).await.is_ok());
    }

    #[test]
    fn decodes_action_payload() {
        let payload = [5, 0, 1, 0, 0x78, 0x56, 0x34, 0x12];
        assert_eq!(decode_action_payload(&payload), Some((5, 0x12345678)));
        assert_eq!(decode_action_payload(&payload[..7]), None);
    }

    fn action_frame(action: u16, request_id: u32) -> Vec<u8> {
        let mut payload = Vec::with_capacity(8);
        payload.extend_from_slice(&action.to_le_bytes());
        payload.extend_from_slice(&ACTION_FLAG_TRIGGER.to_le_bytes());
        payload.extend_from_slice(&request_id.to_le_bytes());
        let mut frame = Vec::with_capacity(HEADER_SIZE + payload.len());
        frame.extend_from_slice(MAGIC);
        frame.push(PROTOCOL_VERSION);
        frame.push(FRAME_ACTION);
        frame.extend_from_slice(&(payload.len() as u16).to_le_bytes());
        frame.extend_from_slice(&7_u32.to_le_bytes());
        frame.extend_from_slice(&crc16_ccitt(&payload).to_le_bytes());
        frame.extend_from_slice(&0_u16.to_le_bytes());
        frame.extend_from_slice(&payload);
        frame
    }

    #[test]
    fn parses_action_frames_across_serial_chunks() {
        let frame = action_frame(ACTION_MISSILE_MODE, 42);
        let mut parser = SerialFrameParser::new();
        assert!(parser.push(b"boot noise SC").is_empty());
        assert!(parser.push(&frame[..9]).is_empty());
        assert_eq!(parser.push(&frame[9..]), vec![(ACTION_MISSILE_MODE, 42)]);
    }

    #[test]
    fn rejects_corrupt_serial_frame_and_resynchronizes() {
        let mut corrupt = action_frame(ACTION_LIGHTS_TOGGLE, 1);
        corrupt[HEADER_SIZE] ^= 0xFF;
        let valid = action_frame(ACTION_GEAR_TOGGLE, 2);
        let mut parser = SerialFrameParser::new();
        let mut stream = corrupt;
        stream.extend_from_slice(&valid);
        assert_eq!(parser.push(&stream), vec![(ACTION_GEAR_TOGGLE, 2)]);
    }

    #[test]
    fn suppresses_unchanged_frames_until_heartbeat() {
        let mut sequence = 1;
        let mut last_payload = None;

        assert!(
            changed_state_frame(&mut sequence, vec![1, 2, 3], &mut last_payload, false).is_some()
        );
        assert_eq!(sequence, 2);
        assert!(
            changed_state_frame(&mut sequence, vec![1, 2, 3], &mut last_payload, false).is_none()
        );
        assert!(
            changed_state_frame(&mut sequence, vec![1, 2, 3], &mut last_payload, true).is_some()
        );
        assert_eq!(sequence, 3);
    }
}
