# sc-hub 开发约定

本文件补充仓库根目录的 `AGENTS.md`。开始修改前先阅读根目录约定和 `sc-hub/README.md`。

## 模块边界

- `src/main.rs` 只负责进程启动、运行时创建、原生窗口切换和服务入口，不继续堆放业务逻辑。
- `src/hub.rs` 统一保存 `UiHub`、`ControlCommand` 和展示端/控制端事件通道。其他模块通过它共享状态。
- `src/service/` 负责运行状态协调。
  - `source.rs` 管理实时、模拟、Demo 和断连。
  - `replay.rs` 管理回放状态机。
  - `recording.rs` 管理录制生命周期。
  - `settings.rs` 管理配置更新和相关服务重绑。
  - `publish.rs` 管理快照、补丁、节流和心跳。
  - `transport.rs` 管理监听器、串口任务和浏览器启动。
- `src/server/` 负责 HTTP 表面。
  - `http.rs` 处理请求解析和响应。
  - `assets.rs` 管理内嵌静态资源路由。
  - `display.rs` 管理展示页主题首屏。
  - `control.rs` 管理本机控制接口。
  - `recordings.rs` 管理录制列表、上传和开始/停止。
  - `events.rs` 管理 SSE。
- `src/terminal/` 负责 SC Pad 终端。
  - `protocol.rs` 处理 CRC、帧头、动作解码和串口重同步。
  - `state.rs` 只负责遥测快照到终端 TLV 的映射。
  - `actions.rs` 负责游戏动作和快捷键分发。
  - `tcp.rs` 与 `serial.rs` 只处理各自传输。
- `src/telemetry/` 只负责 SDK 遥测到 JSON 的映射、事件和补丁。
- `src/replay/` 分离录制加载、分片识别和阶段检测。
- `src/service/legacy.rs` 是保留的旧实现。新功能不得继续接入，清理旧代码应单独进行。

新增能力优先放入已有职责模块。需要扩展独立能力时建立子模块，不要继续堆回单个大文件。尽量将纯搬移和逻辑修改拆开，便于评审。

## 实现要求

- 一个函数只完成一个明确职责。出现多个独立阶段、复杂借用或超过约一百行时，优先提取有业务含义的辅助函数或类型。
- 类型和函数保持最小可见性。跨子模块使用 `pub(super)`，只有真正对上级公开的入口才用 `pub`。
- 保持异步路径非阻塞。磁盘扫描、完整录制加载、串口读写等阻塞工作使用 `spawn_blocking` 或独立线程。
- 共享可变状态放入明确的状态类型或 `UiHub`，不要在模块之间复制全局状态。
- 用户可见错误保持现有中文文案风格。日志应说明动作和失败原因，不输出口令或敏感配置。
- 不随意增加依赖。标准库、`tokio`、`serde_json` 和现有 SDK 能满足时优先复用。SDK 固定在 `sc-5.0.4`，升级需要单独评估。

## 数据流与协议

- 展示页与控制面的接口隔离必须保留。控制接口使用 `Surface::Control` 限制，展示端不能获得配置、录制路径、口令或本机错误信息。
- 展示端运行状态必须经过 `UiHub::public_runtime` 过滤，不得把完整控制端 runtime 直接广播到展示端。
- 实时遥测先生成完整快照，再发布差异补丁。保留最小推送间隔、终端更新节流、SSE 积压恢复和心跳语义。
- 终端协议字段顺序、TLV 标签、动作编号和 CRC 属于跨端兼容内容。修改时必须同步检查固件与模拟器协议实现，并补协议测试。
- 新增前端资源或主题文件时，同时更新 `server/assets.rs` 和 `include_str!` / `include_bytes!` 路由。发布包不能依赖运行时源码目录。
- 录制格式保持 JSONL 和 `protobuf_base64` 原帧结构。上传文件名必须拒绝路径穿越，录制分片规则不能悄悄改变。

## 前端交互

- 目标设备以触摸屏为主。按钮的主要反馈放在 `:active` 和松开后的回弹，不依赖鼠标 hover。
- 厂商样式放在 `web/themes/`，用 `html[data-theme="…"][data-view="ship"]` 限定飞船页。共享 DOM 中的专属图标默认隐藏，切换厂商和步行页时检查有无残留。
- 保持展示页的大屏自适应和小屏布局。新增固定尺寸前先检查窄屏和常见平板分辨率。
- 修改 JavaScript 后执行 `node --check`，修改样式后检查至少一个实际页面或截图。

