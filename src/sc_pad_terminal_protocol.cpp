#include "sc_pad_terminal_protocol.h"

#include <string.h>

namespace sc_pad {
namespace terminal {
namespace {

constexpr uint8_t kMagic[4] = {'S', 'C', 'P', 'T'};
constexpr uint16_t kActionFlagTrigger = 0x0001;

constexpr uint16_t kTagSuggestedView = 1;
constexpr uint16_t kTagConnection = 2;

constexpr uint16_t kTagShieldFaces = 10;
constexpr uint16_t kTagShieldValues = 11;
constexpr uint16_t kTagHull = 12;
constexpr uint16_t kTagAnnunciators = 13;
constexpr uint16_t kTagGear = 14;
constexpr uint16_t kTagLanded = 15;
constexpr uint16_t kTagLights = 16;
constexpr uint16_t kTagCoupled = 17;
constexpr uint16_t kTagCruise = 18;
constexpr uint16_t kTagDoorOpen = 19;
constexpr uint16_t kTagDoorLock = 20;
constexpr uint16_t kTagQuantum = 21;
constexpr uint16_t kTagOperatorMode = 22;
constexpr uint16_t kTagPowerBits = 23;

constexpr uint16_t kTagHealth = 40;
constexpr uint16_t kTagOxygen = 41;
constexpr uint16_t kTagHunger = 42;
constexpr uint16_t kTagThirst = 43;
constexpr uint16_t kTagBodyTemperature = 44;
constexpr uint16_t kTagExternalTemperature = 45;
constexpr uint16_t kTagBreathable = 46;
constexpr uint16_t kTagGravity = 47;
constexpr uint16_t kTagPressure = 48;
constexpr uint16_t kTagRadiation = 49;
constexpr uint16_t kTagIntoxication = 50;
constexpr uint16_t kTagArmistice = 51;
constexpr uint16_t kTagUec = 52;
constexpr uint16_t kTagCrime = 53;
constexpr uint16_t kTagContractCompleted = 54;
constexpr uint16_t kTagContractTotal = 55;
constexpr uint16_t kTagLocomotion = 56;
constexpr uint16_t kTagPlayerName = 57;
constexpr uint16_t kTagLocationParents = 58;
constexpr uint16_t kTagLocationPrimary = 59;
constexpr uint16_t kTagJurisdiction = 60;
constexpr uint16_t kTagContractTitle = 61;
constexpr uint16_t kTagContractGiver = 62;
constexpr uint16_t kTagContractObjective = 63;
constexpr uint16_t kTagContractKnown = 64;

void write_u16(uint8_t *output, uint16_t value)
{
    output[0] = static_cast<uint8_t>(value & 0xFF);
    output[1] = static_cast<uint8_t>((value >> 8) & 0xFF);
}

void write_u32(uint8_t *output, uint32_t value)
{
    output[0] = static_cast<uint8_t>(value & 0xFF);
    output[1] = static_cast<uint8_t>((value >> 8) & 0xFF);
    output[2] = static_cast<uint8_t>((value >> 16) & 0xFF);
    output[3] = static_cast<uint8_t>((value >> 24) & 0xFF);
}

uint16_t read_u16(const uint8_t *input)
{
    return static_cast<uint16_t>(input[0]) |
           static_cast<uint16_t>(input[1]) << 8;
}

uint32_t read_u32(const uint8_t *input)
{
    return static_cast<uint32_t>(input[0]) |
           static_cast<uint32_t>(input[1]) << 8 |
           static_cast<uint32_t>(input[2]) << 16 |
           static_cast<uint32_t>(input[3]) << 24;
}

int16_t read_i16(const uint8_t *input)
{
    return static_cast<int16_t>(read_u16(input));
}

int32_t read_i32(const uint8_t *input)
{
    return static_cast<int32_t>(read_u32(input));
}

int64_t read_i64(const uint8_t *input)
{
    uint64_t value = 0;
    for (int index = 0; index < 8; ++index) {
        value |= static_cast<uint64_t>(input[index]) << (index * 8);
    }
    return static_cast<int64_t>(value);
}

void copy_text(char *target, size_t capacity, const uint8_t *source, size_t length)
{
    if (capacity == 0) {
        return;
    }
    const size_t count = length < capacity - 1 ? length : capacity - 1;
    if (count > 0) {
        memcpy(target, source, count);
    }
    target[count] = '\0';
}

void copy_cstr(char *target, size_t capacity, const char *source)
{
    if (capacity == 0) {
        return;
    }
    size_t count = 0;
    while (count < capacity - 1 && source[count] != '\0') {
        ++count;
    }
    if (count > 0) {
        memcpy(target, source, count);
    }
    target[count] = '\0';
}

bool is_valid_utf8_prefix(const uint8_t *data, size_t length)
{
    if (length == 0) {
        return true;
    }
    const uint8_t last = data[length - 1];
    if ((last & 0x80) == 0) {
        return true;
    }
    size_t continuation = 0;
    size_t cursor = length;
    while (cursor > 0 && (data[cursor - 1] & 0xC0) == 0x80) {
        --cursor;
        ++continuation;
    }
    if (cursor == 0) {
        return false;
    }
    const uint8_t lead = data[cursor - 1];
    size_t expected = 1;
    if ((lead & 0xE0) == 0xC0) {
        expected = 2;
    } else if ((lead & 0xF0) == 0xE0) {
        expected = 3;
    } else if ((lead & 0xF8) == 0xF0) {
        expected = 4;
    }
    return continuation + 1 == expected;
}

void copy_text_utf8(char *target, size_t capacity, const uint8_t *source, size_t length)
{
    if (capacity == 0) {
        return;
    }
    size_t count = length < capacity - 1 ? length : capacity - 1;
    while (count > 0 && !is_valid_utf8_prefix(source, count)) {
        --count;
    }
    copy_text(target, capacity, source, count);
}

} // namespace

TerminalState::TerminalState()
{
    memset(this, 0, sizeof(*this));
    connection = static_cast<uint8_t>(Connection::Mock);
    shield_faces = 255;
    memset(shield_values, 0xFF, sizeof(shield_values));
    hull = 255;
    memset(annunciators, 0, sizeof(annunciators));
    gear = 255;
    landed = 255;
    lights = 255;
    coupled = 255;
    cruise = 255;
    door_open = 255;
    door_lock = 255;
    quantum = 0;
    operator_mode = 0;
    power_bits = 0;
    health = 255;
    oxygen = 255;
    hunger = 255;
    thirst = 255;
    body_temperature_dc = INT16_MIN;
    external_temperature_dc = INT16_MIN;
    breathable = 255;
    gravity_mg = INT32_MIN;
    pressure_ma = INT32_MIN;
    radiation_milli = INT32_MIN;
    intoxication = 255;
    armistice = 255;
    copy_cstr(locomotion, sizeof(locomotion), "UNKNOWN");
    copy_cstr(player_name, sizeof(player_name), "—");
    copy_cstr(location_parents, sizeof(location_parents), "—");
    copy_cstr(location_primary, sizeof(location_primary), "LOCATION UNKNOWN");
    copy_cstr(jurisdiction, sizeof(jurisdiction), "—");
    copy_cstr(contract_title, sizeof(contract_title), "—");
    copy_cstr(contract_giver, sizeof(contract_giver), "—");
    copy_cstr(contract_objective, sizeof(contract_objective), "—");
}

uint16_t crc16_ccitt(const uint8_t *data, size_t length)
{
    uint16_t crc = 0xFFFF;
    for (size_t index = 0; index < length; ++index) {
        crc ^= static_cast<uint16_t>(data[index]) << 8;
        for (int bit = 0; bit < 8; ++bit) {
            crc = (crc & 0x8000) != 0
                      ? static_cast<uint16_t>((crc << 1) ^ 0x1021)
                      : static_cast<uint16_t>(crc << 1);
        }
    }
    return crc;
}

bool decode_frame_header(const uint8_t *data, size_t length, FrameHeader *header)
{
    if (length < kFrameHeaderSize || header == nullptr) {
        return false;
    }
    if (data[0] != kMagic[0] || data[1] != kMagic[1] ||
        data[2] != kMagic[2] || data[3] != kMagic[3]) {
        return false;
    }
    header->version = data[4];
    header->type = data[5];
    header->length = read_u16(data + 6);
    header->sequence = read_u32(data + 8);
    header->crc = read_u16(data + 12);
    header->flags = read_u16(data + 14);
    return header->version == kProtocolVersion && header->length <= kMaxPayloadSize;
}

size_t encode_action_frame(
    Action action,
    uint32_t request_id,
    uint8_t *output,
    size_t capacity,
    uint32_t *sequence)
{
    static uint32_t next_sequence = 1;
    if (output == nullptr || capacity < kFrameHeaderSize + 8) {
        return 0;
    }
    uint8_t *payload = output + kFrameHeaderSize;
    write_u16(payload, static_cast<uint16_t>(action));
    write_u16(payload + 2, kActionFlagTrigger);
    write_u32(payload + 4, request_id);

    const uint32_t current_sequence = sequence != nullptr ? (*sequence)++ : next_sequence++;
    memcpy(output, kMagic, sizeof(kMagic));
    output[4] = kProtocolVersion;
    output[5] = kFrameAction;
    write_u16(output + 6, 8);
    write_u32(output + 8, current_sequence);
    write_u16(output + 12, crc16_ccitt(payload, 8));
    write_u16(output + 14, 0);
    return kFrameHeaderSize + 8;
}

bool apply_state_payload(TerminalState &state, const uint8_t *payload, size_t length)
{
    if (payload == nullptr) {
        return length == 0;
    }
    size_t offset = 0;
    while (offset + 4 <= length) {
        const uint16_t tag = read_u16(payload + offset);
        const uint16_t field_length = read_u16(payload + offset + 2);
        offset += 4;
        if (offset + field_length > length) {
            return false;
        }
        const uint8_t *field = payload + offset;
        switch (tag) {
            case kTagSuggestedView:
                if (field_length == 1) state.suggested_view = field[0];
                break;
            case kTagConnection:
                if (field_length == 1) state.connection = field[0];
                break;
            case kTagShieldFaces:
                if (field_length == 1) state.shield_faces = field[0];
                break;
            case kTagShieldValues:
                if (field_length <= sizeof(state.shield_values)) {
                    memcpy(state.shield_values, field, field_length);
                }
                break;
            case kTagHull:
                if (field_length == 1) state.hull = field[0];
                break;
            case kTagAnnunciators:
                if (field_length == sizeof(state.annunciators)) {
                    memcpy(state.annunciators, field, field_length);
                }
                break;
            case kTagGear:
                if (field_length == 1) state.gear = field[0];
                break;
            case kTagLanded:
                if (field_length == 1) state.landed = field[0];
                break;
            case kTagLights:
                if (field_length == 1) state.lights = field[0];
                break;
            case kTagCoupled:
                if (field_length == 1) state.coupled = field[0];
                break;
            case kTagCruise:
                if (field_length == 1) state.cruise = field[0];
                break;
            case kTagDoorOpen:
                if (field_length == 1) state.door_open = field[0];
                break;
            case kTagDoorLock:
                if (field_length == 1) state.door_lock = field[0];
                break;
            case kTagQuantum:
                if (field_length == 1) state.quantum = field[0];
                break;
            case kTagOperatorMode:
                if (field_length == 1) state.operator_mode = field[0];
                break;
            case kTagPowerBits:
                if (field_length == 1) state.power_bits = field[0];
                break;
            case kTagHealth:
                if (field_length == 1) state.health = field[0];
                break;
            case kTagOxygen:
                if (field_length == 1) state.oxygen = field[0];
                break;
            case kTagHunger:
                if (field_length == 1) state.hunger = field[0];
                break;
            case kTagThirst:
                if (field_length == 1) state.thirst = field[0];
                break;
            case kTagBodyTemperature:
                if (field_length == 2) state.body_temperature_dc = read_i16(field);
                break;
            case kTagExternalTemperature:
                if (field_length == 2) state.external_temperature_dc = read_i16(field);
                break;
            case kTagBreathable:
                if (field_length == 1) state.breathable = field[0];
                break;
            case kTagGravity:
                if (field_length == 4) state.gravity_mg = read_i32(field);
                break;
            case kTagPressure:
                if (field_length == 4) state.pressure_ma = read_i32(field);
                break;
            case kTagRadiation:
                if (field_length == 4) state.radiation_milli = read_i32(field);
                break;
            case kTagIntoxication:
                if (field_length == 1) state.intoxication = field[0];
                break;
            case kTagArmistice:
                if (field_length == 1) state.armistice = field[0];
                break;
            case kTagUec:
                if (field_length == 8) {
                    state.uec_balance = read_i64(field);
                    state.uec_known = 1;
                }
                break;
            case kTagCrime:
                if (field_length == 4) {
                    state.crime_stat = read_i32(field);
                    state.crime_known = 1;
                }
                break;
            case kTagContractCompleted:
                if (field_length == 2) state.contract_completed = read_u16(field);
                break;
            case kTagContractTotal:
                if (field_length == 2) state.contract_total = read_u16(field);
                break;
            case kTagLocomotion:
                copy_text_utf8(state.locomotion, sizeof(state.locomotion), field, field_length);
                break;
            case kTagPlayerName:
                copy_text_utf8(state.player_name, sizeof(state.player_name), field, field_length);
                break;
            case kTagLocationParents:
                copy_text_utf8(state.location_parents, sizeof(state.location_parents), field, field_length);
                break;
            case kTagLocationPrimary:
                copy_text_utf8(state.location_primary, sizeof(state.location_primary), field, field_length);
                break;
            case kTagJurisdiction:
                copy_text_utf8(state.jurisdiction, sizeof(state.jurisdiction), field, field_length);
                break;
            case kTagContractTitle:
                copy_text_utf8(state.contract_title, sizeof(state.contract_title), field, field_length);
                break;
            case kTagContractGiver:
                copy_text_utf8(state.contract_giver, sizeof(state.contract_giver), field, field_length);
                break;
            case kTagContractObjective:
                copy_text_utf8(state.contract_objective, sizeof(state.contract_objective), field, field_length);
                break;
            case kTagContractKnown:
                if (field_length == 1) {
                    state.contract_known = field[0] != 0;
                    state.contract_pending = field[0] == 2;
                }
                break;
            default:
                break;
        }
        offset += field_length;
    }
    return offset == length;
}

TerminalState make_demo_state()
{
    TerminalState state;
    state.suggested_view = static_cast<uint8_t>(View::Ship);
    state.connection = static_cast<uint8_t>(Connection::Mock);
    state.shield_faces = 4;
    state.shield_values[0] = 100;
    state.shield_values[1] = 100;
    state.shield_values[2] = 100;
    state.shield_values[3] = 100;
    state.hull = 100;
    const uint8_t annunciators[10] = {1, 4, 3, 1, 2, 2, 1, 6, 5, 1};
    memcpy(state.annunciators, annunciators, sizeof(annunciators));
    state.gear = static_cast<uint8_t>(Gear::Deployed);
    state.landed = 1;
    state.lights = 1;
    state.coupled = 1;
    state.cruise = 0;
    state.door_open = 0;
    state.door_lock = 0;
    state.quantum = static_cast<uint8_t>(Quantum::Idle);
    state.operator_mode = static_cast<uint8_t>(OperatorMode::Combat);
    state.power_bits = 0x0F;
    state.health = 100;
    state.oxygen = 98;
    state.hunger = 84;
    state.thirst = 76;
    state.body_temperature_dc = 365;
    state.external_temperature_dc = 210;
    state.breathable = 1;
    state.gravity_mg = 1000;
    state.pressure_ma = 1000;
    state.radiation_milli = 0;
    state.intoxication = 0;
    state.armistice = 1;
    state.uec_balance = 184920;
    state.uec_known = 1;
    state.crime_stat = 0;
    state.crime_known = 1;
    state.contract_known = 1;
    state.contract_pending = 0;
    state.contract_completed = 2;
    state.contract_total = 5;
    copy_cstr(state.locomotion, sizeof(state.locomotion), "ON_FOOT");
    copy_cstr(state.player_name, sizeof(state.player_name), "LEOZOEL");
    copy_cstr(state.location_parents, sizeof(state.location_parents), "STANTON  >  CRUSADER");
    copy_cstr(state.location_primary, sizeof(state.location_primary), "ORISON");
    copy_cstr(state.jurisdiction, sizeof(state.jurisdiction), "UEE");
    copy_cstr(state.contract_title, sizeof(state.contract_title), "高难度货物找回");
    copy_cstr(state.contract_giver, sizeof(state.contract_giver), "红风物流");
    copy_cstr(state.contract_objective, sizeof(state.contract_objective), "找回货物 2 / 5");
    return state;
}

} // namespace terminal
} // namespace sc_pad
