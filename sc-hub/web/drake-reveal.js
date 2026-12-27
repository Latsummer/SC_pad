import * as THREE from './vendor/three.module.min.js';

// The terminal is a local display animation. Its commands never reach the ship.
const screen = document.createElement('div');
screen.className = 'drake-boot';
screen.setAttribute('aria-hidden', 'true');
const tube = document.createElement('canvas');
tube.width = 1080;
tube.height = 800;
const ignition = document.createElement('div');
ignition.className = 'drake-ignition';
const flare = document.createElement('div');
flare.className = 'drake-collapse';
screen.append(tube, ignition, flare);
let output;
const buffer = tube.cloneNode().getContext('2d');
const logo = new Image();
logo.src = new URL('./assets/drake-mark.svg', import.meta.url).href;

const printStart = 1800;
const printEnd = 3200;
const handoff = 6800;
const shutdown = handoff - 180;
const green = '#61ff95';
const orange = '#ff9129';
const progress = (time, start, duration) => Math.max(0, Math.min(1, (time - start) / duration));

function text(value, x, y, color = green, size = 25) {
  buffer.font = `bold ${size}px Menlo, Consolas, monospace`;
  buffer.fillStyle = color;
  buffer.fillText(value, x, y);
}

function command(time, start, end, y, value) {
  if (time < start) return;
  const count = Math.floor(value.length * progress(time, start, end - start));
  const prompt = 'DRAK:~# ' + value.slice(0, count);
  text(prompt, 65, y);
  if (time < end + 100) {
    buffer.fillRect(68 + buffer.measureText(prompt).width, y - 21, 14, 25);
  }
}

// Use the supplied SVG as a stencil. The print head lays down a row of
// terminal glyphs, then the phosphor settles into a solid orange mark.
function printLogo(time) {
  const p = progress(time, printStart, printEnd - printStart);
  if (!p) return;
  if (!logo.naturalWidth) {
    text('DRAKE INTERPLANETARY', 160, 443, orange, 62);
    return;
  }
  const rows = 24;
  const row = Math.floor(p * rows);
  const y = 270 + row * 13;
  buffer.save();
  buffer.beginPath();
  buffer.rect(108, 270, 864, row * 13);
  if (row < rows) buffer.rect(108, y, (p * rows - row) * 864, 13);
  buffer.clip();
  buffer.drawImage(logo, 108, -6, 864, 864);
  buffer.globalCompositeOperation = 'source-atop';
  buffer.fillStyle = orange;
  buffer.fillRect(108, 270, 864, 312);
  if (p === 1) {
    // One ignition pulse and two weaker echoes, confined to the logo.
    const pulse = offset => {
      const start = printEnd + offset;
      return progress(time, start, 65) * (1 - progress(time, start + 65, 245)) ** 2;
    };
    const flash = pulse(0) + .72 * pulse(360) + .48 * pulse(740);
    buffer.fillStyle = `rgba(255, 250, 215, ${flash * .94})`;
    buffer.fillRect(108, 270, 864, 312);
  }
  if (row < rows) {
    buffer.fillStyle = '#804217';
    buffer.fillRect(108, y - 26, 864, 39);
    for (let i = 0; i < 3; i++) {
      text('##/++==##'.repeat(13), 108, y + 11 - 13 * i, '#ffbc55', 13);
    }
  }
  buffer.restore();
  if (row < rows) {
    buffer.fillStyle = '#ffe194';
    buffer.fillRect(108 + (p * rows - row) * 864, y, 9, 13);
  }
}

const checks = [
  'BOOT ROM CRC', 'VIDEO RAM', 'FRAME BUFFER', 'RASTER SYNC',
  'FONT ROM', 'GLYPH CACHE', 'DISPLAY BUS', 'SERIAL LINK',
  'PANEL ADDRESS', 'KEY MATRIX', 'SWITCH BANK A', 'SWITCH BANK B',
  'LAMP DRIVER', 'ALERT TABLE', 'POWER PANEL', 'AUXILIARY PANEL',
  'SHIELD DISPLAY', 'HULL MONITOR', 'FUEL GAUGES', 'VELOCITY SCALE',
  'ALTIMETER', 'HEADING TAPE', 'G SENSOR', 'FLIGHT MODE',
  'RADAR OVERLAY', 'NAV DISPLAY', 'ROUTE CACHE', 'QUANTUM PANEL',
  'CONTROL MAP', 'EVENT QUEUE', 'DISPLAY SYNC', 'CONSOLE READY',
];

