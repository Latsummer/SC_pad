let source, art, stop;
async function loadArtwork() {
  const response = await fetch('./assets/anvil.svg');
  if (!response.ok) throw Error(response.statusText);
  const svg = new DOMParser().parseFromString(await response.text(), 'image/svg+xml');
  const [type, crest] = [...svg.querySelectorAll('path')].map(path => new Path2D(path.getAttribute('d')));
  return { type, crest };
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

// Trace the right half of the F7C Mk II projection (ships/270.webp, 442×448).
// Keep the hard wing and tail corners without magnifying raster stair steps.
const hornetHalf = [
  [221, 0], [227, 0], [230, 1], [232, 4], [235, 14], [239, 34],
  [243, 61], [247, 89], [278, 107], [281, 111], [285, 153],
  [297, 153], [297, 160], [287, 164], [291, 172],
  [376, 206], [376, 132], [389, 132], [389, 211],
  [431, 226], [437, 226], [441, 255], [331, 250],
  [355, 275], [354, 293], [351, 297], [346, 297], [290, 270],
  [287, 277], [300, 418], [309, 424], [308, 437], [301, 437],
  [300, 447], [292, 447], [278, 424],
  [275, 411], [272, 410], [255, 408], [221, 407],
];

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

// Counterclockwise opening above the Hornet's rear crossbar. Close it
// toward the fuselage as the tail folds into the lower point of the crest.
function tailOpening(path, xScale, yScale, y) {
  path.moveTo(-42 * xScale, y);
  path.lineTo(-50 * xScale, y + 58 * yScale);
  path.quadraticCurveTo(-50 * xScale, y + 71 * yScale, -29 * xScale, y + 71 * yScale);
  path.lineTo(29 * xScale, y + 71 * yScale);
  path.quadraticCurveTo(50 * xScale, y + 71 * yScale, 50 * xScale, y + 58 * yScale);
  path.lineTo(42 * xScale, y);
  path.quadraticCurveTo(0, y - 12 * yScale, -42 * xScale, y);
  path.closePath();
}

export function prepare({ type, crest }) {
  if (art) return;
  // Subdivide straight edges for the circular morph, preserving each vertex.
  const half = [];
  let length = 0;
  for (let i = 1; i < hornetHalf.length; i++) {
    const [x, y] = hornetHalf[i - 1];
    const dx = hornetHalf[i][0] - x, dy = hornetHalf[i][1] - y;
    const distance = Math.hypot(dx, dy);
    const count = Math.ceil(distance / 5);
    for (let j = 0; j < count; j++) {
      const u = j / count;
      half.push([(x + dx * u - 221) / 448, (y + dy * u - 224) / 448, length + distance * u]);
    }
    length += distance;
  }
  const jet = new Path2D();
  const points = [];
  function add(x, y, u) {
    const [tx, ty] = target(u);
    jet.lineTo(x, y);
    points.push({ x, y, tx, ty, delay: ease(ty, -20, 20) });
  }
  for (const [x, y, d] of half) add(x, y, d / (2 * length));
  add(0, (hornetHalf.at(-1)[1] - 224) / 448, .5);
  for (let i = half.length - 1; i > 0; i--) {
    const [x, y, d] = half[i];
    add(-x, y, 1 - d / (2 * length));
  }
  jet.closePath();
  tailOpening(jet, 1 / 448, 1 / 448, (315 - 224) / 448);
  art = { type, crest, jet, points };
}

const ink = '#13191a';

// The horizon recedes inside the outer ribbon, in units of screen height.
function wakeHorizon(ctx, t) {
  const edge = .13 + .09 * t + .082 * t * t;
  const radius = .36 + .12 * t;
  ctx.save();
  ctx.clip();
  ctx.translate(0, edge + radius);
  const sky = ctx.createLinearGradient(0, -radius, 0, -radius + .31);
  sky.addColorStop(0, '#e1ead5');
  sky.addColorStop(.29, '#97bdb0');
  sky.addColorStop(1, '#315b58');
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fillStyle = sky;
  ctx.fill();
  ctx.lineWidth = .0012;
  ctx.strokeStyle = '#e2edda';
  ctx.beginPath();
  ctx.arc(0, 0, radius + .008, Math.PI, 2 * Math.PI);
  ctx.stroke();
  ctx.restore();
}

function wake(ctx, t, y, height, scale) {
  const fade = 1 - ease(t, 2.05, 2.86);
  if (!fade) return;
  const spread = ease(t, 0, 1.35);
  const unit = height * scale / 1000;
  ctx.save();
  ctx.translate(0, y + height * (404 - 224) / 448);
  ctx.scale(1000 / scale, 1000 / scale);
  ctx.globalAlpha = fade;
  function ribbon(root, slope, depth, color, end, phase) {
    const base = root * unit;
    const angle = slope * (.36 + .64 * spread);
    const tint = ctx.createLinearGradient(0, 0, 0, depth);
    tint.addColorStop(0, color);
    tint.addColorStop(.35, end);
    tint.addColorStop(1, end.slice(0, 7) + '00');
    ctx.fillStyle = tint;
    ctx.beginPath();
    // Carry the wave downstream. Keep both roots fixed to the crossbar
    // while the layers drift and widen at slightly different rates.
    for (const side of [1, -1]) {
      for (let i = 0; i <= 64; i++) {
        const d = depth * (side > 0 ? i : 64 - i) / 64;
        const wave = 21 * d - 5.6 * t;
        const drift = .075 * Math.sin(wave) + .055 * Math.sin(33 * d - 4 * t + phase);
        const ripple = .105 * Math.sin(wave + phase + side * 1.2);
        const width = base + angle * d * (1 + ripple);
        ctx.lineTo(side * width + d * drift, d);
      }
    }
    ctx.closePath();
    ctx.fill();
  }
  ribbon(.102, 1.02, .72, '#bde9d7', '#51acaa94', 0);
  wakeHorizon(ctx, t);
  ribbon(.076, .45, .53, '#f6f3d5', '#b7e2cd92', 1.7);
  ribbon(.042, .15, .4, '#fffde5', '#edba79ce', 3.1);
  ctx.restore();
}

function transit(ctx, t, w) {
  const shift = ease(t, 4.52, 6.22);
  const radius = Math.min(w * .77, 280);
  const finalScale = Math.min(w / 111, 8.59);
  const scale = radius / 15.36 * (1 - shift) + finalScale * shift;
  const fold = ease(t, 2.87, 4.46);
  const open = ease(t, 3.02, 4.66);
  ctx.fillStyle = ink;
  ctx.fillRect(-w, 0, 2 * w, 1000);
  ctx.save();
  // Interpolate the centre in screen space so resizing cannot cause overshoot.
  ctx.translate(-72.64 * shift * finalScale, 500 + 1.61 * scale);
  ctx.scale(scale, scale);
  // Cut through to the stationary sage background, including the crest gaps.
  const sunY = -(500 / scale + 17) * (1 - ease(t, .85, 2.78));
  if (t > .85) {
    const disc = 15.36 + open * open * (Math.hypot(w, 1000) / scale + 80);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(0, sunY, disc, 0, 2 * Math.PI);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }

  const y = (115 - 165 * (1 - ease(t, .45, 1.95))) / scale * (1 - ease(t, 1.35, 3.15));
  const height = 11 + 6.8 * ease(t, 1.15, 3.08);
  wake(ctx, t, y, height, scale);
  if (fold === 0) {
    // Reverse the silhouette exactly at the solar limb.
    ctx.save();
    ctx.translate(0, y);
    ctx.scale(height, height);
    ctx.fillStyle = ink;
    ctx.fill(art.jet);
    ctx.restore();
    if (t < 2.78) {
      ctx.beginPath();
      ctx.rect(-12, -40, 24, 80);
      ctx.moveTo(15.36, sunY);
      ctx.arc(0, sunY, 15.36, 0, Math.PI * 2);
      ctx.clip('evenodd');
      ctx.translate(0, y);
      ctx.scale(height, height);
      ctx.fillStyle = '#b7cdc0';
      ctx.fill(art.jet);
    }
  } else {
    const settle = ease(t, 3.92, 5.02);
    ctx.fillStyle = 'rgb(' + (19 + 63 * settle) + ' ' + (25 + 59 * settle) + ' ' + (26 + 43 * settle) + ')';
    if (fold < 1) {
      // Leave the solar rim behind as the outer ring. Only the ship needs
      // to grow into the interior, nose first and trailing edges last.
      ctx.save();
      ctx.beginPath();
      ctx.rect(-16, -16, 11.7, 32);
      ctx.rect(4.3, -16, 11.7, 32);
      ctx.clip();
      ctx.beginPath();
      ctx.arc(0, 0, 15.36, 0, Math.PI * 2);
      ctx.arc(0, 0, 15.36 - 2 * ease(t, 3.02, 3.75), 0, Math.PI * 2, true);
      ctx.clip('evenodd');
      ctx.translate(-23.36, -97.61);
      ctx.fill(art.crest, 'evenodd');
      ctx.restore();

      const outline = new Path2D();
      for (const { x, y: v, tx, ty, delay } of art.points) {
        const progress = ease(t, 2.87 + .27 * delay, 4.17 + .29 * delay);
        outline.lineTo(x * height * (1 - progress) + tx * progress,
          (y + v * height) * (1 - progress) + ty * progress);
      }
      outline.closePath();
      const gap = 1 - ease(t, 2.98, 3.58);
      if (gap > 0) {
        const unit = height / 448;
        tailOpening(outline, unit * gap, unit * gap, y + (315 - 224) * unit);
      }
      // Keep the nose and tail solid until each reaches the insignia.
      // Paint through the mask once to avoid a fringe from erasing an
      // already antialiased silhouette.
      const cut = ease(t, 3.23, 4.4);
      ctx.save();
      ctx.beginPath();
      ctx.rect(-18, -32, 36, 64);
      ctx.ellipse(0, -2 * cut, 18 * cut, 29 * cut, 0, 0, Math.PI * 2);
      ctx.clip('evenodd');
      ctx.fill(outline);
      ctx.restore();
      ctx.clip(outline);
    }
    ctx.translate(-23.36, -97.61);
    ctx.fill(art.crest, 'evenodd');
    if (shift) wordmark(ctx, shift * finalScale / scale);
  }
  ctx.restore();
}

function wordmark(ctx, shift) {
  ctx.save();
  // One continuous cut across the SVG, locked to the crest's travel.
  if (shift < 1) {
    const edge = 44 + 150 * shift;
    ctx.beginPath();
    ctx.moveTo(44, 106);
    ctx.lineTo(edge, 106);
    ctx.lineTo(edge - 9, 86);
    ctx.lineTo(44, 86);
    ctx.clip();
  }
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
  canvas.style.background = ink;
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
    if (canvas.style.background) canvas.style.background = "";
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
  clock = stage.animate([{ opacity: 1 }, { opacity: 1, offset: .935 }, { opacity: 0 }],
    { duration: 8000, fill: 'both' });
  clock.onfinish = stop;
}
