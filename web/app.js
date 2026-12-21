import * as THREE from './vendor/three.module.min.js';

const ALERT_DEFINITIONS = [
  { key: 'power', name: '电源' },
  { key: 'weapons', name: '武器' },
  { key: 'engines', name: '推进' },
  { key: 'shields', name: '护盾' },
  { key: 'coolers', name: '冷却' },
  { key: 'quantum', name: '量子' },
  { key: 'radar', name: '雷达' },
  { key: 'proximity', name: '近距' },
  { key: 'hit', name: '命中' },
  { key: 'missile', name: '导弹' },
];

const POWER_DEFINITIONS = [
  { key: 'powerplants', label: '总电源', group: 'primary', initial: true },
  { key: 'shield_generators', label: '护盾', group: 'primary', initial: true },
  { key: 'engines', label: '引擎', group: 'primary', initial: true },
  { key: 'weapons', label: '武器', group: 'primary', initial: true },
  { key: 'coolers', label: '冷却', group: 'secondary', initial: false },
  { key: 'life_support', label: '生保', group: 'secondary', initial: true },
  { key: 'gravity_generators', label: '重力', group: 'secondary', initial: true },
  { key: 'sensors', label: '传感器', group: 'secondary', initial: true },
  { key: 'shield_emitters', label: '发射器', group: 'secondary', initial: true },
];

const CONTROL_VALUE_IDS = {
  gear: 'gear-value',
  doors: 'door-value',
  lights: 'lights-value',
  coupled: 'coupled-value',
  cruise: 'cruise-value',
  missile: 'missile-value',
  extraction: 'extraction-value',
  atc: 'atc-value',
};

const INITIAL_CONTROLS = {
  gear: true,
  doors: false,
  lights: true,
  coupled: true,
  cruise: false,
  missile: false,
  extraction: false,
};

const dashboardState = {
  damaged: false,
  controls: { ...INITIAL_CONTROLS },
  powers: Object.fromEntries(
    POWER_DEFINITIONS.map(({ key, initial }) => [key, initial]),
  ),
  hydrogenFuel: 0.99,
  quantumFuel: 1,
  atcState: 'idle',
  controlTimers: new Map(),
  quantumPhase: 'idle',
  quantumProgress: 0,
  quantumFrame: null,
};

const SHIELD_EXPONENT = 4.2;
const SHIELD_OUTER_RADIUS = 1.72;
const SHIELD_INNER_RADIUS = 1.48;
const SHIELD_DEPTH = 1.04;
const SHIELD_SIDE_BULGE = 0.1;
const SHIELD_CORNER_RADIUS = 0.028;
const SHIELD_CORNER_STEPS = 4;
const SHIELD_MAX_SPAN = 70;
const SHIELD_MAX_PITCH = 0.62;
const SHIELD_MAX_ROLL = 0.46;
const SHIELD_SEGMENTS = [
  { key: 'front', angle: 90 },
  { key: 'back', angle: -90 },
  { key: 'left', angle: 180 },
  { key: 'right', angle: 0 },
];

const state = {
  front: 1,
  right: 1,
  back: 1,
  left: 1,
  hull: 1,
};
const HEALTH_KEYS = ['front', 'right', 'back', 'left', 'hull'];
const healthDisplayState = { ...state };
let healthTargetState = { ...state };
let healthTweenFrame = null;
const valuePulses = new WeakMap();
const shieldHealthLabels = new Map();
let hullHealthLabel = null;
let hullBarFill = null;

const HEALTH_LABEL_LAYOUT = {
  front: { title: '前方', position: [0, 2.2, 0.62] },
  back: { title: '后方', position: [0, -2.2, 0.62] },
  left: { title: '左侧', position: [-2.4, 0, 0.62] },
  right: { title: '右侧', position: [2.4, 0, 0.62] },
};
const HULL_BAR_WIDTH = 1.95;
const HULL_BAR_HEIGHT = 0.085;

const shieldDynamics = {
  pitch: 0,
  lateral: 0,
};

const shieldSegments = new Map();
let manualDynamicsLoop = false;
let shieldRenderer = null;
let shieldScene = null;
let shieldCamera = null;
let shipGroup = null;
let shieldRenderPending = false;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const pressedKeys = new Set();
const manualDynamics = {
  pitch: 0,
  lateral: 0,
  targetPitch: 0,
  targetLateral: 0,
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function superellipsePoint(angleDegrees, radius) {
  const radians = angleDegrees * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const power = 2 / SHIELD_EXPONENT;
  const sideWeight = Math.pow(Math.abs(Math.cos(radians * 2)), 2.2);
  const shapedRadius = radius * (1 + SHIELD_SIDE_BULGE * sideWeight);
  return [
    shapedRadius * Math.sign(cosine) * Math.pow(Math.abs(cosine), power),
    shapedRadius * Math.sign(sine) * Math.pow(Math.abs(sine), power),
  ];
}

function shieldColor(ratio) {
  const value = Math.max(0, Math.min(1, ratio));
  const hue = value >= 0.58
    ? 46 + (value - 0.58) / 0.42 * 90
    : 46 * value / 0.58;
  const saturation = 82 + (1 - value) * 10;
  const lightness = 61 - (1 - value) * 4;
  return `hsl(${hue.toFixed(1)}, ${saturation.toFixed(1)}%, ${lightness.toFixed(1)}%)`;
}

function shieldGlassState(ratio) {
  const value = clamp(ratio, 0, 1);
  const yellow = [1, 0.76, 0.12];
  const red = [1, 0.16, 0.2];
  let color;

  if (value >= 0.6) {
    const mix = (1 - value) / 0.4;
    color = [
      1,
      1 - (1 - yellow[1]) * mix,
      1 - (1 - yellow[2]) * mix,
    ];
  } else {
    const mix = value / 0.6;
    color = red.map((channel, index) => (
      channel + (yellow[index] - channel) * mix
    ));
  }

  const damage = 1 - value;
  const visibility = Math.pow(damage, 1.15);
  return {
    color,
    bodyOpacity: 0.012 + visibility * 0.02,
    layerOpacity: 1 + visibility * 0.28,
  };
}

function createStudioEnvironment(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x010102);
  const panelGeometry = new THREE.PlaneGeometry(1, 1);
  const panels = [
    { rgb: [12, 12, 12], position: [-4.4, 2, 5], scale: [0.26, 4.5, 1] },
    { rgb: [10, 10, 10], position: [0, 5, 4], scale: [5, 0.12, 1] },
    { rgb: [7, 7, 7], position: [4.6, 0.5, 4.3], scale: [0.18, 3.5, 1] },
    { rgb: [1.2, 1.2, 1.2], position: [-1, 1, 6], scale: [3.2, 3, 1] },
  ];
  panels.forEach(({ rgb, position, scale }) => {
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(...rgb),
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(panelGeometry, material);
    mesh.position.set(...position);
    mesh.scale.set(...scale);
    mesh.lookAt(0, 0, 0);
    envScene.add(mesh);
  });
  const target = pmrem.fromScene(envScene, 0.02);
  panelGeometry.dispose();
  envScene.traverse((object) => {
    if (object.material) object.material.dispose();
  });
  pmrem.dispose();
  return target.texture;
}

