import * as krugerReveal from './kruger-reveal.js';
import * as anvilReveal from './anvil-reveal.js';
import * as crusaderReveal from './crusader-reveal.js';
import * as miraiReveal from './mirai-reveal.js';
import * as miscReveal from './misc-reveal.js';
import * as argoReveal from './argo-reveal.js';
import * as rsiReveal from './rsi-reveal.js';
import * as originReveal from './origin-reveal.js';
import * as drakeReveal from './drake-reveal.js';
import * as aegisReveal from './aegis-reveal.js';
import * as gatacReveal from './gatac-reveal.js';

const themes = {
  'rsi-mk2': {
    name: 'RSI', manufacturer: 'ROBERTS SPACE INDUSTRIES', demoShip: '宙斯 Mk II ES',
    demoClass: 'RSI_Zeus_ES',
    tape: { major: '#acc8eb', minor: '#526e92', track: '#2b435f', fill: '#83bbff', pointer: '#ffb76b' },
    shield: [0.44, 0.72, 1], shieldBrightness: 1.18, shieldThickness: .58,
    projectionColor: 0xcdeaff, shieldCaption: '#96b7d9', hullSegments: 10, reveal: rsiReveal,
  },
  kruger: {
    name: 'Kruger', manufacturer: 'KRUGER INTERGALACTIC',
    demoShip: 'S-65 刺鳐', demoClass: 'KRIG_S65_Stingray',
    tape: { major: '#ede6cb', minor: '#787971', track: '#353b38', fill: '#7ce2c5', pointer: '#ff7144' },
    shield: [.39, .92, .78], shieldThickness: .52, shieldBrightness: 1.23,
    inlineHullTitle: true, projectionColor: 0xffedd0, shieldCaption: '#d3c6ab', shieldText: '#f7f1dd', hullSegments: 16, reveal: krugerReveal,
  },
  anvil: {
    name: 'Anvil', manufacturer: 'ANVIL AEROSPACE',
    demoShip: '大黄蜂 F7C Mk II', demoClass: 'ANVL_Hornet_F7C_Mk2',
    tape: { vertical: true, major: '#a3ebd9', minor: '#487973', track: '#1d4140', fill: '#56e8c1', pointer: '#ffb36b' },
    shield: [.24, .94, .76], shieldThickness: .52, shieldBrightness: 1.18,
    projectionColor: 0x74ffda, shieldCaption: '#83cdbd', shieldText: '#dcfff4', hullSegments: 20, reveal: anvilReveal,
  },
  crusader: {
    name: 'Crusader', manufacturer: 'CRUSADER INDUSTRIES',
    demoShip: '无畏 Intrepid', demoClass: 'CRUS_Intrepid',
    courseArc: true,
    shield: [.23, .67, 1], shieldThickness: .49, shieldBrightness: 1.5,
    shieldCaption: '#94d4ff', shieldText: '#f2f8ff', hullSegments: 16, reveal: crusaderReveal,
  },
  mirai: {
    name: 'MIRAI', manufacturer: 'MIRAI',
    demoShip: '守护者 MX', demoClass: 'MRAI_Guardian_MX',
    tape: { speedScale: [0, 50, 100, 150, 200, 300, 400, 800, 1600], major: '#acefff', minor: '#6385bb', track: '#282d54', fill: '#58ceff', pointer: '#ff5475' },
    shield: [.27, .74, 1], shieldThickness: .68, shieldBrightness: 1.36,
    projectionColor: 0xb3efff, shieldCaption: '#95dfff', shieldText: '#ecfaff', hullSegments: 12, reveal: miraiReveal,
  },
  misc: {
    name: 'MISC', manufacturer: 'MUSASHI INDUSTRIAL & STARFLIGHT CONCERN',
    demoShip: '勘探者 Prospector', demoClass: 'MISC_Prospector',
    tape: { major: '#ffe198', minor: '#997f50', track: '#383630', fill: '#59ddc8', pointer: '#ffdd84' },
    shield: [.22, .89, .79], shieldThickness: .71, shieldBrightness: 1.32,
    projectionColor: 0xb3ffe8, shieldCaption: '#f7d889', shieldText: '#d4fff7', hullSegments: 15, reveal: miscReveal,
  },
  argo: {
    name: 'Argo', manufacturer: 'ARGO ASTRONAUTICS', demoShip: '鼹鼠 MOLE',
    demoClass: 'ARGO_MOLE', shieldThickness: .84,
    speedHistory: true, projectionColor: 0xffdeb5,
    shield: [1, .52, .18], shieldBrightness: 2.15, shieldCaption: '#ffac71',
    shieldText: '#fff2dd', hullSegments: 12, reveal: argoReveal,
  },
  aegis: {
    name: 'Aegis', manufacturer: 'AEGIS DYNAMICS', demoShip: '短剑 Gladius',
    demoClass: 'AEGS_Gladius',
    shield: [0.42, 0.85, 0.87], shieldThickness: .82, shieldBrightness: 1.22, shieldText: '#edfaff',
    shieldCaption: '#a1d9de', hullSegments: 10, projectionColor: 0xc6f8f4,
    barScale: .65, reveal: aegisReveal,
  },
  gatac: {
    name: 'Gatac', manufacturer: 'GATAC MANUFACTURE', demoShip: '速伦 Syulen',
    demoClass: 'GAMA_Syulen',
    shieldThickness: .60, hullOffset: -.56, hullScale: .78, hullWeight: 400,
    shield: [0.65, 0.54, 1], shieldBrightness: 1.26, shieldText: '#f3edff',
    shieldCaption: '#b6a3d8', hullSegments: 12, barScale: .56, reveal: gatacReveal,
  },
  drake: {
    name: 'Drake', manufacturer: 'DRAKE INTERPLANETARY', demoShip: '黑弯刀',
    demoClass: 'DRAK_Cutlass_Black',
    shieldText: "#caffd9", shieldCaption: "#8bd7a1", projectionColor: 0x82ffab,
    shield: [1, 0.61, 0.18], reveal: drakeReveal,
  },
  origin: {
    name: 'Origin', manufacturer: 'ORIGIN', demoShip: '600i 旅行版',
    demoClass: 'ORIG_600i_Touring',
    shield: [0.55, 0.96, 1], shieldBrightness: 1.18, hullWeight: 400, barScale: 0.45, reveal: originReveal,
    activate: () => import('./origin-glass.js').then(module => module.refreshGlass()).catch(console.warn),
  },
};

