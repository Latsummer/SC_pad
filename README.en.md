# SC Pad

A Star Citizen touch control panel based on the Waveshare ESP32-S3-Touch-LCD-7B.

## Current milestone

The current firmware exposes one native USB composite device:

```text
GT911 touch -> ESP32-S3 LVGL terminal <-> native USB CDC -> Windows controller
                                      +-> same native USB HID -> game keyboard
```

The LVGL terminal shares its UI with the desktop simulator and renders telemetry-driven ship and on-foot views. Status, alerts, vitals and environment values come from the Windows controller. Ordinary actions use the game's telemetry action channel; missile mode (`Ctrl+G`), cruise mode (left `Alt+C`) and quantum travel (hold `B` for 1.5 seconds) use the HID keyboard in the same native USB composite device.

## Build and upload

Connect a data-capable cable to the native `USB` Type-C port only. The firmware enumerates both a CDC serial port and a HID keyboard, so `USB TO UART` is not required. If the board is still running the older firmware or cannot enter download mode automatically, hold `BOOT`, connect native USB, release `BOOT`, upload, then press `RESET`:

```powershell
pio run
pio run --target upload --upload-port COM实际端口
```

`COM8` in `platformio.ini` is only an example. After resetting, keep the same cable connected. Windows should show a composite device with one CDC serial port for the controller and one HID keyboard for game input. Run the controller with its existing `--terminal-serial COMx` option.

## Desktop simulator

The desktop simulator shares `src/sc_pad_terminal_ui.cpp`, LVGL 8.4, and the generated fonts with the ESP32 firmware. It connects to the controller over local TCP and never sends keyboard input to the host.

On Windows, with CMake and MinGW available on `PATH`:

```text
simulator\run.cmd
```

On macOS:

```bash
xcode-select --install
brew install cmake sdl2
bash simulator/run.sh
```

Windows uses the dependency-free Win32 backend, while macOS uses SDL2. Final LCD color, touch calibration, performance, memory usage, and native USB behavior must still be verified on the board. See `simulator/README.md` for details.

GPIO19/20 are shared between USB and CAN on this board. This firmware selects USB, so the onboard CAN interface cannot be used at the same time.
