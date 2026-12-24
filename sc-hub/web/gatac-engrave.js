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

const frames = [
  {
    radius: 0.8,
    delay: 0.46,
    lift: 0.6,
    target: { x: 0.06, y: -0.1, z: 0 },
    drift: { x: 0.13, y: 0.19, z: 0.045 },
    speed: 0.74,
    phase: 0.3,
    opacity: 0.56,
    weight: 0.0031,
    color: '#cbb0ff',
    segments: [[0.055, 0.475], [0.525, 0.945]],
    ticks: [0.14, 0.24, 0.34, 0.42, 0.58, 0.66, 0.76, 0.86],
    majorTicks: [0.24, 0.76],
    outer: true,
  },
  {
    radius: 0.69,
    delay: 0.68,
    lift: 0.48,
    target: { x: -0.16, y: 0.12, z: -0.045 },
    drift: { x: 0.15, y: 0.14, z: 0.06 },
    speed: 0.66,
    phase: 2.1,
    opacity: 0.39,
    weight: 0.0023,
    color: '#b493ee',
    segments: [[0.07, 0.305], [0.36, 0.64], [0.70, 0.93]],
    ticks: [0.15, 0.27, 0.41, 0.59, 0.73, 0.85],
    majorTicks: [0.27, 0.73],
    outer: false,
  },
  {
    radius: 0.58,
    delay: 0.9,
    lift: 0.4,
    target: { x: 0.13, y: 0.09, z: 0.05 },
    drift: { x: 0.12, y: 0.16, z: 0.07 },
    speed: 0.82,
    phase: 3.9,
    opacity: 0.29,
    weight: 0.0019,
    color: '#dac6ff',
    segments: [[0.08, 0.43], [0.57, 0.92]],
    ticks: [0.2, 0.37, 0.63, 0.8],
    majorTicks: [0.37, 0.63],
    outer: false,
  },
];

const pulseSpecs = [
  { at: 1.84, duration: 1.65, strength: 0.72 },
  { at: 2.54, duration: 1.72, strength: 0.9 },
  { at: 3.24, duration: 1.8, strength: 1 },
  { at: 4.5, duration: 1.55, strength: 0.55 },
];

const shardTints = ['214,187,255', '183,203,255', '198,145,255', '232,216,255'];

