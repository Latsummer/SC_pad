# 工具维护指南

这些工具通常从仓库根目录执行，使用 Python 3 标准库；SCMDB 采集助手是浏览器 JavaScript。先确认调用入口，避免把整个目录当作同一个项目。

## 数据流水线

- `sync_scminer_data.py`：唯一的 SCMINER 网络同步入口，检查 robots、串行限速、保存快照，临时目录提取构建成功后才替换数据；支持 `--dry-run`、`--transport curl`、`--timeout`。
- `extract_scminer_data.py`：只读取本地矿物脚本和地点 HTML，生成规范 JSON 和 CSV；按版本号和矿物记录字段选中 SCMINER 内嵌数据，跳过同页其他静态价格表，并解析新版地点卡片及 `by ground` 标记。回归检查：`python3 tools/test_scminer_extract.py`。
- `update_scminer_locale.py`：更新名称模板，保留已完成翻译；不要改变稳定 ID。
- `build_scminer_site_data.py`：矿物规范数据与名称表生成浏览器数据。
- `scmdb_public_capture.js`、`build_scmdb_capture_bookmarklet.py`：只采集用户正在浏览的公开渲染卡片，生成书签助手。改变 JS 后执行 `make scmdb-capture`。
- `scmdb_missions_capture.js`：任务采集助手，只读取公开 DOM 的列表和 Overview/Combat/Requirements，支持用户启动的限速批次点击当前列表卡片和公开标签。执行 `make scmdb-missions-capture` 生成说明页，`node tools/test_scmdb_missions_capture.cjs` 验证；不读取内部状态或受限数据目录，Calculator 只采静态奖励、等级 XP 差额与规则，不采集 Community，不点击收藏、完成或提交操作。
- `import_scmdb_public_capture.py`：公开卡片图标映射以实际装备核对，`🔰` 为护盾、`🚀` 为量子驱动、`💠` 为采矿模组，不按 emoji 字面含义猜分类。仅导入本地 JSON；默认按 mtime 选快照。通过 `scmdb_locale.py` 的本地翻译表填入中英文标题，歧义不自动选译名。
- `build_blueprint_site_data.py`：检查槽位翻译，生成蓝图数据、索引和 locale。
- `scmdb_locale.py`：版本校验、双向精确名称匹配和有类型/尺寸条件的人工译名覆盖。
- `build_mission_site_data.py`：只读本地公开任务快照，生成规范任务、翻译报告、保守差异报告及列表／32 个详情分片。源游戏版本未知时保持 null，缺失数值不设为零，任务原始标识保留空格；`test_mission_site_data.py` 验证完整性、归档和生成一致性。
- `build_freight_site_data.py`：只读本地星图与地点坐标快照，生成货运地点表及浏览器数据；可用 `--global-ini` 补充精确地点译名。`test_freight_planner.cjs` 验证循环、一带多、多带一、跨星系和容量约束。
- `build_freight_commodities.py`：从用户提供的 `global.ini` 提取 `items_commodities_*` 中文货物名，排除描述键、类别键和未翻译条目；不要手写或猜测缺失货物译名。
- `test_scmdb_locale.py`：英文、中文、歧义、回退和版本不匹配回归验证，加入 PR 检查。
- `generate_neumorphic.py`：固件图形相关工具，和网站数据更新无关。

修改网络逻辑时保留访问边界、限速、错误可见性与构建前暂存机制。来源网络慢时优先调整明确的超时和传输参数，不绕过访问限制，不用旧缓存冒充新同步成功。

验证解析器应检查代表性卡片、材料数量、稳定矿物关联、未解析条目和缺失翻译；网络请求改动可用 mock 检查超时、失败回退和后续传输复用。实际同步需用完成日志和生成数据确认。生成发布资源后按 `scminer-local/AGENTS.md` 更新缓存版本。

任务翻译规则在 `mission_translation.py`，人工覆盖在 `scminer-local/data/mission-translations.zh-CN.json`。遵循 `scminer-local/docs/mission-data-sop.md`；不要编辑生成的翻译工作清单来上线译文。`archive_mission_capture.py` 验证后归档原始英文导出，拒绝不完整快照及覆盖旧归档。

`update_mission_locale.py` 独立更新任务社区表与原始归档，不覆盖蓝图翻译基线。任务名称和社区附加说明分别保存，具体匹配语言键可追溯；不删除任务说明，也不把社区条件性蓝图提示当作结构化奖励。

蓝图制造品质采集通过 `scmdb_public_capture.js` 的独立属性导出进行，Inspector 为 `inspect_blueprint_details.py`。原始属性样本在 `imports/scmdb/blueprint-details/`；四组预设不等于最终公式已验证。先按 `docs/blueprint-quality-plan.md` 收集代表样本，不直接覆盖静态配方库。

蓝图助手可选自动分类模式仅点击公开 `.fab-filter-group` 控件：超过 100 个才细分，小组直接采，无法细分的大组保留提示。分组会修改公开筛选状态，不请求数据接口；不得通过应用内部状态补出筛选选项。`node tools/test_scmdb_blueprint_groups.cjs` 验证分类遗留项、总批次上限、停止和续采；改变算法时保留手动当前列表模式。

`build_blueprint_quality_data.py` 从固定的本地完整详情归档构建按配方 ID 的目录、精简四预设、规则及 64 个按需摘要分片。卡片映射必须与详情材料和数量交叉验证；版本、译名、原始单位和射击模式保留。Power Pips 是阶梯，异常减伤规则不猜补；不得用统一线性插值伪造成品预测。构建与验证见蓝图品质方案及 `test_blueprint_quality_data.py`。
