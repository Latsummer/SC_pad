// The mark is drawn in SVG units, with its two interlocking halves related
// by a half turn. Each drafting layer moves along the same cut as the logo.
const rail = 'M-20.82 0 2.96-28.11H12.12L-3.10-10.1 -11.64 0 -8.54 10.1H3.11L-3.59 18.01H-15.24Z';
const inlay = 'M-10.65 0H0L-2.85-9.24ZM0 0H10.67L7.81-9.24ZM-7.81 9.24H2.85L0 0Z';

function scaleMarks() {
  return Array.from({ length: 81 }, (_, i) => {
    const length = i % 10 === 0 ? 1.55 : i % 5 === 0 ? 0.95 : 0.42;
    return 'M' + (i - 40) + ' 0v' + length;
  }).join('');
}

function drawingHalf(turn) {
  return `<g transform="rotate(${turn})">
    <g class="misc-guides">
      <g class="misc-ruler">
        <path d="M-130 0H130" opacity=".42"/>
        <path d="${scaleMarks()}" stroke-width=".18"/>
        <g class="misc-index">
          <path d="M0 -2V3 M-1 -1H1" stroke="#ffdf93" stroke-width=".32"/>
          <path d="M0 3.6V61" stroke-dasharray=".6 .55" opacity=".48"/>
        </g>
        <path d="M-5 -1H5 M-40 -.9h4 M36 -.9h4" stroke="#ffdf93" stroke-width=".25"/>
      </g>
      <path class="misc-datum" pathLength="1" d="M-125 18.01H-15.24L-20.82 0 2.96-28.11H128"/>
      <path class="misc-datum" pathLength="1" d="M-132 10.1H-8.54L-11.64 0 12.12-28.11H112" opacity=".55"/>
      <path d="M-20.82 -43V43 M-11.64 -32V32 M-125 0H0" stroke-dasharray=".28 .56" opacity=".58"/>
      <path d="M-43 -18H-39M-41 -20v4M-43 18h4M-41 16v4M-21.82 0h2M-20.82 -1v2" stroke="#ffdf93" stroke-width=".18"/>
      <path d="M-39 -7H-34L-30 -11H-21" opacity=".58"/>
      <circle cx="-21" cy="-11" r=".38"/>
      <g fill="#a3e4d8" stroke="none" font-family="monospace" font-size="1.8" text-anchor="middle" dominant-baseline="central" letter-spacing=".18">
        <text transform="translate(-44 -7) rotate(${turn})">MISC</text>
        <text transform="translate(-44 3) rotate(${turn})">0${turn ? 2 : 1} / 02</text>
      </g>
    </g>
    <g class="misc-jaw">
      <path class="misc-proof" d="${rail}" fill="url(#misc-hatch)" stroke="none"/>
      <path class="misc-trace" d="${rail}" pathLength="1" stroke="#ffe2a2" stroke-width=".29"/>
      <path class="misc-ink" d="${rail}" stroke="none" fill="#ffdf93"/>
    </g>
  </g>`;
}

export function emblem() {
  return `<svg class="misc-drawing" viewBox="-88 -29 176 58" fill="none" stroke="#74dfca" stroke-width=".15">
    <defs>
      <pattern id="misc-hatch" width=".76" height=".76" patternUnits="userSpaceOnUse" patternTransform="rotate(40)">
        <path d="M.3 0V.76" stroke-width=".21" stroke="#ffdf93"/>
      </pattern>
    </defs>
    <g class="misc-stamp">
      ${drawingHalf(0)}
      ${drawingHalf(180)}
      <path class="misc-core" d="${inlay}" fill="#50ebcf" stroke="none"/>
    </g>
  </svg>`;
}

export function drawEmblem(stage, animate) {
  const slide = 'cubic-bezier(.65,0,.2,1)';
  const run = (selector, frames, start, duration, easing) => {
    for (const node of stage.querySelectorAll(selector)) animate(node, frames, start, duration, easing);
  };
  const fade = [{ opacity: 0 }, { opacity: 1 }];
  const trace = [{ strokeDashoffset: '1' }, { strokeDashoffset: '0' }];
  run(
    '.misc-guides',
    [{ opacity: 0 }, { opacity: 1, offset: 0.1 }, { opacity: 0.75, offset: 0.82 }, { opacity: 0 }],
    0,
    5110,
    'linear',
  );
  run(
    '.misc-ruler',
    [{ transform: 'translateY(0px)' }, { transform: 'translateY(-30px)' }],
    0,
    1360,
    slide,
  );
  run(
    '.misc-index',
    [
      { transform: 'translateX(-40px)' },
      { transform: 'translateX(20.82px)', offset: 0.72 },
      { transform: 'translateX(11.64px)' },
    ],
    240,
    3340,
    'ease-in-out',
  );
  run('.misc-datum', trace, 280, 1630, 'ease-in-out');
  run('.misc-stamp', [{ transform: 'scale(1.2)' }, { transform: 'scale(1)' }], 0, 4930, 'ease-in-out');
  run('.misc-trace', trace, 970, 1690, 'ease-in-out');
  run('.misc-proof', fade, 1790, 730);
  run(
    '.misc-jaw',
    [
      { transform: 'translate(-11px,-7px)' },
      { transform: 'translate(-1.5px,-.95px)', offset: 0.74 },
      { transform: 'translate(0,0)' },
    ],
    1250,
    2330,
    slide,
  );
  run(
    '.misc-ink',
    [{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0)' }],
    3050,
    1130,
    'ease-in-out',
  );
  run(
    '.misc-core',
    [
      { opacity: 0, transform: 'scale(.75)' },
      { opacity: 1, transform: 'scale(1)' },
    ],
    3760,
    770,
    slide,
  );
}
