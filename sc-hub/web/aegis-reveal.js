let overlay;
let sequence = [];

export function cancel() {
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

function assemble(mark) {
  const part = selector => mark.querySelector(selector);
  const settle = 'cubic-bezier(.16,.8,.2,1)';
  animate(part('.axis'), [
    { transform: 'translateY(24%)', opacity: 0 },
    { transform: 'translateY(0)', opacity: 1 },
  ], 60, 730, settle);
  animate(part('.tracks'), [
    { opacity: 0 }, { opacity: .65, offset: .22 }, { opacity: .4, offset: .73 }, { opacity: 0 },
  ], 200, 1850);
  for (const trace of mark.querySelectorAll('.trace')) {
    animate(trace, [{ strokeDashoffset: 1 }, { strokeDashoffset: -.18 }], 290, 1080);
  }
  for (const [i, wing] of mark.querySelectorAll('.wing').entries()) {
    const side = i ? 1 : -1;
    animate(wing, [
      { transform: `translate(${side * 40}%,64%)`, opacity: 0 },
      { transform: `translate(${side * 14}%,22.4%)`, opacity: .82, offset: .43 },
      { transform: 'translate(0,0)', opacity: 1 },
    ], 480, 1000, 'cubic-bezier(.4,0,.23,1)');
  }
  animate(part('.bloom'), [{ opacity: 0 }, { opacity: 1, offset: .2 }, { opacity: 0 }], 1320, 720);
  animate(part('.word'), [
    { clipPath: 'inset(57% 50% 24%)' }, { clipPath: 'inset(57% 0% 24%)' },
  ], 1460, 590);
  animate(part('.signature'), [
    { clipPath: 'inset(76% 0 24%)' }, { clipPath: 'inset(76% 0 0%)' },
  ], 1910, 420);
  animate(mark, [
    { transform: 'translateY(13%) scale(1.34)' }, { transform: 'translateY(0) scale(1)' },
  ], 1230, 1060);
}

export function play(parts) {
  cancel();
  overlay = document.createElement('div');
  overlay.className = 'aegis-boot';
  overlay.setAttribute('aria-hidden', 'true');
  // Guide lines extend the two outside slopes of the emblem in its own viewBox.
  overlay.innerHTML = `
    <div class="assembly">
      <svg class="tracks" viewBox="0 0 192 192">
        <path d="M-110 353 88.11 36.18H101.47L300 353 M94.8 -80V280" opacity=".45"/>
        <path class="trace" pathLength="1" stroke-dasharray=".18 1" d="M-60 273 88.11 36.18"/>
        <path class="trace" pathLength="1" stroke-dasharray=".18 1" d="M250 273 101.47 36.18"/>
      </svg>
      <div class="piece axis"></div>
      <div class="piece wing port"></div>
      <div class="piece wing starboard"></div>
      <div class="piece word"></div>
      <div class="piece signature"></div>
      <div class="bloom"></div>
    </div>`;
  document.body.append(overlay);
  const mark = overlay.querySelector('.assembly');
  assemble(mark);
  animate(mark, [{ opacity: 1 }, { opacity: 0, transform: 'scale(1.09)' }], 3100, 460);
  animate(overlay, [{ opacity: 1 }, { opacity: 0 }], 3280, 560);
  const modules = [parts.shield, parts.flight, parts.power, parts.alerts, parts.quantum, ...parts.cards];
  modules.forEach((node, i) => animate(node, [{ opacity: 0 }, { opacity: 1 }], 3280 + i * 50, 340));
  sequence.at(-1).onfinish = cancel;
}
