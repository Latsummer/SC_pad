// Stage units match the supplied Aegis SVG. The common reveal owns the final
// wordmark, red signature, cancellation and dashboard handoff.
const tau = Math.PI * 2;
const mix = (a, b, u) => a + (b - a) * u;
function ramp(t, a, b) {
  const u = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
}
const silver = '#e5f1ff';
const red = '#ff2937';
const crest = new Path2D(
  'M100.36 52.48L100.44 104.85H126.55L105.62 83.43V62.08L135.3 104.85L140.82 99.04L101.47 36.18H88.11L48.78 99.54L54.3 104.83L83.98 62.06V83.41L63.05 104.83H89.16L89.24 52.46Q94.8 39.4 100.36 52.48ZM92.03 104.83V80.73Q94.8 78.2 97.57 80.73V104.83Z',
);

function stage(render) {
  return (ctx, t, w, h, size) => {
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(size / 192, size / 192);
    ctx.translate(-94.8, -mix(70.5, 96, ramp(t, 3.48, 4.9)));
    ctx.globalCompositeOperation = 'lighter';
    render(ctx, t);
    ctx.restore();
  };
}

function zoom(ctx, scale) {
  ctx.translate(94.8, 70.5);
  ctx.scale(scale, scale);
  ctx.translate(-94.8, -70.5);
}

function stroke(ctx, path, color, width, opacity) {
  ctx.globalAlpha = Math.min(1, Math.max(0, opacity));
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke(path);
}

function flare(ctx, x, y, r, color, opacity) {
  const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
  glow.addColorStop(0, color);
  glow.addColorStop(0.18, color + '66');
  glow.addColorStop(1, color + '00');
  ctx.fillStyle = glow;
  ctx.globalAlpha = opacity;
  ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
}

// A firing solution is a quadratic arc. Reuse it for the dashed prediction,
// advancing tracer, and the residual lines that assemble the badge.
function arc(start, control, end, u) {
  return start.map((a, i) => mix(mix(a, control[i], u), mix(control[i], end[i], u), u));
}

function salvo(ctx, t, at, start, control, hit, base, bend, tip, foot) {
  const age = t - at;
  if (age < -1.62) return;
  const align = ramp(t, 3.29, 4.69);
  const inbound = ramp(age, -1.62, 0);
  const outbound = ramp(age, -0.82, 0);
  const lock = 1 - ramp(age, 0.04, 0.5);
  const prediction = new Path2D();
  prediction.moveTo(...base);
  prediction.quadraticCurveTo(...bend, ...hit);
  ctx.setLineDash([1.6, 2.4]);
  stroke(ctx, prediction, silver, 0.34, ramp(age, -1.43, -0.93) * lock * 0.7);
  ctx.setLineDash([]);
  const target = new Path2D();
  const radius = 6 + 10 * (1 - ramp(age, -1.38, -0.36));
  for (let i = 0; i < 4; i++) {
    const a = (i * tau) / 4 + age * 0.9;
    target.moveTo(hit[0] + radius * Math.cos(a), hit[1] + radius * Math.sin(a));
    target.arc(...hit, radius, a, a + 0.54);
  }
  stroke(ctx, target, red, 0.64, ramp(age, -1.38, -0.84) * lock);
  for (const incoming of [true, false]) {
    const u = incoming ? inbound : outbound;
    if (!u) continue;
    const p = incoming ? start : base;
    const q = incoming ? control : bend;
    const ink = incoming ? red : silver;
    const path = new Path2D();
    for (let j = 0; j <= 56; j++) {
      const f = j / 56;
      const pos = arc(p, q, hit, u * f);
      const dst = incoming ? foot : tip;
      path.lineTo(...pos.map((x, k) => mix(x, mix(dst[k], foot[k], f), align)));
    }
    const opacity = incoming ? lock : 1 - 0.64 * ramp(age, 0.1, 0.85) + 0.6 * align;
    stroke(ctx, path, ink, 2.9, opacity * 0.11);
    stroke(ctx, path, ink, 0.56, opacity);
    const head = arc(p, q, hit, u);
    flare(ctx, ...head, 8, ink, lock);
    const streak = new Path2D();
    streak.moveTo(...arc(p, q, hit, u * 0.94));
    streak.lineTo(...head);
    stroke(ctx, streak, ink, 1.35, lock);
  }
  if (age >= 0 && age < 0.68) {
    const burst = new Path2D();
    const r = 34 * (1 - Math.pow(1 - age / 0.68, 3));
    for (let i = 0; i < 48; i++) {
      const a = (i * tau) / 48;
      const d = r * (0.7 + 0.3 * Math.sin(i * 37));
      burst.moveTo(hit[0] + d * Math.cos(a), hit[1] + d * Math.sin(a));
      burst.lineTo(hit[0] + 1.16 * d * Math.cos(a), hit[1] + 1.16 * d * Math.sin(a));
    }
    stroke(ctx, burst, silver, 0.54, lock);
    flare(ctx, ...hit, 33, red, Math.exp(-age * 9));
    flare(ctx, ...hit, 17, silver, Math.exp(-age * 14));
  }
}

export const intercept = stage((ctx, t) => {
  zoom(ctx, 1 + 0.72 * (1 - ramp(t, 1.92, 4.28)));
  const dial = new Path2D();
  const fade = ramp(t, 0, 0.54) * (1 - ramp(t, 3.18, 4.35));
  for (let i = 0; i < 144; i++) {
    const a = (i * tau) / 144 + t * 0.18;
    const r = 78 - 7 * ramp(t, 0, 1);
    const l = i % 12 === 0 ? 6 : i % 3 === 0 ? 2.5 : 1;
    dial.moveTo(94.8 + r * Math.cos(a), 70.5 + r * Math.sin(a));
    dial.lineTo(94.8 + (r + l) * Math.cos(a), 70.5 + (r + l) * Math.sin(a));
  }
  stroke(ctx, dial, silver, 0.42, fade * 0.76);
  const grid = new Path2D();
  for (const r of [23, 47, 70]) {
    grid.moveTo(94.8 + r, 70.5);
    grid.arc(94.8, 70.5, r, 0, tau);
  }
  for (let i = 0; i < 8; i++) {
    const a = (i * tau) / 8;
    grid.moveTo(94.8 + 7 * Math.cos(a), 70.5 + 7 * Math.sin(a));
    grid.lineTo(94.8 + 79 * Math.cos(a), 70.5 + 79 * Math.sin(a));
  }
  stroke(ctx, grid, silver, 0.27, fade * 0.25);
  for (const side of [-1, 1]) {
    const p = (x, y) => [94.8 + side * x, y];
    salvo(
      ctx,
      t,
      side < 0 ? 1.68 : 2.35,
      p(124, -18),
      p(74, 5),
      p(54, 51),
      p(-5, 138),
      p(1, 70),
      p(4, 37),
      p(43, 102),
    );
    salvo(
      ctx,
      t,
      side < 0 ? 2.92 : 3.18,
      p(108, -39),
      p(-16, 1),
      p(21, 28),
      p(53, 124),
      p(-29, 76),
      p(8, 47),
      p(8, 104),
    );
  }
  stroke(ctx, crest, silver, 0.59, ramp(t, 3.95, 4.58));
  ctx.globalAlpha = ramp(t, 4.44, 5.06);
  ctx.fillStyle = silver;
  ctx.fill(crest);
});
