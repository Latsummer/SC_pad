const TAU = Math.PI * 2;
const clamp01 = value => Math.max(0, Math.min(1, value));
const smooth = value => {
  const normalized = clamp01(value);
  return normalized * normalized * (3 - 2 * normalized);
};
const ramp = (time, start, end) => smooth((time - start) / (end - start));
const easeOutCubic = value => 1 - (1 - clamp01(value)) ** 3;
const easeInOutCubic = value => {
  const normalized = clamp01(value);
  return normalized < 0.5
    ? 4 * normalized * normalized * normalized
    : 1 - (-2 * normalized + 2) ** 3 / 2;
};
const easeOutBack = value => {
  const normalized = clamp01(value);
  const overshoot = 1.12;
  const factor = overshoot + 1;
  return 1 + factor * (normalized - 1) ** 3 + overshoot * (normalized - 1) ** 2;
};
const fraction = value => value - Math.floor(value);
const mix = (from, to, progress) => from + (to - from) * progress;

const dust = Array.from({ length: 42 }, (_, index) => {
  const horizontal = fraction(Math.sin((index + 1) * 12.9898 + 1.3) * 43758.5453);
  const vertical = fraction(Math.sin((index + 4) * 78.233 + 4.1) * 12543.123);
  const seed = fraction(Math.sin((index + 7) * 39.425 + 9.7) * 24634.6345);
  return {
    horizontal,
    vertical,
    radius: 0.65 + seed * 1.35,
    phase: seed * TAU,
    speed: 0.32 + horizontal * 0.5,
    tint: index % 5 === 0 ? '205,185,255' : index % 3 === 0 ? '184,198,255' : '229,220,255',
  };
});

const frameSpecs = [
  {
    radius: 0.85,
    delay: 0.46,
    lift: 0.6,
    target: { x: 0.06, y: -0.1, z: 0 },
    drift: { x: 0.13, y: 0.19, z: 0.045 },
    speed: 0.74,
    phase: 0.3,
    opacity: 0.22,
    weight: 0.0016,
    color: '#cbb0ff',
    segments: [[0.055, 0.475], [0.525, 0.945]],
    ticks: [0.14, 0.24, 0.34, 0.42, 0.58, 0.66, 0.76, 0.86],
    majorTicks: [0.24, 0.76],
    outer: true,
  },
  {
    radius: 0.74,
    delay: 0.61,
    lift: 0.54,
    target: { x: 0.09, y: 0.15, z: 0.04 },
    drift: { x: 0.14, y: 0.17, z: 0.05 },
    speed: 0.71,
    phase: 1.2,
    opacity: 0.28,
    weight: 0.0018,
    color: '#ae93ea',
    segments: [[0.06, 0.38], [0.62, 0.94]],
    ticks: [0.19, 0.32, 0.68, 0.81],
    majorTicks: [0.19, 0.81],
  },
  {
    radius: 0.645,
    delay: 0.75,
    lift: 0.44,
    target: { x: -0.08, y: -0.14, z: -0.03 },
    drift: { x: 0.15, y: 0.12, z: 0.055 },
    speed: 0.78,
    phase: 3,
    opacity: 0.43,
    weight: 0.0025,
    color: '#c3a7ff',
    segments: [[0.09, 0.46], [0.54, 0.91]],
    ticks: [0.17, 0.28, 0.39, 0.61, 0.72, 0.83],
    majorTicks: [0.28, 0.72],
  },
  {
    radius: 0.56,
    delay: 0.9,
    lift: 0.4,
    target: { x: 0.13, y: 0.09, z: 0.05 },
    drift: { x: 0.12, y: 0.16, z: 0.07 },
    speed: 0.82,
    phase: 3.9,
    opacity: 0.54,
    weight: 0.003,
    color: '#dac6ff',
    segments: [[0.08, 0.43], [0.57, 0.92]],
    ticks: [0.2, 0.37, 0.63, 0.8],
    majorTicks: [0.37, 0.63],
    outer: false,
  },
];

