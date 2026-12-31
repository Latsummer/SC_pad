# SC Pad 控制中枢

需要 Rust 1.88 或更新版本，且 `protoc` 已加入 PATH。SDK 固定在 `sc-5.0.4`。

在仓库根目录执行：

```sh
cargo run --locked --manifest-path sc-hub/Cargo.toml
```

程序默认监听 `http://127.0.0.1:21818`。Windows 发布包可以直接双击 `sc-hub.exe`。控制面负责管理遥测连接、录制回放、展示页端口、局域网地址和 SC Pad 连接。

唯一的启动参数是 `--control-port PORT`。不指定时默认 `21818`，若该端口已被占用会自动选择后续可用端口；显式指定的端口不可用时程序直接报错退出。

启动后显示原生窗口，点击「打开控制面板」才会打开默认浏览器。Windows 和 macOS 上关闭窗口后，录制、遥测和 Pad 连接继续运行。Windows 可左键单击系统托盘图标恢复窗口，macOS 可点击 Dock 图标恢复窗口。也可从托盘或菜单栏选择「显示主窗口」，或选择「退出程序」停止服务。使用同一配置再次启动图形界面会唤回已有窗口。没有托盘或创建托盘失败时，关闭窗口即可退出。

每次启动原生窗口时后台检查一次更新，仅发现更高版本时展开提示。开发版没有可比较的版本号，自动检查保持静默。恢复窗口不会重复查询，后台不定时轮询。点击「检查更新」可查看结果或失败提示，若启动检查尚未完成则复用该请求。

更新检查优先读取 https://scmainer.top/sc-hub/latest.json ，清单响应缓存设为 5 分钟。清单给出 GitHub 和 CNB 的下载入口，国内推荐 CNB。清单不可用时会查询 GitHub 的稳定发行版，再用 CNB 公开下载地址的 HEAD 响应确认镜像；GitHub API 不可用时会尝试公开发行页。未确认 Windows x64 ZIP 的下载入口置灰，点击后打开对应发行页，程序不会自动安装。正式构建从编译时的 `RELEASE_TAG` 读取版本号，例如 `sc-hub-v0.4.1`，未设置时显示开发版。

Windows Release 构建双击时不显示常驻控制台。通过 `cargo run` 调试时保留控制台日志，可按 Ctrl+C 退出。自动化验证时可设置 `SC_HUB_NO_UI=1` 跳过原生窗口。

## 服务器调试信息

控制面顶部的「显示调试信息」默认关闭，开关自动保存并即时同步至飞船和步行页。请在游戏内开启 Game Telemetry Debug Info，或在游戏控制台输入 `server.game.telemetry.debug.displayinfo 1`。右上角显示根据 Shard ID 推断的区服、服务器上报的 FPS 和卡顿帧数（非累计）。回放使用录制中的原始数据。无调试数据或处于 `local_shard` 时隐藏。

## 本机控制面与局域网展示页

启动后有两个互相隔离的页面入口：

- 本机控制面：只监听本机回环地址，默认 `http://127.0.0.1:21818`。用于输入游戏遥测口令、连接实时或模拟数据、录制、上传录制文件、回放以及调整连接配置。
- 飞船 / 步行展示页：默认局域网监听 `0.0.0.0:21919`。这个页面只保留 RSI / Aegis / Gatac / Kruger / Anvil / Origin / Drake / Argo / MISC / Mirai / Crusader 飞船与步行界面和状态展示，不包含录制、回放管理入口。平板浏览器可点击右上角全屏按钮隐藏地址栏和标签页。展示页会尝试保持屏幕常亮；局域网 `http://` 下若浏览器不提供 Wake Lock，会使用覆盖视口的低透明度循环视频兜底，iPad / iPhone 需要先触摸或按键一次启动静音音轨。控制面顶部的「SDR 广色域」开关会持久化 display-p3 色彩增强设置，关闭时使用标准 sRGB，切换后刷新展示页生效。

### 手机和平板访问

让手机和电脑接入同一个可信局域网，扫描控制面上的「固定地址」二维码，默认打开 `http://sc-hub.local:21919/`。iPhone 可直接在 Safari 打开展示页，选择「分享 → 添加到主屏幕」，如有「作为 Web App 打开」选项请开启。之后从主屏幕图标进入。独立窗口和地址栏表现取决于系统与浏览器。

展示页监听成功后，sc-hub 会在自动检测到的 IPv4 网卡上通过 mDNS 发布展示页。IP 变化时会重新发布。同网有重名设备时以控制面实际显示的名称为准，例如 `sc-hub-2.local`。修改展示端口或主机名变化后需重新添加快捷方式。

