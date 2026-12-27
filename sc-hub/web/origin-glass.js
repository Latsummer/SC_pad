// Refract only the wallpaper. Labels and live telemetry stay sharp, and
// sampling is only needed on a layout change, never on a telemetry frame.
const silk = document.querySelector('.origin-silk');
const source = new Image();
const svg = silk.cloneNode(true);
svg.setAttribute('width', '1600');
svg.setAttribute('height', '1000');
source.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));

// The canvas itself holds the cached pixels. Keep only the last completed
// layout for each lens, so a cancelled pass cannot publish a partial result.
const painted = new WeakMap();

function* drawLens({ key, lens, signature, bounds, radius, bevelLimit }, scale, sample) {
  if (!lens) {
    lens = document.createElement('canvas');
    lens.className = 'origin-lens';
  }
  const w = Math.round(bounds.width * scale);
  const h = Math.round(bounds.height * scale);
  const ctx = lens.getContext('2d');
  const pixels = ctx.createImageData(w, h);
  const r = Math.min(radius * scale, w / 2, h / 2);
  const bevel = Math.min(bevelLimit * scale, r * .62);
  const refractionScale = Math.min(1, bevel / (16 * scale));
  for (let y = 0; y < h; y++) {
    if (y % 4 === 0) yield;
    for (let x = 0; x < w; x++) {
      // Distance and outward normal of a rounded rectangle.
      const dx = x + .5 - w / 2;
      const dy = y + .5 - h / 2;
      const ax = Math.max(0, Math.abs(dx) - w / 2 + r);
      const ay = Math.max(0, Math.abs(dy) - h / 2 + r);
      if (!ax && !ay) continue;
      const len = Math.sqrt(ax * ax + ay * ay);
      const depth = (r - len) / bevel;
      if (depth < 0 || depth > 1) continue;
      const nx = Math.sign(dx) * ax / len;
      const ny = Math.sign(dy) * ay / len;
      const bend = refractionScale * (1 - depth) ** 1.65;
      const offset = 4 * (y * w + x);
      for (let c = 0; c < 3; c++) {
        // A slightly different focal length for each colour separates
        // high-contrast details near the curved edge of the glass.
        const travel = bend * (58 + 17 * c);
        const u = bounds.left + x / scale - nx * travel;
        const v = bounds.top + y / scale - ny * travel;
        const fresnel = Math.exp(-(((depth - .095 - .06 * c) / .10) ** 2));
        pixels.data[offset + c] = sample(u, v, c) * .94 + fresnel * 137;
      }
      pixels.data[offset + 3] = 215 * (1 - depth) ** 1.5;
    }
  }
  // Publish only complete lenses. A resize may cancel the work between rows.
  if (lens.width !== w) lens.width = w;
  if (lens.height !== h) lens.height = h;
  ctx.putImageData(pixels, 0, 0);
  if (!lens.parentNode) key.append(lens);
  painted.set(lens, signature);
  yield;
}

function* render() {
  const root = document.documentElement;
  if (root.dataset.theme !== 'origin' || !source.naturalWidth || !silk.clientWidth) return;
  const backdrop = silk.getBoundingClientRect();
  const keys = root.dataset.view === 'walk'
    ? document.querySelectorAll(
      '.walk-card, .vital-secondary .vital-stat, .environment-reading, ' +
      '.environment-secondary > div, .atmosphere-state'
    )
    : document.querySelectorAll('.control-card, .power-toggle, .quantum-control, .annunciator');
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  const changed = [];
  for (const key of keys) {
    const bounds = key.getBoundingClientRect();
    if (!bounds.width || !bounds.height) continue;
    const lens = key.querySelector('.origin-lens');
    const radius = parseFloat(getComputedStyle(key).borderTopLeftRadius);
    const bevelLimit = key.matches(
      '.vital-secondary .vital-stat, .environment-reading, ' +
      '.environment-secondary > div, .atmosphere-state'
    ) ? 8 : 16;
    // The silk source is static. Scrolling moves both rectangles together.
    const signature = [backdrop.width, backdrop.height, bounds.left - backdrop.left,
      bounds.top - backdrop.top, bounds.width, bounds.height, radius, bevelLimit, scale].join(':');
    if (painted.get(lens) !== signature) {
      changed.push({ key, lens, signature, bounds, radius, bevelLimit });
    }
  }
  if (!changed.length) return;

  const buffer = document.createElement('canvas');
  const width = buffer.width = Math.ceil(backdrop.width / 2);
  const height = buffer.height = Math.ceil(backdrop.height / 2);
  const ctx = buffer.getContext('2d');
  ctx.drawImage(source, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  const sample = (x, y, channel) => {
    const u = Math.max(0, Math.min(width - 1, Math.floor((x - backdrop.left) / 2)));
    const v = Math.max(0, Math.min(height - 1, Math.floor((y - backdrop.top) / 2)));
    return data[4 * (v * width + u) + channel];
  };
  for (const item of changed) yield* drawLens(item, scale, sample);
}

// The full-screen reveal covers the dashboard for several seconds. Spread the
// per-pixel refraction over that time instead of blocking the first heartbeat.
let timer;
let frame;
function startRender() {
  const work = render();
  function step() {
    const root = document.documentElement;
    if (root.dataset.theme !== 'origin') return;
    const deadline = performance.now() + (root.classList.contains('is-origin-revealing') ? 2 : 6);
    do {
      if (work.next().done) return;
    } while (performance.now() < deadline);
    frame = requestAnimationFrame(step);
  }
  frame = requestAnimationFrame(step);
}

export function refreshGlass() {
  clearTimeout(timer);
  cancelAnimationFrame(frame);
  timer = setTimeout(startRender, 90);
}
source.onload = refreshGlass;
const observer = new ResizeObserver(refreshGlass);
observer.observe(silk);
observer.observe(document.querySelector('.ship-dashboard'));
observer.observe(document.querySelector('.walk-dashboard'));
