// Only the plotter timeline is scaled. The dashboard takes another 1792 ms.
const DRAFT_MS = 6208;
// The solid mark takes over from the plotting guides at this point.
const LOGO_FILL_START = 4780;
const GUIDE_SETTLE_MS = 560;

document.body.insertAdjacentHTML('beforeend', `
  <div class="manufacturer-reveal" id="manufacturer-reveal" aria-hidden="true" hidden>
    <div class="draft-sheet">
      <canvas class="draft-canvas" id="draft-canvas" aria-hidden="true"></canvas>
      <svg class="draft-source" id="draft-source" viewBox="0 42 192 112" aria-hidden="true">
            <g class="draft-ink">
              <path pathLength="1" d="M66.44 109.91c-1.26 0-2.41-.94-2.71-2.08l-3.14-13.25 14.3-7.09c3.44-1.66 6.37-5.1 7.42-9.29l4.91-18.79c1.24-4.7-1.78-8.57-6.67-8.57H27.61L8 127.84h18.58l4.8-18.68 12.52-6.27 4.49 18.58c.84 3.44 4.38 6.37 8.03 6.37h14.81l4.59-17.95h-9.39v.02Z"/>
              <path pathLength="1" d="M37.11 86.74l.14-.56L41.7 68.7h21.51c1.66 0 2.81.63 2.41 1.99-.3 1.05-1.05 2.29-3.14 3.35L37.11 86.75Z"/>
              <path pathLength="1" d="M139.34 94.68L109.5 74.95c-1.66-1.05-2.29-2.29-1.87-3.96s1.66-2.29 3.35-2.29l27.92.07h.02l.02-.07 4.59-17.83v-.05h-.02l-43.09.05c-3.65 0-7.3 2.93-8.14 6.37L88 74.14c-.84 3.44.84 8.03 3.86 10.02l30.05 20.03c1.66 1.15 1.99 2.2 1.57 3.56-.3 1.05-1.57 2.2-3.23 2.2H97.59L93 127.9h37.56c3.74 0 7.51-2.93 8.36-6.37l4.28-16.8c.82-3.46-.84-8.05-3.86-10.04Z"/>
              <path pathLength="1" d="M165.42 50.82v.02h-.07l-19.85 77.02h18.77L184 50.84z"/>
            </g>
            <g class="draft-amber">
              <path pathLength="1" d="M88.04 109.91h-3.06l-4.61 17.95h3.09l4.63-17.95z"/>
              <path pathLength="1" d="M81.82 109.91h-3l-.02.03-4.68 17.92h3.2l4.64-17.95z"/>
              <path pathLength="1" d="M91.3 109.91h-.21l-4.59 17.95h3.23l4.58-17.95z"/>
              <path pathLength="1" d="M157.55 68.7l4.57-17.86h-3.02l-4.59 17.86z"/>
              <path pathLength="1" d="M151.42 68.7l4.57-17.86h-3l-4.61 17.86z"/>
              <path pathLength="1" d="M149.83 50.84h-.07v-.02h-3.21l-.02.02-4.56 17.86-.03.07h3.23l.03-.07z"/>
            </g>
      </svg>
      <img class="draft-logo-final" alt="" draggable="false" />
    </div>
  </div>
`);
const overlay = document.querySelector('#manufacturer-reveal');
// Static previews and the embedded server both ship the original two-colour SVG.
async function preloadLogo(image) {
  const source = './assets/rsi-logo.svg';
  try {
    const response = await fetch(source);
    if (!response.ok) throw new Error(response.statusText);
    const svg = (await response.text()).replace('fill:#808285', 'fill:#e7f1fa');
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await image.decode?.();
  } catch {
    image.src = source;
  }
}
void preloadLogo(overlay.querySelector('.draft-logo-final'));

let revealToken = 0;
let revealAnimations = [];
let revealTargets = [];
let revealDraftFrame = null;
let revealTimers = [];


const revealEasing = {
  steady: (value) => value,
  standard: (value) => 1 - Math.pow(1 - value, 3),
  out: (value) => 1 - Math.pow(1 - value, 3),
  in: (value) => value * value * value,
};

function revealProgress(time, delay, duration, easing) {
  if (time <= delay) return 0;
  if (time >= delay + duration) return 1;
  return easing((time - delay) / duration);
}

