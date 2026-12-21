const ENUM_CN = {
  GAME: {
    FRONT_END: "主菜单",
    LOADING: "加载中",
    IN_GAME: "游戏中",
  },
  LOCOMOTION: {
    ON_FOOT: "步行",
    EVA: "舱外活动",
    SEATED: "在座",
  },
  CREW_ROLE: {
    PILOT: "驾驶员",
    GUNNER: "炮手",
    CREW: "船员",
  },
  OPERATOR_MODE: {
    INACTIVE: "未选择",
    FLIGHT: "飞行",
    COMBAT: "战斗",
    TURRET: "炮塔",
    MISSILE: "导弹",
    SCANNING: "扫描",
    MINING: "采矿",
    QUANTUM_NAVIGATION: "量子导航",
    REFUEL: "加油",
    SALVAGE: "打捞",
  },
  VEHICLE_TYPE: {
    SPACESHIP: "飞船",
    GROUND: "地面载具",
    GRAVLEV: "悬浮载具",
    BOAT: "船只",
  },
  DEPLOYMENT: {
    RETRACTED: "已收起",
    DEPLOYING: "展开中",
    DEPLOYED: "已展开",
    RETRACTING: "收起中",
  },
  MASTER_MODE: {
    NAVIGATION: "导航模式",
    SCM: "战斗模式",
    STEALTH: "潜行模式",
  },
  DOOR_OPEN: {
    OPENED: "已打开",
    CLOSED: "已关闭",
  },
  DOOR_LOCK: {
    UNLOCKED: "未锁定",
    LOCKED: "已锁定",
  },
  ANNUNCIATOR: {
    NOMINAL: "正常",
    OFF: "关闭",
    MINOR_FLASHING: "轻微·闪烁",
    MINOR_ON: "轻微·常亮",
    MAJOR_FLASHING: "严重·闪烁",
    MAJOR_ON: "严重·常亮",
  },
  QUANTUM: {
    OFF: "关闭",
    IDLE: "就绪",
    ALIGNING: "校准中",
    TRAVELING: "跃迁中",
    COOLDOWN: "冷却中",
  },
  COUNTERMEASURE: {
    DECOY: "诱饵弹",
    NOISE: "干扰箔",
  },
  EVENT: {
    ACTOR_SPAWN: "角色生成",
    ACTOR_DEAD: "角色死亡",
    ACTOR_ENTER_SEAT: "进入座位",
    ACTOR_LEAVE_SEAT: "离开座位",
    ACTOR_RESPAWN: "重生",
    ACTOR_DOWNED: "倒地",
  },
};

const WORD_LABELS = {
  state: "状态",
  menu_open: "菜单打开",
  game_mode: "游戏模式",
  fps: "帧率",
  frame_time_ms: "帧时间",
  main_thread_ms: "主线程耗时",
  render_thread_ms: "渲染线程耗时",
  gpu_ms: "GPU 耗时",
  used_mb: "显存已用",
  budget_mb: "显存预算",
  ping_ms: "延迟",
  packet_loss_percent: "丢包率",
  bits_per_second_in: "入站流量",
  bits_per_second_out: "出站流量",
  min_frame_time_ms: "最短帧时间",
  max_frame_time_ms: "最长帧时间",
  hitch_count: "卡顿次数",
  universe_time_unix_ms: "宇宙时间",
  shard_id: "分片 ID",
  shard_name: "分片名称",
  player_name: "玩家名",
  locomotion: "移动状态",
  crew_role: "船员角色",
  seat_name: "座位名称",
  uec_balance: "UEC 余额",
  operator_mode: "操作模式",
  crime_stat: "犯罪等级",
  hierarchy: "位置层级",
  jurisdiction: "司法辖区",
  armistice_zone: "停战区",
  tracked_contract: "追踪合同",
  revision: "修订号",
  pending: "等待详情",
  contract_id: "合同 ID",
  title: "标题",
  giver_name: "发布者",
  current_objective: "当前目标",
  text: "文本",
  objectives_completed: "已完成目标",
  objectives_total: "目标总数",
  ends_at_unix_ms: "截止时间",
  heart_rate: "心率",
  health: "生命值",
  oxygen: "氧气",
  hunger: "饥饿",
  thirst: "口渴",
  body_temperature: "体温",
  gravity: "重力",
  pressure: "气压",
  intoxication_level: "醉酒等级",
  external_temperature: "外部温度",
  ambient_radiation_rate: "环境辐射",
  breathable_atmosphere: "可呼吸大气",
  name: "名称",
  class_name: "类名",
  manufacturer: "制造商",
  type: "类型",
  lights_enabled: "外部灯光",
  doors: "舱门",
  open_state: "打开状态",
  lock_state: "锁定状态",
  annunciators: "告警面板",
  flight: "飞行",
  power: "电力",
  shields: "护盾",
  master_mode: "主模式",
  mode: "模式",
  spooled: "充能完成",
  quantum_travel: "量子航行",
  spool_ratio: "跃迁充能",
  calibration_ratio: "校准进度",
  destination: "目的地",
  eta_seconds: "预计到达",
  remaining_distance_m: "剩余距离",
  is_landed: "已落地",
  gear: "起落架",
  vtol: "VTOL",
  transformation: "变形状态",
  instruments: "仪表",
  speed: "速度",
  hydrogen_fuel: "氢燃料",
  quantum_fuel: "量子燃料",
  g_meter: "G 力计",
  boost: "加力",
  engaged: "已启动",
  output: "输出",
  reserves: "余量",
  critical: "临界",
  altitude: "海拔",
  radar_altitude: "雷达高度",
  vertical_speed_indicator: "垂直速度",
  atmospheric_density: "大气密度",
  heading: "航向",
  settings: "设置",
  powerplants: "反应堆",
  engines: "主引擎",
  weapons: "武器",
  coolers: "冷却器",
  life_support: "生命维持",
  gravity_generators: "重力发生器",
  sensors: "传感器",
  shield_generators: "护盾发生器",
  shield_emitters: "护盾发射器",
  level: "等级",
  faces: "分面",
  preset_index: "预设索引",
  preset_name: "预设名称",
  countermeasures: "反制措施",
  amount: "数量",
  angular: "角轴",
  linear: "线轴",
  resistance: "阻力",
  damping: "阻尼",
  gunfire: "开火后坐力",
  stick_shaker: "操纵杆抖动",
  light_amplification: "光线增强",
  recent: "最近事件",
  current: "当前",
  max: "上限",
};

const SERVER_STATUS = {
  connected: { text: "采集中", cls: "connected" },
  connecting: { text: "连接游戏", cls: "connecting" },
  disconnected: { text: "连接断开", cls: "disconnected" },
  unauthenticated: { text: "口令被拒绝", cls: "danger" },
  stale: { text: "数据陈旧", cls: "disconnected" },
  replay: { text: "录制回放", cls: "connecting" },
  idle: { text: "等待连接", cls: "connecting" },
  preview: { text: "未连接采集器", cls: "connecting" },
};

