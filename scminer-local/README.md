# 星航助手 / 星际公民随身助手

一个无需后端的 Star Citizen 资源、制造蓝图和任务查询工具。发布内容位于
`dist/`，可作为静态网站或 PWA 部署。

## 当前功能

- 矿物中英文、别名搜索，以及多矿共同分布地点查询。
- 船采扫描值反查：按“单块特征值 × 同类岩石数量”列出精确或最近候选。
- 矿石价格、采矿属性，以及双向伴生矿关系。
- 制造蓝图模式：从矿物反查可制造蓝图；支持蓝图名称、多个矿物、制造大类、细分类型、槽位和尺寸筛选。
- 矿物详情和扫描结果可跳到同页的制造蓝图模式，并自动带入矿物条件：
  `index.html?mode=blueprints&material=<mineral-id>`。
- 矿物名称以“中文（英文）”展示；制造槽位只显示中文，英文原名仍作为稳定数据键保留。
- 任务档案：1996 个已采集任务的中英文名称搜索，星系／类型／发布方筛选、蓝图奖励／共享／合法快捷筛选、报酬与声望排序；查看描述、接取条件、战斗资料和单人声望次数估算。手机使用底部导航、筛选弹窗和全屏详情。
- 货运规划：当前位置与载货量可折叠成顶部摘要；合同按一对一、一对多、多对一选择录入结构，共用地点只填一次。合同录完后可比较先取齐再送与边取边送的估算距离，并选择路线；也可直接按选中的方式生成。支持每段货的 SCU 与箱型 `1/2/4/8/16/32` 明细。重复停靠同一地点默认关闭，需要回访时可在路线计算选项中开启。按停靠点生成可打勾的装卸清单，并自动保存本机进度；删空合同或货物后旧路线会立即清除。地点显示中文和英文原名，货物名使用游戏汉化的中文名称并支持自动补全。

## 制造成品与品质

蓝图列表已接入 1684 个带稳定配方 ID 的完整详情。点击“制造详情”查看成品参数、材料品质影响，以及最低／基础／增益中点／最高四组实际采集结果；无品质影响的配方显示固定属性。详情按需加载，手机可切换“成品属性”和“材料品质”。

材料槽位支持独立品质滑块与数字输入；匹配四组来源预设的规则用于实时估算，并显示“估算值”。手机在滑块下直接展示受影响的成品参数。规则不匹配的指标保留预设观察值，不参与预测。供电格数按阶梯规则展示，源页面带异常标记的规则保留提示。不要用矿石的采矿抗性、密度或扫描信号推导制造属性。

## 目录说明

| 路径 | 作用 |
| --- | --- |
| `dist/index.html` | 主页面，三个模式：矿物与分布、扫描值反查、制造蓝图。 |
| `dist/app.js` | 矿物、地点和扫描查询逻辑。 |
| `dist/blueprints.js` | 制造蓝图筛选与材料反查逻辑。 |
| `dist/freight.html` | 多合同货运路线规划与执行清单。 |
| `dist/freight-core.js` | 货运路线求解器，可独立在 Node 中测试。 |
| `dist/freight-data.js` | 浏览器使用的货运地点、系统与跳点数据。由构建脚本生成。 |
| `dist/app-data.js` | 浏览器使用的矿物数据与中英文名称。 |
| `dist/blueprints-data.js` | 浏览器使用的蓝图配方数据。由构建脚本生成。 |
| `data/scminer-data.json` | SCMINER 矿物数据的规范来源。 |
| `data/names.zh-CN.json` | 可维护的矿物与地点双语名称表。 |
| `data/scmdb-blueprints.json` | 从用户导出的 SCMDB 公开页面卡片解析出的蓝图数据。 |
| `data/blueprint-slots.zh-CN.json` | 制造槽位英文到中文的对照表。新增槽位必须在此补译。 |
| `data/freight-locations.json` | 货运地点规范数据，含坐标、系统、跳点和中英文名称。 |
| `data/freight-commodities.json` | 从 `global.ini` 提取的中文货物名目录。 |
| `imports/scmdb/` | 用户从 SCMDB 公开页面导出的原始快照。 |
| `imports/freight/` | Star Citizen Wiki 星图与地点坐标快照，用于离线重建货运地点表。 |
| `capture-tools/` | 蓝图与任务采集书签安装页，本机使用，不随网站部署。 |
| `tools/` | 数据同步、导入和浏览器数据构建脚本。 |

