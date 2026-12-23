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
  if (!active || !canvas.clientWidth || !canvas.clientHeight) return;
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  const scale = Math.min(window.devicePixelRatio, 2);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  draw(performance.now());
}

new ResizeObserver(refresh).observe(canvas);
motion.addEventListener('change', refresh);

export function setQuantumFlight(enabled) {
  if (active === enabled) return;
  active = enabled;
  refresh();
}