function sampleShieldFrame(angle, radius) {
  const [x, y] = superellipsePoint(angle, radius);
  const epsilon = 0.12;
  const [beforeX, beforeY] = superellipsePoint(angle - epsilon, radius);
  const [afterX, afterY] = superellipsePoint(angle + epsilon, radius);
  let tangentX = afterX - beforeX;
  let tangentY = afterY - beforeY;
  const tangentLength = Math.hypot(tangentX, tangentY) || 1;
  tangentX /= tangentLength;
  tangentY /= tangentLength;
  return {
    x,
    y,
    normalX: tangentY,
    normalY: -tangentX,
  };
}

function createWallProfile(halfWidth, halfDepth, radius) {
  const profile = [];
  const addPoint = (radialOffset, zOffset) => {
    profile.push([radialOffset, zOffset]);
  };
  const addCorner = (centerX, centerZ, startAngle) => {
    for (let index = 0; index <= SHIELD_CORNER_STEPS; index += 1) {
      const angle = startAngle + index / SHIELD_CORNER_STEPS * Math.PI / 2;
      addPoint(
        centerX + radius * Math.cos(angle),
        centerZ + radius * Math.sin(angle),
      );
    }
  };

  addPoint(halfWidth, -halfDepth + radius);
  addPoint(halfWidth, halfDepth - radius);
  addCorner(halfWidth - radius, halfDepth - radius, 0);
  addPoint(-halfWidth + radius, halfDepth);
  addCorner(-halfWidth + radius, halfDepth - radius, Math.PI / 2);
  addPoint(-halfWidth, halfDepth - radius);
  addPoint(-halfWidth, -halfDepth + radius);
  addCorner(-halfWidth + radius, -halfDepth + radius, Math.PI);
  addPoint(-halfWidth + radius, -halfDepth);
  addCorner(halfWidth - radius, -halfDepth + radius, Math.PI * 1.5);
  return profile;
}

function sampleSegmentLayout(angle, ratio) {
  const span = SHIELD_MAX_SPAN * clamp(ratio, 0, 1);
  if (span < 1) return null;

  const centerRadius = (SHIELD_OUTER_RADIUS + SHIELD_INNER_RADIUS) / 2;
  const halfWidth = (SHIELD_OUTER_RADIUS - SHIELD_INNER_RADIUS) / 2;
  const halfDepth = SHIELD_DEPTH / 2;
  const cornerRadius = Math.min(
    SHIELD_CORNER_RADIUS,
    halfWidth * 0.45,
    halfDepth * 0.45,
  );
  const profile = createWallProfile(halfWidth, halfDepth, cornerRadius);
  const startAngle = angle - span / 2;
  const steps = Math.max(4, Math.ceil(span / 2.2));
  const frames = [];

  for (let step = 0; step <= steps; step += 1) {
    const progress = step / steps;
    frames.push({
      progress,
      ...sampleShieldFrame(startAngle + span * progress, centerRadius),
    });
  }

  return {
    frames,
    profile,
    halfWidth,
    halfDepth,
    cornerRadius,
    steps,
  };
}

function createSurfaceGeometry(layout) {
  const {
    frames,
    profile,
  } = layout;
  const profileLength = profile.length;
  const positions = [];
  const uvs = [];
  const indices = [];
  const ringStarts = [];

  frames.forEach((frame) => {
    ringStarts.push(positions.length / 3);
    profile.forEach(([radialOffset, zOffset], index) => {
      positions.push(
        frame.x + frame.normalX * radialOffset,
        frame.y + frame.normalY * radialOffset,
        zOffset,
      );
      uvs.push(frame.progress, index / profileLength);
    });
  });

  for (let ring = 0; ring < ringStarts.length - 1; ring += 1) {
    const currentStart = ringStarts[ring];
    const nextStart = ringStarts[ring + 1];
    for (let index = 0; index < profileLength; index += 1) {
      const next = (index + 1) % profileLength;
      indices.push(
        currentStart + index,
        nextStart + index,
        currentStart + next,
        currentStart + next,
        nextStart + index,
        nextStart + next,
      );
    }
  }

  const addEndCap = (ringStart, frame, progress, reverse) => {
    const centerIndex = positions.length / 3;
    positions.push(frame.x, frame.y, 0);
    uvs.push(progress, 0.5);
    const capStart = positions.length / 3;
    for (let index = 0; index < profileLength; index += 1) {
      const source = (ringStart + index) * 3;
      positions.push(
        positions[source],
        positions[source + 1],
        positions[source + 2],
      );
      uvs.push(progress, index / profileLength);
    }
    for (let index = 0; index < profileLength; index += 1) {
      const next = (index + 1) % profileLength;
      if (reverse) {
        indices.push(centerIndex, capStart + next, capStart + index);
      } else {
        indices.push(centerIndex, capStart + index, capStart + next);
      }
    }
  };

  addEndCap(ringStarts[0], frames[0], 0, false);
  const lastRingStart = ringStarts[ringStarts.length - 1];
  addEndCap(
    lastRingStart,
    frames[frames.length - 1],
    1,
    true,
  );

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingBox();
  geometry.computeVertexNormals();
  return geometry;
}

