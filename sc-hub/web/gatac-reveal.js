import { createEngraving } from './gatac-engrave.js';

const INTRO_MS = 8000;
const HANDOFF_MS = 1475;
const FADE_MS = 725;
const SCENE_MS = 6400;
let overlay;
let sequence = [];
let frame;
const mix = (from, to, progress) => from + (to - from) * progress;

const fragmentSpecs = [
  {
    piece: 'g',
    from: { x: -44, y: -22, rotate: -118, scale: 1.55 },
    delay: 3200,
    duration: 2000,
  },
  {
    piece: 'a-left',
    from: { x: -18, y: -42, rotate: -86, scale: 1.6 },
    delay: 3340,
    duration: 1920,
  },
  {
    piece: 't',
    from: { x: 0, y: -48, rotate: -150, scale: 1.72 },
    delay: 3480,
    duration: 1880,
  },
  {
    piece: 'a-right',
    from: { x: 18, y: -40, rotate: 96, scale: 1.6 },
    delay: 3620,
    duration: 1820,
  },
  {
    piece: 'c',
    from: { x: 44, y: -20, rotate: 124, scale: 1.55 },
    delay: 3760,
    duration: 1760,
  },
  {
    piece: 'fin-center-left',
    from: { x: -14, y: 58, rotate: -34, scale: 1.45 },
    delay: 3420,
    duration: 2160,
  },
  {
    piece: 'fin-center-right',
    from: { x: 14, y: 58, rotate: 34, scale: 1.45 },
    delay: 3500,
    duration: 2140,
  },
  {
    piece: 'fin-left',
    from: { x: -44, y: 28, rotate: -102, scale: 1.5 },
    delay: 3920,
    duration: 1620,
  },
  {
    piece: 'fin-right',
    from: { x: 44, y: 28, rotate: 102, scale: 1.5 },
    delay: 4000,
    duration: 1600,
  },
];

export function cancel() {
  cancelAnimationFrame(frame);
  for (const animation of sequence) animation.cancel();
  sequence = [];
  overlay?.remove();
  overlay = null;
}

function animate(node, frames, delay, duration, easing = 'ease-in-out', fill = 'both') {
  const animation = node.animate(frames, { delay, duration, fill, easing });
  sequence.push(animation);
  return animation;
}

function fragmentTransform(state) {
  return `translate(${state.x}px, ${state.y}px) rotate(${state.rotate}deg) scale(${state.scale})`;
}

function fragmentFrames(spec) {
  const { from } = spec;
  const settled = { x: 0, y: 0, rotate: 0, scale: 1 };
  return [
    { opacity: 0, transform: fragmentTransform(from), easing: 'cubic-bezier(.2,.66,.28,1)' },
    {
      opacity: 1,
      transform: fragmentTransform({
        x: from.x * 0.82,
        y: from.y * 0.82,
        rotate: from.rotate * 0.84,
        scale: mix(1, from.scale, 0.82),
      }),
      offset: 0.16,
      easing: 'cubic-bezier(.24,.58,.24,1)',
    },
    {
      opacity: 1,
      transform: fragmentTransform({
        x: from.x * 0.16,
        y: from.y * 0.16,
        rotate: from.rotate * 0.18,
        scale: mix(1, from.scale, 0.16),
      }),
      offset: 0.72,
      easing: 'cubic-bezier(.2,.74,.24,1)',
    },
    { opacity: 1, transform: fragmentTransform(settled) },
  ];
}

function film(stage, clock) {
  const canvas = stage.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const assembly = stage.querySelector('.assembly');
  animate(
    stage.querySelector('.scene'),
    [{ opacity: 1 }, { opacity: 1, offset: 5720 / SCENE_MS }, { opacity: 0 }],
    0,
    SCENE_MS,
    'linear',
  );
  if (!ctx) return;

  const drawEngraving = createEngraving();
  function paint() {
    const time = (clock.currentTime ?? 0) / 1000;
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    if (width && height) {
      const ratio = Math.min(devicePixelRatio, 1920 / width, 1200 / height);
      const pixelWidth = Math.round(width * ratio);
      const pixelHeight = Math.round(height * ratio);
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, width, height);
      drawEngraving(ctx, time, width, height, assembly.getBoundingClientRect().width);
    }
    if (time < 6.46) frame = requestAnimationFrame(paint);
  }
  paint();
}

