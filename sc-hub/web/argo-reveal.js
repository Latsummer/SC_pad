import { createRail } from './argo-rail.js';

const DURATION = 8000;
const mark = new Image();
mark.src = './assets/argo.svg';
let active;

export function cancel() {
  active?.();
}

// Sparks are evaluated at their age, independent of the render frame rate.
function spray(ctx, t, side, x, amount) {
  if (!amount) return;
  ctx.save();
  ctx.translate(x * side, 0);
  ctx.scale(side, 1);
  ctx.globalCompositeOperation = 'lighter';
  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, 128);
  halo.addColorStop(0, '#fff4c9');
  halo.addColorStop(.1, '#ff8625aa');
  halo.addColorStop(.34, '#ff5c1636');
  halo.addColorStop(1, '#ff541000');
  ctx.globalAlpha = amount;
  ctx.fillStyle = halo;
  ctx.fillRect(-128, -128, 256, 256);
  ctx.fillStyle = '#fff1ba';
  ctx.fillRect(-97, -1, 194, 2);
  for (let i = 0; i < 72; i++) {
    const age = (t / (310 + i * 2) + i * .618) % 1;
    const vx = -45 - 180 * Math.sin(i * 31 + side) ** 2;
    const vy = 173 * Math.sin(i * 83);
    const y = a => vy * a + 81 * a * a;
    ctx.globalAlpha = amount * (1-age) ** 2;
    ctx.strokeStyle = i % 4 ? '#ff962d' : '#ffedb2';
    ctx.lineWidth = 1 + i % 3 * .45;
    ctx.beginPath();
    ctx.moveTo(vx * age, y(age));
    ctx.lineTo(vx * (age + .045), y(age + .045));
    ctx.stroke();
  }
  ctx.restore();
}

function drawMark(ctx, t, ease, width, height) {
  const scale = Math.min(height, width / 1.55) / 888;
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.scale(scale, scale);
  const open = ease(2720, 4850);
  const glow = ease(2310, 2490) * (1 - ease(4680, 5110));
  const x = 360 * open;
  ctx.save();
  ctx.beginPath();
  ctx.rect(-x, -100, x * 2, 200);
  ctx.clip();
  // The supplied SVG has its orange rule at y=17.335 in a 176 × 30 viewBox.
  if (mark.naturalWidth) {
    ctx.globalAlpha = ease(2740, 3330);
    ctx.drawImage(mark, -360, -70.92, 720, 122.73);
    const shine = ctx.createLinearGradient(-360, 0, 360, 0);
    const center = ease(4650, 5870);
    shine.addColorStop(Math.max(0, center - .25), '#fff0');
    shine.addColorStop(center, '#fff');
    shine.addColorStop(Math.min(1, center + .25), '#fff0');
    ctx.globalCompositeOperation = 'source-atop';
    ctx.globalAlpha = ease(4650, 4920) * (1-ease(5560, 5870));
    ctx.fillStyle = shine;
    ctx.fillRect(-360, -72, 720, 124);
  }
  ctx.restore();
  ctx.shadowColor = '#ff5b12';
  ctx.shadowBlur = 16 * scale;
  ctx.fillStyle = '#ff802d';
  ctx.fillRect(-x, -3.4, 2*x, 6.8);
  ctx.shadowBlur = 0;
  for (const side of [-1, 1]) spray(ctx, t, side, x, glow);
  ctx.restore();
}

let textures;
let prepared;

export function preload() {
  if (!textures) {
    textures = Promise.all(['carriage', 'wheel', 'rail'].map(async name => {
      const image = new Image();
      image.src = './assets/argo-' + name + '.webp';
      await image.decode();
      return image;
    })).catch(error => {
      textures = null;
      throw error;
    });
  }
  return textures;
}

// Keep the exact WebGL canvas: programs and uploaded textures belong to its context.
export function prepare(images) {
  if (prepared) return;
  const machine = document.createElement('canvas');
  const rail = createRail(machine, images);
  try {
    rail.resize(innerWidth, innerHeight);
    rail.draw(0, () => 0);
  } catch (error) {
    rail.dispose();
    throw error;
  }
  prepared = { machine, rail };
}

