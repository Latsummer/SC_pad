mod actor;
mod combat;
mod json;
mod vehicle;

use sc_telemetry_client::TrackedContract;
use sc_telemetry_proto::v1::{game_event::GameEventType, TelemetryStreamResponse};
use serde_json::{json, Map, Value};

use self::json::enum_label;
use actor::{actor_json, game_json};
use combat::{force_feedback_json, turret_json, weapons_json};
use vehicle::vehicle_json;

pub fn frame_events(frame: &TelemetryStreamResponse, received_at_unix_ms: u64) -> Vec<Value> {
    let sequence = frame.header.as_ref().map(|header| header.sequence);
    frame
        .events
        .as_ref()
        .map(|events| {
            events
                .events
                .iter()
                .map(|event| {
                    json!({
                        "received_at_unix_ms": received_at_unix_ms,
                        "sequence": sequence,
                        "type": enum_label!(
                            event.r#type,
                            GameEventType,
                            "GAME_EVENT_TYPE_"
                        ),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

pub fn snapshot_json(
    frame: &TelemetryStreamResponse,
    contract: Option<&TrackedContract>,
    recent_events: &[Value],
) -> Value {
    let mut value = Map::new();
    if let Some(game) = &frame.game {
        value.insert("game".into(), game_json(game));
    }
    if let Some(actor) = &frame.actor {
        value.insert("actor".into(), actor_json(actor, contract));
    }
    if let Some(vehicle) = &frame.vehicle {
        if let Some(vehicle) = vehicle_json(vehicle) {
            value.insert("vehicle".into(), vehicle);
        }
    }
    if let Some(weapons) = &frame.weapons {
        value.insert("weapons".into(), weapons_json(weapons));
    }
    if !recent_events.is_empty() {
        value.insert("events".into(), json!({ "recent": recent_events }));
    }
    if let Some(force_feedback) = &frame.force_feedback {
        value.insert("force_feedback".into(), force_feedback_json(force_feedback));
    }
    if let Some(turret) = &frame.turret {
        value.insert("turret".into(), turret_json(turret));
    }
    Value::Object(value)
}

pub fn meta_json(
    frame: Option<&TelemetryStreamResponse>,
    source: &str,
    received_at_unix_ms: Option<u64>,
) -> Value {
    let header = frame.and_then(|frame| frame.header.as_ref());
    json!({
        "source": source,
        "sdk_version": "sc-5.0.4",
        "received_at_unix_ms": received_at_unix_ms,
        "sequence": header.map(|header| header.sequence),
        "game_time_unix_ms": header.map(|header| header.game_time_unix_ms),
    })
}

pub fn merge_patch(previous: &Value, current: &Value) -> Option<Value> {
    match (previous, current) {
        (Value::Object(previous), Value::Object(current)) => {
            let mut patch = Map::new();
            for (key, current_value) in current {
                match previous.get(key) {
                    Some(previous_value) => {
                        if let Some(nested) = merge_patch(previous_value, current_value) {
                            patch.insert(key.clone(), nested);
                        }
                    }
                    None => {
                        patch.insert(key.clone(), current_value.clone());
                    }
                }
            }
            for key in previous.keys() {
                if !current.contains_key(key) {
                    patch.insert(key.clone(), Value::Null);
                }
            }
            (!patch.is_empty()).then_some(Value::Object(patch))
        }
        _ => (previous != current).then(|| current.clone()),
    }
}

#[cfg(test)]
mod tests {
    use sc_telemetry_proto::v1::{
        GameFrame, GameState, TelemetryStreamResponse, VehicleFlightInstruments, VehicleFrame,
        VehicleMasterMode, VehiclePowerState, VehicleState,
    };

    use super::{vehicle::instruments_json, *};

    fn frame() -> TelemetryStreamResponse {
        TelemetryStreamResponse {
            game: Some(GameFrame {
                state: GameState::InGame as i32,
                game_mode: "SC_Default".into(),
                ..GameFrame::default()
            }),
            ..TelemetryStreamResponse::default()
        }
    }

    #[test]
    fn identical_frames_do_not_produce_a_patch() {
        let first = snapshot_json(&frame(), None, &[]);
        let second = snapshot_json(&frame(), None, &[]);
        assert_eq!(merge_patch(&first, &second), None);
    }

    #[test]
    fn changed_and_removed_fields_are_represented_in_the_patch() {
        let mut first_frame = frame();
        first_frame.game.as_mut().unwrap().menu_open = false;
        let first = snapshot_json(&first_frame, None, &[]);

        let mut second_frame = frame();
        second_frame.game.as_mut().unwrap().menu_open = true;
        let second = snapshot_json(&second_frame, None, &[]);

        let patch = merge_patch(&first, &second).expect("menu_open changed");
        assert_eq!(
            patch,
            json!({
                "game": {
                    "menu_open": true,
                }
            })
        );

        let third = snapshot_json(&TelemetryStreamResponse::default(), None, &[]);
        assert_eq!(merge_patch(&second, &third), Some(json!({ "game": null })));
    }

    #[test]
    fn all_vehicle_sections_are_decoded_with_readable_enums() {
        let mut second_frame = frame();
        second_frame.vehicle = Some(VehicleFrame {
            state: Some(VehicleState {
                name: "Test Ship".into(),
                power: Some(VehiclePowerState {
                    engines: true,
                    shield_generators: true,
                    ..VehiclePowerState::default()
                }),
                master_mode: Some(sc_telemetry_proto::v1::VehicleMasterModeState {
                    mode: VehicleMasterMode::Scm as i32,
                    spooled: true,
                }),
                ..VehicleState::default()
            }),
        });

        let snapshot = snapshot_json(&second_frame, None, &[]);
        assert_eq!(snapshot["vehicle"]["power"]["engines"], true);
        assert_eq!(snapshot["vehicle"]["power"]["shield_generators"], true);
        assert_eq!(snapshot["vehicle"]["master_mode"]["mode"], "SCM");
        assert_eq!(snapshot["game"]["state"], "IN_GAME");
    }

    #[test]
    fn radar_altitude_float_max_sentinel_is_missing() {
        let mut instruments = VehicleFlightInstruments {
            radar_altitude: f32::MAX,
            ..VehicleFlightInstruments::default()
        };
        let invalid = instruments_json(&instruments);
        assert_eq!(invalid["radar_altitude"], Value::Null);

        instruments.radar_altitude = 15.236;
        let valid = instruments_json(&instruments);
        assert_eq!(valid["radar_altitude"], json!(15.236));
    }
}
