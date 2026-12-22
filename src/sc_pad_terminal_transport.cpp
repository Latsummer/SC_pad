#include "sc_pad_terminal_transport.h"

#include <Arduino.h>
#include <USBCDC.h>

#include <string.h>

#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"

#include "sc_pad_native_hid.h"

namespace sc_pad {
namespace terminal {
namespace {

constexpr uint8_t kMagic[4] = {'S', 'C', 'P', 'T'};
constexpr size_t kReceiveBufferSize = kFrameHeaderSize + kMaxPayloadSize;
constexpr int kActionQueueDepth = 8;
constexpr size_t kActionFrameSize = kFrameHeaderSize + 8;

uint8_t receive_buffer[kReceiveBufferSize];
size_t receive_length = 0;
uint32_t next_request_id = 1;
uint32_t next_sequence = 1;
QueueHandle_t action_queue = nullptr;
USBCDC usb_serial(0);

void consume_received(size_t count)
{
    if (count >= receive_length) {
        receive_length = 0;
        return;
    }
    receive_length -= count;
    memmove(receive_buffer, receive_buffer + count, receive_length);
}

// Consumes one byte at a time so a reset, boot log, or dropped byte can only
// discard the corrupted frame and never poison later state frames.
void parse_received_byte(uint8_t byte, TerminalState &state, bool &updated)
{
    if (receive_length >= sizeof(receive_buffer)) {
        consume_received(1);
    }
    receive_buffer[receive_length++] = byte;

    while (receive_length > 0) {
        if (receive_length < sizeof(kMagic)) {
            // Keep only a suffix that could still grow into the magic word.
            bool prefix = true;
            for (size_t index = 0; index < receive_length; ++index) {
                if (receive_buffer[index] != kMagic[index]) {
                    prefix = false;
                    break;
                }
            }
            if (!prefix) {
                consume_received(1);
                continue;
            }
            return;
        }

        if (memcmp(receive_buffer, kMagic, sizeof(kMagic)) != 0) {
            consume_received(1);
            continue;
        }
        if (receive_length < kFrameHeaderSize) {
            return;
        }

        FrameHeader header{};
        if (!decode_frame_header(receive_buffer, receive_length, &header)) {
            consume_received(1);
            continue;
        }

        const size_t frame_length = kFrameHeaderSize + header.length;
        if (receive_length < frame_length) {
            return;
        }

        const uint8_t *payload = receive_buffer + kFrameHeaderSize;
        if (crc16_ccitt(payload, header.length) != header.crc) {
            consume_received(1);
            continue;
        }

        if (header.type == kFrameState) {
            TerminalState candidate = state;
            if (apply_state_payload(candidate, payload, header.length)) {
                state = candidate;
                updated = true;
            }
        }
        consume_received(frame_length);
    }
}

void flush_action_queue()
{
    if (action_queue == nullptr) {
        return;
    }
    Action action = Action::Count;
    while (xQueueReceive(action_queue, &action, 0) == pdTRUE) {
        if (uses_native_hid(action)) {
            submit_native_hid(action);
        }
        uint8_t frame[kActionFrameSize] = {};
        const size_t length =
            encode_action_frame(action, next_request_id++, frame, sizeof(frame), &next_sequence);
        if (length > 0) {
            usb_serial.write(frame, length);
        }
    }
}

} // namespace

bool begin_terminal_transport(uint32_t baud_rate)
{
    if (action_queue == nullptr) {
        action_queue = xQueueCreate(kActionQueueDepth, sizeof(Action));
    }
    usb_serial.setRxBufferSize(4096);
    usb_serial.begin(baud_rate);
    receive_length = 0;
    return action_queue != nullptr;
}

bool poll_terminal_transport(TerminalState &state)
{
    bool updated = false;
    while (usb_serial.available() > 0) {
        const int value = usb_serial.read();
        if (value < 0) {
            break;
        }
        parse_received_byte(static_cast<uint8_t>(value), state, updated);
    }
    flush_action_queue();
    return updated;
}

void handle_terminal_ui_action(Action action, void *user_data)
{
    (void)user_data;
    if (action_queue == nullptr) {
        return;
    }
    xQueueSend(action_queue, &action, 0);
}

} // namespace terminal
} // namespace sc_pad