function guideMotionTime(time) {
  const steadyUntil = LOGO_FILL_START - GUIDE_SETTLE_MS;
  if (time <= steadyUntil) return time;
  const settle = Math.min(1, (time - steadyUntil) / GUIDE_SETTLE_MS);
  // Start at the same speed and ease the phase to a stop at LOGO_FILL_START.
  return steadyUntil + GUIDE_SETTLE_MS * (settle - settle ** 3 + (settle ** 4) / 2);
}

function guideMotionEnergy(time) {
  const settleStart = LOGO_FILL_START - GUIDE_SETTLE_MS;
  return Math.max(0, 1 - Math.max(0, (time - settleStart) / GUIDE_SETTLE_MS));
}

function buildDraftCanvas(overlay) {
  const canvas = overlay.querySelector('#draft-canvas');
  const width = Math.max(1, overlay.clientWidth || window.innerWidth);
  const height = Math.max(1, overlay.clientHeight || window.innerHeight);
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const edge = Math.min(width, height) < 760 ? 16 : 24;
  const left = edge;
  const right = width - edge;
  const top = edge;
  const bottom = height - edge;
  const stageWidth = Math.min(width * 0.76, 1120);
  const stageHeight = stageWidth * (112 / 192);
  const stageLeft = (width - stageWidth) / 2;
  const stageTop = (height - stageHeight) / 2;
  const stageScale = stageWidth / 192;
  const mapX = (x) => stageLeft + x * stageScale;
  const mapY = (y) => stageTop + (y - 42) * stageScale;

  // Every guide is derived from RSI's own SVG path coordinates. The datum
  // lines run through shared cap, waist, counter and baseline levels; the
  // axes follow the centres of the actual strokes they help construct.
  const guides = [];
  const attachPulse = (guide, pathLength, pulse) => {
    if (!pulse) return;
    guide.pulseLength = Math.min(128, Math.max(34, pathLength * 0.22));
    guide.pulseGap = Math.max(0, pathLength - guide.pulseLength);
    guide.pulseDuration = pulse.duration;
    guide.pulseOffset = pulse.offset;
  };
  const addGuide = (x1, y1, x2, y2, tone, delay, duration, pulse) => {
    const guide = {
      kind: 'line',
      x1: mapX(x1),
      y1: mapY(y1),
      x2: mapX(x2),
      y2: mapY(y2),
      tone,
      delay,
      duration,
    };
    const pathLength = Math.hypot(guide.x2 - guide.x1, guide.y2 - guide.y1);
    attachPulse(guide, pathLength, pulse);
    guides.push(guide);
  };
  const addCircle = (cx, cy, radius, start, direction, delay, duration, pulse) => {
    const guide = {
      kind: 'circle',
      cx: mapX(cx),
      cy: mapY(cy),
      radius: radius * stageScale,
      startAngle: start * Math.PI / 180,
      direction,
      tone: 'arc',
      delay,
      duration,
    };
    attachPulse(guide, Math.PI * 2 * guide.radius, pulse);
    guides.push(guide);
  };
  const leftUnit = (left - stageLeft) / stageScale;
  const rightUnit = (right - stageLeft) / stageScale;
  const topUnit = 42 + (top - stageTop) / stageScale;
  const bottomUnit = 42 + (bottom - stageTop) / stageScale;
  const addDatum = (y, tone, delay, duration) =>
    addGuide(leftUnit, y, rightUnit, y, tone, delay, duration);
  addDatum(50.84, 'major', 0, 900);
  addDatum(68.74, 'minor', 300, 820);
  addDatum(86.75, 'minor', 520, 780);
  addDatum(109.91, 'minor', 780, 840);
  addDatum(127.86, 'major', 180, 960);

  const xOnSlant = (topX, bottomX, y) =>
    topX + (bottomX - topX) * (y - 50.84) / (127.84 - 50.84);
  const addStrokeAxis = (topX, bottomX, delay, duration, pulse) => {
    addGuide(
      xOnSlant(topX, bottomX, topUnit),
      topUnit,
      xOnSlant(topX, bottomX, bottomUnit),
      bottomUnit,
      'axis',
      delay,
      duration,
      pulse,
    );
  };
  // R's left stem and I's upright, centred between each stroke's two edges.
  addStrokeAxis(36.93, 17.31, 80, 950, { duration: 3300, offset: 0.06 });
  addStrokeAxis(174.675, 154.885, 2760, 820, { duration: 3300, offset: 0.72 });
  // Extend R's bowl axis to the left edge and S's axis to the right edge.
  const rAxisEndY = Math.min(bottomUnit, (230.18 - leftUnit) / 2);
  addGuide(
    94.18, 68,
    230.18 - 2 * rAxisEndY, rAxisEndY,
    'axis', 480, 820, { duration: 3000, offset: 0.28 },
  );
  const sAxisEndY = Math.min(bottomUnit, 79.555 + (rightUnit - 100.68) / 1.506);
  addGuide(
    90.8, 73,
    100.68 + 1.506 * (sAxisEndY - 79.555), sAxisEndY,
    'axis', 1680, 980, { duration: 3200, offset: 0.48 },
  );
  // Extend straight SVG edges past their contact points with the rounded
  // corners. Keep short tangents local and stop long ones at the rulers.
  const addTangent = (x1, y1, x2, y2, before, after, delay) => {
    const length = Math.hypot(x2 - x1, y2 - y1);
    const dx = (x2 - x1) / length;
    const dy = (y2 - y1) / length;
    const from = Math.max(-before, ((dx > 0 ? leftUnit : rightUnit) - x1) / dx,
      (topUnit - y1) / dy);
    const to = Math.min(length + after, ((dx > 0 ? rightUnit : leftUnit) - x1) / dx,
      (bottomUnit - y1) / dy);
    if (from >= to) return;
    addGuide(x1 + dx * from, y1 + dy * from, x1 + dx * to, y1 + dy * to,
      'tangent', delay, 840);
  };
  // R: stem, counter, bowl and leg. All edges run top to bottom.
  addTangent(27.61, 50.84, 8, 127.84, 36, 36, 120);
  addTangent(41.7, 68.7, 37.11, 86.75, 42, 70, 320);
  addTangent(87.22, 59.41, 82.31, 78.2, 42, 34, 540);
  addTangent(62.48, 74.04, 37.11, 86.75, 32, 68, 720);
  addTangent(74.89, 87.49, 60.59, 94.58, 30, 82, 940);
  addTangent(43.9, 102.89, 48.39, 121.47, 28, 44, 1060);
  addTangent(60.59, 94.58, 63.73, 107.83, 24, 54, 1220);
  // S: sloping shoulders and the two parallel sides of the diagonal.
  addTangent(92.28, 57.24, 88, 74.14, 40, 30, 1720);
  addTangent(109.5, 74.95, 139.34, 94.68, 36, 88, 1920);
  addTangent(91.86, 84.16, 121.91, 104.19, 30, 78, 2100);
  addTangent(143.53, 50.82, 138.94, 68.7, 38, 34, 2280);
  addTangent(143.2, 104.73, 138.92, 121.53, 32, 42, 2480);
  addTangent(97.59, 109.95, 93, 127.9, 32, 38, 2640);
  // I: flank the moving centre line.
  addTangent(165.35, 50.84, 145.5, 127.86, 36, 36, 2820);
  addTangent(184, 50.84, 164.27, 127.86, 36, 36, 2980);

  // Large inscribed circles inside R's bowl, R's foot and S's four bends.
  // Three carry the same travelling scan segment as the stroke axes.
  addCircle(74.50, 62.30, 11.53, -90.0, 1, 140, 620, { duration: 2800, offset: 0.18 });
  addCircle(58.10, 117.30, 10.42, 100.0, -1, 1100, 680);
  addCircle(101.90, 61.30, 10.41, -90.0, -1, 2150, 660);
  addCircle(97.90, 76.00, 10.13, -169.0, -1, 2300, 680, { duration: 2600, offset: 0.44 });
  addCircle(129.00, 117.30, 10.54, 90.0, -1, 2880, 680, { duration: 2700, offset: 0.66 });
  addCircle(133.10, 102.80, 10.16, 10.9, -1, 3040, 660);
  guides.forEach((guide, index) => {
    guide.exitStart = 6000 + index * 126 / (guides.length - 1);
  });

  const step = width < 1000 ? 10 : 12;
  const majorEvery = step * 4;
  const labelEvery = step * 8;
  const tickLines = [];
  const tickLabels = [];
  for (let x = left + step; x < right - 1; x += step) {
    const offset = x - left;
    const major = offset % majorEvery === 0;
    const tick = major ? 8 : 4;
    tickLines.push({ x1: x, y1: top, x2: x, y2: top + tick, major });
    tickLines.push({ x1: x, y1: bottom, x2: x, y2: bottom - tick, major });
    if (offset % labelEvery === 0) {
      tickLabels.push({ x, y: top - 8, text: String(offset).padStart(3, '0') });
    }
  }
  for (let y = top + step; y < bottom - 1; y += step) {
    const offset = y - top;
    const major = offset % majorEvery === 0;
    const tick = major ? 8 : 4;
    tickLines.push({ x1: left, y1: y, x2: left + tick, y2: y, major });
    tickLines.push({ x1: right, y1: y, x2: right - tick, y2: y, major });
  }

  const readPaths = (selector) => [...overlay.querySelectorAll(selector)].map((element) => ({
    path: new Path2D(element.getAttribute('d')),
    length: element.getTotalLength(),
  }));
  return {
    canvas,
    ctx,
    width,
    height,
    dpr,
    left,
    right,
    top,
    bottom,
    stageLeft,
    stageTop,
    stageWidth,
    stageHeight,
    stageScale,
    guides,
    tickLines,
    tickLabels,
    ink: readPaths('.draft-ink path'),
    amber: readPaths('.draft-amber path'),
    logo: overlay.querySelector('.draft-logo-final'),
  };
}