export function current() {
  return themes[document.documentElement.dataset.theme];
}

export const demoShip = themes[shipTheme.initial].demoShip;
export const demoVehicle = { class_name: themes[shipTheme.initial].demoClass };

// All animations receive the same dashboard elements, independent of layout selectors.
function dashboardParts() {
  return {
    topbar: document.querySelector('.topbar'),
    status: document.querySelector('.status-panel'),
    controls: document.querySelector('.controls-panel'),
    shield: document.querySelector('.shield-module'),
    flight: document.querySelector('.flight-module'),
    alerts: document.querySelector('.alerts-module'),
    power: document.querySelector('.power-module'),
    fuel: document.querySelector('.fuel-strip'),
    quantum: document.querySelector('.controls-content .quantum-control'),
    footer: document.querySelector('.status-footer'),
    cards: document.querySelectorAll('.control-grid .control-card'),
  };
}

export function play() {
  if (document.documentElement.dataset.view !== 'ship' ||
      reducedMotion.matches) return;
  // Leave the film and its dashboard handoff free of unrelated GPU work.
  deferWarmupUntil = performance.now() + 10000;
  void current().reveal.play(dashboardParts());
}

export function leave() {
  deferWarmupUntil = 0;
  scheduleWarmup();
  toggleThemePicker(false);
  current().reveal.cancel();
}

// The preview override only changes presentation. Vehicle data stays authoritative.
const displayOptions = new URLSearchParams(location.search);
const previewTheme = displayOptions.get('theme');
const themeTrigger = document.querySelector('.brand-mark');
const themePicker = document.querySelector('#theme-picker');
const demo = displayOptions.get('demo') === '1';
const themeIds = Object.keys(themes);
let shipClass = '';
let usePreview = true;
let fallbackTheme = shipTheme.initialFallback ? shipTheme.initial : null;
let fallbackThemeUsed = false;

function randomFallbackTheme() {
  if (globalThis.crypto?.getRandomValues) {
    const value = new Uint32Array(1);
    globalThis.crypto.getRandomValues(value);
    return themeIds[value[0] % themeIds.length];
  }
  return themeIds[Math.floor(Math.random() * themeIds.length)];
}