export function dispose() {
  if (active) return;
  prepared?.rail.dispose();
  prepared = null;
  textures = null;
}

function project(stage, clock, rail) {
  const [ink, machine] = stage.querySelectorAll('canvas');
  const ctx = ink.getContext('2d');
  function resize() {
    const { clientWidth: w, clientHeight: h } = stage;
    const ratio = Math.min(devicePixelRatio, 2048 / w);
    ink.width = w * ratio;
    ink.height = h * ratio;
    rail?.resize(w, h);
  }
  resize();
  window.addEventListener('resize', resize);
  let frame;
  function draw() {
    const t = clock.currentTime ?? 0;
    const ease = (start, end) => {
      const p = Math.min(1, Math.max(0, (t-start) / (end-start)));
      return p*p*p*(p*(p*6-15)+10);
    };
    if (t < 5650) rail?.draw(t, ease);
    else machine.hidden = true;
    drawMark(ctx, t, ease, ink.width, ink.height);
    if (t < 6800) frame = requestAnimationFrame(draw);
  }
  frame = requestAnimationFrame(draw);
  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('resize', resize);
  };
}

export async function play(parts) {
  cancel();
  const stage = document.createElement('div');
  stage.className = 'argo-boot';
  stage.setAttribute('aria-hidden', 'true');
  stage.append(document.createElement('canvas'));
  document.body.append(stage);
  active = () => {
    active = null;
    stage.remove();
  };
  let timer;
  try {
    if (!prepared) {
      const images = await Promise.race([
        preload(),
        new Promise(resolve => { timer = setTimeout(() => resolve(null), 1800); }),
      ]);
      if (!stage.isConnected) return;
      if (images) prepare(images);
    }
  } catch (error) {
    console.warn('南船座检修轨道不可用，保留厂标动画', error);
  } finally {
    clearTimeout(timer);
  }
  if (!stage.isConnected) return;
  if (prepared) {
    prepared.machine.hidden = false;
  }
  stage.append(prepared?.machine ?? document.createElement('canvas'));
  const motions = [];
  function move(node, frames, delay, duration, easing = 'cubic-bezier(.22,.68,.25,1)') {
    const motion = node.animate(frames, {delay, duration, easing, fill: 'both'});
    motions.push(motion);
    return motion;
  }
  const clock = move(stage, [
    { opacity: 1 }, { opacity: 1, offset: 6200 / DURATION },
    { opacity: 0, offset: 6770 / DURATION }, { opacity: 0 },
  ], 0, DURATION, 'linear');
  const stop = project(stage, clock, prepared?.rail);
  move(stage.lastElementChild, [{opacity: 0}, {opacity: 1}], 0, 420);
  move(stage.firstElementChild, [
    { clipPath: 'inset(0)' }, { clipPath: 'inset(49.95% 0)' },
  ], 6050, 445);
  const fade = [{opacity: 0}, {opacity: 1}];
  [parts.topbar, parts.status, parts.controls].forEach(node => move(node, fade, 6200, 435));
  const latch = [
    { opacity: 0, transform: 'translateY(-10px)' },
    { opacity: 1, transform: 'translateY(1px)', offset: .78 },
    { opacity: 1, transform: 'none' },
  ];
  [parts.shield, parts.flight, parts.fuel, parts.power, parts.alerts, parts.quantum]
    .forEach((node, i) => move(node, latch, 6400 + i * 102, 395));
  parts.cards.forEach((node, i) => move(node, latch, 7060 + Math.floor(i/2)*134, 344));
  move(parts.footer, fade, 7660, DURATION - 7660);
  active = () => {
    active = null;
    stop();
    for (const motion of motions) motion.cancel();
    stage.remove();
  };
  const cleanup = active;
  clock.onfinish = () => {
    if (active === cleanup) cleanup();
  };
}
