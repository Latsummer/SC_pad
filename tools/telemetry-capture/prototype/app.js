const $ = (id) => document.getElementById(id);
const get = (object, path, fallback = null) => path.split(".").reduce((value, key) => value?.[key], object) ?? fallback;
const percent = (value, fallback = 100) => {
  if (typeof value === "number" && value >= 0 && value <= 1) return value * 100;
  const current = typeof value === "object" ? value?.current : value;
  const max = typeof value === "object" ? value?.max : 100;
  if (!Number.isFinite(Number(current))) return fallback;
  return Math.max(0, Math.min(100, Number(current) / (Number(max) || 100) * 100));
};
const text = (value, fallback = "—") => value == null || value === "" ? fallback : String(value);

function frameContext(frame) {
  const rawVehicle = get(frame, "vehicle");
  return {
    actor: get(frame, "actor.state") ?? get(frame, "actor", {}),
    vehicle: rawVehicle?.state ?? rawVehicle ?? null,
  };
}

function seatLabel(seatName) {
  const name = text(seatName, "");
  if (/TractorLeft/i.test(name)) return "左牵引位";
  if (/TractorRight/i.test(name)) return "右牵引位";
  if (/Turret.*Right/i.test(name)) return "右炮塔";
  if (/Turret.*Left/i.test(name)) return "左炮塔";
  if (/Turret.*Front/i.test(name)) return "前炮塔";
  if (/Turret/i.test(name)) return "炮塔";
  if (/Pilot|SeatDash|SCItem_Seat/i.test(name)) return "驾驶座";
  return "座位";
}

function vehicleLabel(vehicle) {
  const name = text(vehicle?.name, "");
  return name.split(/\r?\n/)[0].trim() || "载具";
}

function locomotionLabel(locomotion) {
  if (locomotion === "ON_FOOT") return "步行";
  if (locomotion === "EVA") return "EVA";
  if (locomotion === "SEATED") return "在座";
  return text(locomotion, "未知");
}

