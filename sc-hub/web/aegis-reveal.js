import { hologram } from './aegis-hologram.js';
import { drawBattle } from './aegis-battle.js';
import { drawFlight } from './aegis-flight.js';
import { ramp } from './aegis-vector.js';

const INTRO_MS = 8000;
const LOGO_AT_MS = INTRO_MS - 2000;
const HANDOFF_MS = 1475;
const FADE_MS = 725;
let overlay;
let sequence = [];
let frame;
let projection;

export function cancel() {
  cancelAnimationFrame(frame);
  projection?.dispose();
  projection = null;
  for (const animation of sequence) animation.cancel();
  sequence = [];
  overlay?.remove();
  overlay = null;
}

function animate(node, frames, delay, duration, easing = 'ease-in-out') {
  const animation = node.animate(frames, { delay, duration, fill: 'both', easing });
  sequence.push(animation);
  return animation;
}

function film(stage, clock) {
  const canvas = stage.querySelector('canvas');
  const light = stage.querySelector('.projection');
  const ctx = canvas.getContext('2d');
  const mark = stage.querySelector('.assembly');
  animate(stage.querySelector('.scene'), [
    { opacity: 1 }, { opacity: 1, offset: 4890 / 5220 }, { opacity: 0 },
  ], 0, 5220, 'linear');
  animate(mark, [{ opacity: 0 }, { opacity: 1 }], 4870, 290);
  if (!ctx) return;
  projection = hologram(light);

  const seed = Math.random()*1000;
  function paint() {
    const elapsed = (clock.currentTime ?? 0)/1000;
    // Gain 310 ms during pursuit, then return to real time for the crest alignment.
    const t = elapsed + .31*ramp(elapsed, 0, 3.4);
    const w = stage.clientWidth, h = stage.clientHeight;
    if (w && h) {
      const ratio = Math.min(devicePixelRatio, 1920/w, 1200/h);
      const width = Math.round(w*ratio), height = Math.round(h*ratio);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        light.width = width;
        light.height = height;
      }
      ctx.setTransform(ratio,0,0,ratio,0,0);
      ctx.clearRect(0,0,w,h);
      drawBattle(ctx,t,w,h);
      if (projection?.lost()) {
        light.hidden = true;
        projection.dispose();
        projection = null;
      }
      drawFlight(ctx,t,w,h,mark.getBoundingClientRect().width,seed,projection);
    }
    if (t < 5.54) frame = requestAnimationFrame(paint);
  }
  paint();
}

export function play(parts) {
  cancel();
  overlay = document.createElement('div');
  overlay.className = 'aegis-boot';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.innerHTML = `
    <div class="scene"><canvas></canvas><canvas class="projection"></canvas></div>
    <div class="assembly">
      <div class="crest"></div>
      <div class="word"></div>
      <div class="signature"></div>
      <div class="signal"></div>
    </div>`;
  document.body.append(overlay);
  const clock = animate(overlay, [{ opacity: 1 }, { opacity: 1, offset: INTRO_MS / (INTRO_MS + FADE_MS) }, { opacity: 0 }], 0, INTRO_MS + FADE_MS, 'linear');
  film(overlay, clock);
  animate(overlay.querySelector('.word'), [
    { clipPath: 'inset(57% 50% 24%)' }, { clipPath: 'inset(57% 0 24%)' },
  ], 4990, 600);
  // Carry the nose colour from the crest to the DYNAMICS baseline.
  // Positions are percentages of the supplied 192 x 192 SVG viewBox.
  animate(overlay.querySelector('.signal'), [
    { opacity: 0, offset: 0 },
    { opacity: 1, offset: .15 },
    { opacity: 1, offset: .86 },
    { opacity: 0, offset: 1 },
  ], 4860, 1020, 'linear');
  animate(overlay.querySelector('.signal'), [
    { clipPath: 'polygon(45.89% 18.84%,52.85% 18.84%,54.13% 20.9%,44.61% 20.9%)' },
    { clipPath: 'polygon(48.7% 22%,50% 22%,50% 32%,48.7% 32%)', offset: .27 },
    { clipPath: 'polygon(48.7% 55%,50.3% 55%,50.3% 75%,48.7% 75%)', offset: .68 },
    { clipPath: 'polygon(48.8% 78.6%,51.2% 78.6%,51.2% 80%,48.8% 80%)', offset: .83 },
    { clipPath: 'polygon(7% 79%,93% 79%,93% 79.6%,7% 79.6%)' },
  ], 5100, 780);
  animate(overlay.querySelector('.signature'), [
    { clipPath: 'inset(76% 50% 0)' }, { clipPath: 'inset(76% 0 0)' },
  ], LOGO_AT_MS - 340, 340);
  const fade = [{ opacity: 0 }, { opacity: 1 }];
  const modules = [parts.topbar, parts.shield, parts.fuel, parts.flight, parts.power, parts.alerts, parts.quantum];
  modules.forEach((node, i) => animate(node, fade, INTRO_MS + 45 + i * 90, 360));
  parts.cards.forEach((node, i) => animate(node, fade, INTRO_MS + 655 + Math.floor(i / 2) * 125, 310));
  const last = animate(parts.footer, fade, INTRO_MS + HANDOFF_MS - 220, 220);
  last.onfinish = () => {
    if (sequence.at(-1) === last) cancel();
  };
}