const GREEN_VALUES = new Set([
  "ON",
  "DEPLOYED",
  "OPENED",
  "UNLOCKED",
  "NOMINAL",
  "IN_GAME",
  "SCM",
  "SEATED",
  "PILOT",
  "IDLE",
]);
const CYAN_VALUES = new Set([
  "NAVIGATION",
  "ON_FOOT",
  "EVA",
  "TRAVELING",
  "SCANNING",
  "MINING",
  "QUANTUM_NAVIGATION",
  "TURRET",
  "GUNNER",
  "CREW",
  "SPACESHIP",
  "GROUND",
  "GRAVLEV",
  "BOAT",
  "DECOY",
  "NOISE",
  "ACTOR_SPAWN",
  "ACTOR_RESPAWN",
]);
const WARN_VALUES = new Set([
  "DEPLOYING",
  "RETRACTING",
  "ALIGNING",
  "COOLDOWN",
  "MINOR_FLASHING",
  "MINOR_ON",
  "LOCKED",
  "LOADING",
  "ACTOR_DOWNED",
  "ACTOR_ENTER_SEAT",
  "ACTOR_LEAVE_SEAT",
]);
const RED_VALUES = new Set([
  "MAJOR_FLASHING",
  "MAJOR_ON",
  "ACTOR_DEAD",
  "UNAUTHENTICATED",
  "FAILED",
]);
const MUTED_VALUES = new Set([
  "OFF",
  "CLOSED",
  "RETRACTED",
  "UNSPECIFIED",
  "FRONT_END",
  "INACTIVE",
  "N/A",
]);

let state = {};
let meta = {};
let serverStatus = { code: "connecting", error: null };
let lastRevision = -1;
let changes = [];
let uiConnected = false;
let lastFrameAgeMs = null;
let lastMetaAt = Date.now();
const isFileMode = window.location.protocol === "file:";

function $(id) {
  return document.getElementById(id);
}