function matchedTheme(vehicle) {
  if (demo || (usePreview && Object.hasOwn(themes, previewTheme))) return shipTheme.initial;
  const known = manufacturerTheme(vehicle);
  if (known) return known;
  if (!fallbackTheme) fallbackTheme = randomFallbackTheme();
  fallbackThemeUsed = true;
  return fallbackTheme;
}

// Seat names use the same class prefixes. A hint must never choose a random
// fallback, persist a preference or change what is currently displayed.
function manufacturerTheme(vehicle) {
  const manufacturer = vehicle?.manufacturer?.trim();
  const className = vehicle?.class_name;
  if (/^(?:kr(?:uger|ig)(?:$|[ _-]|intergalactic)|克鲁格|克魯格)/i.test(manufacturer) ||
      /^(?:krig|kruger)_/i.test(className)) return 'kruger';
  if (/^(?:anv(?:il|l)(?:$|[ _-]|aerospace)|铁砧|鐵砧)/i.test(manufacturer) ||
      /^(?:anvl|anvil)_/i.test(className)) return 'anvil';
  if (/^(?:crus(?:ader)?(?:$|[ _-]|industries)|十字军|十字軍)/i.test(manufacturer) ||
      /^(?:crus|crusader)_/i.test(className)) return 'crusader';
  // Some Mirai models retain legacy MISC class names.
  const mirai = /^(?:mirai|mrai|未来)/i.test(manufacturer) ||
    /^(?:mirai_|mrai_|misc_(?:razor|fury|guardian))/i.test(className);
  if (mirai) return 'mirai';
  if (/^(?:misc(?:$|[ _-]|industrial)|musashi|武藏)/i.test(manufacturer) ||
      /^misc_/i.test(className)) return 'misc';
  if (/^(?:argo(?:$|[ _-]|astronautics)|南船座)/i.test(manufacturer) ||
      /^argo_/i.test(className)) return 'argo';
  if (/^(?:aegis(?:$|[ _-]|dynamics)|圣盾)/i.test(manufacturer) ||
      /^(?:aegs|aegis)_/i.test(className)) return 'aegis';
  if (/^(?:gatac(?:$|[ _-]|manufacture)|盖塔克)/i.test(manufacturer) ||
      /^(?:gama|gatac)_/i.test(className)) return 'gatac';
  if (/^(?:drak(?:e)?(?:$|[ _-]|interplanetary)|德雷克)/i.test(manufacturer) ||
      /^drake?_/i.test(className)) return 'drake';
  if (/^(?:orig(?:in)?(?:$|[ _-]|jumpworks)|起源)/i.test(manufacturer) ||
      /^orig(?:in)?_/i.test(className)) return 'origin';
  if (/^(?:rsi(?:$| )|roberts(?:$|[ _-]|spaceindustries)|罗伯茨)/i.test(manufacturer) ||
      /^rsi_/i.test(className)) return 'rsi-mk2';
  return null;
}

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const warmable = themeIds.filter(id => themes[id].reveal.prepare);
let pending;
let deferWarmupUntil = 0;
let scheduled = false;
let wakeTimer;
let priority;
let releaseTimer;

function scheduleWarmup() {
  if (scheduled || !pending.size || document.hidden || reducedMotion.matches) return;
  clearTimeout(wakeTimer);
  const remaining = deferWarmupUntil - performance.now();
  if (remaining > 0) {
    wakeTimer = setTimeout(scheduleWarmup, remaining);
    return;
  }
  scheduled = true;
  if (window.requestIdleCallback) window.requestIdleCallback(warmNext, { timeout: 1000 });
  else setTimeout(warmNext, 80);
}

// Decode and draw in separate idle slots. A slow download must not hold up
// other manufacturers, and completing it must not interrupt a running film.
function warmNext() {
  scheduled = false;
  if (!pending.size || document.hidden || reducedMotion.matches) return;
  if (performance.now() < deferWarmupUntil) {
    scheduleWarmup();
    return;
  }
  const id = pending.has(priority) ? priority : pending.keys().next().value;
  const task = pending.get(id);
  pending.delete(id);
  Promise.resolve().then(task).catch(error => console.warn('动画预热失败', id, error));
  wakeTimer = setTimeout(scheduleWarmup, 400);
}