// The logo's top edge spans x=16..176 at y=32.33 in its 192-unit viewBox.
const logoCenterOffset = (32.33 + 80 / Math.sqrt(3) - 96) / 192;
const layerAngle = 5 * Math.PI / 180;
const finalTurn = { start: 4.86, duration: 0.5 };
const alignment = time => easeInOutCubic((time - finalTurn.start) / finalTurn.duration);

// Sample once per playback so shard launches and landings follow the same spin.
export function createEngraving() {
  const frames = frameSpecs.map((spec, index) => {
    const direction = Math.random() < 0.5 ? -1 : 1;
    const turns = Array.from({ length: 4 }, (_, step) => ({
      start: spec.delay + 0.4 + step * 0.94 + Math.random() * 0.14,
      duration: 0.28 + Math.random() * 0.1,
      angle: direction * (0.32 + index * 0.34 / (frameSpecs.length - 1) + Math.random() * 0.24),
    }));
    // A 120-degree turn preserves the outline. Take the shortest final turn.
    const spin = turns.reduce((sum, turn) => sum + turn.angle, spec.target.z);
    const offset = (frameSpecs.length - 1 - index) * layerAngle;
    const alignedAngle = offset + Math.round((spin - offset) / (TAU / 3)) * (TAU / 3);
    return { ...spec, turns, alignedAngle };
  });
  return (ctx, time, width, height, size) => drawEngraving(frames, ctx, time, width, height, size);
}

const shardTints = ['214,187,255', '183,203,255', '198,145,255', '232,216,255'];

const shardsPerArm = 12;
const shards = Array.from({ length: 3 * shardsPerArm }, (_, index) => {
  const arm = index % 3;
  const lane = Math.floor(index / 3);
  const first = fraction(Math.sin((index + 2) * 15.17 + 0.4) * 43758.5453);
  const second = fraction(Math.sin((index + 5) * 41.23 + 2.8) * 24634.6345);
  const third = fraction(Math.sin((index + 8) * 73.11 + 6.2) * 12543.123);
  const fourth = fraction(Math.sin((index + 11) * 29.71 + 9.4) * 32491.763);
  return {
    arm,
    startMix: clamp01(0.1 + (lane + 0.5) / shardsPerArm * 0.8 + (first - 0.5) * 0.05),
    release: 1.78 + arm * 0.16 + (lane % 5) * 0.11 + first * 0.16,
    dock: 4.12 + arm * 0.12 + lane * 0.04 + second * 0.18,
    orbitRadius: 0.29 + third * 0.19,
    orbitOffset: (second - 0.5) * 0.7 + (lane % 3 - 1) * 0.11,
    direction: third > 0.48 ? 1 : -1,
    depth: (0.12 + fourth * 0.14) * 1,
    depthPhase: first * TAU,
    phase: second * TAU,
    pointSize: 0.015 + third * 0.018,
    filled: fourth > 0.45,
    tint: shardTints[index % shardTints.length],
    spinX: 0.55 + first * 0.75,
    spinY: 0.45 + second * 0.7,
    spinZ: 0.32 + third * 0.55,
  };
});

function rotate3D(point, rotation) {
  const cosX = Math.cos(rotation.x);
  const sinX = Math.sin(rotation.x);
  const afterX = {
    x: point.x,
    y: point.y * cosX - point.z * sinX,
    z: point.y * sinX + point.z * cosX,
  };
  const cosY = Math.cos(rotation.y);
  const sinY = Math.sin(rotation.y);
  const afterY = {
    x: afterX.x * cosY + afterX.z * sinY,
    y: afterX.y,
    z: -afterX.x * sinY + afterX.z * cosY,
  };
  const cosZ = Math.cos(rotation.z);
  const sinZ = Math.sin(rotation.z);
  return {
    x: afterY.x * cosZ - afterY.y * sinZ,
    y: afterY.x * sinZ + afterY.y * cosZ,
    z: afterY.z,
  };
}