function createSegmentsGeometry(angle, ratio) {
  const layout = sampleSegmentLayout(angle, ratio);
  if (!layout) return null;
  return {
    surface: createSurfaceGeometry(layout),
  };
}

function createShieldSegment(segment) {
  const root = new THREE.Group();
  const bodyMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.03,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.02,
    specularIntensity: 1,
    specularColor: new THREE.Color(0xffffff),
    ior: 1.46,
    transparent: true,
    opacity: 0.012,
    envMapIntensity: 7,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const reflectionMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uHalfDepth: { value: SHIELD_DEPTH / 2 },
      uTintColor: { value: new THREE.Color(0xffffff) },
      uTintOpacity: { value: 1 },
    },
    vertexShader: `
      uniform float uHalfDepth;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPosition;
      varying float vWallDepth;

      void main() {
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldPosition = worldPosition.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vWallDepth = clamp(position.z / uHalfDepth, -1.0, 1.0);
        gl_Position = projectionMatrix * viewMatrix * worldPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 uTintColor;
      uniform float uTintOpacity;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPosition;
      varying float vWallDepth;

      void main() {
        vec3 normal = normalize(vWorldNormal);
        vec3 viewDirection = normalize(cameraPosition - vWorldPosition);
        if (dot(normal, viewDirection) < 0.0) {
          normal = -normal;
        }
        float facing = clamp(dot(normal, viewDirection), 0.0, 1.0);
        float fresnel = pow(1.0 - facing, 3.0);
        vec3 reflected = reflect(-viewDirection, normal);
        float softbox = pow(
          max(dot(reflected, normalize(vec3(0.05, 0.32, 0.946))), 0.0),
          10.0
        );
        float key = pow(
          max(dot(reflected, normalize(vec3(-0.18, -0.12, 0.976))), 0.0),
          46.0
        );
        float rim = pow(
          max(dot(reflected, normalize(vec3(-0.48, -0.26, 0.84))), 0.0),
          20.0
        );
        float strip = pow(
          max(dot(reflected, normalize(vec3(0.24, 0.02, 0.97))), 0.0),
          96.0
        );
        float rightStrip = pow(
          max(dot(reflected, normalize(vec3(0.55, -0.32, 0.77))), 0.0),
          60.0
        );
        float overhead = pow(
          max(dot(reflected, normalize(vec3(-0.1, 0.82, -0.56))), 0.0),
          9.0
        );
        float backStrip = pow(
          max(dot(reflected, normalize(vec3(0.55, 0.45, -0.7))), 0.0),
          34.0
        );
        float wallGradient = smoothstep(-0.94, 0.98, vWallDepth);
        float topLip = smoothstep(0.86, 0.99, vWallDepth);
        float innerLayer = exp(-pow((vWallDepth - 0.16) * 7.0, 2.0));
        float alpha = clamp(
          (
            fresnel * 0.12
              + softbox * 0.02
              + key * 0.46
              + rim * 0.18
              + strip * 0.62
              + rightStrip * 0.34
              + overhead * 0.09
              + backStrip * 0.24
              + wallGradient * 0.1
              + topLip * 0.22
              + innerLayer * 0.028
          ) * uTintOpacity,
          0.0,
          0.9
        );
        gl_FragColor = vec4(uTintColor, alpha);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    blending: THREE.NormalBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const body = new THREE.Mesh(new THREE.BufferGeometry(), bodyMaterial);
  const reflection = new THREE.Mesh(new THREE.BufferGeometry(), reflectionMaterial);
  body.renderOrder = 1;
  reflection.renderOrder = 2;
  root.add(body, reflection);

  shipGroup.add(root);
  shieldSegments.set(segment.key, {
    ...segment,
    root,
    body,
    reflection,
    ratio: null,
  });
}

function disposeSegmentGeometry(segment) {
  segment.body.geometry.dispose();
}

function updateShieldSegment(key, ratio) {
  const segment = shieldSegments.get(key);
  if (!segment) return;
  const boundedRatio = clamp(ratio, 0, 1);
  if (segment.ratio === boundedRatio) return;
  disposeSegmentGeometry(segment);
  segment.ratio = boundedRatio;

  const geometries = createSegmentsGeometry(segment.angle, boundedRatio);
  if (!geometries) {
    segment.root.visible = false;
    return;
  }

  segment.root.visible = true;
  segment.body.geometry = geometries.surface;
  segment.reflection.geometry = geometries.surface;
  const glass = shieldGlassState(boundedRatio);
  segment.body.material.color.setRGB(
    glass.color[0],
    glass.color[1],
    glass.color[2],
    THREE.SRGBColorSpace,
  );
  segment.body.material.opacity = glass.bodyOpacity;
  segment.reflection.material.uniforms.uTintColor.value.setRGB(
    glass.color[0],
    glass.color[1],
    glass.color[2],
    THREE.SRGBColorSpace,
  );
  segment.reflection.material.uniforms.uTintOpacity.value = glass.layerOpacity;
  requestShieldRender();
}

function drawCanvasLabel(mesh, text, force = false) {
  const {
    canvas,
    context,
    texture,
    font,
    drawColor,
    glow,
    lastText,
  } = mesh.userData;
  if (!force && lastText === text) return;

  const { width, height } = canvas;
  const x = width / 2;
  const y = height / 2 + height * 0.02;
  context.clearRect(0, 0, width, height);
  context.font = font;
  context.textAlign = 'center';
  context.textBaseline = 'middle';

  if (glow > 0) {
    context.shadowColor = 'rgba(255, 255, 255, 0.62)';
    context.shadowBlur = glow;
    context.fillStyle = drawColor;
    context.fillText(text, x, y);
  }
  context.shadowColor = 'transparent';
  context.shadowBlur = 0;
  context.fillStyle = drawColor;
  context.fillText(text, x, y);

  texture.needsUpdate = true;
  mesh.userData.lastText = text;
}

function createCanvasLabelMesh({
  text,
  font,
  drawColor = '#ffffff',
  planeWidth,
  planeHeight,
  canvasWidth,
  canvasHeight,
  glow = 0,
  renderOrder = 10,
}) {
  const canvas = document.createElement('canvas');
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  const context = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;

  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    color: 0xffffff,
  });
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(planeWidth, planeHeight),
    material,
  );
  mesh.renderOrder = renderOrder;
  mesh.userData = {
    canvas,
    context,
    texture,
    font,
    drawColor,
    glow,
    lastText: null,
  };
  drawCanvasLabel(mesh, text);
  return mesh;
}

function createDirectionTitle(title) {
  return createCanvasLabelMesh({
    text: title,
    font: '600 72px "Noto Sans SC", sans-serif',
    drawColor: '#8fa7b3',
    planeWidth: 0.86,
    planeHeight: 0.23,
    canvasWidth: 384,
    canvasHeight: 112,
    renderOrder: 10,
  });
}

function createDirectionValue(value) {
  return createCanvasLabelMesh({
    text: value,
    font: '700 150px "IBM Plex Mono", monospace',
    planeWidth: 1.25,
    planeHeight: 0.55,
    canvasWidth: 512,
    canvasHeight: 224,
    glow: 24,
    renderOrder: 11,
  });
}

function createShieldHealthLabels() {
  Object.entries(HEALTH_LABEL_LAYOUT).forEach(([key, layout]) => {
    const group = new THREE.Group();
    group.position.set(...layout.position);
    const title = createDirectionTitle(layout.title);
    title.position.set(0, 0.18, 0);
    const value = createDirectionValue('100%');
    value.position.set(0, -0.08, 0.002);
    group.add(title, value);
    shipGroup.add(group);
    shieldHealthLabels.set(key, { group, title, value });
  });

  const hullGroup = new THREE.Group();
  hullGroup.position.set(0, 0, 0.62);
  const hullTitle = createCanvasLabelMesh({
    text: '船体',
    font: '600 72px "Noto Sans SC", sans-serif',
    drawColor: '#8fa7b3',
    planeWidth: 0.86,
    planeHeight: 0.23,
    canvasWidth: 384,
    canvasHeight: 112,
    renderOrder: 10,
  });
  hullTitle.position.set(0, 0.35, 0);
  const hullValue = createCanvasLabelMesh({
    text: '100%',
    font: '700 210px "IBM Plex Mono", monospace',
    planeWidth: 1.62,
    planeHeight: 0.71,
    canvasWidth: 640,
    canvasHeight: 280,
    glow: 30,
    renderOrder: 11,
  });
  hullValue.position.set(0, 0.02, 0.002);

  const barGroup = new THREE.Group();
  barGroup.position.set(0, -0.37, 0);
  const background = new THREE.Mesh(
    new THREE.PlaneGeometry(HULL_BAR_WIDTH, HULL_BAR_HEIGHT),
    new THREE.MeshBasicMaterial({
      color: 0x1b2c38,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  background.renderOrder = 8;
  const fillGeometry = new THREE.PlaneGeometry(1, 1);
  fillGeometry.translate(0.5, 0, 0);
  hullBarFill = new THREE.Mesh(
    fillGeometry,
    new THREE.MeshBasicMaterial({
      color: 0x5de5ab,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  hullBarFill.position.set(-HULL_BAR_WIDTH / 2, 0, 0.002);
  hullBarFill.scale.set(HULL_BAR_WIDTH, HULL_BAR_HEIGHT, 1);
  hullBarFill.renderOrder = 9;
  barGroup.add(background, hullBarFill);

  hullGroup.add(hullTitle, hullValue, barGroup);
  shipGroup.add(hullGroup);
  hullHealthLabel = { group: hullGroup, title: hullTitle, value: hullValue };
  document.querySelector('.shield-visual')?.classList.add('scene-labels-ready');
}

function refreshSceneLabelFonts() {
  shieldHealthLabels.forEach(({ title, value }) => {
    drawCanvasLabel(title, title.userData.lastText, true);
    drawCanvasLabel(value, value.userData.lastText, true);
  });
  if (hullHealthLabel) {
    drawCanvasLabel(
      hullHealthLabel.title,
      hullHealthLabel.title.userData.lastText,
      true,
    );
    drawCanvasLabel(
      hullHealthLabel.value,
      hullHealthLabel.value.userData.lastText,
      true,
    );
  }
  requestShieldRender();
}

function updateSceneHealthLabels(ratios, pulses = {}) {
  if (!shieldHealthLabels.size || !hullHealthLabel) return;
  shieldHealthLabels.forEach(({ value }, key) => {
    const ratio = clamp(ratios[key], 0, 1);
    drawCanvasLabel(value, `${Math.round(ratio * 100)}%`);
    value.material.color.set(shieldColor(ratio));
    const pulse = pulses[key];
    value.scale.setScalar(
      1 + (pulse ? pulse.amount * (pulse.damaging ? 0.065 : 0.04) : 0),
    );
  });

  const hullRatio = clamp(ratios.hull, 0, 1);
  const hullPulse = pulses.hull;
  hullHealthLabel.value.material.color.set(shieldColor(hullRatio));
  drawCanvasLabel(
    hullHealthLabel.value,
    `${Math.round(hullRatio * 100)}%`,
  );
  hullHealthLabel.value.scale.setScalar(
    1 + (hullPulse ? hullPulse.amount * (hullPulse.damaging ? 0.055 : 0.035) : 0),
  );
  hullBarFill.scale.x = HULL_BAR_WIDTH * hullRatio;
  hullBarFill.material.color.set(shieldColor(hullRatio));
}

function createShieldScene() {
  const canvas = document.querySelector('#shield-canvas');
  if (!canvas) return;
  try {
    shieldRenderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
  } catch (error) {
    console.warn('Unable to initialize WebGL shield renderer', error);
    return;
  }
  shieldRenderer.setClearColor(0x000000, 0);
  shieldRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  shieldRenderer.outputColorSpace = THREE.SRGBColorSpace;
  shieldRenderer.toneMapping = THREE.NoToneMapping;

  shieldScene = new THREE.Scene();
  shieldScene.environment = createStudioEnvironment(shieldRenderer);
  shieldCamera = new THREE.PerspectiveCamera(28.5, 1, 0.1, 50);
  shieldCamera.position.set(0, 0.88, 10.57);
  shieldCamera.lookAt(0, 0, 0);

  const keyLight = new THREE.DirectionalLight(0xffffff, 3.4);
  keyLight.position.set(-4, 4.5, 6);
  shieldScene.add(keyLight);
  const fillLight = new THREE.PointLight(0xffffff, 1.4, 14);
  fillLight.position.set(4.5, -1.5, 4.5);
  shieldScene.add(fillLight);
  const rimLight = new THREE.DirectionalLight(0xffffff, 2.2);
  rimLight.position.set(2, -4, 2.5);
  shieldScene.add(rimLight);
  const topLight = new THREE.DirectionalLight(0xffffff, 0.6);
  topLight.position.set(0, 0.4, 10);
  shieldScene.add(topLight);
  shieldScene.add(new THREE.AmbientLight(0xffffff, 0.08));

  shipGroup = new THREE.Group();
  shipGroup.rotation.order = 'YXZ';
  shieldScene.add(shipGroup);
  SHIELD_SEGMENTS.forEach(createShieldSegment);
  createShieldHealthLabels();
  if (document.fonts) {
    Promise.all([
      document.fonts.load('700 150px "IBM Plex Mono"'),
      document.fonts.load('700 210px "IBM Plex Mono"'),
      document.fonts.load('600 72px "Noto Sans SC"'),
    ])
      .catch(() => {})
      .finally(refreshSceneLabelFonts);
  }

  const host = document.querySelector('.shield-arcs');
  const resize = () => {
    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    shieldRenderer.setSize(width, height, false);
    shieldCamera.aspect = width / height;
    const halfFov = THREE.MathUtils.degToRad(shieldCamera.fov / 2);
    const widthFittedDistance =
      3.2 / (Math.tan(halfFov) * shieldCamera.aspect);
    const cameraDistance = Math.max(10.57, widthFittedDistance);
    const distanceScale = cameraDistance / 10.57;
    shieldCamera.position.set(0, 0.88 * distanceScale, cameraDistance);
    shieldCamera.lookAt(0, 0, 0);
    shieldCamera.updateProjectionMatrix();
    requestShieldRender();
  };
  resize();
  if (window.ResizeObserver) {
    new ResizeObserver(resize).observe(host);
  } else {
    window.addEventListener('resize', resize);
  }
  requestShieldRender();
}

function renderShieldFrame() {
  if (!shieldRenderer) return;
  shieldRenderPending = false;
  const targetPitch = -shieldDynamics.pitch * SHIELD_MAX_PITCH;
  const targetRoll = -shieldDynamics.lateral * SHIELD_MAX_ROLL;
  let needsAnotherFrame = false;
  if (shipGroup) {
    const blend = reduceMotion ? 1 : 0.18;
    shipGroup.rotation.x += (targetPitch - shipGroup.rotation.x) * blend;
    shipGroup.rotation.y += (targetRoll - shipGroup.rotation.y) * blend;
    needsAnotherFrame =
      Math.abs(targetPitch - shipGroup.rotation.x) > 0.001 ||
      Math.abs(targetRoll - shipGroup.rotation.y) > 0.001;
  }

  shieldRenderer.render(shieldScene, shieldCamera);
  if (needsAnotherFrame) requestShieldRender();
}

function requestShieldRender() {
  if (!shieldRenderer || shieldRenderPending) return;
  shieldRenderPending = true;
  requestAnimationFrame(renderShieldFrame);
}

function applyShieldDynamics({ pitch = 0, lateral = 0 } = {}) {
  shieldDynamics.pitch = clamp(pitch, -1, 1);
  shieldDynamics.lateral = clamp(lateral, -1, 1);
  requestShieldRender();
  updateDebugReadout();
}

function updateShieldDynamics(values = {}) {
  applyShieldDynamics(values);
}

function updateDebugReadout() {
  const debug = document.querySelector('#shield-debug');
  if (!debug) return;
  const pitch = shieldDynamics.pitch.toFixed(2);
  const lateral = shieldDynamics.lateral.toFixed(2);
  const pitchText = Number(pitch) > 0 ? `+${pitch}` : pitch;
  const lateralText = Number(lateral) > 0 ? `+${lateral}` : lateral;
  debug.textContent = `方向键：↑↓ 前后 · ←→ 横向  |  俯仰 ${pitchText}  横向 ${lateralText}`;
}

function updateManualTargets() {
  manualDynamics.targetPitch =
    (pressedKeys.has('ArrowUp') ? 1 : 0) - (pressedKeys.has('ArrowDown') ? 1 : 0);
  manualDynamics.targetLateral =
    (pressedKeys.has('ArrowRight') ? 1 : 0) - (pressedKeys.has('ArrowLeft') ? 1 : 0);
}

function runManualDynamics() {
  if (manualDynamicsLoop) return;
  manualDynamicsLoop = true;
  const step = () => {
    manualDynamics.pitch += (manualDynamics.targetPitch - manualDynamics.pitch) * 0.18;
    manualDynamics.lateral += (manualDynamics.targetLateral - manualDynamics.lateral) * 0.18;
    applyShieldDynamics({
      pitch: manualDynamics.pitch,
      lateral: manualDynamics.lateral,
    });
    const settled =
      pressedKeys.size === 0 &&
      Math.abs(manualDynamics.pitch) < 0.002 &&
      Math.abs(manualDynamics.lateral) < 0.002;
    if (settled) {
      manualDynamics.pitch = 0;
      manualDynamics.lateral = 0;
      applyShieldDynamics({ pitch: 0, lateral: 0 });
      manualDynamicsLoop = false;
      return;
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

const debugKeys = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

window.addEventListener('keydown', (event) => {
  if (!debugKeys.has(event.key)) return;
  event.preventDefault();
  pressedKeys.add(event.key);
  updateManualTargets();
  runManualDynamics();
});

window.addEventListener('keyup', (event) => {
  if (!debugKeys.has(event.key)) return;
  event.preventDefault();
  pressedKeys.delete(event.key);
  updateManualTargets();
  runManualDynamics();
});

window.addEventListener('blur', () => {
  pressedKeys.clear();
  updateManualTargets();
  runManualDynamics();
});

function renderShield(ratios = healthDisplayState) {
  SHIELD_SEGMENTS.forEach(({ key }) => {
    const ratio = clamp(ratios[key], 0, 1);
    const label = document.querySelector(`#${key}`);
    const color = shieldColor(ratio);
    updateShieldSegment(key, ratio);
    if (label) {
      label.textContent = `${Math.round(ratio * 100)}%`;
      label.style.color = color;
      label.style.textShadow = '0 0 12px currentColor';
    }
  });
}