export function play(parts) {
  cancel();
  overlay = document.createElement('div');
  overlay.className = 'gatac-boot';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.innerHTML = `
    <div class="scene"><canvas></canvas></div>
    <div class="assembly">
      <div class="halo"></div>
      <div class="mark">
        <svg class="mark-parts" viewBox="0 0 192 192" aria-hidden="true">
          <defs>
            <linearGradient id="gatac-boot-glyph" x1="16" y1="32" x2="176" y2="73" gradientUnits="userSpaceOnUse">
              <stop offset="0" stop-color="#9d84ce"/>
              <stop offset=".45" stop-color="#eee5ff"/>
              <stop offset="1" stop-color="#b39ae3"/>
            </linearGradient>
            <linearGradient id="gatac-boot-plum" x1="96" y1="79" x2="96" y2="160" gradientUnits="userSpaceOnUse">
              <stop offset="0" stop-color="#5e2368"/>
              <stop offset=".52" stop-color="#8745a1"/>
              <stop offset="1" stop-color="#c58cf5"/>
            </linearGradient>
          </defs>
          <path class="logo-fragment glyph-fragment" data-piece="g" fill="url(#gatac-boot-glyph)" d="M62.63 32.33 L16 32.33 L39.33 72.72 L48.07 57.57 L53.87 47.48 L42.26 47.48 L43.69 49.98 L39.33 57.57 L29.12 39.92 L58.25 39.92 Z"/>
          <path class="logo-fragment glyph-fragment" data-piece="a-left" fill="url(#gatac-boot-glyph)" d="M82.22 72.72 L90.96 72.72 L67.65 32.33 L44.35 72.72 L53.08 72.72 L67.65 47.48 Z"/>
          <path class="logo-fragment glyph-fragment" data-piece="t" fill="url(#gatac-boot-glyph)" d="M114.97 39.81 L119.3 32.33 L72.67 32.33 L77 39.81 L91.62 39.81 L91.62 65.13 L96 72.72 L100.38 65.13 L100.38 39.81 Z"/>
          <path class="logo-fragment glyph-fragment" data-piece="a-right" fill="url(#gatac-boot-glyph)" d="M138.89 72.72 L147.65 72.72 L124.32 32.33 L101.02 72.72 L109.78 72.72 L124.32 47.48 Z"/>
          <path class="logo-fragment glyph-fragment" data-piece="c" fill="url(#gatac-boot-glyph)" d="M171.62 39.92 L176 32.35 L129.37 32.33 L152.7 72.72 L157.08 65.13 L142.48 39.92 Z"/>
          <path class="logo-fragment fin-fragment" data-piece="fin-left" fill="url(#gatac-boot-plum)" d="M43.91 78.81 L45.08 76.8 C45.36 76.29 45.9 75.98 46.48 75.98 L89.07 75.98 C89.66 75.98 90.17 76.29 90.47 76.8 L91.64 78.81 C91.92 79.32 91.92 79.93 91.64 80.41 L70.35 117.29 C70.07 117.8 69.53 118.11 68.95 118.11 L66.63 118.11 C66.04 118.11 65.53 117.8 65.23 117.29 L43.94 80.41 C43.61 79.9 43.61 79.29 43.91 78.81"/>
          <path class="logo-fragment fin-fragment" data-piece="fin-center-left" fill="url(#gatac-boot-plum)" d="M90.83 92.38 L92.94 92.94 C93.65 93.12 94.14 93.76 94.14 94.49 L94.14 157.5 C94.14 158.24 93.66 158.88 92.94 159.05 L90.83 159.61 C90.12 159.79 89.38 159.48 89.02 158.87 L71.01 127.57 C70.86 127.32 70.81 127.06 70.81 126.78 L70.81 125.23 C70.81 124.95 70.89 124.67 71.01 124.44 L89.02 93.14 C89.4 92.48 90.14 92.17 90.83 92.38"/>
          <path class="logo-fragment fin-fragment" data-piece="fin-center-right" fill="url(#gatac-boot-plum)" d="M101.4 92.38 L99.29 92.94 C98.58 93.12 98.09 93.76 98.09 94.49 L98.09 157.5 C98.09 158.24 98.57 158.88 99.29 159.05 L101.4 159.61 C102.11 159.79 102.85 159.48 103.21 158.87 L121.22 127.57 C121.37 127.32 121.42 127.06 121.42 126.78 L121.42 125.23 C121.42 124.95 121.34 124.67 121.22 124.44 L103.21 93.14 C102.85 92.48 102.11 92.17 101.4 92.38"/>
          <path class="logo-fragment fin-fragment" data-piece="fin-right" fill="url(#gatac-boot-plum)" d="M100.71 78.81 L101.88 76.8 C102.16 76.29 102.7 75.98 103.28 75.98 L145.87 75.98 C146.46 75.98 146.97 76.29 147.27 76.8 L148.44 78.81 C148.72 79.32 148.72 79.93 148.44 80.41 L127.15 117.29 C126.87 117.8 126.33 118.11 125.75 118.11 L123.43 118.11 C122.84 118.11 122.33 117.8 122.03 117.29 L100.74 80.41 C100.43 79.9 100.43 79.29 100.71 78.81"/>
        </svg>
        <img class="logo-final" src="./assets/sc-logo-gatac.svg" alt="Gatac Manufacture" draggable="false" />
      </div>
      <div class="caption">GATAC MANUFACTURE</div>
    </div>`;
  document.body.append(overlay);

  const clock = animate(
    overlay,
    [
      { opacity: 1 },
      { opacity: 1, offset: INTRO_MS / (INTRO_MS + FADE_MS) },
      { opacity: 0 },
    ],
    0,
    INTRO_MS + FADE_MS,
    'linear',
  );
  film(overlay, clock);

  animate(
    overlay.querySelector('.halo'),
    [
      { opacity: 0, transform: 'scale(.82)' },
      { opacity: 0.74, transform: 'scale(1)', offset: 0.54 },
      { opacity: 0.64, transform: 'scale(1.03)' },
    ],
    600,
    4700,
    'cubic-bezier(.22,.61,.36,1)',
  );
  for (const spec of fragmentSpecs) {
    const node = overlay.querySelector(`[data-piece="${spec.piece}"]`);
    animate(node, fragmentFrames(spec), spec.delay, spec.duration, 'linear');
  }

  const finalLogo = overlay.querySelector('.logo-final');
  animate(
    finalLogo,
    [{ opacity: 0 }, { opacity: 1 }],
    5620,
    380,
    'cubic-bezier(.22,.61,.36,1)',
  );
  animate(
    overlay.querySelector('.mark-parts'),
    [
      { opacity: 1 },
      { opacity: 1, offset: 0.999 },
      { opacity: 0 },
    ],
    5620,
    380,
    'linear',
    'forwards',
  );
  animate(
    overlay.querySelector('.mark'),
    [
      { transform: 'translate3d(0,0,0)' },
      { transform: 'translate3d(0,-3px,0)', offset: 0.24 },
      { transform: 'translate3d(0,0,0)', offset: 0.5 },
      { transform: 'translate3d(0,3px,0)', offset: 0.74 },
      { transform: 'translate3d(0,0,0)' },
    ],
    5900,
    2100,
    'ease-in-out',
  );
  animate(
    overlay.querySelector('.caption'),
    [
      { opacity: 0, clipPath: 'inset(0 100% 0 0)', transform: 'translate3d(-50%,6px,0)' },
      { opacity: 1, clipPath: 'inset(0 0 0 0)', transform: 'translate3d(-50%,0,0)' },
    ],
    5740,
    720,
    'cubic-bezier(.22,.61,.36,1)',
  );

  const arrival = [
    { opacity: 0, transform: 'translate3d(0,8px,0)' },
    { opacity: 1, transform: 'translate3d(0,0,0)' },
  ];
  const cardArrival = [
    { opacity: 0, transform: 'translate3d(0,10px,0)' },
    { opacity: 1, transform: 'translate3d(0,0,0)' },
  ];
  const footerArrival = [
    { opacity: 0, transform: 'translate3d(0,4px,0)' },
    { opacity: 1, transform: 'translate3d(0,0,0)' },
  ];
  const modules = [
    parts.topbar,
    parts.shield,
    parts.fuel,
    parts.flight,
    parts.power,
    parts.alerts,
    parts.quantum,
  ];
  modules.forEach((node, index) =>
    animate(node, arrival, INTRO_MS + 45 + index * 90, 380, 'cubic-bezier(.22,.68,.25,1)'),
  );
  parts.cards.forEach((node, index) =>
    animate(
      node,
      cardArrival,
      INTRO_MS + 655 + Math.floor(index / 2) * 125,
      340,
      'cubic-bezier(.22,.68,.25,1)',
    ),
  );
  const last = animate(
    parts.footer,
    footerArrival,
    INTRO_MS + HANDOFF_MS - 220,
    240,
    'cubic-bezier(.22,.68,.25,1)',
  );
  last.onfinish = () => {
    if (sequence.at(-1) === last) cancel();
  };
}