function drawDraftFrame(scene, time) {
  const {
    ctx,
    width,
    height,
    dpr,
    left,
    right,
    top,
    bottom,
    stageLeft,
    stageTop,
    stageWidth,
    stageHeight,
    stageScale,
  } = scene;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';

  const motionTime = guideMotionTime(time);
  const motionEnergy = guideMotionEnergy(time);
  const enter = (guide) => revealProgress(time, guide.delay, guide.duration, revealEasing.standard);
  const leave = (guide) => revealProgress(time, guide.exitStart, 560, revealEasing.in);
  const guideStyle = (tone) => {
    if (tone === 'axis') {
      ctx.strokeStyle = 'rgba(143, 199, 235, 0.58)';
      ctx.lineWidth = 1.15;
    } else if (tone === 'tangent') {
      ctx.strokeStyle = 'rgba(135, 194, 231, 0.36)';
      ctx.lineWidth = 1;
    } else if (tone === 'arc') {
      ctx.strokeStyle = 'rgba(141, 213, 250, 0.42)';
      ctx.lineWidth = 1.05;
    } else if (tone === 'major') {
      ctx.strokeStyle = 'rgba(139, 184, 219, 0.58)';
      ctx.lineWidth = 1.15;
    } else {
      ctx.strokeStyle = 'rgba(124, 168, 203, 0.28)';
      ctx.lineWidth = 1;
    }
  };
  const strokePulse = (guide, drawn) => {
    if (!guide.pulseDuration || motionEnergy <= 0 || drawn <= 0.03) return;
    const appear = revealProgress(
      time,
      guide.delay + guide.duration * 0.6,
      guide.duration * 0.4,
      revealEasing.standard,
    );
    const energy = motionEnergy * appear;
    if (energy <= 0.01) return;
    const phase = ((motionTime / guide.pulseDuration + guide.pulseOffset) % 1 + 1) % 1;
    ctx.setLineDash([guide.pulseLength, guide.pulseGap]);
    ctx.lineDashOffset = -phase * (guide.pulseLength + guide.pulseGap);
    ctx.strokeStyle = 'rgba(112, 190, 242, 0.18)';
    ctx.lineWidth = 3.4;
    ctx.globalAlpha = energy;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(205, 236, 255, 0.86)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    ctx.lineDashOffset = 0;
  };

  for (const guide of scene.guides) {
    const drawn = enter(guide);
    if (drawn <= 0) continue;
    let start = 0;
    let end = drawn;
    if (time >= guide.exitStart) {
      start = leave(guide);
      if (start >= 1) continue;
      end = 1;
    }
    guideStyle(guide.tone);
    ctx.beginPath();
    if (guide.kind === 'circle') {
      const turn = Math.PI * 2;
      ctx.arc(
        guide.cx,
        guide.cy,
        guide.radius,
        guide.startAngle + guide.direction * turn * start,
        guide.startAngle + guide.direction * turn * end,
        guide.direction < 0,
      );
      ctx.stroke();
      if (time < guide.exitStart) strokePulse(guide, drawn);
      const markAlpha = Math.min(1, drawn * 2) * (time >= guide.exitStart ? 1 - start : 1);
      if (markAlpha > 0.01) {
        const arm = Math.max(2.4, stageScale * 0.9);
        ctx.save();
        ctx.globalAlpha = markAlpha;
        ctx.strokeStyle = 'rgba(141, 213, 250, 0.56)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(guide.cx - arm, guide.cy);
        ctx.lineTo(guide.cx + arm, guide.cy);
        ctx.moveTo(guide.cx, guide.cy - arm);
        ctx.lineTo(guide.cx, guide.cy + arm);
        ctx.stroke();
        ctx.restore();
      }
      continue;
    }
    ctx.moveTo(guide.x1 + (guide.x2 - guide.x1) * start, guide.y1 + (guide.y2 - guide.y1) * start);
    ctx.lineTo(guide.x1 + (guide.x2 - guide.x1) * end, guide.y1 + (guide.y2 - guide.y1) * end);
    ctx.stroke();
    if (time < guide.exitStart) strokePulse(guide, drawn);
  }

  let tickAlpha = revealProgress(time, 120, 700, revealEasing.out) * 0.88;
  tickAlpha *= 1 - revealProgress(time, 6010, 420, revealEasing.in);
  if (tickAlpha > 0) {
    ctx.save();
    ctx.globalAlpha = tickAlpha;
    ctx.lineWidth = 1.1;
    for (const tick of scene.tickLines) {
      ctx.strokeStyle = tick.major ? 'rgba(220, 235, 248, 0.9)' : 'rgba(173, 205, 231, 0.68)';
      ctx.beginPath();
      ctx.moveTo(tick.x1, tick.y1);
      ctx.lineTo(tick.x2, tick.y2);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(184, 211, 233, 0.8)';
    ctx.font = '500 10px "IBM Plex Mono", "SFMono-Regular", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    for (const label of scene.tickLabels) ctx.fillText(label.text, label.x, label.y);
    ctx.restore();
  }

  // Guides and the RSI strokes start together. Their scan traces stay in
  // motion until the solid fill takes over at the end of the outline pass.
  const logoReady = scene.logo.complete && scene.logo.naturalWidth > 0;
  const inkFade = logoReady ? 1 - revealProgress(time, 5400, 500, revealEasing.in) : 1;
  if (inkFade > 0) {
    ctx.save();
    ctx.setTransform(
      dpr * stageScale,
      0,
      0,
      dpr * stageScale,
      dpr * stageLeft,
      dpr * (stageTop - 42 * stageScale),
    );
    ctx.globalAlpha = inkFade;
    ctx.lineWidth = 2.35 / stageScale;
    ctx.strokeStyle = '#e7f1fa';
    const inkTiming = [[1600, 0], [620, 1060], [1550, 1750], [520, 2960]];
    scene.ink.forEach((entry, index) => {
      const [duration, delay] = inkTiming[index];
      const drawn = revealProgress(time, delay, duration, revealEasing.steady);
      if (drawn <= 0) return;
      ctx.setLineDash([entry.length, entry.length]);
      ctx.lineDashOffset = entry.length * (1 - drawn);
      ctx.stroke(entry.path);
    });
    ctx.lineWidth = 2.45 / stageScale;
    ctx.strokeStyle = '#fbb815';
    scene.amber.forEach((entry, index) => {
      const drawn = revealProgress(time, 3540 + index * 190, 360, revealEasing.out);
      if (drawn <= 0) return;
      ctx.setLineDash([entry.length, entry.length]);
      ctx.lineDashOffset = entry.length * (1 - drawn);
      ctx.stroke(entry.path);
    });
    ctx.restore();
  }

  const logoAlpha = revealProgress(time, LOGO_FILL_START, 780, revealEasing.out);
  if (logoAlpha > 0 && logoReady) {
    ctx.save();
    ctx.globalAlpha = logoAlpha;
    ctx.drawImage(scene.logo, stageLeft, stageTop, stageWidth, stageHeight);
    ctx.restore();
  }
}

export function cancel() {
  revealToken += 1;
  if (revealDraftFrame !== null) {
    cancelAnimationFrame(revealDraftFrame);
    revealDraftFrame = null;
  }
  revealTimers.forEach((timer) => clearTimeout(timer));
  revealTimers = [];
  revealAnimations.forEach((animation) => animation.cancel());
  revealAnimations = [];
  revealTargets.forEach((target) => target.classList.remove('is-draft-entry'));
  revealTargets = [];
  document.documentElement.classList.remove('is-manufacturer-revealing');
  overlay.hidden = true;
  overlay.classList.remove('is-handoff');
}

export async function play(parts) {
  if (typeof overlay.animate !== 'function') return;

  cancel();
  const token = revealToken;
  const root = document.documentElement;
  root.classList.add('is-manufacturer-revealing');
  overlay.classList.remove('is-handoff');
  overlay.hidden = false;
  const scene = buildDraftCanvas(overlay);

  const animate = (element, keyframes, duration, delay = 0, easing = 'linear', fill = 'both') => {
    const animation = element.animate(keyframes, {
      duration,
      delay: DRAFT_MS + delay,
      easing,
      fill,
    });
    revealAnimations.push(animation);
    return animation;
  };
  const drawStart = performance.now();
  const paintDraft = (now) => {
    if (token !== revealToken) return;
    const elapsed = (now - drawStart) * (7760 / DRAFT_MS);
    drawDraftFrame(scene, elapsed);
    if (elapsed < 6700) {
      revealDraftFrame = requestAnimationFrame(paintDraft);
    } else {
      revealDraftFrame = null;
    }
  };
  revealDraftFrame = requestAnimationFrame(paintDraft);

  // The finished logo hands off to the ship interface. Each component still
  // arrives as a dashed drafting fragment before settling into live UI.
  const sketchKeyframes = [
    { opacity: 0, transform: 'translate3d(-10px, 0, 0)' },
    { opacity: 0.86, transform: 'translate3d(0, 0, 0)', offset: 0.58 },
    { opacity: 1, transform: 'translate3d(0, 0, 0)' },
  ];
  const revealSketch = (target, delay, duration, easing = 'cubic-bezier(0.22, 0.61, 0.36, 1)') => {
    if (!target || target.closest('[hidden]')) return null;
    target.classList.add('is-draft-entry');
    revealTargets.push(target);
    const animation = animate(target, sketchKeyframes, duration, delay, easing, 'backwards');
    animation.finished
      .then(() => target.classList.remove('is-draft-entry'))
      .catch(() => {});
    return animation;
  };
  const revealChrome = (target, delay, duration) => {
    if (!target) return null;
    return animate(
      target,
      [{ opacity: 0 }, { opacity: 1 }],
      duration,
      delay,
      'ease-out',
      'backwards',
    );
  };

  // Delays below are relative to the handoff, in real milliseconds.
  revealChrome(parts.topbar, 24, 200);
  revealChrome(parts.status, 8, 224);
  revealSketch(parts.shield, 128, 384);
  revealSketch(parts.flight, 248, 336);
  revealSketch(parts.alerts, 352, 336);
  revealSketch(parts.power, 456, 352);
  revealSketch(parts.fuel, 544, 256);
  revealSketch(parts.quantum, 640, 352);
  const cards = parts.cards;
  cards.forEach((card, index) => {
    card.classList.add('is-draft-entry');
    revealTargets.push(card);
    const animation = animate(
      card,
      sketchKeyframes,
      352,
      816 + index * 72,
      'cubic-bezier(0.22, 0.61, 0.36, 1)',
      'backwards',
    );
    animation.finished
      .then(() => card.classList.remove('is-draft-entry'))
      .catch(() => {});
  });
  revealChrome(parts.footer, 1400, 392);

  const fade = animate(scene.canvas, [{ opacity: 1 }, { opacity: 0 }], 416, 0, 'ease-out');
  revealTimers.push(setTimeout(() => {
    if (token === revealToken) overlay.classList.add('is-handoff');
  }, DRAFT_MS));
  const completion = Promise.all(
    revealAnimations.map((animation) => animation.finished),
  ).catch(() => null);
  try {
    await Promise.all([fade.finished, completion]);
  } catch {
    return;
  }
  if (token !== revealToken) return;
  cancel();
}
