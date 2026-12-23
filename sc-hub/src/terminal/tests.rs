use serde_json::json;

use super::{
    actions::{keyboard_input_available, quantum_action_name},
    protocol::*,
    state::encode_state_payload,
};
use crate::hub::UiHub;

fn field(payload: &[u8], wanted: u16) -> Option<&[u8]> {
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

    assert!(changed_state_frame(&mut sequence, vec![1, 2, 3], &mut last_payload, false).is_some());
    assert_eq!(sequence, 2);
    assert!(changed_state_frame(&mut sequence, vec![1, 2, 3], &mut last_payload, false).is_none());
    assert!(changed_state_frame(&mut sequence, vec![1, 2, 3], &mut last_payload, true).is_some());
    assert_eq!(sequence, 3);
}
