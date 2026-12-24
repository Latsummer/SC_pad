// Only the plotter timeline is scaled. The dashboard takes another 1792 ms.
const DRAFT_MS = 6208;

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

  const straight = [];
  const addStraight = (axis, position, isNotation, delay, duration) =>
    straight.push({ axis, position, isNotation, delay, duration });
  addStraight('h', top, false, 0, 460);
  addStraight('h', bottom, false, 70, 460);
  addStraight('v', left, false, 140, 500);
  addStraight('v', right, false, 210, 500);
  addStraight('h', mapY(127.9), false, 360, 560);
  addStraight('v', mapX(96), false, 460, 620);
  [50.84, 58, 68.7, 74.95, 86.75, 94.7, 109.91, 143].forEach((y, index) => {
    addStraight('h', mapY(y), true, 140 + index * 90, 520);
  });
  [8, 27.61, 37.11, 66.44, 88, 109.5, 139.34, 149.83, 165.42, 184].forEach((x, index) => {
    addStraight('v', mapX(x), true, 140 + (index + 8) * 90, 520);
  });
  straight.forEach((guide, index) => {
    guide.exitStart = 6000 + index * 6;
  });

  const dashed = [];
  [[60, 7], [94, 41], [117, 64], [143, 90], [176, 123]].forEach(([startX, endX], index) => {
    dashed.push({
      kind: 'line',
      x1: mapX(startX),
      y1: mapY(45),
      x2: mapX(endX),
      y2: mapY(148),
      isNotation: true,
      delay: [260, 560, 860, 1160, 1460][index],
      duration: 620,
    });
  });
  const curved = [
    { kind: 'circle', x: 49, y: 82, radius: 18 },
    { kind: 'circle', x: 126, y: 91, radius: 24 },
    { kind: 'arc', x: 49, y: 82, radius: 33, start: -165, end: -12 },
    { kind: 'arc', x: 126, y: 94, radius: 40, start: -155, end: 110 },
    { kind: 'arc', x: 96, y: 112, radius: 72, start: 190, end: 350 },
    { kind: 'arc', x: 96, y: 116, radius: 88, start: 198, end: 342 },
  ];
  const curvedTiming = [[680, 360], [760, 660], [800, 780], [900, 980], [1000, 1240], [1060, 1420]];
  curved.forEach((guide, index) => {
    dashed.push({
      ...guide,
      cx: mapX(guide.x),
      cy: mapY(guide.y),
      radius: guide.radius * stageScale,
      isNotation: false,
      delay: curvedTiming[index][1],
      duration: curvedTiming[index][0],
    });
  });
  dashed.forEach((guide, index) => {
    guide.exitStart = 6010 + index * 8;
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
    straight,
    dashed,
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

  const enter = (guide) => revealProgress(time, guide.delay, guide.duration, revealEasing.standard);
  const leave = (guide) => revealProgress(time, guide.exitStart, 560, revealEasing.in);
  const guideStyle = (isNotation) => {
    ctx.strokeStyle = isNotation ? 'rgba(124, 168, 203, 0.31)' : 'rgba(139, 184, 219, 0.62)';
    ctx.lineWidth = isNotation ? 1 : 1.15;
  };

  for (const guide of scene.straight) {
    const drawn = enter(guide);
    if (drawn <= 0) continue;
    let start = 0;
    let end = drawn;
    if (time >= guide.exitStart) {
      start = leave(guide);
      if (start >= 1) continue;
      end = 1;
    }
    guideStyle(guide.isNotation);
    ctx.beginPath();
    if (guide.axis === 'h') {
      ctx.moveTo(left + (right - left) * start, guide.position);
      ctx.lineTo(left + (right - left) * end, guide.position);
    } else {
      ctx.moveTo(guide.position, top + (bottom - top) * start);
      ctx.lineTo(guide.position, top + (bottom - top) * end);
    }
    ctx.stroke();
  }

  for (const guide of scene.dashed) {
    const drawn = enter(guide);
    if (drawn <= 0) continue;
    let start = 0;
    let end = drawn;
    if (time >= guide.exitStart) {
      start = leave(guide);
      if (start >= 1) continue;
      end = 1;
    }
    guideStyle(guide.isNotation);
    ctx.beginPath();
    if (guide.kind === 'line') {
      ctx.moveTo(guide.x1 + (guide.x2 - guide.x1) * start, guide.y1 + (guide.y2 - guide.y1) * start);
      ctx.lineTo(guide.x1 + (guide.x2 - guide.x1) * end, guide.y1 + (guide.y2 - guide.y1) * end);
    } else if (guide.kind === 'circle') {
      const circleStart = -Math.PI / 2;
      ctx.arc(
        guide.cx,
        guide.cy,
        guide.radius,
        circleStart + Math.PI * 2 * start,
        circleStart + Math.PI * 2 * end,
      );
    } else {
      const arcStart = (guide.start * Math.PI) / 180;
      const arcEnd = (guide.end * Math.PI) / 180;
      ctx.arc(
        guide.cx,
        guide.cy,
        guide.radius,
        arcStart + (arcEnd - arcStart) * start,
        arcStart + (arcEnd - arcStart) * end,
      );
    }
    ctx.stroke();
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

  // Guides and the RSI strokes start together. The guides sweep ahead while
  // the mark keeps moving at a steady pen speed over the finished plot.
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

  const logoAlpha = revealProgress(time, 4780, 780, revealEasing.out);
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