function esc(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function has(value) {
  return value !== undefined && value !== null;
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function getPath(source, path) {
  if (!path) return source;
  return path.split(".").reduce((value, key) => {
    if (value === undefined || value === null) return undefined;
    return value[key];
  }, source);
}

function fmtNumber(value) {
  if (!has(value)) return "—";
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return String(value);
  }
  if (Number.isInteger(value)) {
    return Math.abs(value) >= 10000
      ? value.toLocaleString("en-US")
      : String(value);
  }
  return String(Number(value.toFixed(3)));
}

function fmtDurationSeconds(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "";
  if (value < 60) return `${fmtNumber(value)} s`;
  const minutes = Math.floor(value / 60);
  const seconds = Math.floor(value % 60);
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

function pad(value) {
  return String(value).padStart(2, "0");
}

function formatClock(unixMs) {
  if (typeof unixMs !== "number" || unixMs <= 0) return "—";
  const date = new Date(unixMs);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${String(
    date.getMilliseconds(),
  ).padStart(3, "0")}`;
}

function formatDateTime(unixMs) {
  if (typeof unixMs !== "number" || unixMs <= 0) return "—";
  const date = new Date(unixMs);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function badgeClass(value) {
  if (GREEN_VALUES.has(value)) return "good";
  if (CYAN_VALUES.has(value)) return "cyan";
  if (WARN_VALUES.has(value)) return "warn";
  if (RED_VALUES.has(value)) return "danger";
  if (MUTED_VALUES.has(value)) return "muted";
  return "neutral";
}

function badge(value, cnMap, explicitClass) {
  if (!has(value) || value === "") return missingHtml();
  const text = String(value);
  const cls = explicitClass || badgeClass(text);
  const translated = cnMap && cnMap[text];
  return `<span class="badge ${cls}">${esc(text)}</span>${
    translated ? `<span class="cn-note">${esc(translated)}</span>` : ""
  }`;
}

function missingHtml() {
  return '<span class="missing">—</span>';
}

function renderValue(value, options = {}) {
  if (!has(value) || value === "") return missingHtml();
  if (typeof value === "boolean") {
    const label = value
      ? options.trueLabel || "ON"
      : options.falseLabel || "OFF";
    const cls = value
      ? options.trueClass || "on"
      : options.falseClass || "off";
    return `<span class="badge ${cls}">${esc(label)}</span>`;
  }
  if (typeof value === "number") {
    const unit = options.unit
      ? `<span class="unit">${esc(options.unit)}</span>`
      : "";
    const text = options.format
      ? esc(options.format(value))
      : esc(fmtNumber(value));
    return `<span class="num">${text}</span>${unit}`;
  }
  const text = String(value);
  const isEnum = options.enum || (options.cn && options.cn[text]);
  if (isEnum) return badge(text, options.cn);
  return esc(text);
}

function row(label, path, options = {}) {
  const value = getPath(state, path);
  const valueHtml = options.custom
    ? options.custom(value)
    : renderValue(value, options);
  return `<div class="row">
    <div class="row-label">
      <span class="field-label">${esc(label)}</span>
      <code class="field-path">${esc(path)}</code>
    </div>
    <div class="row-value">${valueHtml}</div>
  </div>`;
}

function rows(items) {
  return `<div class="rows">${items.map((item) => row(...item)).join("")}</div>`;
}

function group(title, body, note = "") {
  return `<section class="group">
    <div class="group-title">
      <span>${esc(title)}</span>
      ${note ? `<span class="group-note">${esc(note)}</span>` : ""}
    </div>
    ${body}
  </section>`;
}

function absentNote(sectionPath, label) {
  return has(getPath(state, sectionPath))
    ? ""
    : `<div class="absent-note">当前帧未提供 ${esc(label)}（${esc(sectionPath)}）</div>`;
}

function ratioPercent(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, value * 100));
}

function ratioColor(percent) {
  if (percent === null) return "green";
  if (percent <= 20) return "red";
  if (percent <= 50) return "amber";
  return "green";
}

function ratioRow(label, path, options = {}) {
  const value = getPath(state, path);
  if (typeof value !== "number") {
    return row(label, path, options);
  }
  const percent = ratioPercent(value);
  const color = ratioColor(percent);
  const scale = options.scale || 1;
  const display = fmtNumber(value * scale);
  return `<div class="gauge">
    <div class="gauge-head">
      <div class="gauge-title">
        <span class="field-label">${esc(label)}</span>
        <code class="field-path">${esc(path)}</code>
      </div>
      <span class="gauge-number">${esc(display)} <span class="unit">(${percent.toFixed(
        1,
      )}%)</span></span>
    </div>
    <div class="bar"><div class="bar-fill ${color}" style="width:${percent.toFixed(
      1,
    )}%"></div></div>
  </div>`;
}

function gaugeRow(label, path) {
  const current = getPath(state, `${path}.current`);
  const max = getPath(state, `${path}.max`);
  if (typeof current !== "number" && typeof max !== "number") {
    return row(label, `${path}.current / .max`);
  }
  const percent =
    typeof current === "number" &&
    typeof max === "number" &&
    max > 0 &&
    Number.isFinite(current)
      ? Math.max(0, Math.min(100, (current / max) * 100))
      : null;
  const color = ratioColor(percent);
  return `<div class="gauge">
    <div class="gauge-head">
      <div class="gauge-title">
        <span class="field-label">${esc(label)}</span>
        <code class="field-path">${esc(path)}.current / max</code>
      </div>
      <span class="gauge-number">${esc(fmtNumber(current))} / ${esc(
        fmtNumber(max),
      )}</span>
    </div>
    ${
      percent === null
        ? ""
        : `<div class="bar"><div class="bar-fill ${color}" style="width:${percent.toFixed(
            1,
          )}%"></div></div>`
    }
  </div>`;
}

function boolTile(label, path) {
  const value = getPath(state, path);
  const badgeHtml =
    typeof value === "boolean"
      ? `<span class="badge ${value ? "on" : "off"}">${value ? "ON" : "OFF"}</span>`
      : missingHtml();
  return `<div class="toggle">
    <div class="toggle-head">
      <span class="toggle-name">${esc(label)}</span>
      ${badgeHtml}
    </div>
    <div class="toggle-path">${esc(path)}</div>
  </div>`;
}

function availabilityTile(label, path, note = "") {
  const enabled = getPath(state, `${path}.enabled`);
  const active = getPath(state, `${path}.active`);
  let badgeHtml = missingHtml();
  let rawNote = "";
  if (typeof enabled === "boolean" && typeof active === "boolean") {
    if (!enabled) {
      badgeHtml = '<span class="badge muted">N/A</span>';
    } else {
      badgeHtml = `<span class="badge ${active ? "on" : "off"}">${
        active ? "ON" : "OFF"
      }</span>`;
    }
    rawNote = `title="enabled=${enabled} active=${active}"`;
  }
  const display = note ? `${label} · ${note}` : label;
  return `<div class="toggle" ${rawNote}>
    <div class="toggle-head">
      <span class="toggle-name">${esc(display)}</span>
      ${badgeHtml}
    </div>
    <div class="toggle-path">${esc(path)}</div>
  </div>`;
}

function enumTile(label, path, cnMap) {
  const value = getPath(state, path);
  const badgeHtml = has(value) ? badge(value, cnMap) : missingHtml();
  return `<div class="toggle">
    <div class="toggle-head">
      <span class="toggle-name">${esc(label)}</span>
      ${badgeHtml}
    </div>
    <div class="toggle-path">${esc(path)}</div>
  </div>`;
}

function summaryCard(kicker, main, subItems) {
  return `<article class="summary-card">
    <div class="summary-kicker">${esc(kicker)}</div>
    <div class="summary-main">${main}</div>
    <div class="summary-sub">${subItems.join("")}</div>
  </article>`;
}

function summaryItem(label, valueHtml) {
  return `<span>${esc(label)} <strong>${valueHtml}</strong></span>`;
}

function renderSummary() {
  if (Object.keys(state).length === 0) {
    $("summarySection").innerHTML = "";
    return;
  }

  const gameState = getPath(state, "game.state");
  const playerName = getPath(state, "actor.state.player_name");
  const locomotion = getPath(state, "actor.state.locomotion");
  const shipName = getPath(state, "vehicle.name");
  const shipType = getPath(state, "vehicle.type");
  const mode = getPath(state, "vehicle.master_mode.mode");
  const spooled = getPath(state, "vehicle.master_mode.spooled");
  const landed = getPath(state, "vehicle.flight.state.is_landed");
  const gear = getPath(state, "vehicle.flight.state.gear");
  const lights = getPath(state, "vehicle.lights_enabled");
  const doorOpen = getPath(state, "vehicle.doors.open_state");
  const doorLock = getPath(state, "vehicle.doors.lock_state");
  const hull = getPath(state, "vehicle.health");
  const shield = getPath(state, "vehicle.shields.level");
  const engines = getPath(state, "vehicle.power.engines");
  const shieldGen = getPath(state, "vehicle.power.shield_generators");

  const hullPercent = ratioPercent(hull);
  const shieldPercent = ratioPercent(shield);
  const cards = [
    summaryCard(
      "游戏会话",
      has(gameState) ? badge(gameState, ENUM_CN.GAME) : missingHtml(),
      [
        summaryItem("模式", esc(getPath(state, "game.game_mode") || "—")),
        summaryItem(
          "Debug",
          esc(has(getPath(state, "game.debug")) ? "有数据" : "未提供"),
        ),
      ],
    ),
    summaryCard(
      "玩家",
      playerName
        ? esc(playerName)
        : has(locomotion)
          ? badge(locomotion, ENUM_CN.LOCOMOTION)
          : missingHtml(),
      [
        summaryItem(
          "姿态",
          has(locomotion)
            ? esc(ENUM_CN.LOCOMOTION[locomotion] || locomotion)
            : "—",
        ),
        summaryItem(
          "座位",
          esc(getPath(state, "actor.state.seat_name") || "—"),
        ),
      ],
    ),
    summaryCard(
      "载具",
      shipName ? esc(shipName) : missingHtml(),
      [
        summaryItem(
          "类型",
          has(shipType)
            ? esc(ENUM_CN.VEHICLE_TYPE[shipType] || shipType)
            : "—",
        ),
        summaryItem("厂商", esc(getPath(state, "vehicle.manufacturer") || "—")),
      ],
    ),
    summaryCard(
      "主模式与起落架",
      has(mode) ? badge(mode, ENUM_CN.MASTER_MODE) : missingHtml(),
      [
        summaryItem(
          "充能",
          typeof spooled === "boolean" ? (spooled ? "完成" : "进行中") : "—",
        ),
        summaryItem(
          "起落架",
          has(gear) ? esc(ENUM_CN.DEPLOYMENT[gear] || gear) : "—",
        ),
      ],
    ),
    summaryCard(
      "飞行与舱门",
      typeof landed === "boolean"
        ? `<span class="badge ${landed ? "good" : "cyan"}">${
            landed ? "已落地" : "飞行中"
          }</span>`
        : missingHtml(),
      [
        summaryItem(
          "灯光",
          typeof lights === "boolean" ? (lights ? "开" : "关") : "—",
        ),
        summaryItem(
          "舱门",
          has(doorOpen)
            ? esc(
                `${ENUM_CN.DOOR_OPEN[doorOpen] || doorOpen} / ${
                  ENUM_CN.DOOR_LOCK[doorLock] || doorLock || "—"
                }`,
              )
            : "—",
        ),
      ],
    ),
    summaryCard(
      "机体与护盾",
      hullPercent === null
        ? missingHtml()
        : `<span class="num">${esc(fmtNumber(hull * 100))}%</span>`,
      [
        summaryItem(
          "护盾",
          shieldPercent === null ? "—" : `${shieldPercent.toFixed(0)}%`,
        ),
        summaryItem(
          "引擎/护盾",
          `${typeof engines === "boolean" ? (engines ? "开" : "关") : "—"} / ${
            typeof shieldGen === "boolean" ? (shieldGen ? "开" : "关") : "—"
          }`,
        ),
      ],
    ),
  ];
  $("summarySection").innerHTML = cards.join("");
}

function renderGame() {
  const body = $("gameBody");
  let html = absentNote("game", "GameFrame");
  html += group(
    "会话",
    rows([
      ["游戏状态", "game.state", { enum: true, cn: ENUM_CN.GAME }],
      ["暂停菜单打开", "game.menu_open"],
      ["游戏模式", "game.game_mode"],
    ]),
  );
  html += group(
    "调试与性能",
    rows([
      ["FPS", "game.debug.fps", { unit: "fps" }],
      ["帧时间", "game.debug.frame_time_ms", { unit: "ms" }],
      ["主线程时间", "game.debug.main_thread_ms", { unit: "ms" }],
      ["渲染线程时间", "game.debug.render_thread_ms", { unit: "ms" }],
      ["GPU 时间", "game.debug.gpu_ms", { unit: "ms" }],
      ["显存已用", "game.debug.vram.used_mb", { unit: "MiB" }],
      ["显存预算", "game.debug.vram.budget_mb", { unit: "MiB" }],
      ["网络延迟", "game.debug.network.ping_ms", { unit: "ms" }],
      ["丢包率", "game.debug.network.packet_loss_percent", { unit: "%" }],
      ["入站流量", "game.debug.network.bits_per_second_in", { unit: "bps" }],
      ["出站流量", "game.debug.network.bits_per_second_out", { unit: "bps" }],
      ["服务器 FPS", "game.debug.server.fps", { unit: "fps" }],
      ["服务器最短帧时间", "game.debug.server.min_frame_time_ms", { unit: "ms" }],
      ["服务器最长帧时间", "game.debug.server.max_frame_time_ms", { unit: "ms" }],
      ["服务器卡顿次数", "game.debug.server.hitch_count"],
      ["宇宙时间", "game.debug.universe_time_unix_ms"],
      ["分片 ID", "game.debug.shard_id"],
      ["分片名称", "game.debug.shard_name"],
    ]),
    "debug 仅在游戏开启 displayinfo 时提供",
  );
  body.innerHTML = html;
}

function renderActor() {
  const body = $("actorBody");
  let html = absentNote("actor", "ActorFrame");
  html += group(
    "角色身份",
    rows([
      ["玩家名", "actor.state.player_name"],
      ["移动状态", "actor.state.locomotion", { enum: true, cn: ENUM_CN.LOCOMOTION }],
      ["船员角色", "actor.state.crew_role", { enum: true, cn: ENUM_CN.CREW_ROLE }],
      ["座位名称", "actor.state.seat_name"],
      ["操作模式", "actor.state.operator_mode", { enum: true, cn: ENUM_CN.OPERATOR_MODE }],
      ["UEC 余额", "actor.state.uec_balance"],
      ["犯罪等级", "actor.state.crime_stat"],
    ]),
  );
  html += group(
    "位置与法域",
    rows([
      [
        "位置层级",
        "actor.state.location.hierarchy",
        {
          custom: (value) => {
            if (!Array.isArray(value) || value.length === 0) return missingHtml();
            return `<div class="location-chain">${value
              .map(
                (location, index) =>
                  `${index ? "<i>›</i>" : ""}<span>${esc(
                    location.display_name || location.id || "—",
                  )}</span>`,
              )
              .join("")}</div>`;
          },
        },
      ],
      ["辖区显示名", "actor.state.location.jurisdiction.display_name"],
      ["辖区 ID", "actor.state.location.jurisdiction.id"],
      ["停战区", "actor.state.location.armistice_zone"],
    ]),
  );
  html += group(
    "追踪合同",
    rows([
      ["修订号", "actor.state.tracked_contract.revision"],
      [
        "等待详情",
        "actor.state.tracked_contract.pending",
        {
          trueLabel: "等待",
          falseLabel: "完整",
          trueClass: "warn",
          falseClass: "on",
        },
      ],
      ["合同 ID", "actor.state.tracked_contract.details.contract_id"],
      ["标题", "actor.state.tracked_contract.details.title"],
      ["发布者", "actor.state.tracked_contract.details.giver_name"],
      ["当前目标", "actor.state.tracked_contract.details.current_objective.text"],
      ["已完成目标", "actor.state.tracked_contract.details.objectives_completed"],
      ["目标总数", "actor.state.tracked_contract.details.objectives_total"],
      [
        "截止时间",
        "actor.state.tracked_contract.details.ends_at_unix_ms",
        { format: formatDateTime },
      ],
    ]),
    "SDK ContractLatch 会跨帧保留详情",
  );
  body.innerHTML = html;
}

function renderVitals() {
  const body = $("vitalsBody");
  let html = absentNote("actor.vitals", "ActorVitals");
  html += group(
    "基础体征",
    `<div class="gauge-list">
      ${gaugeRow("生命值", "actor.vitals.health")}
      ${gaugeRow("氧气", "actor.vitals.oxygen")}
      ${gaugeRow("饥饿", "actor.vitals.hunger")}
      ${gaugeRow("口渴", "actor.vitals.thirst")}
      ${gaugeRow("体温", "actor.vitals.body_temperature")}
    </div>
    ${rows([
      ["心率", "actor.vitals.heart_rate", { unit: "BPM" }],
      ["重力", "actor.vitals.gravity", { unit: "G" }],
      ["气压", "actor.vitals.pressure", { unit: "atm" }],
      [
        "醉酒等级",
        "actor.vitals.intoxication_level",
        {
          custom: (value) => {
            if (typeof value !== "number") return missingHtml();
            const names = ["清醒", "轻度醉酒", "醉酒", "过量"];
            return `<span class="num">${esc(value)}</span><span class="cn-note">${esc(
              names[value] || "未知",
            )}</span>`;
          },
        },
      ],
    ])}`,
  );
  html += group(
    "环境",
    rows([
      ["外部温度", "actor.environment.external_temperature", { unit: "°C" }],
      ["环境辐射", "actor.environment.ambient_radiation_rate"],
      ["可呼吸大气", "actor.environment.breathable_atmosphere"],
    ]),
  );
  body.innerHTML = html;
}

function renderVehicle() {
  const body = $("vehicleBody");
  let html = absentNote("vehicle", "VehicleState");
  html += group(
    "身份与状态",
    `${rows([
      ["飞船名称", "vehicle.name"],
      ["内部类名", "vehicle.class_name"],
      ["制造商", "vehicle.manufacturer"],
      ["类型", "vehicle.type", { enum: true, cn: ENUM_CN.VEHICLE_TYPE }],
      ["外部灯光", "vehicle.lights_enabled"],
    ])}
    <div class="gauge-list" style="margin-top:8px">
      ${ratioRow("船体完整度", "vehicle.health", { scale: 100 })}
    </div>`,
  );
  html += group(
    "主模式",
    rows([
      ["模式", "vehicle.master_mode.mode", { enum: true, cn: ENUM_CN.MASTER_MODE }],
      ["已充能", "vehicle.master_mode.spooled"],
    ]),
  );
  html += group(
    "舱门",
    rows([
      ["打开状态", "vehicle.doors.open_state", { enum: true, cn: ENUM_CN.DOOR_OPEN }],
      ["锁定状态", "vehicle.doors.lock_state", { enum: true, cn: ENUM_CN.DOOR_LOCK }],
    ]),
  );
  html += group(
    "量子航行",
    `<div class="gauge-list">
      ${ratioRow("跃迁充能", "vehicle.quantum_travel.spool_ratio")}
      ${ratioRow("校准进度", "vehicle.quantum_travel.calibration_ratio")}
    </div>
    ${rows([
      ["状态", "vehicle.quantum_travel.state", { enum: true, cn: ENUM_CN.QUANTUM }],
      ["目的地显示名", "vehicle.quantum_travel.destination.display_name"],
      ["目的地 ID", "vehicle.quantum_travel.destination.id"],
      ["预计到达", "vehicle.quantum_travel.eta_seconds", { unit: "s" }],
      ["剩余距离", "vehicle.quantum_travel.remaining_distance_m", { unit: "m" }],
    ])}`,
  );
  body.innerHTML = html;
}

function renderFlight() {
  const body = $("flightBody");
  let html = absentNote("vehicle.flight", "VehicleFlight");
  html += group(
    "机械状态",
    rows([
      ["已落地", "vehicle.flight.state.is_landed"],
      ["起落架", "vehicle.flight.state.gear", { enum: true, cn: ENUM_CN.DEPLOYMENT }],
      ["VTOL", "vehicle.flight.state.vtol", { enum: true, cn: ENUM_CN.DEPLOYMENT }],
      [
        "变形状态",
        "vehicle.flight.state.transformation",
        { enum: true, cn: ENUM_CN.DEPLOYMENT },
      ],
    ]),
  );
  html += group(
    "仪表",
    rows([
      ["速度", "vehicle.flight.instruments.speed", { unit: "m/s" }],
      ["海拔", "vehicle.flight.instruments.altitude", { unit: "m" }],
      ["雷达高度", "vehicle.flight.instruments.radar_altitude", { unit: "m" }],
      [
        "垂直速度",
        "vehicle.flight.instruments.vertical_speed_indicator",
        { unit: "m/s" },
      ],
      ["航向", "vehicle.flight.instruments.heading", { unit: "°" }],
      [
        "大气密度",
        "vehicle.flight.instruments.atmospheric_density",
        { unit: "kg/m³" },
      ],
    ]),
  );
  html += group(
    "燃料、G 力与加力",
    `<div class="gauge-list">
      ${ratioRow("氢燃料", "vehicle.flight.instruments.hydrogen_fuel")}
      ${ratioRow("量子燃料", "vehicle.flight.instruments.quantum_fuel")}
      ${gaugeRow("G 力计", "vehicle.flight.instruments.g_meter")}
      ${ratioRow("加力输出", "vehicle.flight.instruments.boost.output")}
      ${ratioRow("加力余量", "vehicle.flight.instruments.boost.reserves")}
    </div>
    ${rows([
      ["加力已启动", "vehicle.flight.instruments.boost.engaged"],
      ["加力临界", "vehicle.flight.instruments.boost.critical"],
    ])}`,
  );
  body.innerHTML = html;
}

function renderIfcs() {
  const body = $("ifcsBody");
  const base = "vehicle.flight.settings";
  const availability = [
    ["耦合飞行", "ifcs_coupled"],
    ["ESP 增强瞄准", "ifcs_esp"],
    ["重力补偿", "ifcs_gravity_compensation"],
    ["G-Safe", "ifcs_g_safe"],
    ["巡航控制", "ifcs_cruise_mode"],
    ["速度限制", "ifcs_speed_limiter"],
    ["近距辅助", "ifcs_proximity_assist"],
    ["着陆近距辅助", "ifcs_proximity_assist_landing"],
    ["稳定性辅助", "ifcs_stability"],
    ["IFCS 核心", "ifcs_core"],
    ["风补偿", "ifcs_wind_compensation"],
    ["指令行为", "ifcs_command_behaviour"],
  ];
  const booleans = [
    ["Spacebrake 触发加力", "ifcs_spacebreak_enables_boost"],
    ["高级 HUD · SCM", "advanced_hud_enabled_scm"],
    ["高级 HUD · NAV", "advanced_hud_enabled_nav"],
    ["HUD 标签", "advanced_hud_labels"],
    ["航迹预测", "course_prediction"],
    ["加力时关闭 G-Safe", "ifcs_g_safe_disabled_by_boost"],
    ["座舱光线增强", "flight_light_amplification"],
  ];
  let html = absentNote("vehicle.flight.settings", "VehicleFlightSettings");
  html += group(
    "可用性设置",
    `<div class="field-grid">${availability
      .map(([label, key]) => availabilityTile(label, `${base}.${key}`))
      .join("")}</div>`,
    "enabled=false 表示载具未安装该功能",
  );
  html += group(
    "布尔设置",
    `<div class="field-grid">${booleans
      .map(([label, key]) => boolTile(label, `${base}.${key}`))
      .join("")}</div>`,
  );
  body.innerHTML = html;
}

function renderPower() {
  const body = $("powerBody");
  const items = [
    ["反应堆", "powerplants"],
    ["主引擎", "engines"],
    ["武器", "weapons"],
    ["冷却器", "coolers"],
    ["生命维持", "life_support"],
    ["重力发生器", "gravity_generators"],
    ["传感器", "sensors"],
    ["护盾发生器", "shield_generators"],
    ["护盾发射器", "shield_emitters"],
  ];
  let html = absentNote("vehicle.power", "VehiclePowerState");
  html += `<div class="field-grid">${items
    .map(([label, key]) => boolTile(label, `vehicle.power.${key}`))
    .join("")}</div>`;
  body.innerHTML = html;
}

function shieldFacesHtml(faces) {
  if (!Array.isArray(faces) || faces.length === 0) return missingHtml();
  const labels =
    faces.length === 1
      ? ["BUBBLE"]
      : faces.length === 2
        ? ["FRONT", "BACK"]
        : faces.length === 4
          ? ["FRONT", "BACK", "LEFT", "RIGHT"]
          : faces.map((_, index) => `FACE ${index + 1}`);
  return `<div class="gauge-list" style="margin:0">
    ${faces
      .map((value, index) => {
        const percent = ratioPercent(value) ?? 0;
        return `<div class="gauge">
          <div class="gauge-head">
            <span class="field-label">${esc(labels[index] || `FACE ${index + 1}`)}</span>
            <span class="gauge-number">${esc(fmtNumber(value))} <span class="unit">(${percent.toFixed(
              1,
            )}%)</span></span>
          </div>
          <div class="bar"><div class="bar-fill ${ratioColor(
            percent,
          )}" style="width:${percent.toFixed(1)}%"></div></div>
        </div>`;
      })
      .join("")}
  </div>`;
}

function renderShields() {
  const body = $("shieldsBody");
  let html = absentNote("vehicle.shields", "VehicleShields");
  html += group(
    "护盾",
    `<div class="gauge-list">
      ${ratioRow("总体护盾", "vehicle.shields.level")}
    </div>
    ${row("护盾分面", "vehicle.shields.faces", {
      custom: shieldFacesHtml,
    })}`,
  );
  const annunciators = [
    ["电力", "pwr"],
    ["武器", "wpn"],
    ["推进器", "thr"],
    ["护盾", "shld"],
    ["冷却", "cool"],
    ["量子引擎", "qdrv"],
    ["雷达", "radr"],
    ["近距告警", "prox"],
    ["命中", "hit"],
    ["导弹告警", "misl"],
  ];
  html += absentNote("vehicle.annunciators", "VehicleAnnunciator");
  html += group(
    "告警面板",
    `<div class="field-grid">${annunciators
      .map(([label, key]) =>
        enumTile(
          label,
          `vehicle.annunciators.${key}`,
          ENUM_CN.ANNUNCIATOR,
        ),
      )
      .join("")}</div>`,
  );
  body.innerHTML = html;
}

function renderWeapons() {
  const body = $("weaponsBody");
  let html = absentNote("weapons", "WeaponsFrame");
  const settings = [
    ["使用备用汇聚距离", "fallback_convergence_distance"],
    ["放大武器界面", "magnified_ui"],
    ["精确瞄准线", "precision_lines"],
    ["分组依次开火", "staggered_fire"],
    ["滞后补偿准星", "use_lag_pips"],
    ["单一准星", "use_single_pips"],
    ["准星渐隐", "use_fading_pips"],
    ["锁定万向节", "gimbals_locked"],
  ];
  html += group(
    "当前预设",
    rows([
      ["预设索引", "weapons.preset_index"],
      ["预设名称", "weapons.preset_name"],
    ]),
  );
  html += group(
    "武器设置",
    `<div class="field-grid">${settings
      .map(([label, key]) => boolTile(label, `weapons.settings.${key}`))
      .join("")}</div>`,
  );

  const weapons = getPath(state, "weapons.weapons");
  let weaponsHtml = '<div class="empty-line">当前帧未提供武器列表。</div>';
  if (Array.isArray(weapons)) {
    if (weapons.length === 0) {
      weaponsHtml = '<div class="empty-line">当前预设没有武器。</div>';
    } else {
      weaponsHtml = `<table class="data-table">
        <thead>
          <tr>
            <th>名称</th>
            <th>通电</th>
            <th>可开火</th>
            <th>当前预设</th>
          </tr>
        </thead>
        <tbody>
          ${weapons
            .map(
              (weapon) => `<tr>
                <td>${esc(weapon.name || "—")}</td>
                <td>${renderValue(weapon.is_powered)}</td>
                <td>${renderValue(weapon.ready_to_fire)}</td>
                <td>${renderValue(weapon.contained_in_preset)}</td>
              </tr>`,
            )
            .join("")}
        </tbody>
      </table>`;
    }
  }
  html += group("武器列表", weaponsHtml, "weapons.weapons");

  const countermeasures = getPath(state, "weapons.countermeasures");
  let counterHtml =
    '<div class="empty-line">当前帧未提供反制措施列表。</div>';
  if (Array.isArray(countermeasures)) {
    if (countermeasures.length === 0) {
      counterHtml = '<div class="empty-line">没有反制措施数据。</div>';
    } else {
      counterHtml = `<table class="data-table">
        <thead>
          <tr>
            <th>类型</th>
            <th>剩余数量</th>
          </tr>
        </thead>
        <tbody>
          ${countermeasures
            .map(
              (item) => `<tr>
                <td>${badge(item.type, ENUM_CN.COUNTERMEASURE)}</td>
                <td class="mono">${esc(item.amount)}</td>
              </tr>`,
            )
            .join("")}
        </tbody>
      </table>`;
    }
  }
  html += group("反制措施", counterHtml, "weapons.countermeasures");
  body.innerHTML = html;
}

function renderFeedback() {
  const body = $("feedbackBody");
  const axes = ["x", "y", "z"];
  const axisRows = (kind) =>
    axes.flatMap((axis) => [
      [
        `${axis.toUpperCase()} 阻力`,
        `force_feedback.${kind}.${axis}.resistance`,
        { unit: "0–1" },
      ],
      [
        `${axis.toUpperCase()} 阻尼`,
        `force_feedback.${kind}.${axis}.damping`,
        { unit: "0–1" },
      ],
    ]);
  let html = absentNote("force_feedback", "ForceFeedbackFrame");
  html += group("角轴反馈", rows(axisRows("angular")), "x=俯仰 y=滚转 z=偏航");
  html += group("线轴反馈", rows(axisRows("linear")), "x=横向 y=纵向 z=垂直");
  html += group(
    "强度",
    rows([
      ["开火后坐力", "force_feedback.gunfire", { unit: "0–1" }],
      ["操纵杆抖动", "force_feedback.stick_shaker", { unit: "0–1" }],
    ]),
  );
  body.innerHTML = html;
}

function renderTurret() {
  const body = $("turretBody");
  let html = absentNote("turret", "TurretFrame");
  html += rows([
    ["炮塔光线增强", "turret.light_amplification"],
  ]);
  body.innerHTML = html;
}

function renderEvents() {
  const body = $("eventsBody");
  const events = getPath(state, "events.recent");
  if (!Array.isArray(events) || events.length === 0) {
    body.innerHTML =
      '<div class="empty-line">尚未收到离散事件。进入座位、离座、角色死亡等事件会显示在这里。</div>';
    return;
  }
  body.innerHTML = `<div class="event-list">
    ${[...events]
      .reverse()
      .map(
        (event) => `<div class="event-item">
          <span class="event-time">${esc(formatClock(event.received_at_unix_ms))}</span>
          <span class="event-name">
            ${badge(event.type, ENUM_CN.EVENT)}
          </span>
          <span class="event-seq">seq ${esc(event.sequence ?? "—")}</span>
        </div>`,
      )
      .join("")}
  </div>`;
}

function applyMergePatch(target, patch) {
  if (!isObject(patch)) {
    return patch === null ? {} : structuredClone(patch);
  }
  const result = isObject(target) ? target : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      delete result[key];
    } else if (isObject(value)) {
      result[key] = applyMergePatch(
        isObject(result[key]) ? result[key] : {},
        value,
      );
    } else {
      result[key] = Array.isArray(value) ? structuredClone(value) : value;
    }
  }
  return result;
}

function collectPatchPaths(patch, prefix = "") {
  if (!isObject(patch)) {
    return prefix ? [{ path: prefix, value: patch }] : [];
  }
  const result = [];
  for (const [key, value] of Object.entries(patch)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value === null) {
      result.push({ path, value: null });
    } else if (isObject(value)) {
      result.push(...collectPatchPaths(value, path));
    } else {
      result.push({ path, value });
    }
  }
  return result;
}

function compactValue(value) {
  if (value === undefined || value === null) return "—";
  if (typeof value === "boolean") return value ? "ON" : "OFF";
  if (typeof value === "number") return fmtNumber(value);
  if (Array.isArray(value)) return `[${value.length} 项]`;
  if (typeof value === "object") return "{…}";
  if (value === "") return '""';
  const text = String(value);
  return text.length > 28 ? `${text.slice(0, 28)}…` : text;
}

function friendlyPath(path) {
  const segments = path.split(".");
  const last = segments[segments.length - 1];
  return WORD_LABELS[last] || last;
}

function renderChanges() {
  const body = $("changesBody");
  if (changes.length === 0) {
    body.innerHTML = '<div class="empty-line">等待第一帧后开始记录变化。</div>';
    return;
  }
  body.innerHTML = `<div class="change-list">
    ${changes
      .map(
        (change) => `<div class="change-item">
          <span class="change-time">${esc(formatClock(change.at))}</span>
          <div class="change-main">
            <div class="change-name">${esc(friendlyPath(change.path))}</div>
            <div class="change-path">${esc(change.path)}</div>
          </div>
          <div class="change-diff">
            <span class="change-old">${esc(compactValue(change.old))}</span>
            <span class="change-arrow">→</span>
            <span class="change-new">${esc(compactValue(change.next))}</span>
          </div>
        </div>`,
      )
      .join("")}
  </div>`;
}

function renderRaw() {
  if (!$("rawDetails").open) return;
  $("rawJson").textContent = JSON.stringify({ meta, state }, null, 2);
}

const SECTION_RENDERERS = {
  game: [renderSummary, renderGame],
  actor: [renderSummary, renderActor, renderVitals],
  vehicle: [
    renderSummary,
    renderVehicle,
    renderFlight,
    renderIfcs,
    renderPower,
    renderShields,
  ],
  weapons: [renderWeapons],
  events: [renderEvents],
  force_feedback: [renderFeedback],
  turret: [renderTurret],
};

function renderAll() {
  const hasData = Object.keys(state).length > 0;
  $("waitingCard").hidden = hasData;
  $("dashboard").hidden = !hasData;
  if (!hasData) {
    $("summarySection").innerHTML = "";
    return;
  }
  renderSummary();
  renderGame();
  renderActor();
  renderVitals();
  renderVehicle();
  renderFlight();
  renderIfcs();
  renderPower();
  renderShields();
  renderWeapons();
  renderFeedback();
  renderTurret();
  renderEvents();
  renderChanges();
  renderRaw();
}

function renderChangedSections(keys) {
  const renderers = new Set();
  for (const key of keys) {
    for (const renderer of SECTION_RENDERERS[key] || []) {
      renderers.add(renderer);
    }
  }
  for (const renderer of renderers) {
    renderer();
  }
  renderRaw();
}

function renderMeta() {
  $("metaSource").textContent = meta.source || "—";
  $("metaSdk").textContent = meta.sdk_version || "—";
  $("metaSequence").textContent = has(meta.sequence) ? meta.sequence : "—";
  $("metaFrames").textContent = has(meta.frames_received)
    ? meta.frames_received
    : "—";
  $("metaUpdates").textContent = has(meta.ui_updates)
    ? meta.ui_updates
    : "—";
  $("metaFps").textContent =
    typeof meta.fps === "number" ? `${meta.fps.toFixed(1)} Hz` : "—";
  $("metaGameTime").textContent = formatDateTime(meta.game_time_unix_ms);
}

function renderAge() {
  const element = $("metaAge");
  element.classList.remove("age-warn", "age-danger");
  if (isFileMode) {
    element.textContent = "未连接";
    return;
  }
  if (!uiConnected) {
    element.textContent = "页面断开";
    element.classList.add("age-danger");
    return;
  }
  if (lastFrameAgeMs === null) {
    element.textContent =
      serverStatus.code === "connected" ? "等待首帧" : "等待游戏";
    return;
  }
  const age = lastFrameAgeMs + (Date.now() - lastMetaAt);
  element.textContent =
    age < 1000 ? `${Math.max(0, Math.round(age))} ms` : `${(age / 1000).toFixed(1)} s`;
  if (age > 8000) {
    element.classList.add("age-danger");
  } else if (age > 2500) {
    element.classList.add("age-warn");
  }
}

function updateMeta(nextMeta) {
  if (!isObject(nextMeta) || Object.keys(nextMeta).length === 0) return;
  meta = { ...meta, ...nextMeta };
  if (Object.prototype.hasOwnProperty.call(nextMeta, "frame_age_ms")) {
    lastFrameAgeMs =
      typeof nextMeta.frame_age_ms === "number"
        ? nextMeta.frame_age_ms
        : null;
    lastMetaAt = Date.now();
  }
  renderMeta();
  renderAge();
  renderRaw();
}

function renderStatus() {
  const element = $("statusPill");
  const text = $("statusText");
  if (isFileMode) {
    element.className = "status-pill connecting";
    text.textContent = "未连接采集器";
    element.title = "请先启动采集器，然后访问 http://127.0.0.1:3942";
    return;
  }
  if (!uiConnected) {
    element.className = "status-pill disconnected";
    text.textContent = "本地页面断开";
    element.title = "正在自动重连采集器";
    return;
  }
  const status = SERVER_STATUS[serverStatus.code] || {
    text: "未知状态",
    cls: "connecting",
  };
  element.className = `status-pill ${status.cls}`;
  text.textContent = status.text;
  element.title = serverStatus.error || "";
}

function renderBanner() {
  const banner = $("offlineBanner");
  let title = "";
  let message = "";
  if (isFileMode) {
    title = "请通过采集器地址打开页面";
    message =
      "直接打开 HTML 文件不会连接遥测。请先运行采集命令，再访问 http://127.0.0.1:3942。";
  } else if (!uiConnected) {
    title = "本地页面连接中断";
    message = "正在自动重连采集器，当前显示最后一次收到的数据。";
  } else if (serverStatus.code === "unauthenticated") {
    title = "遥测口令被拒绝";
    message =
      "请确认游戏内口令，重新生成后更新 SC_TELEMETRY_PASSPHRASE，再重启采集器。";
  } else if (serverStatus.code === "disconnected") {
    title = "游戏遥测已断开";
    message =
      serverStatus.error ||
      "采集器正在自动重连游戏，下面保留最后一次收到的数据。";
  }
  banner.hidden = !title;
  if (title) {
    $("bannerTitle").textContent = title;
    $("bannerText").textContent = message;
  }
}

function updateStatus(nextStatus) {
  if (!isObject(nextStatus) || !nextStatus.code) return;
  serverStatus = nextStatus;
  renderStatus();
  renderBanner();
}

function handleSnapshot(payload) {
  const revision = Number(payload.revision || 0);
  lastRevision = revision;
  state = isObject(payload.state) ? payload.state : {};
  updateStatus(payload.status);
  updateMeta(payload.meta);
  renderAll();
}

function handlePatch(payload) {
  const revision = Number(payload.revision || 0);
  if (revision <= lastRevision) return;
  lastRevision = revision;
  const patch = isObject(payload.patch) ? payload.patch : {};
  const changesInPatch = collectPatchPaths(patch);
  const previous = new Map();
  for (const change of changesInPatch) {
    previous.set(change.path, getPath(state, change.path));
  }
  state = applyMergePatch(state, patch);
  const now = Date.now();
  for (const change of changesInPatch) {
    changes.unshift({
      at: now,
      path: change.path,
      old: previous.get(change.path),
      next: getPath(state, change.path),
    });
  }
  if (changes.length > 80) changes.length = 80;
  if (payload.meta) updateMeta(payload.meta);
  renderChangedSections(Object.keys(patch));
  renderChanges();
  renderRaw();
}

function connectEvents() {
  const source = new EventSource("/events");
  source.onopen = () => {
    uiConnected = true;
    renderStatus();
    renderBanner();
    renderAge();
  };
  source.onerror = () => {
    uiConnected = false;
    renderStatus();
    renderBanner();
    renderAge();
  };
  source.addEventListener("snapshot", (event) => {
    try {
      uiConnected = true;
      handleSnapshot(JSON.parse(event.data));
      renderStatus();
      renderBanner();
    } catch (error) {
      console.warn("Invalid snapshot event", error);
    }
  });
  source.addEventListener("patch", (event) => {
    try {
      handlePatch(JSON.parse(event.data));
    } catch (error) {
      console.warn("Invalid patch event", error);
    }
  });
  source.addEventListener("status", (event) => {
    try {
      const payload = JSON.parse(event.data);
      updateStatus(payload.status);
      updateMeta(payload.meta);
    } catch (error) {
      console.warn("Invalid status event", error);
    }
  });
  source.addEventListener("heartbeat", (event) => {
    try {
      const payload = JSON.parse(event.data);
      updateStatus(payload.status);
      updateMeta(payload.meta);
    } catch (error) {
      console.warn("Invalid heartbeat event", error);
    }
  });
}

async function loadActions() {
  if (isFileMode) return;
  try {
    const response = await fetch("/api/actions");
    const actions = await response.json();
    const body = $("actionsBody");
    if (!actions.length) { body.innerHTML = '<div class="empty-line">游戏尚未返回可用动作，连接游戏后刷新。</div>'; return; }
    const groups = {};
    actions.forEach((action) => (groups[action.category || "未分类"] ||= []).push(action));
    body.innerHTML = Object.entries(groups).map(([category, items]) => `<section class="group"><div class="group-title"><span>${esc(category)}</span><span class="group-note">${items.length} 个动作</span></div><div class="action-list">${items.map((action) => `<div class="action-row"><div><strong>${esc(action.action_name)}</strong><small>${action.holdable ? "支持按住" : "普通触发"}</small></div><div class="action-controls">${action.holdable ? '<input class="hold-input" type="number" min="100" max="10000" step="100" value="500">' : ''}<button class="copy-button action-trigger" data-action="${esc(action.action_name)}" data-holdable="${action.holdable}">触发</button><span class="action-result"></span></div></div>`).join("")}</div></section>`).join("");
    body.querySelectorAll(".action-trigger").forEach((button) => button.addEventListener("click", async () => {
      const controls = button.parentElement; const result = controls.querySelector(".action-result");
      button.disabled = true; result.textContent = "发送中…";
      const hold = button.dataset.holdable === "true" ? Number(controls.querySelector(".hold-input").value) : undefined;
      try { const response = await fetch("/api/actions/trigger", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action_name: button.dataset.action, hold_ms: hold }) }); const data = await response.json(); result.textContent = data.ok ? `返回 ${data.status}` : data.error; } catch (error) { result.textContent = String(error); } finally { button.disabled = false; }
    }));
  } catch (error) { $("actionsBody").innerHTML = `<div class="empty-line">动作列表读取失败：${esc(error)}</div>`; }
}

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text);
  }
  return new Promise((resolve, reject) => {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    try {
      document.execCommand("copy");
      resolve();
    } catch (error) {
      reject(error);
    } finally {
      textarea.remove();
    }
  });
}

$("rawDetails").addEventListener("toggle", renderRaw);
$("copyRaw").addEventListener("click", async () => {
  const button = $("copyRaw");
  try {
    await copyText(JSON.stringify({ meta, state }, null, 2));
    button.textContent = "已复制";
  } catch {
    button.textContent = "复制失败";
  }
  setTimeout(() => {
    button.textContent = "复制 JSON";
  }, 1400);
});

if (isFileMode) {
  serverStatus = { code: "preview", error: null };
  const waitingTitle = document.querySelector("#waitingCard h2");
  const waitingText = document.querySelector("#waitingCard p");
  if (waitingTitle) waitingTitle.textContent = "尚未连接采集器";
  if (waitingText) {
    waitingText.textContent =
      "先运行采集命令，再在浏览器打开 http://127.0.0.1:3942。当前页面仅预览界面。";
  }
}

renderStatus();
renderBanner();
renderMeta();
renderAge();
if (!isFileMode) {
  setInterval(renderAge, 1000);
  connectEvents();
  loadActions();
}
