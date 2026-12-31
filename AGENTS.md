# 仓库工作指南

## 范围与入口

本仓库包含几个独立项目，先确认任务涉及哪一部分：

- `src/`、`boards/`、`platformio.ini`：ESP32-S3 星际公民触摸控制面板。先读根目录 `README.md`。
- `simulator/`：共用固件 UI 的桌面模拟器。遵循该目录的 `AGENTS.md`。
- `scminer-local/`：矿物导航台，独立的纯静态网站/PWA。先读该目录的 `README.md` 和 `AGENTS.md`。
- `sc-hub/`：官方遥测采集、本机控制面、录制回放、SC Pad 终端服务及飞船/步行展示页。先读该目录的 `README.md`。
- `tools/`：静态站点数据处理与图形生成工具。遵循该目录的 `AGENTS.md`。
- `erkul-calculator-zh.user.js`：独立的 Erkul 浏览器翻译脚本，不是矿物站点资源。

根目录 Makefile 用于矿物数据同步与蓝图构建；`scminer-local/Makefile` 用于网站部署。执行命令前确认工作目录。

## 修改与验证

- 保留已有用户改动，提交前检查 `git status` 和差异，不加入缓存、构建产物或凭据。
- 固件改动使用 `pio run` 验证；UI 改动可先用桌面模拟器检查。真实触摸、LCD、串口链路和内存表现需要开发板验证。
- `src/sc_pad_terminal_ui.cpp` 是固件与模拟器共用的新版终端界面，状态由控制端遥测驱动；`src/sc_pad_terminal_protocol.*` 定义两端帧格式。真机的主线通信和特殊按键共用单一原生 USB 复合设备：`src/sc_pad_terminal_transport.*` 注册 CDC 串口，`src/sc_pad_native_hid.*` 注册 HID 键盘并启动 TinyUSB；不再使用 `USB TO UART`。旧版 `src/sc_pad_ui.cpp` 与 `src/sc_pad_keymap.cpp` 仅保留作历史实现，当前固件入口不再调用。
- `lib/` 包含第三方库与驱动，避免为了业务改动批量修改或格式化这些文件。
- Erkul 脚本保持 userscript 元信息和启停功能；其既有约定是翻译界面，保留飞船、装备、厂商专名。调整翻译后检查动态界面、输入与链接是否正常，必要时更新 `@version`。
- 检查与改动相关的功能和 `git diff --check`，不为文档或简单样式改动添加重复实现的测试。
- 部署、提交、推送及创建 PR/MR 按用户当前授权执行。GitHub 远程使用 GitHub PR 流程；不要套用其他仓库的 CNB Issue、changeset 或版本发布约定。
- Git 提交标题和正文统一使用中文。SC-Hub 更新日志直接引用涉及 `sc-hub/` 的非合并提交标题，因此标题应简明说明用户能感知的变化。
- 分支命名使用常见前缀：`feat/`、`fix/`、`docs/`、`refactor/`、`chore/` 等；不要使用 `codex/` 之类的工具或代理前缀。
