// The feathers fold into the supplied crest in its native 192 × 192 coordinates.
const FILM_MS = 8000;
const HANDOFF_MS = 950;
let artwork, stop;

async function loadArtwork() {
  const response = await fetch('./assets/kruger.svg');
  if (!response.ok) throw Error(response.statusText);
  const svg = new DOMParser().parseFromString(await response.text(), 'image/svg+xml');
  const [eagle, frame, name] = [...svg.querySelectorAll('path')].map(p => new Path2D(p.getAttribute('d')));
  if (!name) throw Error('Incomplete Kruger crest');
  return { eagle, frame, name };
}

export function preload() {
  return artwork ??= loadArtwork().catch(error => {
    artwork = null;
    throw error;
  });
}

function ease(t, start, end) {
  const u = Math.max(0, Math.min(1, (t - start) / (end - start)));
  return u * u * (3 - 2 * u);
}

const mix = (a, b, u) => a + (b - a) * u;
const ink = '#ebdcb8';

// Draw the leading portion of a cubic without flattening the curve to line segments.
function stroke(c, [x, y], [ax, ay], [bx, by], [ex, ey], u) {
  const v = 1 - u;
  c.beginPath();
  c.moveTo(x, y);
  c.bezierCurveTo(
    mix(x, ax, u), mix(y, ay, u),
    v * v * x + 2 * v * u * ax + u * u * bx,
    v * v * y + 2 * v * u * ay + u * u * by,
    v ** 3 * x + 3 * v * v * u * ax + 3 * v * u * u * bx + u ** 3 * ex,
    v ** 3 * y + 3 * v * v * u * ay + 3 * v * u * u * by + u ** 3 * ey,
  );
  c.stroke();
}

// Distances from the SVG shoulder to the inner and outer corners of each bar.
// The innermost diagonal runs the opposite way to the other three.
const bars = [
  [7.14, 12.42, 26.52, 34.55],
  [13.98, 19.28, 33.28, 25.34],
  [20.84, 26.14, 22.99, 15.07],
  [27.70, 32.88, 12.72, 4.98],
];
const foldedAt = 5.02;
const filledAt = 5.34;

// One bundle per flight feather. The same strokes run from the opening
// calligraphic gesture to the four parallel bars in the original drawing.
function wing(c, t, scale) {
  const open = ease(t, .78, 3.18);
  for (let i = 3; i >= 0; i--) {
    const [inner, outer, innerY, outerY] = bars[i];
    const endTime = foldedAt - i * .1;
    const fold = ease(t, endTime - 1.5, endTime);
    const swept = open * (1 - fold);
    for (let j = 0; j <= 6; j++) {
      const v = j / 6;
      const line = (i + .86 * v) / 3.86;
      const u = ease(t, .02 + (3 - i) * .08 + j * .045, 1.52 + j * .09 + i * .12);
      if (u === 0) continue;
      // Keep the entire stroke inside the bar, including its half-width.
      const inset = mix(0, .5, fold);
      const x = mix(inner + inset, outer - inset, v);
      const y = mix(innerY, outerY, (x - inner) / (outer - inner));
      const point = (initialX, initialY, spreadX, spreadY, finalY) => [
        mix(initialX, x, open) + swept * (spreadX - x),
        mix(initialY, finalY, open) + swept * (spreadY - finalY),
      ];
      const start = point(2, 12 - line * 6, 6 + line * 42, -3 - line * 13, 0);
      const a = point(32, -78 + line * 69, 9 + line * 56, 8 - line * 36, y * .33);
      const b = point(91, 73 - line * 103, 21 + i * 25, 38 - i * 16 - v * 18, y * .67);
      const end = point(147, -23 - line * 24, 43 + i * 29, 29 - i * 22, y);
      c.globalAlpha = j === 0 || j === 6 ? .96 : .54;
      c.lineWidth = Math.max(1 / scale, (j === 0 || j === 6 ? .52 : .24) + fold * .56);
      stroke(c, start, a, b, end, u);
    }
  }
  c.globalAlpha = 1;
}

