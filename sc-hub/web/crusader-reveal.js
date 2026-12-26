const INTRO_MS = 8000;
const WAKE_END = 5.13;
const TAU = Math.PI * 2;
let stop;

export function cancel() {
  stop?.();
}

function ease(start, end, time) {
  const x = Math.max(0, Math.min(1, (time - start) / (end - start)));
  return x * x * (3 - 2 * x);
}

function mix(from, to, fraction) {
  return from + (to - from) * fraction;
}

// Repeat the same spectrum along the flight path and around the curled ribbon.
const spectrum = ['#568bd6', '#62d5ec', '#b4eee7', '#fff3e2', '#ffb28e', '#e78eaa', '#948fce'];

function tintWake(gradient, cycles) {
  const count = spectrum.length * cycles;
  for (let i = 0; i <= count; i++) {
    gradient.addColorStop(i / count, spectrum[i % spectrum.length]);
  }
  return gradient;
}

// Use the same coordinate space as the crest, whose blue ring is centred at
// (97,89). Each streamline keeps its position across the ribbon as it curls.
function drawWake(ctx, time, span) {
  const curl = ease(1.55, 3.85, time);
  const settle = ease(3.35, 4.98, time);
  const width = mix(span, 91, curl);
  const sweep = time * 1.56;
  const travel = time * .34;
  const origin = width * (2 * (travel % 1) - 3);
  const stream = tintWake(ctx.createLinearGradient(origin, 0, origin + 4 * width, 0), 2);
  const turn = ease(2.35, 3.58, time);
  const orbit = turn && tintWake(ctx.createConicGradient(TAU * travel, 0, 0), 1);
  ctx.lineCap = 'round';

  const intervals = 28;
  for (let line = 0; line <= intervals; line++) {
    const band = line / intervals;
    const offset = band - .5;
    const start = .08 + band * .61;
    const head = ease(start, start + 1.27, time);
    if (!head) continue;
    const wrap = ease(1.45 + band * .48, 3.64 + band * .33, time);
    const tilt = (1 - settle) * (-.39 + .16 * Math.sin(sweep + band));
    const cosTilt = Math.cos(tilt);
    const sinTilt = Math.sin(tilt);
    const radius = mix(77 + offset * 41, 18.2 + band * 14, settle);
    const phase = (1 - settle) * (sweep - 3.7 + offset * 1.12);
    const flatten = mix(.5, 1, settle);
    const gap = Math.asin(7.6 / radius);
    const steps = 116;
    const lead = line % (intervals / 4) === 0;
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const u = head * i / steps;
      const x = (u * 2 - 1) * width;
      const y = 24 * Math.sin(u * 6 - sweep + offset * 2.4)
        + 13 * Math.sin(u * 10 + sweep * .6 + offset * 1.4)
        + offset * (34 + 14 * Math.sin(u * 8 - sweep)) - x * .11;
      const angle = phase + gap + (TAU - 2 * gap) * u;
      const ripple = (1 - settle) * Math.sin(3 * angle - sweep + band * 2);
      const rx = (radius + ripple * 7) * Math.cos(angle);
      const ry = radius * flatten * Math.sin(angle) + ripple * 9;
      const px = mix(x, rx * cosTilt - ry * sinTilt, wrap);
      const py = mix(y, rx * sinTilt + ry * cosTilt, wrap);
      ctx.lineTo(px, py);
    }
    const opacity = (.52 + .46 * Math.pow(Math.cos(offset * 6 + sweep), 4))
      * (1 - ease(4.68, WAKE_END, time));
    ctx.lineWidth = lead ? .48 : .28;
    if (turn < 1) {
      ctx.globalAlpha = opacity * (1 - turn);
      ctx.strokeStyle = stream;
      ctx.stroke();
    }
    if (turn > 0) {
      ctx.globalAlpha = opacity * turn;
      ctx.strokeStyle = orbit;
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

function fly(stage, clock) {
  const canvas = stage.querySelector('canvas');
  const crest = stage.querySelector('.crest');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  let frame;
  function paint() {
    const time = (clock.currentTime ?? 0) / 1000;
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    if (width && height) {
      const ratio = Math.min(devicePixelRatio, 1920 / width, 1440 / height);
      const w = Math.round(width * ratio);
      const h = Math.round(height * ratio);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.resetTransform();
      ctx.clearRect(0, 0, w, h);
      const scale = crest.getBoundingClientRect().width * ratio / 192;
      const span = w / (2 * scale) + 2;
      ctx.setTransform(scale, 0, 0, scale, w / 2 + scale, h / 2 - scale * 7);
      if (time < WAKE_END) drawWake(ctx, time, span);
    }
    if (time < WAKE_END) frame = requestAnimationFrame(paint);
  }
  paint();
  return () => cancelAnimationFrame(frame);
}

// Mirror the moving colour band at the wordmark's centreline.
function wordmark(row) {
  return `<g class="${row}">
    <g clip-path="url(#crusader-${row})">
      <use href="#crusader-art"/>
      <g mask="url(#crusader-type)">
        <g clip-path="url(#crusader-half)"><use class="wash" href="#crusader-band"/></g>
        <g transform="translate(192 0) scale(-1 1)" clip-path="url(#crusader-half)">
          <use class="wash" href="#crusader-band"/>
        </g>
      </g>
    </g>
  </g>`;
}

export function play(parts) {
  cancel();
  const stage = document.createElement('div');
  stage.className = 'crusader-boot';
  stage.setAttribute('aria-hidden', 'true');
  stage.innerHTML = `
    <div class="aura"></div><div class="daybreak"></div>
    <svg class="crest" viewBox="0 0 192 192">
      <defs>
        <image id="crusader-art" href="./assets/crusader.svg" width="192" height="192"/>
        <clipPath id="crusader-ring">
          <path clip-rule="evenodd" d="M62 55H131V123H62Z M88 55H105V105H88Z"/>
        </clipPath>
        <clipPath id="crusader-blade"><path d="M70 8H124V54H104V104H89V54H70Z"/></clipPath>
        <mask id="crusader-steel" mask-type="alpha" maskUnits="userSpaceOnUse" x="70" y="8" width="54" height="96">
          <use href="#crusader-art" clip-path="url(#crusader-blade)"/>
        </mask>
        <linearGradient id="crusader-current" x2="0" y2="1">
          <stop stop-color="#568bd6" stop-opacity="0"/>
          <stop offset=".48" stop-color="#449acb"/>
          <stop offset=".76" stop-color="#77d6dc"/>
          <stop offset="1" stop-color="#f4b492"/>
        </linearGradient>
        <linearGradient id="crusader-ink" href="#crusader-current" x2="1" y2="0"/>
        <mask id="crusader-type" mask-type="alpha" maskUnits="userSpaceOnUse" x="0" y="124" width="192" height="68">
          <use href="#crusader-art"/>
        </mask>
        <rect id="crusader-band" x="60" y="124" width="36" height="68" fill="url(#crusader-ink)"/>
        <clipPath id="crusader-half"><rect x="96" y="124" width="96" height="68"/></clipPath>
        <clipPath id="crusader-letters"><rect y="124" width="192" height="46"/></clipPath>
        <clipPath id="crusader-signature"><rect y="170" width="192" height="22"/></clipPath>
      </defs>
      <use class="ring" href="#crusader-art" clip-path="url(#crusader-ring)"/>
      <g class="blade">
        <use href="#crusader-art" clip-path="url(#crusader-blade)"/>
        <g mask="url(#crusader-steel)">
          <rect class="current" x="70" y="-46" width="54" height="48" fill="url(#crusader-current)"/>
        </g>
      </g>
      ${wordmark('letters')}
      ${wordmark('signature')}
    </svg>
    <canvas></canvas>`;
  document.body.append(stage);
  const motions = [];
  function animate(target, frames, delay, duration, easing = 'ease-in-out') {
    const node = typeof target === 'string' ? stage.querySelector(target) : target;
    const motion = node.animate(frames, { delay, duration, easing, fill: 'both' });
    motions.push(motion);
    return motion;
  }

  const clock = animate(stage, [
    { opacity: 1 }, { opacity: 1, offset: INTRO_MS / (INTRO_MS + 480) }, { opacity: 0 },
  ], 0, INTRO_MS + 480, 'linear');
  animate('.aura', { opacity: [0, .74, 1, .38] }, 0, 7400);
  const fade = { opacity: [0, 1] };
  animate('.daybreak', fade, 3830, 1660);
  animate('.ring', fade, 4580, 530);
  animate('.blade', { clipPath: ['inset(0 0 94%)', 'inset(0 0 44%)'] }, 4830, 820);
  // Track the reveal edge in the SVG's 192-unit viewBox, then clear the tip.
  animate('.current', { transform: ['translateY(11.52px)', 'translateY(107.52px)'] }, 4830, 820);
  animate('.current', { opacity: [1, 0] }, 5500, 350);
  function expand(row, delay, duration) {
    const group = stage.querySelector(row);
    animate(group, { clipPath: ['inset(0 50%)', 'inset(0)'] }, delay, duration);
    group.querySelectorAll('.wash').forEach(band => {
      animate(band, { transform: ['translateX(0)', 'translateX(96px)'] }, delay, duration);
    });
  }
  expand('.letters', 5510, 940);
  expand('.signature', 6220, 650);
  [parts.topbar, parts.shield, parts.flight, parts.alerts, parts.power, parts.quantum, ...parts.cards]
    .forEach((node, i) => animate(node, fade, INTRO_MS + i * 26, 370));
  const release = fly(stage, clock);
  const last = animate(parts.footer, fade, INTRO_MS + 400, 320);
  stop = () => {
    last.onfinish = null;
    release?.();
    motions.forEach(motion => motion.cancel());
    stage.remove();
    stop = null;
  };
  last.onfinish = stop;
}
