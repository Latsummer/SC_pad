#pragma once

#include <stdint.h>

#include "sc_pad_terminal_protocol.h"

namespace sc_pad {
namespace terminal {

// Opens the native USB CDC interface as a binary terminal link.
bool begin_terminal_transport(uint32_t baud_rate);

// Drains received state frames, applies the newest complete state, and sends
// any button actions queued from the LVGL task. Returns true when |state| was
// refreshed by a valid state frame.
bool poll_terminal_transport(TerminalState &state);

// LVGL action callback: queues an action for transmission by the main loop.
void handle_terminal_ui_action(Action action, void *user_data);

} // namespace terminal
} // namespace sc_pad
