#pragma once

#include <stddef.h>
#include <stdint.h>

#include "sc_pad_terminal_protocol.h"

namespace sc_pad_simulator {

class TerminalClient {
public:
    TerminalClient() = default;
    ~TerminalClient();

    bool connect_to(const char *host, uint16_t port);
    void disconnect();
    bool connected() const { return socket_handle_ != -1; }

    // Reads any available bytes without blocking. Returns true when a complete
    // state frame was applied to |state|.
    bool poll(sc_pad::terminal::TerminalState &state);

    bool send_action(sc_pad::terminal::Action action);

private:
    intptr_t socket_handle_ = -1;
    uint32_t next_sequence_ = 1;
    uint8_t receive_buffer_[8192] = {};
    size_t receive_length_ = 0;
};

} // namespace sc_pad_simulator