function renderHealth(ratios = healthDisplayState, pulses = {}) {
  renderShield(ratios);
  const hullRatio = clamp(ratios.hull, 0, 1);
  const hullColor = shieldColor(hullRatio);
  const hullLabel = document.querySelector('#hull');
  const hullBar = document.querySelector('#hull-bar');
  hullLabel.textContent = `${Math.round(hullRatio * 100)}%`;
  hullLabel.style.color = hullColor;
  hullLabel.style.textShadow = '0 0 14px currentColor';
  hullBar.style.width = `${hullRatio * 100}%`;
  hullBar.style.background = hullColor;
  hullBar.style.boxShadow = `0 0 8px ${hullColor}`;
  updateSceneHealthLabels(ratios, pulses);
}

function pulseValue(element, delta) {
  if (!element || reduceMotion) return;
  const previous = valuePulses.get(element);
  if (previous) previous.cancel();
  const damaging = delta < 0;
  const peakScale = damaging ? 1.075 : 1.045;
  const peakBrightness = damaging ? 1.24 : 1.14;
  const animation = element.animate([
    { transform: 'scale(1)', filter: 'brightness(1)', offset: 0 },
    {
      transform: `scale(${peakScale})`,
      filter: `brightness(${peakBrightness})`,
      offset: 0.32,
    },
    { transform: 'scale(0.992)', filter: 'brightness(1)', offset: 0.68 },
    { transform: 'scale(1)', filter: 'brightness(1)', offset: 1 },
  ], {
    duration: damaging ? 520 : 380,
    easing: 'cubic-bezier(.2, .8, .2, 1)',
  });
  valuePulses.set(element, animation);
  animation.addEventListener('finish', () => {
    if (valuePulses.get(element) === animation) {
      valuePulses.delete(element);
    }
  });
}

