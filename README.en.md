# SC Pad

[中文](README.md) · [SC-Hub](https://scmainer.top/sc-hub/) · [Mining and route planner](https://scmainer.top/)

SC-Hub uses the official Star Citizen telemetry SDK to show ship controls, shields, flight data, on-foot vitals and contracts in a tablet browser. It supports recording, replay and optional Bark notifications before quantum travel ends.

1. Download the Windows build from the [SC-Hub homepage](https://scmainer.top/sc-hub/), extract it and launch `sc-hub.exe`.
2. Open the control panel and enter the telemetry passphrase configured in the game. Choose the interactive demo to try the interface without the game.
3. Connect the tablet to the same trusted network as the PC and scan the QR code in the control panel.

To run from source, install Rust 1.88 or later and `protoc`, then run `cargo run --locked --manifest-path sc-hub/Cargo.toml`. See the [SC-Hub guide](sc-hub/README.md) for configuration and release details.

## Other tools

- [Mining and route planner](scminer-local/README.md) with offline access to minerals, blueprints, missions and freight data
- [SC Monitor](sc-monitor/README.md) for Windows performance logging
- [Erkul userscript](erkul-calculator-zh.user.js) for Chinese interface translations

## Legacy hardware

Current builds no longer connect to the Waveshare board or desktop simulator. The matching firmware, simulator and controller are available in [the archive/waveshare-pad branch](https://github.com/Latsummer/SC_pad/tree/archive/waveshare-pad). Run these commands from the repository root to check out the archived version separately.

```sh
git fetch origin archive/waveshare-pad
git worktree add --detach ../sc-pad-legacy FETCH_HEAD
```
