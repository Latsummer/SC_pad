# 官方 SDK 遥测采集

需要 Rust 1.88 或更新版本，且 `protoc` 已加入 PATH。SDK 固定在 `sc-5.0.4`。

在仓库根目录执行以下命令即可在 macOS 上启动官方模拟服务并录制。按 Ctrl+C 停止，已写入的行可直接读取。

```sh
cargo run --locked --manifest-path sc-hub/Cargo.toml -- --no-ui --mock > sc-hub/mock.jsonl
```

在 Windows 游戏机上开启 Game Telemetry，将游戏设置里的口令设为 `SC_TELEMETRY_PASSPHRASE` 环境变量，再在同一环境的命令提示符中执行以下命令。采集器会连接本机 `127.0.0.1:2942`。遥测流断开时会结束采集，可重新运行开始下一次录制。

```bat
cargo run --locked --manifest-path sc-hub\Cargo.toml -- --no-ui > sc-hub\live.jsonl
```

每行记录一帧，包含接收时间、序号、生命体征和飞行状态摘要。未提供的区段或可选字段为 `null`。起落架和 VTOL 使用官方 Protobuf 枚举编号。完整的已解码消息重新编码为 Protobuf，保存在 `protobuf_base64`，可用同版本 SDK 解读其他字段。采集文件会包含游戏数据，口令只用于认证。

## 本机控制面与局域网展示页

程序默认启动本机控制面和局域网展示页。在 macOS 上用官方模拟数据启动：

```sh
cargo run --locked --manifest-path sc-hub/Cargo.toml -- --mock
```

在 Windows 游戏机上启动实时遥测和页面：

```bat
cargo run --locked --manifest-path sc-hub\Cargo.toml
```

启动后有两个互相隔离的页面入口：

- 本机控制面：`http://127.0.0.1:21818`，只监听本机回环地址。用于输入游戏遥测口令、连接实时或模拟数据、录制、上传录制文件以及回放管理。
- 飞船 / 步行展示页：局域网监听 `0.0.0.0:21919`，本机打开 `http://127.0.0.1:21919`，其他平板或手机使用 `http://<宿主机局域网 IP>:21919`。这个页面只保留 RSI / Origin 飞船与步行界面和状态展示，不包含录制、回放管理入口。平板浏览器可点击右上角全屏按钮隐藏地址栏和标签页。

选择控制面「游戏遥测」中的「交互 Demo」即可在展示页试用按钮，无需 `--mock`。切换会断开遥测并停止录制或回放。每台设备独立模拟，不向游戏发送指令。点击「断开」退出，也可直接切换到其他数据源。单个展示页仍可用 `?demo=1` 独立预览，不受控制面切换影响。

控制面会同时列出本机展示页地址和检测到的局域网展示页地址，可以直接打开或复制给平板。自动检测不对或需要指定网卡地址时，可通过环境变量 `SC_HUB_DISPLAY_HOST=192.168.x.x` 覆盖。

`--no-ui` 关闭页面服务并把原始 JSONL 写到 stdout。`--control-port PORT` 和 `--display-port PORT` 可分别修改两个端口，`--port PORT` 保留为 `--display-port` 的兼容写法，两个端口不能相同。启用 `--mock` 时可以在控制面切换模拟源；未启用时不会显示模拟源按钮。实时模式可在控制面输入游戏内设置的遥测口令，设置 `SC_TELEMETRY_PASSPHRASE` 环境变量则会在启动时直接连接。

UI 模式下，首次通过控制面连接并收到实时遥测帧时，服务会将口令以**明文**写入当前用户的 JSON 配置文件（字段 `passphrase`）。Windows 默认使用 `%APPDATA%\sc-hub\config.json`，macOS 使用 `~/Library/Application Support/sc-hub/config.json`，Linux 使用 `$XDG_CONFIG_HOME/sc-hub/config.json` 或 `~/.config/sc-hub/config.json`。可用环境变量 `SC_HUB_CONFIG` 指定文件路径。请勿分享配置文件。

启动时优先使用 `--mock`，其次是环境变量 `SC_TELEMETRY_PASSPHRASE`，最后使用已保存的口令自动连接。控制面留空可复用已存口令，输入新口令并收到实时帧后会替换旧值。“清除已存口令”不影响当前连接。模拟源、回放和环境变量不会写入口令。

