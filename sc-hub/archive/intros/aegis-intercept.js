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

// Each gimbal turns edge-on along one of the three structural lines of the crest.
// Local origin is the centre of the emblem, not the centre of the full wordmark.
const rails = [
  { angle: -1.01, x: -25, y: -2.6, half: 37.3, hit: 1.46, bearing: -2.68 },
  { angle: 1.01, x: 25, y: -2.6, half: 37.3, hit: 2.27, bearing: -0.35 },
  { angle: Math.PI / 2, x: 0, y: 0, half: 34, hit: 3.08, bearing: 1.33 },
];

function segment(path, x, y, u, v) {
  path.moveTo(x, y);
  path.lineTo(u, v);
}

function ring(ctx, radius, width, opacity, color = silver) {
  const path = new Path2D();
  path.arc(0, 0, radius, 0, tau);
  stroke(ctx, path, color, width, opacity);
}

function orbit(ctx, t, rail, index) {
  const open = ramp(t, index * 0.12, 0.82 + index * 0.12);
  const fold = ramp(t, 3.19 + index * 0.1, 4.31 + index * 0.09);
  const alpha = open * (1 - ramp(t, 4.27, 4.75));
  if (!alpha) return;
  const phase = t * 0.84 + index * 2.1;
  const radius = mix((124 - index * 10) * (0.54 + open * 0.46), rail.half, fold);
  const tilt = (0.44 + 0.23 * Math.sin(phase)) * (1 - fold);
  const age = t - rail.hit;
  const impact = Math.exp(-Math.abs(age) * 5);
  const angle = rail.angle + (1 - fold) * (0.56 * Math.cos(phase) + (1 - open) * 0.86);
  ctx.save();
  ctx.translate(rail.x * fold, rail.y * fold);
  ctx.rotate(angle);
  // Split front and back arcs for depth. Ticks and running lights share the projection.
  for (const front of [false, true]) {
    const half = front ? 0 : Math.PI;
    const opacity = alpha * (front ? 0.86 : 0.32);
    const lines = new Path2D();
    const ticks = new Path2D();
    for (const offset of [-3, 0, 3]) {
      const r = radius + offset * (1 - fold);
      lines.moveTo(front ? r : -r, 0);
      lines.ellipse(0, 0, r, r * tilt, 0, half, half + Math.PI);
    }
    for (let i = 0; i < 96; i++) {
      const a = half + ((i + t * 13) % 96) * Math.PI / 96;
      const r = radius - 3;
      const d = (i % 8 === 0 ? 5 : 1.7) * (1 - fold);
      segment(ticks, r * Math.cos(a), r * tilt * Math.sin(a),
        (r - d) * Math.cos(a), (r - d) * tilt * Math.sin(a));
    }
    stroke(ctx, lines, silver, 0.32, opacity * 0.58);
    stroke(ctx, ticks, silver, 0.43, opacity * (1 - fold));
    const rim = new Path2D();
    rim.ellipse(0, 0, radius, radius * tilt, 0, half, half + Math.PI);
    stroke(ctx, rim, silver, 0.63, opacity);
    stroke(ctx, rim, red, 2.3, opacity * impact);
  }
  // Two wavefronts travel out from the bearing of the hit.
  if (age >= 0 && age < 0.72) {
    const bearing = rail.bearing - angle;
    const origin = Math.atan2(Math.sin(bearing), tilt * Math.cos(bearing));
    const travel = Math.PI * (1 - (1 - age / 0.72) ** 2);
    for (const side of [-1, 1]) {
      const a = origin + side * travel;
      const wave = new Path2D();
      wave.ellipse(0, 0, radius, radius * tilt, 0, a - side * Math.min(0.68, travel), a, side < 0);
      const glow = alpha * (1 - ramp(age, 0.18, 0.72));
      stroke(ctx, wave, red, 5, glow * 0.16);
      stroke(ctx, wave, red, 1.6, glow);
      flare(ctx, radius * Math.cos(a), radius * tilt * Math.sin(a), 12, red, glow);
    }
  }
  for (let i = 0; i < 3; i++) {
    const a = t * (index === 1 ? -1.8 : 1.6) + i * tau / 3 + index;
    const light = new Path2D();
    light.ellipse(0, 0, radius, radius * tilt, 0, a, a + 0.29);
    stroke(ctx, light, silver, 1.15, alpha * (1 - fold));
    flare(ctx, radius * Math.cos(a), radius * tilt * Math.sin(a), 6, silver, alpha * (1 - fold));
  }
  ctx.restore();
}

