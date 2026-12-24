// All distances are relative to the projected shield radius.
const mix = (a, b, f) => a + (b - a) * f;
function ramp(t, a, b) {
  const u = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
}

const strikes = [
  { at: 1.28, x: -0.42, y: -0.15, strength: 0.74 },
  { at: 2.18, x: 0.48, y: 0.17, strength: 0.84 },
  { at: 2.98, x: 0, y: 0, strength: 1 },
];

const waveSpeed = 1.3;
const waveLifetime = 1.45;

function pulse(ctx, { x, y, age, strength, front }, lines) {
  const inner = Math.max(0, front - 0.26);
  const outer = front + 0.13;
  const band = ctx.createRadialGradient(x, y, 0, x, y, outer);

  // Leave heat on the struck strands while the narrow wave travels on.
  // The original silver strokes show through as the centre cools.
  const heat = 1 - ramp(age, 0.28, 1.03);
  const core = `rgba(255, 9, 23, ${heat})`;
  band.addColorStop(0, core);
  if (inner > 0) {
    band.addColorStop(Math.min(0.13, inner * 0.45) / outer, core);
    band.addColorStop(Math.min(0.37, inner) / outer, '#ff091700');
    if (inner > 0.37) band.addColorStop(inner / outer, '#ff091700');
  }
  band.addColorStop(mix(inner, front, 0.63) / outer, '#ff0014ca');
  band.addColorStop(front / outer, '#ff1422');
  band.addColorStop((front + 0.024) / outer, '#ff5041');
  band.addColorStop(1, '#ff091700');
  ctx.strokeStyle = band;
  ctx.globalAlpha = Math.sqrt(strength) * (1 - ramp(age, 0.62, waveLifetime));
  ctx.stroke(lines);
}

// Follow both edges of the supplied SVG crest, from one inner foot over
// the crown to the other foot. Each field line settles between those edges.
function crest(v) {
  const half = [
    [mix(5.6, 31.75, v), 104.84],
    [mix(5.6, 10.82, v), 83.43],
    [mix(5.6, 10.82, v), mix(52.48, 62.08, v)],
    [mix(46.02, 40.5, v), mix(99.54, 104.83, v)],
    [mix(6.68, 5.56, v), mix(36.18, 52.48, v)],
    [0, mix(36.18, 47.5, v)],
  ];
  return [...half.slice(0, -1).map(([x, y]) => [-x, y]), ...half.reverse()];
}

function trace(ctx, t, count, scale, waves) {
  const all = new Path2D();
  const form = ramp(t, 0.32, 2.4);
  const turn = 0.46 * (1 - ramp(t, 1.3, 3.8));
  const cos = Math.cos(turn),
    sin = Math.sin(turn);
  for (let i = 0; i < count; ++i) {
    const v = i / (count - 1),
      lat = (v - 0.5) * 3.06;
    const close = ramp(t, 3.36 + 0.51 * v, 4.65 + 0.36 * v);
    const path = new Path2D();
    const target = close ? crest(v) : null;
    const breadth = Math.cos(lat),
      height = Math.sin(lat);
    const phase = t * 1.1 + lat * 2.3;
    for (let j = 0; j <= 160; ++j) {
      const u = j / 80 - 1;
      const x = u * mix(2.85, breadth, form);
      const depth = Math.sqrt(1 - u * u) * breadth;
      const y = mix(
        lat * 0.49 + 0.33 * Math.sin(2.7 * u + phase) + 0.23 * Math.cos(5 * u - t + lat),
        height + 0.25 * depth * Math.sin(t * 1.55 + u * 2.5),
        form,
      );
      let px = x * cos + y * sin,
        py = y * cos - x * sin;
      for (const wave of waves) {
        const dx = px - wave.x,
          dy = py - wave.y;
        const distance = Math.sqrt(dx * dx + dy * dy);
        const d = distance - wave.front;
        if (d > 0.35 || d < -0.85) continue;
        const envelope = ramp(d, -0.85, -0.6) * (1 - ramp(d, 0.18, 0.35));
        const shift = wave.force * Math.cos(d * 19) * Math.exp(-Math.abs(d) * 5) * envelope;
        py += shift * (depth + 0.35 * dy);
        px += shift * dx;
      }
      if (!target) path.lineTo(px, py);
      else {
        const k = Math.min(9, Math.floor(j / 16)),
          f = j / 16 - k;
        const a = target[k],
          b = target[k + 1];
        path.lineTo(
          mix(px, (mix(a[0], b[0], f) - 1.2) * scale, close),
          mix(py, (mix(a[1], b[1], f) - 96) * scale, close),
        );
      }
    }
    if (waves.length) all.addPath(path);
    ctx.globalAlpha =
      (0.27 + 0.67 * Math.pow(0.5 + 0.5 * Math.cos(phase * 2.8 - t * 4), 4)) *
      (1 - 0.78 * close) *
      ramp(t, 0, 0.68);
    ctx.stroke(path);
  }
  return all;
}

export function drawField(ctx, t, w, h, size) {
  const radius = Math.min(w, h) * mix(0.68, 0.405, ramp(t, 0.34, 2.8));
  const waves = [];
  for (const strike of strikes) {
    const age = t - strike.at;
    if (age >= 0 && age < waveLifetime) {
      waves.push({ ...strike, age, front: age * waveSpeed, force: 0.22 * strike.strength * Math.exp(-age * 1.75) });
    }
  }
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.scale(radius, radius);
  ctx.globalCompositeOperation = 'lighter';
  const light = ctx.createLinearGradient(-1, -0.6, 1, 0.6);
  light.addColorStop(0, '#87919d');
  light.addColorStop(0.32, '#f6fbff');
  light.addColorStop(0.56, '#788392');
  light.addColorStop(0.78, '#edf6ff');
  light.addColorStop(1, '#768390');
  ctx.strokeStyle = light;
  ctx.lineWidth = Math.max(0.82, radius * 0.0031) / radius;
  const lines = trace(
    ctx,
    t,
    Math.min(112, Math.max(64, Math.round(Math.min(w, h) / 6))),
    size / 192 / radius,
    waves,
  );
  // Additive blending would wash the red out against bright silver.
  ctx.globalCompositeOperation = 'source-over';
  ctx.lineWidth *= 1.75;
  for (const wave of waves) pulse(ctx, wave, lines);
  if (t > 4.42) {
    // The last pulse contracts into the narrow central bar of the crest.
    const lock = ramp(t, 4.42, 4.98);
    ctx.scale(size / 192 / radius, size / 192 / radius);
    ctx.globalAlpha = lock;
    ctx.fillStyle = '#c22323';
    ctx.fillRect(-3.97, 8.84 - 24 * lock, 5.54, 24 * lock);
  }
  ctx.restore();
}