function formatOffset(milliseconds) {
  const total = Math.max(0, Math.round((Number(milliseconds) || 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value) => String(value).padStart(2, "0");
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

function finiteNumber(value) {
  if (value == null || value === "" || typeof value === "boolean") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function gaugePercent(value) {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    return Math.max(0, Math.min(100, value >= 0 && value <= 1 ? value * 100 : value));
  }
  const current = finiteNumber(value?.current);
  if (current == null) return null;
  const rawMax = finiteNumber(value?.max);
  const max = rawMax != null && rawMax > 0 ? rawMax : 100;
  return Math.max(0, Math.min(100, current / max * 100));
}

function formatTemperature(value) {
  const number = finiteNumber(value);
  return number == null ? "—" : `${number.toFixed(1)}°C`;
}

function formatMeasurement(value, digits, unit = "") {
  const number = finiteNumber(value);
  return number == null ? "—" : `${number.toFixed(digits)}${unit}`;
}

function detectStages(recording) {
  const result = [];
  if (!recording.length) return result;

  const baseTime = Number(recording[0]?.received_at_unix_ms);
  const addStage = (index, label, kind) => {
    const previous = result[result.length - 1];
    if (previous?.index === index) return;
    const receivedAt = Number(recording[index]?.received_at_unix_ms);
    result.push({
      index,
      label,
      kind,
      offsetMs: Number.isFinite(baseTime) && Number.isFinite(receivedAt) ? Math.max(0, receivedAt - baseTime) : 0,
    });
  };

  const first = frameContext(recording[0]);
  let seatedWithVehicle = first.actor?.locomotion === "SEATED" && Boolean(first.vehicle);
  let activeSeat = seatedWithVehicle
    ? `${text(first.actor?.seat_name, "")}|${text(first.vehicle?.name, "")}|${text(first.vehicle?.class_name, "")}`
    : null;

  if (seatedWithVehicle) {
    addStage(0, `录制开始 · ${vehicleLabel(first.vehicle)} · ${seatLabel(first.actor?.seat_name)}`, "start");
  } else {
    addStage(0, "录制开始", "start");
  }

  let previousLocomotion = null;
  let previousGameState = null;
  let leftGame = false;

  recording.forEach((frame, index) => {
    const { actor, vehicle } = frameContext(frame);
    const locomotion = actor?.locomotion || null;
    const gameState = get(frame, "game.state") || null;

    if (gameState && gameState !== previousGameState) {
      if (gameState === "IN_GAME" && previousGameState !== "IN_GAME") {
        addStage(index, "进入游戏", "game");
      } else if (gameState === "FRONT_END" && previousGameState === "IN_GAME" && !leftGame) {
        addStage(index, "离开游戏 · 主菜单", "game");
        leftGame = true;
      }
    }
    if (gameState) previousGameState = gameState;

    if (locomotion === "SEATED" && vehicle) {
      const identity = `${text(actor?.seat_name, "")}|${text(vehicle?.name, "")}|${text(vehicle?.class_name, "")}`;
      if (!seatedWithVehicle) {
        addStage(index, `上座位 · ${vehicleLabel(vehicle)} · ${seatLabel(actor?.seat_name)}`, "seat-enter");
        seatedWithVehicle = true;
        activeSeat = identity;
      } else if (identity !== activeSeat) {
        addStage(index, `换座 · ${vehicleLabel(vehicle)} · ${seatLabel(actor?.seat_name)}`, "seat-change");
        activeSeat = identity;
      }
    } else if (locomotion && locomotion !== "SEATED") {
      if (seatedWithVehicle) {
        addStage(index, `下座位 · ${locomotionLabel(locomotion)}`, "seat-leave");
        seatedWithVehicle = false;
        activeSeat = null;
      }
      if (previousLocomotion && previousLocomotion !== "EVA" && locomotion === "EVA") {
        addStage(index, "进入 EVA", "eva");
      } else if (previousLocomotion === "EVA" && locomotion !== "EVA") {
        addStage(index, `退出 EVA · ${locomotionLabel(locomotion)}`, "eva");
      }
    }

    if (locomotion) previousLocomotion = locomotion;
  });

  return result;
}

const SHIELD_CENTER = 130;
const SHIELD_RADIUS = 98;
const SHIELD_EXPONENT = 2.7;
const SHIELD_MAX_SPAN = 70;
const SHIELD_SEGMENTS = [
  { key: "front", label: "FRONT", angle: -90 },
  { key: "back", label: "BACK", angle: 90 },
  { key: "left", label: "LEFT", angle: 180 },
  { key: "right", label: "RIGHT", angle: 0 },
];

function shieldPoint(angle) {
  const radians = angle * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const power = 2 / SHIELD_EXPONENT;
  return [
    SHIELD_CENTER + SHIELD_RADIUS * Math.sign(cosine) * Math.pow(Math.abs(cosine), power),
    SHIELD_CENTER + SHIELD_RADIUS * Math.sign(sine) * Math.pow(Math.abs(sine), power),
  ];
}

function shieldArcPath(centerAngle, ratio) {
  const span = SHIELD_MAX_SPAN * ratio;
  if (span <= 0) return "";
  const steps = Math.max(2, Math.ceil(span / 2));
  const commands = [];
  for (let step = 0; step <= steps; step += 1) {
    const angle = centerAngle - span / 2 + span * step / steps;
    const [x, y] = shieldPoint(angle);
    commands.push(`${step === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`);
  }
  return commands.join(" ");
}

function shieldColor(ratio) {
  const value = Math.max(0, Math.min(1, ratio));
  const hue = 188 * Math.pow(value, 1.7);
  const saturation = 78 + (1 - value) * 14;
  const lightness = 62 - (1 - value) * 2;
  return `hsl(${hue.toFixed(1)}, ${saturation.toFixed(1)}%, ${lightness.toFixed(1)}%)`;
}

const ANNUNCIATOR_STATES = {
  1: "NOMINAL",
  2: "OFF",
  3: "MINOR_FLASHING",
  4: "MINOR_ON",
  5: "MAJOR_FLASHING",
  6: "MAJOR_ON",
};

function annunciatorInfo(raw) {
  const numericState = typeof raw === "number" ? ANNUNCIATOR_STATES[raw] : raw;
  const state = text(numericState, "UNSPECIFIED").toUpperCase().replace(/^ANNUNCIATOR_STATE_/, "");
  const isAlert = state.startsWith("MINOR") || state.startsWith("MAJOR");
  const isFlashing = state.endsWith("_FLASHING");
  if (isAlert) {
    const isMajor = state.startsWith("MAJOR");
    return {
      state,
      alert: true,
      severity: isMajor ? "major" : "minor",
      flashing: isFlashing,
      label: `${isMajor ? "严重" : "轻微"}告警 · ${isFlashing ? "闪烁" : "常亮"}`,
    };
  }
  if (state === "NOMINAL") return { state, alert: false, flashing: false, label: "正常" };
  if (state === "OFF") return { state, alert: false, flashing: false, off: true, label: "关闭" };
  return { state, alert: false, flashing: false, unknown: true, label: "未知" };
}

let frames = [];
let frameIndex = 0;
let displayedFrameIndex = 0;
let stages = [];
let timer = null;
let mode = "ship";
const PROCESS_FALLBACK_MS = 30_000;
const GEAR_PREVIEW_MS = 1_500;
const QUANTUM_ALIGN_PREVIEW_MS = 800;
const QUANTUM_COOLDOWN_PREVIEW_MS = 900;
let lastDoorOpenState = null;
let doorPending = null;
let doorFallbackState = null;
let presentedFrame = null;
let gearPreview = null;
let quantumPreview = null;
let togglePreviews = new Map();

const POWER_CONTROLS = [
  { key: "powerplants", controlId: "masterPowerControl", valueId: "masterPower" },
  { key: "shield_generators", controlId: "shieldPowerControl", valueId: "shieldPower" },
  { key: "engines", controlId: "enginePowerControl", valueId: "enginePower" },
  { key: "weapons", controlId: "weaponPowerControl", valueId: "weaponPower" },
];

function paintDoorProcess(state, transitioning = false) {
  const card = $("doorControl");
  const opened = state === "OPENED";
  const closed = state === "CLOSED";
  card.setAttribute("aria-busy", String(transitioning));
  card.classList.toggle("is-on", opened && !transitioning);
  card.classList.toggle("is-off", closed && !transitioning);
  card.classList.toggle("is-transitioning", transitioning);
  set("doorOpen", transitioning ? (opened ? "OPENING" : "CLOSING") : state);
  $("doorOpen").classList.toggle("is-open", opened && !transitioning);
}

function resetDoorProcess() {
  if (doorPending?.timer) clearTimeout(doorPending.timer);
  doorPending = null;
  doorFallbackState = null;
  lastDoorOpenState = null;
}

function startDoorProcess(target) {
  if (!["OPENED", "CLOSED"].includes(target)) return;
  if (doorPending?.target === target) return;
  if (doorPending?.timer) clearTimeout(doorPending.timer);
  doorFallbackState = null;
  const entry = { target, timer: null };
  entry.timer = setTimeout(() => {
    if (doorPending !== entry) return;
    doorPending = null;
    doorFallbackState = target;
    paintDoorProcess(target);
  }, PROCESS_FALLBACK_MS);
  doorPending = entry;
  paintDoorProcess(target, true);
}

function renderDoorProcess(rawState) {
  if (doorPending) {
    if (rawState === doorPending.target) {
      clearTimeout(doorPending.timer);
      doorPending = null;
      doorFallbackState = null;
      paintDoorProcess(rawState);
    }
    lastDoorOpenState = rawState;
    return;
  }
  if (doorFallbackState) {
    const telemetryMovedOn = lastDoorOpenState != null && rawState !== lastDoorOpenState;
    if (rawState === doorFallbackState || telemetryMovedOn) {
      doorFallbackState = null;
      paintDoorProcess(rawState);
    }
    lastDoorOpenState = rawState;
    return;
  }
  paintDoorProcess(rawState);
  lastDoorOpenState = rawState;
}

function toggleDoorPreview() {
  const displayedState = doorPending?.target ?? doorFallbackState ?? lastDoorOpenState;
  startDoorProcess(displayedState === "OPENED" ? "CLOSED" : "OPENED");
}

function clearGearPreview() {
  if (gearPreview?.timer) clearTimeout(gearPreview.timer);
  gearPreview = null;
}

function clearQuantumPreview() {
  quantumPreview?.timers.forEach((timer) => clearTimeout(timer));
  quantumPreview = null;
}

function clearTogglePreviews(frame = null) {
  if (frame == null) {
    togglePreviews.clear();
    return;
  }
  togglePreviews.forEach((preview, key) => {
    if (preview.frame !== frame) togglePreviews.delete(key);
  });
}

function resetControlPreviews() {
  clearGearPreview();
  clearQuantumPreview();
  clearTogglePreviews();
}

function paintGearState(state) {
  set("gear", state);
  const card = $("gearControl");
  const transitioning = state === "DEPLOYING" || state === "RETRACTING";
  card.setAttribute("aria-busy", String(transitioning));
  card.classList.toggle("is-on", state === "DEPLOYED");
  card.classList.toggle("is-off", state === "RETRACTED");
  card.classList.toggle("is-transitioning", transitioning);
}

function paintQuantumState(state) {
  set("quantum", state);
  const card = $("quantumControl");
  const transitioning = state === "ALIGNING" || state === "COOLDOWN";
  card.setAttribute("aria-busy", String(transitioning));
  card.classList.toggle("is-on", state === "TRAVELING");
  card.classList.toggle("is-off", state === "OFF");
  card.classList.toggle("is-transitioning", transitioning);
}

function flightSettingActive(vehicle, key) {
  const setting = get(vehicle, `flight.settings.${key}`);
  if (typeof setting === "boolean") return setting;
  if (typeof setting?.active === "boolean") return setting.active;
  return null;
}

function paintToggleState(controlId, valueId, active) {
  const card = $(controlId);
  card.classList.toggle("is-on", active === true);
  card.classList.toggle("is-off", active === false);
  card.setAttribute("aria-pressed", String(active === true));
  set(valueId, active == null ? "—" : active ? "ON" : "OFF");
}

function previewFlightMode(key) {
  if (!presentedFrame) return;
  const vehicle = frameContext(presentedFrame).vehicle;
  const preview = togglePreviews.get(key);
  const current = preview?.frame === presentedFrame ? preview.active : flightSettingActive(vehicle, key);
  if (typeof current !== "boolean") return;
  const next = !current;
  togglePreviews.set(key, { frame: presentedFrame, active: next });
  if (key === "ifcs_coupled") paintToggleState("coupledControl", "coupled", next);
  if (key === "ifcs_cruise_mode") paintToggleState("cruiseControl", "cruise", next);
}

function powerActive(vehicle, key) {
  const value = get(vehicle, `power.${key}`);
  return typeof value === "boolean" ? value : null;
}

function previewPower(key, controlId, valueId) {
  if (!presentedFrame) return;
  const vehicle = frameContext(presentedFrame).vehicle;
  const previewKey = `power.${key}`;
  const preview = togglePreviews.get(previewKey);
  const current = preview?.frame === presentedFrame ? preview.active : powerActive(vehicle, key);
  if (typeof current !== "boolean") return;
  const next = !current;
  togglePreviews.set(previewKey, { frame: presentedFrame, active: next });
  paintToggleState(controlId, valueId, next);
}

function previewGearState() {
  if (!presentedFrame) return;
  const rawGear = text(get(frameContext(presentedFrame).vehicle, "flight.state.gear"), "—");
  const current = gearPreview?.frame === presentedFrame ? gearPreview.state : rawGear;
  if (!["DEPLOYED", "RETRACTED"].includes(current)) return;
  clearGearPreview();
  const target = current === "DEPLOYED" ? "RETRACTED" : "DEPLOYED";
  const transitioning = target === "RETRACTED" ? "RETRACTING" : "DEPLOYING";
  gearPreview = { frame: presentedFrame, state: transitioning, timer: null };
  paintGearState(transitioning);
  gearPreview.timer = setTimeout(() => {
    if (gearPreview?.frame !== presentedFrame) return;
    gearPreview.state = target;
    gearPreview.timer = null;
    paintGearState(target);
  }, GEAR_PREVIEW_MS);
}

function previewQuantumState() {
  if (!presentedFrame) return;
  const rawQuantum = text(get(frameContext(presentedFrame).vehicle, "quantum_travel.state"), "READY").toUpperCase();
  const current = quantumPreview?.frame === presentedFrame ? quantumPreview.state : rawQuantum;
  if (["ALIGNING", "COOLDOWN"].includes(current)) return;
  clearQuantumPreview();
  if (current === "TRAVELING") {
    quantumPreview = { frame: presentedFrame, state: "OFF", timers: [] };
    paintQuantumState("OFF");
    return;
  }
  quantumPreview = { frame: presentedFrame, state: "ALIGNING", timers: [] };
  paintQuantumState("ALIGNING");
  quantumPreview.timers.push(setTimeout(() => {
    if (quantumPreview?.frame !== presentedFrame) return;
    quantumPreview.state = "COOLDOWN";
    paintQuantumState("COOLDOWN");
  }, QUANTUM_ALIGN_PREVIEW_MS));
  quantumPreview.timers.push(setTimeout(() => {
    if (quantumPreview?.frame !== presentedFrame) return;
    quantumPreview.state = "TRAVELING";
    paintQuantumState("TRAVELING");
  }, QUANTUM_ALIGN_PREVIEW_MS + QUANTUM_COOLDOWN_PREVIEW_MS));
}

function mockFrame() {
  return {
    actor: {
      state: {
        locomotion: "ON_FOOT",
        crew_role: "PILOT",
        operator_mode: "COMBAT",
        uec_balance: 184920,
        player_name: "LeozoeL",
        crime_stat: 0,
        location: { hierarchy: ["STANTON", "CRUSADER", "ORISON"], jurisdiction: { display_name: "UEE" }, armistice_zone: true },
        tracked_contract: {
          revision: 1,
          pending: false,
          details: {
            title: "高难度货物找回",
            giver_name: "红风物流",
            current_objective: { text: "找回货物 2 / 5" },
            objectives_completed: 2,
            objectives_total: 5,
          },
        },
      },
      vitals: {
        health: { current: 100, max: 100 },
        oxygen: { current: 98, max: 100 },
        hunger: { current: 84, max: 100 },
        thirst: { current: 76, max: 100 },
        body_temperature: { current: 36.5, max: 100 },
        heart_rate: 72,
        gravity: 1,
        pressure: 1,
        intoxication_level: 0,
      },
      environment: { external_temperature: 21, ambient_radiation_rate: 0, breathable_atmosphere: true },
    },
    vehicle: {
      state: {
        master_mode: { mode: "SCM", spooled: true },
        flight: {
          state: { gear: "DEPLOYED", is_landed: true, vtol: "RETRACTED" },
          settings: {
            ifcs_coupled: { enabled: true, active: true },
            ifcs_cruise_mode: { enabled: true, active: false },
          },
        },
        lights_enabled: true,
        doors: { open_state: "CLOSED", lock_state: "LOCKED" },
        health: { current: 100, max: 100 },
        shields: { level: 1, faces: [1, 1, 1, 1] },
        quantum_travel: { state: "IDLE", eta_seconds: null },
        power: {
          powerplants: true,
          engines: true,
          weapons: true,
          coolers: true,
          life_support: true,
          gravity_generators: false,
          sensors: true,
          shield_generators: true,
          shield_emitters: true,
        },
        annunciators: {
          // Covers every visual state so alert styling can be previewed.
          pwr: "NOMINAL",
          wpn: "MINOR_ON",
          thr: "MINOR_FLASHING",
          shld: "NOMINAL",
          cool: "OFF",
          qdrv: "OFF",
          radr: "NOMINAL",
          prox: "MAJOR_ON",
          hit: "MAJOR_FLASHING",
          misl: "NOMINAL",
        },
      },
    },
  };
}

const MOCK_FRAME_DELAY_MS = 900;
const MOCK_TIMELINE = [
  { hull: 100, operator: "COMBAT", gear: "DEPLOYED", landed: true, lights: true, doorOpen: "CLOSED", doorLock: "LOCKED", quantum: "IDLE" },
  { hull: 92, operator: "COMBAT", gear: "DEPLOYED", landed: true, lights: true, doorOpen: "CLOSED", doorLock: "LOCKED", quantum: "IDLE" },
  { hull: 84, operator: "MISSILE", gear: "DEPLOYED", landed: true, lights: true, doorOpen: "CLOSED", doorLock: "LOCKED", quantum: "IDLE" },
  { hull: 76, operator: "MISSILE", gear: "RETRACTING", landed: false, lights: true, doorOpen: "CLOSED", doorLock: "LOCKED", quantum: "IDLE" },
  { hull: 68, operator: "MINING", gear: "RETRACTING", landed: false, lights: true, coupled: false, doorOpen: "CLOSED", doorLock: "LOCKED", quantum: "IDLE" },
  { hull: 60, operator: "MINING", gear: "RETRACTED", landed: false, lights: true, coupled: false, cruise: true, doorOpen: "CLOSED", doorLock: "LOCKED", quantum: "IDLE" },
  { hull: 52, operator: "SALVAGE", gear: "RETRACTED", landed: false, lights: false, cruise: true, doorOpen: "CLOSED", doorLock: "LOCKED", quantum: "IDLE" },
  { hull: 45, operator: "SALVAGE", gear: "DEPLOYING", landed: false, lights: false, cruise: true, doorOpen: "CLOSED", doorLock: "LOCKED", quantum: "IDLE" },
  { hull: 38, operator: "COMBAT", gear: "DEPLOYING", landed: false, lights: false, cruise: true, doorOpen: "CLOSED", doorLock: "LOCKED", quantum: "IDLE" },
  { hull: 30, operator: "COMBAT", gear: "DEPLOYED", landed: false, lights: false, doorOpen: "CLOSED", doorLock: "UNLOCKED", quantum: "IDLE", doorCommand: "OPENED" },
  { hull: 30, operator: "COMBAT", gear: "DEPLOYED", landed: false, lights: false, doorOpen: "CLOSED", doorLock: "UNLOCKED", quantum: "IDLE" },
  { hull: 30, operator: "COMBAT", gear: "DEPLOYED", landed: false, lights: false, doorOpen: "OPENED", doorLock: "UNLOCKED", quantum: "IDLE" },
  { hull: 30, operator: "QUANTUM_NAVIGATION", gear: "DEPLOYED", landed: false, lights: false, doorOpen: "OPENED", doorLock: "UNLOCKED", quantum: "IDLE", doorCommand: "CLOSED" },
  { hull: 30, operator: "QUANTUM_NAVIGATION", gear: "DEPLOYED", landed: false, lights: false, doorOpen: "OPENED", doorLock: "UNLOCKED", quantum: "IDLE" },
  { hull: 30, operator: "QUANTUM_NAVIGATION", gear: "DEPLOYED", landed: false, lights: false, doorOpen: "CLOSED", doorLock: "UNLOCKED", quantum: "IDLE" },
  { hull: 28, operator: "QUANTUM_NAVIGATION", gear: "DEPLOYED", landed: true, lights: false, doorOpen: "CLOSED", doorLock: "LOCKED", quantum: "IDLE" },
  { hull: 25, operator: "COMBAT", gear: "DEPLOYED", landed: true, lights: false, doorOpen: "CLOSED", doorLock: "LOCKED", quantum: "OFF" },
  { hull: 22, operator: "COMBAT", gear: "DEPLOYED", landed: true, lights: false, doorOpen: "CLOSED", doorLock: "LOCKED", quantum: "ALIGNING" },
  { hull: 20, operator: "COMBAT", gear: "DEPLOYED", landed: true, lights: false, doorOpen: "CLOSED", doorLock: "LOCKED", quantum: "ALIGNING" },
  { hull: 18, operator: "COMBAT", gear: "DEPLOYED", landed: true, lights: false, doorOpen: "CLOSED", doorLock: "LOCKED", quantum: "COOLDOWN" },
  { hull: 15, operator: "QUANTUM_NAVIGATION", gear: "DEPLOYED", landed: true, lights: false, doorOpen: "CLOSED", doorLock: "LOCKED", quantum: "TRAVELING" },
  { hull: 12, operator: "QUANTUM_NAVIGATION", gear: "DEPLOYED", landed: true, lights: false, doorOpen: "CLOSED", doorLock: "LOCKED", quantum: "TRAVELING" },
  { hull: 8, operator: "QUANTUM_NAVIGATION", gear: "DEPLOYED", landed: true, lights: false, doorOpen: "CLOSED", doorLock: "LOCKED", quantum: "COOLDOWN" },
  { hull: 4, operator: "COMBAT", gear: "DEPLOYED", landed: true, lights: false, doorOpen: "CLOSED", doorLock: "LOCKED", quantum: "IDLE" },
  { hull: 0, operator: "COMBAT", gear: "DEPLOYED", landed: true, lights: false, doorOpen: "CLOSED", doorLock: "LOCKED", quantum: "OFF" },
];

function buildMockFrames() {
  const baseTime = 1_700_000_000_000;
  return MOCK_TIMELINE.map((sample, index) => {
    const frame = mockFrame();
    const vehicle = frame.vehicle.state;
    frame.received_at_unix_ms = baseTime + index * MOCK_FRAME_DELAY_MS;
    frame.actor.state.operator_mode = sample.operator;
    vehicle.health.current = sample.hull;
    vehicle.flight.state.gear = sample.gear;
    vehicle.flight.state.is_landed = sample.landed;
    vehicle.lights_enabled = sample.lights;
    vehicle.doors.open_state = sample.doorOpen;
    vehicle.doors.lock_state = sample.doorLock;
    vehicle.quantum_travel.state = sample.quantum;
    vehicle.flight.settings.ifcs_coupled.active = sample.coupled ?? true;
    vehicle.flight.settings.ifcs_cruise_mode.active = sample.cruise ?? false;
    if (sample.doorCommand) frame.__mockDoorCommand = sample.doorCommand;
    return frame;
  });
}

function set(id, value) { $(id).textContent = value; }

const VITAL_DIALS = [
  ["vitalHealth", "vitalHealthRing", "health"],
  ["vitalOxygen", "vitalOxygenRing", "oxygen"],
  ["vitalHunger", "vitalHungerRing", "hunger"],
  ["vitalThirst", "vitalThirstRing", "thirst"],
];
const INTOXICATION_LABELS = ["SOBER", "MILD", "INTOXICATED", "OVERDOSE"];

function applyStatusClass(node, status) {
  node.classList.toggle("is-ok", status === "ok");
  node.classList.toggle("is-warn", status === "warn");
  node.classList.toggle("is-danger", status === "danger");
}

function renderVitalDial(valueId, ringId, rawValue) {
  const value = gaugePercent(rawValue);
  const ratio = value == null ? null : value / 100;
  const progress = $(ringId);
  progress.closest(".vital-ring").style.color = ratio == null ? "" : shieldColor(ratio);
  progress.style.strokeDashoffset = ratio == null ? "100" : String(100 - ratio * 100);
  set(valueId, value == null ? "—" : `${Math.round(value)}%`);
  return value;
}

function renderWalkState(frame, actor) {
  const vitals = get(frame, "actor.vitals", {}) || {};
  const environment = get(frame, "actor.environment", {}) || {};
  const vitalValues = VITAL_DIALS.map(([valueId, ringId, key]) => renderVitalDial(valueId, ringId, vitals[key]));
  const measuredVitals = vitalValues.filter((value) => value != null);
  const lowestVital = measuredVitals.length ? Math.min(...measuredVitals) : null;
  const vitalsSummary = lowestVital == null
    ? { label: "NO DATA", status: null }
    : lowestVital < 20
      ? { label: "CRITICAL", status: "danger" }
      : lowestVital < 40
        ? { label: "ATTENTION", status: "warn" }
        : { label: "STABLE", status: "ok" };
  set("vitalsSummary", vitalsSummary.label);
  applyStatusClass($("vitalsSummary"), vitalsSummary.status);

  const bodyTemperature = finiteNumber(vitals.body_temperature?.current);
  const externalTemperature = finiteNumber(environment.external_temperature);
  const gravity = finiteNumber(vitals.gravity);
  const pressure = finiteNumber(vitals.pressure);
  const radiation = finiteNumber(environment.ambient_radiation_rate);
  const breathable = typeof environment.breathable_atmosphere === "boolean" ? environment.breathable_atmosphere : null;
  set("bodyTemperature", formatTemperature(bodyTemperature));
  set("externalTemperature", formatTemperature(externalTemperature));
  applyStatusClass($("externalTemperature"), externalTemperature != null && (externalTemperature <= -20 || externalTemperature >= 50) ? "warn" : null);
  set("atmosphereReading", breathable == null ? "—" : breathable ? "BREATHABLE" : "SUIT ONLY");
  applyStatusClass($("atmosphereReading"), breathable == null ? null : breathable ? "ok" : "warn");
  set("gravityReading", formatMeasurement(gravity, 2, " G"));
  applyStatusClass($("gravityReading"), gravity == null ? null : gravity <= 0.05 ? "warn" : null);
  set("pressureReading", formatMeasurement(pressure, 2, " atm"));
  applyStatusClass($("pressureReading"), pressure == null ? null : pressure <= 0.05 ? "warn" : null);
  set("radiationReading", formatMeasurement(radiation, 3));
  applyStatusClass($("radiationReading"), radiation == null ? null : radiation > 0 ? "warn" : "ok");

  const hasEnvironmentData = [bodyTemperature, externalTemperature, gravity, pressure, radiation].some((value) => value != null) || breathable != null;
  const environmentCaution = breathable === false
    || (gravity != null && gravity <= 0.05)
    || (pressure != null && pressure <= 0.05)
    || (radiation != null && radiation > 0)
    || (externalTemperature != null && (externalTemperature <= -100 || externalTemperature >= 50));
  set("environmentStatus", !hasEnvironmentData ? "NO DATA" : environmentCaution ? "CAUTION" : "NOMINAL");
  applyStatusClass($("environmentStatus"), !hasEnvironmentData ? null : environmentCaution ? "warn" : "ok");

  set("playerName", text(actor.player_name, "UNKNOWN"));
  const crime = finiteNumber(actor.crime_stat);
  set("crimeStatus", crime == null ? "CRIME STAT —" : `CRIME STAT ${Math.round(crime)}`);
  applyStatusClass($("crimeStatus"), crime == null ? null : crime > 0 ? "danger" : "ok");
  const balance = finiteNumber(actor.uec_balance);
  set("uec", balance == null ? "—" : Math.round(balance).toLocaleString("en-US"));

  const locomotion = text(actor.locomotion, "UNKNOWN").toUpperCase();
  const locomotionDisplay = locomotion === "ON_FOOT" ? "ON FOOT" : locomotion;
  set("walkModeBadge", locomotionDisplay);
  set("locomotionText", locomotionDisplay);
  const locomotionLed = $("locomotionLed");
  locomotionLed.classList.toggle("is-cyan", locomotion === "ON_FOOT");
  locomotionLed.classList.toggle("is-amber", locomotion === "EVA");
  locomotionLed.classList.toggle("is-on", locomotion === "SEATED");

  const intoxication = finiteNumber(vitals.intoxication_level);
  const intoxicationIndex = intoxication == null ? null : Math.max(0, Math.min(3, Math.round(intoxication)));
  const intoxicationChip = $("intoxicationChip");
  set("intoxicationChip", intoxicationIndex == null ? "UNKNOWN" : INTOXICATION_LABELS[intoxicationIndex]);
  intoxicationChip.classList.toggle("is-warn", intoxicationIndex === 1);
  intoxicationChip.classList.toggle("is-danger", intoxicationIndex != null && intoxicationIndex >= 2);

  const hierarchy = get(actor, "location.hierarchy", []);
  const locationNames = Array.isArray(hierarchy)
    ? hierarchy.map((item) => typeof item === "string" ? item : item?.display_name || item?.id || "").filter(Boolean)
    : [];
  set("locationLevels", locationNames.length ? `${locationNames.length} LEVELS` : "—");
  set("locationParents", locationNames.length > 1 ? locationNames.slice(0, -1).join("  ›  ") : "—");
  set("locationPrimary", locationNames.length ? locationNames[locationNames.length - 1] : "LOCATION UNKNOWN");
  const jurisdiction = get(actor, "location.jurisdiction.display_name");
  set("jurisdiction", text(jurisdiction, "NONE"));
  $("jurisdiction").classList.toggle("is-muted", !jurisdiction);
  const armistice = get(actor, "location.armistice_zone");
  const armisticeKnown = typeof armistice === "boolean";
  set("armisticeText", armisticeKnown ? armistice ? "YES" : "NO" : "—");
  $("armistice").className = armisticeKnown ? armistice ? "is-on" : "is-muted" : "is-muted";
  $("armisticeLed").classList.toggle("is-on", armistice === true);

  const contract = actor.tracked_contract;
  const contractStatus = $("contractStatus");
  if (!contract || typeof contract !== "object") {
    $("contractEmpty").classList.remove("hidden");
    $("contractDetails").classList.add("hidden");
    contractStatus.textContent = "NONE";
    contractStatus.className = "";
    return;
  }
  const details = contract.details && typeof contract.details === "object" ? contract.details : {};
  const pending = Boolean(contract.pending);
  $("contractEmpty").classList.add("hidden");
  $("contractDetails").classList.remove("hidden");
  contractStatus.textContent = pending ? "SYNCING" : "ACTIVE";
  contractStatus.className = pending ? "is-pending" : "is-active";
  set("contractTitle", text(details.title, pending ? "合同同步中" : "未命名合同"));
  set("contractGiver", text(details.giver_name, "UNKNOWN ISSUER"));
  set("contractObjective", text(details.current_objective?.text, pending ? "等待合同详情同步" : "无当前目标"));
  const completed = Math.max(0, Math.floor(finiteNumber(details.objectives_completed) ?? 0));
  const total = Math.max(0, Math.floor(finiteNumber(details.objectives_total) ?? 0));
  set("contractProgressLabel", total > 0 ? `${completed} / ${total}` : "—");
  $("contractProgressBar").style.width = total > 0 ? `${Math.min(100, completed / total * 100)}%` : "0%";
}

function render(frame) {
  const { actor, vehicle } = frameContext(frame);
  const shields = vehicle?.shields;
  const faces = Array.isArray(shields?.faces) ? shields.faces : [];
  const values = faces.length ? faces.map(percent) : [percent(shields?.level)];
  const hull = vehicle?.health == null ? null : percent(vehicle.health);

  const operatorMode = text(get(actor, "operator_mode"), "—");
  const rawGear = text(get(vehicle, "flight.state.gear"), "—");
  const gear = gearPreview?.frame === frame ? gearPreview.state : rawGear;
  const lights = get(vehicle, "lights_enabled") ? "ON" : "OFF";
  const doorOpen = text(get(vehicle, "doors.open_state"), "—");
  const doorLock = text(get(vehicle, "doors.lock_state"), "—");
  paintGearState(gear);
  set("lights", lights);
  const rawCoupled = flightSettingActive(vehicle, "ifcs_coupled");
  const coupledPreview = togglePreviews.get("ifcs_coupled");
  const coupled = coupledPreview?.frame === frame ? coupledPreview.active : rawCoupled;
  paintToggleState("coupledControl", "coupled", coupled);
  const rawCruise = flightSettingActive(vehicle, "ifcs_cruise_mode");
  const cruisePreview = togglePreviews.get("ifcs_cruise_mode");
  const cruise = cruisePreview?.frame === frame ? cruisePreview.active : rawCruise;
  paintToggleState("cruiseControl", "cruise", cruise);
  POWER_CONTROLS.forEach(({ key, controlId, valueId }) => {
    const raw = powerActive(vehicle, key);
    const preview = togglePreviews.get(`power.${key}`);
    const active = preview?.frame === frame ? preview.active : raw;
    paintToggleState(controlId, valueId, active);
  });
  set("doorLock", doorLock);
  $("doorLock").classList.toggle("warn", doorLock === "UNLOCKED");
  renderDoorProcess(doorOpen);
  const isMissileMode = operatorMode === "MISSILE";
  const hasExtractionMode = operatorMode === "MINING" || operatorMode === "SALVAGE";
  $("missileControl").classList.toggle("is-active", isMissileMode);
  set("missile", isMissileMode ? "ON" : "OFF");
  $("extractionControl").classList.toggle("is-active", hasExtractionMode);
  set("extraction", hasExtractionMode ? operatorMode : "OFF");
  set("shieldMode", faces.length > 1 ? `${faces.length} FACES` : "BUBBLE");
  const arcsHost = $("shieldArcs");
  const labelsHost = $("shieldLabels");
  arcsHost.replaceChildren();
  labelsHost.replaceChildren();

  const addArc = (segment, ratio, color) => {
    const pathData = shieldArcPath(segment.angle, ratio);
    if (!pathData) return;
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("class", "shield-arc");
    path.setAttribute("d", pathData);
    path.dataset.face = segment.key;
    path.style.color = color;
    arcsHost.appendChild(path);
  };

  const addLabel = (position, label, value, color, valueId = null) => {
    const node = document.createElement("span");
    node.className = `shield-label ${position}`;
    const caption = document.createElement("small");
    caption.textContent = label;
    const number = document.createElement("b");
    number.textContent = `${Math.round(value)}%`;
    number.style.color = color;
    if (valueId) number.id = valueId;
    node.append(caption, number);
    labelsHost.appendChild(node);
  };

  if (faces.length > 1) {
    faces.forEach((face, index) => {
      const segment = SHIELD_SEGMENTS[index];
      if (!segment) return;
      const value = values[index];
      const ratio = Math.max(0, Math.min(1, value / 100));
      const color = shieldColor(ratio);
      addArc(segment, ratio, color);
      addLabel(segment.key, segment.label, value, color);
    });
  } else {
    const value = values[0];
    const ratio = Math.max(0, Math.min(1, value / 100));
    const color = shieldColor(ratio);
    SHIELD_SEGMENTS.forEach((segment) => addArc(segment, ratio, color));
    addLabel("bubble", "OVERALL", value, color, "shieldTotal");
  }
  const hullRounded = hull == null ? null : Math.round(hull);
  set("hull", hullRounded == null ? "—" : `${hullRounded}%`);
  $("hullMeter").style.width = hull == null ? "0%" : `${hull}%`;
  if (hull == null) {
    $("hullCore").style.removeProperty("--hull-level-color");
  } else {
    $("hullCore").style.setProperty("--hull-level-color", shieldColor(hull / 100));
  }
  const rawQuantumState = text(get(vehicle, "quantum_travel.state"), "READY").toUpperCase();
  const quantumState = quantumPreview?.frame === frame ? quantumPreview.state : rawQuantumState;
  paintQuantumState(quantumState);
  const eta = get(vehicle, "quantum_travel.eta_seconds");
  set("eta", Number.isFinite(Number(eta)) ? `${Math.round(eta)}s` : "--:--");
  set("vtol", text(get(vehicle, "flight.state.vtol"), "OFF"));
  const isLanded = Boolean(get(vehicle, "flight.state.is_landed"));
  $("landedLed").classList.toggle("is-on", isLanded);
  $("landedStatus").setAttribute("aria-label", isLanded ? "LANDED 已着陆" : "LANDED 未着陆");

  const annunciators = vehicle?.annunciators || {};
  let activeAlerts = 0;
  let minorAlerts = 0;
  let majorAlerts = 0;
  document.querySelectorAll(".annunciator").forEach((node) => {
    const info = annunciatorInfo(annunciators[node.dataset.key]);
    node.dataset.state = info.state;
    node.classList.toggle("is-alert", info.alert);
    node.classList.toggle("is-minor", info.severity === "minor");
    node.classList.toggle("is-major", info.severity === "major");
    node.classList.toggle("is-flashing", info.flashing);
    node.classList.toggle("is-off", Boolean(info.off));
    node.classList.toggle("is-unknown", Boolean(info.unknown));
    const description = `${node.dataset.name}：${info.label}`;
    node.setAttribute("aria-label", description);
    node.title = description;
    if (info.alert) {
      activeAlerts += 1;
      if (info.severity === "major") majorAlerts += 1;
      else minorAlerts += 1;
    }
  });
  const highestSeverity = majorAlerts > 0 ? "major" : minorAlerts > 0 ? "minor" : null;
  $("shipStatusPanel").classList.toggle("has-minor", highestSeverity === "minor");
  $("shipStatusPanel").classList.toggle("has-major", highestSeverity === "major");
  set("alertCount", `${activeAlerts} ACTIVE`);

  renderWalkState(frame, actor);
  const onFoot = actor.locomotion === "ON_FOOT" || actor.locomotion === "EVA";
  if (mode === "ship" && !vehicle) selectMode("walk");
  if (mode === "walk" && vehicle && !onFoot) selectMode("ship");
}

function presentFrame(frame) {
  if (gearPreview && gearPreview.frame !== frame) clearGearPreview();
  if (quantumPreview && quantumPreview.frame !== frame) clearQuantumPreview();
  clearTogglePreviews(frame);
  presentedFrame = frame;
  if (frame?.__mockDoorCommand && doorPending?.target !== frame.__mockDoorCommand) {
    startDoorProcess(frame.__mockDoorCommand);
  }
  render(frame);
}

function selectMode(next) {
  mode = next;
  document.querySelectorAll(".mode").forEach((button) => button.classList.toggle("active", button.dataset.mode === next));
  $("shipView").classList.toggle("hidden", next !== "ship");
  $("walkView").classList.toggle("hidden", next !== "walk");
  $("pageTitle").textContent = next.toUpperCase();
}

function previousStageIndex() {
  for (let index = stages.length - 1; index >= 0; index -= 1) {
    if (stages[index].index < displayedFrameIndex) return stages[index].index;
  }
  return null;
}

function nextStageIndex() {
  const next = stages.find((stage) => stage.index > displayedFrameIndex);
  return next ? next.index : null;
}

function updateStageNavigation(currentFrame = displayedFrameIndex) {
  const select = $("stageSelect");
  const previous = previousStageIndex();
  const next = nextStageIndex();
  $("prevStage").disabled = previous == null;
  $("nextStage").disabled = next == null;
  if (!stages.length) {
    $("stagePosition").textContent = "—";
    return;
  }
  let active = -1;
  for (let index = 0; index < stages.length; index += 1) {
    if (stages[index].index <= currentFrame) active = index;
    else break;
  }
  if (active >= 0 && document.activeElement !== select) select.value = String(active);
  $("stagePosition").textContent = active >= 0
    ? `阶段 ${active + 1} / ${stages.length}`
    : `帧 ${currentFrame + 1}`;
}

function rebuildStageOptions() {
  const select = $("stageSelect");
  select.replaceChildren();
  if (!stages.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "载入数据后自动识别阶段";
    select.append(option);
    select.disabled = true;
  } else {
    stages.forEach((stage, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = `${formatOffset(stage.offsetMs)} · ${stage.label} · #${stage.index + 1}`;
      select.append(option);
    });
    select.disabled = false;
  }
  updateStageNavigation(displayedFrameIndex);
}

function jumpToFrame(index) {
  if (!frames.length) return;
  const wasPlaying = Boolean(timer);
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  frameIndex = Math.max(0, Math.min(frames.length - 1, Number(index) || 0));
  displayedFrameIndex = frameIndex;
  resetDoorProcess();
  resetControlPreviews();
  presentFrame(frames[frameIndex]);
  updateStageNavigation(displayedFrameIndex);
  $("replayStatus").textContent = `已跳到 ${displayedFrameIndex + 1} / ${frames.length}`;
  if (wasPlaying) play();
}

function play() {
  if (!frames.length) return;
  if (timer) {
    clearTimeout(timer);
    timer = null;
    $("playButton").textContent = "播放";
    return;
  }
  $("playButton").textContent = "暂停";
  const tick = () => {
    if (frameIndex === 0 && displayedFrameIndex === frames.length - 1) resetDoorProcess();
    const current = frames[frameIndex];
    displayedFrameIndex = frameIndex;
    presentFrame(current);
    updateStageNavigation(displayedFrameIndex);
    const displayedIndex = frameIndex;
    frameIndex = (frameIndex + 1) % frames.length;
    const next = frames[frameIndex];
    $("replayStatus").textContent = `回放 ${displayedIndex + 1} / ${frames.length}`;
    const speed = Number($("speed").value);
    const currentAt = Number(current?.received_at_unix_ms);
    const nextAt = Number(next?.received_at_unix_ms);
    const recordedDelay = Number.isFinite(currentAt) && Number.isFinite(nextAt) && nextAt > currentAt
      ? Math.min(nextAt - currentAt, 2000)
      : 1000;
    timer = setTimeout(tick, recordedDelay / speed);
  };
  timer = setTimeout(tick, 0);
}

async function loadFile(file) {
  const content = (await file.text()).trim();
  let records;
  try {
    if (content.startsWith("[")) {
      records = JSON.parse(content);
    } else {
      try {
        const value = JSON.parse(content);
        records = Array.isArray(value) ? value : [value];
      } catch {
        records = content.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
      }
    }
  } catch {
    $("replayStatus").textContent = "JSON 解析失败";
    return;
  }
  if (records.some((value) => value && typeof value === "object" && value.protobuf_base64)) {
    $("replayStatus").textContent = "这是原始 Protobuf 录制，请先用 --decode-record 转换";
    return;
  }
  const nextFrames = records.filter((value) => value && typeof value === "object" && !value.record_type && (value.actor || value.vehicle));
  if (!nextFrames.length) {
    $("replayStatus").textContent = "没有可回放的界面快照";
    return;
  }
  if (timer) {
    clearTimeout(timer);
    timer = null;
    $("playButton").textContent = "播放";
  }
  frames = nextFrames;
  frameIndex = 0;
  displayedFrameIndex = 0;
  stages = detectStages(frames);
  resetDoorProcess();
  resetControlPreviews();
  presentFrame(frames[0]);
  rebuildStageOptions();
  $("connectionText").textContent = "JSON REPLAY";
  $("replayStatus").textContent = `已载入 ${frames.length} 帧 · ${stages.length} 个阶段`;
}

document.querySelectorAll(".mode").forEach((button) => button.addEventListener("click", () => selectMode(button.dataset.mode)));
$("fileInput").addEventListener("change", (event) => event.target.files[0] && loadFile(event.target.files[0]));
$("coupledControl").addEventListener("click", () => previewFlightMode("ifcs_coupled"));
$("cruiseControl").addEventListener("click", () => previewFlightMode("ifcs_cruise_mode"));
$("gearControl").addEventListener("click", previewGearState);
$("doorControl").addEventListener("click", toggleDoorPreview);
$("quantumControl").addEventListener("click", previewQuantumState);
POWER_CONTROLS.forEach(({ key, controlId, valueId }) => {
  $(controlId).addEventListener("click", () => previewPower(key, controlId, valueId));
});
$("mockButton").addEventListener("click", () => {
  if (timer) {
    clearTimeout(timer);
    timer = null;
    $("playButton").textContent = "播放";
  }
  frames = buildMockFrames();
  frameIndex = 0;
  displayedFrameIndex = 0;
  stages = [];
  resetDoorProcess();
  resetControlPreviews();
  presentFrame(frames[0]);
  rebuildStageOptions();
  $("connectionText").textContent = "MOCK DATA";
  $("replayStatus").textContent = "已载入模拟帧 · 播放查看按钮过程、船体颜色与模式变化";
});
$("playButton").addEventListener("click", play);
$("prevStage").addEventListener("click", () => {
  const target = previousStageIndex();
  if (target != null) jumpToFrame(target);
});
$("nextStage").addEventListener("click", () => {
  const target = nextStageIndex();
  if (target != null) jumpToFrame(target);
});
$("stageSelect").addEventListener("change", (event) => {
  const stage = stages[Number(event.target.value)];
  if (stage) jumpToFrame(stage.index);
});

function fitPrototype() {
  const prototype = $("prototype");
  const viewport = $("prototypeViewport");
  const scale = Math.min(1, innerWidth / 1024);
  prototype.style.transform = `scale(${scale})`;
  prototype.style.marginLeft = scale < 1 ? "0" : "";
  prototype.style.marginTop = scale < 1 ? "0" : "";
  prototype.style.marginBottom = scale < 1 ? "0" : "";
  viewport.style.height = scale < 1 ? `${prototype.offsetHeight * scale}px` : "";
}

addEventListener("resize", fitPrototype);
fitPrototype();
presentFrame(mockFrame());
rebuildStageOptions();
