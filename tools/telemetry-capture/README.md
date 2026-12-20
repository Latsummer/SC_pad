# 官方 SDK 遥测采集

需要 Rust 1.88 或更新版本，且 `protoc` 已加入 PATH。SDK 固定在 `sc-5.0.4`。

在仓库根目录执行以下命令即可在 macOS 上启动官方模拟服务并录制。按 Ctrl+C 停止，已写入的行可直接读取。

```sh
cargo run --locked --manifest-path tools/telemetry-capture/Cargo.toml -- --mock > tools/telemetry-capture/mock.jsonl
```

在 Windows 游戏机上开启 Game Telemetry，将游戏设置里的口令设为 `SC_TELEMETRY_PASSPHRASE` 环境变量，再在同一环境的命令提示符中执行以下命令。采集器会连接本机 `127.0.0.1:2942`。遥测流断开时会结束采集，可重新运行开始下一次录制。

```bat
cargo run --locked --manifest-path tools\telemetry-capture\Cargo.toml > tools\telemetry-capture\live.jsonl
```

每行记录一帧，包含接收时间、序号、生命体征和飞行状态摘要。未提供的区段或可选字段为 `null`。起落架和 VTOL 使用官方 Protobuf 枚举编号。完整的已解码消息重新编码为 Protobuf，保存在 `protobuf_base64`，可用同版本 SDK 解读其他字段。采集文件会包含游戏数据，口令只用于认证。

## 本地实时观察页

在 macOS 上用官方模拟数据启动本地页面：

```sh
cargo run --locked --manifest-path tools/telemetry-capture/Cargo.toml -- --mock --ui
```

在 Windows 游戏机上先设置游戏内口令，再启动采集和本地页面：

```bat
set "SC_TELEMETRY_PASSPHRASE=你的口令"
cargo run --locked --manifest-path tools\telemetry-capture\Cargo.toml -- --ui
```

终端会输出页面地址，默认是 `http://127.0.0.1:3942`。页面只监听本机回环地址，展示当前 SDK 可提供的全部解码字段，可用 `--port PORT` 换端口。

采集器仍以游戏遥测流的约 20Hz 接收数据，先在宿主机归一化并比较展示状态。网页连上时收到一份完整快照，之后只接收变化补丁，补丁最多每 0.5 秒合并推送一次，另外每 5 秒发送一次连接心跳。相同帧不会重复推送。

需要同时保存原始 JSONL 时给 `--ui` 加上 `--record`：

```bat
cargo run --locked --manifest-path tools\telemetry-capture\Cargo.toml -- --ui --record tools\telemetry-capture\live.jsonl
```

页面和采集器都只读取遥测，不调用游戏动作。

启用 `--record` 时，动作 allowlist 变化也会写入同一个 JSONL 文件，记录类型为 `triggerable_actions`。这样可以比较主菜单、驾驶座、炮塔或其他游戏状态下，官方允许的动作集合如何变化。

## SC PAD 终端服务

桌面模拟器使用本地 TCP 终端协议。启动官方模拟遥测，并同时开放 TCP 服务：

```bash
cargo run --locked --manifest-path tools/telemetry-capture/Cargo.toml -- --mock --terminal
```

接真实游戏时去掉 `--mock`，并设置游戏内遥测口令 `SC_TELEMETRY_PASSPHRASE`。终端服务默认监听 `127.0.0.1:3950`，可用 `--terminal-port PORT` 修改，只会接收本机回环连接。

真机终端通过板载原生 USB 的 CDC 串口使用同一套帧协议，默认 `921600` 波特率：

```bash
cargo run --locked --manifest-path tools/telemetry-capture/Cargo.toml -- --mock --terminal-serial /dev/cu.usbserial-XXXX
```

Windows 下把端口写成原生 USB 复合设备枚举出的 `COMx` 实际值。`--terminal-serial PORT` 可单独使用，也可与 `--terminal` 同时开启；`--terminal-baud RATE` 可改串口速率。串口拔出或设备重启时控制端会重新打开端口，设备超过 1.5 秒没有收到状态帧会回到 `OFFLINE`。

控制端约每 50ms 刷新终端状态，终端展示所需字段变化时立即推送完整状态帧，空闲时每 500ms 发送一次心跳帧。接收终端发回的逻辑动作后由独立工作队列顺序交给官方动作通道执行，等待动作 RPC 不会阻塞状态推送。帧头包含协议版本、帧类型、负载长度、序号和 CRC16；状态负载使用 TLV 字段。模拟器终端实现见 `simulator/terminal_client.cpp`，ESP32 实现见 `src/sc_pad_terminal_transport.cpp`，共用协议编解码在 `src/sc_pad_terminal_protocol.cpp`。

真机固件通过同一原生 USB 复合设备上的 HID 键盘发送导弹（`Ctrl+G`）、定速巡航（左 `Alt+C`）和量子（长按默认绑定 `B` 1.5 秒）三个按键，并把动作帧保留给控制端记录日志。串口控制端看到这类动作会打印 `handled by device native USB HID`，不会再次执行官方动作或 Windows 注入。终端综合 `actor.state.operator_mode` 和 `vehicle.quantum_travel.state` 显示量子卡片，处于 `QUANTUM_NAVIGATION` 且驱动为 `IDLE` 时显示 `READY` 并高亮；真实量子跃迁仍需要游戏内先选择目的地。

`sc-5.0.4` 动作表中的 `v_set_quantum_mode` 和 `v_toggle_qdrive_engagement` 可能返回 `Ok` 但游戏内不产生实际变化，因此真机量子按钮改为硬件 HID。桌面模拟器通过 TCP 连接时没有板载 HID，Windows 控制端仍会对导弹和定速巡航尝试 `SendInput`，量子继续走官方动作；mock 模式或未连接游戏时不会向桌面发送按键。按钮状态仍只看遥测：导弹以 `operator_mode == "MISSILE"` 为准，定速巡航以 `vehicle.flight.settings.ifcs_cruise_mode` 为准。非 Windows 构建只记录键盘模拟不可用，不执行注入。

`suggested_view` 按 `actor.state.locomotion` 计算：`SEATED` 显示飞船页，`ON_FOOT` / `EVA` 显示行走页，即使遥测里残留了上一艘飞船的 `vehicle` 字段也不会误判。终端在建议页面真正变化或重新连上实时数据时自动切页，手动点击顶部 `SHIP` / `WALK` 后，在当前状态未变化前不会被强行改回。
