import { createShipProjection } from './ship-projection.js';
import { setQuantumFlight } from './quantum-flight.js';
import * as presentation from './ship-presentation.js';
import { initializeScreenWake } from './screen-wake.js';
import * as THREE from './vendor/three.module.min.js';

let shipIdentityKnown = false;
let hasActorOccupancy = false;

function vehicleHasIdentity(vehicle) {
  return Boolean(
    vehicle?.class_name?.trim?.() ||
    vehicle?.manufacturer?.trim?.()
  );
}

const ALERT_DEFINITIONS = [
  { field: 'pwr', name: '电源' },
  { field: 'wpn', name: '武器' },
  { field: 'thr', name: '推进' },
  { field: 'shld', name: '护盾' },
  { field: 'cool', name: '冷却' },
  { field: 'qdrv', name: '量子' },
  { field: 'radr', name: '雷达' },
  { field: 'prox', name: '碰撞' },
  { field: 'hit', name: '受击' },
  { field: 'misl', name: '导弹' },
];

const POWER_DEFINITIONS = [
  { key: 'powerplants', label: '总电源', group: 'primary' },
  { key: 'shield_generators', label: '护盾', group: 'primary' },
  { key: 'engines', label: '引擎', group: 'primary' },
  { key: 'weapons', label: '武器', group: 'primary' },
  { key: 'coolers', label: '冷却', group: 'secondary', readonly: true },
  { key: 'life_support', label: '生保', group: 'secondary', readonly: true },
  { key: 'gravity_generators', label: '重力', group: 'secondary', readonly: true },
  { key: 'sensors', label: '传感器', group: 'secondary', readonly: true },
  { key: 'shield_emitters', label: '发射器', group: 'secondary', readonly: true },
];

const INITIAL_CONTROLS = {
  gear: false,
  doors: false,
  'door-lock': false,
  coupled: false,
  lights: false,
  'light-amp': false,
  cruise: false,
};

const INITIAL_FLIGHT = {
  speed: 184,
  radarAltitude: 24.8,
  verticalSpeed: 4.6,
  gLoad: 1.2,
  heading: 359,
};

const GEAR_DOOR_TRANSITION_TIMEOUT_MS = 15000;
const QUANTUM_PHASE_DURATIONS = {
  spooling: 5000,
  calibration: 7000,
  traveling: 3200,
  cooling: 5000,
};
const QUANTUM_ROUTE = {
  destination: '新巴贝奇',
  etaSeconds: 42,
  distanceMeters: 1840000,
};

const standaloneDemo = new URLSearchParams(location.search).get('demo') === '1';
let liveTelemetry = !standaloneDemo;
let transportState = {};
let transportMeta = {};
let transportStatus = { code: 'idle', error: null };
let telemetryRuntime = {
  source: { mode: 'idle', label: '未连接', connected: false },
  recording: { active: false },
  replay: { active: false },
  defaults: { record_directory: 'recordings', segment_mb: 64, mock_available: false },
  error: null,
};
let transportRevision = -1;
let renderedSourceMode = '';
let actionSource = null;
let telemetryEventSource = null;
let telemetryFeedback = '';
let telemetryFeedbackTimer = null;

const dashboardState = {
  damaged: false,
  controls: { ...INITIAL_CONTROLS },
  operatorMode: 'combat',
  powers: Object.fromEntries(
    POWER_DEFINITIONS.map(({ key }) => [key, false]),
  ),
  hydrogenFuel: 0.99,
  quantumFuel: 1,
  atcState: 'idle',
  controlTimers: new Map(),
  controlPending: new Map(),
  quantumThermalPhase: 'off',
  quantumActive: false,
  quantumThermalProgress: 0,
  quantumThermalStartedAt: 0,
  quantumCalibrationActive: false,
  quantumCalibrationProgress: 0,
  quantumCalibrationStartedAt: 0,
  quantumCooling: false,
  demoCoolingUntil: 0,
  quantumFrame: null,
  quantumRoute: { ...QUANTUM_ROUTE },
  telemetryAnnunciators: null,
  telemetryOperatorMode: 'COMBAT',
  telemetryVehicle: null,
  telemetryIntermediate: new Set(),
  flight: { ...INITIAL_FLIGHT },
};

const WALK_DEMO_CONTRACT = {
  title: '回收被窃取的数据',
  giver: 'Covalex 物流',
  objective: '将回收的货物运送至区域 18 的交货终端',
  completed: 3,
  total: 5,
  remainingSeconds: 754,
};

const WALK_EMOTES = [
  ['emote_greet', '打招呼'],
  ['emote_wave', '挥手'],
  ['emote_cheer', '欢呼'],
  ['emote_clap', '鼓掌'],
  ['emote_salute', '敬礼'],
  ['emote_bow', '鞠躬'],
  ['emote_dance', '跳舞'],
  ['emote_laugh', '大笑'],
  ['emote_agree', '同意'],
  ['emote_disagree', '不同意'],
  ['emote_attention', '立正'],
  ['emote_atease', '稍息'],
  ['emote_angry', '生气'],
  ['emote_bored', '无聊'],
  ['emote_cry', '哭泣'],
  ['emote_failure', '失败'],
  ['emote_flex', '秀肌肉'],
  ['emote_flirt', '调情'],
  ['emote_gasp', '惊讶'],
  ['emote_gloat', '得意'],
  ['emote_point', '指向'],
  ['emote_taunt', '嘲讽'],
  ['emote_threaten', '威胁'],
  ['emote_rude', '粗鲁'],
  ['emote_whistle', '吹口哨'],
  ['emote_burp', '打嗝'],
  ['emote_smell', '闻一闻'],
  ['emote_blah', '喋喋不休'],
  ['emote_chicken', '胆小鬼'],
  ['emote_launch', '起飞'],
  ['emote_come', '过来'],
  ['emote_wait', '等一下'],
  ['emote_sit', '坐下'],
  ['emote_sleep', '睡觉'],
];

const WALK_EMOTE_IDLE = `点击触发 · ${WALK_EMOTES.length} 项`;
const WALK_EMOTE_FEATURED_COUNT = 9;
const walkEmoteButtonTimers = new WeakMap();
let walkEmoteStatusTimer = null;

function initialWalkState() {
  return {
    occupancy: 'ship',
    manualView: null,
    view: 'ship',
    locomotion: 'ON_FOOT',
    seatName: '',
    playerName: 'LeozoeL',
    vitals: {
      health: 1,
      oxygen: 1,
      hunger: 0.92,
      thirst: 1,
      bodyTemperature: 36.5,
      heartRate: 61,
    },
    environment: {
      temperature: 21,
      gravity: 1,
      pressure: 1,
      radiation: 0,
      breathable: true,
    },
    location: {
      path: '尼克斯星系 / 尼克斯',
      name: '斯坦顿星门',
      english: 'STANTON GATEWAY',
    },
    jurisdiction: 'UEE',
    armisticeZone: false,
    uecBalance: 19329820,
    contract: { ...WALK_DEMO_CONTRACT },
    contractTracked: true,
    autoSuggestedView: 'ship',
  };
}

const walkState = initialWalkState();

const SHIELD_EXPONENT = 4.2;
const SHIELD_OUTER_RADIUS = 1.72;
const SHIELD_INNER_RADIUS = 1.48;
const SHIELD_DEPTH = 1.04;
const SHIELD_SIDE_BULGE = 0.1;
const SHIELD_CORNER_RADIUS = 0.028;
const SHIELD_CORNER_STEPS = 4;
const SHIELD_MAX_SPAN = 70;
const SHIELD_BASE_PITCH = 0.36;
const SHIELD_FORWARD_COMPENSATION = 0.24; // extra forward tilt in radians at full pitch
const SHIELD_MAX_ROLL = 0.24;
const SHIELD_MAX_TURN = Math.PI / 4;
const SHIELD_FULL_TURN_RATE = 45; // degrees per second
// Keep SDK face order: front, back, left, right.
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
const QUANTUM_SHIELD_DRAIN_MS = 7000;
let quantumShieldRaw = { front: 1, right: 1, back: 1, left: 1 };
let quantumShieldDrain = null;
let quantumShieldDrainTimer = null;

const shieldDynamics = {
  pitch: 0,
  lateral: 0,
  vibration: 0,
};

const shieldSegments = new Map();
let shieldRenderer = null;
let shieldScene = null;
let shieldCamera = null;
let shipGroup = null;
let shipProjection = null;
let shieldRenderPending = false;
let shieldWarmupPending = false;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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
  return value < 0.3 ? "#ff7980" : value < 0.6 ? "#ffb275" : (presentation.current().shieldText ?? "#e1e7ff");
}