若固定地址无法解析，请扫「局域网地址」直连。手动配置的局域网地址只覆盖直连入口。两种方式都失败时检查防火墙、访客网络和设备隔离。mDNS 使用 UDP 5353，展示页使用配置的 TCP 端口。二维码在本机生成，控制面不通过 mDNS 发布。

### 遥测与设置

选择控制面「游戏遥测」中的「使用模拟源」即可连接官方 SDK 模拟遥测，无需启动参数。「交互 Demo」则是浏览器本地交互演示，切换会断开遥测并停止录制或回放，每台设备独立模拟，不向游戏发送指令。单个展示页仍可用 `?demo=1` 独立预览，不受控制面切换影响。

Mirai 预览页 `/?demo=1&theme=mirai&boot=1` 使用守护者 MX 演示未来仪表与 8 秒开机动画，随后用 1.4 秒进入仪表界面。

MISC 预览页 `/?demo=1&theme=misc&boot=1` 使用勘探者演示武藏仪表与 8 秒徽标装配动画，随后用 1.4 秒进入仪表界面。

Aegis 预览页 `/?demo=1&theme=aegis&boot=1` 播放磁力护盾开机动画。战术拦截已存入[动画备选稿](archive/README.md)。

Gatac 预览页 `/?demo=1&theme=gatac&boot=1` 播放悬浮三角重力仪开机动画。

控制面「连接与端口设置」可调整展示端口、局域网地址、游戏遥测地址与端口、SC Pad TCP 开关与端口、USB 串口与波特率。点击「保存并应用」后设置立即生效并写入 JSON 配置；展示页和 Pad 监听会动态重绑，无需退出程序。控制面自身端口属于启动入口，通过 `--control-port` 指定。

实时模式在控制面输入游戏内设置的遥测口令并点击「连接实时」。首次收到实时遥测帧后，服务会将口令以**明文**写入当前用户的 JSON 配置文件（字段 `passphrase`）。Windows 默认使用 `%APPDATA%\sc-hub\config.json`，macOS 使用 `~/Library/Application Support/sc-hub/config.json`，Linux 使用 `$XDG_CONFIG_HOME/sc-hub/config.json` 或 `~/.config/sc-hub/config.json`。可用环境变量 `SC_HUB_CONFIG` 指定文件路径。请勿分享配置文件。

启动时如已保存口令会自动连接配置的遥测地址。控制面留空可复用已存口令，输入新口令并收到实时帧后会替换旧值。“清除已存口令”不影响当前连接。模拟源和回放不会写入口令。配置文件同时保存展示端口、展示地址、遥测地址与端口、Pad TCP/串口/波特率以及录制默认目录和单片大小。

控制面里的 `SC Pad 观察台` 位于控制端口下的 `/observer/`，展示当前 SDK 可提供的全部解码字段。观察台和管理接口不会在展示页开放；展示页仍保留原有的飞船控制按钮与快捷键能力，用于在局域网设备上操作飞船。

采集器仍以游戏遥测流的约 20Hz 接收数据，先在宿主机归一化并比较展示状态。网页连上时收到一份完整快照，之后只接收变化补丁，实时和模拟模式通常随新帧推送（约 20 Hz），与回放共用 40ms 的最小推送间隔，间隔内的变化合并到最新状态，另外每 5 秒发送一次连接心跳。相同帧不会重复推送。

展示页按顺序合并补丁，每个浏览器动画帧只刷新当前页面有变化的仪表区。服务端为每个 SSE 订阅保留最近 8 条事件。订阅落后超出容量时，服务端跳过积压事件，重新发送最新快照和对应页面可见的运行状态。已经写入网络缓冲区的数据仍会按序送达。

### Bark 手机通知

在本机控制面「消息通知」中粘贴从 iPhone 的 Bark 复制的推送链接（如 `https://api.day.app/设备密钥`）。可先点「发送测试通知」，再开启「启用 Bark 手机通知」和「量子航行即将抵达」，点击「保存并应用」。测试会向填写的地址发送一条消息，留空则使用已存地址。测试不会保存修改。勾选清除地址后需保存才能生效。

自动提醒默认关闭。开启后，SC-Hub 在后台根据实时遥测的预计剩余秒数判断，默认提前 20 秒提醒，忽略首次有效倒计时不超过 30 秒的航程。短途过滤设为 0 可关闭过滤。如果提前量大于航程剩余时间，符合条件时会立即提醒。每段航程最多尝试推送一次，缺少地名时仅提示即将退出量子航行，无有效倒计时则不推送。网络和手机通知设置会影响实际送达时间。模拟源、Demo 和回放不会触发自动提醒。

推送链接中的设备密钥以明文保存在本机配置文件的 `notifications` 字段，请勿分享配置文件。SC-Hub 直接向所填服务的 `/push` 发送设备密钥和通知内容（可能包含游戏内目的地），不发送遥测口令、玩家 ID 或完整遥测。支持 HTTPS 的 Bark 服务和本机回环 HTTP 服务。

