# SC Pad

基于微雪 ESP32-S3-Touch-LCD-7B 的《星际公民》触摸控制面板。

## 当前里程碑

当前固件与桌面模拟器共用新版终端界面，真机链路为：

```text
                        官方遥测/动作通道 -> 游戏
                                ^
                                |
GT911 触摸屏 -> ESP32-S3 LVGL 终端界面 <- 原生 USB CDC 串口 -> PC 控制端
                         ^
                         +-- 同一原生 USB 口：HID 键盘 -> 游戏
```

界面包含飞船状态、告警灯、操作模式和行走状态页面，状态全部来自控制端推送的遥测，界面高亮不代表本地猜测。页面会按遥测的坐席/步行状态自动切换飞船页和行走页。英文与数字使用 JetBrains Mono，中文使用嵌入式 Noto Sans SC 16px 字库，动态中文通过字体回退显示。普通按钮由控制端交给游戏官方动作通道；导弹模式、定速巡航和量子按键由同一原生 USB 口上的 HID 键盘发送，避免 Windows 软件注入被游戏忽略。

## 开发环境

- Visual Studio Code
- PlatformIO Core 6.1.19 或更新版本
- pioarduino `platform-espressif32` stable
- Arduino-ESP32 3.3.11
- LVGL 8

## 编译与烧录

当前固件把板载原生 `USB` 口枚举成一个复合设备，里面同时有 CDC 串口和 HID 键盘。只连接原生 `USB` Type-C 口即可，不需要连接 `USB TO UART`，也不需要插两根线。UART 选择开关只影响 `USB TO UART` 桥接器，使用原生 USB 时不用拨动。

准备一根支持数据传输的 USB 线，连接开发板的原生 `USB` Type-C 口。如果板子还在运行旧的 UART/HID-only 固件，或 PlatformIO 无法自动复位，先让板子进入下载模式：

1. 断开原生 `USB` 线。
2. 按住开发板 `BOOT` 键，再插上原生 `USB` 线。
3. 松开 `BOOT` 键，在设备管理器确认出现了下载端口。
4. 烧录完成且进度到 100% 后，按一次 `RESET` 键运行新固件。

Windows 用 `pio device list` 或设备管理器确认实际端口，然后构建和烧录：

```powershell
pio run
pio run --target upload
```

`platformio.ini` 里的 `COM8` 只是本机配置示例。原生 USB 在不同电脑上通常分配不同的 `COMx`；下面的 `--upload-port` 会覆盖配置，无需先改 `platformio.ini`：

```powershell
pio run
pio run --target upload --upload-port COM实际端口
```

烧录后保持数据线连接在原生 `USB` 接口并重启。Windows 会把同一个物理设备识别为一个 CDC 串口和一个 HID 键盘：串口用于终端控制端，键盘供游戏接收导弹、定速巡航和量子按键。控制端仍使用原来的 `--terminal-serial COMx` 命令和 `921600` 配置；原生 USB CDC 的实际吞吐由 USB 决定，不需要改成 UART 口。

单线复合 USB 固件已经完成编译和本机符号检查，确认同时编入 `USBCDC` 与 `USBHIDKeyboard`。Windows 枚举、串口往返、游戏内按键和长时间稳定性仍需在真机上验收。

先用官方模拟遥测验证真机屏幕、触摸和串口往返（Windows 示例，端口按实际修改）：

```powershell
cargo run --locked --manifest-path sc-hub\Cargo.toml -- --mock --terminal-serial COM8
```

设备启动时显示 `OFFLINE`，收到控制端状态后变为 `MOCK DATA`。`--mock` 只有官方模拟字段，飞船状态很多会显示 `--`，用于确认文字、布局、触摸和链路。接真实游戏时设置 `SC_TELEMETRY_PASSPHRASE` 后去掉 `--mock`：

```powershell
$env:SC_TELEMETRY_PASSPHRASE = "游戏里显示的口令"
cargo run --locked --manifest-path sc-hub\Cargo.toml -- --terminal-serial COM8
```

连接成功后设备显示 `LIVE`。macOS 把 `COM8` 换成 `/dev/cu.*`，控制端默认使用 `921600`，可用 `--terminal-baud RATE` 修改。

Windows 上从拉取代码、烧录、mock 验证、接入真实游戏到常见问题排查的完整步骤，见 [docs/windows-real-device-testing.md](docs/windows-real-device-testing.md)。

## 桌面模拟器