控制面里的 `SC Pad 观察台` 位于 `http://127.0.0.1:21818/observer/`，展示当前 SDK 可提供的全部解码字段。观察台和两个管理入口都不会在 `21919` 展示页开放；展示页仍保留原有的飞船控制按钮与快捷键能力，用于在局域网设备上操作飞船。

采集器仍以游戏遥测流的约 20Hz 接收数据，先在宿主机归一化并比较展示状态。网页连上时收到一份完整快照，之后只接收变化补丁，实时和模拟模式通常随新帧推送（约 20 Hz），与回放共用 40ms 的最小推送间隔，间隔内的变化合并到最新状态，另外每 5 秒发送一次连接心跳。相同帧不会重复推送。

展示页按顺序合并补丁，每个浏览器动画帧只刷新当前页面有变化的仪表区。服务端为每个 SSE 订阅保留最近 8 条事件。订阅落后超出容量时，服务端跳过积压事件，重新发送最新快照和对应页面可见的运行状态。已经写入网络缓冲区的数据仍会按序送达。

## 发布二进制

控制面、观察台、飞船 / 步行展示页、主题样式、Logo、SharedIcons、Three.js 和过场动画脚本均通过 `include_str!` / `include_bytes!` 在编译时嵌入可执行文件。发布包运行时不依赖源码目录里的 `web/`、`control/` 或 `observer/`。

在仓库根目录构建 Release：

```bash
cargo build --release --locked --manifest-path sc-hub/Cargo.toml
```

产物位于 `sc-hub/target/release/sc-hub`，Windows 上为 `sc-hub\target\release\sc-hub.exe`。前端资源修改后必须重新编译二进制。正式 Windows 包建议在 Windows 机器或 Windows CI 上构建，macOS 默认产物不是 Windows EXE。

程序不带参数时默认启动 UI 服务，Windows 可直接双击 `sc-hub.exe`。需要模拟源时使用 `sc-hub.exe --mock`；纯 stdout 采集使用 `sc-hub.exe --no-ui`。发布包只需要可执行文件；录制文件默认写入启动目录下的 `recordings/`，遥测口令配置保存在当前用户的 sc-hub 配置目录中。

仓库提供 `.github/workflows/release-sc-hub.yml` 自动发布 Windows 包。可以在 GitHub 的 **Actions → Release sc-hub → Run workflow** 中输入版本 tag（例如 `sc-hub-v0.1.0`）运行，也可以推送同名 tag 触发：

```bash
git tag sc-hub-v0.1.0
git push origin sc-hub-v0.1.0
```

工作流会运行 Rust 测试和锁定 Release 构建，把 `sc-hub.exe` 和本说明压缩为 `sc-hub-windows-x64.zip`，上传为 Actions artifact，并创建或更新对应 GitHub Release。发布说明只统计 `sc-hub/` 目录下的提交；再次运行同一 tag 会同步刷新 Release 说明。手动运行必须从 `main` 分支启动。

## 录制、上传与回放

控制面的“录制”区可以直接指定保存目录、文件名和单片大小。单片大小限制为 50–80 MB，默认 64 MB；写入下一条会超过上限时自动切分，例如 `flight.jsonl`、`flight.part0002.jsonl`。录制文件写在指定目录，每行是原始遥测 JSONL，包含 `protobuf_base64` 和 `received_at_unix_ms`。动作 allowlist 变化也会写入同一个 JSONL，记录类型为 `triggerable_actions`。

也可以在启动时指定初始录制文件，或通过 `--record-dir DIR`、`--record-segment-mb 50..80` 设置控制面的默认值：

```bat
cargo run --locked --manifest-path sc-hub\Cargo.toml -- --ui --record sc-hub\live.jsonl
```

浏览器不能直接读取本机任意路径，所以控制面的“录制回放”提供“上传文件”按钮：一次可选择一个或多个原始 `.jsonl` 分段，上传到当前“保存目录”，完成后自动刷新并选中文件。单个上传文件上限 128 MB，目录中已有同名文件时会拒绝覆盖。需要上传的是采集器生成的原始录制（例如 `live2.jsonl`），不是展开后的 `live2.decoded.jsonl`。

同目录下同名的连续分片按编号合为一条录制，列表显示总大小和分片数。上传顺序不限。发现缺片时，连续的各组分别标注“缺片”，可独立播放。分片起始时间早于上一片结尾时会提示错误。合并只发生在内存中，原文件保持不变，长录制的内存占用随总帧数增加。