## 发布二进制

控制面、观察台、飞船 / 步行展示页、主题样式、Logo、SharedIcons、Three.js 和过场动画脚本均通过 `include_str!` / `include_bytes!` 在编译时嵌入可执行文件。发布包运行时不依赖源码目录里的 `web/`、`control/` 或 `observer/`。

在仓库根目录构建 Release：

```bash
cargo build --release --locked --manifest-path sc-hub/Cargo.toml
```

产物位于 `sc-hub/target/release/sc-hub`，Windows 上为 `sc-hub\target\release\sc-hub.exe`。前端资源修改后必须重新编译二进制。正式 Windows 包建议在 Windows 机器或 Windows CI 上构建，macOS 默认产物不是 Windows EXE。

原生窗口使用内嵌的 `icons/sc-hub.png`。构建 Windows 目标时，`build.rs` 还会把多尺寸的 `icons/sc-hub.ico` 写入 EXE，发布时无需另带图标文件。只有修改图标源文件后，才需要在 `sc-hub/` 下用 librsvg 和 ImageMagick 重新生成并一同提交这两个文件。

```sh
rsvg-convert icons/sc-hub.svg -o icons/sc-hub.png
magick icons/sc-hub.png -define icon:auto-resize=256,128,64,48,32,24,16 icons/sc-hub.ico
```

程序不带参数时启动控制面、原生小窗口和已启用的服务，Windows 可直接双击 `sc-hub.exe`，不会弹出黑框。发布包只需要可执行文件；录制文件默认写入启动目录下的 `recordings/`，口令和服务配置保存在当前用户的 sc-hub 配置目录中。

仓库提供 `.github/workflows/release-sc-hub.yml` 自动发布 Windows 包。可以在 GitHub 的 **Actions → Release sc-hub → Run workflow** 中输入版本 tag（例如 `sc-hub-v0.1.0`）运行，也可以推送同名 tag 触发：

```bash
git tag sc-hub-v0.1.0
git push origin sc-hub-v0.1.0
```

工作流会运行 Rust 测试和锁定 Release 构建，把 `sc-hub.exe` 和本说明压缩为带版本号的 `sc-hub-v0.1.0-windows-x64.zip`，上传为 Actions artifact，并创建或更新对应 GitHub Release。发布说明只统计 `sc-hub/` 目录下的提交；再次运行同一 tag 会同步刷新 Release 说明。手动运行必须从 `main` 分支启动。

### 同步到 CNB 发行版

