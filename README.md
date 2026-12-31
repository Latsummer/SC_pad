# SC Pad

《星际公民》辅助工具集。用平板连接飞船控制台，用手机查矿点、规划货运路线。

[SC-Hub 主页](https://scmainer.top/sc-hub/) · [星航助手](https://scmainer.top/) · [English](README.en.md)

## SC-Hub

SC-Hub 通过官方 SDK 读取游戏遥测。飞船页显示护盾、飞行数据和量子航行状态，步行页显示合约进度、体征和环境。支持录制回放，也可以通过 Bark 在量子航行即将抵达时收到手机提醒。

1. 从 [SC-Hub 主页](https://scmainer.top/sc-hub/) 下载 Windows 版，解压后运行 `sc-hub.exe`。
2. 打开控制面板，输入游戏内设置的遥测口令，点击「连接实时」。没有启动游戏时，可选「交互 Demo」预览。
3. 将平板和电脑接入同一可信局域网，用平板扫描控制面上的二维码。

从源码运行需安装 Rust 1.88 或更新版本和 `protoc`。在仓库根目录执行 `cargo run --locked --manifest-path sc-hub/Cargo.toml`。更多信息见 [SC-Hub 使用与构建说明](sc-hub/README.md)和[网页控制台说明](sc-hub/web/README.md)。

## 其他工具

- [星航助手](scminer-local/README.md)提供矿物、蓝图、任务和货运查询，支持离线使用。
- [SC Monitor](sc-monitor/README.md) 在 Windows 上记录游戏性能数据并标记掉帧时刻。
- [Erkul 中文脚本](erkul-calculator-zh.user.js)为配装计算器提供中文界面。

## 旧版硬件

新版 SC-Hub 不再连接微雪控制板和桌面模拟器。如需使用，请从 [备份分支 archive/waveshare-pad](https://github.com/Latsummer/SC_pad/tree/archive/waveshare-pad) 取回配套固件、模拟器和控制端。可在仓库根目录执行以下命令单独检出。

```sh
git fetch origin archive/waveshare-pad
git worktree add --detach ../sc-pad-legacy FETCH_HEAD
```

## GitHub → CNB 分支同步

GitHub 的 `main` 是开发主线，所有 GitHub 分支都会单向镜像到
[CNB 仓库](https://cnb.cool/latsummer/SC_pad)的同名分支。
工作流 `.github/workflows/sync-cnb.yml` 在任意分支有新提交时自动运行，也可在
Actions 的 **Sync branches to CNB** 中手动运行，一次同步全部分支。

首次启用：

1. 在 CNB 创建访问令牌，授予目标仓库所需的 `repo-code:rw` 权限。
2. 在 GitHub 仓库 **Settings → Secrets and variables → Actions** 新增
   Repository secret，名称为 `CNB_TOKEN`，值为该令牌。不要写入仓库或日志。
3. 任意分支推送或手动运行工作流后，确认 CNB 已生成对应分支。
4. 确认 CNB 仓库的默认分支为 `main`；如 `main` 有保护规则，需允许同步凭据推送。

目标地址固定为 `https://cnb.cool/latsummer/SC_pad.git`。
同步会强制覆盖 CNB 上同名的所有分支，请始终在 GitHub 开发。CNB 独有的分支提交不会保留，
GitHub 已删除的分支也会从 CNB 清理。分支同步不包括标签、Issue、PR、Wiki 或仓库设置。
正式发布的标签和 Windows 安装包由 SC Hub 发布工作流单独同步。

## PR 检查与矿物站部署

`PR checks` 在提交或更新目标为 `main` 的 PR 时运行，也支持手动触发。
它检查 Python/JavaScript 语法、蓝图和材料数量、未解析条目、槽位翻译，
并在临时目录重建发布数据，确认生成文件与提交内容一致；不访问数据来源网站。
本地可运行 `python3 tools/check_scminer_site.py` 复现数据检查。
此工作流不包含真实浏览器交互测试。

`Deploy mining site` 在 `main` 的 `scminer-local/dist/`、站点 Makefile、
部署工作流或数据检查脚本有变更时自动部署。纯文档、SC-Hub 应用和 Erkul 脚本改动
不会触发部署。也可在 Actions 中选择此工作流，点击 **Run workflow** 并选择
`main`；部署始终检出运行时最新的 `main`，不允许从其他分支发布正式站点。

需要在 Repository secrets 添加 `EDGEONE_API_TOKEN`（EdgeOne 控制台创建的
API Token）；缺少该 Secret 时部署会失败并提示配置。CLI 固定为已在本机
验证的 `edgeone@1.6.40`，目标为 `scminer`、`overseas`、正式环境。
部署前检查生成数据一致性，正式部署任务串行执行。

如果希望仅手动部署，从 `.github/workflows/deploy-edgeone.yml` 的 `on` 中移除
`push` 配置，保留 `workflow_dispatch` 即可。
