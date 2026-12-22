// Refract only the wallpaper. Labels and live telemetry stay sharp, and
// sampling is only needed on a layout change, never on a telemetry frame.
const silk = document.querySelector('.origin-silk');
const source = new Image();
const svg = silk.cloneNode(true);
svg.setAttribute('width', '1600');
svg.setAttribute('height', '1000');
source.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));

function drawLens(key, bounds, radius, sample, bevelLimit = 16) {
  let lens = key.querySelector('.origin-lens');
  if (!lens) {
    lens = document.createElement('canvas');
    lens.className = 'origin-lens';
    lens.setAttribute('aria-hidden', 'true');
    key.append(lens);
  }
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  const w = lens.width = Math.round(bounds.width * scale);
  const h = lens.height = Math.round(bounds.height * scale);
  const ctx = lens.getContext('2d');
  const pixels = ctx.createImageData(w, h);
  const r = Math.min(radius * scale, w / 2, h / 2);
  const bevel = Math.min(bevelLimit * scale, r * .62);
  const refractionScale = Math.min(1, bevel / (16 * scale));
  for (let y = 0; y < h; y++) {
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
  ctx.putImageData(pixels, 0, 0);
}

function render() {
  const root = document.documentElement;
  if (root.dataset.theme !== 'origin' || !source.naturalWidth || !silk.clientWidth) return;
  const backdrop = silk.getBoundingClientRect();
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
  const keys = root.dataset.view === 'walk'
    ? document.querySelectorAll(
      '.walk-card, .vital-secondary .vital-stat, .environment-reading, ' +
      '.environment-secondary > div, .atmosphere-state'
    )
    : document.querySelectorAll('.control-card, .power-toggle, .quantum-control, .annunciator');
  const layout = Array.from(keys, key => [
    key, key.getBoundingClientRect(), parseFloat(getComputedStyle(key).borderTopLeftRadius),
  ]);
  for (const [key, bounds, radius] of layout) {
    const compactEdge = key.matches(
      '.vital-secondary .vital-stat, .environment-reading, ' +
      '.environment-secondary > div, .atmosphere-state'
    );
    if (bounds.width && bounds.height) drawLens(key, bounds, radius, sample, compactEdge ? 8 : 16);
  }
}

let timer;
export function refreshGlass() {
  clearTimeout(timer);
  timer = setTimeout(render, 90);
}
source.onload = refreshGlass;
const observer = new ResizeObserver(refreshGlass);
observer.observe(silk);
observer.observe(document.querySelector('.ship-dashboard'));
observer.observe(document.querySelector('.walk-dashboard'));
