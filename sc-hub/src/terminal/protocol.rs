use std::time::Duration;

pub(super) const MAGIC: &[u8; 4] = b"SCPT";
pub(super) const PROTOCOL_VERSION: u8 = 1;
pub(super) const HEADER_SIZE: usize = 16;
pub(super) const MAX_PAYLOAD_SIZE: usize = 2048;
pub(super) const FRAME_STATE: u8 = 1;
pub(super) const FRAME_ACTION: u8 = 16;
pub(super) const ACTION_FLAG_TRIGGER: u16 = 1;
pub(super) const STATE_HEARTBEAT_INTERVAL: Duration = Duration::from_millis(500);

pub(super) const ACTION_GEAR_TOGGLE: u16 = 0;
pub(super) const ACTION_LIGHTS_TOGGLE: u16 = 1;
pub(super) const ACTION_COUPLED_TOGGLE: u16 = 2;
pub(super) const ACTION_CRUISE_TOGGLE: u16 = 3;
pub(super) const ACTION_DOOR_TOGGLE: u16 = 4;
pub(super) const ACTION_QUANTUM_TOGGLE: u16 = 5;
pub(super) const ACTION_MISSILE_MODE: u16 = 6;
pub(super) const ACTION_EXTRACTION_MODE: u16 = 7;
pub(super) const ACTION_REQUEST_HANGAR: u16 = 8;
pub(super) const ACTION_MASTER_POWER_TOGGLE: u16 = 9;
pub(super) const ACTION_SHIELD_POWER_TOGGLE: u16 = 10;
pub(super) const ACTION_ENGINE_POWER_TOGGLE: u16 = 11;
pub(super) const ACTION_WEAPON_POWER_TOGGLE: u16 = 12;

pub(super) const TAG_CONNECTION: u16 = 2;
pub(super) const TAG_SHIELD_FACES: u16 = 10;
pub(super) const TAG_SHIELD_VALUES: u16 = 11;
pub(super) const TAG_HULL: u16 = 12;
pub(super) const TAG_ANNUNCIATORS: u16 = 13;
pub(super) const TAG_GEAR: u16 = 14;
pub(super) const TAG_LANDED: u16 = 15;
pub(super) const TAG_LIGHTS: u16 = 16;
pub(super) const TAG_COUPLED: u16 = 17;
pub(super) const TAG_CRUISE: u16 = 18;
pub(super) const TAG_DOOR_OPEN: u16 = 19;
pub(super) const TAG_DOOR_LOCK: u16 = 20;
pub(super) const TAG_QUANTUM: u16 = 21;
pub(super) const TAG_OPERATOR_MODE: u16 = 22;
pub(super) const TAG_POWER_BITS: u16 = 23;
pub(super) const TAG_HEALTH: u16 = 40;
pub(super) const TAG_OXYGEN: u16 = 41;
pub(super) const TAG_HUNGER: u16 = 42;
pub(super) const TAG_THIRST: u16 = 43;
pub(super) const TAG_BODY_TEMPERATURE: u16 = 44;
pub(super) const TAG_EXTERNAL_TEMPERATURE: u16 = 45;
pub(super) const TAG_BREATHABLE: u16 = 46;
pub(super) const TAG_GRAVITY: u16 = 47;
pub(super) const TAG_PRESSURE: u16 = 48;
pub(super) const TAG_RADIATION: u16 = 49;
pub(super) const TAG_INTOXICATION: u16 = 50;
pub(super) const TAG_ARMISTICE: u16 = 51;
pub(super) const TAG_UEC: u16 = 52;
pub(super) const TAG_CRIME: u16 = 53;
pub(super) const TAG_CONTRACT_COMPLETED: u16 = 54;
pub(super) const TAG_CONTRACT_TOTAL: u16 = 55;
pub(super) const TAG_LOCOMOTION: u16 = 56;
pub(super) const TAG_PLAYER_NAME: u16 = 57;
pub(super) const TAG_LOCATION_PARENTS: u16 = 58;
pub(super) const TAG_LOCATION_PRIMARY: u16 = 59;
pub(super) const TAG_JURISDICTION: u16 = 60;
pub(super) const TAG_CONTRACT_TITLE: u16 = 61;
pub(super) const TAG_CONTRACT_GIVER: u16 = 62;
pub(super) const TAG_CONTRACT_OBJECTIVE: u16 = 63;
pub(super) const TAG_CONTRACT_KNOWN: u16 = 64;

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

pub(super) fn push_u8(output: &mut Vec<u8>, tag: u16, value: u8) {
    push_field(output, tag, &[value]);
}

pub(super) fn push_bool(output: &mut Vec<u8>, tag: u16, value: Option<bool>) {
    push_u8(output, tag, value.map_or(255, u8::from));
}

pub(super) fn push_u16(output: &mut Vec<u8>, tag: u16, value: u16) {
    push_field(output, tag, &value.to_le_bytes());
}

pub(super) fn push_i16(output: &mut Vec<u8>, tag: u16, value: i16) {
    push_field(output, tag, &value.to_le_bytes());
}

pub(super) fn push_i32(output: &mut Vec<u8>, tag: u16, value: i32) {
    push_field(output, tag, &value.to_le_bytes());
}

pub(super) fn push_i64(output: &mut Vec<u8>, tag: u16, value: i64) {
    push_field(output, tag, &value.to_le_bytes());
}

pub(super) fn push_text(output: &mut Vec<u8>, tag: u16, value: &str) {
    let mut end = value.len().min(u16::MAX as usize);
    while end > 0 && !value.is_char_boundary(end) {
        end -= 1;
    }
    push_field(output, tag, &value.as_bytes()[..end]);
}

pub(super) fn push_field(output: &mut Vec<u8>, tag: u16, data: &[u8]) {
    output.extend_from_slice(&tag.to_le_bytes());
    output.extend_from_slice(&(data.len() as u16).to_le_bytes());
    output.extend_from_slice(data);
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

pub(super) fn decode_action_payload(payload: &[u8]) -> Option<(u16, u32)> {
    if payload.len() != 8 {
        return None;
    }
    let action = u16::from_le_bytes([payload[0], payload[1]]);
    let flags = u16::from_le_bytes([payload[2], payload[3]]);
    let request_id = u32::from_le_bytes([payload[4], payload[5], payload[6], payload[7]]);
    (flags & ACTION_FLAG_TRIGGER != 0).then_some((action, request_id))
}

pub(super) fn changed_state_frame(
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

pub(super) struct SerialFrameParser {
    buffer: Vec<u8>,
}

impl SerialFrameParser {
    pub(super) fn new() -> Self {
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

    pub(super) fn push(&mut self, bytes: &[u8]) -> Vec<(u16, u32)> {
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