// Work in the threat's radial plane. The inbound and outbound paths meet at
// exactly the same point and time, independent of the rendering frame rate.
function interceptTarget(ctx, t, { hit, bearing }, index) {
  const age = t - hit;
  if (age < -1.32 || age > 0.84) return;
  const range = 84 - index * 7;
  const incoming = ramp(age, -1.32, 0);
  const x = mix(178, range, incoming);
  const lock = ramp(age, -1.32, -0.83) * (1 - ramp(age, 0, 0.19));
  ctx.save();
  ctx.rotate(bearing);
  if (lock) {
    const sight = new Path2D();
    segment(sight, 13, 0, x - 6, 0);
    ctx.setLineDash([1.5, 2.4]);
    stroke(ctx, sight, red, 0.48, lock * 0.78);
    ctx.setLineDash([]);
    const tail = new Path2D();
    segment(tail, x, 0, x + 29, 0);
    stroke(ctx, tail, red, 3, lock * 0.15);
    stroke(ctx, tail, red, 0.83, lock);
    flare(ctx, x, 0, 16, red, lock);
    flare(ctx, x, 0, 4, silver, lock);
    ctx.save();
    ctx.translate(x, 0);
    ctx.rotate(age * 1.6);
    const r = 8 + 10 * (1 - ramp(age, -1.1, -0.32));
    const brackets = new Path2D();
    segment(brackets, r, r * 0.4, r, r);
    brackets.lineTo(r * 0.4, r);
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 2);
      stroke(ctx, brackets, red, 0.95, lock);
    }
    ctx.restore();
  }
  if (age > -0.56 && age < 0.33) {
    const u = Math.min(1, (age + 0.56) / 0.56);
    const fade = 1 - ramp(age, 0, 0.33);
    for (const side of [-1, 1]) {
      const track = new Path2D();
      const y = f => side * 65 * f * (1 - f);
      for (let j = 0; j <= 32; j++) {
        const f = u * j / 32;
        track.lineTo(range * f, y(f));
      }
      stroke(ctx, track, '#a7cfff', 2.6, fade * 0.15);
      stroke(ctx, track, silver, 0.65, fade);
      flare(ctx, range * u, y(u), 9, silver, fade);
    }
  }
  if (age >= 0) {
    ctx.translate(range, 0);
    const fade = 1 - ramp(age, 0, 0.78);
    const radius = 42 * (1 - Math.exp(-age * 4));
    const sparks = new Path2D();
    for (let i = 0; i < 66; i++) {
      const a = i * 2.4;
      const r = radius * (0.78 + 0.48 * Math.sin(i * 37));
      segment(sparks, r * Math.cos(a), r * Math.sin(a),
        r * 1.17 * Math.cos(a), r * 1.17 * Math.sin(a));
    }
    ring(ctx, radius, 0.7, fade * 0.7, red);
    stroke(ctx, sparks, silver, 0.55, fade);
    flare(ctx, 0, 0, 64, red, Math.exp(-age * 4));
    flare(ctx, 0, 0, 27, silver, Math.exp(-age * 8));
    ctx.rotate(-bearing);
    ctx.scale(1, 0.045);
    flare(ctx, 0, 0, 105, silver, Math.exp(-age * 9));
  }
  ctx.restore();
}

export function intercept(ctx, t, w, h, size) {
  const settle = ramp(t, 3.35, 4.83);
  const scale = mix(Math.min(w, h) / 302, size / 192, settle);
  ctx.save();
  ctx.translate(w / 2 - 1.2 * scale * settle, h / 2 - 25.5 * scale * settle);
  ctx.scale(scale, scale);
  ctx.globalCompositeOperation = 'lighter';
  const active = ramp(t, 0, 0.55) * (1 - ramp(t, 3.47, 4.16));
  flare(ctx, 0, 0, 139, '#435979', active * 0.42);
  ring(ctx, 133, 0.32, active * 0.32);
  ring(ctx, 136, 0.4, active * 0.22);
  const dial = new Path2D();
  for (let i = 0; i < 180; i++) {
    const a = i * tau / 180 + t * 0.06;
    const r = i % 15 === 0 ? 123 : i % 5 === 0 ? 127 : 130;
    segment(dial, r * Math.cos(a), r * Math.sin(a), 133 * Math.cos(a), 133 * Math.sin(a));
  }
  stroke(ctx, dial, silver, 0.46, active * 0.58);
  rails.forEach((rail, i) => orbit(ctx, t, rail, i));
  rails.forEach((rail, i) => interceptTarget(ctx, t, rail, i));
  const reveal = ramp(t, 3.48, 4.48);
  const core = 1 - ramp(t, 3.26, 4.4);
  flare(ctx, 0, 0, 32, red, active * 0.76);
  ring(ctx, 12 + 2 * Math.sin(t * 6), 0.55, active * 0.84, red);
  ctx.scale(1 - 0.82 * core, 1 - 0.82 * core);
  ctx.translate(-94.8, -70.5);
  stroke(ctx, crest, silver, 0.76, reveal);
  ctx.fillStyle = silver;
  ctx.globalAlpha = ramp(t, 0, 0.45) * (1 - reveal + ramp(t, 4.28, 4.9));
  ctx.fill(crest);
  ctx.restore();
}
