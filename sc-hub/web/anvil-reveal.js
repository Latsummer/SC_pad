// Instrument coordinates follow the supplied 192-unit artwork. The ring is
// centred slightly below the middle of the arrow.
const cx = 23.36, cy = 97.61;
const mint = '#79ffda';
const amber = '#ffbf84';
let stop;
export function cancel() { stop?.(); }

function ramp(t, start, end) {
  const p = Math.min(1, Math.max(0, (t - start) / (end - start)));
  return p * p * (3 - 2 * p);
}

function calibrate(ctx, t, width) {
  const travel = ramp(t, .08, 1.28);
  const lock = ramp(t, 3.35, 5.15);
  const fade = 1 - ramp(t, 4.45, 5.52);
  function stroke(color, weight, alpha) {
    ctx.strokeStyle = color;
    ctx.lineWidth = weight;
    ctx.globalAlpha = alpha;
    ctx.stroke();
  }
  function line(x, y, u, v) {
    ctx.moveTo(x, y);
    ctx.lineTo(u, v);
  }
  ctx.save();
  ctx.translate(0, cy - 96);
  // Stop the baseline at the instrument edge on ultra-wide displays.
  const span = Math.min(width, 110) * travel;
  ctx.beginPath();
  line(-span, 0, span, 0);
  stroke(mint, .19, fade * .84);
  const extend = ramp(t, .52, 2.3);
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    ctx.beginPath();
    for (let i = 1; i * 2 < span; i++) {
      const h = (i % 5 ? .64 : 1.8) * extend;
      line(i * 2, -h, i * 2, h);
    }
    stroke(mint, .145, .75 * fade);
    const x = (1 - extend) * span + extend * (39 - 23.65 * lock);
    ctx.beginPath();
    line(x + 4, -3, x, -3);
    line(x, -3, x, 3);
    line(x, 3, x + 4, 3);
    stroke(amber, .28, travel * fade);
    ctx.restore();
  }

  for (let band = 0; band < 3; band++) {
    const open = ramp(t, .78 + band * .33, 2.8 + band * .22);
    if (!open) continue;
    const r = 15.35 + (1 - lock) * (10 + 7 * band);
    ctx.save();
    ctx.rotate((band === 1 ? -1 : 1) * (1 - ramp(t, 1 + band * .3, 4.65 + band * .2)) * 2.1);
    ctx.beginPath();
    for (let j = 0; j < 4; j++) {
      const a = j * Math.PI / 2;
      ctx.moveTo(r * Math.cos(a), r * Math.sin(a));
      ctx.arc(0, 0, r, a, a + open * 1.52);
    }
    stroke(mint, band === 1 ? .26 : .15, open * fade * .85);
    ctx.beginPath();
    const count = band === 0 ? 72 : 120;
    for (let j = 0; j < count; j++) {
      if (j / count < open) line(0, -r - .45, 0, -r - (j % 5 ? 1 : j % 15 ? 1.8 : 3));
      ctx.rotate(2 * Math.PI / count);
    }
    stroke(band === 1 ? amber : mint, .21, fade * open * .94);
    ctx.restore();
  }

  // Two flight directors close onto the actual slopes of the insignia.
  const align = ramp(t, 2.25, 4.32);
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    ctx.translate((1 - align) * 18, 0);
    ctx.beginPath();
    line(0, -26.17, 14 * align, -26.17 + 32.2 * align);
    line(0, 22.95, 6 * align, 22.95 - 11.25 * align);
    line(0, -26.17, 0, -26.17 + 49.12 * align);
    stroke(mint, .22, align * (1 - ramp(t, 4.15, 4.95)));
    ctx.restore();
  }
  ctx.restore();
}

export function play(parts) {
  cancel();
  const stage = document.createElement('div');
  stage.className = 'anvil-boot';
  stage.setAttribute('aria-hidden', 'true');
  stage.innerHTML = '<div></div><canvas></canvas>';
  const [plate, canvas] = stage.children;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const logo = document.querySelector('.anvil-mark');
  document.body.append(stage);
  const motions = [];
  let frame, start;
  function resize() {
    const ratio = Math.min(devicePixelRatio, 2);
    canvas.width = Math.round(stage.clientWidth * ratio);
    canvas.height = Math.round(stage.clientHeight * ratio);
  }
  resize();
  window.addEventListener('resize', resize);
  function draw(now) {
    start ??= now;
    const t = (now - start) / 1000;
    const { width, height } = canvas;
    const move = ramp(t, 4.95, 6.46);
    const scale = Math.min(width / 99, height / 105) * (1 - move) +
      Math.min(width / 220, height / 103) * move;
    ctx.resetTransform();
    ctx.clearRect(0, 0, width, height);
    ctx.translate(width / 2, height / 2);
    ctx.scale(scale, scale);
    if (t < 5.53) calibrate(ctx, t, width / (2 * scale));
    if (t > 3.55 && logo.naturalWidth) {
      const paper = ramp(t, 5.2, 6.62);
      plate.style.opacity = paper;
      ctx.save();
      ctx.translate(-cx - (96 - cx) * move, -96);
      ctx.beginPath();
      ctx.rect(7, 70, 34, 52 * ramp(t, 3.55, 4.98));
      ctx.rect(44, 70, 142 * ramp(t, 5.58, 6.96), 52);
      ctx.clip();
      // The compact view crops away only the empty margins of the SVG.
      ctx.drawImage(logo, 7, 70, 178, 52);
      ctx.globalCompositeOperation = 'source-atop';
      ctx.globalAlpha = 1 - paper;
      ctx.fillStyle = mint;
      ctx.fillRect(7, 70, 178, 52);
      ctx.restore();
    }
    if (t < 7.05) frame = requestAnimationFrame(draw);
  }
  frame = requestAnimationFrame(draw);
  motions.push(stage.animate({ opacity: [1, 0] }, { delay: 7420, duration: 420, fill: 'forwards' }));
  [parts.topbar, parts.shield, parts.flight, parts.alerts, parts.power, parts.quantum, ...parts.cards, parts.footer]
    .forEach((node, i) => motions.push(node.animate({ opacity: [0, 1] },
      { delay: 7470 + i * 20, duration: 310, fill: 'both' })));
  stop = () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('resize', resize);
    motions.forEach(motion => motion.cancel());
    stage.remove();
    stop = null;
  };
  motions.at(-1).onfinish = stop;
}
