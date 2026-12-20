#include <Arduino.h>

#include "io_extension.h"
#include "lvgl_port.h"
#include "sc_pad_config.h"
#include "sc_pad_native_hid.h"
#include "sc_pad_terminal_protocol.h"
#include "sc_pad_terminal_transport.h"
#include "sc_pad_terminal_ui.h"

namespace {

// The native USB port carries both the terminal's CDC serial link and the HID
// keyboard used for game actions that the action API cannot perform.
constexpr uint32_t kTerminalBaudRate = 921600;
constexpr uint32_t kTerminalLinkTimeoutMs = 1500;

sc_pad::terminal::TerminalState terminal_state;
uint32_t last_state_frame_ms = 0;
bool has_received_state = false;

void apply_terminal_state()
{
    if (lvgl_port_lock(-1)) {
        sc_pad::terminal::update_terminal_ui(terminal_state);
        lvgl_port_unlock();
    }
}

} // namespace

void setup()
{
    static esp_lcd_panel_handle_t panel_handle = nullptr;
    static esp_lcd_touch_handle_t touch_handle = nullptr;

    touch_handle = touch_gt911_init();

    // GPIO19/20 are shared by USB and CAN. Select USB before starting either
    // TinyUSB interface.
    IO_EXTENSION_Output(IO_EXTENSION_IO_5, 0);
    sc_pad::terminal::begin_terminal_transport(kTerminalBaudRate);
    sc_pad::terminal::begin_native_hid();

    panel_handle = waveshare_esp32_s3_rgb_lcd_init();
    wavesahre_rgb_lcd_bl_on();
    ESP_ERROR_CHECK(lvgl_port_init(panel_handle, touch_handle));

    if (lvgl_port_lock(-1)) {
        sc_pad::terminal::create_terminal_ui(
            sc_pad::terminal::handle_terminal_ui_action);
        terminal_state.connection =
            static_cast<uint8_t>(sc_pad::terminal::Connection::Offline);
        sc_pad::terminal::update_terminal_ui(terminal_state);
        lvgl_port_unlock();
    }
}

void loop()
{
    sc_pad::terminal::poll_native_hid();

    if (sc_pad::terminal::poll_terminal_transport(terminal_state)) {
        last_state_frame_ms = millis();
        has_received_state = true;
        apply_terminal_state();
        delay(1);
        return;
    }

    if (has_received_state &&
        terminal_state.connection !=
            static_cast<uint8_t>(sc_pad::terminal::Connection::Offline) &&
        static_cast<uint32_t>(millis() - last_state_frame_ms) >=
            kTerminalLinkTimeoutMs) {
        terminal_state.connection =
            static_cast<uint8_t>(sc_pad::terminal::Connection::Offline);
        apply_terminal_state();
    }
    delay(1);
}
