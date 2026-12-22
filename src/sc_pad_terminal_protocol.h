#pragma once

#include <stddef.h>
#include <stdint.h>

namespace sc_pad {
namespace terminal {

constexpr uint8_t kProtocolVersion = 1;
constexpr size_t kFrameHeaderSize = 16;
constexpr size_t kMaxPayloadSize = 2048;
constexpr uint8_t kFrameState = 1;
constexpr uint8_t kFrameAction = 16;

enum class View : uint8_t {
    Ship = 0,
    Walk = 1,
};

enum class Connection : uint8_t {
    Offline = 0,
    Connecting = 1,
    Live = 2,
    Mock = 3,
};

enum class Action : uint16_t {
    GearToggle = 0,
    LightsToggle,
    CoupledToggle,
    CruiseToggle,
    DoorToggle,
    QuantumToggle,
    MissileMode,
    ExtractionMode,
    RequestHangar,
    MasterPowerToggle,
    ShieldPowerToggle,
    EnginePowerToggle,
    WeaponPowerToggle,
    Count,
};

enum class Gear : uint8_t {
    Unknown = 0,
    Retracted,
    Deploying,
    Deployed,
    Retracting,
};

enum class Quantum : uint8_t {
    Unknown = 0,
    Idle,
    Aligning,
    Cooldown,
    Traveling,
    Ready,
    Off,
};

enum class OperatorMode : uint8_t {
    Unknown = 0,
    Combat,
    Mining,
    Salvage,
    Missile,
    QuantumNavigation,
};

enum class AnnunciatorState : uint8_t {
    Unknown = 0,
    Nominal = 1,
    Off = 2,
    MinorFlashing = 3,
    MinorOn = 4,
    MajorFlashing = 5,
    MajorOn = 6,
};

struct TerminalState {
    uint8_t suggested_view;
    uint8_t connection;

    uint8_t shield_faces;
    uint8_t shield_values[4];
    uint8_t hull;
    uint8_t annunciators[10];
    uint8_t gear;
    uint8_t landed;
    uint8_t lights;
    uint8_t coupled;
    uint8_t cruise;
    uint8_t door_open;
    uint8_t door_lock;
    uint8_t quantum;
    uint8_t operator_mode;
    uint8_t power_bits;

    uint8_t health;
    uint8_t oxygen;
    uint8_t hunger;
    uint8_t thirst;
    int16_t body_temperature_dc;
    int16_t external_temperature_dc;
    uint8_t breathable;
    int32_t gravity_mg;
    int32_t pressure_ma;
    int32_t radiation_milli;
    uint8_t intoxication;
    uint8_t armistice;
    uint8_t uec_known;
    uint8_t crime_known;
    uint8_t contract_known;
    uint8_t contract_pending;
    int64_t uec_balance;
    int32_t crime_stat;
    uint16_t contract_completed;
    uint16_t contract_total;

    char locomotion[16];
    char player_name[32];
    char location_parents[160];
    char location_primary[64];
    char jurisdiction[48];
    char contract_title[64];
    char contract_giver[48];
    char contract_objective[96];

    TerminalState();
};

struct FrameHeader {
    uint8_t version;
    uint8_t type;
    uint16_t length;
    uint32_t sequence;
    uint16_t crc;
    uint16_t flags;
};

uint16_t crc16_ccitt(const uint8_t *data, size_t length);

bool decode_frame_header(const uint8_t *data, size_t length, FrameHeader *header);

size_t encode_action_frame(
    Action action,
    uint32_t request_id,
    uint8_t *output,
    size_t capacity,
    uint32_t *sequence = nullptr);

bool apply_state_payload(TerminalState &state, const uint8_t *payload, size_t length);

TerminalState make_demo_state();

} // namespace terminal
} // namespace sc_pad