## 更新矿物数据

在仓库根目录执行：

```sh
make sync
```

该流程会先读取并遵守 `scminer.rocks/robots.txt`，以串行、限速方式读取
允许的公开页面及必要的第一方静态资源。它不会请求 `/api/`、登录、账号、
合约或指南路径。同步后会更新矿物数据、浏览器数据和 Service Worker 缓存版本。

如果同步遇到网络超时或连接被远端关闭，脚本会尝试使用系统 `curl` 继续请求（需要本机可用）。终端会显示当前请求地址；所有数据提取与构建成功后才会替换页面数据。

也可以直接使用 curl 请求，跳过 Python 网络连接：

```sh
python3 tools/sync_scminer_data.py --transport curl --timeout 180
```

单次请求默认允许等待 180 秒，可通过 `--timeout` 调整；curl 连接超时为 60 秒，失败最多重试两次，并使用 HTTP/1.1 和压缩传输以减少传输问题。

当前矿物基线来自 SCMINER 页面显示的游戏版本 `5.0.0-live.13468618`，快照更新时间为 `2026-12-19T09:31:45.283Z`：37 种矿物、54 张地点卡片、495 条数值分布和 260 条船采扫描记录。`Nyx I` 卡片的重力为 `TBC`，各矿只标为 `by ground`，没有数值丰度，因此不计入数值分布；保留该地点卡片，不推测丰度。卡片未列出的环境条件保留为空列表。价格取快照中的静态基础值，其来源说明由同步结果记录；它不是实时 UEX 查询。

## 更新制造蓝图

任务信息目前提供独立的试采助手：在仓库根目录执行 `make scmdb-missions-capture`，
打开 `capture-tools/missions.html`，按说明安装书签并手动浏览任务详情。
导出的 JSON 放入 `imports/scmdb/missions/`；最终基线已压缩归档，并由本地构建生成网站任务档案。
离线采集回归检查：`node tools/test_scmdb_missions_capture.cjs`（仓库根目录运行）。

书签安装页可以直接用浏览器打开本地 HTML，无需服务；也可在仓库根目录执行
`make scmdb-serve`，访问 `http://127.0.0.1:8766/missions.html`。
端口可用 `make scmdb-serve SCMDB_PORT=8767` 调整。保存书签后，采集发生在
SCMDB 页面，不依赖安装页或本机 HTTP 服务。当前尚未部署此安装页。

SCMDB 的 `robots.txt` 禁止抓取其 `/data/` 路径，因此蓝图数据采用**手动发起、
只记录已在公开页面渲染的卡片**的流程：

1. 执行 `make scmdb-capture`，打开 `capture-tools/blueprints.html`，按页面说明保存书签。
2. 在 SCMDB 的公开 Fabricator 页面手动启动书签，缓慢滚动至列表末尾并导出 JSON。
3. 将导出文件放入 `imports/scmdb/`。
4. 在仓库根目录执行：

   ```sh
   make blueprints-build
   ```

最后一步只读取本地导出：导入最新快照、验证每个槽位均有中文翻译，并生成
`dist/blueprints-data.js`、`dist/blueprint-index.js` 和
`dist/blueprint-locale.js`。它不会向 SCMDB 发起网络请求。

## 静态发布与离线缓存

`dist/` 是完整的发布目录。`manifest.webmanifest` 与 `sw.js` 提供 PWA 元数据
和离线缓存。通过 HTTP(S) 访问时 Service Worker 才会生效；直接打开本地
`index.html` 仍可使用查询功能，但浏览器通常不会启用离线缓存。

每次修改发布资源后，应更新 `dist/sw.js` 中的 `CACHE_NAME`，避免已安装的 PWA
继续读取旧资源。矿物同步会自动处理矿物数据变更；蓝图构建或界面改动后的缓存
版本需要一并更新。

## 接手时的检查清单

1. 执行对应的数据构建命令后，确认脚本没有报告缺少槽位翻译或未解析卡片。
2. 对矿物名称新增翻译时编辑 `data/names.zh-CN.json`，不要改稳定 ID。
3. 任何 SCMDB 新增槽位，先补 `data/blueprint-slots.zh-CN.json`，再重新构建。
4. 保持蓝图页“已选矿物”与“其他筛选条件”分离：重置筛选不能清除已选矿物。
5. 新增制造属性功能前，先取得能证明“物品、槽位、材料、品质、属性变化”的
   独立公开数据源；不要依据配方文本猜测数值。

