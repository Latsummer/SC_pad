#include "sc_pad_native_hid.h"

#include <Arduino.h>
#include <USB.h>
#include <USBHIDKeyboard.h>

namespace sc_pad {
namespace terminal {
namespace {

USBHIDKeyboard keyboard;

// Keep in sync with the game's keyboard bindings.
constexpr uint8_t kMissileKey = 'g';
constexpr uint8_t kCruiseKey = 'c';
constexpr uint8_t kQuantumKey = 'b';

constexpr uint16_t kModifierLeadMs = 45;
constexpr uint16_t kChordHoldMs = 60;
// Matches the long press used by Star Citizen's default quantum binding.
constexpr uint16_t kQuantumHoldMs = 1500;
constexpr uint8_t kPendingCapacity = 3;
constexpr uint16_t kPendingMaxAgeMs = 500;

enum class Phase : uint8_t {
    Idle,
    ModifierHeld,
    ChordHeld,
    QuantumHeld,
};

struct PendingAction {
    Action action = Action::Count;
    uint32_t queued_at_ms = 0;
};

Phase phase = Phase::Idle;
Action active_action = Action::Count;
uint32_t phase_deadline_ms = 0;
PendingAction pending[kPendingCapacity];
uint8_t pending_head = 0;
uint8_t pending_count = 0;

bool due(uint32_t now, uint32_t deadline)
{
    return static_cast<int32_t>(now - deadline) >= 0;
}

void begin_action(Action action, uint32_t now)
{
    active_action = action;
    switch (action) {
        case Action::MissileMode:
            keyboard.press(KEY_LEFT_CTRL);
            phase = Phase::ModifierHeld;
            phase_deadline_ms = now + kModifierLeadMs;
            break;
        case Action::CruiseToggle:
            keyboard.press(KEY_LEFT_ALT);
            phase = Phase::ModifierHeld;
            phase_deadline_ms = now + kModifierLeadMs;
            break;
        case Action::QuantumToggle:
            keyboard.press(kQuantumKey);
            phase = Phase::QuantumHeld;
            phase_deadline_ms = now + kQuantumHoldMs;
            break;
        default:
            active_action = Action::Count;
            phase = Phase::Idle;
            break;
    }
}

bool pop_pending(uint32_t now, PendingAction &result)
{
    while (pending_count > 0) {
        PendingAction candidate = pending[pending_head];
        pending_head = (pending_head + 1) % kPendingCapacity;
        --pending_count;
        if (candidate.action != Action::Count &&
            static_cast<uint32_t>(now - candidate.queued_at_ms) <=
                kPendingMaxAgeMs) {
            result = candidate;
            return true;
        }
    }
    return false;
}

void finish_action(uint32_t now)
{
    keyboard.releaseAll();
    active_action = Action::Count;
    phase = Phase::Idle;

    PendingAction next;
    if (pop_pending(now, next)) {
        begin_action(next.action, now);
    }
}

} // namespace

void begin_native_hid()
{
    keyboard.begin();
    USB.begin();
}

bool uses_native_hid(Action action)
{
    return action == Action::MissileMode ||
           action == Action::CruiseToggle ||
           action == Action::QuantumToggle;
}

void submit_native_hid(Action action)
{
    if (!uses_native_hid(action)) {
        return;
    }

    const uint32_t now = millis();
    if (phase == Phase::Idle) {
        begin_action(action, now);
        return;
    }

    // A second quantum press while the first long hold is still active would
    // immediately undo it. Ignore duplicates until that hold completes.
    if (phase == Phase::QuantumHeld || action == Action::QuantumToggle) {
        return;
    }
    if (pending_count >= kPendingCapacity) {
        return;
    }

    const uint8_t tail =
        (pending_head + pending_count) % kPendingCapacity;
    pending[tail] = {action, now};
    ++pending_count;
}

void poll_native_hid()
{
    if (phase == Phase::Idle) {
        return;
    }

    const uint32_t now = millis();
    if (!due(now, phase_deadline_ms)) {
        return;
    }

    if (phase == Phase::ModifierHeld) {
        keyboard.press(active_action == Action::MissileMode ? kMissileKey
                                                             : kCruiseKey);
        phase = Phase::ChordHeld;
        phase_deadline_ms = now + kChordHoldMs;
        return;
    }

    // ChordHeld and QuantumHeld both finish by releasing every held key.
    finish_action(now);
}

} // namespace terminal
} // namespace sc_pad