桌面模拟器现在运行新的终端原型界面 `src/sc_pad_terminal_ui.cpp`，采用“PC 控制端 + 终端 UI”结构：控制端读取遥测并处理游戏动作，模拟器通过本地 TCP 协议接收状态和发回按钮动作。设置 `SC_PAD_SIM_DEMO=1` 可直接查看完整演示数据；连接控制端时先运行遥测工具的 `--terminal` 模式。模拟器没有板载 HID，TCP 联调时导弹和定速巡航仍由 Windows 控制端尝试注入，模拟器本身不会发送键盘输入。

Windows：

```text
simulator\run.cmd
```

macOS 首次安装依赖后运行：

```bash
xcode-select --install
brew install cmake sdl2
bash simulator/run.sh
```

Windows 使用原生 Win32 后端，macOS 使用 SDL2。LCD 实际色彩、触摸校准、性能和串口通信仍需在开发板上确认。详细说明见 `simulator/README.md`。

## 项目结构

```text
boards/                       微雪开发板的 PlatformIO 板卡定义
lib/                          LCD、GT911、IO 扩展器和 LVGL 相关驱动
src/main.cpp                  ESP32 硬件入口与新版终端界面
src/sc_pad_terminal_ui.cpp    新版终端界面（固件与模拟器共用）
src/sc_pad_terminal_protocol.* 控制端与终端之间的帧协议与状态解码
src/sc_pad_terminal_transport.* ESP32 原生 USB CDC 串口终端传输
src/sc_pad_native_hid.*       同一原生 USB 设备上的 HID 按键（导弹、巡航、量子）
src/sc_pad_ui.cpp             旧版界面（当前固件未调用）
src/sc_pad_font_source_*.c    精简中文字体
simulator/                    Windows/macOS 桌面模拟器
sc-hub/                       遥测采集、控制面、回放与飞船/步行展示页
platformio.ini                PlatformIO 构建配置
```

## 硬件注意事项

ESP32-S3 的 GPIO19/20 在该开发板上由 USB 和 CAN 共用。当前程序通过 IO 扩展器选择 USB，因此运行本示例时不能同时使用板载 CAN。

## GitHub → Gitee 分支同步

GitHub 的 `main` 是开发主线，所有 GitHub 分支都会单向镜像到 Gitee 同名分支。
工作流 `.github/workflows/sync-gitee.yml` 在任意分支有新提交时自动运行，也可在
Actions 的 **Sync branches to Gitee** 中手动运行，一次同步全部分支。

首次启用：

1. 在 Gitee 创建属于 `latsummer`、具备目标仓库 Git 推送权限的个人访问 Token。
2. 在 GitHub 仓库 **Settings → Secrets and variables → Actions** 新增
   Repository secret，名称为 `GITEE_TOKEN`，值为该 Token。不要写入仓库或日志。
3. 任意分支推送或手动运行工作流后，确认 Gitee 已生成对应分支。
4. 在 Gitee 仓库设置中将默认分支由 `master` 改为 `main`。不再需要的旧
   `master` 可随后手动删除；如 `main` 有保护规则，需允许同步凭据推送。

目标地址固定为 `https://gitee.com/latsummer/sc_pad.git`，无需修改两边仓库名。
同步会强制覆盖 Gitee 上同名的所有分支，请始终在 GitHub 开发。Gitee 独有提交不会保留，
Gitee 上存在但 GitHub 已删除的分支也会被清理。
当前同步所有分支的 Git 历史，不同步标签、Issue、PR、Wiki 或仓库设置。

## PR 检查与矿物站部署

`PR checks` 在提交或更新目标为 `main` 的 PR 时运行，也支持手动触发。
它检查 Python/JavaScript 语法、蓝图和材料数量、未解析条目、槽位翻译，
并在临时目录重建发布数据，确认生成文件与提交内容一致；不访问数据来源网站。
本地可运行 `python3 tools/check_scminer_site.py` 复现数据检查。
此工作流不包含固件编译或真实浏览器交互测试。

`Deploy mining site` 在 `main` 的 `scminer-local/dist/`、站点 Makefile、
部署工作流或数据检查脚本有变更时自动部署。纯文档、固件和 Erkul 脚本改动
不会触发部署。也可在 Actions 中选择此工作流，点击 **Run workflow** 并选择
`main`；部署始终检出运行时最新的 `main`，不允许从其他分支发布正式站点。

需要在 Repository secrets 添加 `EDGEONE_API_TOKEN`（EdgeOne 控制台创建的
API Token）；缺少该 Secret 时部署会失败并提示配置。CLI 固定为已在本机
验证的 `edgeone@1.6.40`，目标为 `scminer`、`overseas`、正式环境。
部署前检查生成数据一致性，正式部署任务串行执行。

如果希望仅手动部署，从 `.github/workflows/deploy-edgeone.yml` 的 `on` 中移除
`push` 配置，保留 `workflow_dispatch` 即可。
