#pragma once

#include <stdint.h>

#include "sc_pad_terminal_protocol.h"

namespace sc_pad {
namespace terminal {

// Starts the shared native USB device after the board has selected USB. The
// transport registers CDC on the same TinyUSB device.
void begin_native_hid();

// True for actions that must reach the game as real keyboard input because
// the telemetry action channel does not perform them reliably.
bool uses_native_hid(Action action);

// Queues one tap or chord on the native USB HID keyboard.
void submit_native_hid(Action action);

// Advances the non-blocking HID sequence. Call from every main-loop pass.
void poll_native_hid();

} // namespace terminal
} // namespace sc_pad
