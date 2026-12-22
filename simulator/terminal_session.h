#pragma once

#include <stdint.h>
#include <string>

#include "sc_pad_terminal_protocol.h"
#include "terminal_client.h"

namespace sc_pad_simulator {

class TerminalSession {
public:
    void initialize();
    void update(uint32_t now_ms);

    static void action_callback(sc_pad::terminal::Action action, void *user_data);

private:
    TerminalClient client_;
    sc_pad::terminal::TerminalState state_;
    std::string host_ = "127.0.0.1";
    uint16_t port_ = 3950;
    bool demo_ = false;
    bool was_connected_ = false;
    uint32_t next_reconnect_ms_ = 0;
    uint32_t now_ms_ = 0;
    bool demo_pending_ = false;
    sc_pad::terminal::Action demo_pending_action_ = sc_pad::terminal::Action::Count;
    uint32_t demo_apply_at_ms_ = 0;
};

} // namespace sc_pad_simulator
