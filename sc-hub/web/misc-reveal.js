import { emblem, drawEmblem } from './misc-emblem.js';

const INTRO_MS = 8000;
const FADE_MS = 620;
const HANDOFF_MS = 1400;
const WHITEN_DELAY = 6500;
const WHITEN_MS = 1000;
let stop;

export function cancel() {
  stop?.();
}

export function play(parts) {
  cancel();
  const stage = document.createElement('div');
  stage.className = 'misc-boot';
  stage.setAttribute('aria-hidden', 'true');
  stage.innerHTML = `
    <div class="misc-lockup">
      ${emblem()}
      <div class="misc-word"><div class="misc-word-white"></div></div>
      <div class="misc-signature">MUSASHI INDUSTRIAL &amp; STARFLIGHT CONCERN</div>
    </div>`;
  document.body.append(stage);
  const motions = [];
  const find = (selector) => stage.querySelector(selector);
  function animate(node, frames, delay, duration, easing = 'ease-out') {
    const motion = node.animate(frames, { delay, duration, fill: 'both', easing });
    motions.push(motion);
    return motion;
  }
  animate(
    stage,
    [{ opacity: 1 }, { opacity: 1, offset: INTRO_MS / (INTRO_MS + FADE_MS) }, { opacity: 0 }],
    0,
    INTRO_MS + FADE_MS,
    'linear',
  );

  drawEmblem(stage, animate);
  const fade = [{ opacity: 0 }, { opacity: 1 }];
  // Both outside edges travel the same distance from the middle. The word
  // occupies the last 132 units of the 176-unit SVG. Its mask follows the
  // moving right edge of the emblem, keeping the original gap throughout.
  const travel = 88 - 20.82;
  const wordShift = (100 * travel) / 132;
  const split = (selector, frames) => animate(find(selector), frames, 5050, 1580, 'ease-in-out');
  split('.misc-drawing', [
    { transform: 'translateX(0)' },
    { transform: `translateX(-${100 * travel / 176}%)` },
  ]);
  split('.misc-word', [
    { transform: `translateX(-${wordShift}%)`, clipPath: `inset(0 0 0 ${2 * wordShift}%)` },
    { transform: 'translateX(0)', clipPath: 'inset(0 0 0 0%)' },
  ]);
  animate(
    find('.misc-signature'),
    [
      { opacity: 0, transform: 'translateY(9px)' },
      { opacity: 1, transform: 'none' },
    ],
    6330,
    940,
  );
  for (const node of stage.querySelectorAll('.misc-ink')) {
    animate(node, [{ fill: '#ffdf93' }, { fill: '#fff' }], WHITEN_DELAY, WHITEN_MS, 'ease-in-out');
  }
  for (const node of stage.querySelectorAll('.misc-trace')) {
    animate(node, [{ stroke: '#ffe2a2' }, { stroke: '#fff' }], WHITEN_DELAY, WHITEN_MS, 'ease-in-out');
  }
  animate(find('.misc-word-white'), [{ opacity: 0 }, { opacity: 1 }], WHITEN_DELAY, WHITEN_MS, 'ease-in-out');

  // All console animations start after the complete eight-second film.
  for (const node of [parts.topbar, parts.status, parts.controls]) animate(node, fade, INTRO_MS, 540);
  const wipe = [
    { opacity: 0, clipPath: 'inset(0 50% round 8px)' },
    { opacity: 1, clipPath: 'inset(0 round 8px)' },
  ];
  [parts.shield, parts.flight, parts.quantum, parts.power, parts.alerts].forEach((node, i) =>
    animate(node, wipe, INTRO_MS + 90 + i * 105, 490),
  );
  parts.cards.forEach((node, i) => animate(node, wipe, INTRO_MS + 475 + Math.floor(i / 2) * 145, 410));
  const last = animate(parts.footer, fade, INTRO_MS + HANDOFF_MS - 300, 300);
  stop = () => {
    last.onfinish = null;
    motions.forEach((m) => m.cancel());
    stage.remove();
    stop = null;
  };
  last.onfinish = stop;
}