function shieldGlassState(ratio) {
  const value = clamp(ratio, 0, 1);
  const yellow = [1, 0.76, 0.12];
  const red = [1, 0.16, 0.2];
  let color;

  if (value >= 0.6) {
    const mix = (1 - value) / 0.4;
    color = presentation.current().shield.map((channel, i) => channel + (yellow[i] - channel) * mix);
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
    layerOpacity: (presentation.current().shieldBrightness ?? 1) + visibility * 0.28,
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
  const strength = clamp(ratio, 0, 1);
  const span = SHIELD_MAX_SPAN * strength;
  if (span < 1) return null;

  const thickness = (1 - (1 - strength) ** 2) * (presentation.current().shieldThickness ?? 1);
  const centerRadius = (SHIELD_OUTER_RADIUS + SHIELD_INNER_RADIUS) / 2;
  const halfWidth = (SHIELD_OUTER_RADIUS - SHIELD_INNER_RADIUS) / 2 * thickness;
  const halfDepth = SHIELD_DEPTH / 2 * thickness;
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
    font: '500 135px Arial, sans-serif',
    planeWidth: 1.25,
    planeHeight: 0.55,
    canvasWidth: 512,
    canvasHeight: 224,
    glow: 0,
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
    planeWidth: 0.86,
    planeHeight: 0.23,
    canvasWidth: 384,
    canvasHeight: 112,
    renderOrder: 10,
  });
  hullTitle.position.set(0, 0.35, 0);
  const hullValue = createCanvasLabelMesh({
    text: '100%',
    font: '600 207px Arial, sans-serif',
    planeWidth: 1.62,
    planeHeight: 0.71,
    canvasWidth: 640,
    canvasHeight: 280,
    glow: 0,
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
  // One repeating alpha strip keeps segment spacing fixed as health changes.
  const strip = document.createElement('canvas');
  strip.width = 32;
  strip.height = 1;
  const brush = strip.getContext('2d');
  brush.fillStyle = 'white';
  brush.fillRect(0, 0, 27, 1);
  const segments = new THREE.CanvasTexture(strip);
  segments.wrapS = THREE.RepeatWrapping;
  barGroup.add(background, hullBarFill);

  hullGroup.add(hullTitle, hullValue, barGroup);
  shipGroup.add(hullGroup);
  hullHealthLabel = { group: hullGroup, title: hullTitle, value: hullValue, barGroup, segments };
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
  const caption = presentation.current().shieldCaption ?? '#a7b6d8';
  hullHealthLabel.title.material.color.set(caption);
  shieldHealthLabels.forEach(({ title, value }, key) => {
    title.material.color.set(caption);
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
  const theme = presentation.current();
  shipProjection.update(hullRatio, hullHealthLabel, theme);
  hullHealthLabel.barGroup.scale.y = theme.barScale ?? 1;
  const label = hullHealthLabel.value.userData;
  const font = `${theme.hullWeight ?? 600} 207px Arial, sans-serif`;
  if (label.font !== font) {
    label.font = font;
    label.lastText = null;
  }
  hullHealthLabel.value.material.color.set(shieldColor(hullRatio));
  drawCanvasLabel(
    hullHealthLabel.value,
    `${Math.round(hullRatio * 100)}%`,
  );
  hullHealthLabel.value.scale.setScalar(
    1 + (hullPulse ? hullPulse.amount * (hullPulse.damaging ? 0.055 : 0.035) : 0),
  );
  const mask = theme.hullSegments ? hullHealthLabel.segments : null;
  if (mask) mask.repeat.x = theme.hullSegments * hullRatio;
  if (hullBarFill.material.alphaMap !== mask) {
    hullBarFill.material.alphaMap = mask;
    hullBarFill.material.needsUpdate = true;
  }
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
  shieldRenderer.setPixelRatio(
    Math.min(3, Math.max(window.devicePixelRatio || 1, 2)),
  );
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
  shipProjection = createShipProjection(shipGroup, () => renderHealth());
  if (!liveTelemetry) shipProjection.select(presentation.demoVehicle);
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
    shieldRenderer.setPixelRatio(
      Math.min(3, Math.max(window.devicePixelRatio || 1, 2)),
    );
    shieldRenderer.setSize(width, height, false);
    shieldWarmupPending = true;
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

const impactFlashes = new Map();
const lastImpact = new Map();
const shieldImpactColor = new THREE.Color(0xfff5db);
const hullImpactColor = new THREE.Color(0xff3026);
let previousImpactSample = null;

function flashImpact(key) {
  if (reduceMotion || !shieldRenderer) return;
  const now = performance.now();
  if (now - (lastImpact.get(key) ?? -Infinity) < 360) return;
  lastImpact.set(key, now);
  impactFlashes.set(key, now);
  requestShieldRender();
}

// Tint only this draw. The health tween and theme can change the base colors
// between frames, even while a hit is fading out.
function drawImpactFrame(now) {
  const originals = [];
  const opacities = [];
  function tint(color, target, strength) {
    originals.push([color, color.clone()]);
    color.lerp(target, strength);
  }
  for (const [key, start] of impactFlashes) {
    const age = Math.max(0, now - start);
    if (age >= 230) {
      impactFlashes.delete(key);
      continue;
    }
    const strength = Math.min(1, age / 32) * Math.pow(1 - Math.max(0, age - 55) / 175, 2);
    if (key === 'hull') {
      tint(shipProjection.color, hullImpactColor, strength);
      tint(hullHealthLabel.value.material.color, hullImpactColor, strength);
      tint(hullBarFill.material.color, hullImpactColor, strength);
    } else {
      const uniforms = shieldSegments.get(key).reflection.material.uniforms;
      tint(uniforms.uTintColor.value, shieldImpactColor, strength);
      opacities.push([uniforms.uTintOpacity, uniforms.uTintOpacity.value]);
      uniforms.uTintOpacity.value += 3 * strength;
      tint(shieldHealthLabels.get(key).value.material.color, hullImpactColor, strength);
    }
    requestShieldRender();
  }
  shieldRenderer.render(shieldScene, shieldCamera);
  for (const [color, original] of originals) color.copy(original);
  for (const [uniform, original] of opacities) uniform.value = original;
}

const shieldEngraving = document.querySelector('.shield-engraving');
let lastMotionFrame = null;
let shieldVibration = 0;
function renderShieldFrame(now) {
  if (!shieldRenderer) return;
  shieldRenderPending = false;
  // Use elapsed time so a busy tablet and a high-refresh display settle alike.
  const elapsed = lastMotionFrame == null ? 16 : clamp(now - lastMotionFrame, 0, 64);
  const blend = reduceMotion ? 1 : -Math.expm1(-elapsed / 155);
  let needsAnotherFrame = false;
  function approach(current, target) {
    const next = current + (target - current) * blend;
    if (Math.abs(next - target) < 0.0005) return target;
    needsAnotherFrame = true;
    return next;
  }
  const { pitch, lateral } = shieldDynamics;
  const rotation = shipGroup.rotation;
  // Forward tilt first cancels the camera elevation. Ease in the correction
  // from neutral so small movements stay smooth in both flight modes.
  const forward = Math.max(0, pitch);
  const correction = SHIELD_FORWARD_COMPENSATION * forward * (2 - forward);
  rotation.x = approach(rotation.x, -pitch * SHIELD_BASE_PITCH - correction);
  rotation.y = approach(rotation.y, -lateral * SHIELD_MAX_ROLL);
  rotation.z = approach(rotation.z, -lateral * SHIELD_MAX_TURN);
  // Animate between telemetry packets, then stop drawing once the load settles.
  shieldVibration = approach(shieldVibration, shieldDynamics.vibration);
  shipGroup.position.y = shieldVibration * (.014 * Math.sin(now * .048) + .006 * Math.sin(now * .079));
  if (shieldVibration) needsAnotherFrame = true;
  // SVG uses a downward Y axis. Keep its ticks aligned with the rotating shield.
  shieldEngraving.style.transform = rotation.z ? `rotate(${-rotation.z}rad)` : '';
  // Labels follow their quadrant, but remain readable in a hard turn.
  shieldHealthLabels.forEach(({ group }) => { group.rotation.z = -rotation.z; });
  hullHealthLabel.group.rotation.z = -rotation.z;
  lastMotionFrame = needsAnotherFrame ? now : null;

  if (impactFlashes.size) drawImpactFrame(now);
  else shieldRenderer.render(shieldScene, shieldCamera);
  // Drake fully clips the shield until 7.05s. Submit the initial draw while
  // the terminal is still covering it, rather than on the first visible frame.
  if (shieldWarmupPending && document.documentElement.dataset.theme === 'drake') {
    const gl = shieldRenderer.getContext();
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    if (fence) gl.deleteSync(fence);
  }
  shieldWarmupPending = false;
  if (needsAnotherFrame) requestShieldRender();
}

function requestShieldRender() {
  if (!shieldRenderer || shieldRenderPending) return;
  shieldRenderPending = true;
  requestAnimationFrame(renderShieldFrame);
}

function updateShieldDynamics({ pitch = 0, lateral = 0, vibration = 0 } = {}) {
  shieldDynamics.pitch = clamp(pitch, -1, 1);
  shieldDynamics.lateral = clamp(lateral, -1, 1);
  shieldDynamics.vibration = clamp(vibration, 0, 1);
  requestShieldRender();
}

let lastShieldSample = null;
let shieldIdleTimer;
function resetShieldMotion() {
  lastShieldSample = null;
  clearTimeout(shieldIdleTimer);
  if (shieldDynamics.pitch || shieldDynamics.lateral || shieldDynamics.vibration) {
    updateShieldDynamics();
  }
}

// Speed is unsigned. Use changes as an inertial cue, never as a direction of travel.
function inertialPitch(speed, previousSpeed, dt, gain) {
  if (speed == null || previousSpeed == null || dt > .3) return 0;
  const acceleration = (speed - previousSpeed) / dt;
  // Ignore tiny fluctuations and discontinuities such as a jump in replay time.
  if (Math.abs(acceleration) > 150) return 0;
  const strength = Math.max(0, Math.abs(acceleration) - 1.5) / 45;
  return -Math.sign(acceleration) * Math.min(strength, .65) * gain;
}

function sampleShieldMotion({ time, source, ship, heading, speed, climb, space = false, gLoad, boost }) {
  const previous = lastShieldSample;
  const dt = previous ? (time - previous.time) / 1000 : 0;
  const continuous = previous && previous.source === source && previous.ship === ship && previous.space === space &&
    dt >= 0 && dt <= (source === 'demo' ? 1.2 : .55);
  // Accumulate short intervals instead of differentiating noisy individual packets.
  if (continuous && dt < .085) return;
  if (!continuous) resetShieldMotion();
  const delta = continuous && heading != null && previous.heading != null
    ? ((heading - previous.heading + 540) % 360) - 180 : 0;
  // Reject heading resets. A median of three rates removes a single bad packet
  // and its opposite correction without clipping sustained fast turns.
  const rate = continuous && Math.abs(delta) < 90 ? delta / dt : 0;
  const priorRate = continuous ? previous.rate : 0;
  const turnRate = continuous && dt < .25
    ? clamp(rate, Math.min(priorRate, previous.priorRate), Math.max(priorRate, previous.priorRate))
    : rate;
  lastShieldSample = { time, source, ship, space, speed, heading, rate, priorRate };
  clearTimeout(shieldIdleTimer);
  shieldIdleTimer = setTimeout(resetShieldMotion, source === 'demo' ? 1450 : 600);

  const deadBand = (v, threshold) => Math.sign(v) * Math.max(0, Math.abs(v) - threshold);
  const gain = boost ? 1.45 : 1;
  const pitch = space
    ? inertialPitch(speed, continuous ? previous.speed : null, dt, gain)
    : clamp(deadBand(climb, .65) / Math.max(24, speed ?? 0), -1, 1);
  const vibration = space && gLoad > 3 && gLoad <= 15 ? Math.min(1, (gLoad - 3) * gain / 4) : 0;
  const lateral = clamp(deadBand(turnRate, .65) / (SHIELD_FULL_TURN_RATE - .65), -1, 1);
  const weight = -Math.expm1(-(continuous ? dt : .1) / .17);
  const filter = (current, target) => {
    const next = current + (target - current) * weight;
    if (Math.abs(next) < .005) return 0;
    return Math.abs(next - target) < .001 ? target : next;
  };
  const nextPitch = filter(shieldDynamics.pitch, pitch);
  const nextTurn = filter(shieldDynamics.lateral, lateral);
  if (nextPitch !== shieldDynamics.pitch || nextTurn !== shieldDynamics.lateral ||
      vibration !== shieldDynamics.vibration) {
    updateShieldDynamics({ pitch: nextPitch, lateral: nextTurn, vibration });
  }
}

function trackShieldMotion(vehicle) {
  const instruments = vehicle?.flight?.instruments;
  if (walkState.view !== 'ship' || !instruments || vehicle.flight.state?.is_landed ||
      vehicle.quantum_travel?.state === 'TRAVELING' || reduceMotion) {
    resetShieldMotion();
    return;
  }
  const { radarAltitude, heading } = dashboardState.flight;
  sampleShieldMotion({
    time: finiteNumber(transportMeta.received_at_unix_ms) ?? performance.now(),
    source: transportMeta.source, ship: vehicle.class_name,
    heading, space: radarAltitude == null,
    speed: instrumentNumber(instruments.speed),
    climb: instrumentNumber(instruments.vertical_speed_indicator) ?? 0,
    gLoad: instrumentNumber(instruments.g_meter?.current),
    boost: instruments.boost?.engaged === true,
  });
}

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
  requestShieldRender();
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

// Show every SDK lamp state side by side without changing power or flight data.
const DEMO_LAMPS = {
  pwr: 'NOMINAL', wpn: 'OFF', thr: 'MINOR', shld: 'NOMINAL', cool: 'MAJOR',
  qdrv: 'OFF', radr: 'MINOR_FLASHING', prox: 'OFF', hit: 'OFF', misl: 'MAJOR_FLASHING',
};
const DAMAGED_LAMPS = {
  ...DEMO_LAMPS, wpn: 'MAJOR_FLASHING', shld: 'MAJOR_FLASHING',
  prox: 'MAJOR_FLASHING', hit: 'NOMINAL',
};

function annunciators() {
  if (liveTelemetry) return dashboardState.telemetryAnnunciators;
  if (!dashboardState.damaged) return DEMO_LAMPS;
  return demoUnderFire ? { ...DAMAGED_LAMPS, hit: 'MAJOR_FLASHING' } : DAMAGED_LAMPS;
}

function renderAlerts() {
  const grid = document.querySelector('#alert-grid');
  const raw = annunciators();
  let activeCount = 0;
  let hasMajor = false;
  // Keep each lamp mounted so telemetry updates don't restart its pulse.
  ALERT_DEFINITIONS.forEach(({ field, name }, index) => {
    let lamp = grid.children[index];
    if (!lamp) {
      lamp = document.createElement('div');
      const bulb = document.createElement('i');
      bulb.className = 'annunciator-lamp';
      bulb.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.textContent = name;
      lamp.append(bulb, label);
      grid.append(lamp);
    }
    const state = String(raw?.[field] || 'OFF').toUpperCase();
    const severity = state.startsWith('MAJOR') ? 'major' : state.startsWith('MINOR') ? 'minor'
      : state === 'NOMINAL' ? 'nominal' : 'off';
    if (severity === 'minor' || severity === 'major') activeCount++;
    if (severity === 'major') hasMajor = true;
    const classes = `annunciator ${severity}${state.endsWith('_FLASHING') ? ' flashing' : ''}`;
    if (lamp.className !== classes) lamp.className = classes;
  });

  const summary = document.querySelector('#alert-summary');
  summary.textContent = activeCount ? `${activeCount} 项告警` : '无告警';
  summary.classList.toggle('is-clear', activeCount === 0);
  summary.classList.toggle('is-major', hasMajor);
}

const powerGlyphs = {
  powerplants: 'powerplant',
  shield_generators: 'shieldgenerator',
  engines: 'mainthruster',
  weapons: 'weapon',
};

function initializePowerControls() {
  const primaryHost = document.querySelector('#power-primary');
  const secondaryHost = document.querySelector('#power-secondary');
  POWER_DEFINITIONS.forEach(({ key, label, group, readonly = false }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.power = key;
    button.className = group === 'primary' ? 'power-toggle' : 'power-mini';
    button.innerHTML = `<span>${label}</span>`;
    if (powerGlyphs[key]) {
      button.insertAdjacentHTML('afterbegin', `<svg aria-hidden="true"><use href="./assets/shared-icons.svg#${powerGlyphs[key]}" fill="currentColor" stroke="none"/></svg>`);
    }
    button.dataset.readonly = String(readonly);
    (group === 'primary' ? primaryHost : secondaryHost).append(button);
    button.addEventListener('click', () => {
      if (liveTelemetry) {
        if (!readonly) triggerTelemetryAction({
          powerplants: 'v_power_toggle',
          shield_generators: 'v_power_toggle_shields',
          engines: 'v_power_toggle_thrusters',
          weapons: 'v_power_toggle_weapons',
        }[key]);
        return;
      }
      dashboardState.powers[key] = !dashboardState.powers[key];
      renderPower();
    });
  });
}

function renderPower() {
  document.querySelectorAll('[data-power]').forEach((button) => {
    const enabled = dashboardState.powers[button.dataset.power];
    button.disabled = liveTelemetry && button.dataset.readonly === 'true';
    button.title = button.disabled ? '仅显示状态' : '';
    button.classList.toggle('is-on', enabled);
    button.setAttribute('aria-pressed', String(enabled));
  });
}

function formatQuantumEta(seconds) {
  const totalSeconds = Math.max(0, Math.ceil(seconds));
  const minutes = Math.floor(totalSeconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

function formatQuantumDistance(meters) {
  if (meters >= 1_000_000_000) return `${(meters / 1_000_000_000).toFixed(2)} Gm`;
  if (meters >= 1_000_000) return `${(meters / 1_000_000).toFixed(2)} Mm`;
  if (meters >= 10000) return `${Math.round(meters / 1000)} km`;
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${Math.max(0, Math.round(meters))} m`;
}

function getQuantumDuration(kind) {
  return reduceMotion ? 20 : QUANTUM_PHASE_DURATIONS[kind];
}

function isQuantumReady() {
  return (
    !dashboardState.quantumCooling &&
    dashboardState.quantumThermalPhase === 'spooled' &&
    !dashboardState.quantumCalibrationActive &&
    dashboardState.quantumCalibrationProgress >= 1
  );
}

function renderQuantum() {
  if (walkState.view !== 'ship') return;
  const { quantumThermalPhase: thermalPhase, quantumThermalProgress: thermalProgress,
    quantumCalibrationProgress: calibrationProgress } = dashboardState;
  const visualPhase = isQuantumReady() ? 'ready' : thermalPhase;
  // Only progress changes every frame. Do not rewrite button state or route labels with it.
  renderChanged(renderQuantumState, visualPhase, dashboardState.quantumCooling,
    dashboardState.quantumCalibrationActive, calibrationProgress >= 1,
    !liveTelemetry || telemetrySourceCommandable());
  const route = dashboardState.quantumRoute || QUANTUM_ROUTE;
  const theme = document.documentElement.dataset.theme;
  renderChanged(renderQuantumRoute, route.destination, route.etaSeconds, route.distanceMeters,
    dashboardState.quantumCooling, liveTelemetry, !liveTelemetry && thermalPhase === 'traveling' ? thermalProgress : 0);
  setQuantumFlight(visualPhase, thermalProgress, calibrationProgress);
  // Crusader draws both progress values directly on its canvas.
  if (theme === 'crusader') return;
  const card = document.querySelector('#quantum-control');
  // Keep inherited progress changes local to the SVG where possible.
  if (theme === 'kruger') {
    const dial = card.querySelector('.kruger-drive');
    const heat = thermalPhase === 'spooling' ? thermalProgress :
      ['spooled', 'traveling'].includes(thermalPhase) ? 1 : 0;
    dial.style.setProperty('--k-gap', 1 - heat);
    dial.style.setProperty('--k-offset', (1 - calibrationProgress) * 54 + 'px');
    return;
  }
  if (theme === 'origin') {
    const lens = card.querySelector('.origin-drive');
    const heat = thermalPhase === 'spooling' ? thermalProgress : ['spooled', 'traveling'].includes(thermalPhase) ? 1 : 0;
    const gap = thermalPhase === 'traveling' ? 0 : 1 - calibrationProgress;
    lens.style.setProperty('--heat', heat);
    lens.style.setProperty('--gap', gap);
    return;
  }
  if (theme === 'rsi-mk2') {
    const plot = card.querySelector('.rsi-drive');
    const heat = thermalPhase === 'spooling' ? thermalProgress : ['spooled', 'traveling'].includes(thermalPhase) ? 1 : 0;
    const alignment = thermalPhase === 'traveling' ? 1 : calibrationProgress;
    plot.style.setProperty('--orbit-gap', 1 - heat);
    plot.style.setProperty('--orbit-angle', (24 - 44 * alignment) + 'deg');
    return;
  }
  const drive = ['misc', 'argo', 'aegis', 'drake', 'gatac'].includes(theme) ? card.querySelector('.' + theme + '-drive') : card;
  if (drive === card && theme !== 'mirai' && theme !== 'anvil') {
    card.querySelector('.drive-frame rect').style.strokeDashoffset = String(100 * (1 - calibrationProgress));
  }
  let fill = 0;
  if (thermalPhase === 'spooling') fill = thermalProgress * 100;
  if (thermalPhase === 'spooled') fill = 100;
  if (theme === 'aegis') {
    // Keep the locked reticle intact while it opens into the first transit gate.
    const remaining = thermalPhase === 'traveling' ? 0 : 1 - calibrationProgress;
    drive.style.setProperty('--lock-angle', (-120 * remaining * remaining) + 'deg');
    if (thermalPhase === 'traveling') fill = 100;
  }
  drive.style.setProperty('--quantum-fill', `${fill}%`);
  if (theme === 'gatac') {
    drive.style.setProperty('--wing-angle', (calibrationProgress - 1) * 86 + 'deg');
    return;
  }
  drive.style.setProperty(
    '--quantum-calibration-sweep',
    `${calibrationProgress * 100}%`,
  );
}

function renderQuantumRoute() {
  const route = dashboardState.quantumRoute || QUANTUM_ROUTE;
  const progress = dashboardState.quantumThermalPhase === 'traveling' ? 1 - dashboardState.quantumThermalProgress : 1;
  const eta = liveTelemetry ? route.etaSeconds : QUANTUM_ROUTE.etaSeconds * progress;
  const distance = liveTelemetry ? route.distanceMeters : QUANTUM_ROUTE.distanceMeters * progress;
  const card = document.querySelector('#quantum-control');
  card.classList.toggle('no-destination', !route.destination);
  card.classList.toggle('no-eta', eta == null);
  card.classList.toggle('no-distance', distance == null);
  setInstrumentText('#quantum-destination', route.destination);
  setInstrumentText('#quantum-eta', dashboardState.quantumCooling || eta == null ? '—' : formatQuantumEta(eta));
  setInstrumentText('#quantum-distance', dashboardState.quantumCooling || distance == null ? '—' : formatQuantumDistance(distance));
}

function renderQuantumState() {
  const card = document.querySelector('#quantum-control');
  const modeToggle = document.querySelector('#quantum-mode-toggle');
  const startButton = document.querySelector('#quantum-start');
  const thermalPhase = dashboardState.quantumThermalPhase;
  const calibrating = dashboardState.quantumCalibrationActive;
  const calibrationComplete = dashboardState.quantumCalibrationProgress >= 1 && thermalPhase !== 'off';
  const ready = isQuantumReady();
  const visualPhase = ready ? 'ready' : thermalPhase;

  card.classList.toggle('is-cooling', dashboardState.quantumCooling);
  ['off', 'spooling', 'spooled', 'traveling', 'arrived', 'ready'].forEach((name) => {
    card.classList.toggle(`is-${name}`, visualPhase === name);
  });
  card.classList.toggle('is-calibrating', calibrating);
  card.classList.toggle('is-calibrated', calibrationComplete);
  const phase = { spooling: '预热', spooled: '预热完成', arrived: '跃迁结束', ready: '就绪', traveling: '跃迁中' };
  const calibration = calibrationComplete ? '校准完成' : calibrating ? '校准中' : '等待校准';
  if (thermalPhase === 'spooling' || thermalPhase === 'spooled') {
    setInstrumentText('#quantum-heat-status', thermalPhase === 'spooled' ? '预热完成' : '预热中');
    setInstrumentText('#quantum-alignment-status', calibration);
  }
  const label = card.querySelector('.quantum-title .eyebrow');
  const status = ['spooling', 'spooled'].includes(visualPhase)
    ? phase[visualPhase] + ' · ' + calibration
    : phase[visualPhase] || '量子模式';
  if (label.textContent !== status) label.textContent = status;
  card.dataset.phase = visualPhase;
  card.dataset.calibration = calibrating
    ? 'calibrating'
    : calibrationComplete
      ? 'calibrated'
      : 'idle';

  const commandAvailable = !liveTelemetry || telemetrySourceCommandable();
  modeToggle.disabled = !commandAvailable;
  modeToggle.setAttribute('aria-pressed', String(thermalPhase !== 'off'));
  modeToggle.setAttribute(
    'aria-label',
    thermalPhase === 'off' ? '量子航行' : '关闭量子模式',
  );

  const showFlightAction = ready || thermalPhase === 'traveling';
  const cancelTravel = thermalPhase === 'traveling';
  startButton.disabled = !showFlightAction || !commandAvailable;
  startButton.tabIndex = showFlightAction ? 0 : -1;
  startButton.setAttribute('aria-hidden', String(!showFlightAction));
  startButton.setAttribute(
    'aria-label',
    cancelTravel ? '取消量子航行' : '启动量子航行',
  );
}

function startThermalPhase(phase, startedAt = performance.now()) {
  dashboardState.quantumThermalPhase = phase;
  dashboardState.quantumThermalProgress = 0;
  dashboardState.quantumThermalStartedAt = startedAt;
}

function startCalibrationPhase(startedAt = performance.now()) {
  dashboardState.quantumCalibrationActive = true;
  dashboardState.quantumCalibrationProgress = 0;
  dashboardState.quantumCalibrationStartedAt = startedAt;
}

function ensureQuantumFrame() {
  if (dashboardState.quantumFrame === null) {
    dashboardState.quantumFrame = requestAnimationFrame(stepQuantum);
  }
}

function stopQuantumFrame() {
  if (dashboardState.quantumFrame !== null) {
    cancelAnimationFrame(dashboardState.quantumFrame);
    dashboardState.quantumFrame = null;
  }
}

function cancelQuantumSequence() {
  stopQuantumFrame();
  dashboardState.quantumCooling = false;
  dashboardState.quantumThermalPhase = 'off';
  dashboardState.quantumThermalProgress = 0;
  dashboardState.quantumThermalStartedAt = 0;
  dashboardState.quantumCalibrationActive = false;
  dashboardState.quantumCalibrationProgress = 0;
  dashboardState.quantumCalibrationStartedAt = 0;
  renderQuantum();
  renderAlerts();
  updateTopMetrics();
}

function enableQuantumMode() {
  const now = performance.now();
  startThermalPhase('spooling', now);
  startCalibrationPhase(now);
  renderQuantum();
  renderAlerts();
  updateTopMetrics();
  ensureQuantumFrame();
}

function startQuantumTravel() {
  if (!isQuantumReady()) return;
  stopQuantumFrame();
  resetShieldMotion();
  startThermalPhase('traveling');
  renderQuantum();
  renderAlerts();
  updateTopMetrics();
  ensureQuantumFrame();
}

function cancelQuantumTravel() {
  if (dashboardState.quantumThermalPhase !== 'traveling') return;
  stopQuantumFrame();
  startThermalPhase('spooled');
  dashboardState.quantumThermalProgress = 1;
  renderQuantum();
  renderAlerts();
  updateTopMetrics();
}

// Only the local demo has a clock for cooldown. Real telemetry supplies a flag.
function beginQuantumCooling(now) {
  dashboardState.quantumCooling = true;
  dashboardState.demoCoolingUntil = now + getQuantumDuration('cooling');
  startThermalPhase('spooling', now);
  startCalibrationPhase(now);
}

function stepQuantum(now) {
  const thermalStartedAt = dashboardState.quantumThermalStartedAt;

  if (dashboardState.quantumThermalPhase === 'spooling') {
    const progress = clamp(
      (now - thermalStartedAt) / getQuantumDuration('spooling'),
      0,
      1,
    );
    dashboardState.quantumThermalProgress = progress;
    if (progress >= 1) {
      dashboardState.quantumThermalPhase = 'spooled';
      dashboardState.quantumThermalProgress = 1;
    }
  } else if (dashboardState.quantumThermalPhase === 'traveling') {
    const progress = clamp(
      (now - thermalStartedAt) / getQuantumDuration('traveling'),
      0,
      1,
    );
    dashboardState.quantumThermalProgress = progress;
    if (progress >= 1) beginQuantumCooling(now);
  }
  if (dashboardState.quantumCooling && now >= dashboardState.demoCoolingUntil) {
    dashboardState.quantumCooling = false;
  }

  if (dashboardState.quantumCalibrationActive) {
    const progress = clamp(
      (now - dashboardState.quantumCalibrationStartedAt) /
        getQuantumDuration('calibration'),
      0,
      1,
    );
    dashboardState.quantumCalibrationProgress = progress;
    if (progress >= 1) {
      dashboardState.quantumCalibrationActive = false;
      dashboardState.quantumCalibrationProgress = 1;
    }
  }

  renderQuantum();
  const keepRunning =
    dashboardState.quantumCooling || ['spooling', 'traveling'].includes(
      dashboardState.quantumThermalPhase,
    ) || dashboardState.quantumCalibrationActive;
  if (keepRunning) {
    dashboardState.quantumFrame = requestAnimationFrame(stepQuantum);
  } else {
    dashboardState.quantumFrame = null;
  }
}

function getControlVisual(key) {
  if (key === 'gear' || key === 'doors') {
    return {
      active: Boolean(dashboardState.controls[key]),
      busy:
        dashboardState.controlPending.has(key) ||
        dashboardState.telemetryIntermediate.has(key),
    };
  }
  if (key === 'lights' || key === 'coupled') {
    return { active: Boolean(dashboardState.controls[key]) };
  }
  if (key === 'missile') {
    return { active: dashboardState.operatorMode === 'missile' };
  }
  if (key === 'scan') {
    return { active: dashboardState.operatorMode === 'scanning' };
  }
  if (key === 'extraction') {
    const mode = dashboardState.operatorMode;
    return { active: mode === 'mining' || mode === 'salvage' };
  }
  return {
    active: dashboardState.atcState === 'responded',
    busy: dashboardState.atcState === 'sending',
  };
}

function renderControls() {
  document.querySelectorAll('[data-control]').forEach((card) => {
    const key = card.dataset.control;
    const visual = getControlVisual(key);
    if (key === 'missile') {
      card.disabled = liveTelemetry;
      card.title = liveTelemetry ? '导弹模式（仅显示状态）' : '导弹模式';
      card.setAttribute('aria-pressed', String(visual.active));
    }
    card.classList.toggle('is-active', Boolean(visual.active));
    card.classList.toggle('is-busy', Boolean(visual.busy));
    if (visual.busy) {
      card.setAttribute('aria-busy', 'true');
    } else {
      card.removeAttribute('aria-busy');
    }
  });

  const lockToggle = document.querySelector('[data-lock-toggle]');
  if (lockToggle) {
    const locked = Boolean(dashboardState.controls['door-lock']);
    lockToggle.classList.toggle('is-locked', locked);
    lockToggle.setAttribute('aria-pressed', String(locked));
  }

  const lightAmpToggle = document.querySelector('[data-light-amp-toggle]');
  if (lightAmpToggle) {
    const enabled = Boolean(dashboardState.controls['light-amp']);
    lightAmpToggle.classList.toggle('is-on', enabled);
    lightAmpToggle.setAttribute('aria-checked', String(enabled));
  }

  const cruiseToggle = document.querySelector('[data-cruise-toggle]');
  if (cruiseToggle) {
    const enabled = dashboardState.controls.cruise;
    const pending = dashboardState.controlPending.has('cruise');
    cruiseToggle.classList.toggle('is-on', enabled);
    cruiseToggle.disabled = liveTelemetry && (pending || !cruiseAction());
    cruiseToggle.title = pending ? '等待定速巡航遥测确认'
      : cruiseToggle.disabled ? '定速巡航（仅显示状态）' : '定速巡航';
    cruiseToggle.setAttribute('aria-busy', String(pending));
    cruiseToggle.setAttribute('aria-checked', String(enabled));
    cruiseToggle.setAttribute('aria-disabled', String(cruiseToggle.disabled));
  }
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
  if (liveTelemetry && !telemetrySourceCommandable()) return;
  if (key === 'atc') {
    if (liveTelemetry) void triggerTelemetryAction('v_atc_request');
    dashboardState.atcState = 'sending';
    renderControls();
    // A successful RPC only confirms dispatch, not hangar assignment.
    scheduleControlFinish(key, () => {
      dashboardState.atcState = liveTelemetry ? 'idle' : 'responded';
    }, liveTelemetry ? 1800 : 600);
    return;
  }
  if (liveTelemetry) {
    if (key === 'gear' || key === 'doors') {
      if (dashboardState.controlPending.has(key)) return;
      dashboardState.controlPending.set(key, !dashboardState.controls[key]);
      renderedValues.delete(renderControls);
      renderControls();
      scheduleControlFinish(
        key,
        () => {
          dashboardState.controlPending.delete(key);
        },
        GEAR_DOOR_TRANSITION_TIMEOUT_MS,
      );
      triggerTelemetryAction(key === 'gear' ? 'v_toggle_landing_system' : 'v_toggle_all_doors');
      return;
    }
    if (key === 'scan') {
      switchFlightMode(key);
      return;
    }
    if (key === 'coupled') {
      triggerTelemetryAction('v_ifcs_vector_decoupling_toggle');
      return;
    }
    if (key === 'lights') {
      triggerTelemetryAction('v_lights');
      return;
    }
    if (key === 'extraction') {
      triggerTelemetryAction(
        dashboardState.telemetryOperatorMode === 'MINING'
          ? 'v_set_salvage_mode'
          : 'v_set_mining_mode',
      );
      return;
    }
    return;
  }
  if (key === 'gear' || key === 'doors') {
    if (dashboardState.controlPending.has(key)) return;
    dashboardState.controlPending.set(key, !dashboardState.controls[key]);
    renderControls();
    scheduleControlFinish(
      key,
      () => {
        dashboardState.controls[key] = dashboardState.controlPending.get(key);
        dashboardState.controlPending.delete(key);
      },
      650,
    );
    return;
  }

  if (key === 'missile' || key === 'scan' || key === 'extraction') {
    const target = key === 'missile' ? 'missile' : key === 'scan' ? 'scanning' : 'mining';
    if (key === 'extraction' && dashboardState.operatorMode === 'mining') {
      dashboardState.operatorMode = 'salvage';
    } else if (key === 'extraction' && dashboardState.operatorMode === 'salvage') {
      dashboardState.operatorMode = 'combat';
    } else {
      dashboardState.operatorMode =
        dashboardState.operatorMode === target ? 'combat' : target;
    }
    renderControls();
    renderAlerts();
    updateTopMetrics();
    return;
  }

  dashboardState.controls[key] = !dashboardState.controls[key];
  if (key === 'coupled' && !dashboardState.controls.coupled) {
    dashboardState.controls.cruise = false;
  }
  renderControls();
  renderAlerts();
  updateTopMetrics();
}

function renderFuels() {
  const hydrogen = clamp(dashboardState.hydrogenFuel, 0, 1);
  const quantum = clamp(dashboardState.quantumFuel, 0, 1);
  document.querySelector('#hydrogen-fuel-value').textContent = `${Math.round(hydrogen * 100)}%`;
  document.querySelector('#hydrogen-fuel-bar').style.setProperty('--level', `${hydrogen * 100}%`);
  document.querySelector('#quantum-fuel-value').textContent = `${Math.round(quantum * 100)}%`;
  document.querySelector('#quantum-fuel-bar').style.setProperty('--level', `${quantum * 100}%`);
}

function setInstrumentText(selector, value) {
  const element = document.querySelector(selector);
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

// A theme can hide individual tapes at compact sizes. Observe layout changes
// instead of forcing a layout read on every telemetry packet.
const visibleTapes = new Set();
const tapeReadings = new WeakMap();
const tapeObserver = new ResizeObserver(entries => {
  let revealed = false;
  for (const { target, contentRect } of entries) {
    if (!contentRect.width || !contentRect.height) {
      visibleTapes.delete(target);
    } else if (!visibleTapes.has(target)) {
      visibleTapes.add(target);
      revealed = true;
    }
  }
  if (revealed) renderFlight();
});
document.querySelectorAll('.flight-tape').forEach(tape => tapeObserver.observe(tape));

function needsTapeDraw(tape, value, palette) {
  if (!visibleTapes.has(tape)) return false;
  const previous = tapeReadings.get(tape);
  if (previous && previous.palette === palette && Object.is(previous.value, value)) return false;
  tapeReadings.set(tape, { palette, value });
  return true;
}

// Each tape spans four major intervals. Keep the exact reading above it.
// The two tapes face inwards, with the live readout covering the centre tick.
function drawVerticalTape(tape, value, interval, palette, left) {
  const ctx = tape.getContext('2d');
  const { width, height } = tape;
  ctx.clearRect(0, 0, width, height);
  if (!Number.isFinite(value)) return;
  const step = interval / 5;
  const centre = value / step;
  if (ctx.font !== '24px monospace') ctx.font = '24px monospace';
  ctx.textAlign = left ? 'right' : 'left';
  ctx.textBaseline = 'middle';
  for (let i = Math.ceil(centre - 12); i <= centre + 12; i++) {
    if (left && i < 0) continue;
    const y = Math.round(height * (.5 - (i - centre) / 24));
    const major = i % 5 === 0;
    const length = major ? 29 : 13;
    ctx.fillStyle = major ? palette.major : palette.minor;
    ctx.fillRect(left ? width - length : 0, y - 1, length, 2);
    if (major && Math.abs(y - height / 2) > 46) {
      ctx.fillText(Math.round(i * step), left ? width - 40 : 40, y, width - 44);
    }
  }
}

function drawFlightTape(id, value, interval, palette, compass = false) {
  const tape = document.getElementById(id).closest('.flight-metric').querySelector('.flight-tape');
  if (!needsTapeDraw(tape, value, palette)) return;
  const vertical = palette.vertical && !compass;
  // Restore the shared canvas when switching back to horizontal instruments.
  const targetWidth = vertical ? 144 : 400;
  if (tape.width !== targetWidth) {
    tape.width = targetWidth;
    tape.height = vertical ? 480 : 44;
  }
  if (vertical) return drawVerticalTape(tape, value, interval, palette, id === 'speed');
  const ctx = tape.getContext('2d');
  const { width, height } = tape;
  ctx.clearRect(0, 0, width, height);
  if (!Number.isFinite(value)) return;
  const step = interval / 5;
  const centre = value / step;
  const cardinal = ['N', 'E', 'S', 'W'];
  const font = `${palette.fontSize ?? 23}px monospace`;
  if (ctx.font !== font) ctx.font = font;
  ctx.textAlign = 'center';
  for (let i = Math.ceil(centre - 10); i <= centre + 10; i++) {
    if (id === 'speed' && i < 0) continue;
    const x = Math.round(width * (.5 + (i - centre) / 20));
    const major = i % 5 === 0;
    ctx.fillStyle = major ? palette.major : palette.minor;
    ctx.fillRect(x - 1, 1, 2, major ? 15 : 8);
    if (!major || x < 34 || x > width - 34) continue;
    const mark = compass ? (i * step % 360 + 360) % 360 : Math.round(i * step);
    const text = compass ? (cardinal[mark / 90] ?? mark) : mark;
    if (ctx.measureText(text).width < width / 4) ctx.fillText(text, x, 41);
  }
  ctx.fillStyle = palette.pointer;
  ctx.fillRect(width / 2 - 2, 0, 4, 19);
}

// A fixed zero mark shows the direction of climb and acceleration.
function drawBipolarGauge(id, value, range, palette) {
  const tape = document.getElementById(id).closest('.flight-metric').querySelector('.flight-tape');
  if (!needsTapeDraw(tape, value, palette)) return;
  const ctx = tape.getContext('2d');
  const { width, height } = tape;
  ctx.clearRect(0, 0, width, height);
  if (!Number.isFinite(value)) return;
  const centre = width / 2;
  const margin = Math.max(40, (palette.fontSize ?? 22) * 2 - 4);
  const extent = centre - margin;
  ctx.fillStyle = palette.track;
  ctx.fillRect(margin, 18, extent * 2, 8);
  ctx.fillStyle = palette.fill;
  ctx.fillRect(centre, 18, clamp(value / range, -1, 1) * extent, 8);
  ctx.fillStyle = palette.pointer;
  ctx.fillRect(centre - 2, 7, 4, 30);
  ctx.fillStyle = palette.major;
  const font = `${palette.fontSize ?? 22}px monospace`;
  if (ctx.font !== font) ctx.font = font;
  ctx.textAlign = 'center';
  ctx.fillText('−' + range, margin / 2, 30);
  ctx.fillText('+' + range, width - margin / 2, 30);
}

// Mirai devotes half of its sweep to the first 200 m/s. The digital readout
// stays uncapped above the last graduation.
function updateSpeedArc(speed, scale) {
  const dial = document.querySelector('.mirai-speed');
  const value = Number.isFinite(speed) ? clamp(speed, 0, scale.at(-1)) : 0;
  const upper = scale.findIndex((mark, i) => i > 0 && value <= mark);
  const lower = scale[upper - 1];
  const ratio = (upper - 1 + (value - lower) / (scale[upper] - lower)) / (scale.length - 1);
  dial.style.setProperty('--sweep', ratio * 100);
  dial.style.setProperty('--needle', (ratio * 240 - 120) + 'deg');
}

// The ARGO strip chart uses sample time, so replay speed and redraws do not
// change the time span. Drop history on a seek, signal gap or vehicle change.
const argoHistory = { samples: [], source: null, ship: null };

function renderArgoFlight(speed, climb, gLoad) {
  const grid = document.querySelector('.flight-grid');
  for (const [id, value, range] of [['flight-vsi', climb, 20], ['flight-g', gLoad, 5]]) {
    const metric = document.getElementById(id).closest('.flight-metric');
    const level = Number.isFinite(value) ? clamp(value / range, -1, 1) : 0;
    metric.style.setProperty('--argo-top', (50 - Math.max(0, level) * 50) + '%');
    metric.style.setProperty('--argo-bottom', (50 - Math.min(0, level) * 50) + '%');
  }

  const canvas = grid.querySelector('.flight-metric-speed .flight-tape');
  const now = liveTelemetry ? finiteNumber(transportMeta.received_at_unix_ms) ?? performance.now() : performance.now();
  const source = liveTelemetry ? transportMeta.source : 'demo';
  const ship = dashboardState.telemetryVehicle?.class_name;
  const { samples } = argoHistory;
  const elapsed = samples.length ? now - samples.at(-1).time : 0;
  if (source !== argoHistory.source || ship !== argoHistory.ship || elapsed < 0 ||
      elapsed > 2500 || !Number.isFinite(speed)) samples.length = 0;
  argoHistory.source = source;
  argoHistory.ship = ship;
  if (Number.isFinite(speed) && (!samples.length || elapsed >= 100)) {
    samples.push({ time: now, speed });
    while (samples[0].time < now - 12000) samples.shift();
  }
  // Keep scrolling between samples, but skip duplicate packets and repeated clears.
  if (!needsTapeDraw(canvas, samples.length ? now : null, 'history')) return;
  if (canvas.width !== 400) {
    canvas.width = 400;
    canvas.height = 44;
  }
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  if (!samples.length) return;

  const values = samples.map(sample => sample.speed);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const mid = (low + high) / 2;
  const span = Math.max(12, high - low);
  ctx.beginPath();
  for (const point of samples) {
    const x = width * (1 - (now - point.time) / 12000);
    ctx.lineTo(x, height * (.5 - .8 * (point.speed - mid) / span));
  }
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#ff9a4a';
  ctx.stroke();
  ctx.lineTo(width, height);
  ctx.lineTo(width * (1 - (now - samples[0].time) / 12000), height);
  ctx.fillStyle = '#ff802733';
  ctx.fill();
}

// A rolling compass rose. Its curvature is fixed, independent of ship attitude.
function drawCourseArc(heading) {
  const tape = document.querySelector('#flight-heading').closest('.flight-metric').querySelector('canvas');
  if (!needsTapeDraw(tape, heading, 'course')) return;
  if (tape.width !== 800) {
    tape.width = 800;
    tape.height = 164;
  }
  const ctx = tape.getContext('2d');
  ctx.clearRect(0, 0, 800, 164);
  if (!Number.isFinite(heading)) return;
  if (ctx.font !== '500 29px system-ui') ctx.font = '500 29px system-ui';
  ctx.save();
  ctx.translate(400, 1100);
  ctx.strokeStyle = '#99deff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 1080, -2, -1.1);
  ctx.stroke();
  ctx.textAlign = 'center';
  for (let i = Math.ceil(heading / 5 - 9); i <= heading / 5 + 9; i++) {
    ctx.save();
    ctx.rotate((i * 5 - heading) * .009);
    const bearing = (i * 5 % 360 + 360) % 360;
    ctx.fillStyle = bearing % 90 ? '#bfdef7' : '#86e5ff';
    ctx.fillRect(-1.5, -1074, 3, bearing % 15 ? 9 : 19);
    if (!(bearing % 15)) ctx.fillText(['N','E','S','W'][bearing / 90] ?? bearing, 0, -1020);
    ctx.restore();
  }
  ctx.restore();
}

function renderFlight() {
  if (walkState.view !== 'ship') return;
  // Canvas text metrics can force a style flush. Draw before changing the readouts.
  drawFlightInstruments(dashboardState.flight);
  const { speed, radarAltitude, verticalSpeed, gLoad, heading } = dashboardState.flight;
  const numberText = (value, digits, fallback = '—') =>
    Number.isFinite(value) ? value.toFixed(digits) : fallback;
  const verticalSign = verticalSpeed >= 0 ? '+' : '−';
  const roundedHeading = Number.isFinite(heading) ? Math.round(heading) % 360 : null;
  setInstrumentText('#speed', Number.isFinite(speed) ? Math.round(speed) : '—');
  setInstrumentText('#flight-altitude', numberText(radarAltitude, 1));
  setInstrumentText('#flight-vsi', Number.isFinite(verticalSpeed)
      ? `${verticalSign}${Math.abs(verticalSpeed).toFixed(1)}`
      : '—');
  setInstrumentText('#flight-g', numberText(gLoad, 1));
  const bearing = document.querySelector('#flight-heading');
  bearing.nextElementSibling.hidden = roundedHeading == null;
  if (document.documentElement.dataset.theme === 'gatac') {
    if (roundedHeading == null) bearing.style.removeProperty('--bearing');
    else bearing.style.setProperty('--bearing', roundedHeading + 'deg');
  }
  setInstrumentText('#flight-heading', roundedHeading == null
      ? '---'
      : String(roundedHeading < 0 ? roundedHeading + 360 : roundedHeading).padStart(3, '0'));
}

function drawFlightInstruments({ speed, radarAltitude, verticalSpeed, gLoad, heading }) {
  const { tape: palette, speedHistory, courseArc } = presentation.current();
  if (speedHistory) return renderArgoFlight(speed, verticalSpeed, gLoad);
  argoHistory.samples.length = 0;
  if (courseArc) return drawCourseArc(heading);
  if (palette) {
    if (palette.speedScale) updateSpeedArc(speed, palette.speedScale);
    else drawFlightTape('speed', speed, 50, palette);
    drawFlightTape('flight-altitude', radarAltitude, 10, palette);
    drawBipolarGauge('flight-vsi', verticalSpeed, 20, palette);
    drawBipolarGauge('flight-g', gLoad, 5, palette);
    drawFlightTape('flight-heading', heading, 30, palette, true);
  }
}

function updateFlightDemo() {
  if (liveTelemetry) return;
  const time = performance.now() / 1000;
  const damaged = dashboardState.damaged;
  const altitudeBase = damaged ? 18.6 : 24.8;
  const verticalBase = damaged ? -4.2 : 4.6;
  const gBase = damaged ? 2.5 : 1.2;
  const headingBase = damaged ? 341 : 359.3;
  dashboardState.flight = {
    speed: (damaged ? 142 : 184) + Math.sin(time * 0.3) * 7 + Math.sin(time * 0.11) * 2,
    radarAltitude: altitudeBase + Math.sin(time * 0.24) * 2.8 + Math.sin(time * 0.09) * 0.8,
    verticalSpeed: verticalBase + Math.sin(time * 0.48 + 0.4) * 2.2,
    gLoad: Math.max(0, gBase + Math.sin(time * 0.36 + 1.1) * (damaged ? 0.7 : 0.38)),
    heading: (headingBase + Math.sin(time * 0.18) * 14 + 360) % 360,
  };
  if (walkState.view === 'ship' && dashboardState.quantumThermalPhase !== 'traveling' && !reduceMotion) {
    const { speed, verticalSpeed, heading } = dashboardState.flight;
    sampleShieldMotion({
      time: performance.now(), source: 'demo', ship: presentation.demoVehicle.class_name,
      heading, speed, climb: verticalSpeed,
    });
  }
  renderFlight();
}

function renderTopbar() {
  const title = document.querySelector('#console-title');
  const subtitle = document.querySelector('#console-subtitle');
  const eyebrow = document.querySelector('#console-eyebrow');
  const metricLabel = document.querySelector('#top-metric-label');
  const masterMode = document.querySelector('#master-mode');

  if (walkState.view === 'walk') {
    eyebrow.textContent = 'MobiGlas';
    title.textContent = '个人终端';
    subtitle.textContent = walkState.playerName || '未知角色';
    metricLabel.textContent = '行动状态';
    masterMode.textContent = walkState.locomotion === 'EVA' ? 'EVA' : '步行';
    document.title = 'SC-Hub · 个人终端';
    return;
  }

  const theme = presentation.current();
  eyebrow.textContent = theme.manufacturer;
  const cruiseMode = dashboardState.quantumThermalPhase !== 'off' || dashboardState.controls.cruise;
  const operatorMode = cruiseMode ? '巡航' : '战斗';
  const modeElement = document.querySelector('#operator-mode');
  modeElement.textContent = operatorMode;
  modeElement.closest('.flight-mode').classList.toggle('is-cruise', cruiseMode);
  title.textContent = '飞船控制台';
  subtitle.textContent = liveTelemetry
    ? String(dashboardState.telemetryVehicle?.name || '等待飞船数据').split(/\r?\n/)[0]
    : presentation.demoShip;
  metricLabel.textContent = '主模式';
  masterMode.textContent = liveTelemetry
    ? String(dashboardState.telemetryVehicle?.master_mode?.mode || '—')
    : 'SCM';
  document.title = `SC-Hub · ${theme.name} 飞船控制台`;
}

function updateTopMetrics() {
  renderTopbar();
}

function setConditionState(element, state) {
  element.classList.toggle('is-warning', state === 'warning');
  element.classList.toggle('is-danger', state === 'danger');
}

function conditionLevel(value, warningBelow, dangerBelow) {
  if (value < dangerBelow) return 'danger';
  if (value < warningBelow) return 'warning';
  return 'normal';
}

function renderWalkVitals() {
  const vitals = walkState.vitals;
  const health = clamp(vitals.health, 0, 1);
  const oxygen = clamp(vitals.oxygen, 0, 1);
  const hunger = clamp(vitals.hunger, 0, 1);
  const thirst = clamp(vitals.thirst, 0, 1);
  const bodyTemperature = vitals.bodyTemperature;
  const heartRate = vitals.heartRate;
  const hungerPercent = Math.round(hunger * 100);
  const thirstPercent = Math.round(thirst * 100);

  const healthState = conditionLevel(health, 0.6, 0.3);
  const oxygenState = conditionLevel(oxygen, 0.95, 0.9);
  const temperatureState =
    bodyTemperature >= 39.5 || bodyTemperature <= 34
      ? 'danger'
      : bodyTemperature >= 38 || bodyTemperature <= 35.5
        ? 'warning'
        : 'normal';
  const heartState =
    heartRate >= 140 || heartRate <= 40
      ? 'danger'
      : heartRate >= 110 || heartRate <= 50
        ? 'warning'
        : 'normal';
  const hungerState = conditionLevel(hunger, 0.2, 0.1);
  const thirstState = conditionLevel(thirst, 0.2, 0.1);
  const states = [
    healthState,
    oxygenState,
    temperatureState,
    heartState,
    hungerState,
    thirstState,
  ];
  const overallState = states.includes('danger')
    ? 'danger'
    : states.includes('warning')
      ? 'warning'
      : 'normal';

  const vitalsCard = document.querySelector('.vitals-card');
  setConditionState(vitalsCard, overallState);
  setConditionState(document.querySelector('#walk-vitals-summary'), overallState);
  setInstrumentText('#walk-vitals-summary', overallState === 'danger' ? '体征危急' : overallState === 'warning' ? '需要关注' : '状态良好');

  const setVitalRing = (selector, level, state) => {
    const ring = document.querySelector(selector);
    ring.style.setProperty('--value', `${Math.round(level * 100)}%`);
    setConditionState(ring, state);
  };

  setVitalRing('.vital-ring-health', health, healthState);
  setVitalRing('.vital-ring-oxygen', oxygen, oxygenState);
  setVitalRing('.vital-ring-hunger', hunger, hungerState);
  setVitalRing('.vital-ring-thirst', thirst, thirstState);
  setInstrumentText('#walk-health-value', Math.round(health * 100));
  setInstrumentText('#walk-oxygen-value', Math.round(oxygen * 100));
  setInstrumentText('#walk-hunger-value', hungerPercent);
  setInstrumentText('#walk-thirst-value', thirstPercent);
  setInstrumentText('#walk-body-temp-value', bodyTemperature.toFixed(1));
  setInstrumentText('#walk-heart-rate-value', Math.round(heartRate));

  setConditionState(document.querySelector('.vital-temperature'), temperatureState);
  setConditionState(document.querySelector('.vital-heart-rate'), heartState);
}

function renderWalkEnvironment() {
  const environment = walkState.environment;
  const isEva = walkState.locomotion === 'EVA';
  const temperatureMissing =
    !Number.isFinite(environment.temperature) || environment.temperature <= -270;
  const pressureHpa = Math.max(0, environment.pressure) * 1013.25;
  const breathable = Boolean(environment.breathable) && !isEva;
  const hazardous =
    isEva ||
    temperatureMissing ||
    !breathable ||
    environment.gravity <= 0.05 ||
    pressureHpa <= 50;

  const environmentCard = document.querySelector('#walk-environment-card');
  environmentCard.classList.toggle('is-hazard', hazardous);
  document.querySelector('#walk-personnel-card').classList.toggle('has-environment-hazard', hazardous);
  setConditionState(document.querySelector('#walk-environment-summary'), hazardous ? 'danger' : 'normal');
  setInstrumentText('#walk-environment-summary', hazardous ? '环境危险' : '环境适宜');

  setInstrumentText('#walk-external-temp-value', temperatureMissing
    ? '—'
    : Number.isInteger(environment.temperature)
      ? String(environment.temperature)
      : environment.temperature.toFixed(1));
  setInstrumentText('#walk-external-temp-unit', temperatureMissing ? '深空' : '°C');
  setInstrumentText('#walk-gravity-value', Math.max(0, environment.gravity).toFixed(2));
  setInstrumentText('#walk-breathable-value', breathable ? '可呼吸' : '不可呼吸');
  setInstrumentText('#walk-pressure-value', Math.round(pressureHpa));
  setInstrumentText('#walk-radiation-value', Math.max(0, environment.radiation).toFixed(3));
}

function formatContractCountdown(totalSeconds) {
  const seconds = Math.max(0, Math.ceil(totalSeconds));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function renderWalkContract() {
  const tracked = walkState.contractTracked && walkState.contract;
  const card = document.querySelector('#walk-contract-card');
  const body = document.querySelector('#walk-contract-body');
  const empty = document.querySelector('#walk-contract-empty');
  const status = document.querySelector('#walk-contract-status');

  card.classList.toggle('is-empty', !tracked);
  body.hidden = !tracked;
  empty.hidden = Boolean(tracked);
  status.hidden = !tracked;
  if (!tracked) return;

  const contract = walkState.contract;
  const completed = Math.max(0, contract.completed);
  const total = Math.max(0, contract.total);
  const progress = total > 0 ? clamp(completed / total, 0, 1) : 0;
  const finished = total > 0 && completed >= total;

  document.querySelector('#walk-contract-title').textContent = contract.title;
  document.querySelector('#walk-contract-giver').textContent = contract.giver;
  document.querySelector('#walk-contract-objective').textContent = contract.objective;
  document.querySelector('#walk-contract-fraction').textContent = `${completed} / ${total}`;
  body.style.setProperty('--completed', progress);
  body.style.setProperty('--objectives', Math.max(1, total));
  document.querySelector('#walk-contract-progress-bar').style.width = `${progress * 100}%`;
  status.textContent = finished ? '目标完成' : '进行中';
  renderContractCountdown();
}

function renderContractCountdown() {
  const contract = walkState.contract;
  if (!walkState.contractTracked || !contract || walkState.view !== 'walk') return;
  const remaining = contract.endsAtUnixMs
    ? (contract.endsAtUnixMs - telemetryNowMs()) / 1000
    : contract.remainingSeconds;
  setInstrumentText('#walk-contract-remaining', formatContractCountdown(remaining));
}

function renderWalkLocation() {
  document.querySelector('.jurisdiction .walk-symbol').toggleAttribute('hidden',
    !/^(UEE|United Empire of Earth|地球联合帝国)$/i.test(walkState.jurisdiction?.trim()));
  document.querySelector('#walk-jurisdiction-value').textContent =
    walkState.jurisdiction || '无管辖';
  document.querySelector('#walk-location-path').textContent = walkState.location.path;
  document.querySelector('#walk-location-name').textContent = walkState.location.name;
  document.querySelector('#walk-location-english').textContent = walkState.location.english;
  document.querySelector('#walk-zone-tag').textContent = walkState.armisticeZone ? '停火区' : '开放区';
  document.querySelector('#walk-uec-value').textContent =
    walkState.uecBalance.toLocaleString('en-US');
  scheduleWalkLocationFit();
}

let walkLocationFitFrame = null;

function walkLocationNameFits(name, body) {
  const bodyRect = body.getBoundingClientRect();
  const bodyStyle = getComputedStyle(body);
  const contentLeft = bodyRect.left + Number.parseFloat(bodyStyle.paddingLeft || 0);
  const contentRight = bodyRect.right - Number.parseFloat(bodyStyle.paddingRight || 0);
  const contentTop = bodyRect.top + Number.parseFloat(bodyStyle.paddingTop || 0);
  const contentBottom = bodyRect.bottom - Number.parseFloat(bodyStyle.paddingBottom || 0);

  for (const child of body.children) {
    if (child.hidden) continue;
    const style = getComputedStyle(child);
    if (style.display === 'none') continue;
    const rect = child.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    if (rect.left < contentLeft - 0.5 || rect.right > contentRight + 0.5 ||
        rect.top < contentTop - 0.5 || rect.bottom > contentBottom + 0.5) {
      return false;
    }
  }
  const range = document.createRange();
  range.selectNodeContents(name);
  return range.getBoundingClientRect().width <= name.getBoundingClientRect().width + 0.01;
}

function fitWalkLocationName() {
  const name = document.querySelector('#walk-location-name');
  const body = name?.closest('.location-body');
  if (!name || !body || document.documentElement.dataset.view !== 'walk' ||
      !body.getClientRects().length) return;

  name.style.fontSize = '';
  const baseSize = Number.parseFloat(getComputedStyle(name).fontSize);
  if (!Number.isFinite(baseSize) || baseSize <= 0 || walkLocationNameFits(name, body)) return;

  // Bilingual names such as "中文（English）" can be much wider than plain CJK labels.
  const minSize = Math.min(baseSize, 4.8);
  name.style.fontSize = `${minSize}px`;
  if (!walkLocationNameFits(name, body)) return;

  let low = minSize;
  let high = baseSize;
  let best = minSize;
  for (let i = 0; i < 8; i += 1) {
    const middle = (low + high) / 2;
    name.style.fontSize = `${middle}px`;
    if (walkLocationNameFits(name, body)) {
      best = middle;
      low = middle;
    } else {
      high = middle;
    }
  }
  name.style.fontSize = `${Math.floor(best * 10) / 10}px`;
}

function scheduleWalkLocationFit() {
  if (walkLocationFitFrame !== null) return;
  walkLocationFitFrame = requestAnimationFrame(() => {
    walkLocationFitFrame = null;
    fitWalkLocationName();
  });
}

function initializeWalkLocationFit() {
  window.addEventListener('resize', scheduleWalkLocationFit, { passive: true });
  if (document.fonts) {
    document.fonts.ready.then(scheduleWalkLocationFit).catch(() => {});
  }
  new MutationObserver(scheduleWalkLocationFit).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'data-view'],
  });
}

function renderWalk() {
  renderWalkVitals();
  renderWalkEnvironment();
  renderWalkLocation();
  renderWalkContract();
  if (walkState.view === 'walk') renderTopbar();
}

function renderFooterState() {
  document.querySelector('#simulate-eva').textContent =
    walkState.locomotion === 'EVA' ? '恢复环境' : '模拟 EVA';
  document.querySelector('#toggle-contract-demo').textContent =
    walkState.contractTracked ? '清除合约' : '模拟合约';
  document.querySelector('#toggle-occupancy').textContent =
    walkState.occupancy === 'ship' ? '模拟离船' : '模拟登船';
}

function selectedView() {
  const waitingForShipIdentity = liveTelemetry && hasActorOccupancy &&
    walkState.occupancy === 'ship' && !shipIdentityKnown;
  const automaticView = walkState.occupancy === 'ship' && !waitingForShipIdentity ? 'ship' : 'walk';
  return walkState.manualView || automaticView;
}

function renderView() {
  const previousView = walkState.view;
  const view = selectedView();
  walkState.view = view;
  document.documentElement.dataset.view = view;

  document.querySelectorAll('[data-view-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.viewPanel !== view;
  });
  document.querySelectorAll('[data-view-target]').forEach((button) => {
    const active = button.dataset.viewTarget === view;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('[data-footer-view]').forEach((button) => {
    button.hidden = button.dataset.footerView !== view;
  });
  document.querySelector('#footer-caption').textContent =
    view === 'walk'
      ? '模拟数据 · 步行状态与追踪合约'
      : '模拟数据';

  renderTopbar();
  renderFooterState();
  if (liveTelemetry) updateFooterCaption();
  if (view !== 'walk') {
    closeWalkEmotePopover();
    renderFlight();
    renderQuantum();
  }
  if (view === 'walk') {
    resetShieldMotion();
    presentation.leave();
    renderContractCountdown();
    scheduleWalkLocationFit();
  }
  if (previousView === 'walk' && view === 'ship' && (!liveTelemetry || shipIdentityKnown)) {
    presentation.play();
  }
}

function resetWalkingEnvironment() {
  Object.assign(walkState.environment, {
    temperature: 21,
    gravity: 1,
    pressure: 1,
    radiation: 0,
    breathable: true,
  });
}

function setOccupancy(nextOccupancy) {
  const previous = walkState.occupancy;
  walkState.occupancy = nextOccupancy;
  presentation.sync(null, previous !== walkState.occupancy, shipIdentityKnown);
  walkState.manualView = null;
  if (nextOccupancy === 'ship') {
    walkState.locomotion = 'SEATED';
  } else {
    walkState.locomotion = 'ON_FOOT';
    resetWalkingEnvironment();
  }
  renderWalk();
  renderView();
}

function toggleWalkEva() {
  if (walkState.locomotion === 'EVA') {
    walkState.locomotion = 'ON_FOOT';
    resetWalkingEnvironment();
  } else {
    walkState.locomotion = 'EVA';
    Object.assign(walkState.environment, {
      temperature: -273.15,
      gravity: 0,
      pressure: 0,
      radiation: 0,
      breathable: false,
    });
  }
  renderWalk();
  renderFooterState();
}

function tickWalkContract() {
  if (!walkState.contractTracked || !walkState.contract) return;
  // Replay time follows recorded packets, not the wall clock.
  if (liveTelemetry && telemetryRuntime.replay?.active) return;
  if (!liveTelemetry && walkState.contract.remainingSeconds > 0) {
    walkState.contract.remainingSeconds -= 1;
  }
  renderContractCountdown();
}

function setWalkEmoteStatus(message, tone = 'idle') {
  const status = document.querySelector('#walk-emote-status');
  if (!status) return;
  status.textContent = message;
  status.classList.toggle('is-pending', tone === 'pending');
  status.classList.toggle('is-ok', tone === 'ok');
  status.classList.toggle('is-error', tone === 'error');
  if (walkEmoteStatusTimer) clearTimeout(walkEmoteStatusTimer);
  walkEmoteStatusTimer = null;
  if (tone !== 'idle') {
    walkEmoteStatusTimer = setTimeout(() => {
      walkEmoteStatusTimer = null;
      setWalkEmoteStatus(WALK_EMOTE_IDLE);
    }, 2600);
  }
}

function flashWalkEmoteButton(button, tone = 'sent') {
  const previous = walkEmoteButtonTimers.get(button);
  if (previous) clearTimeout(previous);
  button.classList.remove('is-sent', 'is-error');
  button.classList.add(tone === 'error' ? 'is-error' : 'is-sent');
  const timer = setTimeout(() => {
    walkEmoteButtonTimers.delete(button);
    button.classList.remove('is-sent', 'is-error');
  }, tone === 'error' ? 900 : 650);
  walkEmoteButtonTimers.set(button, timer);
}

async function triggerWalkEmote(button) {
  const actionName = button.dataset.emoteAction;
  const label = button.dataset.emoteLabel;
  if (!actionName || !label) return;

  if (!liveTelemetry) {
    flashWalkEmoteButton(button);
    setWalkEmoteStatus(`已演示 · ${label}`, 'ok');
    return;
  }

  if (!telemetrySourceCommandable()) {
    flashWalkEmoteButton(button, 'error');
    setWalkEmoteStatus('未连接', 'error');
    showTelemetryFeedback('当前数据源不能下发控制指令');
    return;
  }

  setWalkEmoteStatus(`发送中 · ${label}`, 'pending');
  const accepted = await triggerTelemetryActionFromCandidates([actionName]);
  if (accepted) {
    flashWalkEmoteButton(button);
    setWalkEmoteStatus(`已发送 · ${label}`, 'ok');
  } else {
    flashWalkEmoteButton(button, 'error');
    setWalkEmoteStatus(`未触发 · ${label}`, 'error');
  }
}

function createWalkEmoteButton([actionName, label]) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'emote-button';
  button.dataset.emoteAction = actionName;
  button.dataset.emoteLabel = label;
  button.title = actionName;
  button.setAttribute('aria-label', `触发动作：${label}`);

  const name = document.createElement('span');
  name.className = 'emote-name';
  name.textContent = label;
  button.append(name);
  button.addEventListener('click', () => triggerWalkEmote(button));
  return button;
}

function positionWalkEmotePopover() {
  const popover = document.querySelector('#walk-emote-popover');
  const anchor = document.querySelector('#walk-emote-more');
  const card = document.querySelector('#walk-emote-card');
  const contract = document.querySelector('#walk-contract-card');
  if (!popover || popover.hidden || !anchor || !card || !contract) return;

  const margin = 12;
  const anchorRect = anchor.getBoundingClientRect();
  const contractRect = contract.getBoundingClientRect();
  const buttonGap = 8;
  const workspaceRect = {
    left: contractRect.left,
    top: contractRect.top,
    right: anchorRect.left - buttonGap,
    bottom: anchorRect.bottom,
  };
  workspaceRect.width = workspaceRect.right - workspaceRect.left;
  workspaceRect.height = workspaceRect.bottom - workspaceRect.top;
  const useWorkspace = innerWidth >= 911 && workspaceRect.width >= 640 && workspaceRect.height >= 320 &&
    workspaceRect.top >= 0 && workspaceRect.bottom <= innerHeight;
  if (useWorkspace) {
    popover.classList.add('is-workspace');
    popover.classList.remove('is-below');
    popover.style.width = `${Math.round(workspaceRect.width)}px`;
    popover.style.height = `${Math.round(workspaceRect.height)}px`;
    popover.style.maxHeight = 'none';
    popover.style.left = `${Math.round(workspaceRect.left)}px`;
    popover.style.top = `${Math.round(workspaceRect.top)}px`;
    const tailY = Math.max(28, Math.min(workspaceRect.height - 28, anchorRect.top + anchorRect.height / 2 - workspaceRect.top));
    popover.style.setProperty('--tail-y', `${Math.round(tailY)}px`);
    return;
  }

  popover.classList.remove('is-workspace');
  popover.style.width = '';
  popover.style.height = '';
  const cardRect = card.getBoundingClientRect();
  const topbarBottom = document.querySelector('.console.panel .topbar')?.getBoundingClientRect().bottom || 0;
  const footerTop = document.querySelector('.status-footer')?.getBoundingClientRect().top || innerHeight;
  const minTop = Math.max(margin, topbarBottom + 8);
  const maxBottom = Math.min(innerHeight - margin, footerTop - 8);
  const availableAbove = Math.max(0, cardRect.top - margin - minTop);
  const availableBelow = Math.max(0, maxBottom - cardRect.bottom - margin);
  const placeAbove = availableAbove >= availableBelow;
  const maxHeight = Math.max(180, Math.min(460, placeAbove ? availableAbove : availableBelow));
  popover.style.maxHeight = `${maxHeight}px`;
  popover.classList.toggle('is-below', !placeAbove);

  const rect = popover.getBoundingClientRect();
  const left = Math.max(margin, Math.min(cardRect.right - rect.width, innerWidth - margin - rect.width));
  const top = placeAbove
    ? Math.max(minTop, cardRect.top - margin - rect.height)
    : Math.min(maxBottom - rect.height, cardRect.bottom + margin);
  const tailX = Math.max(24, Math.min(rect.width - 24, anchorRect.left + anchorRect.width / 2 - left));
  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(Math.max(minTop, top))}px`;
  popover.style.setProperty('--tail-x', `${Math.round(tailX)}px`);
}

function openWalkEmotePopover() {
  const popover = document.querySelector('#walk-emote-popover');
  const more = document.querySelector('#walk-emote-more');
  if (!popover || !more) return;
  popover.hidden = false;
  more.setAttribute('aria-expanded', 'true');
  positionWalkEmotePopover();
}

function closeWalkEmotePopover(restoreFocus = false) {
  const popover = document.querySelector('#walk-emote-popover');
  const more = document.querySelector('#walk-emote-more');
  if (!popover || popover.hidden) return;
  popover.hidden = true;
  more?.setAttribute('aria-expanded', 'false');
  if (restoreFocus) more?.focus();
}

function initializeWalkEmotes() {
  const featured = document.querySelector('#walk-emote-featured');
  const popoverGrid = document.querySelector('#walk-emote-popover-grid');
  if (!featured || !popoverGrid) return;

  const featuredFragment = document.createDocumentFragment();
  const popoverFragment = document.createDocumentFragment();
  WALK_EMOTES.forEach((entry, index) => {
    if (index < WALK_EMOTE_FEATURED_COUNT) {
      featuredFragment.append(createWalkEmoteButton(entry));
    } else {
      popoverFragment.append(createWalkEmoteButton(entry));
    }
  });
  const moreCountValue = WALK_EMOTES.length - WALK_EMOTE_FEATURED_COUNT;

  const more = document.createElement('button');
  more.type = 'button';
  more.id = 'walk-emote-more';
  more.className = 'emote-button emote-more-button';
  more.setAttribute('aria-haspopup', 'dialog');
  more.setAttribute('aria-controls', 'walk-emote-popover');
  more.setAttribute('aria-expanded', 'false');
  more.setAttribute('aria-label', `展开其余 ${moreCountValue} 个动作`);
  const moreName = document.createElement('span');
  moreName.className = 'emote-name';
  moreName.textContent = '更多';
  more.append(moreName);
  more.addEventListener('click', () => {
    const popover = document.querySelector('#walk-emote-popover');
    if (popover?.hidden) openWalkEmotePopover();
    else closeWalkEmotePopover();
  });
  featuredFragment.append(more);

  featured.replaceChildren(featuredFragment);
  popoverGrid.replaceChildren(popoverFragment);
  const popoverCount = document.querySelector('#walk-emote-popover-count');
  if (popoverCount) popoverCount.textContent = `${moreCountValue} 项`;
  document.querySelector('#walk-emote-popover-close')?.addEventListener('click', () => closeWalkEmotePopover(true));
  document.addEventListener('click', (event) => {
    const popover = document.querySelector('#walk-emote-popover');
    const anchor = document.querySelector('#walk-emote-more');
    if (!popover || popover.hidden) return;
    if (popover.contains(event.target) || anchor?.contains(event.target)) return;
    closeWalkEmotePopover();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeWalkEmotePopover(true);
  });
  window.addEventListener('resize', positionWalkEmotePopover);
  window.addEventListener('scroll', (event) => {
    const popover = document.querySelector('#walk-emote-popover');
    if (popover && !popover.contains(event.target)) positionWalkEmotePopover();
  }, true);
  setWalkEmoteStatus(WALK_EMOTE_IDLE);
}

function initializeWalk() {
  initializeWalkEmotes();
  document.querySelectorAll('[data-view-target]').forEach((button) => {
    button.addEventListener('click', () => {
      walkState.manualView = button.dataset.viewTarget;
      if (liveTelemetry) scheduleTelemetryRender();
      else renderView();
    });
  });
  document.querySelector('#toggle-occupancy').addEventListener('click', () => {
    setOccupancy(walkState.occupancy === 'ship' ? 'walk' : 'ship');
  });
  document.querySelector('#simulate-eva').addEventListener('click', toggleWalkEva);
  document.querySelector('#toggle-contract-demo').addEventListener('click', () => {
    walkState.contractTracked = !walkState.contractTracked;
    renderWalkContract();
    renderFooterState();
  });
}

function renderDashboard() {
  renderAlerts();
  renderFlight();
  renderPower();
  renderQuantum();
  renderControls();
  renderFuels();
  updateTopMetrics();
}

let demoDamageTimer = null;
let demoUnderFire = false;

function resetDemo() {
  demoUnderFire = false;
  clearTimeout(demoDamageTimer);
  demoDamageTimer = null;
  impactFlashes.clear();
  lastImpact.clear();
  resetShieldMotion();
  state.front = 1;
  state.right = 1;
  state.back = 1;
  state.left = 1;
  state.hull = 1;
  dashboardState.damaged = false;
  dashboardState.controls = { ...INITIAL_CONTROLS };
  dashboardState.operatorMode = 'combat';
  dashboardState.powers = Object.fromEntries(
    POWER_DEFINITIONS.map(({ key }) => [key, false]),
  );
  dashboardState.hydrogenFuel = 0.99;
  dashboardState.quantumFuel = 1;
  dashboardState.quantumRoute = { ...QUANTUM_ROUTE };
  dashboardState.atcState = 'idle';
  dashboardState.controlTimers.forEach((timer) => clearTimeout(timer));
  dashboardState.controlTimers.clear();
  dashboardState.controlPending.clear();
  dashboardState.flight = { ...INITIAL_FLIGHT };
  cancelQuantumSequence();
  render();
  renderDashboard();
}

// Approximate the 600i recording: sustained fire, then clusters of faster
// impacts separated by short pauses. Keep the demo's original end levels.
function simulateDamage() {
  if (liveTelemetry || demoDamageTimer !== null) return;
  if (dashboardState.damaged) {
    for (const key of HEALTH_KEYS) state[key] = 1;
    lastImpact.clear();
    impactFlashes.clear();
    render();
  }
  resetShieldMotion();
  dashboardState.damaged = true;
  demoUnderFire = true;
  dashboardState.hydrogenFuel = 0.93;
  dashboardState.quantumFuel = 0.84;
  updateFlightDemo();
  renderDashboard();

  const hits = [];
  function burst(key, start, intervals, target) {
    let time = start;
    intervals.forEach((delay, index) => {
      time += delay;
      const ratio = 1 - (1 - target) * (index + 1) / intervals.length;
      hits.push({ time, key, ratio });
    });
  }
  burst('front', 106, Array(32).fill(104), 0.68);
  burst('right', 3800, [
    0, 51, 51, 258, 52, 51, 52, 156, 51, 52, 52, 259, 52, 52, 104,
    156, 52, 54, 54, 51, 209, 105, 51, 260, 52, 53, 54, 261, 582,
  ], 0.42);
  burst('hull', 7400, [0, 52, 52, 53, 212, 314], 0.8);

  const start = performance.now();
  let index = 0;
  function advance() {
    const elapsed = performance.now() - start;
    const before = index;
    while (index < hits.length && hits[index].time <= elapsed) {
      const { key, ratio } = hits[index++];
      state[key] = ratio;
      flashImpact(key);
    }
    if (index !== before) render();
    if (index < hits.length) {
      demoDamageTimer = setTimeout(advance, hits[index].time - elapsed);
    } else {
      // The HIT annunciator outlasts the last drop by ~0.8 s in the 600i trace.
      demoDamageTimer = setTimeout(() => {
        demoUnderFire = false;
        demoDamageTimer = null;
        renderAlerts();
      }, 780);
    }
  }
  advance();
}

function initializeDashboard() {
  initializePowerControls();
  document.querySelector('#quantum-mode-toggle').addEventListener('click', () => {
    if (liveTelemetry) {
      switchFlightMode('quantum');
      return;
    }
    if (dashboardState.quantumThermalPhase === 'off') {
      enableQuantumMode();
    } else {
      cancelQuantumSequence();
    }
  });
  document.querySelector('#quantum-start').addEventListener('click', () => {
    if (liveTelemetry) {
      if (telemetrySourceCommandable()) {
        triggerTelemetryAction('v_toggle_qdrive_engagement');
      }
      return;
    }
    if (isQuantumReady()) {
      startQuantumTravel();
    } else if (dashboardState.quantumThermalPhase === 'traveling') {
      cancelQuantumTravel();
    }
  });
  document.querySelectorAll('[data-control-action]').forEach((button) => {
    button.addEventListener('click', () => handleControlAction(button.dataset.controlAction));
  });
  document.querySelector('[data-lock-toggle]').addEventListener('click', () => {
    if (liveTelemetry) {
      triggerTelemetryActionFromCandidates([
        'v_toggle_all_door_locks',
        'v_toggle_all_doors_lock',
        'v_toggle_door_locks',
        'v_toggle_door_lock',
      ]);
      return;
    }
    dashboardState.controls['door-lock'] = !dashboardState.controls['door-lock'];
    renderControls();
  });
  document.querySelector('[data-light-amp-toggle]').addEventListener('click', () => {
    if (liveTelemetry) {
      triggerTelemetryActionFromCandidates([
        'v_toggle_light_amplification',
        'v_toggle_flight_light_amplification',
        'v_lights_amplification',
      ]);
      return;
    }
    dashboardState.controls['light-amp'] = !dashboardState.controls['light-amp'];
    renderControls();
  });
  document.querySelector('[data-cruise-toggle]').addEventListener('click', () => {
    if (liveTelemetry) {
      void switchCruise();
      return;
    }
    dashboardState.controls.coupled = true;
    dashboardState.controls.cruise = !dashboardState.controls.cruise;
    renderControls();
    renderAlerts();
    updateTopMetrics();
  });
  document.querySelector('#reset-demo').addEventListener('click', resetDemo);
  document.querySelector('#simulate-damage').addEventListener('click', simulateDamage);
  renderDashboard();
}

function updateClock() {
  document.querySelector('#clock').textContent =
    new Date().toLocaleTimeString('zh-CN', { hour12: false });
  tickWalkContract();
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function finiteNumber(value) {
  if (value == null || value === '' || typeof value === 'boolean') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

const F32_MAX = 3.4028234663852886e38;

function instrumentNumber(value) {
  const number = finiteNumber(value);
  return number != null && Math.abs(number) < F32_MAX ? number : null;
}

function telemetryNowMs() {
  if (liveTelemetry && telemetryRuntime.replay?.active) {
    const replayTimestamp = finiteNumber(transportMeta.received_at_unix_ms);
    if (replayTimestamp != null) return replayTimestamp;
  }
  return Date.now();
}

function ratio01(value, fallback = 0) {
  if (isObject(value)) {
    const current = finiteNumber(value.current);
    const max = finiteNumber(value.max);
    if (current == null) return fallback;
    if (max != null && max > 0) return clamp(current / max, 0, 1);
    return clamp(current > 1 ? current / 100 : current, 0, 1);
  }
  const number = finiteNumber(value);
  if (number == null) return fallback;
  return clamp(number > 1 ? number / 100 : number, 0, 1);
}

function mergeTransportPatch(target, patch) {
  if (!isObject(patch)) return target;
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      delete target[key];
    } else if (isObject(value)) {
      if (!isObject(target[key])) target[key] = {};
      mergeTransportPatch(target[key], value);
    } else {
      target[key] = Array.isArray(value) ? value.map((item) => (isObject(item) ? { ...item } : item)) : value;
    }
  }
  return target;
}

function telemetrySourceCommandable() {
  return liveTelemetry && transportStatus.code === 'connected' &&
    ['live', 'mock'].includes(telemetryRuntime.source?.mode);
}

function showTelemetryFeedback(message) {
  telemetryFeedback = String(message || '');
  updateFooterCaption();
  if (telemetryFeedbackTimer) clearTimeout(telemetryFeedbackTimer);
  telemetryFeedbackTimer = setTimeout(() => {
    telemetryFeedback = '';
    updateFooterCaption();
  }, 3200);
}

async function postJson(url, payload) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {}),
  });
  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  if (!response.ok || data.ok === false) {
    throw new Error(data.error || `请求失败 (${response.status})`);
  }
  return data;
}

async function triggerTelemetryAction(actionName, holdMs) {
  if (!telemetrySourceCommandable()) {
    showTelemetryFeedback('当前数据源不能下发控制指令');
    return false;
  }
  try {
    const result = await postJson('/api/actions/trigger', {
      action_name: actionName,
      ...(holdMs == null ? {} : { hold_ms: holdMs }),
    });
    if (!result.ok || (result.status && result.status !== 'Ok')) {
      showTelemetryFeedback(result.error || `指令未执行 · ${result.status}`);
      return false;
    }
    return true;
  } catch (error) {
    showTelemetryFeedback(error.message || String(error));
    return false;
  }
}

// Master mode and operator mode are independent. An RPC acknowledgement
// alone does not mean the operator mode changed.
let pendingMode = null;

function confirmFlightMode() {
  if (!pendingMode) return;
  if (!telemetrySourceCommandable() || !transportState.vehicle ||
      transportState.actor?.state?.operator_mode === pendingMode.target) {
    clearTimeout(pendingMode.timer);
    pendingMode = null;
  }
}

async function switchFlightMode(key) {
  if (!telemetrySourceCommandable() || pendingMode) return;
  const operator = transportState.actor?.state?.operator_mode;
  const master = transportState.vehicle?.master_mode?.mode;
  if (!operator || !master) {
    showTelemetryFeedback('等待飞船模式遥测');
    return;
  }
  const nav = master === 'NAVIGATION';
  let action;
  let target;
  if (key === 'quantum') {
    if (operator === 'QUANTUM_NAVIGATION') {
      action = 'v_master_mode_set_scm';
      target = 'COMBAT';
    } else {
      action = nav ? 'v_set_quantum_mode' : 'v_master_mode_set_nav';
      target = 'QUANTUM_NAVIGATION';
    }
  } else if (key === 'scan' && operator === 'SCANNING') {
    action = nav ? 'v_set_quantum_mode' : 'v_set_guns_mode';
    target = nav ? 'QUANTUM_NAVIGATION' : 'COMBAT';
  } else if (key === 'scan') {
    action = 'v_set_scan_mode';
    target = 'SCANNING';
  } else {
    return;
  }

  const request = { target };
  pendingMode = request;
  const accepted = await triggerTelemetryAction(action);
  if (pendingMode !== request) return;
  if (!accepted) {
    pendingMode = null;
    return;
  }
  request.timer = setTimeout(() => {
    pendingMode = null;
    showTelemetryFeedback('遥测未确认模式切换');
  }, 2500);
  confirmFlightMode();
}

function cruiseAction() {
  if (!actionSource || walkState.occupancy !== 'ship') return null;
  const settings = transportState.vehicle?.flight?.settings;
  // Live recordings report enabled=false even when cruise can be turned on.
  const active = settings?.ifcs_cruise_mode?.active;
  if (typeof active !== 'boolean' || active !== dashboardState.controls.cruise) return null;
  if (!active && settings.ifcs_coupled?.active !== true) return null;
  const action = active ? 'v_ifcs_throttle_set_normal' : 'v_ifcs_throttle_set_sticky';
  if (actionSource.names.has(action)) return action;
  return actionSource.names.has('v_ifcs_throttle_swap_mode') ? 'v_ifcs_throttle_swap_mode' : null;
}

async function switchCruise() {
  const action = cruiseAction();
  if (!action || dashboardState.controlPending.has('cruise')) return;
  dashboardState.controlPending.set('cruise', !dashboardState.controls.cruise);
  const timer = setTimeout(() => {
    clearTelemetryPending('cruise');
    showTelemetryFeedback('遥测未确认定速巡航切换');
    scheduleTelemetryRender();
  }, 2500);
  dashboardState.controlTimers.set('cruise', timer);
  scheduleTelemetryRender();
  const accepted = await triggerTelemetryAction(action);
  if (!accepted && dashboardState.controlTimers.get('cruise') === timer) {
    clearTelemetryPending('cruise');
    scheduleTelemetryRender();
  }
}

// The SDK can publish its actions after the connection event. Retry an empty
// list on heartbeat and keep late responses scoped to their original source.
function syncAllowedActions(retry = false) {
  const mode = telemetrySourceCommandable() && telemetryRuntime.source.connected
    ? telemetryRuntime.source.mode : null;
  if (mode !== (actionSource?.mode ?? null)) {
    clearTelemetryPending('cruise');
    actionSource = mode ? { mode, names: new Set() } : null;
    scheduleTelemetryRender();
  } else if (!retry) {
    return;
  }
  if (actionSource && !actionSource.names.size && !actionSource.loading) {
    actionSource.loading = loadAllowedActions(actionSource);
  }
}

async function loadAllowedActions(source) {
  try {
    const response = await fetch('/api/actions');
    if (response.ok) {
      const actions = await response.json();
      if (source === actionSource && Array.isArray(actions)) {
        source.names = new Set(actions.map((action) => action.action_name).filter(Boolean));
        scheduleTelemetryRender();
      }
    }
  } catch {
    // The connection status rendered above already exposes telemetry failures.
  } finally {
    source.loading = null;
  }
}

async function triggerTelemetryActionFromCandidates(candidates) {
  syncAllowedActions(true);
  const source = actionSource;
  if (!source) {
    showTelemetryFeedback('当前数据源不能下发控制指令');
    return false;
  }
  if (source.loading) await source.loading;
  if (source !== actionSource) return false;
  const actionName = candidates.find((candidate) => source.names.has(candidate));
  if (!actionName) {
    showTelemetryFeedback('当前游戏未提供这项指令');
    return false;
  }
  return triggerTelemetryAction(actionName);
}

function clearTelemetryPending(key) {
  dashboardState.controlPending.delete(key);
  const timer = dashboardState.controlTimers.get(key);
  if (timer) clearTimeout(timer);
  dashboardState.controlTimers.delete(key);
}

function reconcileTelemetryTransition(key, finalValue, reached) {
  if (reached) {
    clearTelemetryPending(key);
    return;
  }
  if (!dashboardState.controlPending.has(key)) return;
  const desired = dashboardState.controlPending.get(key);
  if (desired === finalValue) clearTelemetryPending(key);
}

// Compare raw samples, never interpolated values or the simulated NAV drain.
function trackImpacts(vehicle, sourceChanged) {
  const previous = previousImpactSample;
  const ship = vehicle?.class_name || vehicle?.name;
  if (!ship || walkState.view !== 'ship' || reduceMotion) {
    previousImpactSample = null;
    impactFlashes.clear();
    lastImpact.clear();
    return;
  }
  const time = finiteNumber(transportMeta.received_at_unix_ms) ?? performance.now();
  const { health, shields, power } = vehicle;
  const faces = shields?.faces ?? [];
  const powered = power?.shield_generators && power?.shield_emitters &&
    vehicle.master_mode?.mode !== 'NAVIGATION' && !dashboardState.quantumActive;
  previousImpactSample = { ship, time, health, powered, faces: [...faces], level: shields?.level };
  if (sourceChanged || previous?.ship !== ship || time < previous.time || time - previous.time > 1000) {
    impactFlashes.clear();
    lastImpact.clear();
    return;
  }
  if (health != null && previous.health != null && health < previous.health) flashImpact('hull');
  if (!powered || !previous.powered || !/^(MAJOR|MINOR)_/.test(vehicle.annunciators?.hit) ||
      previous.faces.length !== faces.length) return;
  if (faces.length === 4 || faces.length === 2) {
    faces.forEach((ratio, index) => {
      if (ratio < previous.faces[index]) flashImpact(SHIELD_SEGMENTS[index].key);
    });
  } else if (shields?.level != null && shields.level < previous.level) {
    SHIELD_SEGMENTS.forEach(({ key }) => flashImpact(key));
  }
}

function mapTelemetryVehicle(vehicle) {
  dashboardState.telemetryVehicle = vehicle;
  Object.assign(dashboardState.controls, INITIAL_CONTROLS);
  vehicle ??= {};
  const previousShields = {
    front: state.front,
    right: state.right,
    back: state.back,
    left: state.left,
  };
  const faces = Array.isArray(vehicle.shields?.faces) ? vehicle.shields.faces : [];
  if (faces.length >= 4) {
    // SDK order: Front, Back, Left, Right.
    state.front = ratio01(faces[0], 0);
    state.back = ratio01(faces[1], 0);
    state.left = ratio01(faces[2], 0);
    state.right = ratio01(faces[3], 0);
  } else if (vehicle.shields?.level != null) {
    const level = ratio01(vehicle.shields.level, 0);
    state.front = level;
    state.right = level;
    state.back = level;
    state.left = level;
  } else {
    state.front = state.right = state.back = state.left = 0;
  }
  const overallShield = vehicle.shields?.level == null
    ? null
    : ratio01(vehicle.shields.level, 0);
  if (overallShield === 0) {
    state.front = state.right = state.back = state.left = 0;
  }
  quantumShieldRaw = {
    front: state.front,
    right: state.right,
    back: state.back,
    left: state.left,
  };
  if (dashboardState.telemetryOperatorMode === 'QUANTUM_NAVIGATION') {
    Object.keys(previousShields).forEach((key) => {
      state[key] = Math.min(previousShields[key], state[key]);
    });
  }
  if (vehicle.health != null) state.hull = ratio01(vehicle.health, state.hull);

  const instruments = vehicle.flight?.instruments;
  // The SDK can keep reporting the last compass reading long after radar is lost.
  const radarAltitude = instrumentNumber(instruments?.radar_altitude);
  const heading = instrumentNumber(instruments?.heading);
  dashboardState.flight.radarAltitude = radarAltitude;
  dashboardState.flight.heading = radarAltitude != null && heading != null && heading >= 0 && heading <= 360
    ? heading % 360 : null;
  if (isObject(instruments)) {
    const speed = finiteNumber(instruments.speed);
    const vertical = finiteNumber(instruments.vertical_speed_indicator);
    const gRaw = finiteNumber(instruments.g_meter?.current);
    if (speed != null) dashboardState.flight.speed = speed;
    if (vertical != null) dashboardState.flight.verticalSpeed = vertical;
    if (gRaw != null) {
      dashboardState.flight.gLoad = gRaw > 15 ? dashboardState.flight.gLoad : Math.max(0, gRaw);
    }
    if (instruments.hydrogen_fuel != null) {
      dashboardState.hydrogenFuel = ratio01(instruments.hydrogen_fuel, dashboardState.hydrogenFuel);
    }
    if (instruments.quantum_fuel != null) {
      dashboardState.quantumFuel = ratio01(instruments.quantum_fuel, dashboardState.quantumFuel);
    }
  }

  POWER_DEFINITIONS.forEach(({ key }) => {
    dashboardState.powers[key] = vehicle.power?.[key] === true;
  });

  const gear = String(vehicle.flight?.state?.gear || '').toUpperCase();
  dashboardState.telemetryIntermediate.delete('gear');
  if (gear === 'DEPLOYED' || gear === 'RETRACTED') {
    dashboardState.controls.gear = gear === 'DEPLOYED';
    reconcileTelemetryTransition('gear', dashboardState.controls.gear, true);
  } else if (gear === 'DEPLOYING' || gear === 'RETRACTING') {
    const desired = gear === 'DEPLOYING';
    dashboardState.telemetryIntermediate.add('gear');
    dashboardState.controls.gear = desired;
    reconcileTelemetryTransition('gear', desired, true);
  }

  const doorOpen = String(vehicle.doors?.open_state || '').toUpperCase();
  dashboardState.telemetryIntermediate.delete('doors');
  if (doorOpen === 'OPENED' || doorOpen === 'CLOSED') {
    dashboardState.controls.doors = doorOpen === 'OPENED';
    reconcileTelemetryTransition('doors', dashboardState.controls.doors, true);
  } else if (doorOpen === 'OPENING' || doorOpen === 'CLOSING') {
    const desired = doorOpen === 'OPENING';
    dashboardState.telemetryIntermediate.add('doors');
    dashboardState.controls.doors = desired;
    reconcileTelemetryTransition('doors', desired, true);
  }
  dashboardState.controls['door-lock'] = String(vehicle.doors?.lock_state).toUpperCase() === 'LOCKED';
  const settings = vehicle.flight?.settings;
  const active = entry => (entry?.active ?? entry?.enabled) === true;
  dashboardState.controls.coupled = active(settings?.ifcs_coupled);
  dashboardState.controls.cruise = settings?.ifcs_cruise_mode?.active === true;
  dashboardState.controls['light-amp'] = settings?.flight_light_amplification === true;
  dashboardState.controls.lights = vehicle.lights_enabled === true;
  dashboardState.telemetryAnnunciators = vehicle.annunciators ?? null;
}

function mapTelemetryQuantum(actorState, vehicle) {
  const quantum = isObject(vehicle?.quantum_travel) ? vehicle.quantum_travel : {};
  const stateName = String(quantum.state || 'OFF').toUpperCase();
  const operator = String(actorState?.operator_mode || dashboardState.telemetryOperatorMode || '').toUpperCase();
  const active =
    operator === 'QUANTUM_NAVIGATION' ||
    ['ALIGNING', 'TRAVELING', 'COOLDOWN'].includes(stateName);
  dashboardState.quantumActive = active;
  dashboardState.quantumCooling = stateName === 'COOLDOWN';
  const spool = clamp(finiteNumber(quantum.spool_ratio) ?? 0, 0, 1);
  const calibration = clamp(finiteNumber(quantum.calibration_ratio) ?? 0, 0, 1);

  dashboardState.quantumRoute = {
    destination: quantum.destination?.display_name || '',
    etaSeconds: finiteNumber(quantum.eta_seconds),
    distanceMeters: finiteNumber(quantum.remaining_distance_m),
  };
  if (!active) {
    dashboardState.quantumThermalPhase = 'off';
    dashboardState.quantumThermalProgress = 0;
    dashboardState.quantumCalibrationActive = false;
    dashboardState.quantumCalibrationProgress = 0;
    return;
  }
  if (stateName === 'TRAVELING') {
    dashboardState.quantumThermalPhase = 'traveling';
    dashboardState.quantumThermalProgress = 0;
  } else if (stateName === 'IDLE' && !quantum.destination &&
      ['traveling', 'arrived'].includes(dashboardState.quantumThermalPhase) &&
      spool >= 0.999 && calibration >= 0.999) {
    // Arrival can briefly retain both completed ratios before COOLDOWN.
    dashboardState.quantumThermalPhase = 'arrived';
    dashboardState.quantumThermalProgress = 0;
  } else if (spool >= 0.999) {
    dashboardState.quantumThermalPhase = 'spooled';
    dashboardState.quantumThermalProgress = 1;
  } else {
    dashboardState.quantumThermalPhase = 'spooling';
    dashboardState.quantumThermalProgress = spool;
  }
  dashboardState.quantumCalibrationActive = calibration > 0 && calibration < 0.999;
  dashboardState.quantumCalibrationProgress = calibration;
}

function stopQuantumShieldDrain() {
  if (quantumShieldDrainTimer !== null) {
    clearInterval(quantumShieldDrainTimer);
    quantumShieldDrainTimer = null;
  }
  quantumShieldDrain = null;
}

function applyQuantumShieldDrain(now) {
  if (!quantumShieldDrain) return;
  const elapsed = Math.max(0, now - quantumShieldDrain.startedAt);
  const floor = elapsed / QUANTUM_SHIELD_DRAIN_MS;
  let changed = false;
  for (const key of ['front', 'right', 'back', 'left']) {
    const target = Math.max(0, Math.min(
      quantumShieldRaw[key],
      quantumShieldDrain.start[key] - floor,
    ));
    if (state[key] !== target) {
      state[key] = target;
      changed = true;
    }
  }
  if (changed) render();
}

function updateQuantumShieldDrain(active) {
  const eligible = active && liveTelemetry &&
    telemetryRuntime.source?.mode === 'live' && telemetrySourceCommandable();
  if (!eligible) {
    stopQuantumShieldDrain();
    return;
  }
  const now = performance.now();
  if (!quantumShieldDrain) {
    quantumShieldDrain = {
      startedAt: now,
      start: { ...quantumShieldRaw },
    };
    quantumShieldDrainTimer = setInterval(() => {
      if (telemetryRuntime.source?.mode !== 'live' || !telemetrySourceCommandable()) {
        stopQuantumShieldDrain();
        return;
      }
      applyQuantumShieldDrain(performance.now());
    }, 50);
  }
  applyQuantumShieldDrain(now);
}

function mapTelemetryActor(actor) {
  if (!isObject(actor)) return;
  const actorState = actor.state;
  if (isObject(actorState)) {
    if (actorState.player_name) walkState.playerName = actorState.player_name;
    if (actorState.uec_balance != null) {
      const balance = finiteNumber(actorState.uec_balance);
      if (balance != null) walkState.uecBalance = balance;
    }
    if (actorState.locomotion) {
      hasActorOccupancy = true;
      walkState.locomotion = actorState.locomotion;
      if (['ON_FOOT', 'EVA'].includes(actorState.locomotion)) {
        if (walkState.seatName) presentation.hintSeat(null);
        walkState.seatName = '';
        shipIdentityKnown = false;
      } else if (typeof actorState.seat_name === 'string') {
        const seatName = actorState.seat_name.trim();
        if (seatName && seatName !== walkState.seatName) {
          walkState.seatName = seatName;
          if (actorState.locomotion === 'SEATED') presentation.hintSeat(seatName);
          shipIdentityKnown = false;
        }
      }
      const suggested = ['ON_FOOT', 'EVA'].includes(actorState.locomotion)
        ? 'walk'
        : actorState.locomotion === 'SEATED'
          ? 'ship'
          : null;
      if (suggested && suggested !== walkState.autoSuggestedView) {
        walkState.autoSuggestedView = suggested;
        walkState.manualView = null;
      }
      if (suggested) walkState.occupancy = suggested === 'ship' ? 'ship' : 'walk';
    }
    const location = actorState.location;
    if (isObject(location) && Array.isArray(location.hierarchy) && location.hierarchy.length) {
      const names = location.hierarchy.map((entry) => entry?.display_name || entry?.id || '').filter(Boolean);
      const last = location.hierarchy[location.hierarchy.length - 1];
      walkState.location = {
        path: names.slice(0, -1).join(' / '),
        name: last?.display_name || last?.id || '未知地点',
        english: String(last?.id || '').replaceAll('_', ' '),
      };
      walkState.jurisdiction = location.jurisdiction?.display_name || '无管辖';
      walkState.armisticeZone = Boolean(location.armistice_zone);
    }
    const tracked = actorState.tracked_contract;
    if (tracked && isObject(tracked.details)) {
      const details = tracked.details;
      walkState.contractTracked = true;
      walkState.contract = {
        title: details.title || '未命名合约',
        giver: details.giver_name || '未知发布人',
        objective: details.current_objective?.text || '无当前目标',
        completed: Math.max(0, Math.floor(finiteNumber(details.objectives_completed) ?? 0)),
        total: Math.max(0, Math.floor(finiteNumber(details.objectives_total) ?? 0)),
        endsAtUnixMs: finiteNumber(details.ends_at_unix_ms),
        remainingSeconds: 0,
      };
    } else if (!tracked) {
      walkState.contractTracked = false;
    }
  }
  const vitals = actor.vitals;
  if (isObject(vitals)) {
    if (vitals.health != null) walkState.vitals.health = ratio01(vitals.health, walkState.vitals.health);
    if (vitals.oxygen != null) walkState.vitals.oxygen = ratio01(vitals.oxygen, walkState.vitals.oxygen);
    if (vitals.hunger != null) walkState.vitals.hunger = ratio01(vitals.hunger, walkState.vitals.hunger);
    if (vitals.thirst != null) walkState.vitals.thirst = ratio01(vitals.thirst, walkState.vitals.thirst);
    const bodyTemperature = finiteNumber(vitals.body_temperature?.current ?? vitals.body_temperature);
    if (bodyTemperature != null) walkState.vitals.bodyTemperature = bodyTemperature;
    const heartRate = finiteNumber(vitals.heart_rate);
    if (heartRate != null) walkState.vitals.heartRate = heartRate;
    const gravity = finiteNumber(vitals.gravity);
    if (gravity != null) walkState.environment.gravity = gravity;
    const pressure = finiteNumber(vitals.pressure);
    if (pressure != null) walkState.environment.pressure = pressure;
  }
  const environment = actor.environment;
  if (isObject(environment)) {
    const temperature = finiteNumber(environment.external_temperature);
    if (temperature != null) walkState.environment.temperature = temperature;
    const radiation = finiteNumber(environment.ambient_radiation_rate);
    if (radiation != null) walkState.environment.radiation = radiation;
    if (typeof environment.breathable_atmosphere === 'boolean') {
      walkState.environment.breathable = environment.breathable_atmosphere;
    }
  }
}

// Compare small, mapped instrument values only. Transport patches mutate nested
// objects in place, so retaining their references would miss subsequent changes.
const renderedValues = new Map();
function renderChanged(draw, ...values) {
  const signature = JSON.stringify(values);
  if (renderedValues.get(draw) === signature) return;
  draw();
  renderedValues.set(draw, signature);
}

let telemetryFrame = null;
function scheduleTelemetryRender() {
  if (telemetryFrame !== null) return;
  telemetryFrame = requestAnimationFrame(() => {
    telemetryFrame = null;
    applyTelemetryState();
  });
}

function serverRegion(shard) {
  const region = shard?.split('_')[1] || '';
  if (/^us/.test(region)) return '美服';
  if (/^eu/.test(region)) return '欧服';
  if (/^apse2/.test(region)) return '澳服';
  if (/^ap/.test(region)) return '亚服';
  return '未知区服';
}

const serverDebug = document.querySelector('#server-debug');

function renderServerDebug() {
  const enabled = telemetryRuntime.presentation?.show_server_debug;
  const active = telemetryRuntime.source?.mode === 'replay' || telemetrySourceCommandable();
  const debug = enabled && active ? transportState.game?.debug : null;
  const server = debug?.server;
  const visible = Boolean(debug && debug.shard_id !== 'local_shard' && (debug.shard_id || server));
  if (serverDebug.hidden === visible) serverDebug.hidden = !visible;
  if (!visible) return;
  const fps = Number.isFinite(server?.fps) ? server.fps.toFixed(1) : '—';
  const text = `${serverRegion(debug.shard_id)} · FPS ${fps} · 卡顿 ${server?.hitch_count ?? '—'}`;
  if (serverDebug.textContent !== text) serverDebug.textContent = text;
}

function applyTelemetryState() {
  renderServerDebug();
  confirmFlightMode();
  if (!liveTelemetry) return;
  const mode = telemetryRuntime.source?.mode;
  const sourceChanged = renderedSourceMode !== mode;
  renderedSourceMode = mode;
  const hasData = telemetryRuntime.source?.mode === 'replay' || telemetrySourceCommandable();
  const root = hasData ? transportState : {};
  const actor = isObject(root.actor) ? root.actor : null;
  const vehicle = isObject(root.vehicle) ? root.vehicle : null;
  const previous = walkState.occupancy;
  // transportState already includes all patches. Missing fields now mean off.
  dashboardState.telemetryOperatorMode = String(actor?.state?.operator_mode || '').toUpperCase();
  dashboardState.operatorMode = dashboardState.telemetryOperatorMode.toLowerCase();
  mapTelemetryVehicle(vehicle);
  if (sourceChanged && mode !== 'replay' && !vehicle?.shields) {
    if (healthTweenFrame !== null) {
      cancelAnimationFrame(healthTweenFrame);
      healthTweenFrame = null;
    }
    for (const key of ['front', 'right', 'back', 'left']) {
      state[key] = 0;
      healthDisplayState[key] = 0;
      healthTargetState[key] = 0;
    }
    renderHealth(healthDisplayState);
  }
  if (!vehicle) {
    for (const key of ['gear', 'doors', 'atc']) clearTelemetryPending(key);
    dashboardState.atcState = 'idle';
  }
  if (actor) mapTelemetryActor(actor);
  const cruise = cruiseAction();
  reconcileTelemetryTransition('cruise', dashboardState.controls.cruise, !cruise || sourceChanged);
  if (vehicle && vehicleHasIdentity(vehicle)) {
    shipIdentityKnown = true;
  } else if (walkState.occupancy === 'ship' && previous !== 'ship') {
    shipIdentityKnown = false;
  }
  shipProjection?.select(walkState.occupancy === 'walk' ? null : vehicle);
  presentation.sync(vehicle, previous !== walkState.occupancy, shipIdentityKnown);
  mapTelemetryQuantum(actor?.state, vehicle);
  updateQuantumShieldDrain(dashboardState.quantumActive);

  if (selectedView() !== walkState.view) {
    if (healthTweenFrame !== null) {
      cancelAnimationFrame(healthTweenFrame);
      healthTweenFrame = null;
    }
    renderedValues.clear();
    renderView();
  }
  trackImpacts(vehicle, sourceChanged);
  trackShieldMotion(vehicle);
  if (walkState.view === 'walk') {
    renderChanged(renderTopbar, walkState.playerName, walkState.locomotion);
    renderChanged(renderWalkVitals, walkState.vitals);
    renderChanged(renderWalkEnvironment, walkState.environment, walkState.locomotion);
    renderChanged(renderWalkLocation, walkState.location, walkState.jurisdiction,
      walkState.armisticeZone, walkState.uecBalance);
    renderChanged(renderWalkContract, walkState.contractTracked, walkState.contract);
    if (telemetryRuntime.replay?.active) renderContractCountdown();
    return;
  }
  const ship = dashboardState;
  renderChanged(renderTopbar, ship.telemetryVehicle?.name,
    ship.telemetryVehicle?.master_mode?.mode, ship.quantumThermalPhase, ship.controls.cruise);
  renderChanged(render, state);
  renderChanged(renderAlerts, annunciators() || {});
  renderChanged(renderFlight, ship.flight);
  renderChanged(renderPower, ship.powers);
  renderChanged(renderQuantum, ship.quantumCooling, ship.quantumThermalPhase, ship.quantumThermalProgress,
    ship.quantumCalibrationActive, ship.quantumCalibrationProgress, ship.quantumRoute,
    telemetrySourceCommandable());
  renderChanged(renderControls, ship.controls, ship.operatorMode, ship.atcState, cruise,
    [...ship.controlPending], [...ship.telemetryIntermediate]);
  renderChanged(renderFuels, ship.hydrogenFuel, ship.quantumFuel);
}

function updateFooterCaption() {
  const caption = document.querySelector('#footer-caption');
  if (!liveTelemetry) return;
  if (telemetryFeedback) {
    caption.textContent = telemetryFeedback;
    return;
  }
  if (telemetryRuntime.replay?.active) {
    caption.textContent = `回放 · ${telemetryRuntime.replay.name || ''}`;
    return;
  }
  const source = telemetryRuntime.source || {};
  if (source.mode === 'live') {
    caption.textContent = source.connected ? '实时遥测' : '实时遥测未连接';
  } else if (source.mode === 'mock') {
    caption.textContent = '模拟遥测';
  } else {
    caption.textContent = '等待遥测连接';
  }
}

function syncDisplayMode() {
  const demo = telemetryRuntime.source?.mode === 'demo';
  const useTelemetry = !demo;
  if (liveTelemetry === useTelemetry) return;
  stopQuantumShieldDrain();
  liveTelemetry = useTelemetry;
  shipProjection?.select(demo ? presentation.demoVehicle : null);
  renderedSourceMode = '';
  presentation.leave();
  renderedValues.clear();
  shipIdentityKnown = false;
  hasActorOccupancy = false;
  Object.assign(walkState, initialWalkState());
  dashboardState.telemetryVehicle = null;
  dashboardState.telemetryAnnunciators = null;
  dashboardState.telemetryIntermediate.clear();
  if (pendingMode) clearTimeout(pendingMode.timer);
  pendingMode = null;
  telemetryFeedback = '';
  document.querySelector('.footer-actions').hidden = !demo;
  resetDemo();
  renderWalk();
  renderView();
}

function renderTelemetryRuntime() {
  telemetryRuntime = isObject(telemetryRuntime) ? telemetryRuntime : {};
  renderServerDebug();
  const source = telemetryRuntime.source || {};
  const label = document.querySelector('#connection-label');
  const dot = document.querySelector('#connection-dot');
  dot.classList.remove('is-live', 'is-mock', 'is-replay', 'is-offline', 'is-error');
  if (source.mode === 'demo') {
    label.textContent = '交互 Demo';
    dot.classList.add('is-mock');
  } else if (source.mode === 'live') {
    const code = source.status?.code || transportStatus?.code;
    if (source.connected) {
      label.textContent = '实时遥测';
      dot.classList.add('is-live');
    } else if (code === 'unauthenticated') {
      label.textContent = '口令被拒绝';
      dot.classList.add('is-error');
    } else if (code === 'connecting') {
      label.textContent = '连接中';
      dot.classList.add('is-live');
    } else {
      label.textContent = '实时遥测离线';
      dot.classList.add('is-offline');
    }
  } else if (source.mode === 'mock') {
    label.textContent = '模拟遥测';
    dot.classList.add('is-mock');
  } else if (source.mode === 'replay') {
    label.textContent = '回放';
    dot.classList.add('is-replay');
  } else {
    label.textContent = '未连接';
    dot.classList.add('is-offline');
  }

  updateFooterCaption();
  syncAllowedActions();
}

function connectTelemetryEvents() {
  telemetryEventSource = new EventSource('/events');
  telemetryEventSource.addEventListener('snapshot', (event) => {
    try {
      const payload = JSON.parse(event.data);
      const revision = Number(payload.revision || 0);
      resetShieldMotion();
      previousImpactSample = null;
      // A reconnect may reach a restarted hub with a lower revision.
      transportRevision = revision;
      transportState = isObject(payload.state) ? payload.state : {};
      transportMeta = isObject(payload.meta) ? payload.meta : {};
      transportStatus = isObject(payload.status) ? payload.status : transportStatus;
      syncAllowedActions();
      scheduleTelemetryRender();
    } catch (error) {
      console.warn('Invalid telemetry snapshot', error);
    }
  });
  telemetryEventSource.addEventListener('patch', (event) => {
    try {
      const payload = JSON.parse(event.data);
      const revision = Number(payload.revision || 0);
      if (revision <= transportRevision) return;
      transportRevision = revision;
      mergeTransportPatch(transportState, payload.patch);
      if (isObject(payload.meta)) Object.assign(transportMeta, payload.meta);
      scheduleTelemetryRender();
    } catch (error) {
      console.warn('Invalid telemetry patch', error);
    }
  });
  const updateStatus = (event) => {
    try {
      const payload = JSON.parse(event.data);
      if (isObject(payload.status) && payload.status.code !== transportStatus.code) {
        transportStatus = payload.status;
        scheduleTelemetryRender();
      }
      if (isObject(payload.meta)) Object.assign(transportMeta, payload.meta);
      renderTelemetryRuntime();
      if (event.type === 'heartbeat') syncAllowedActions(true);
    } catch (error) {
      console.warn('Invalid telemetry status', error);
    }
  };
  telemetryEventSource.addEventListener('status', updateStatus);
  telemetryEventSource.addEventListener('heartbeat', updateStatus);
  telemetryEventSource.addEventListener('runtime', (event) => {
    try {
      const previousMode = telemetryRuntime.source?.mode;
      telemetryRuntime = JSON.parse(event.data);
      syncDisplayMode();
      if (previousMode !== telemetryRuntime.source?.mode) scheduleTelemetryRender();
      renderTelemetryRuntime();
    } catch (error) {
      console.warn('Invalid runtime event', error);
    }
  });
  telemetryEventSource.onopen = () => renderTelemetryRuntime();
  telemetryEventSource.onerror = () => {
    transportState = {};
    transportStatus = { code: 'disconnected' };
    syncAllowedActions();
    scheduleTelemetryRender();
    document.querySelector('#connection-label').textContent = '页面已断开';
    document.querySelector('#connection-dot').className = 'live-dot is-error';
  };
}

async function initializeTelemetryBackend() {
  let session;
  try {
    const response = await fetch('/api/session');
    if (response.status === 404) {
      // Static previews have no hub session.
      telemetryRuntime.source.mode = 'demo';
      syncDisplayMode();
      return;
    }
    if (response.ok) session = await response.json();
  } catch {
    // The event stream can recover the current snapshot and runtime.
  }
  if (!isObject(session?.runtime)) {
    renderTelemetryRuntime();
    connectTelemetryEvents();
    return;
  }
  telemetryRuntime = session.runtime;
  syncDisplayMode();
  transportRevision = Number(session.revision || 0);
  transportState = isObject(session.state) ? session.state : {};
  transportMeta = isObject(session.meta) ? session.meta : {};
  transportStatus = isObject(session.status) ? session.status : transportStatus;
  connectTelemetryEvents();
  renderTelemetryRuntime();
  scheduleTelemetryRender();
}

function initializeScreenToggle() {
  const button = document.querySelector('#screen-toggle');
  if (!button) return;
  if (!document.fullscreenEnabled || typeof document.documentElement.requestFullscreen !== 'function') {
    button.hidden = true;
    return;
  }
  const sync = () => {
    const active = Boolean(document.fullscreenElement);
    const label = active ? '退出全屏' : '全屏显示';
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
    button.setAttribute('aria-label', label);
    button.title = label;
  };
  document.addEventListener('fullscreenchange', sync);
  button.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      }
    } catch (error) {
      console.warn('Fullscreen request was rejected', error);
    }
    sync();
  });
  sync();
}

document.querySelector('.footer-actions').hidden = liveTelemetry;
initializeDashboard();
initializeWalk();
initializeWalkLocationFit();
createShieldScene();
initializeScreenToggle();
initializeScreenWake();
presentation.initialize({
  feedback: showTelemetryFeedback,
  redraw() {
    shieldWarmupPending = true;
    shieldSegments.forEach(segment => { segment.ratio = null; });
    renderHealth();
    renderFlight();
    renderQuantum();
    renderTopbar();
  },
});
render();
renderWalk();
renderView();
updateClock();
window.updateShieldDynamics = updateShieldDynamics;
if (!standaloneDemo) initializeTelemetryBackend();

setInterval(updateClock, 1000);
setInterval(updateFlightDemo, 850);