### 船厂主题与自动匹配

- 首屏由 `src/server/display.rs` 的 `initial_theme` 选择，`web/theme-init.js` 在首次绘制前处理预览和已保存的选择，随后由 `web/ship-presentation.js` 的 `sync` 和 `matchedTheme` 跟随遥测。遇到首屏闪错主题，按这个顺序排查。
- 新增船厂时对齐后端 `DISPLAY_THEMES`、前端 `valid`、`themes` 和 `web/index.html` 的主题菜单。前后端都要检查中英文 `manufacturer` 和 `class_name` 前缀。RSI 虽是 HTML 默认值，也要显式匹配，否则会落入随机分支。
- 验证自动匹配时使用无 `demo`、无 `theme` 参数的展示页和干净的浏览器上下文，配合遥测或回放。检查已知型号、未知型号连续多帧、手动选主题后换船。未知型号应沿用首屏随机结果，换船后重新匹配，允许随机抽到相同主题。
- 首屏通过字符串替换修改 HTML。改动根节点属性、标题或 `theme-init.js` 标签后，检查实际服务返回的 HTML 中 `data-theme`、`sc-theme-fallback` 和广色域标记是否按条件生效。

### 视觉与动画调试

#### 隔离预览，给用户保留默认端口

从仓库根目录执行。改样式、调动画优先用静态预览，不启动 Cargo。示例端口 18765、28891、28892 先用 `lsof -nP -iTCP:端口 -sTCP:LISTEN` 检查，占用时换空闲端口。不要占用 21818、21919，不要停用户的服务，也不要复用用户正在操作的网页。

```sh
preview=$(mktemp -d)
python3 -m http.server 18765 --bind 127.0.0.1 --directory sc-hub/web >"$preview/static.log" 2>&1 &
static_pid=$!
```

验证 Rust 首屏、资源嵌入或发布行为时，用独立构建目录、临时配置和两个不同的临时端口。只传 `--control-port` 仍会占用展示端口 21919。不要复制用户配置，避免自动连接游戏或串口。以下命令沿用上面的 `preview`，可在同一次调试中重复构建。

```sh
printf '%s\n' '{"display_port":28892,"pad_tcp_enabled":false,"pad_serial_enabled":false}' >"$preview/config.json"
cargo build --locked --manifest-path sc-hub/Cargo.toml --target-dir "$preview/target" &&
(
  cd "$preview" || exit 1
  SC_HUB_NO_UI=1 SC_HUB_CONFIG="$PWD/config.json" exec ./target/debug/sc-hub --control-port 28891
) >"$preview/hub.log" 2>&1
```

在独立终端前台运行上面的构建与服务，另一个终端检查日志和展示页 HTTP 响应，确认实例确实启动后再截图。服务端展示页监听所有网卡，`display_host` 只影响展示地址。需要仅本机访问时用静态预览。源码改动后重新构建并重启自己的预览实例。结束时用 Ctrl+C 停掉自己的前台服务，核实 PID 后用 `kill "$static_pid"` 停静态服务。不要按进程名批量结束。临时配置、构建目录和录屏原片均留在仓库外，交付后清理本次临时文件。

#### 截图、录屏和交付

- 用独立的 Playwright Chromium 上下文打开 `/?demo=1&theme=argo`，追加 `&boot=1` 重播开机动画。主题可换为 `rsi-mk2`、`aegis`、`gatac`、`origin`、`drake`。每组新建上下文，避免手选主题的本地缓存。检查浏览器控制台、资源响应和实际 WebGL 画面。自动匹配另按上节用无参数页面验证。
- 优先复用本机 Playwright、Chromium、FFmpeg 和 ImageMagick。临时脚本放在 `$preview`，通过 `NODE_PATH` 指向实际的 `node_modules`，不要把个人缓存路径写进项目。以下保存为 `$preview/capture.cjs`，用 `node "$preview/capture.cjs" http://127.0.0.1:18765 argo` 运行，验证内嵌版时改用 28892。录屏需要 Playwright 对应的 FFmpeg。只截图时可去掉录像选项和视频保存步骤。