function project3D(point, centerX, centerY, size, perspective = 3.8) {
  const scale = 1 / (1 - point.z / (perspective * size));
  return {
    x: centerX + point.x * scale,
    y: centerY + point.y * scale,
    z: point.z,
    scale,
  };
}

function triangleVertices(radius) {
  return Array.from({ length: 3 }, (_, index) => {
    const angle = Math.PI / 2 + index * TAU / 3;
    return {
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
      z: 0,
    };
  });
}

function frameRotation(frame, time) {
  // Advance the tilt on the same clock as the turn so it also stops between steps.
  let steps = 0;
  let spin = 0;
  for (const turn of frame.turns) {
    if (time < turn.start) break;
    const progress = easeInOutCubic((time - turn.start) / turn.duration);
    steps += progress;
    spin += turn.angle * progress;
  }
  const align = alignment(time);
  const loosen = 1 - ramp(steps, 3, 5) * 0.88;
  const wave = steps * frame.speed;
  return {
    x: (1 - align) * (frame.target.x + loosen * frame.drift.x * Math.sin(wave + frame.phase)),
    y: (1 - align) * (frame.target.y + loosen * frame.drift.y * Math.cos(wave * 0.83 + frame.phase)),
    z: mix(frame.target.z + spin + loosen * frame.drift.z * Math.sin(wave * 0.71 + frame.phase * 1.3),
      frame.alignedAngle, align),
  };
}

function frameLift(frame, time, size) {
  const rise = ramp(time, frame.delay, frame.delay + 1.75);
  const settle = 1 - easeOutBack(rise);
  const hover = Math.sin(time * 1.06 + frame.phase) * size * 0.007 * ramp(time, 3.6, 4.8);
  return mix(settle * frame.lift * size + hover, logoCenterOffset * size, alignment(time));
}

function projectedLocalPoint(localPoint, rotation, offsetY, centerX, centerY, size) {
  const rotated = rotate3D(localPoint, rotation);
  rotated.y += offsetY;
  return project3D(rotated, centerX, centerY, size);
}