const shards = Array.from({ length: 30 }, (_, index) => {
  const arm = index % 3;
  const lane = Math.floor(index / 3);
  const first = fraction(Math.sin((index + 2) * 15.17 + 0.4) * 43758.5453);
  const second = fraction(Math.sin((index + 5) * 41.23 + 2.8) * 24634.6345);
  const third = fraction(Math.sin((index + 8) * 73.11 + 6.2) * 12543.123);
  const fourth = fraction(Math.sin((index + 11) * 29.71 + 9.4) * 32491.763);
  return {
    arm,
    startMix: clamp01(0.1 + (lane + 0.5) / 10 * 0.8 + (first - 0.5) * 0.05),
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

function triangleVertices(radius, pointDown = true, rotation = 0) {
  const startAngle = (pointDown ? Math.PI / 2 : -Math.PI / 2) + rotation;
  return Array.from({ length: 3 }, (_, index) => {
    const angle = startAngle + index * TAU / 3;
    return {
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
      z: 0,
    };
  });
}

function frameRotation(frame, time) {
  const settled = ramp(time, 4.05, 5.55);
  const loosen = 1 - settled * 0.88;
  const wave = time * frame.speed;
  return {
    x: frame.target.x + loosen * frame.drift.x * Math.sin(wave + frame.phase),
    y: frame.target.y + loosen * frame.drift.y * Math.cos(wave * 0.83 + frame.phase),
    z: frame.target.z + loosen * frame.drift.z * Math.sin(wave * 0.71 + frame.phase * 1.3),
  };
}

function frameLift(frame, time, size) {
  const rise = ramp(time, frame.delay, frame.delay + 1.75);
  const settle = 1 - easeOutBack(rise);
  const hover = Math.sin(time * 1.06 + frame.phase) * size * 0.007 * ramp(time, 3.6, 4.8);
  return settle * frame.lift * size + hover;
}

function pulseStates(time, centerX, centerY, size) {
  return pulseSpecs
    .map(spec => {
      const age = time - spec.at;
      if (age < 0 || age >= spec.duration) return null;
      const progress = clamp01(age / spec.duration);
      const expand = easeOutCubic(progress);
      const appear = ramp(age, 0, 0.14);
      return {
        x: centerX,
        y: centerY + size * (0.38 - 0.46 * expand),
        radius: size * (0.08 + 0.82 * expand),
        strength: spec.strength,
        alpha: appear * (1 - progress) ** 1.35 * spec.strength,
        force: appear * (1 - progress) ** 0.72 * spec.strength,
        progress,
        rotation: -0.04 + progress * 0.08,
      };
    })
    .filter(Boolean);
}

function deflectPoint(point, pulses, size) {
  let shiftX = 0;
  let shiftY = 0;
  let energy = 0;
  const bandWidth = size * 0.052;
  for (const pulse of pulses) {
    const deltaX = point.x - pulse.x;
    const deltaY = point.y - pulse.y;
    const distance = Math.hypot(deltaX, deltaY) || 1;
    const offset = distance - pulse.radius;
    const influence = Math.exp(-(offset * offset) / (2 * bandWidth * bandWidth)) * pulse.force;
    if (influence <= 0.003) continue;
    const directionX = deltaX / distance;
    const directionY = deltaY / distance;
    const displacement = influence * size * 0.052;
    shiftX += directionX * displacement * 0.65;
    shiftY += (directionY * 0.72 - 0.34) * displacement;
    energy += influence;
  }
  return {
    x: point.x + shiftX,
    y: point.y + shiftY,
    z: point.z,
    scale: point.scale,
    energy: Math.min(1, energy),
  };
}

function projectedLocalPoint(localPoint, rotation, offsetY, centerX, centerY, size, pulses) {
  const rotated = rotate3D(localPoint, rotation);
  rotated.y += offsetY;
  const projected = project3D(rotated, centerX, centerY, size);
  return deflectPoint(projected, pulses, size);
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

function drawFrame(ctx, frame, time, centerX, centerY, size, pulses) {
  const visibility = ramp(time, frame.delay, frame.delay + 0.45);
  if (visibility <= 0.001) return;
  const rotation = frameRotation(frame, time);
  const offsetY = frameLift(frame, time, size);
  const localVertices = triangleVertices(frame.radius * size, true);
  const projectedVertices = localVertices.map(localPoint =>
    projectedLocalPoint(localPoint, rotation, offsetY, centerX, centerY, size, pulses),
  );
  const meanEnergy = projectedVertices.reduce((sum, point) => sum + point.energy, 0) / 3;
  const baseAlpha = visibility * frame.opacity * (0.78 + meanEnergy * 0.38);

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
      const points = [];
      for (let step = 0; step <= 6; step += 1) {
        const progress = mix(start, end, step / 6);
        points.push(
          projectedLocalPoint(
            {
              x: mix(from.x, to.x, progress),
              y: mix(from.y, to.y, progress),
              z: 0,
            },
            rotation,
            offsetY,
            centerX,
            centerY,
            size,
            pulses,
          ),
        );
      }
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
        pulses,
      );
      const second = projectedLocalPoint(
        { x: center.x - normalX * halfLength, y: center.y - normalY * halfLength, z: 0 },
        rotation,
        offsetY,
        centerX,
        centerY,
        size,
        pulses,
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

  projectedVertices.forEach((vertex, index) => {
    const boost = frame.outer ? 1 : 0.55;
    drawNode(
      ctx,
      vertex,
      size,
      baseAlpha * (frame.outer ? 1.05 : 0.72),
      clamp01(vertex.energy * boost + (frame.outer ? 0.08 : 0)),
    );
  });
}

function drawPulse(ctx, pulse, size) {
  if (pulse.alpha <= 0.002) return;
  const echoVertices = triangleVertices(
    pulse.radius * 0.93,
    true,
    pulse.rotation + 0.018,
  ).map(point => ({
    x: pulse.x + point.x,
    y: pulse.y + point.y,
  }));
  const localVertices = triangleVertices(pulse.radius, true, pulse.rotation);
  const vertices = localVertices.map(point => ({
    x: pulse.x + point.x,
    y: pulse.y + point.y,
  }));
  ctx.save();
  ctx.beginPath();
  traceBrokenTriangle(ctx, echoVertices, 0.055, 0.055);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#a9c0ff';
  ctx.globalAlpha = pulse.alpha * 0.46;
  ctx.lineWidth = Math.max(0.85, size * 0.0017);
  ctx.stroke();
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  traceBrokenTriangle(ctx, vertices, 0.048, 0.045);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#9db4ff';
  ctx.globalAlpha = pulse.alpha * 0.28;
  ctx.lineWidth = Math.max(5, size * 0.013);
  ctx.stroke();
  ctx.strokeStyle = '#e6eeff';
  ctx.globalAlpha = Math.min(1, pulse.alpha);
  ctx.lineWidth = Math.max(1, size * 0.0026);
  ctx.stroke();
  ctx.restore();
  for (const vertex of vertices) {
    drawNode(ctx, vertex, size, pulse.alpha * 0.7, pulse.alpha * 0.5);
  }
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

function outerFramePoint(localPoint, time, centerX, centerY, size, pulses) {
  const frame = frames[0];
  const rotation = frameRotation(frame, time);
  const offsetY = frameLift(frame, time, size);
  return projectedLocalPoint(localPoint, rotation, offsetY, centerX, centerY, size, pulses);
}

function shardState(shard, time, startPoint, centerX, centerY, size, pulses, outerVertices) {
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
    outerVertices[shard.arm],
    time,
    centerX,
    centerY,
    size,
    pulses,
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

function drawShards(ctx, time, centerX, centerY, size, pulses) {
  const outerVertices = triangleVertices(frames[0].radius * size, true);
  const startPoints = shards.map(shard => {
    const from = outerVertices[shard.arm];
    const to = outerVertices[(shard.arm + 1) % 3];
    return outerFramePoint(
      {
        x: mix(from.x, to.x, shard.startMix),
        y: mix(from.y, to.y, shard.startMix),
        z: 0,
      },
      shard.release,
      centerX,
      centerY,
      size,
      pulseStates(shard.release, centerX, centerY, size),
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
      pulses,
      outerVertices,
    );
    const previous = shardState(
      shard,
      time - 0.055,
      startPoints[index],
      centerX,
      centerY,
      size,
      pulses,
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
    const vertices = triangleVertices(size * shard.pointSize, true).map(localPoint => {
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

export function drawEngraving(ctx, time, width, height, size) {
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
  const pulses = pulseStates(time, centerX, centerY, size);
  for (const frame of [...frames].reverse()) {
    drawFrame(ctx, frame, time, centerX, centerY, size, pulses);
  }
  for (const pulse of pulses) {
    drawPulse(ctx, pulse, size);
  }
  drawShards(ctx, time, centerX, centerY, size, pulses);
}
