import { drawEngraving } from './gatac-engrave.js';

const INTRO_MS = 8000;
const HANDOFF_MS = 1475;
const FADE_MS = 725;
const SCENE_MS = 6400;
let overlay;
let sequence = [];
let frame;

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
        <img class="logo-piece glyph" src="./assets/sc-logo-gatac.svg" alt="" draggable="false" />
        <img class="logo-piece fins" src="./assets/sc-logo-gatac.svg" alt="" draggable="false" />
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
      { opacity: 0.72, transform: 'scale(1)', offset: 0.54 },
      { opacity: 0.62, transform: 'scale(1.03)' },
    ],
    650,
    4450,
    'cubic-bezier(.22,.61,.36,1)',
  );
  animate(
    overlay.querySelector('.logo-piece.glyph'),
    [
      { opacity: 0, clipPath: 'inset(0 100% 61% 0)', transform: 'translate3d(0,-4%,0)' },
      { opacity: 1, clipPath: 'inset(0 94% 61% 0)', transform: 'translate3d(0,-2%,0)', offset: 0.2 },
      { opacity: 1, clipPath: 'inset(0 0 61% 0)', transform: 'translate3d(0,0.6%,0)', offset: 0.86 },
      { opacity: 1, clipPath: 'inset(0 0 61% 0)', transform: 'translate3d(0,0,0)' },
    ],
    4020,
    1050,
    'cubic-bezier(.22,.68,.24,1)',
  );

  animate(
    overlay.querySelector('.logo-piece.fins'),
    [
      { opacity: 0, transform: 'translate3d(0,16%,0) scale(.98)' },
      { opacity: 1, transform: 'translate3d(0,8%,0) scale(.99)', offset: 0.28 },
      { opacity: 1, transform: 'translate3d(0,-1.4%,0) scale(1)', offset: 0.82 },
      { opacity: 1, transform: 'translate3d(0,0,0) scale(1)' },
    ],
    4300,
    1260,
    'cubic-bezier(.16,.78,.24,1)',
  );

  const finalLogo = overlay.querySelector('.logo-final');
  animate(
    finalLogo,
    [{ opacity: 0 }, { opacity: 1 }],
    5500,
    480,
    'cubic-bezier(.22,.61,.36,1)',
  );
  for (const piece of overlay.querySelectorAll('.logo-piece')) {
    animate(
      piece,
      [
        { opacity: 1 },
        { opacity: 1, offset: 0.999 },
        { opacity: 0 },
      ],
      5500,
      480,
      'linear',
      'forwards',
    );
  }
  animate(
    overlay.querySelector('.mark'),
    [
      { transform: 'translate3d(0,0,0)' },
      { transform: 'translate3d(0,-3px,0)', offset: 0.24 },
      { transform: 'translate3d(0,0,0)', offset: 0.5 },
      { transform: 'translate3d(0,3px,0)', offset: 0.74 },
      { transform: 'translate3d(0,0,0)' },
    ],
    5580,
    2420,
    'ease-in-out',
  );
  animate(
    overlay.querySelector('.caption'),
    [
      { opacity: 0, clipPath: 'inset(0 100% 0 0)', transform: 'translate3d(-50%,6px,0)' },
      { opacity: 1, clipPath: 'inset(0 0 0 0)', transform: 'translate3d(-50%,0,0)' },
    ],
    5680,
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