## 蓝图名称翻译

导入使用本地社区翻译表 `data/scmdb-locale.zh-CN.json`，来源为
[SCMDB_zh_cn](https://github.com/Walkersifolia/SCMDB_zh_cn)，当前快照提交为
`bff507d0bedf34d5786b2f0664fa1eb0af6328af`、版本 `4.10.2-live.12881860`。
文件保留上游键与内容；游戏数据版权归 Cloud Imperium Games，翻译来源保留社区署名。
导入过程不请求网络，来源 URL、文件 SHA-256、版本记录在 `translation_report.locale`。

推荐导出英文页面：导入器保存原始 `name` 和 `name_en`，用唯一匹配的中文填充
`name_zh`，页面优先展示中文且支持中英文搜索。中文导出也兼容；只有唯一反向
匹配时才补英文，不猜测同名物品。未翻译或存在多个候选时保留英文，详情见
[中文翻译检查报告](data/scmdb-blueprints.translation-report.md)；程序用明细同时保存在
`data/scmdb-blueprints.json` 的 `translation_report.issues`。

`data/blueprint-name-overrides.zh-CN.json` 用于人工确认译名，按英文名配置
`zh`，可加 `type_group` 和 `size` 条件；不要仅凭同名地点或矿物翻译装备名称。
当前仅确认 Mercury 的 S3 冷却器译名；Zephyr 仍有歧义，保留英文。

更新社区翻译时，手动下载新的 LIVE JSON 覆盖本地表，更新 `scmdb_locale.py`
的 `SOURCE_URL` 至实际上游提交，核对其版本以及补充表版本，再重新导入快照并构建。
翻译版本需与本地矿物游戏版本相同；捕获文件没有游戏版本字段，仍需在导出页面
人工核对版本，不能把此校验当作快照版本证明。

```sh
python3 tools/import_scmdb_public_capture.py scminer-local/imports/scmdb/具体文件.json
python3 tools/build_blueprint_site_data.py
python3 tools/check_scminer_site.py
python3 tools/test_scmdb_locale.py
```

最后更新 `dist/sw.js` 的缓存版本。PR 检查会验证版本、译名和报告是否与本地表一致。

## 任务档案构建与数据边界

在仓库根目录执行 `make missions-build`，默认读取已归档的最终英文快照。
`tools/build_mission_site_data.py --capture 路径.json.gz` 可指定另一份本地 JSON 或 GZIP 快照，
`--previous 旧的scmdb-missions.json` 可生成新增、变化和缺失候选报告；缺失不等于确认移除。
不完整任务快照会拒绝构建，不覆盖已有目录。更新前保留旧版本规范目录及原始快照。

- `data/scmdb-missions.json`：规范任务目录，保留原始标识（含尾部空格），缺失数值为 null。
- `data/scmdb-missions.translation-report.json`：名称缺译／歧义报告。只选唯一匹配；若译名会丢失已经展开的地点／等级，保留英文。描述按去标签、统一换行后的最长精确匹配翻译，保留匹配键。
- `dist/missions/index.json`：轻量列表和搜索数据；`details-桶号-内容摘要.json`：32 个按需详情分片。任务页首次不加载全部详情，已有矿物页也不加载任务目录。
- `dist/missions.html`、`missions.js`、`missions.css`：任务页，复用现有主题及底部导航。URL 的 `id` 支持直接打开任务，奖励蓝图可按同名查询本地配方。

当前矿物、任务与蓝图采集版本均为 `5.0.0-live.13468618`。任务与蓝图翻译使用同 build 的社区翻译，辅以用户提供的 5.0 游戏汉化 INI；INI 本身未记录完整 build。新快照未确认版本时保留未知；不拿翻译版本自动代填。
模板变量、采集不到的折叠内容及蓝图跨版本差异不猜补。声望规划只按基础 XP 估算单人次数，不模拟未知的共享或特殊阵营分配规则。
任务列表加入离线壳缓存；详情首次打开时下载并缓存，未访问过的分片离线时不保证可用，页面提供重试。

验证：`python3 tools/test_mission_site_data.py`、`python3 tools/check_scminer_site.py`，发布资源变化后更新 Service Worker 缓存名。

## 货运规划数据

执行 `make freight-build` 从本地快照重建地点表并运行求解器回归检查。需要叠加用户提供的游戏内汉化时可指定 `global.ini`：

```sh
python3 tools/build_freight_site_data.py --global-ini /path/to/global.ini
node tools/test_freight_planner.cjs
```

游戏汉化更新后，先重新提取货物中文名：

```sh
python3 tools/build_freight_commodities.py /path/to/global.ini
make freight-build
```

当前坐标快照覆盖斯坦顿、派罗和尼克斯三个星系，不包含太阳系／地球。地点名优先取 Citizens’ Hub 星图中文名，并用 `global.ini` 的精确地点键补充；找不到唯一译文时保留英文原名。距离按星系内直线距离估算，跨星系只累计到跳点的航程，跳点之间的路程未计入，不能视为精确量子航线。

同地点的多段货会合并为一次停靠，但每段仍归属原合同，不会串货。初版为避免状态爆炸，每个地点只安排一次停靠；同一地点一次需要装走的货物超过容量时会提示无解。

多对一合同只知道总量时，到站后可输入该站实际取到的 SCU，把大小相同的箱子归为一组，只填各组箱数即可推算规格。多个匹配结果可手动选择，再点“记录取货”。也可切换为手动填箱数。每笔记录保存在该合同的对应取货站。

确认装卸后，当前位置更新为该停靠点，船上货物按合同记录。中途新增合同时，从当前位置重新规划，已取货物保留在船上，已交付的货物从剩余清单移除。多对一只取了一部分时，保留各站已登记的箱数和未完成取货点；舱位仍按合同总量预留。可在行程条件里手动修正当前位置。

「从照片导入」可批量选择合同截图或拍屏照片。识别在浏览器本地运行，首次使用时从 CDN 加载 OCR 引擎和语言包。支持 JPEG、PNG 和 HEIC／HEIF。浏览器无法直接读取 HEIC 时，按需加载 heic-to 在本地解码，再识别和预览。每张照片生成一份待确认草稿，可以展开原图和识别文字逐项核对，确认后追加到当前行程。未确认的草稿随页面关闭丢弃。

「粘贴合同文字」可以直接使用从相册实况文本复制的「首要目标」。每次粘贴一份合同，保留 `0/14 SCU` 这样的货量文字。页面在本地解析并生成待确认草稿，可核对或补填字段后加入行程。

边取边送优先减少到达目的地时仍有该站合同只取了一部分的停靠，再比较估算距离。装货清单会与已登记的船上货物比较。同种货物跨合同合放前，需确认各自取齐并安排在同一次停靠交付。箱数与交付进度仍按合同记录。

行程条件可选择锐伦（640 SCU）或手动输入总 SCU。锐伦按左右外侧、上层、下层六块网格建议摆位。装货时可选区域，确认后保存摆位，卸货与途中重算沿用已记录位置。缺少实际箱数或船上有未定位货物时，页面会提示补齐信息。网格检查按路线执行，路线求解仍使用 SCU 容量。新增预设在 `dist/freight-core.js` 的 `CARGO_SHIPS` 中定义区域尺寸，并可为各区指定 `boxSizes`。

锐伦自动摆位优先使用外侧和下层。同批货在外侧放不下时优先尝试同侧上层的上半区，在下层放不下时优先尝试同侧上层的下半区。对应半区放不下时，先尝试同侧上层的其他可用位置，再换区。装卸提示按区域汇总箱数。

PR checks 会把中文报告显示在 Actions 运行的 Summary（摘要）中，并上传
`blueprint-translation-report-运行编号-重试编号` 附件，保存 30 天。
如果校验失败，摘要会注明提交中的报告可能需要重新生成，不会把旧报告标记为通过。

## 游戏内汉化 global.ini

任务中文可叠加用户提供的 `global.ini`，文件名不参与解析，临时文件名也可以。当前原文件压缩归档在 `imports/localization/5.0.0/global 2.ini.gz`，来源为用户提供的社区游戏内汉化，并非官方译文。规范翻译在 `data/game-locale.zh-CN.json`；不会将完整 INI 部署到网站。

```sh
python3 tools/import_game_locale.py /path/to/global.ini --game-version 5.0.0 --bridge scminer-local/data/scmdb-mission-locale.zh-CN.json
make missions-build
```

导入支持 UTF-8 BOM、CRLF、`,P` 键后缀，按第一个等号分割，保留来源 SHA-256。通过 SCMDB 的英文语言键桥接，唯一的 INI 译文优先，歧义回退现有表；动态任务变量转换为占位符，不猜测实际地点。描述中的“任务蓝图奖励”附录会剥离，奖励仍以采集数据为准。游戏版本和英文桥接表版本不匹配时构建会停止。完整 INI 可供后续地点、装备和阵营翻译使用，目前接入可桥接的任务翻译及明确匹配的蓝图名称。

站点图标源与生成脚本：`tools/generate_site_icons.py`（Pillow），运行后生成 SVG、192/512 PNG 与 iPhone 180px 主屏幕图标。

任务数据与翻译的定期更新流程见 [任务更新 SOP](docs/mission-data-sop.md)，包含原始快照归档、版本核对、翻译待办、人工审核和发布前验证。

目录职责与归档保留策略见 [数据目录说明](docs/data-layout.md)。

蓝图制造品质属性正进行独立采样，入口仍是蓝图采集书签。采集步骤与后续计算接入方案见 [蓝图品质方案](docs/blueprint-quality-plan.md)。网站已接入预设结果与材料品质规则；已加入材料独立滑块和经预设校验的本地估算。

从固定全量详情基线重新构建：`make blueprint-quality-build`。完整采集与定期更新见 [蓝图品质方案](docs/blueprint-quality-plan.md)；新详情目录优先于旧卡片目录生成网站列表，旧原始卡片与规范文件继续保留用于追溯。

## 页面切换缓存

任务与主页面仍是独立 HTML。Service Worker 对当前版本已缓存的页面、带内容摘要的脚本／样式／列表和详情分片直接返回缓存，避免标签切换等待网络；未缓存内容联网加载。页面查询参数保留给页面处理，缓存只合并同一页面的 HTML，不混用不同版本数据。新发布通过更新 Service Worker 和缓存名切换整套预缓存资源。

修改任务列表数据或页面资源后运行 `make site-cache`，同时刷新四个页面及任务索引消费脚本的内容版本；运行 `node tools/test_scminer_navigation_cache.cjs` 检查慢网／离线缓存路径。首次更新后需等新 Service Worker 激活，再刷新或重新进入页面验证。

## 共用显示版本

各页面的页眉版本统一读取 `dist/site-config.js` 的 `gameVersion`，当前为 `4.10.3-LIVE`。更新显示版本只修改此处，再运行根目录 `make site-cache`。原始数据版本及归档来源独立保留，不随显示文案改变。

## SC-Hub 主页

`dist/sc-hub/index.html` 对应 `/sc-hub/`。矿站工具页的「SC-Hub」和产品页的「星航助手」可相互跳转。根路径和 PWA 启动页仍为找矿工具。

主页直接使用静态文件，无需录屏台或额外构建。厂商列表在 `sc-hub/home.js`，标志在 `sc-hub/logos/`，预览图在 `sc-hub/screens/`，按 `<厂商标识>-ship.webp` 和 `<厂商标识>-walk.webp` 命名。使用不含玩家 ID 的演示截图。矿站离线安装只预缓存入口图标，预览图随主题选择加载。

## SC Hub 更新清单

正式部署时用 Python 3.9+ 和已登录的 GitHub CLI 生成 `dist/sc-hub/latest.json`，无需手工维护。脚本从已发布且包含 Windows ZIP 的稳定版本中选最高版本，再对 CNB 公开下载地址发送 HEAD 请求，仅在同名 ZIP 返回 200 且大小匹配时启用 CNB 镜像。清单同时保留 `gitee: false` 供旧启动器识别，新启动器改用 `cnb` 字段。清单只供原生启动器读取，不加入 PWA 离线资源。

`Release sc-hub` 流程完成后，部署工作流使用 main 重新发布整站。即使镜像步骤失败，也可发布 GitHub 下载入口。可单独运行 `python3 ../sc-hub/scripts/update_manifest.py /tmp/latest.json` 预览。
