# SC PAD 桌面模拟器

模拟器以 1024×600 运行新版 LVGL 8.4 终端界面。鼠标等价于触摸，按钮动作通过控制端终端协议发送，不会直接向电脑发送真实键盘输入。

## Windows

依赖：

- CMake
- PATH 中可用的 MinGW GCC/G++

在仓库根目录运行：

```text
simulator\run.cmd
```

也可以在资源管理器中双击 `run.cmd`。Windows 后端使用原生 Win32 API，不需要 SDL 或 Docker。

## macOS

首次使用时安装构建工具和 SDL2：

```bash
xcode-select --install
brew install cmake sdl2
```

在仓库根目录运行：

```bash
bash simulator/run.sh
```

CMake 会自动寻找 Homebrew 提供的 SDL2，并使用 Apple Clang 构建模拟器。Apple Silicon 和 Intel Mac 使用相同的命令，但 Homebrew、终端和编译器必须采用一致的 CPU 架构。

## 运行模式

只看界面和模拟状态时，可以不启动控制端，直接载入完整演示数据：

```bash
SC_PAD_SIM_DEMO=1 bash simulator/run.sh
```

演示模式下按钮会在本地切换状态，起落架、舱门和量子会先播放过渡动画再落到目标状态，不需要启动控制端。

联调控制端时，先在一个终端启动遥测与动作服务：

```bash
cargo run --locked --manifest-path tools/telemetry-capture/Cargo.toml -- --mock --terminal
```

再在另一个终端正常运行模拟器：

```bash
bash simulator/run.sh
```

模拟器默认连接 `127.0.0.1:3950`。需要改地址或端口时设置 `SC_PAD_TERMINAL_HOST` 和 `SC_PAD_TERMINAL_PORT`。断线时会自动重连；连接控制端后点击界面按钮，动作会经过协议发送给控制端处理。

## 适用范围

桌面模拟器适合开发颜色、布局、字体、页面切换、按钮状态和动画。LCD 实际色彩、触摸校准、性能、内存占用和原生 USB CDC/HID 链路仍需在开发板上确认；真机测试不要运行模拟器，直接运行控制端的 `--terminal-serial` 模式。

首次运行会编译 LVGL，之后只重新编译发生变化的文件。构建结果位于被 Git 忽略的 `simulator/build/`。
