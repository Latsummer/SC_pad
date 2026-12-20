#include "terminal_session.h"

#include <cstdlib>
#include <cstring>
#include <iostream>

#include "sc_pad_terminal_ui.h"

namespace sc_pad_simulator {
namespace {

using sc_pad::terminal::Action;
using sc_pad::terminal::Connection;
using sc_pad::terminal::Gear;
using sc_pad::terminal::OperatorMode;
using sc_pad::terminal::Quantum;
using sc_pad::terminal::TerminalState;

constexpr uint32_t kDemoProcessDelayMs = 1400;

const char *action_name(Action action)
{
    switch (action) {
        case Action::GearToggle:
            return "GEAR";
        case Action::LightsToggle:
            return "LIGHTS";
        case Action::CoupledToggle:
            return "COUPLED";
        case Action::CruiseToggle:
            return "CRUISE";
        case Action::DoorToggle:
            return "DOOR";
        case Action::QuantumToggle:
            return "QUANTUM";
        case Action::MissileMode:
            return "MISSILE MODE";
        case Action::ExtractionMode:
            return "MINING / SALVAGE";
        case Action::RequestHangar:
            return "REQUEST HANGAR";
        case Action::MasterPowerToggle:
            return "MASTER POWER";
        case Action::ShieldPowerToggle:
            return "SHIELD POWER";
        case Action::EnginePowerToggle:
            return "ENGINE POWER";
        case Action::WeaponPowerToggle:
            return "WEAPON POWER";
        case Action::Count:
            return "INVALID";
    }
    return "INVALID";
}

bool is_process_action(Action action)
{
    return action == Action::GearToggle || action == Action::DoorToggle ||
           action == Action::QuantumToggle;
}

void apply_demo_action(TerminalState &state, Action action)
{
    switch (action) {
        case Action::GearToggle:
            if (state.gear == static_cast<uint8_t>(Gear::Deployed)) {
                state.gear = static_cast<uint8_t>(Gear::Retracted);
            } else if (state.gear == static_cast<uint8_t>(Gear::Retracted)) {
                state.gear = static_cast<uint8_t>(Gear::Deployed);
            }
            break;
        case Action::LightsToggle:
            state.lights = state.lights <= 1 ? (state.lights ? 0 : 1) : 1;
            break;
        case Action::CoupledToggle:
            state.coupled = state.coupled <= 1 ? (state.coupled ? 0 : 1) : 1;
            break;
        case Action::CruiseToggle:
            state.cruise = state.cruise <= 1 ? (state.cruise ? 0 : 1) : 1;
            break;
        case Action::DoorToggle:
            if (state.door_open <= 1) {
                state.door_open = state.door_open ? 0 : 1;
            }
            break;
        case Action::QuantumToggle:
            if (state.operator_mode !=
                static_cast<uint8_t>(OperatorMode::QuantumNavigation)) {
                state.operator_mode =
                    static_cast<uint8_t>(OperatorMode::QuantumNavigation);
                state.quantum = static_cast<uint8_t>(Quantum::Ready);
            } else if (state.quantum == static_cast<uint8_t>(Quantum::Traveling)) {
                state.quantum = static_cast<uint8_t>(Quantum::Ready);
            } else {
                state.quantum = static_cast<uint8_t>(Quantum::Traveling);
            }
            break;
        case Action::MissileMode:
            state.operator_mode =
                state.operator_mode == static_cast<uint8_t>(OperatorMode::Missile)
                    ? static_cast<uint8_t>(OperatorMode::Combat)
                    : static_cast<uint8_t>(OperatorMode::Missile);
            break;
        case Action::ExtractionMode:
            state.operator_mode =
                state.operator_mode == static_cast<uint8_t>(OperatorMode::Mining)
                    ? static_cast<uint8_t>(OperatorMode::Salvage)
                    : static_cast<uint8_t>(OperatorMode::Mining);
            break;
        case Action::RequestHangar:
            break;
        case Action::MasterPowerToggle:
            state.power_bits =
                (state.power_bits & 0x01U) != 0 ? 0x00U : 0x0FU;
            break;
        case Action::ShieldPowerToggle:
            state.power_bits ^= 0x02U;
            break;
        case Action::EnginePowerToggle:
            state.power_bits ^= 0x04U;
            break;
        case Action::WeaponPowerToggle:
            state.power_bits ^= 0x08U;
            break;
        case Action::Count:
            break;
    }
}

} // namespace

void TerminalSession::initialize()
{
    if (const char *host = std::getenv("SC_PAD_TERMINAL_HOST")) {
        if (*host != '\0') {
            host_ = host;
        }
    }
    if (const char *port = std::getenv("SC_PAD_TERMINAL_PORT")) {
        const int parsed = std::atoi(port);
        if (parsed > 0 && parsed <= 65535) {
            port_ = static_cast<uint16_t>(parsed);
        }
    }
    const char *demo = std::getenv("SC_PAD_SIM_DEMO");
    demo_ = demo != nullptr && demo[0] != '\0' && std::strcmp(demo, "0") != 0;

    state_ = demo_ ? sc_pad::terminal::make_demo_state() : TerminalState();
    if (demo_) {
        state_.connection = static_cast<uint8_t>(Connection::Mock);
    } else {
        state_.connection = static_cast<uint8_t>(Connection::Offline);
    }
    sc_pad::terminal::update_terminal_ui(state_);
}

void TerminalSession::update(uint32_t now_ms)
{
    now_ms_ = now_ms;
    if (demo_) {
        if (demo_pending_ &&
            static_cast<int32_t>(now_ms - demo_apply_at_ms_) >= 0) {
            demo_pending_ = false;
            apply_demo_action(state_, demo_pending_action_);
            sc_pad::terminal::update_terminal_ui(state_);
        }
        return;
    }

    if (client_.connected()) {
        TerminalState next = state_;
        const bool updated = client_.poll(next);
        if (updated) {
            state_ = next;
            sc_pad::terminal::update_terminal_ui(state_);
        }
        if (!client_.connected()) {
            state_.connection = static_cast<uint8_t>(Connection::Offline);
            sc_pad::terminal::update_terminal_ui(state_);
            next_reconnect_ms_ = now_ms + 1200;
            was_connected_ = false;
        }
        return;
    }

    if (was_connected_) {
        was_connected_ = false;
        next_reconnect_ms_ = now_ms + 1200;
    }
    if (static_cast<int32_t>(now_ms - next_reconnect_ms_) < 0) {
        return;
    }

    state_.connection = static_cast<uint8_t>(Connection::Connecting);
    sc_pad::terminal::update_terminal_ui(state_);
    if (client_.connect_to(host_.c_str(), port_)) {
        was_connected_ = true;
        next_reconnect_ms_ = 0;
    } else {
        state_.connection = static_cast<uint8_t>(Connection::Offline);
        sc_pad::terminal::update_terminal_ui(state_);
        next_reconnect_ms_ = now_ms + 1800;
    }
}

void TerminalSession::action_callback(Action action, void *user_data)
{
    TerminalSession *session = static_cast<TerminalSession *>(user_data);
    if (session == nullptr) {
        return;
    }
    if (session->demo_) {
        if (is_process_action(action)) {
            session->demo_pending_ = true;
            session->demo_pending_action_ = action;
            session->demo_apply_at_ms_ =
                session->now_ms_ + kDemoProcessDelayMs;
        } else {
            apply_demo_action(session->state_, action);
            sc_pad::terminal::update_terminal_ui(session->state_);
        }
        std::cout << "[SC PAD] action: " << action_name(action)
                  << " [DEMO]" << std::endl;
        return;
    }
    const bool sent = session->client_.send_action(action);
    std::cout << "[SC PAD] action: " << action_name(action)
              << (sent ? " [SENT]" : " [OFFLINE / LOCAL]") << std::endl;
}

} // namespace sc_pad_simulator
