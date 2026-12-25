const INTRO_MS = 8000;
const HANDOFF_MS = 1400;
let stop;

export function cancel() {
  stop?.();
}

// Two opposing runs follow the bevels of the badge. Crop the original artwork
// in SVG units so the lettering and the kanji stay sharp at every scale.
function run(angle) {
  return `<g transform="rotate(${angle})">
    <path class="track" d="M145 -197.08L-21 0L-15.36 18.25H-3.61L-12.23 28.48H-2.98" pathLength="1"/>
    <path class="rim" d="M12.22 -28.47H2.98L-21 0L-15.36 18.25H-3.61L-12.23 28.48" pathLength="1"/>
    ${Array.from({length: 9}, (_, i) => `
      <path class="rush" transform="translate(${-6 - i * 3.1} 0)"
        d="M135 -185L-21 0L-10 36H${-165 - i * 3}" pathLength="1"
        stroke-width="${i % 4 ? .14 : .68}" opacity="${1 - i / 11}"/>`).join('')}
  </g>`;
}

export function play(parts) {
  cancel();
  const stage = document.createElement('div');
  stage.className = 'mirai-boot';
  stage.setAttribute('aria-hidden', 'true');
  stage.innerHTML = `<svg viewBox="-100 -60 200 120" fill="none">
    <defs>
      <clipPath id="mirai-word-window" clipPathUnits="userSpaceOnUse">
        <rect class="mirai-word-window" x="88" y="-29" width="0" height="58"/>
      </clipPath>
    </defs>
    <g stroke="#ff2446">${run(0)}${run(180)}</g>
    <g class="badge">
      <svg x="-21" y="-29" width="42" height="58" viewBox="0 0 42 58" overflow="hidden">
        <image href="./assets/mirai.svg" width="176" height="58"/>
      </svg>
    </g>
    <g class="word">
      <g clip-path="url(#mirai-word-window)">
        <svg x="-38" y="-29" width="126" height="58" viewBox="50 0 126 58" overflow="hidden">
          <image href="./assets/mirai.svg" width="176" height="58"/>
        </svg>
      </g>
    </g>
    <text x="0" y="45" text-anchor="middle" fill="#d2eaff" font-size="4.2" letter-spacing="1.45">THE FUTURE OF PERFORMANCE.</text>
  </svg><div class="mirai-load"></div>`;
  document.body.append(stage);
  const motions = [];
  function animate(node, frames, delay, duration, easing = 'ease-in-out') {
    const motion = node.animate(frames, { delay, duration, fill: 'both', easing });
    motions.push(motion);
    return motion;
  }
  const find = selector => stage.querySelector(selector);
  const fade = [{ opacity: 0 }, { opacity: 1 }];
  animate(find('.mirai-load'), [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], 150, 7470);
  stage.querySelectorAll('.rush').forEach((node, i) => {
    animate(node, [{ strokeDashoffset: .2 }, { strokeDashoffset: -1 }], 95 * (i % 9), 2130);
  });
  stage.querySelectorAll('.track,.rim').forEach(node => {
    const rim = node.matches('.rim');
    animate(node, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], rim ? 1680 : 450, rim ? 1190 : 1670);
  });
  animate(find('g'), [{ opacity: 1 }, { opacity: 0 }], 2840, 660);
  const wipe = [
    { clipPath: 'polygon(0 0,0 0,-20% 100%,-20% 100%)' },
    { clipPath: 'polygon(0 0,120% 0,100% 100%,0 100%)' },
  ];
  animate(find('.badge image'), wipe, 2540, 1020);
  animate(find('.badge'), [{ transform: 'none' }, { transform: 'translateX(-67px)' }], 3850, 1250);
  animate(find('.word'), [{ transform: 'translateX(-57px)' }, { transform: 'translateX(0)' }], 3850, 1250);
  animate(find('.mirai-word-window'), [
    { x: '88px', width: '0px' },
    { x: '-38px', width: '126px' },
  ], 3850, 1250);
  animate(find('text'), fade, 5650, 1060);

  // Open the side displays first and release the central strip last.
  animate(stage, [{ clipPath: 'inset(0)' }, { clipPath: 'inset(0 50%)' }], INTRO_MS, 740);
  [parts.topbar, parts.status, parts.controls, parts.shield, parts.quantum, parts.power,
    parts.flight, parts.alerts, ...parts.cards].forEach((node, i) => {
    animate(node, fade, INTRO_MS + i * 45, 530);
  });
  const last = animate(parts.footer, fade, INTRO_MS + HANDOFF_MS - 300, 300);
  stop = () => {
    last.onfinish = null;
    motions.forEach(motion => motion.cancel());
    stage.remove();
    stop = null;
  };
  last.onfinish = stop;
}