function resetWarmup() {
  const queue = new Map();
  pending = queue;
  for (const id of warmable) {
    const reveal = themes[id].reveal;
    if (!reveal.preload) queue.set(id, reveal.prepare);
    else queue.set(id, async () => {
      const resources = await reveal.preload();
      if (queue !== pending) return;
      queue.set(id, () => reveal.prepare(resources));
      scheduleWarmup();
    });
  }
}

function initializeWarmup() {
  const resume = () => {
    clearTimeout(releaseTimer);
    if (document.hidden || reducedMotion.matches) {
      releaseTimer = setTimeout(() => {
        for (const id of warmable) themes[id].reveal.dispose?.();
        resetWarmup();
      }, 60000);
    } else scheduleWarmup();
  };
  resetWarmup();
  document.addEventListener('visibilitychange', resume);
  reducedMotion.addEventListener('change', resume);
  wakeTimer = setTimeout(scheduleWarmup, 600);
}

export function hintSeat(seatName) {
  priority = seatName ? manufacturerTheme({ class_name: seatName }) : null;
  if (pending.has(priority)) scheduleWarmup();
}

function toggleThemePicker(open) {
  themePicker.hidden = !open;
  themeTrigger.setAttribute('aria-expanded', String(open));
}

let redrawDashboard;
export function initialize({ redraw, feedback }) {
  redrawDashboard = redraw;
  initializeWarmup();
  themePicker.addEventListener('pointerdown', event => {
    const id = event.target.closest('[data-ship-theme]')?.dataset.shipTheme;
    if (!id || reducedMotion.matches) return;
    priority = id;
    themes[id].reveal.preload?.().catch(error => console.warn('动画资源预加载失败', id, error));
  });
  themeTrigger.addEventListener('click', () => toggleThemePicker(themePicker.hidden));
  themePicker.addEventListener('click', event => {
    const button = event.target.closest('[data-ship-theme]');
    if (!button) return;
    const theme = button.dataset.shipTheme;
    if (!shipTheme.save({ theme, shipClass })) feedback('浏览器无法保存主题，仅本次生效');
    applyShipTheme(theme);
    play();
    toggleThemePicker(false);
    themeTrigger.focus({ preventScroll: true });
  });
  document.addEventListener('pointerdown', event => {
    if (!themePicker.hidden && !themePicker.contains(event.target) && !themeTrigger.contains(event.target)) {
      toggleThemePicker(false);
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !themePicker.hidden) {
      toggleThemePicker(false);
      themeTrigger.focus();
    }
  });
  applyShipTheme(document.documentElement.dataset.theme);
  if (demo && displayOptions.get('boot') === '1') play();
}

export function sync(vehicle, boarded, shipIdentityKnown) {
  const current = vehicle?.class_name || '';
  const trackedClass = shipTheme.saved?.shipClass || shipClass;
  const changedShip = Boolean(current && trackedClass && current !== trackedClass);
  if (changedShip && fallbackThemeUsed) {
    fallbackTheme = null;
    fallbackThemeUsed = false;
  }
  if (boarded || changedShip) {
    shipTheme.save(null);
    usePreview = false;
    toggleThemePicker(false);
  }
  if (current) shipClass = current;
  if (!vehicle || !shipIdentityKnown) {
    const resetTheme = shipTheme.saved?.theme;
    if (boarded && resetTheme && resetTheme !== document.documentElement.dataset.theme) {
      applyShipTheme(resetTheme);
    }
    return;
  }
  const automaticTheme = matchedTheme(vehicle);
  const manual = Boolean(shipTheme.saved?.manual);
  const theme = manual ? shipTheme.saved.theme : automaticTheme;
  if (!manual && (
    shipTheme.saved?.theme !== automaticTheme ||
    shipTheme.saved?.manual ||
    shipTheme.saved?.shipClass !== current
  )) {
    shipTheme.remember(automaticTheme, current);
  }
  if (theme !== document.documentElement.dataset.theme) applyShipTheme(theme);
}

function applyShipTheme(theme) {
  const root = document.documentElement;
  themePicker.querySelectorAll('button').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.shipTheme === theme));
  });
  current().reveal.cancel();
  root.dataset.theme = theme;
  current().activate?.();
  redrawDashboard();
}
