use serde_json::Value;

use super::protocol::{
    push_bool, push_field, push_i16, push_i32, push_i64, push_text, push_u16, push_u8,
    TAG_ANNUNCIATORS, TAG_ARMISTICE, TAG_BODY_TEMPERATURE, TAG_BREATHABLE, TAG_CONNECTION,
    TAG_CONTRACT_COMPLETED, TAG_CONTRACT_GIVER, TAG_CONTRACT_KNOWN, TAG_CONTRACT_OBJECTIVE,
    TAG_CONTRACT_TITLE, TAG_CONTRACT_TOTAL, TAG_COUPLED, TAG_CRIME, TAG_CRUISE, TAG_DOOR_LOCK,
    TAG_DOOR_OPEN, TAG_EXTERNAL_TEMPERATURE, TAG_GEAR, TAG_GRAVITY, TAG_HEALTH, TAG_HULL,
    TAG_HUNGER, TAG_INTOXICATION, TAG_JURISDICTION, TAG_LANDED, TAG_LIGHTS, TAG_LOCATION_PARENTS,
    TAG_LOCATION_PRIMARY, TAG_LOCOMOTION, TAG_OPERATOR_MODE, TAG_OXYGEN, TAG_PLAYER_NAME,
    TAG_POWER_BITS, TAG_PRESSURE, TAG_QUANTUM, TAG_RADIATION, TAG_SHIELD_FACES, TAG_SHIELD_VALUES,
    TAG_THIRST, TAG_UEC,
};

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
        "—".to_string()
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
