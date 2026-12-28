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
  [300, 447], [292, 447], [278, 424], [275, 411], [221, 411],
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
    points.push({ x, y, tx, ty });
  }
  for (const [x, y, d] of half) add(x, y, d / (2 * length));
  add(0, (411 - 224) / 448, .5);
  for (let i = half.length - 1; i > 0; i--) {
    const [x, y, d] = half[i];
    add(-x, y, 1 - d / (2 * length));
  }
  jet.closePath();
  art = { type, crest, jet, points };
}

const ink = '#13191a';

// A tilted atmospheric limb recedes beneath the aircraft. Reuse the same
// curve for the colour reversal when the nose breaks into open space.
function horizon(ctx, w, edge, tilt, bow) {
  ctx.moveTo(-w, edge + bow + tilt);
  ctx.quadraticCurveTo(0, edge - bow, w, edge + bow - tilt);
}

function atmosphere(ctx, w, edge, tilt, bow) {
  if (edge > 1100 + tilt) return;
  ctx.save();
  ctx.beginPath();
  horizon(ctx, w, edge, tilt, bow);
  ctx.lineTo(w, 1200 + tilt + bow);
  ctx.lineTo(-w, 1200 + tilt + bow);
  ctx.clip();
  const sky = ctx.createLinearGradient(0, edge, 0, edge + 940);
  sky.addColorStop(0, '#e2ebd9');
  sky.addColorStop(.36, '#a3c4b7');
  sky.addColorStop(1, '#406d69');
  ctx.fillStyle = sky;
  ctx.fillRect(-w, 0, 2 * w, 1000);
  ctx.restore();
  for (const [gap, tone] of [[10, '#c2d9c6'], [18, '#71958b'], [38, '#365550']]) {
    ctx.beginPath();
    horizon(ctx, w, edge - gap, tilt, bow + gap * .1);
    ctx.strokeStyle = tone;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

function transit(ctx, t, w) {
  const shift = ease(t, 4.8, 6.65);
  const radius = Math.min(w * .77, 280);
  const finalScale = Math.min(w / 111, 8.59);
  const scale = radius / 15.36 * (1 - shift) + finalScale * shift;
  const fold = ease(t, 3.08, 4.15);
  const open = ease(t, 3.15, 4.95);
  ctx.fillStyle = ink;
  ctx.fillRect(-w, 0, 2 * w, 1000);
  const edge = 180 + 150 * t + 405 * t * t;
  const tilt = Math.min(w * .26, 240) * (1 - ease(t, 0, 1.55));
  const bow = Math.min(w * .22, 195);
  atmosphere(ctx, w, edge, tilt, bow);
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

  const y = (190 - 28 * ease(t, 0, 1.4)) / scale * (1 - ease(t, 1.35, 3.15));
  const height = 11 + 6.8 * ease(t, 1.15, 3.08);
  if (t < 3.36) {
    ctx.globalAlpha = ease(t, .18, .8) * (1 - ease(t, 2.68, 3.36));
    ctx.fillStyle = '#bb9565';
    ctx.fillRect(-.065, y, .13, 600 / scale);
    ctx.globalAlpha = 1;
  }
  if (fold === 0) {
    // Reverse the silhouette exactly at the horizon and solar limb.
    ctx.save();
    ctx.translate(0, y);
    ctx.scale(height, height);
    ctx.fillStyle = ink;
    ctx.fill(art.jet);
    ctx.restore();
    if (t < 2.78) {
      ctx.beginPath();
      horizon(ctx, w / scale, (edge - 500) / scale - 1.61, tilt / scale, bow / scale);
      ctx.lineTo(w / scale, -100);
      ctx.lineTo(-w / scale, -100);
      ctx.closePath();
      ctx.moveTo(15.36, sunY);
      ctx.arc(0, sunY, 15.36, 0, Math.PI * 2);
      ctx.clip('evenodd');
      ctx.translate(0, y);
      ctx.scale(height, height);
      ctx.fillStyle = '#b7cdc0';
      ctx.fill(art.jet);
    }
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
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillRect(-17, -27, 34, 54);
      ctx.restore();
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
  clock = stage.animate([{ opacity: 1 }, { opacity: 1, offset: .91 }, { opacity: 0 }],
    { duration: 8000, fill: 'both' });
  clock.onfinish = stop;
}