GitHub 发布成功后，`sync-cnb-release` 会下载已发布的 Windows ZIP，核对文件大小及 GitHub 提供的 SHA-256，再把对应 Git Tag、标题、更新说明、预发布标记和同一份 ZIP 同步到 [CNB 发行版](https://cnb.cool/latsummer/SC_pad/-/releases)。GitHub 只编译一次，CNB 负责国内下载，分支镜像仍由独立工作流负责。

- 复用 GitHub Actions 仓库密钥 `CNB_TOKEN`。令牌需有目标仓库的 `repo-code:rw` 权限，用于推送 Tag、读写发行版和生成上传地址。GitHub 的密钥不会写入仓库、日志或下载链接。
- 单独补发时，从 `main` 运行 **Actions → Release sc-hub → Run workflow**，填写已有版本（例如 `sc-hub-v0.4.2`），勾选 **Only sync an existing GitHub Release to CNB**。这会跳过构建，保留 GitHub 上的发行版。也可以在失败的运行中只重试失败任务。
- 上传使用 120 秒连接和写入超时，其他请求为 10 秒连接、30 秒读取。遇到网络异常、HTTP 408、429 或 5xx 时，等待 2、4、8 秒，最多重试 3 次。每次重试前重新查询发行版；同名附件的大小和 SHA-256 已与目标一致就直接完成，不重复写入。
- 相同内容的 ZIP 会跳过上传。同名 ZIP 内容改变时使用 CNB 的附件覆盖选项上传，再读取发行版元数据核对大小和 SHA-256。同步失败会标红该任务，已发布的 GitHub 版本仍可下载；矿站仅在 CNB 公开下载地址返回的大小匹配时启用镜像入口。

## 录制、上传与回放

控制面的“录制”区可以直接指定保存目录、文件名和单片大小。单片大小限制为 50–80 MB，默认 64 MB；写入下一条会超过上限时自动切分，例如 `flight.jsonl`、`flight.part0002.jsonl`。录制文件写在指定目录，每行是原始遥测 JSONL，包含 `protobuf_base64` 和 `received_at_unix_ms`。动作 allowlist 变化也会写入同一个 JSONL，记录类型为 `triggerable_actions`。

开始录制成功后，保存目录和单片大小会写回配置文件，作为下次启动的默认值。

浏览器不能直接读取本机任意路径，所以控制面的“录制回放”提供“上传文件”按钮：一次可选择一个或多个原始 `.jsonl` 分段，上传到当前“保存目录”，完成后自动刷新并选中文件。单个上传文件上限 128 MB，目录中已有同名文件时会拒绝覆盖。需要上传的是采集器生成的原始录制（例如 `live2.jsonl`），不是展开后的 `live2.decoded.jsonl`。

同目录下同名的连续分片按编号合为一条录制，列表显示总大小和分片数。上传顺序不限。发现缺片时，连续的各组分别标注“缺片”，可独立播放。分片起始时间早于上一片结尾时会提示错误。合并只发生在内存中，原文件保持不变，长录制的内存占用随总帧数增加。

默认按“主要阶段”跳转，包括上座、起飞、量子航行开始和结束、着陆与离座。选择“全部事件”可查看仪表接通、扫描与导弹模式、预热和校准等细节。进度条和阶段索引贯穿全部连续分片。

在控制面选中录制后可载入回放。回放支持播放 / 暂停、拖动进度到任意帧、0.5x–32x 倍速，以及按自动识别的阶段跳转（上座、离座、起落架、舱门、量子预热 / 校准 / 航行 / 冷却、飞行模式等）。播放到末尾会显示“重播”，从第一帧重新开始。载入回放会断开当前遥测并停止录制，退出回放后需要重新连接遥测源或模拟源。

## SC PAD 终端服务

桌面模拟器使用本地 TCP 终端协议。在控制面「连接与端口设置」的「SC Pad · TCP」中启用并保存后，终端服务默认监听 `127.0.0.1:3950`，只接收本机回环连接；端口可随时修改并动态重绑。

真机终端通过板载原生 USB 的 CDC 串口使用同一套帧协议。在「SC Pad · USB 串口」中扫描或填写串口、设置波特率（默认 `921600`）并启用后即可连接，可随时停用或换端口。Windows 下使用原生 USB 复合设备枚举出的 `COMx` 实际值，macOS 使用 `/dev/cu.usbmodem…` 等路径。串口拔出或设备重启时控制端会自动重新打开端口，设备超过 1.5 秒没有收到状态帧会回到 `OFFLINE`。

控制端约每 50ms 刷新终端状态，终端展示所需字段变化时立即推送完整状态帧，空闲时每 500ms 发送一次心跳帧。接收终端发回的逻辑动作后由独立工作队列顺序交给官方动作通道执行，等待动作 RPC 不会阻塞状态推送。帧头包含协议版本、帧类型、负载长度、序号和 CRC16；状态负载使用 TLV 字段。模拟器终端实现见 `simulator/terminal_client.cpp`，ESP32 实现见 `src/sc_pad_terminal_transport.cpp`，共用协议编解码在 `src/sc_pad_terminal_protocol.cpp`。

真机固件通过同一原生 USB 复合设备上的 HID 键盘发送导弹（`Ctrl+G`）、定速巡航（左 `Alt+C`）和量子（长按默认绑定 `B` 1.5 秒）三个按键，并把动作帧保留给控制端记录日志。串口控制端看到这类动作会打印 `handled by device native USB HID`，不会再次执行官方动作或 Windows 注入。终端综合 `actor.state.operator_mode` 和 `vehicle.quantum_travel.state` 显示量子卡片，处于 `QUANTUM_NAVIGATION` 且驱动为 `IDLE` 时显示 `READY` 并高亮；真实量子跃迁仍需要游戏内先选择目的地。

`sc-5.0.4` 动作表中的 `v_set_quantum_mode` 和 `v_toggle_qdrive_engagement` 可能返回 `Ok` 但游戏内不产生实际变化，因此真机量子按钮改为硬件 HID。桌面模拟器通过 TCP 连接时没有板载 HID，Windows 控制端仍会对导弹和定速巡航尝试 `SendInput`，量子继续走官方动作；mock 模式或未连接游戏时不会向桌面发送按键。按钮状态仍只看遥测：导弹以 `operator_mode == "MISSILE"` 为准，定速巡航以 `vehicle.flight.settings.ifcs_cruise_mode` 为准。非 Windows 构建只记录键盘模拟不可用，不执行注入。

`suggested_view` 按 `actor.state.locomotion` 计算：`SEATED` 显示飞船页，`ON_FOOT` / `EVA` 显示行走页，即使遥测里残留了上一艘飞船的 `vehicle` 字段也不会误判。终端在建议页面真正变化或重新连上实时数据时自动切页，手动点击顶部 `SHIP` / `WALK` 后，在当前状态未变化前不会被强行改回。