```js
const { chromium } = require('playwright-core');
const [base, theme] = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  try {
    const viewport = { width: 1366, height: 900 };
    const context = await browser.newContext({
      viewport, hasTouch: true, reducedMotion: 'no-preference',
      recordVideo: { dir: __dirname, size: viewport },
    });
    const page = await context.newPage();
    page.on('pageerror', console.error);
    page.on('response', r => { if (r.status() >= 400) console.warn(r.status(), r.url()); });
    const video = page.video();
    const out = __dirname + '/' + theme;
    await page.goto(base + '/?demo=1&boot=1&theme=' + theme);
    await page.waitForFunction(t => document.documentElement.dataset.theme === t, theme);
    await page.waitForTimeout(10500); // 覆盖主片和最长的仪表接管，再检查末帧
    await page.screenshot({ path: out + '.png', fullPage: true });
    await page.locator('.shield-arcs').screenshot({ path: out + '-shield.png' });
    await context.close(); // 关闭后原片才写完
    await video.saveAs(out + '.webm');
  } finally { await browser.close(); }
})();
```

- 截图对比固定分辨率、船型、状态和裁切范围。等贴图加载、按钮动作完成后再截。检查 1366×900、1024×768 和手机横竖屏 844×390、390×844。手机长页面用 `fullPage`，局部用元素截图。点亮供能和控制键，切换“模拟受损”和“恢复正常”，检查文字溢出、触控区域、告警亮灭两帧。模拟尺寸不能代替真机性能验证。
- 动画录制前开启录像，按原片实际首帧和接管完成时间裁切。不要把页面加载时间算进动画，或固定截掉第 8 秒之后的仪表接管。检查入场、拼合、定格和仪表接管，随机效果多播几次。播放中切换主题和步行页，确认 `cancel()` 清理旧图层。
- 先看下方分镜，再按需要提高采样率定位首尾。示例中的 `start`、`duration` 按实测秒数设置。多个主题的局部截图可用 ImageMagick 拼成对照图，按实际文件数量调整行列。

```sh
ffmpeg -i "$preview/argo.webm" -vf 'fps=2,scale=300:-2,tile=4x7' -frames:v 1 "$preview/frames.jpg"
ffmpeg -ss "$start" -i "$preview/argo.webm" -t "$duration" -an -c:v libx264 -crf 16 -pix_fmt yuv420p -movflags +faststart "$preview/argo.mp4"
ffprobe -v error -show_entries format=duration "$preview/argo.mp4"
magick montage -set label '%t' "$preview"/*-shield.png -background '#101417' -fill white -tile 3x2 -geometry 520x420+4+5 "$preview/themes.png"
```

- 交付前实际查看成片和对照图。将要展示的文件复制到当前会话可长期访问的可视化目录，在回复中用 `![说明](/绝对路径/文件名)` 展示。界面优先给同尺寸前后对比，动画给 MP4 和关键帧，说明验证范围。不要仅给已停止的 localhost 链接。
- 护盾和船体读数由 `web/app.js` 的 Three.js 场景绘制。若改 CSS 后读数没动，检查 `sampleSegmentLayout`、`updateSceneHealthLabels` 和主题参数。切换主题时即使数值未变，也要让缓存的几何体按新主题重绘。告警灯沿用网格的 `--signal`，避免遥测刷新时重建灯或重启闪烁。
- 备选稿放在 `archive/intros/`，恢复方法写在 `archive/README.md`，不注册到发布资源。

## 安全与配置

- 口令只用于遥测连接和配置持久化，不得写入日志、URL、SSE 或展示端状态。
- 控制面只绑定回环地址。局域网展示页不得暴露录制管理、串口扫描或配置写入接口。
- 自动化验证使用临时 `SC_HUB_CONFIG` 和临时端口，避免覆盖用户配置与录制目录。
- 不提交 `target/`、录制文件、临时配置、截图产物或凭据。

## 验证

完成 Rust 改动后至少执行：

```sh
cargo fmt --manifest-path sc-hub/Cargo.toml -- --check
cargo test --locked --manifest-path sc-hub/Cargo.toml
git diff --check
```

- 服务、录制、回放或设置改动，使用 `SC_HUB_NO_UI=1`、临时配置和显式端口做一次启动冒烟测试。
- HTTP、SSE、主题首屏或终端编码改动，补充对应的针对性测试，不重复写只验证样式的测试。
- 前端资源修改后确认嵌入路由可访问，并重新构建二进制验证。

## 改动纪律

- 保留用户已有修改，不删除未跟踪的用户文件。
- 只做当前任务需要的变化，不顺手重构无关模块或批量格式化无关文件。
- 未经明确要求，不提交、不推送、不创建 PR，也不删除本地或远端分支。
- 提交前检查 `git status` 和实际差异，确认没有混入缓存、构建产物、录制或凭据。
