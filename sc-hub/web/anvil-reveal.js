let source, art, stop;
async function loadArtwork() {
  const hornet = new Image();
  hornet.src = './assets/ships/270.webp'; // ANVL_Hornet_F7C_Mk2
  const [response] = await Promise.all([fetch('./assets/anvil.svg'), hornet.decode()]);
  if (!response.ok) throw Error(response.statusText);
  const svg = new DOMParser().parseFromString(await response.text(), 'image/svg+xml');
  const [type, crest] = [...svg.querySelectorAll('path')].map(path => new Path2D(path.getAttribute('d')));
  return { hornet, type, crest };
}

export function preload() {
  source ??= loadArtwork().catch(error => {
    source = null;
    throw error;
  });
  return source;
}

// Poster coordinates: 1000 units high, with the flight axis at x = 0.
function ease(t, a, b) {
  const u = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
}

// The projection is line art cropped to its outermost pixels. Flood only
// the exterior from a padded border, preserving the gaps between the fins.
function silhouette(image) {
  const canvas = document.createElement('canvas');
  const w = canvas.width = image.naturalWidth + 4;
  const h = canvas.height = image.naturalHeight + 4;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 2, 2);
  const pixels = ctx.getImageData(0, 0, w, h);
  const data = pixels.data;
  const queue = new Uint32Array(w * h);
  // Mark exterior pixels in the green channel of this monochrome source.
  let tail = 0;
  function visit(i) {
    if (data[i * 4 + 3] < 32 && data[i * 4 + 1] !== 1) {
      data[i * 4 + 1] = 1;
      queue[tail++] = i;
    }
  }
  visit(0);
  for (let head = 0; head < tail; head++) {
    const i = queue[head];
    if (i % w) visit(i - 1);
    if (i % w < w - 1) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i < w * (h - 1)) visit(i + w);
  }
  // Follow the clockwise pixel boundary from the nose. The exterior flood
  // keeps internal panel lines out of the contour.
  const outside = i => data[i * 4 + 1] === 1;
  const first = Math.floor(w / 2);
  let start = first;
  while (start < w * h && outside(start)) start += w;
  if (start >= w * h) throw Error('Empty Hornet projection');
  const steps = [1, w, -1, -w];
  const right = [0, -1, -w - 1, -w];
  const contour = [];
  let index = start, direction = 0;
  do {
    const x = index % w, y = Math.floor(index / w);
    contour.push([(x - w / 2) / h, (y - h / 2) / h]);
    index += steps[direction];
    const left = (direction + 3) % 4;
    if (!outside(index + right[left])) direction = left;
    else if (outside(index + right[direction])) direction = (direction + 1) % 4;
  } while (index !== start && contour.length < 4 * w * h);
  return contour;
}

// Match each half of the outline from nose to tail to the two tangents
// and the circular flank of the original crest, in its SVG coordinates.
function target(u) {
  const side = u < .5 ? 1 : -1;
  const f = 2 * Math.min(u, 1 - u);
  if (f < .18) return [side * 5.08 * f / .18, -26.17 + 11.7 * f / .18];
  if (f > .85) return [side * 4.4 * (1 - f) / .15, 22.95 - 8.27 * (1 - f) / .15];
  const a = -1.233 + 2.513 * (f - .18) / .67;
  return [side * 15.36 * Math.cos(a), 15.36 * Math.sin(a)];
}

export function prepare({ hornet, type, crest }) {
  if (art) return;
  const contour = silhouette(hornet);
  const jet = new Path2D();
  const points = [];
  for (let i = 0; i < contour.length; i += 3) {
    const [x, y] = contour[i];
    const [tx, ty] = target(i / contour.length);
    jet.lineTo(x, y);
    points.push({ x, y, tx, ty });
  }
  jet.closePath();
  art = { type, crest, jet, points };
}

const ink = '#13191a';
const paper = '#eee9d6';

function aircraft(ctx, x, y, angle, height) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(height, height);
  ctx.fillStyle = ink;
  ctx.fill(art.jet);
  ctx.restore();
}

// The wingmen split inside the disc. Outside it only the two fine trails
// remain visible, just as the lead ship becomes the subject of the transit.
function split(ctx, t, side) {
  const fade = 1 - ease(t, 2.82, 3.55);
  if (!fade) return;
  function point(s) {
    const turn = Math.max(0, s - 2.24);
    return {
      x: side * (10 + 22 * turn * turn),
      y: 37 - 13.6 * s + 3 * turn * turn,
      angle: Math.atan2(side * 44 * turn, 13.6 - 6 * turn),
    };
  }
  const jet = point(t);
  ctx.save();
  ctx.globalAlpha = fade;
  ctx.beginPath();
  for (let i = 0; i <= 60; i++) {
    const p = point(t - i / 36);
    ctx.lineTo(p.x, p.y);
  }
  ctx.lineWidth = .085;
  ctx.strokeStyle = '#bda370';
  ctx.stroke();
  aircraft(ctx, jet.x, jet.y, jet.angle, 5.5 - 1.7 * ease(t, 1.5, 3));
  ctx.restore();
}

