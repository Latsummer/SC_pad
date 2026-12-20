# 桌面模拟器工作指南

先读 `README.md`。模拟器以 1024×600 运行新的终端界面 `src/sc_pad_terminal_ui.cpp` 和 LVGL 字库，并通过 `terminal_client.cpp` / `terminal_session.cpp` 接入控制端的 TCP 终端协议。默认连接 `127.0.0.1:3950`，可用 `SC_PAD_TERMINAL_HOST`、`SC_PAD_TERMINAL_PORT` 覆盖；设置 `SC_PAD_SIM_DEMO=1` 可脱离控制端查看完整演示数据，并在本地模拟按钮状态变化。鼠标代替触摸，联调模式下的点击动作发给控制端，不直接发送真实键盘输入。

在仓库根目录运行：

- macOS：`bash simulator/run.sh`，需要 CMake、SDL2 和 Apple Clang；Homebrew 与编译器架构需一致。
- Windows：`simulator\run.cmd`，需要 CMake 与 MinGW GCC/G++，使用原生 Win32 后端。

终端布局、交互和协议分别改在 `src/sc_pad_terminal_ui.cpp`、`src/sc_pad_terminal_protocol.*`，后端差异改在 `main.cpp` / `main_sdl.cpp` 或 CMake 配置。保留 Windows 与 macOS 两种后端，不用平台独有行为替代共用 UI。

固件入口 `src/main.cpp` 已使用新版终端界面，并通过 `src/sc_pad_terminal_transport.*` 在 USB TO UART 串口上跑同一套帧协议；桌面模拟器继续走 TCP。改协议或状态字段时同时保持串口和 TCP 两种传输兼容。

`build/` 是忽略的构建产物，不提交。模拟器只能验证布局、主题、字体、动画和按钮状态；真实 LCD 色彩、性能、内存、触摸和 USB TO UART 串口链路需开发板确认。
