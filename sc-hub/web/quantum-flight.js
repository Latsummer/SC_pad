// Project a stream of stars away from a single vanishing point.
const canvas = document.querySelector('.quantum-flight');
const ctx = canvas.getContext('2d');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const spectrum = Array.from({ length: 101 }, (_, i) => {
  const t = Math.min(1, Math.max(0, (i - 28) / 49));
  const from = t < 0.5 ? [66, 145, 255] : [244, 248, 255];
  const to = t < 0.5 ? [244, 248, 255] : [255, 76, 54];
  const mix = t < 0.5 ? t * 2 : t * 2 - 1;
  return 'rgb(' + from.map((v, j) => Math.round(v + (to[j] - v) * mix)).join(',') + ')';
});
const stars = Array.from({ length: 240 }, (_, i) => {
  const angle = i * 2.399963;
  return {
    x: Math.cos(angle), y: Math.sin(angle),
    phase: Math.random(), speed: 0.55 + Math.random() * 0.6,
    size: 0.45 + Math.random() ** 2,
  };
});

let active = false;
let frame;
let width = 0;
let height = 0;

function draw(now) {
  const scale = canvas.width / width;
  ctx.setTransform(scale, 0, 0, scale, canvas.width / 2, canvas.height / 2);
  ctx.clearRect(-width, -height, width * 2, height * 2);
  ctx.lineCap = 'round';
  const limit = Math.hypot(width, height) / 2;
  for (const star of stars) {
    const t = (star.phase + now * 0.001 * star.speed) % 1;
    const progress = t / (3 - 2 * t);
    const radius = progress * limit;
    const x = star.x * radius;
    const y = star.y * radius;
    if (Math.abs(y) > height * 0.66 || Math.abs(x) > width * 0.66) continue;

    // Blue near the core, white at speed, red as the star passes the viewer.
    const shift = Math.max(Math.abs(x) * 2 / width, Math.abs(y) * 2 / height);
    const length = 0.045 + 0.21 * progress * star.speed;
    ctx.globalAlpha = Math.min(1, t * 5) * star.size * 0.69;
    ctx.lineWidth = star.size * (0.45 + progress);
    ctx.strokeStyle = spectrum[Math.min(100, Math.round(shift * 100))];
    ctx.beginPath();
    ctx.moveTo(x * (1 - length), y * (1 - length));
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.fillRect(x - 0.5, y - 0.5, star.size, star.size);
  }
  if (!motion.matches) frame = requestAnimationFrame(draw);
}

function refresh() {
  cancelAnimationFrame(frame);
  if (!active || document.hidden || !canvas.clientWidth || !canvas.clientHeight) return;
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  const scale = Math.min(window.devicePixelRatio, 2);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  draw(performance.now());
}

new ResizeObserver(refresh).observe(canvas);
motion.addEventListener('change', refresh);
document.addEventListener('visibilitychange', refresh);

// The two banks of trails share a flight path when calibration reaches 100%.
const ribbon = document.querySelector('.crusader-drive');
const pen = ribbon.getContext('2d');
let phase = 'off';
let heat = 0;
let alignment = 0;
let launchTime = 0;
let ribbonFrame;
let ink;

function drawRibbon(now) {
  const traveling = phase === 'traveling';
  const moving = !motion.matches && ['spooling', 'spooled', 'ready', 'traveling'].includes(phase);
  const time = moving ? now / 1000 : 0;
  const spread = traveling ? (motion.matches ? 1 : 1 - Math.max(0, 1 - (now - launchTime) / 520) ** 3) : 0;
  const dash = traveling ? [55, 190] : [45 + 135 * heat, 145];
  const width = ribbon.width;
  const height = ribbon.height;
  pen.clearRect(0, 0, width, height);
  pen.save();
  pen.scale(width / 400, height / 180);
  pen.strokeStyle = ink;
  for (let i = -9; i <= 9; i++) {
    const u = i / 9;
    const bank = i < 0 ? -1 : 1;
    const lift = Math.sin(time * 1.9 + u * 1.3);
    const gap = bank * (1 - alignment) * 23;
    // The two halves meet at the same tangent before opening into the jump.
    const center = 84 + (gap + 22 * lift) * (1 - spread);
    const slope = (33 + 32 * u) * (1 - spread) + 14 * u * spread;
    const fan = (u + lift * .13) * spread;
    pen.beginPath();
    pen.moveTo(215, center);
    pen.bezierCurveTo(165, center + slope,
      90, 84 + (46 + 45 * u + gap) * (1 - spread) + 120 * fan,
      -10, 104 + (14 + 46 * u + gap) * (1 - spread) + 182 * fan);
    pen.moveTo(215, center);
    pen.bezierCurveTo(265, center - slope,
      340, 84 + (-38 - 38 * u + gap) * (1 - spread) - 120 * fan,
      410, 64 + (7 + gap + u * 17) * (1 - spread) - 182 * fan);
    pen.lineWidth = i === 0 ? 2.4 : 1.35;
    pen.globalAlpha = .22 + .22 * (1 - Math.abs(u));
    pen.stroke();
    pen.save();
    pen.globalAlpha = .18 + heat * .65;
    if (traveling || moving) {
      pen.setLineDash(dash);
      pen.lineDashOffset = traveling ? -time * 410 + i * 39 : -time * 120 + i * 5;
    }
    pen.stroke();
    pen.restore();
  }
  pen.restore();
  ribbonFrame = moving ? requestAnimationFrame(drawRibbon) : null;
}

function resizeRibbon() {
  cancelAnimationFrame(ribbonFrame);
  ribbonFrame = null;
  ink = null;
  if (document.hidden || !ribbon.clientWidth || !ribbon.clientHeight) return;
  const scale = Math.min(devicePixelRatio, 2);
  ribbon.width = Math.round(ribbon.clientWidth * scale);
  ribbon.height = Math.round(ribbon.clientHeight * scale);
  ink = pen.createLinearGradient(0, 0, 400, 0);
  ink.addColorStop(0, '#79caff00');
  ink.addColorStop(.24, '#6bddff');
  ink.addColorStop(.5, '#fff6df');
  ink.addColorStop(.72, '#ffb9a8');
  ink.addColorStop(1, '#b3a0ff');
  drawRibbon(performance.now());
}

new ResizeObserver(resizeRibbon).observe(ribbon);
motion.addEventListener('change', resizeRibbon);
document.addEventListener('visibilitychange', resizeRibbon);

export function setQuantumFlight(nextPhase, thermal, calibration) {
  const nextHeat = nextPhase === 'spooling' ? thermal : ['spooled','ready','traveling'].includes(nextPhase) ? 1 : 0;
  if (phase !== nextPhase || heat !== nextHeat || alignment !== calibration) {
    if (phase !== nextPhase && nextPhase === 'traveling') launchTime = performance.now();
    phase = nextPhase;
    heat = nextHeat;
    alignment = calibration;
    if (ink && !ribbonFrame) ribbonFrame = requestAnimationFrame(drawRibbon);
  }
  const enabled = phase === 'traveling';
  if (active === enabled) return;
  active = enabled;
  refresh();
}
