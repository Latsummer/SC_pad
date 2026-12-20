# Windows 真机接手与测试指南

这份文档给 Windows 机器继续开发、烧录和真机联调使用。当前分支为 `feat/freight-cargo-grid`。

## 当前状态

新版固件使用“PC 控制端 + ESP32 终端”的结构：

```text
GT911 触摸屏 -> ESP32-S3 LVGL 终端界面
                      ^
                      |  USB TO UART，921600 波特，SCPT 二进制帧
                      v
                 Windows 控制端
                      ^
                      |  官方遥测流 / 官方动作触发
                      v
                   星际公民
```

- 终端状态完全由控制端遥测驱动，按钮点击只发送逻辑动作编号。
- 控制端把动作交给游戏官方遥测动作通道，官方 mock 模式会直接返回动作结果。
- 终端链路使用板载 `USB TO UART` 桥接口，默认 `921600` 波特率。原生 `USB` 接口当前不参与终端通信。
- 固件入口已经切换到新版终端界面，旧版 `src/sc_pad_ui.cpp` 和原生 USB HID 入口不再由固件调用。
- 当前环境没有连接开发板，已经完成的是固件编译、Rust 控制端测试、Windows 目标交叉检查以及桌面 TCP mock 联调。LCD、触摸、真实串口和游戏内动作仍需在 Windows 真机上验收。

## Windows 环境准备

确认以下工具都在 PowerShell 中可用：

```powershell
git --version
pio --version
cargo --version
rustc --version
protoc --version
```

要求：

- Git for Windows。
- PlatformIO Core 或 VS Code 的 PlatformIO 插件。
- Rust 1.88 或更新版本。当前控制端已经在 `x86_64-pc-windows-gnu` 目标上通过交叉检查。
- `protoc` 已加入 `PATH`，官方遥测 SDK 编译需要它。
- 如果要构建桌面模拟器，还需要 CMake 和 MinGW GCC/G++，见 `simulator/README.md`。只测试真机控制端时不需要先构建模拟器。

## 拉取代码

GitHub 当前功能分支：

```powershell
git fetch origin
git switch --track origin/feat/freight-cargo-grid
```

本机已经有这个分支时：

```powershell
git switch feat/freight-cargo-grid
git pull --ff-only origin feat/freight-cargo-grid
```

Gitee 也会同步所有 GitHub 分支，等待 GitHub Actions 的 `Sync branches to Gitee` 变绿后也可以从 Gitee 拉取：

```powershell
git clone -b feat/freight-cargo-grid https://gitee.com/latsummer/sc_pad.git
```

## 连接开发板

1. 使用能传数据的 USB 线连接开发板的 `USB TO UART` 接口。
2. 把开发板上的 UART 选择开关拨到 `UART1`。
3. 在 Windows 设备管理器查看端口，例如 `COM8`。实际端口按本机显示为准。
4. 烧录前关闭占用串口的程序，包括控制端、PlatformIO 串口监视器和 VS Code 串口终端。

`platformio.ini` 当前写的是 `COM8`。如果实际不是这个端口，可以不修改配置，直接在命令中指定：

```powershell
pio device list
pio run --target upload --upload-port COM5
```

没有指定端口时使用配置中的 `COM8`：

```powershell
pio run
pio run --target upload
```

预期构建结果约为 RAM 58.6%、Flash 22.1%。烧录后设备启动进入新版终端界面，控制端尚未连接时顶部连接状态为 `OFFLINE`。

终端协议是二进制帧，从上电开始就以 `921600` 波特通信。不要用文本串口监视器读取协议数据。

## 第一步：不启动游戏，验证屏幕、触摸和串口

先运行控制端测试：

```powershell
cargo test --locked --manifest-path tools\telemetry-capture\Cargo.toml
```

预期 11 项测试全部通过。

再用官方模拟遥测驱动真机：

```powershell
cargo run --locked --manifest-path tools\telemetry-capture\Cargo.toml -- --mock --terminal-serial COM8
```

控制端应输出：

```text
SC Pad terminal serial: COM8 @ 921600
Streaming mock telemetry from 127.0.0.1:...
```

设备顶部应从 `OFFLINE` 变成 `MOCK DATA`。这一步可以确认：

- 固件已经启动并运行新版界面。
- 中文 Noto Sans SC 字库显示正常，护盾、告警、操作模式、生命体征和环境布局与桌面模拟器一致。
- 触摸事件能够触发按钮。
- 终端展示状态约每 50 毫秒刷新一次，字段变化会立即推送，空闲时每 500 毫秒发送一次心跳帧。点击按钮后控制端日志能看到对应的官方动作，例如 `v_lights -> Ok`、`v_operator_mode_cycle_forward -> Ok`；动作等待不会阻塞状态帧继续下发。

官方 mock 数据比较稀疏，很多飞船字段会显示 `--`，操作模式状态也不会真实变化。这一步用于验证屏幕、触摸、字体、串口和动作上行。完整动态效果要接真实游戏验证。

## 第二步：连接真实游戏