function drawChecks(time) {
  command(time, 3410, 3930, 602, 'exec flight-panel');
  if (time < 4000) return;
  // Print four complete lines in a burst, then pause before the next bank.
  const elapsed = time - 4000;
  const bank = Math.floor(elapsed / 280);
  const line = Math.min(3, Math.floor((elapsed % 280) / 46));
  const last = Math.min(checks.length - 1, bank * 4 + line);
  const first = Math.max(0, last - 3);
  for (let i = first; i <= last; i++) {
    const y = 638 + (i - first) * 33;
    const id = String(i + 1).padStart(2, '0');
    text(`[ OK ]  ${id}  /  ${checks[i]}`, 65, y, i === last ? green : '#40c979', 21);
  }
}

// Sample the terminal through curved glass. Keep the type at the centre
// registered, separating the colour channels only near the corners.
function createTubeRenderer() {
  const context = tube.getContext('webgl2', { alpha: true, antialias: false });
  if (!context) return null;
  const renderer = new THREE.WebGLRenderer({ canvas: tube, context, alpha: true });
  const texture = new THREE.CanvasTexture(buffer.canvas);
  texture.premultiplyAlpha = true;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  const sync = new THREE.Vector2();
  const material = new THREE.ShaderMaterial({
    uniforms: { terminal: { value: texture }, sync: { value: sync } },
    vertexShader: `
      varying vec2 coord;
      void main() {
        coord = position.xy;
        gl_Position = vec4(coord, 0., 1.);
      }`,
    fragmentShader: `
      varying vec2 coord;
      uniform sampler2D terminal;
      uniform vec2 sync;
      void main() {
        float radius2 = dot(coord, coord);
        vec2 uv = .5 + .5 * coord * (.985 + .036 * radius2);
        float d = (1. - uv.y) * 800. - sync.x;
        uv.x -= sin(d * .082) * sync.y * exp(-d * d / 960.) / 1080.;
        // Only the corner text rows disperse. Keep the logo and header rule aligned.
        vec2 corner = smoothstep(vec2(.38, .4), vec2(.88, .85), abs(uv * 2. - 1.));
        float ruleMask = smoothstep(4., 8., abs((1. - uv.y) * 800. - 89.));
        vec2 fringe = coord * corner.x * corner.y * ruleMask * vec2(.0035, .0047);
        vec4 red = texture2D(terminal, uv + fringe);
        vec4 base = texture2D(terminal, uv);
        vec4 blue = texture2D(terminal, uv - fringe);
        gl_FragColor = vec4(red.r, base.g, blue.b, max(base.a, max(red.a, blue.a)));
      }`,
  });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  const camera = new THREE.Camera();
  plane.frustumCulled = false;
  return (band, amplitude) => {
    sync.set(band, amplitude);
    texture.needsUpdate = true;
    renderer.render(plane, camera);
  };
}

let renderTube;

function drawTerminal(time) {
  buffer.clearRect(0, 0, tube.width, tube.height);
  text('D / 04    AVIONICS TERMINAL', 65, 64, green, 22);
  text('ROM  2.1', 900, 64, green, 22);
  buffer.fillRect(65, 88, 950, 2);
  command(time, 800, 1210, 133, 'init --bus avionics');
  if (time >= 1280) text('[ OK ]  DISPLAY BUS   /   TTY 04', 65, 172, '#40c979', 21);
  command(time, 1350, 1740, 215, 'print /rom/drake');
  buffer.save();
  buffer.translate(0, -26);
  printLogo(time);
  buffer.restore();
  drawChecks(time);

  // Preserve legibility during the hold, then lose sync just before collapse.
  const loss = progress(time, shutdown, handoff - shutdown);
  const band = loss ? 235 + loss * 700 : (time * .42) % 1040 - 120;
  const amplitude = loss ? 48 : 5 + 6 * Math.pow(Math.cos(time * .003), 10);
  if (renderTube) return renderTube(band, amplitude);

  // Keep the original scan distortion when WebGL is unavailable.
  output.clearRect(0, 0, tube.width, tube.height);
  const top = Math.max(0, Math.min(tube.height, Math.floor(band) - 66));
  const bottom = Math.min(tube.height, Math.floor(band) + 66);
  function blit(y, height, shift = 0) {
    output.drawImage(buffer.canvas, 0, y, tube.width, height, shift, y, tube.width, height);
  }
  if (top > 0) blit(0, top);
  for (let y = top; y < bottom; y += 3) {
    const d = y - band;
    blit(y, Math.min(3, bottom - y), Math.sin(d * .082) * amplitude * Math.exp(-d * d / 960));
  }
  const end = Math.max(0, bottom);
  if (end < tube.height) blit(end, tube.height - end);
}