function pulseHealthChanges(changedKeys) {
  if (shieldHealthLabels.size) return;
  changedKeys.forEach((key) => {
    const element = document.querySelector(`#${key}`);
    pulseValue(element, state[key] - healthDisplayState[key]);
  });
  const hullBar = document.querySelector('#hull-bar');
  if (hullBar && !reduceMotion) {
    hullBar.animate([
      { filter: 'brightness(1)' },
      { filter: 'brightness(1.35)' },
      { filter: 'brightness(1)' },
    ], { duration: 420, easing: 'ease-out' });
  }
}

function startHealthTween() {
  if (healthTweenFrame !== null) {
    cancelAnimationFrame(healthTweenFrame);
    healthTweenFrame = null;
  }
  const start = { ...healthDisplayState };
  const target = { ...state };
  const startedAt = performance.now();
  const duration = 520;

  const step = (now) => {
    const progress = clamp((now - startedAt) / duration, 0, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    HEALTH_KEYS.forEach((key) => {
      healthDisplayState[key] = start[key] + (target[key] - start[key]) * eased;
    });
    const pulses = {};
    const pulseAmount = Math.sin(Math.min(1, progress * 1.7) * Math.PI);
    HEALTH_KEYS.forEach((key) => {
      const delta = target[key] - start[key];
      if (Math.abs(delta) > 0.001 && pulseAmount > 0) {
        pulses[key] = {
          amount: pulseAmount,
          damaging: delta < 0,
        };
      }
    });
    renderHealth(healthDisplayState, pulses);
    if (progress < 1) {
      healthTweenFrame = requestAnimationFrame(step);
      return;
    }
    HEALTH_KEYS.forEach((key) => {
      healthDisplayState[key] = target[key];
    });
    healthTweenFrame = null;
    renderHealth(healthDisplayState);
  };

  healthTweenFrame = requestAnimationFrame(step);
}

function render() {
  const changedKeys = HEALTH_KEYS.filter(
    (key) => Math.abs(state[key] - healthTargetState[key]) > 0.001,
  );
  healthTargetState = { ...state };

  if (changedKeys.length && !reduceMotion) {
    pulseHealthChanges(changedKeys);
    startHealthTween();
    return;
  }

  if (healthTweenFrame !== null) {
    cancelAnimationFrame(healthTweenFrame);
    healthTweenFrame = null;
  }
  HEALTH_KEYS.forEach((key) => {
    healthDisplayState[key] = state[key];
  });
  renderHealth(healthDisplayState);
}

function getAlertStatuses() {
  const powerplants = dashboardState.powers.powerplants;
  const shieldMinimum = Math.min(
    state.front,
    state.right,
    state.back,
    state.left,
  );
  let shieldStatus = 'nominal';
  if (!dashboardState.powers.shield_generators || shieldMinimum < 0.58) {
    shieldStatus = 'major';
  } else if (shieldMinimum < 0.88) {
    shieldStatus = 'minor';
  }

  return {
    power: powerplants ? 'nominal' : 'major',
    weapons: dashboardState.powers.weapons
      ? (dashboardState.damaged ? 'major' : 'minor')
      : 'off',
    engines: dashboardState.powers.engines ? 'nominal' : 'off',
    shields: shieldStatus,
    coolers: dashboardState.powers.coolers ? 'nominal' : 'off',
    quantum: dashboardState.quantumPhase === 'idle' ? 'off' : 'nominal',
    radar: dashboardState.powers.sensors ? 'nominal' : 'off',
    proximity: 'major',
    hit: dashboardState.damaged ? 'major' : 'off',
    missile: dashboardState.controls.missile ? 'nominal' : 'off',
  };
}

function renderAlerts() {
  const grid = document.querySelector('#alert-grid');
  const statuses = getAlertStatuses();
  grid.innerHTML = ALERT_DEFINITIONS.map(({ key, name }) => (
    `<div class="annunciator ${statuses[key]}${statuses[key] === 'major' ? ' flashing' : ''}">` +
      '<span class="annunciator-dot"></span>' +
      `<span>${name}</span>` +
    '</div>'
  )).join('');

  const statusList = Object.values(statuses);
  const activeCount = statusList.filter((status) => (
    status === 'minor' || status === 'major'
  )).length;
  const summary = document.querySelector('#alert-summary');
  summary.textContent = activeCount ? `${activeCount} 项告警` : '全部正常';
  summary.classList.toggle('is-clear', activeCount === 0);
  summary.classList.toggle('is-major', statusList.includes('major'));
}

function initializePowerControls() {
  const primaryHost = document.querySelector('#power-primary');
  const secondaryHost = document.querySelector('#power-secondary');
  POWER_DEFINITIONS.forEach(({ key, label, group }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.power = key;
    button.className = group === 'primary' ? 'power-toggle' : 'power-mini';
    if (group === 'primary') {
      button.innerHTML =
        '<i class="slot-led"></i>' +
        `<span>${label}</span>` +
        '<b></b>';
      primaryHost.append(button);
    } else {
      button.innerHTML = `<i></i><span>${label}</span>`;
      secondaryHost.append(button);
    }
    button.addEventListener('click', () => {
      dashboardState.powers[key] = !dashboardState.powers[key];
      renderPower();
      renderAlerts();
    });
  });
}

function renderPower() {
  document.querySelectorAll('[data-power]').forEach((button) => {
    const enabled = dashboardState.powers[button.dataset.power];
    button.classList.toggle('is-on', enabled);
    const stateLabel = button.querySelector('b');
    if (stateLabel) stateLabel.textContent = enabled ? '开启' : '关闭';
  });
}

function getQuantumText() {
  if (dashboardState.quantumPhase === 'aligning') {
    return {
      state: '校准中',
      destination: '正在同步量子坐标',
      hint: '再次点击取消',
    };
  }
  if (dashboardState.quantumPhase === 'ready') {
    return {
      state: '就绪',
      destination: '量子跳跃准备完成',
      hint: '再次点击取消',
    };
  }
  return {
    state: '待机',
    destination: '未选择目的地',
    hint: '点击模拟',
  };
}

function renderQuantum() {
  const card = document.querySelector('#quantum-control');
  const text = getQuantumText();
  const progress = dashboardState.quantumPhase === 'ready'
    ? 1
    : dashboardState.quantumProgress;
  card.classList.toggle('is-aligning', dashboardState.quantumPhase === 'aligning');
  card.classList.toggle('is-ready', dashboardState.quantumPhase === 'ready');
  document.querySelector('#quantum-state').textContent = text.state;
  document.querySelector('#quantum-destination').textContent = text.destination;
  document.querySelector('.quantum-hint').textContent = text.hint;
  document.querySelector('#quantum-spool').textContent = `${Math.round(progress * 100)}%`;
  document.querySelector('#quantum-progress-bar').style.width = `${progress * 100}%`;
}

function cancelQuantumAlignment() {
  if (dashboardState.quantumFrame !== null) {
    cancelAnimationFrame(dashboardState.quantumFrame);
    dashboardState.quantumFrame = null;
  }
  dashboardState.quantumPhase = 'idle';
  dashboardState.quantumProgress = 0;
  renderQuantum();
  renderAlerts();
  updateTopMetrics();
}

function startQuantumAlignment() {
  dashboardState.quantumPhase = 'aligning';
  dashboardState.quantumProgress = 0;
  renderQuantum();
  renderAlerts();
  updateTopMetrics();
  const startedAt = performance.now();
  const duration = reduceMotion ? 20 : 2200;

  const step = (now) => {
    const progress = clamp((now - startedAt) / duration, 0, 1);
    dashboardState.quantumProgress = progress;
    renderQuantum();
    if (progress < 1) {
      dashboardState.quantumFrame = requestAnimationFrame(step);
      return;
    }
    dashboardState.quantumFrame = null;
    dashboardState.quantumPhase = 'ready';
    renderQuantum();
    renderAlerts();
    updateTopMetrics();
  };
  dashboardState.quantumFrame = requestAnimationFrame(step);
}

function getControlVisual(key) {
  const on = dashboardState.controls[key];
  if (key === 'gear') {
    return { active: on, label: on ? '已展开 · 已着陆' : '已收起 · 飞行' };
  }
  if (key === 'doors') {
    return { active: on, label: on ? '已打开 · 未锁定' : '已关闭 · 已锁定' };
  }
  if (key === 'lights') {
    return { active: on, label: on ? '已开启' : '已关闭' };
  }
  if (key === 'coupled') {
    return { active: on, label: on ? '已开启' : '已关闭' };
  }
  if (key === 'cruise') {
    return { active: on, label: on ? '已开启' : '已关闭' };
  }
  if (key === 'missile') {
    return { active: on, label: on ? '已开启' : '已关闭' };
  }
  if (key === 'extraction') {
    return { active: on, label: on ? '已开启' : '已关闭' };
  }
  return {
    active: dashboardState.atcState === 'responded',
    busy: dashboardState.atcState === 'sending',
    label: dashboardState.atcState === 'sending'
      ? '请求已发送…'
      : dashboardState.atcState === 'responded'
        ? '空管已响应'
        : '发送空管请求',
  };
}

function renderControls() {
  document.querySelectorAll('[data-control]').forEach((card) => {
    const key = card.dataset.control;
    const visual = getControlVisual(key);
    card.classList.toggle('is-active', Boolean(visual.active));
    card.classList.toggle('is-busy', Boolean(visual.busy));
    const label = document.querySelector(`#${CONTROL_VALUE_IDS[key]}`);
    if (label) label.textContent = visual.label;
  });
}

function scheduleControlFinish(key, callback, delay = 620) {
  const previous = dashboardState.controlTimers.get(key);
  if (previous) clearTimeout(previous);
  const timer = setTimeout(() => {
    dashboardState.controlTimers.delete(key);
    if (callback) callback();
    renderControls();
    renderAlerts();
    updateTopMetrics();
  }, reduceMotion ? 20 : delay);
  dashboardState.controlTimers.set(key, timer);
}

function handleControlAction(key) {
  if (key === 'atc') {
    if (dashboardState.atcState === 'sending') return;
    dashboardState.atcState = 'sending';
    renderControls();
    scheduleControlFinish('atc', () => {
      dashboardState.atcState = 'responded';
    }, 900);
    return;
  }

  if (key === 'gear' || key === 'doors') {
    const card = document.querySelector(`[data-control="${key}"]`);
    if (card.classList.contains('is-busy')) return;
    const busyLabel = key === 'gear'
      ? (dashboardState.controls.gear ? '收起中…' : '展开中…')
      : (dashboardState.controls.doors ? '关闭中…' : '打开中…');
    const label = document.querySelector(`#${CONTROL_VALUE_IDS[key]}`);
    card.classList.add('is-busy');
    label.textContent = busyLabel;
    dashboardState.controls[key] = !dashboardState.controls[key];
    scheduleControlFinish(key);
    return;
  }

  dashboardState.controls[key] = !dashboardState.controls[key];
  renderControls();
  renderAlerts();
  updateTopMetrics();
}

function renderFuels() {
  const hydrogen = clamp(dashboardState.hydrogenFuel, 0, 1);
  const quantum = clamp(dashboardState.quantumFuel, 0, 1);
  document.querySelector('#hydrogen-fuel-value').textContent = `${Math.round(hydrogen * 100)}%`;
  document.querySelector('#hydrogen-fuel-bar').style.width = `${hydrogen * 100}%`;
  document.querySelector('#quantum-fuel-value').textContent = `${Math.round(quantum * 100)}%`;
  document.querySelector('#quantum-fuel-bar').style.width = `${quantum * 100}%`;
}

function updateTopMetrics() {
  let operatorMode = '战斗模式';
  if (dashboardState.quantumPhase !== 'idle') {
    operatorMode = '量子模式';
  } else if (dashboardState.controls.missile) {
    operatorMode = '导弹模式';
  } else if (dashboardState.controls.cruise) {
    operatorMode = '巡航模式';
  }
  document.querySelector('#operator-mode').textContent = operatorMode;
  document.querySelector('#master-mode').textContent = 'SCM';
  document.querySelector('#speed').textContent = '184';
}

function renderDashboard() {
  renderAlerts();
  renderPower();
  renderQuantum();
  renderControls();
  renderFuels();
  updateTopMetrics();
}

function resetDemo() {
  state.front = 1;
  state.right = 1;
  state.back = 1;
  state.left = 1;
  state.hull = 1;
  dashboardState.damaged = false;
  dashboardState.controls = { ...INITIAL_CONTROLS };
  dashboardState.powers = Object.fromEntries(
    POWER_DEFINITIONS.map(({ key, initial }) => [key, initial]),
  );
  dashboardState.hydrogenFuel = 0.99;
  dashboardState.quantumFuel = 1;
  dashboardState.atcState = 'idle';
  dashboardState.controlTimers.forEach((timer) => clearTimeout(timer));
  dashboardState.controlTimers.clear();
  cancelQuantumAlignment();
  render();
  renderDashboard();
}

function simulateDamage() {
  state.front = 0.68;
  state.right = 0.42;
  state.hull = 0.8;
  dashboardState.damaged = true;
  dashboardState.hydrogenFuel = 0.93;
  dashboardState.quantumFuel = 0.84;
  render();
  renderDashboard();
}

function initializeDashboard() {
  initializePowerControls();
  document.querySelector('#quantum-control').addEventListener('click', () => {
    if (dashboardState.quantumPhase === 'idle') {
      startQuantumAlignment();
    } else {
      cancelQuantumAlignment();
    }
  });
  document.querySelectorAll('[data-control]').forEach((card) => {
    card.addEventListener('click', () => handleControlAction(card.dataset.control));
  });
  document.querySelector('#reset-demo').addEventListener('click', resetDemo);
  document.querySelector('#simulate-damage').addEventListener('click', simulateDamage);
  renderDashboard();
}

function updateClock() {
  document.querySelector('#clock').textContent =
    new Date().toLocaleTimeString('zh-CN', { hour12: false });
}

initializeDashboard();
createShieldScene();
render();
updateClock();
window.updateShieldDynamics = updateShieldDynamics;

setInterval(updateClock, 1000);