在游戏内开启 Game Telemetry，并确认允许外部触发动作。相关游戏设置为遥测触发动作开关，对应配置项 `server.game.telemetry.trigger.actions.enabled=1`。记录游戏里显示的遥测口令。

PowerShell 设置口令并启动控制端：

```powershell
$env:SC_TELEMETRY_PASSPHRASE = "游戏里显示的口令"
cargo run --locked --manifest-path tools\telemetry-capture\Cargo.toml -- --terminal-serial COM8
```

如果使用命令提示符：

```bat
set "SC_TELEMETRY_PASSPHRASE=游戏里显示的口令"
cargo run --locked --manifest-path tools\telemetry-capture\Cargo.toml -- --terminal-serial COM8
```

游戏内开启遥测并进入飞船驾驶座后，设备顶部应显示 `LIVE`。

## 真机验收顺序

建议一次只验证一类，观察游戏状态、设备状态和控制端日志是否一致：

1. **界面与触摸**：检查飞船页和行走页、中文标签、护盾分段弧线、船体百分比、告警颜色、按钮点击区域。自动切换页面应以遥测 `suggested_view` 为准。
2. **基础开关**：依次点击灯光、起落架、舱门。起落架和舱门过渡状态由遥测或终端本地过程状态驱动，异常时观察是否闪烁并最终落位。
3. **量子**：点击后检查预热、校准、航行等状态闪烁和高亮，确认不会卡在过渡态。
4. **导弹模式**：进入驾驶座后点击导弹按钮。控制端执行 `v_operator_mode_cycle_forward`，反复点击直到遥测 `operator_mode` 变为 `MISSILE`，按钮才应点亮。界面不做本地猜测。
5. **采矿 / 打捞**：根据当前 `operator_mode` 触发 `v_set_salvage_mode` 或 `v_set_mining_mode`，检查按钮状态跟随遥测。
6. **供能开关**：依次验证总电源、护盾、引擎、武器开关，观察四个状态灯和游戏内供能是否一致。
7. **请求机库**：点击后控制端应触发 `v_atc_request`。
8. **告警灯**：在真实游戏里制造轻微和严重告警，检查黄灯、红灯、常亮和闪烁状态。
9. **断线恢复**：关闭控制端，设备约 1.5 秒后回到 `OFFLINE`。重新启动控制端，应自动恢复 `LIVE`，无需重启开发板。

## 已知限制

- `定速巡航` 在 `sc-5.0.4` 没有找到官方动作。当前点击只会在控制端记录需要 HID 兜底，不会产生游戏动作。旧版原生 USB HID 入口已经退出固件，因此这条兜底链路目前不可用。
- 动作是否允许取决于游戏当前座位和模式。官方动作通道会返回拒绝结果，控制端日志会打印失败原因。
- `--mock` 只有官方模拟字段，无法完整展示护盾数值、告警动画和行走状态。
- 真机上的 LCD 色彩、GT911 触摸校准、字体渲染性能、内存余量和长时间运行稳定性尚未验证。

## 常见问题

| 现象 | 排查 |
| --- | --- |
| PlatformIO 无法连接 COM8 | 关闭占用串口的控制端或串口监视器，检查设备管理器端口，确认 UART 开关在 `UART1`，更换能传数据的 USB 线。 |
| 控制端提示 `unavailable` | COM 口号错误或端口被占用。控制端每 1.5 秒重试一次。 |
| 设备一直显示 `OFFLINE` | 检查控制端是否打印 `SC Pad terminal serial: COMx @ 921600`，确认烧录的是本分支固件，并关闭其他串口程序。 |
| 设备显示 `MOCK DATA` | 控制端仍在 `--mock` 模式。去掉 `--mock` 并使用真实游戏口令。 |
| 动作日志显示失败或拒绝 | 先进入驾驶座或炮塔对应状态，再检查游戏是否允许遥测触发动作。 |
| 控制端出现乱码 | 不要用文本监视器打开该 COM 口，终端协议为 921600 二进制帧。 |

## 关键文件

| 文件 | 作用 |
| --- | --- |
| `src/main.cpp` | ESP32 入口，初始化屏幕、新版终端界面和串口传输 |
| `src/sc_pad_terminal_ui.cpp` | 固件与桌面模拟器共用的 LVGL 终端界面 |
| `src/sc_pad_terminal_protocol.*` | 状态帧、动作帧、CRC 和 TLV 编解码 |
| `src/sc_pad_terminal_transport.*` | ESP32 侧 USB TO UART 收发、重同步、断线超时 |
| `tools/telemetry-capture/src/terminal.rs` | 控制端 TCP 与串口终端服务、状态编码、动作映射 |
| `tools/telemetry-capture/src/main.rs` | `--terminal`、`--terminal-serial`、`--terminal-baud` 入口 |
| `simulator/` | Windows/macOS 桌面预览和 TCP 联调 |

## 提交要求

Windows 上完成修改后，按仓库 `AGENTS.md` 执行：

```powershell
pio run
cargo test --locked --manifest-path tools\telemetry-capture\Cargo.toml
git diff --check
```

确认没有把 `build/`、`.pio/`、`target/`、录制的遥测口令或个人数据加入提交。