function transit(ctx, t, w) {
  const shift = ease(t, 4.95, 6.37);
  const radius = Math.min(w * .77, 280);
  const scale = radius / 15.36 * (1 - shift) + Math.min(w / 111, 8.59) * shift;
  const fold = ease(t, 3.08, 4.15);
  const open = ease(t, 3.15, 4.95);
  ctx.fillStyle = ink;
  ctx.fillRect(-w, 0, 2 * w, 1000);
  ctx.save();
  // In the supplied SVG the ring centre is (23.36,97.61), radius 15.36.
  ctx.translate(-72.64 * shift * scale, 500 + 1.61 * scale);
  ctx.scale(scale, scale);
  const disc = 15.36 + open * open * (Math.hypot(w, 1000) / scale + 80);
  ctx.fillStyle = paper;
  ctx.beginPath();
  ctx.arc(0, 0, disc, 0, 2 * Math.PI);
  ctx.fill();
  // A sharp advancing terminator, with neither a halo nor a horizon.
  if (t < 1.61) {
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.arc(-33 * ease(t, -.3, 1.61), 0, 15.42, 0, 2 * Math.PI);
    ctx.fill();
  }

  split(ctx, t, -1);
  split(ctx, t, 1);
  const y = 29 * (1 - ease(t, -.1, 3.24));
  const height = 8.4 + 9.4 * ease(t, 1.15, 3.08);
  if (t < 3.36) {
    ctx.globalAlpha = 1 - ease(t, 2.68, 3.36);
    ctx.fillStyle = '#bb9565';
    ctx.fillRect(-.085, y, .17, 65);
    ctx.globalAlpha = 1;
  }
  if (fold === 0) {
    aircraft(ctx, 0, y, 0, height);
  } else {
    const cut = ease(t, 3.38, 4.75);
    // Shift from the transit silhouette to the original SVG ink (#525445).
    const settle = ease(t, 4.15, 5.32);
    ctx.fillStyle = 'rgb(' + (19 + 63 * settle) + ' ' + (25 + 59 * settle) + ' ' + (26 + 43 * settle) + ')';
    if (cut < 1) {
      ctx.beginPath();
      for (const { x, y: v, tx, ty } of art.points) {
        ctx.lineTo(x * height * (1 - fold) + tx * fold, (y + v * height) * (1 - fold) + ty * fold);
      }
      ctx.fill();
      ctx.clip();
      ctx.beginPath();
      ctx.ellipse(0, 0, 16 * cut, 27 * Math.sqrt(cut), 0, 0, Math.PI * 2);
      ctx.clip();
      ctx.save();
      ctx.fillStyle = paper;
      ctx.fillRect(-17, -27, 34, 54);
      ctx.restore();
    }
    ctx.translate(-23.36, -97.61);
    ctx.fill(art.crest, 'evenodd');
    if (shift) wordmark(ctx, t);
  }
  ctx.restore();
}

function wordmark(ctx, t) {
  ctx.save();
  // Each stencil opens along the rake of the insignia, one letter behind
  // the next. One continuous outline keeps the original kerning intact.
  const cuts = [45, 56, 66.5, 77, 81.3, 92, 95, 106, 114, 124, 134.6, 145, 155.7, 166, 176, 185];
  ctx.beginPath();
  for (let i = 0; i < cuts.length - 1; i++) {
    const start = 5.22 + i * .085;
    const y = 105 - 23 * ease(t, start, start + .57);
    const a = cuts[i], b = cuts[i + 1];
    ctx.moveTo(a, 106);
    ctx.lineTo(a, y);
    ctx.lineTo(b, y + 4);
    ctx.lineTo(b, 106);
  }
  if (t < 6.99) ctx.clip();
  ctx.fill(art.type);
  ctx.restore();
}

export function cancel() { stop?.(); }

export async function play() {
  cancel();
  const stage = document.createElement('div');
  stage.className = 'anvil-boot';
  stage.setAttribute('aria-hidden', 'true');
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  stage.append(canvas);
  document.body.append(stage);
  let frame, clock;
  function resize() {
    const ratio = Math.min(devicePixelRatio, 2);
    canvas.width = stage.clientWidth * ratio;
    canvas.height = stage.clientHeight * ratio;
  }
  function draw() {
    const t = clock.currentTime / 1000;
    const scale = canvas.height / 1000;
    const w = canvas.width / (2 * scale);
    ctx.setTransform(scale, 0, 0, scale, canvas.width / 2, 0);
    transit(ctx, t, w);
    if (t < 7.15) frame = requestAnimationFrame(draw);
  }
  stop = () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('resize', resize);
    clock?.cancel();
    stage.remove();
    stop = null;
  };
  try {
    const resources = await preload();
    if (!stage.isConnected) return;
    prepare(resources);
    resize();
    window.addEventListener('resize', resize);
    if (!ctx) throw Error('Canvas 2D unavailable');
    frame = requestAnimationFrame(draw);
  } catch (error) {
    console.warn('铁砧标志加载失败', error);
    stage.innerHTML = '<img src="./assets/anvil.svg#compact" alt="">';
  }
  clock = stage.animate([{ opacity: 1 }, { opacity: 1, offset: .91 }, { opacity: 0 }],
    { duration: 8000, fill: 'both' });
  clock.onfinish = stop;
}