默认按“主要阶段”跳转，包括上座、起飞、量子航行开始和结束、着陆与离座。选择“全部事件”可查看仪表接通、扫描与导弹模式、预热和校准等细节。进度条和阶段索引贯穿全部连续分片。

在控制面选中录制后可载入回放。回放支持播放 / 暂停、拖动进度到任意帧、0.5x–32x 倍速，以及按自动识别的阶段跳转（上座、离座、起落架、舱门、量子预热 / 校准 / 航行 / 冷却、飞行模式等）。播放到末尾会显示“重播”，从第一帧重新开始。载入回放会断开当前遥测并停止录制，退出回放后需要重新连接遥测源或模拟源。

## SC PAD 终端服务

桌面模拟器使用本地 TCP 终端协议。启动官方模拟遥测，并同时开放 TCP 服务：

```bash
cargo run --locked --manifest-path sc-hub/Cargo.toml -- --mock --terminal
```

默认会同时启动 UI；只需要终端服务时追加 `--no-ui`。

接真实游戏时去掉 `--mock`，并设置游戏内遥测口令 `SC_TELEMETRY_PASSPHRASE`。终端服务默认监听 `127.0.0.1:3950`，可用 `--terminal-port PORT` 修改，只会接收本机回环连接。

真机终端通过板载原生 USB 的 CDC 串口使用同一套帧协议，默认 `921600` 波特率：

```bash
cargo run --locked --manifest-path sc-hub/Cargo.toml -- --mock --terminal-serial /dev/cu.usbserial-XXXX
```

Windows 下把端口写成原生 USB 复合设备枚举出的 `COMx` 实际值。`--terminal-serial PORT` 可单独使用，也可与 `--terminal` 同时开启；`--terminal-baud RATE` 可改串口速率。串口拔出或设备重启时控制端会重新打开端口，设备超过 1.5 秒没有收到状态帧会回到 `OFFLINE`。

控制端约每 50ms 刷新终端状态，终端展示所需字段变化时立即推送完整状态帧，空闲时每 500ms 发送一次心跳帧。接收终端发回的逻辑动作后由独立工作队列顺序交给官方动作通道执行，等待动作 RPC 不会阻塞状态推送。帧头包含协议版本、帧类型、负载长度、序号和 CRC16；状态负载使用 TLV 字段。模拟器终端实现见 `simulator/terminal_client.cpp`，ESP32 实现见 `src/sc_pad_terminal_transport.cpp`，共用协议编解码在 `src/sc_pad_terminal_protocol.cpp`。

真机固件通过同一原生 USB 复合设备上的 HID 键盘发送导弹（`Ctrl+G`）、定速巡航（左 `Alt+C`）和量子（长按默认绑定 `B` 1.5 秒）三个按键，并把动作帧保留给控制端记录日志。串口控制端看到这类动作会打印 `handled by device native USB HID`，不会再次执行官方动作或 Windows 注入。终端综合 `actor.state.operator_mode` 和 `vehicle.quantum_travel.state` 显示量子卡片，处于 `QUANTUM_NAVIGATION` 且驱动为 `IDLE` 时显示 `READY` 并高亮；真实量子跃迁仍需要游戏内先选择目的地。

`sc-5.0.4` 动作表中的 `v_set_quantum_mode` 和 `v_toggle_qdrive_engagement` 可能返回 `Ok` 但游戏内不产生实际变化，因此真机量子按钮改为硬件 HID。桌面模拟器通过 TCP 连接时没有板载 HID，Windows 控制端仍会对导弹和定速巡航尝试 `SendInput`，量子继续走官方动作；mock 模式或未连接游戏时不会向桌面发送按键。按钮状态仍只看遥测：导弹以 `operator_mode == "MISSILE"` 为准，定速巡航以 `vehicle.flight.settings.ifcs_cruise_mode` 为准。非 Windows 构建只记录键盘模拟不可用，不执行注入。

`suggested_view` 按 `actor.state.locomotion` 计算：`SEATED` 显示飞船页，`ON_FOOT` / `EVA` 显示行走页，即使遥测里残留了上一艘飞船的 `vehicle` 字段也不会误判。终端在建议页面真正变化或重新连上实时数据时自动切页，手动点击顶部 `SHIP` / `WALK` 后，在当前状态未变化前不会被强行改回。