let animations = [];
let frame;
export function cancel() {
  cancelAnimationFrame(frame);
  animations.forEach(animation => animation.cancel());
  animations = [];
  screen.remove();
}

export function play(parts) {
  cancel();
  if (!buffer) return;
  if (!renderTube && !output) {
    renderTube = createTubeRenderer();
    if (!renderTube) output = tube.getContext('2d');
  }
  if (!renderTube && !output) return;
  document.body.append(screen);
  const sequence = animations;
  function run(node, frames, delay, duration, easing = 'linear') {
    sequence.push(node.animate(frames, { delay, duration, easing, fill: 'both' }));
  }
  const started = performance.now();
  function scan(now) {
    const time = now - started;
    drawTerminal(time);
    if (time < handoff) frame = requestAnimationFrame(scan);
  }
  scan(started);
  screen.style.setProperty('--tube-duration', `${handoff}ms`);
  run(screen, [{ visibility: 'visible' }, { visibility: 'hidden' }], handoff, 1);
  run(tube, [
    { transform: 'scaleY(.005)', opacity: 0 },
    { transform: 'scaleY(.005)', opacity: 0, offset: .09 },
    { transform: 'scaleY(1)', opacity: .65, offset: .135 },
    { opacity: 1, offset: .38 },
    { transform: 'scale(1)', opacity: 1 },
  ], 0, shutdown);

  // Shut the raster from all four corners, leaving a bright cross and a final dot.
  const cross = (lo, hi) => `polygon(
    ${lo}% 0, ${hi}% 0, ${hi}% ${lo}%, 100% ${lo}%, 100% ${hi}%, ${hi}% ${hi}%,
    ${hi}% 100%, ${lo}% 100%, ${lo}% ${hi}%, 0 ${hi}%, 0 ${lo}%, ${lo}% ${lo}%)`;
  run(tube, [
    { clipPath: cross(0, 100), filter: 'drop-shadow(0 0 5px #54ff8333)' },
    { clipPath: cross(49.5, 50.5), filter: 'brightness(3)' },
    { clipPath: cross(50, 50), filter: 'brightness(4)' },
  ], shutdown, 90, 'ease-out');
  run(flare, [
    { opacity: 0, transform: 'scale(1.2)' },
    { opacity: 1, transform: 'scale(1)', offset: .32 },
    { opacity: 1, transform: 'scale(.65)', offset: .6 },
    { opacity: 1, transform: 'scale(.06)', offset: .88 },
    { opacity: 0, transform: 'scale(0)' },
  ], shutdown, handoff - shutdown);

  // CRT instruments lock onto the raster. Physical switch banks seat in pairs.
  const raster = [
    { clipPath: 'inset(50% 0)' },
    { clipPath: 'inset(48% 0)', offset: .22, filter: 'brightness(2)' },
    { clipPath: 'inset(0)', filter: 'brightness(1)' },
  ];
  const latch = [
    { clipPath: 'inset(0 100% 0 0)', transform: 'translateX(-8px)' },
    { clipPath: 'inset(0)', transform: 'translateX(3px)', offset: .72 },
    { clipPath: 'inset(0)', transform: 'translateX(0)' },
  ];
  run(parts.topbar, latch, handoff, 180);
  run(parts.power, latch, 6890, 170);
  run(parts.alerts, latch, 6990, 170);
  run(parts.shield, raster, 7050, 275);
  run(parts.fuel, raster, 7160, 165);
  run(parts.flight, raster, 7160, 240);
  run(parts.quantum, raster, 7290, 220);
  // Overlap the pairs so the wipe stays continuous through the mechanical rebound.
  parts.cards.forEach((card, i) => {
    run(card, latch, 7430 + Math.floor(i / 2) * 88, 220, 'cubic-bezier(.24, .04, .4, 1)');
  });
  run(parts.footer, latch, 7850, 150);
  sequence.at(-1).onfinish = () => {
    if (sequence === animations) cancel();
  };
}
