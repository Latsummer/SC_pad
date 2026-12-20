#pragma once

#include "sc_pad_terminal_protocol.h"

namespace sc_pad {
namespace terminal {

using ActionCallback = void (*)(Action action, void *user_data);

// Builds the 1024 x 600 terminal interface on the active LVGL screen.
void create_terminal_ui(ActionCallback callback, void *user_data = nullptr);

// Applies a complete telemetry state received from the control host. Buttons
// still call |ActionCallback| so the terminal can send logical action frames.
void update_terminal_ui(const TerminalState &state);

} // namespace terminal
} // namespace sc_pad