function drawDust(ctx, time, width, height, opacity) {
  ctx.save();
  for (const point of dust) {
    const twinkle = (0.5 + 0.5 * Math.sin(time * point.speed + point.phase)) ** 3;
    const vertical = (
      (point.vertical * height - time * point.speed * 9) % height + height
    ) % height;
    const horizontal = (
      point.horizontal * width + Math.sin(time * 0.22 + point.phase) * 7 + width
    ) % width;
    ctx.globalAlpha = opacity * (0.1 + twinkle * 0.42);
    ctx.fillStyle = `rgb(${point.tint})`;
    ctx.beginPath();
    ctx.arc(horizontal, vertical, point.radius, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function strokePoints(ctx, points, color, alpha, width) {
  if (points.length < 2 || alpha <= 0.001) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index += 1) {
    ctx.lineTo(points[index].x, points[index].y);
  }
  ctx.strokeStyle = color;
  ctx.globalAlpha = alpha * 0.16;
  ctx.lineWidth = width * 4.2;
  ctx.stroke();
  ctx.globalAlpha = alpha;
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.restore();
}

function traceBrokenTriangle(ctx, vertices, cornerTrim, centerGap) {
  for (let side = 0; side < vertices.length; side += 1) {
    const from = vertices[side];
    const to = vertices[(side + 1) % vertices.length];
    const ranges = [
      [cornerTrim, 0.5 - centerGap],
      [0.5 + centerGap, 1 - cornerTrim],
    ];
    for (const [start, end] of ranges) {
      ctx.moveTo(mix(from.x, to.x, start), mix(from.y, to.y, start));
      ctx.lineTo(mix(from.x, to.x, end), mix(from.y, to.y, end));
    }
  }
}

function drawNode(ctx, point, size, alpha, energy) {
  if (alpha <= 0.001) return;
  const nodeRadius = size * (0.0075 + energy * 0.008);
  ctx.save();
  ctx.translate(point.x, point.y);
  ctx.rotate(Math.PI / 4);
  ctx.globalAlpha = alpha * 0.72;
  ctx.fillStyle = '#5e2368';
  ctx.fillRect(-nodeRadius, -nodeRadius, nodeRadius * 2, nodeRadius * 2);
  ctx.globalAlpha = Math.min(1, alpha * (0.82 + energy * 0.35));
  ctx.strokeStyle = '#e2d0ff';
  ctx.lineWidth = Math.max(0.75, size * 0.0014);
  ctx.strokeRect(-nodeRadius, -nodeRadius, nodeRadius * 2, nodeRadius * 2);
  ctx.restore();
  if (energy > 0.04) {
    const flareRadius = size * (0.018 + energy * 0.045);
    const glow = ctx.createRadialGradient(point.x, point.y, 0, point.x, point.y, flareRadius);
    glow.addColorStop(0, `rgba(235, 219, 255, ${Math.min(0.68, alpha * energy * 0.95)})`);
    glow.addColorStop(0.34, `rgba(167, 107, 228, ${Math.min(0.36, alpha * energy * 0.55)})`);
    glow.addColorStop(1, 'rgba(126, 72, 176, 0)');
    ctx.save();
    ctx.fillStyle = glow;
    ctx.fillRect(
      point.x - flareRadius,
      point.y - flareRadius,
      flareRadius * 2,
      flareRadius * 2,
    );
    ctx.restore();
  }
}

function drawRipple(ctx, frame, time, vertices, centerX, centerY, size) {
  const duration = 0.55;
  const turn = frame.turns.find(step => step.start + step.duration > time - duration) ?? finalTurn;
  const age = (time - turn.start - turn.duration) / duration;
  if (age < 0 || age >= 1) return;
  const scale = 1 + 0.23 * easeOutCubic(age);
  const points = vertices.map(point => ({
    x: centerX + (point.x - centerX) * scale,
    y: centerY + (point.y - centerY) * scale,
  }));
  ctx.save();
  ctx.beginPath();
  traceBrokenTriangle(ctx, points, 0.055, 0.025);
  ctx.strokeStyle = frame.color;
  ctx.globalAlpha = 0.18 * ramp(age, 0, 0.1) * (1 - age) ** 1.5;
  ctx.lineWidth = Math.max(1, size * 0.0025);
  ctx.shadowColor = frame.color;
  ctx.shadowBlur = 5;
  ctx.stroke();
  ctx.restore();
}

function drawFrame(ctx, frame, time, centerX, centerY, size) {
  const visibility = ramp(time, frame.delay, frame.delay + 0.45);
  if (visibility <= 0.001) return;
  const rotation = frameRotation(frame, time);
  const offsetY = frameLift(frame, time, size);
  const localVertices = triangleVertices(frame.radius * size);
  const projectedVertices = localVertices.map(localPoint =>
    projectedLocalPoint(localPoint, rotation, offsetY, centerX, centerY, size),
  );
  const baseAlpha = visibility * frame.opacity * 0.78;
  if (frame.outer) drawRipple(ctx, frame, time, projectedVertices, centerX, centerY + offsetY, size);

  for (let side = 0; side < 3; side += 1) {
    const from = localVertices[side];
    const to = localVertices[(side + 1) % 3];
    const depth = clamp01(
      ((projectedVertices[side].z + projectedVertices[(side + 1) % 3].z) / 2
        + frame.radius * size) / (2 * frame.radius * size),
    );
    const alpha = baseAlpha * (0.58 + depth * 0.42);
    const width = Math.max(0.8, size * frame.weight * (0.82 + depth * 0.35));
    for (const [start, end] of frame.segments) {
      const points = [start, end].map(progress => projectedLocalPoint(
        { x: mix(from.x, to.x, progress), y: mix(from.y, to.y, progress), z: 0 },
        rotation, offsetY, centerX, centerY, size,
      ));
      strokePoints(ctx, points, frame.color, alpha, width);
    }

    const sideX = to.x - from.x;
    const sideY = to.y - from.y;
    const sideLength = Math.hypot(sideX, sideY) || 1;
    const normalX = -sideY / sideLength;
    const normalY = sideX / sideLength;
    frame.ticks.forEach(progress => {
      const major = frame.majorTicks.includes(progress);
      const halfLength = size * (major ? 0.013 : 0.007);
      const center = {
        x: mix(from.x, to.x, progress),
        y: mix(from.y, to.y, progress),
        z: 0,
      };
      const first = projectedLocalPoint(
        { x: center.x + normalX * halfLength, y: center.y + normalY * halfLength, z: 0 },
        rotation,
        offsetY,
        centerX,
        centerY,
        size,
      );
      const second = projectedLocalPoint(
        { x: center.x - normalX * halfLength, y: center.y - normalY * halfLength, z: 0 },
        rotation,
        offsetY,
        centerX,
        centerY,
        size,
      );
      ctx.save();
      ctx.strokeStyle = frame.color;
      ctx.globalAlpha = alpha * (major ? 0.52 : 0.32);
      ctx.lineWidth = Math.max(0.65, width * (major ? 0.55 : 0.4));
      ctx.beginPath();
      ctx.moveTo(first.x, first.y);
      ctx.lineTo(second.x, second.y);
      ctx.stroke();
      ctx.restore();
    });
  }

  projectedVertices.forEach(vertex => {
    drawNode(
      ctx,
      vertex,
      size,
      baseAlpha * (frame.outer ? 1.05 : 0.72),
      frame.outer ? 0.08 : 0,
    );
  });
}

function drawBackgroundField(ctx, time, centerX, centerY, size) {
  const emitterY = centerY + size * 0.39;
  const visibility = ramp(time, 0.08, 0.8) * (1 - ramp(time, 5.86, 6.42));
  if (visibility <= 0.001) return;

  ctx.save();
  ctx.translate(centerX, emitterY + size * 0.08);
  ctx.scale(1, 0.26);
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, size * 0.39);
  glow.addColorStop(0, `rgba(161, 99, 220, ${visibility * 0.3})`);
  glow.addColorStop(0.45, `rgba(104, 65, 160, ${visibility * 0.15})`);
  glow.addColorStop(1, 'rgba(63, 38, 110, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.39, 0, TAU);
  ctx.fill();
  ctx.restore();

  const horizon = ctx.createLinearGradient(
    centerX - size * 0.44,
    0,
    centerX + size * 0.44,
    0,
  );
  horizon.addColorStop(0, 'rgba(174, 136, 240, 0)');
  horizon.addColorStop(0.5, `rgba(212, 183, 255, ${visibility * 0.42})`);
  horizon.addColorStop(1, 'rgba(174, 136, 240, 0)');
  ctx.save();
  ctx.strokeStyle = horizon;
  ctx.lineWidth = Math.max(0.75, size * 0.0015);
  ctx.beginPath();
  ctx.moveTo(centerX - size * 0.44, emitterY + size * 0.035);
  ctx.lineTo(centerX + size * 0.44, emitterY + size * 0.035);
  ctx.stroke();
  ctx.restore();

  const top = centerY - size * 0.27;
  const bottom = emitterY - size * 0.012;
  const strandOffsets = [-0.16, -0.08, 0, 0.08, 0.16];
  strandOffsets.forEach((offset, index) => {
    const horizontal = centerX + offset * size;
    const strand = ctx.createLinearGradient(0, bottom, 0, top);
    strand.addColorStop(0, `rgba(179, 143, 247, ${visibility * 0.25})`);
    strand.addColorStop(0.56, `rgba(208, 176, 255, ${visibility * 0.34})`);
    strand.addColorStop(1, 'rgba(164, 126, 235, 0)');
    ctx.save();
    ctx.strokeStyle = strand;
    ctx.lineWidth = Math.max(0.7, size * 0.00135);
    ctx.setLineDash([size * 0.008, size * 0.019]);
    ctx.lineDashOffset = -time * size * 0.034 * (index % 2 === 0 ? 1 : 0.82);
    ctx.beginPath();
    ctx.moveTo(horizontal, bottom);
    ctx.lineTo(horizontal, top);
    ctx.stroke();
    ctx.setLineDash([]);
    for (let dot = 0; dot < 4; dot += 1) {
      const progress = fraction(time * 0.21 + index * 0.17 + dot * 0.25);
      const vertical = mix(bottom, top, progress);
      const alpha = Math.sin(progress * Math.PI) * visibility * 0.72;
      ctx.fillStyle = `rgba(231, 214, 255, ${alpha})`;
      ctx.beginPath();
      ctx.arc(horizontal + Math.sin(time + dot) * 1.1, vertical, 1.3, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  });
}

function drawEmitter(ctx, time, centerX, centerY, size) {
  const visibility = ramp(time, 0.14, 0.78) * (1 - ramp(time, 5.86, 6.42));
  if (visibility <= 0.001) return;
  const emitterY = centerY + size * 0.39;
  const halfWidth = size * 0.25;
  const shallow = size * 0.024;
  const drop = size * 0.09;
  const vertices = [
    { x: centerX - halfWidth, y: emitterY - shallow },
    { x: centerX + halfWidth, y: emitterY - shallow },
    { x: centerX, y: emitterY + drop },
  ];
  ctx.save();
  ctx.beginPath();
  traceBrokenTriangle(ctx, vertices, 0.055, 0.04);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#c6a3ff';
  ctx.globalAlpha = visibility * 0.16;
  ctx.lineWidth = Math.max(3, size * 0.008);
  ctx.stroke();
  ctx.strokeStyle = '#e0ccff';
  ctx.globalAlpha = visibility * 0.58;
  ctx.lineWidth = Math.max(0.85, size * 0.0018);
  ctx.stroke();
  ctx.restore();
  vertices.forEach((vertex, index) => {
    const pulse = 0.35 + 0.22 * Math.sin(time * 1.3 + index * TAU / 3);
    drawNode(ctx, vertex, size, visibility * 0.75, pulse * 0.28);
  });
}

function outerFramePoint(frame, localPoint, time, centerX, centerY, size) {
  const rotation = frameRotation(frame, time);
  const offsetY = frameLift(frame, time, size);
  return projectedLocalPoint(localPoint, rotation, offsetY, centerX, centerY, size);
}

function shardState(shard, time, startPoint, centerX, centerY, size, frame, outerVertices) {
  const hoverAngle = (
    Math.PI / 2
    + shard.arm * TAU / 3
    + shard.orbitOffset
    + Math.sin(time * 0.62 + shard.phase) * 0.11
    + shard.direction * (time - shard.release) * 0.055
  );
  const orbitRadius = size * shard.orbitRadius
    * (1 + 0.035 * Math.sin(time * 0.9 + shard.phase));
  const hoverWorld = {
    x: Math.cos(hoverAngle) * orbitRadius,
    y: Math.sin(hoverAngle) * orbitRadius * 0.82
      + Math.sin(time * 1.16 + shard.phase) * size * 0.012,
    z: Math.sin(time * 0.72 + shard.depthPhase) * size * shard.depth,
  };
  const hover = project3D(hoverWorld, centerX, centerY, size);
  const releaseProgress = easeOutCubic(ramp(time, shard.release, shard.release + 1.08));
  const dockProgress = easeInOutCubic(ramp(time, shard.dock, shard.dock + 0.9));
  const dock = outerFramePoint(
    frame,
    outerVertices[shard.arm],
    time,
    centerX,
    centerY,
    size,
  );
  let x = mix(startPoint.x, hover.x, releaseProgress);
  let y = mix(startPoint.y, hover.y, releaseProgress);
  const z = hoverWorld.z * (1 - dockProgress);
  const scale = mix(0.74, 1, releaseProgress) * (1 - dockProgress * 0.58);
  x = mix(x, dock.x, dockProgress);
  y = mix(y, dock.y, dockProgress);
  const opacity = ramp(time, shard.release, shard.release + 0.32)
    * (1 - ramp(time, shard.dock + 0.5, shard.dock + 0.9));
  return { x, y, z, scale, opacity, dockProgress, releaseProgress };
}

function drawShards(ctx, time, centerX, centerY, size, frame) {
  const outerVertices = triangleVertices(frame.radius * size);
  const startPoints = shards.map(shard => {
    const from = outerVertices[shard.arm];
    const to = outerVertices[(shard.arm + 1) % 3];
    return outerFramePoint(
      frame,
      {
        x: mix(from.x, to.x, shard.startMix),
        y: mix(from.y, to.y, shard.startMix),
        z: 0,
      },
      shard.release,
      centerX,
      centerY,
      size,
    );
  });
  const active = [];
  shards.forEach((shard, index) => {
    if (time < shard.release || time > shard.dock + 0.92) return;
    const current = shardState(
      shard,
      time,
      startPoints[index],
      centerX,
      centerY,
      size,
      frame,
      outerVertices,
    );
    const previous = shardState(
      shard,
      time - 0.055,
      startPoints[index],
      centerX,
      centerY,
      size,
      frame,
      outerVertices,
    );
    if (current.opacity > 0.002) active.push({ shard, current, previous });
  });
  active.sort((first, second) => first.current.z - second.current.z);

  for (const { shard, current, previous } of active) {
    const opacity = current.opacity;
    const deltaX = current.x - previous.x;
    const deltaY = current.y - previous.y;
    if (Math.hypot(deltaX, deltaY) > size * 0.0018) {
      ctx.save();
      ctx.strokeStyle = `rgba(${shard.tint}, ${opacity * 0.28})`;
      ctx.lineWidth = Math.max(0.65, size * 0.0011 * current.scale);
      ctx.beginPath();
      ctx.moveTo(current.x - deltaX * 1.7, current.y - deltaY * 1.7);
      ctx.lineTo(current.x, current.y);
      ctx.stroke();
      ctx.restore();
    }

    const orientation = {
      x: shard.phase + time * shard.spinX,
      y: time * shard.spinY,
      z: time * shard.spinZ,
    };
    const vertices = triangleVertices(size * shard.pointSize).map(localPoint => {
      const rotated = rotate3D(localPoint, orientation);
      return {
        x: current.x + rotated.x * current.scale,
        y: current.y + rotated.y * current.scale,
      };
    });
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(vertices[0].x, vertices[0].y);
    ctx.lineTo(vertices[1].x, vertices[1].y);
    ctx.lineTo(vertices[2].x, vertices[2].y);
    ctx.closePath();
    if (shard.filled) {
      ctx.fillStyle = `rgba(${shard.tint}, ${opacity * 0.2})`;
      ctx.fill();
    }
    ctx.strokeStyle = `rgba(${shard.tint}, ${opacity * 0.88})`;
    ctx.lineWidth = Math.max(0.7, size * 0.00145 * current.scale);
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
  }
}

function drawEngraving(frames, ctx, time, width, height, size) {
  const centerX = width / 2;
  const centerY = height / 2;
  const sceneOpacity = ramp(time, 0.02, 0.62) * (1 - ramp(time, 5.92, 6.44));
  if (sceneOpacity <= 0.001) return;

  ctx.save();
  ctx.globalAlpha = sceneOpacity;
  drawDust(ctx, time, width, height, 0.84);
  ctx.restore();

  drawBackgroundField(ctx, time, centerX, centerY, size);
  drawEmitter(ctx, time, centerX, centerY, size);
  for (const frame of frames) {
    drawFrame(ctx, frame, time, centerX, centerY, size);
  }
  drawShards(ctx, time, centerX, centerY, size, frames[0]);
}