function crest(c, art, t, scale) {
  c.fillStyle = c.strokeStyle = ink;
  if (t < filledAt) {
    c.save();
    if (t >= foldedAt) c.clip(art.eagle);
    for (const side of [-1, 1]) {
      c.save();
      c.translate(96.15, 86.91);
      c.scale(side, 1);
      wing(c, t, scale);
      c.restore();
    }
    c.restore();
  }
  // Isolate the eagle's body until the linework meets its shoulders.
  if (t > 1.95 && t < filledAt) {
    c.save();
    c.beginPath();
    c.rect(90.2, 73, 11.8, 70 * ease(t, 1.95, 3.26));
    c.clip();
    c.lineWidth = Math.max(1 / scale, .47);
    c.globalAlpha = 1 - ease(t, 4.7, foldedAt);
    c.stroke(art.eagle);
    c.globalAlpha = ease(t, 3.78, 4.92);
    c.fill(art.eagle);
    c.restore();
  }
  if (t < foldedAt) return;
  c.globalAlpha = ease(t, foldedAt, filledAt);
  c.fill(art.eagle);
  c.globalAlpha = 1;

  const y = mix(158, 34, ease(t, foldedAt, 5.96));
  const x = mix(82, 0, ease(t, 5.94, 6.56));
  c.save();
  c.beginPath();
  c.rect(10, Math.max(37, y), 172, 159 - Math.max(37, y));
  c.rect(10, 34, 86 - x, 3);
  c.rect(96 + x, 34, 86 - x, 3);
  c.clip();
  c.fill(art.frame);
  c.restore();

  if (t < 5.93) return;
  c.save();
  c.beginPath();
  c.rect(26, 41, 140, 35 * ease(t, 5.93, 7.16));
  c.clip();
  c.fill(art.name);
  c.restore();
}

function draw(c, art, t) {
  const { width, height } = c.canvas;
  const pull = ease(t, .74, 3.2);
  const settle = ease(t, 3.35, 6.9);
  const scale = Math.min(width / 320, height / 220) * mix(1.74, 1, pull) * (1 - .18 * settle);
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = '#080f10';
  c.fillRect(0, 0, width, height);
  c.setTransform(scale, 0, 0, scale, width / 2, height / 2);
  c.translate(-96, -mix(79, 88 + 4 * settle, pull));
  crest(c, art, t, scale);
}

export function cancel() { stop?.(); }

export async function play(parts) {
  cancel();
  const stage = document.createElement('div');
  stage.className = 'kruger-boot';
  stage.setAttribute('aria-hidden', 'true');
  const canvas = document.createElement('canvas');
  stage.append(canvas);
  document.body.append(stage);
  const ctx = canvas.getContext('2d');
  const animations = [];
  let frame;
  function resize() {
    const ratio = Math.min(2, devicePixelRatio);
    canvas.width = Math.round(stage.clientWidth * ratio);
    canvas.height = Math.round(stage.clientHeight * ratio);
  }
  stop = () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('resize', resize);
    for (const animation of animations) animation.cancel();
    stage.remove();
    stop = null;
  };
  let art;
  try {
    art = await preload();
    if (!stage.isConnected) return;
    if (!ctx) throw Error('Canvas 2D unavailable');
    resize();
    window.addEventListener('resize', resize);
  } catch (error) {
    if (!stage.isConnected) return;
    console.warn('克鲁格标志加载失败', error);
    stage.innerHTML = '<img src="./assets/kruger.svg" alt="">';
  }
  // Keep the entire film opaque. Only the separate handoff reveals the dashboard.
  const clock = stage.animate([{ opacity: 1 }, { opacity: 0 }],
    { delay: FILM_MS, duration: 660, fill: 'both' });
  animations.push(clock);
  function paint() {
    const ms = clock.currentTime ?? 0;
    draw(ctx, art, Math.min(ms, FILM_MS) / 1000);
    if (ms < FILM_MS) frame = requestAnimationFrame(paint);
  }
  if (art && ctx) paint();
  for (const [i, panel] of [parts.topbar, parts.status, parts.controls, parts.footer].entries()) {
    animations.push(panel.animate([
      { opacity: 0, transform: 'translateY(10px)' },
      { opacity: 1, transform: 'none' },
    ], { delay: FILM_MS + i * 85, duration: HANDOFF_MS - i * 85,
      easing: 'cubic-bezier(.2,.7,.25,1)', fill: 'both' }));
  }
  animations.at(-1).onfinish = stop;
}
