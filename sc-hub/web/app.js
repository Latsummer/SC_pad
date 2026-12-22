import * as THREE from './vendor/three.module.min.js';

// The preview override only changes presentation. Vehicle data stays authoritative.
const displayOptions = new URLSearchParams(location.search);
const previewTheme = displayOptions.get('theme');
const themeTrigger = document.querySelector('.brand-mark');
const themePicker = document.querySelector('#theme-picker');
const demo = displayOptions.get('demo') === '1';
let shipClass = '';
let usePreview = true;
let shipIdentityKnown = false;
let hasActorOccupancy = false;

function matchedTheme(vehicle) {
  if (demo || (usePreview && ['origin', 'rsi-mk2'].includes(previewTheme))) return shipTheme.initial;
  return /^(?:orig(?:in)?(?:$|[ _-]|jumpworks)|起源)/i.test(vehicle?.manufacturer?.trim()) ||
    /^orig(?:in)?_/i.test(vehicle?.class_name) ? 'origin' : 'rsi-mk2';
}

function vehicleHasIdentity(vehicle) {
  return Boolean(
    vehicle?.class_name?.trim?.() ||
    vehicle?.manufacturer?.trim?.()
  );
}

function toggleThemePicker(open) {
  themePicker.hidden = !open;
  themeTrigger.setAttribute('aria-expanded', String(open));
}
themeTrigger.addEventListener('click', () => toggleThemePicker(themePicker.hidden));
themePicker.addEventListener('click', event => {
  const button = event.target.closest('[data-ship-theme]');
  if (!button) return;
  const theme = button.dataset.shipTheme;
  if (!shipTheme.save({ theme, shipClass })) showTelemetryFeedback('浏览器无法保存主题，仅本次生效');
  applyShipTheme(theme);
  if (document.documentElement.dataset.view === 'ship' && !reduceMotion) {
    if (theme === 'origin') void playOriginReveal();
    else void playManufacturerReveal();
  }
  toggleThemePicker(false);
  themeTrigger.focus({ preventScroll: true });
});
document.addEventListener('pointerdown', event => {
  if (!themePicker.hidden && !themePicker.contains(event.target) && !themeTrigger.contains(event.target)) {
    toggleThemePicker(false);
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !themePicker.hidden) {
    toggleThemePicker(false);
    themeTrigger.focus();
  }
});

function syncShipTheme(vehicle, previousOccupancy) {
  const boarded = previousOccupancy !== walkState.occupancy;
  const current = vehicle?.class_name || '';
  const trackedClass = shipTheme.saved?.shipClass || shipClass;
  const changedShip = Boolean(current && trackedClass && current !== trackedClass);
  if (boarded || changedShip) {
    shipTheme.save(null);
    usePreview = false;
    toggleThemePicker(false);
  }
  if (current) shipClass = current;
  if (!vehicle || !shipIdentityKnown) {
    const resetTheme = shipTheme.saved?.theme;
    if (boarded && resetTheme && resetTheme !== document.documentElement.dataset.theme) {
      applyShipTheme(resetTheme);
    }
    return;
  }
  const automaticTheme = matchedTheme(vehicle);
  const manual = Boolean(shipTheme.saved?.manual);
  const theme = manual ? shipTheme.saved.theme : automaticTheme;
  if (!manual && (
    shipTheme.saved?.theme !== automaticTheme ||
    shipTheme.saved?.manual ||
    shipTheme.saved?.shipClass !== current
  )) {
    shipTheme.remember(automaticTheme, current);
  }
  if (theme !== document.documentElement.dataset.theme) applyShipTheme(theme);
}

function applyShipTheme(theme) {
  const root = document.documentElement;
  themePicker.querySelectorAll('button').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.shipTheme === theme));
  });
  if (theme === 'origin' && root.classList.contains('is-manufacturer-revealing')) {
    cancelManufacturerReveal();
  }
  if (theme !== 'origin') cancelOriginReveal();
  root.dataset.theme = theme;
  if (theme === 'origin') {
    import('./origin-glass.js?v=origin-glass-4').then(module => module.refreshGlass()).catch(console.warn);
  }
  shieldSegments.forEach(segment => { segment.ratio = null; });
  renderHealth();
  renderTopbar();
}

const mk2 = true;

const ALERT_DEFINITIONS = [
  { key: 'power', name: '电源' },
  { key: 'weapons', name: '武器' },
  { key: 'engines', name: '推进' },
  { key: 'shields', name: '护盾' },
  { key: 'coolers', name: '冷却' },
  { key: 'quantum', name: '量子' },
  { key: 'radar', name: '雷达' },
  { key: 'proximity', name: '碰撞' },
  { key: 'hit', name: '受击' },
  { key: 'missile', name: '导弹' },
];

const POWER_DEFINITIONS = [
  { key: 'powerplants', label: '总电源', group: 'primary', initial: true },
  { key: 'shield_generators', label: '护盾', group: 'primary', initial: true },
  { key: 'engines', label: '引擎', group: 'primary', initial: true },
  { key: 'weapons', label: '武器', group: 'primary', initial: true },
  { key: 'coolers', label: '冷却', group: 'secondary', initial: false, readonly: true },
  { key: 'life_support', label: '生保', group: 'secondary', initial: true, readonly: true },
  { key: 'gravity_generators', label: '重力', group: 'secondary', initial: true, readonly: true },
  { key: 'sensors', label: '传感器', group: 'secondary', initial: true, readonly: true },
  { key: 'shield_emitters', label: '发射器', group: 'secondary', initial: true, readonly: true },
];

const INITIAL_CONTROLS = {
  gear: true,
  doors: false,
  'door-lock': true,
  coupled: true,
  lights: true,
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
  spooling: 6500,
  calibration: 8600,
  traveling: 6500,
  cooling: 6500,
};
const QUANTUM_ROUTE = {
  destination: '新巴贝奇',
  etaSeconds: 42,
  distanceMeters: 1840000,
};

let liveTelemetry = false;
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
let allowedActionNames = [];
let telemetryEventSource = null;
let telemetryFeedback = '';
let telemetryFeedbackTimer = null;

const dashboardState = {
  damaged: false,
  controls: { ...INITIAL_CONTROLS },
  operatorMode: 'combat',
  powers: Object.fromEntries(
    POWER_DEFINITIONS.map(({ key, initial }) => [key, initial]),
  ),
  hydrogenFuel: 0.99,
  quantumFuel: 1,
  atcState: 'idle',
  controlTimers: new Map(),
  controlPending: new Map(),
  quantumThermalPhase: 'off',
  quantumThermalProgress: 0,
  quantumThermalStartedAt: 0,
  quantumCalibrationActive: false,
  quantumCalibrationProgress: 0,
  quantumCalibrationStartedAt: 0,
  quantumAfterCooldown: 'spooling',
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

const walkState = {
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
let shieldRenderer = null;
let shieldScene = null;
let shieldCamera = null;
let shipGroup = null;
let shieldRenderPending = false;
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
  if (mk2) return value < 0.3 ? "#ff7980" : value < 0.6 ? "#ffb275" : "#e1e7ff";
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

  if (mk2 && value >= 0.6) {
    const healthy = document.documentElement.dataset.theme === 'origin'
      ? [0.5, 0.96, 1] : [0.39, 0.55, 1];
    color = healthy.map((channel, i) => channel + (yellow[i] - channel) * ((1 - value) / 0.4));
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
    drawColor: mk2 ? '#a7b6d8' : '#aaa394',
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
    font: mk2 ? '500 135px Arial, sans-serif' : '700 150px "IBM Plex Mono", monospace',
    planeWidth: 1.25,
    planeHeight: 0.55,
    canvasWidth: 512,
    canvasHeight: 224,
    glow: mk2 ? 0 : 24,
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
    drawColor: mk2 ? '#a7b6d8' : '#aaa394',
    planeWidth: 0.86,
    planeHeight: 0.23,
    canvasWidth: 384,
    canvasHeight: 112,
    renderOrder: 10,
  });
  hullTitle.position.set(0, 0.35, 0);
  const hullValue = createCanvasLabelMesh({
    text: '100%',
    font: mk2 ? '600 207px Arial, sans-serif' : '700 210px "IBM Plex Mono", monospace',
    planeWidth: 1.62,
    planeHeight: 0.71,
    canvasWidth: 640,
    canvasHeight: 280,
    glow: mk2 ? 0 : 30,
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
}

function updateShieldDynamics(values = {}) {
  applyShieldDynamics(values);
}

// Flight instruments expose climb rate and heading, not Euler angles.
// Approximate tilt from the flight path and bank from the shortest signed turn.
let lastShieldSample = null;
function trackShieldMotion(vehicle) {
  const instruments = vehicle?.flight?.instruments;
  if (walkState.view !== 'ship' || !instruments || vehicle.flight.state?.is_landed ||
      vehicle.quantum_travel?.state === 'TRAVELING') {
    lastShieldSample = null;
    if (shieldDynamics.pitch || shieldDynamics.lateral) applyShieldDynamics();
    return;
  }

  const heading = finiteNumber(instruments.heading);
  const time = finiteNumber(transportMeta.received_at_unix_ms);
  const speed = finiteNumber(instruments.speed) ?? 0;
  const climb = finiteNumber(instruments.vertical_speed_indicator) ?? 0;
  const previous = lastShieldSample;
  const dt = previous && time != null ? (time - previous.time) / 1000 : 0;
  const sameShip = previous && previous.ship === vehicle.class_name &&
    previous.source === transportMeta.source;
  if (sameShip && dt === 0 && heading === previous.heading && climb === previous.climb) return;
  const continuous = sameShip && dt > 0 && dt <= 0.35;
  const delta = continuous && heading != null && previous.heading != null
    ? ((heading - previous.heading + 540) % 360) - 180 : 0;
  const turnRate = continuous && Math.abs(delta) < 120 * dt ? delta / dt : 0;
  const lateral = Math.abs(turnRate) < 0.5 ? 0 : Math.tanh(turnRate / 24);
  const pitch = Math.abs(climb) < 0.5 ? 0 : clamp(climb / Math.max(20, speed * 0.65), -1, 1);
  lastShieldSample = time == null ? null :
    { time, heading, climb, ship: vehicle.class_name, source: transportMeta.source };
  if (pitch !== shieldDynamics.pitch || lateral !== shieldDynamics.lateral) {
    applyShieldDynamics({ pitch, lateral });
  }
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
  if (liveTelemetry) {
    const raw = dashboardState.telemetryAnnunciators;
    if (raw) {
      const severity = (value) => {
        const state = String(value || 'OFF').toUpperCase();
        if (state.startsWith('MAJOR')) return 'major';
        if (state.startsWith('MINOR')) return 'minor';
        if (state === 'NOMINAL') return 'nominal';
        return 'off';
      };
      return {
        power: severity(raw.pwr),
        weapons: severity(raw.wpn),
        engines: severity(raw.thr),
        shields: severity(raw.shld),
        coolers: severity(raw.cool),
        quantum: severity(raw.qdrv),
        radar: severity(raw.radr),
        proximity: severity(raw.prox),
        hit: severity(raw.hit),
        missile: severity(raw.misl),
      };
    }
  }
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
    quantum: dashboardState.quantumThermalPhase === 'off' ? 'off' : 'nominal',
    radar: dashboardState.powers.sensors ? 'nominal' : 'off',
    proximity: 'major',
    hit: dashboardState.damaged ? 'major' : 'off',
    missile: dashboardState.operatorMode === 'missile' ? 'nominal' : 'off',
  };
}

function renderAlerts() {
  const grid = document.querySelector('#alert-grid');
  const statuses = getAlertStatuses();
  const rawAnnunciators = liveTelemetry ? dashboardState.telemetryAnnunciators : null;
  const rawFor = {
    power: 'pwr',
    weapons: 'wpn',
    engines: 'thr',
    shields: 'shld',
    coolers: 'cool',
    quantum: 'qdrv',
    radar: 'radr',
    proximity: 'prox',
    hit: 'hit',
    missile: 'misl',
  };
  // Keep each lamp mounted so telemetry updates don't restart its pulse.
  ALERT_DEFINITIONS.forEach(({ key, name }, index) => {
    let lamp = grid.children[index];
    if (!lamp) {
      lamp = document.createElement('div');
      const label = document.createElement('span');
      label.textContent = name;
      lamp.append(label);
      grid.append(lamp);
    }
    const flashing = rawAnnunciators
      ? String(rawAnnunciators[rawFor[key]] || '').endsWith('_FLASHING')
      : statuses[key] === 'major';
    const classes = `annunciator ${statuses[key]}${flashing ? ' flashing' : ''}`;
    if (lamp.className !== classes) lamp.className = classes;
  });

  const statusList = Object.values(statuses);
  const activeCount = statusList.filter((status) => (
    status === 'minor' || status === 'major'
  )).length;
  const summary = document.querySelector('#alert-summary');
  summary.textContent = activeCount ? `${activeCount} 项告警` : '全部正常';
  summary.classList.toggle('is-clear', activeCount === 0);
  summary.classList.toggle('is-major', statusList.includes('major'));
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
    if (mk2 && powerGlyphs[key]) {
      button.insertAdjacentHTML('afterbegin', `<svg aria-hidden="true"><use href="./assets/shared-icons.svg#${powerGlyphs[key]}" fill="currentColor" stroke="none"/></svg>`);
    }
    button.disabled = readonly;
    if (readonly) {
      button.classList.add('is-readonly');
      button.title = '仅显示状态';
    }
    (group === 'primary' ? primaryHost : secondaryHost).append(button);
    if (!readonly) {
      button.addEventListener('click', () => {
        if (liveTelemetry) {
          const telemetryActions = {
            powerplants: 'v_power_toggle',
            shield_generators: 'v_power_toggle_shields',
            engines: 'v_power_toggle_thrusters',
            weapons: 'v_power_toggle_weapons',
          };
          if (telemetryActions[key]) {
            triggerTelemetryAction(telemetryActions[key]);
          }
          return;
        }
        dashboardState.powers[key] = !dashboardState.powers[key];
        renderPower();
        renderAlerts();
      });
    }
  });
}

function renderPower() {
  document.querySelectorAll('[data-power]').forEach((button) => {
    const enabled = dashboardState.powers[button.dataset.power];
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
  if (meters >= 1000000) return `${(meters / 1000000).toFixed(2)} Mm`;
  if (meters >= 10000) return `${Math.round(meters / 1000)} km`;
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${Math.max(0, Math.round(meters))} m`;
}

function getQuantumDuration(kind) {
  return reduceMotion ? 20 : QUANTUM_PHASE_DURATIONS[kind];
}

function isQuantumReady() {
  return (
    dashboardState.quantumThermalPhase === 'spooled' &&
    !dashboardState.quantumCalibrationActive &&
    dashboardState.quantumCalibrationProgress >= 1
  );
}

function renderQuantum() {
  const card = document.querySelector('#quantum-control');
  const modeToggle = document.querySelector('#quantum-mode-toggle');
  const startButton = document.querySelector('#quantum-start');
  const thermalPhase = dashboardState.quantumThermalPhase;
  const thermalProgress = dashboardState.quantumThermalProgress;
  const calibrationProgress = dashboardState.quantumCalibrationProgress;
  const calibrating = dashboardState.quantumCalibrationActive;
  const calibrationComplete =
    calibrationProgress >= 1 && thermalPhase !== 'off';
  const ready = isQuantumReady();
  const visualPhase = ready ? 'ready' : thermalPhase;

  ['off', 'spooling', 'spooled', 'traveling', 'cooling', 'ready'].forEach((name) => {
    card.classList.toggle(`is-${name}`, visualPhase === name);
  });
  card.classList.toggle('is-calibrating', calibrating);
  card.classList.toggle('is-calibrated', calibrationComplete);
  if (mk2) {
    const frame = card.querySelector('.drive-frame rect');
    frame.style.strokeDashoffset = String(100 * (1 - calibrationProgress));
    const phase = { spooling: '预热', spooled: '预热完成', cooling: '冷却', ready: '就绪', traveling: '跃迁中' };
    const calibration = calibrationComplete ? '校准完成' : calibrating ? '校准中' : '等待校准';
    const label = card.querySelector('.quantum-title .eyebrow');
    const status = ['spooling', 'spooled', 'cooling'].includes(visualPhase)
      ? phase[visualPhase] + ' · ' + calibration
      : phase[visualPhase] || '量子模式';
    if (label.textContent !== status) label.textContent = status;
  }
  card.dataset.phase = visualPhase;
  card.dataset.calibration = calibrating
    ? 'calibrating'
    : calibrationComplete
      ? 'calibrated'
      : 'idle';

  let fill = 0;
  if (thermalPhase === 'spooling') fill = thermalProgress * 100;
  if (thermalPhase === 'spooled') fill = 100;
  card.style.setProperty('--quantum-fill', `${fill}%`);
  card.style.setProperty(
    '--quantum-calibration-sweep',
    `${calibrationProgress * 100}%`,
  );
  card.style.setProperty(
    '--quantum-fade',
    `${thermalPhase === 'cooling' ? 1 - thermalProgress : 0}`,
  );

  let travelProgress = 1;
  if (thermalPhase === 'traveling') travelProgress = 1 - thermalProgress;
  if (thermalPhase === 'cooling') travelProgress = 0;
  const route = dashboardState.quantumRoute || QUANTUM_ROUTE;
  document.querySelector('#quantum-destination').textContent = route.destination;
  if (liveTelemetry) {
    document.querySelector('#quantum-eta').textContent =
      route.etaSeconds == null ? '—' : formatQuantumEta(route.etaSeconds);
    document.querySelector('#quantum-distance').textContent =
      route.distanceMeters == null ? '—' : formatQuantumDistance(route.distanceMeters);
  } else {
    document.querySelector('#quantum-eta').textContent =
      formatQuantumEta(QUANTUM_ROUTE.etaSeconds * travelProgress);
    document.querySelector('#quantum-distance').textContent =
      formatQuantumDistance(QUANTUM_ROUTE.distanceMeters * travelProgress);
  }

  const commandAvailable =
    !liveTelemetry || ['live', 'mock'].includes(telemetryRuntime.source?.mode);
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
  startButton.textContent = cancelTravel ? '取消' : '启动';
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

function beginQuantumCooling(now) {
  startThermalPhase('cooling', now);
  startCalibrationPhase(now);
}

function finishQuantumCooling(now) {
  if (dashboardState.quantumAfterCooldown === 'spooling') {
    startThermalPhase('spooling', now);
  } else if (dashboardState.quantumAfterCooldown === 'ready') {
    startThermalPhase('spooled', now);
    dashboardState.quantumThermalProgress = 1;
    dashboardState.quantumCalibrationActive = false;
    dashboardState.quantumCalibrationProgress = 1;
  } else {
    cancelQuantumSequence();
  }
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
  } else if (dashboardState.quantumThermalPhase === 'cooling') {
    const progress = clamp(
      (now - thermalStartedAt) / getQuantumDuration('cooling'),
      0,
      1,
    );
    dashboardState.quantumThermalProgress = progress;
    if (progress >= 1) finishQuantumCooling(now);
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
    ['spooling', 'traveling', 'cooling'].includes(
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
    const coupled = Boolean(dashboardState.controls.coupled);
    const enabled = coupled && Boolean(dashboardState.controls.cruise);
    cruiseToggle.classList.toggle('is-on', enabled);
    cruiseToggle.disabled = !coupled;
    cruiseToggle.setAttribute('aria-checked', String(enabled));
    cruiseToggle.setAttribute('aria-disabled', String(!coupled));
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
  if (liveTelemetry && !['live', 'mock'].includes(telemetryRuntime.source?.mode)) return;
  if (key === 'atc') {
    if (liveTelemetry) void triggerTelemetryAction('v_atc_request');
    dashboardState.atcState = 'sending';
    renderControls();
    // A successful RPC only confirms dispatch, not hangar assignment.
    scheduleControlFinish(key, () => {
      dashboardState.atcState = liveTelemetry ? 'idle' : 'responded';
    }, 1800);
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
    if (key === 'missile' || key === 'scan') {
      switchFlightMode(key);
      return;
    }
    if (key === 'cruise') {
      triggerTelemetryHotkey(key);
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
      GEAR_DOOR_TRANSITION_TIMEOUT_MS,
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

function renderFlight() {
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
  setInstrumentText('#flight-heading', roundedHeading == null
      ? '—'
      : String(roundedHeading < 0 ? roundedHeading + 360 : roundedHeading).padStart(3, '0'));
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
    document.title = 'SC Pad · 个人终端';
    return;
  }

  const origin = document.documentElement.dataset.theme === 'origin';
  eyebrow.textContent = origin ? 'ORIGIN' : 'ROBERTS SPACE INDUSTRIES';
  const cruiseMode =
    dashboardState.quantumThermalPhase !== 'off' ||
    (!liveTelemetry && dashboardState.controls.coupled && dashboardState.controls.cruise);
  const operatorMode = cruiseMode ? '巡航' : '战斗';
  const modeElement = document.querySelector('#operator-mode');
  modeElement.textContent = operatorMode;
  modeElement.closest('.flight-mode').classList.toggle('is-cruise', cruiseMode);
  title.textContent = '飞船控制台';
  subtitle.textContent = liveTelemetry
    ? String(dashboardState.telemetryVehicle?.name || '等待飞船数据').split(/\r?\n/)[0]
    : shipTheme.initial === 'origin' ? '600i' : '宙斯 Mk II ES';
  metricLabel.textContent = '主模式';
  masterMode.textContent = liveTelemetry
    ? String(dashboardState.telemetryVehicle?.master_mode?.mode || '—')
    : 'SCM';
  document.title = origin ? 'SC Pad · Origin 飞船控制台' : 'SC Pad · RSI 飞船控制台';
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
  document.querySelector('#walk-contract-progress-bar').style.width = `${progress * 100}%`;
  document.querySelector('#walk-contract-remaining').textContent = formatContractCountdown(
    contract.endsAtUnixMs
      ? Math.max(0, (contract.endsAtUnixMs - telemetryNowMs()) / 1000)
      : contract.remainingSeconds,
  );
  status.textContent = finished ? '目标完成' : '进行中';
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

// The drafting sequence is specific to RSI.
const MANUFACTURER_REVEALS = {
  rsi: { name: 'Roberts Space Industries', asset: './assets/rsi-logo-revealed.svg' },
};

let revealToken = 0;
let revealAnimations = [];
let revealTargets = [];
let revealDraftFrame = null;
let revealTimers = [];
const REVEAL_TIME_SCALE = 0.8;

const revealEasing = {
  steady: (value) => value,
  standard: (value) => 1 - Math.pow(1 - value, 3),
  out: (value) => 1 - Math.pow(1 - value, 3),
  in: (value) => value * value * value,
};

function revealProgress(time, delay, duration, easing) {
  if (time <= delay) return 0;
  if (time >= delay + duration) return 1;
  return easing((time - delay) / duration);
}

function buildDraftCanvas(overlay) {
  const canvas = overlay.querySelector('#draft-canvas');
  const width = Math.max(1, overlay.clientWidth || window.innerWidth);
  const height = Math.max(1, overlay.clientHeight || window.innerHeight);
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const edge = Math.min(width, height) < 760 ? 16 : 24;
  const left = edge;
  const right = width - edge;
  const top = edge;
  const bottom = height - edge;
  const stageWidth = Math.min(width * 0.76, 1120);
  const stageHeight = stageWidth * (112 / 192);
  const stageLeft = (width - stageWidth) / 2;
  const stageTop = (height - stageHeight) / 2;
  const stageScale = stageWidth / 192;
  const mapX = (x) => stageLeft + x * stageScale;
  const mapY = (y) => stageTop + (y - 42) * stageScale;

  const straight = [];
  const addStraight = (axis, position, isNotation, delay, duration) =>
    straight.push({ axis, position, isNotation, delay, duration });
  addStraight('h', top, false, 0, 460);
  addStraight('h', bottom, false, 70, 460);
  addStraight('v', left, false, 140, 500);
  addStraight('v', right, false, 210, 500);
  addStraight('h', mapY(127.9), false, 360, 560);
  addStraight('v', mapX(96), false, 460, 620);
  [50.84, 58, 68.7, 74.95, 86.75, 94.7, 109.91, 143].forEach((y, index) => {
    addStraight('h', mapY(y), true, 140 + index * 90, 520);
  });
  [8, 27.61, 37.11, 66.44, 88, 109.5, 139.34, 149.83, 165.42, 184].forEach((x, index) => {
    addStraight('v', mapX(x), true, 140 + (index + 8) * 90, 520);
  });
  straight.forEach((guide, index) => {
    guide.exitStart = 6000 + index * 6;
  });

  const dashed = [];
  [[60, 7], [94, 41], [117, 64], [143, 90], [176, 123]].forEach(([startX, endX], index) => {
    dashed.push({
      kind: 'line',
      x1: mapX(startX),
      y1: mapY(45),
      x2: mapX(endX),
      y2: mapY(148),
      isNotation: true,
      delay: [260, 560, 860, 1160, 1460][index],
      duration: 620,
    });
  });
  const curved = [
    { kind: 'circle', x: 49, y: 82, radius: 18 },
    { kind: 'circle', x: 126, y: 91, radius: 24 },
    { kind: 'arc', x: 49, y: 82, radius: 33, start: -165, end: -12 },
    { kind: 'arc', x: 126, y: 94, radius: 40, start: -155, end: 110 },
    { kind: 'arc', x: 96, y: 112, radius: 72, start: 190, end: 350 },
    { kind: 'arc', x: 96, y: 116, radius: 88, start: 198, end: 342 },
  ];
  const curvedTiming = [[680, 360], [760, 660], [800, 780], [900, 980], [1000, 1240], [1060, 1420]];
  curved.forEach((guide, index) => {
    dashed.push({
      ...guide,
      cx: mapX(guide.x),
      cy: mapY(guide.y),
      radius: guide.radius * stageScale,
      isNotation: false,
      delay: curvedTiming[index][1],
      duration: curvedTiming[index][0],
    });
  });
  dashed.forEach((guide, index) => {
    guide.exitStart = 6010 + index * 8;
  });

  const step = width < 1000 ? 10 : 12;
  const majorEvery = step * 4;
  const labelEvery = step * 8;
  const tickLines = [];
  const tickLabels = [];
  for (let x = left + step; x < right - 1; x += step) {
    const offset = x - left;
    const major = offset % majorEvery === 0;
    const tick = major ? 8 : 4;
    tickLines.push({ x1: x, y1: top, x2: x, y2: top + tick, major });
    tickLines.push({ x1: x, y1: bottom, x2: x, y2: bottom - tick, major });
    if (offset % labelEvery === 0) {
      tickLabels.push({ x, y: top - 8, text: String(offset).padStart(3, '0') });
    }
  }
  for (let y = top + step; y < bottom - 1; y += step) {
    const offset = y - top;
    const major = offset % majorEvery === 0;
    const tick = major ? 8 : 4;
    tickLines.push({ x1: left, y1: y, x2: left + tick, y2: y, major });
    tickLines.push({ x1: right, y1: y, x2: right - tick, y2: y, major });
  }

  const readPaths = (selector) => [...overlay.querySelectorAll(selector)].map((element) => ({
    path: new Path2D(element.getAttribute('d')),
    length: element.getTotalLength(),
  }));
  return {
    canvas,
    ctx,
    width,
    height,
    dpr,
    left,
    right,
    top,
    bottom,
    stageLeft,
    stageTop,
    stageWidth,
    stageHeight,
    stageScale,
    straight,
    dashed,
    tickLines,
    tickLabels,
    ink: readPaths('.draft-ink path'),
    amber: readPaths('.draft-amber path'),
    logo: overlay.querySelector('.draft-logo-final'),
  };
}

function drawDraftFrame(scene, time) {
  const {
    ctx,
    width,
    height,
    dpr,
    left,
    right,
    top,
    bottom,
    stageLeft,
    stageTop,
    stageWidth,
    stageHeight,
    stageScale,
  } = scene;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';

  const enter = (guide) => revealProgress(time, guide.delay, guide.duration, revealEasing.standard);
  const leave = (guide) => revealProgress(time, guide.exitStart, 560, revealEasing.in);
  const guideStyle = (isNotation) => {
    ctx.strokeStyle = isNotation ? 'rgba(124, 168, 203, 0.31)' : 'rgba(139, 184, 219, 0.62)';
    ctx.lineWidth = isNotation ? 1 : 1.15;
  };

  for (const guide of scene.straight) {
    const drawn = enter(guide);
    if (drawn <= 0) continue;
    let start = 0;
    let end = drawn;
    if (time >= guide.exitStart) {
      start = leave(guide);
      if (start >= 1) continue;
      end = 1;
    }
    guideStyle(guide.isNotation);
    ctx.beginPath();
    if (guide.axis === 'h') {
      ctx.moveTo(left + (right - left) * start, guide.position);
      ctx.lineTo(left + (right - left) * end, guide.position);
    } else {
      ctx.moveTo(guide.position, top + (bottom - top) * start);
      ctx.lineTo(guide.position, top + (bottom - top) * end);
    }
    ctx.stroke();
  }

  for (const guide of scene.dashed) {
    const drawn = enter(guide);
    if (drawn <= 0) continue;
    let start = 0;
    let end = drawn;
    if (time >= guide.exitStart) {
      start = leave(guide);
      if (start >= 1) continue;
      end = 1;
    }
    guideStyle(guide.isNotation);
    ctx.beginPath();
    if (guide.kind === 'line') {
      ctx.moveTo(guide.x1 + (guide.x2 - guide.x1) * start, guide.y1 + (guide.y2 - guide.y1) * start);
      ctx.lineTo(guide.x1 + (guide.x2 - guide.x1) * end, guide.y1 + (guide.y2 - guide.y1) * end);
    } else if (guide.kind === 'circle') {
      const circleStart = -Math.PI / 2;
      ctx.arc(
        guide.cx,
        guide.cy,
        guide.radius,
        circleStart + Math.PI * 2 * start,
        circleStart + Math.PI * 2 * end,
      );
    } else {
      const arcStart = (guide.start * Math.PI) / 180;
      const arcEnd = (guide.end * Math.PI) / 180;
      ctx.arc(
        guide.cx,
        guide.cy,
        guide.radius,
        arcStart + (arcEnd - arcStart) * start,
        arcStart + (arcEnd - arcStart) * end,
      );
    }
    ctx.stroke();
  }

  let tickAlpha = revealProgress(time, 120, 700, revealEasing.out) * 0.88;
  tickAlpha *= 1 - revealProgress(time, 6010, 420, revealEasing.in);
  if (tickAlpha > 0) {
    ctx.save();
    ctx.globalAlpha = tickAlpha;
    ctx.lineWidth = 1.1;
    for (const tick of scene.tickLines) {
      ctx.strokeStyle = tick.major ? 'rgba(220, 235, 248, 0.9)' : 'rgba(173, 205, 231, 0.68)';
      ctx.beginPath();
      ctx.moveTo(tick.x1, tick.y1);
      ctx.lineTo(tick.x2, tick.y2);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(184, 211, 233, 0.8)';
    ctx.font = '500 10px "IBM Plex Mono", "SFMono-Regular", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    for (const label of scene.tickLabels) ctx.fillText(label.text, label.x, label.y);
    ctx.restore();
  }

  // Guides and the RSI strokes start together. The guides sweep ahead while
  // the mark keeps moving at a steady pen speed over the finished plot.
  const inkFade = 1 - revealProgress(time, 5400, 500, revealEasing.in);
  if (inkFade > 0) {
    ctx.save();
    ctx.setTransform(
      dpr * stageScale,
      0,
      0,
      dpr * stageScale,
      dpr * stageLeft,
      dpr * (stageTop - 42 * stageScale),
    );
    ctx.globalAlpha = inkFade;
    ctx.lineWidth = 2.35 / stageScale;
    ctx.strokeStyle = '#e7f1fa';
    const inkTiming = [[1600, 0], [620, 1060], [1550, 1750], [520, 2960]];
    scene.ink.forEach((entry, index) => {
      const [duration, delay] = inkTiming[index];
      const drawn = revealProgress(time, delay, duration, revealEasing.steady);
      if (drawn <= 0) return;
      ctx.setLineDash([entry.length, entry.length]);
      ctx.lineDashOffset = entry.length * (1 - drawn);
      ctx.stroke(entry.path);
    });
    ctx.lineWidth = 2.45 / stageScale;
    ctx.strokeStyle = '#fbb815';
    scene.amber.forEach((entry, index) => {
      const drawn = revealProgress(time, 3540 + index * 190, 360, revealEasing.out);
      if (drawn <= 0) return;
      ctx.setLineDash([entry.length, entry.length]);
      ctx.lineDashOffset = entry.length * (1 - drawn);
      ctx.stroke(entry.path);
    });
    ctx.restore();
  }

  const logoAlpha = revealProgress(time, 4780, 780, revealEasing.out);
  if (logoAlpha > 0 && scene.logo.complete && scene.logo.naturalWidth > 0) {
    ctx.save();
    ctx.globalAlpha = logoAlpha;
    ctx.drawImage(scene.logo, stageLeft, stageTop, stageWidth, stageHeight);
    ctx.restore();
  }
}

// Origin manufacturer startup. One fragment shader grows black ink from
// darkness into a static mark, then hands off to the frosted ship surface.
const ORIGIN_REVEAL_DURATION = 8000;
const ORIGIN_REVEAL_VISIBLE_UNTIL = 6720;
const ORIGIN_REVEAL_VERTEX = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;
const ORIGIN_REVEAL_FRAGMENT = `
  precision highp float;
  uniform float uTime;
  uniform float uReveal;
  uniform float uFade;
  uniform float uAspect;
  uniform sampler2D uLogo;
  varying vec2 vUv;

  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  float fbm(vec2 p) {
    float value = 0.0;
    float amplitude = 0.55;
    for (int octave = 0; octave < 3; octave++) {
      value += noise(p) * amplitude;
      p = p * 2.03 + vec2(17.1, 9.2);
      amplitude *= 0.48;
    }
    return value;
  }

  vec3 logoData(vec2 local) {
    vec2 uv = local * 0.5 + 0.5;
    float inside =
      step(0.0, uv.x) * step(uv.x, 1.0) *
      step(0.0, uv.y) * step(uv.y, 1.0);
    vec4 data = texture2D(uLogo, clamp(uv, 0.0, 1.0));
    return data.rgb * inside;
  }

  vec3 lightSources(vec2 p, float time) {
    vec2 a = vec2(sin(time * 0.46) * 0.38, cos(time * 0.35) * 0.13 - 0.02);
    vec2 b = vec2(cos(time * 0.31 + 1.7) * 0.52, sin(time * 0.43 + 0.4) * 0.15 + 0.04);
    vec2 c = vec2(sin(time * 0.24 + 2.2) * 0.24, cos(time * 0.51) * 0.09 - 0.17);
    float glowA = exp(-dot(p - a, p - a) * 10.0);
    float glowB = exp(-dot(p - b, p - b) * 14.0);
    float glowC = exp(-dot(p - c, p - c) * 20.0);
    return vec3(0.48, 0.84, 1.0) * glowA * 1.05 +
      vec3(0.92, 0.96, 1.0) * glowB * 0.78 +
      vec3(0.34, 0.68, 1.0) * glowC * 0.62;
  }

  void main() {
    float time = uTime;
    vec2 p = vec2((vUv.x - 0.5) * uAspect, vUv.y - 0.5);

    float reveal = clamp(uReveal, 0.0, 1.0);
    float settled = smoothstep(0.68, 1.0, reveal);
    float motion = 1.0 - settled;
    float flowTime = time * motion;
    float lightFill = smoothstep(0.14, 0.84, reveal);
    float frost = smoothstep(0.42, 0.98, reveal);
    float inkMix = smoothstep(0.66, 1.0, reveal);

    // Orbiting light sources illuminate the darkness first.
    vec3 sources = lightSources(p, flowTime);
    vec2 foldOffset = vec2(
      sin(p.y * 2.7 + flowTime * 0.11),
      cos(p.x * 2.3 - flowTime * 0.09)
    ) * 0.2;
    float foldA = fbm(p * 2.3 + foldOffset * 0.72 + vec2(flowTime * 0.07, -flowTime * 0.05));
    float foldB = fbm(p * 1.3 + vec2(7.3 - flowTime * 0.06, 1.9 + flowTime * 0.05));
    float swirl = foldA * 0.6 + foldB * 0.4;
    float radius = length(p * vec2(0.64, 0.82));

    // Blue Origin silk emerges as light spreads outward from the center.
    float silkA = pow(
      max(0.0, 1.0 - abs(sin(
        p.x * 1.72 + p.y * 0.56 +
        sin(p.y * 3.25 + flowTime * 0.22) * 1.08 +
        sin(p.x * 1.55 - flowTime * 0.09) * 0.34 + flowTime * 0.08
      ))),
      5.0
    );
    float silkB = pow(
      max(0.0, 1.0 - abs(sin(
        p.x * 1.02 - p.y * 1.58 + flowTime * 0.15 +
        sin(p.x * 2.65 - flowTime * 0.18) * 1.02 +
        sin(p.y * 2.1 + flowTime * 0.11) * 0.42
      ))),
      7.0
    );
    vec3 ocean = mix(
      vec3(0.012, 0.045, 0.105),
      vec3(0.055, 0.175, 0.325),
      smoothstep(-0.56, 0.62, p.y + (swirl - 0.5) * 0.7)
    );
    ocean += vec3(0.16, 0.39, 0.58) * silkA * (0.062 + 0.058 * swirl);
    ocean += vec3(0.2, 0.43, 0.7) * silkB * 0.045;
    ocean += vec3(0.12, 0.28, 0.42) * (swirl - 0.38) * 0.34;

    vec3 darkRoom = vec3(0.002, 0.006, 0.013) +
      vec3(0.006, 0.016, 0.032) * exp(-radius * radius * 3.2);
    darkRoom += sources * (0.44 - 0.35 * frost);
    float lightSpread = smoothstep(
      0.0, 0.34,
      lightFill * 1.66 - radius + (swirl - 0.5) * 0.36
    );
    vec3 color = mix(darkRoom, ocean, lightSpread);
    color += sources * (0.26 * (1.0 - frost) + 0.055);

    // Frost builds over the same blue silk, never a flat white screen.
    float frostGrain = hash(p * vec2(310.0, 250.0));
    float frostMist = fbm(p * 4.6 + vec2(flowTime * 0.025, -flowTime * 0.02));
    vec3 frosted = mix(ocean, vec3(0.68, 0.81, 0.9), 0.58);
    frosted += vec3(0.09, 0.14, 0.18) * (frostMist - 0.42);
    float centerLight = exp(-dot(p * vec2(0.78, 1.02), p * vec2(0.78, 1.02)) * 2.1);
    frosted += vec3(0.16, 0.22, 0.25) * centerLight;
    frosted += (frostGrain - 0.5) * 0.022;
    float frostSpread = smoothstep(
      0.0, 0.4,
      frost * 1.38 - radius * 0.62 + (frostMist - 0.5) * 0.22
    );
    color = mix(color, frosted, frostSpread);

    // The mark begins as refractive liquid glass in the dark.
    float halfWidth = min(uAspect * 0.3, 0.72);
    float halfHeight = halfWidth / 2.358974;
    float logoClock = clamp((time - 0.95) / 2.75, 0.0, 1.0);
    float growthScale = mix(0.9, 1.0, smoothstep(0.0, 0.45, logoClock));
    vec2 local = p / (vec2(halfWidth, halfHeight) * growthScale);
    float componentStart = logoData(local).b * 0.78;
    float unit = smoothstep(componentStart, componentStart + 0.22, logoClock);
    float pieceVisible = smoothstep(0.0, 0.035, unit);
    float partMotion = 1.0 - smoothstep(0.5, 0.96, unit);

    float flowA = fbm(local * 1.55 + vec2(flowTime * 0.23, -flowTime * 0.15));
    float flowB = fbm(local * 1.55 + vec2(5.1 - flowTime * 0.12, 2.7 + flowTime * 0.18));
    vec2 warp = vec2(flowA, flowB) - 0.5;
    vec2 ripple = vec2(
      sin(local.y * 4.1 + flowTime * 1.02 + flowB * 4.0),
      cos(local.x * 3.6 - flowTime * 0.88 + flowA * 4.0)
    );
    float turbulence = (0.008 + (1.0 - unit) * 0.085) * (1.0 - 0.5 * unit) * partMotion * motion;
    vec2 fluidLocal = local + (warp * 0.88 + ripple * 0.36) * turbulence;

    float cells = fbm(local * 2.1 + vec2(flowTime * 0.21, -flowTime * 0.13) + warp * 0.45);
    vec3 markData = logoData(fluidLocal);
    float threshold = mix(1.08, -0.08, unit);
    float density = markData.r * (0.58 + cells * 0.55);
    float fragments = smoothstep(threshold, threshold + 0.12, density) * pieceVisible;
    float solidMorph = smoothstep(0.46, 0.92, unit);
    float coverage = mix(fragments, smoothstep(0.015, 0.985, markData.r) * pieceVisible, solidMorph);

    // Height-map normals give the flat SVG real liquid thickness and refraction.
    float texel = 2.0 / 1024.0;
    float heightC = logoData(fluidLocal).g;
    float heightL = logoData(fluidLocal - vec2(texel, 0.0)).g;
    float heightR = logoData(fluidLocal + vec2(texel, 0.0)).g;
    float heightD = logoData(fluidLocal - vec2(0.0, texel)).g;
    float heightU = logoData(fluidLocal + vec2(0.0, texel)).g;
    vec3 normal = normalize(vec3(
      (heightL - heightR) * 11.0,
      (heightD - heightU) * 11.0,
      0.38
    ));
    vec2 refraction = normal.xy * 0.115;
    vec3 refrR = lightSources(p + refraction + vec2(0.009, 0.0), flowTime);
    vec3 refrG = lightSources(p + refraction, flowTime);
    vec3 refrB = lightSources(p + refraction - vec2(0.009, 0.0), flowTime);
    vec3 refractedLight = vec3(refrR.r, refrG.g, refrB.b);
    vec3 transmitted = refractedLight * (0.9 + 0.35 * motion) +
      mix(vec3(0.025, 0.07, 0.12), ocean * 0.68, lightFill) * (0.45 + 0.3 * heightC);
    float specular = pow(
      max(dot(normal, normalize(vec3(-0.42, 0.58, 0.7))), 0.0),
      24.0
    );
    float rim = pow(1.0 - clamp(normal.z, 0.0, 1.0), 1.65);
    float caustic = pow(
      0.5 + 0.5 * sin(fluidLocal.x * 5.2 + fluidLocal.y * 3.8 + flowTime * 1.1),
      3.0
    ) * heightC;
    vec3 glassColor = transmitted +
      vec3(0.78, 0.95, 1.0) * specular * 1.55 +
      vec3(0.44, 0.82, 1.0) * rim * 0.92 +
      vec3(0.3, 0.68, 0.9) * caustic * (0.22 + 0.22 * motion);

    vec3 ink = vec3(0.0015, 0.0035, 0.008);
    vec3 logoColor = mix(glassColor, ink, inkMix);
    color = mix(color, logoColor, coverage);

    gl_FragColor = vec4(color, uFade);
  }
`;

let originRevealToken = 0;
let originRevealFrame = null;
let originRevealAnimations = [];
let originRevealRenderer = null;
let originRevealScene = null;
let originRevealCamera = null;
let originRevealMaterial = null;
let originRevealTexture = null;
let originRevealCanvasKey = '';

function revealSmoothstep(edge0, edge1, value) {
  const progress = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return progress * progress * (3 - 2 * progress);
}

function ensureOriginRevealScene(overlay) {
  if (originRevealRenderer) return;
  const canvas = overlay.querySelector('#origin-reveal-canvas');
  originRevealRenderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: false,
    powerPreference: 'high-performance',
  });
  originRevealRenderer.setClearColor(0x000000, 0);
  originRevealRenderer.toneMapping = THREE.NoToneMapping;
  originRevealScene = new THREE.Scene();
  originRevealCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  originRevealMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uReveal: { value: 0 },
      uFade: { value: 1 },
      uAspect: { value: 1 },
      uLogo: { value: null },
    },
    vertexShader: ORIGIN_REVEAL_VERTEX,
    fragmentShader: ORIGIN_REVEAL_FRAGMENT,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), originRevealMaterial);
  plane.frustumCulled = false;
  originRevealScene.add(plane);
}

async function ensureOriginRevealLogo() {
  if (originRevealTexture) return;
  const image = document.querySelector('.origin-mark');
  if (!image) throw new Error('Origin logo unavailable');
  if (!image.complete) await image.decode();
  const width = 1024;
  const height = 434;
  const mask = document.createElement('canvas');
  mask.width = width;
  mask.height = height;
  const maskContext = mask.getContext('2d', { willReadFrequently: true });
  maskContext.drawImage(image, 0, 0, width, height);
  maskContext.globalCompositeOperation = 'source-in';
  maskContext.fillStyle = '#fff';
  maskContext.fillRect(0, 0, width, height);
  const maskPixels = maskContext.getImageData(0, 0, width, height).data;

  const relief = document.createElement('canvas');
  relief.width = width;
  relief.height = height;
  const reliefContext = relief.getContext('2d', { willReadFrequently: true });
  reliefContext.fillStyle = '#000';
  reliefContext.fillRect(0, 0, width, height);
  reliefContext.filter = 'blur(4px)';
  reliefContext.drawImage(mask, 0, 0);
  const reliefPixels = reliefContext.getImageData(0, 0, width, height).data;

  // Label each disconnected stroke/letter so the shader can grow the mark
  // component by component instead of fading the whole logo at once.
  const pixelCount = width * height;
  const labels = new Int32Array(pixelCount).fill(-1);
  const stack = new Int32Array(pixelCount);
  const components = [];
  for (let start = 0; start < pixelCount; start += 1) {
    if (maskPixels[start * 4 + 3] < 24 || labels[start] >= 0) continue;
    const id = components.length;
    let top = 0;
    let count = 0;
    let sumX = 0;
    let sumY = 0;
    stack[top++] = start;
    labels[start] = id;
    while (top) {
      const current = stack[--top];
      const x = current % width;
      const y = (current / width) | 0;
      count += 1;
      sumX += x;
      sumY += y;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          if (!dx && !dy) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const next = ny * width + nx;
          if (labels[next] >= 0 || maskPixels[next * 4 + 3] < 24) continue;
          labels[next] = id;
          stack[top++] = next;
        }
      }
    }
    components.push({ id, count, x: sumX / count, y: sumY / count });
  }
  const orbit = [];
  const wordmark = [];
  const caption = [];
  for (const component of components) {
    if (component.x < width * 0.38) orbit.push(component);
    else if (component.y > height * 0.78) caption.push(component);
    else wordmark.push(component);
  }
  const byPosition = (a, b) => a.x - b.x || a.y - b.y;
  orbit.sort(byPosition);
  wordmark.sort(byPosition);
  caption.sort(byPosition);
  const orderedComponents = [...orbit, ...wordmark, ...caption];
  const componentOrder = new Float32Array(components.length);
  orderedComponents.forEach((component, index) => {
    componentOrder[component.id] = index / Math.max(1, orderedComponents.length - 1);
  });

  const surface = document.createElement('canvas');
  surface.width = width;
  surface.height = height;
  const context = surface.getContext('2d');
  const texturePixels = context.createImageData(width, height);
  for (let index = 0; index < maskPixels.length; index += 4) {
    const covered = maskPixels[index + 3];
    const reliefHeight = reliefPixels[index];
    const label = labels[index / 4];
    const order = label >= 0 ? Math.round(componentOrder[label] * 255) : 0;
    texturePixels.data[index] = covered;
    texturePixels.data[index + 1] = reliefHeight;
    texturePixels.data[index + 2] = order;
    texturePixels.data[index + 3] = 255;
  }
  context.putImageData(texturePixels, 0, 0);
  originRevealTexture = new THREE.CanvasTexture(surface);
  originRevealTexture.generateMipmaps = false;
  originRevealTexture.minFilter = THREE.LinearFilter;
  originRevealTexture.magFilter = THREE.LinearFilter;
  originRevealTexture.wrapS = THREE.ClampToEdgeWrapping;
  originRevealTexture.wrapT = THREE.ClampToEdgeWrapping;
  originRevealTexture.colorSpace = THREE.NoColorSpace;
  originRevealMaterial.uniforms.uLogo.value = originRevealTexture;
}

function resizeOriginReveal(overlay) {
  const width = Math.max(1, overlay.clientWidth || window.innerWidth);
  const height = Math.max(1, overlay.clientHeight || window.innerHeight);
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.25);
  const key = `${width}:${height}:${pixelRatio}`;
  if (key === originRevealCanvasKey) return;
  originRevealCanvasKey = key;
  originRevealRenderer.setPixelRatio(pixelRatio);
  originRevealRenderer.setSize(width, height, false);
  originRevealMaterial.uniforms.uAspect.value = width / height;
}

function cancelOriginReveal() {
  originRevealToken += 1;
  if (originRevealFrame !== null) {
    cancelAnimationFrame(originRevealFrame);
    originRevealFrame = null;
  }
  originRevealAnimations.forEach((animation) => animation.cancel());
  originRevealAnimations = [];
  document.documentElement.classList.remove('is-origin-revealing');
  const overlay = document.querySelector('#origin-reveal');
  if (overlay) overlay.hidden = true;
}

async function playOriginReveal() {
  const overlay = document.querySelector('#origin-reveal');
  if (!overlay || reduceMotion) return;
  cancelOriginReveal();
  const token = originRevealToken;
  try {
    ensureOriginRevealScene(overlay);
    await ensureOriginRevealLogo();
  } catch (error) {
    console.warn('Unable to initialize Origin reveal', error);
    overlay.hidden = true;
    return;
  }
  if (token !== originRevealToken) return;
  const root = document.documentElement;
  root.classList.add('is-origin-revealing');
  overlay.hidden = false;
  resizeOriginReveal(overlay);
  const startedAt = performance.now();
  originRevealAnimations = [];
  const animateOrigin = (selector, delay, duration, keyframes) => {
    const target = document.querySelector(selector);
    if (!target || target.closest('[hidden]')) return null;
    const animation = target.animate(keyframes, {
      duration,
      delay,
      easing: 'cubic-bezier(0.22, 0.68, 0.25, 1)',
      fill: 'backwards',
    });
    originRevealAnimations.push(animation);
    return animation;
  };
  const chromeFade = [{ opacity: 0 }, { opacity: 1 }];
  const pearlArrival = [
    { opacity: 0, transform: 'translate3d(0, 10px, 0) scale(.992)' },
    { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
  ];
  animateOrigin('.topbar', 6250, 260, chromeFade);
  animateOrigin('.status-panel', 6240, 240, chromeFade);
  animateOrigin('.controls-panel', 6240, 240, chromeFade);
  animateOrigin('.shield-module', 6380, 360, pearlArrival);
  animateOrigin('.flight-module', 6490, 330, pearlArrival);
  animateOrigin('.alerts-module', 6590, 330, pearlArrival);
  animateOrigin('.power-module', 6690, 340, pearlArrival);
  animateOrigin('.fuel-strip', 6770, 260, pearlArrival);
  animateOrigin('.controls-content .quantum-control', 6840, 340, pearlArrival);
  [...document.querySelectorAll('.control-grid .control-card')].forEach((card, index) => {
    const animation = card.animate(pearlArrival, {
      duration: 360,
      delay: 6980 + index * 75,
      easing: 'cubic-bezier(0.22, 0.68, 0.25, 1)',
      fill: 'backwards',
    });
    originRevealAnimations.push(animation);
  });
  animateOrigin('.status-footer', 7590, 410, chromeFade);
  Promise.all(originRevealAnimations.map((animation) => animation.finished))
    .catch(() => null)
    .then(() => {
      if (token !== originRevealToken) return;
      originRevealAnimations.forEach((animation) => animation.cancel());
      originRevealAnimations = [];
      root.classList.remove('is-origin-revealing');
    });
  const paint = (now) => {
    if (token !== originRevealToken) return;
    const elapsed = now - startedAt;
    const seconds = elapsed / 1000;
    originRevealMaterial.uniforms.uTime.value = seconds;
    originRevealMaterial.uniforms.uReveal.value = clamp((seconds - 0.08) / 4.15, 0, 1);
    originRevealMaterial.uniforms.uFade.value =
      1 - revealSmoothstep(6.12, 6.72, seconds);
    originRevealRenderer.render(originRevealScene, originRevealCamera);
    if (elapsed < ORIGIN_REVEAL_VISIBLE_UNTIL) {
      originRevealFrame = requestAnimationFrame(paint);
    } else {
      originRevealFrame = null;
      overlay.hidden = true;
    }
  };
  originRevealFrame = requestAnimationFrame(paint);
}

function cancelManufacturerReveal() {
  revealToken += 1;
  if (revealDraftFrame !== null) {
    cancelAnimationFrame(revealDraftFrame);
    revealDraftFrame = null;
  }
  revealTimers.forEach((timer) => clearTimeout(timer));
  revealTimers = [];
  revealAnimations.forEach((animation) => animation.cancel());
  revealAnimations = [];
  revealTargets.forEach((target) => target.classList.remove('is-draft-entry'));
  revealTargets = [];
  document.documentElement.classList.remove('is-manufacturer-revealing');
  const overlay = document.querySelector('#manufacturer-reveal');
  if (overlay) {
    overlay.hidden = true;
    overlay.classList.remove('is-handoff');
  }
}

async function playManufacturerReveal() {
  const overlay = document.querySelector('#manufacturer-reveal');
  const story = MANUFACTURER_REVEALS.rsi;
  if (!overlay || !story || reduceMotion || typeof overlay.animate !== 'function') return;

  cancelManufacturerReveal();
  const token = revealToken;
  const root = document.documentElement;
  root.classList.add('is-manufacturer-revealing');
  overlay.classList.remove('is-handoff');
  const finalLogo = overlay.querySelector('.draft-logo-final');
  if (finalLogo.getAttribute('src') !== story.asset) finalLogo.src = story.asset;
  overlay.hidden = false;
  const scene = buildDraftCanvas(overlay);

  const animate = (element, keyframes, duration, delay = 0, easing = 'linear', fill = 'both') => {
    const animation = element.animate(keyframes, {
      duration: duration * REVEAL_TIME_SCALE,
      delay: delay * REVEAL_TIME_SCALE,
      easing,
      fill,
    });
    revealAnimations.push(animation);
    return animation;
  };
  const drawStart = performance.now();
  const paintDraft = (now) => {
    if (token !== revealToken) return;
    const elapsed = (now - drawStart) / REVEAL_TIME_SCALE;
    drawDraftFrame(scene, elapsed);
    if (elapsed < 6700) {
      revealDraftFrame = requestAnimationFrame(paintDraft);
    } else {
      revealDraftFrame = null;
    }
  };
  revealDraftFrame = requestAnimationFrame(paintDraft);

  // The finished logo hands off to the ship interface. Each component still
  // arrives as a dashed drafting fragment before settling into live UI.
  const sketchKeyframes = [
    { opacity: 0, transform: 'translate3d(-10px, 0, 0)' },
    { opacity: 0.86, transform: 'translate3d(0, 0, 0)', offset: 0.58 },
    { opacity: 1, transform: 'translate3d(0, 0, 0)' },
  ];
  const revealSketch = (selector, delay, duration, easing = 'cubic-bezier(0.22, 0.61, 0.36, 1)') => {
    const target = overlay.ownerDocument.querySelector(selector);
    if (!target || target.closest('[hidden]')) return null;
    target.classList.add('is-draft-entry');
    revealTargets.push(target);
    const animation = animate(target, sketchKeyframes, duration, delay, easing, 'backwards');
    animation.finished
      .then(() => target.classList.remove('is-draft-entry'))
      .catch(() => {});
    return animation;
  };
  const revealChrome = (selector, delay, duration = 280) => {
    const target = document.querySelector(selector);
    if (!target) return null;
    return animate(
      target,
      [{ opacity: 0 }, { opacity: 1 }],
      duration,
      delay,
      'ease-out',
      'backwards',
    );
  };

  revealChrome('.topbar', 7790, 250);
  revealChrome('.status-panel', 7770, 280);
  revealSketch('.shield-module', 7920, 480);
  revealSketch('.flight-module', 8070, 420);
  revealSketch('.alerts-module', 8200, 420);
  revealSketch('.power-module', 8330, 440);
  revealSketch('.fuel-strip', 8440, 320);
  revealSketch('.controls-content .quantum-control', 8560, 440);
  const cards = [...document.querySelectorAll('.control-grid .control-card')];
  cards.forEach((card, index) => {
    card.classList.add('is-draft-entry');
    revealTargets.push(card);
    const animation = animate(
      card,
      sketchKeyframes,
      440,
      8780 + index * 90,
      'cubic-bezier(0.22, 0.61, 0.36, 1)',
      'backwards',
    );
    animation.finished
      .then(() => card.classList.remove('is-draft-entry'))
      .catch(() => {});
  });
  revealChrome('.status-footer', 9510, 490);

  const fade = animate(scene.canvas, [{ opacity: 1 }, { opacity: 0 }], 520, 7760, 'ease-out');
  revealTimers.push(setTimeout(() => {
    if (token === revealToken) overlay.classList.add('is-handoff');
  }, 7760 * REVEAL_TIME_SCALE));
  const completion = Promise.all(
    revealAnimations.map((animation) => animation.finished),
  ).catch(() => null);
  try {
    await Promise.all([fade.finished, completion]);
  } catch {
    return;
  }
  if (token !== revealToken) return;
  overlay.hidden = true;
  revealAnimations.forEach((animation) => animation.cancel());
  revealAnimations = [];
  revealTargets.forEach((target) => target.classList.remove('is-draft-entry'));
  revealTargets = [];
  revealTimers.forEach((timer) => clearTimeout(timer));
  revealTimers = [];
  overlay.classList.remove('is-handoff');
  root.classList.remove('is-manufacturer-revealing');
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
  if (view === 'walk') {
    toggleThemePicker(false);
    cancelOriginReveal();
    cancelManufacturerReveal();
  }
  if (previousView === 'walk' && view === 'ship' && !reduceMotion &&
      (!liveTelemetry || shipIdentityKnown)) {
    if (document.documentElement.dataset.theme === 'origin') {
      void playOriginReveal();
    } else {
      void playManufacturerReveal();
    }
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
  syncShipTheme(null, previous);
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
  if (liveTelemetry) {
    if (walkState.view === 'walk' && walkState.contractTracked && !telemetryRuntime.replay?.active) {
      scheduleTelemetryRender();
    }
    return;
  }
  if (!walkState.contractTracked || !walkState.contract || walkState.contract.remainingSeconds <= 0) {
    return;
  }
  walkState.contract.remainingSeconds -= 1;
  renderWalkContract();
}

function initializeWalk() {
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

function resetDemo() {
  state.front = 1;
  state.right = 1;
  state.back = 1;
  state.left = 1;
  state.hull = 1;
  dashboardState.damaged = false;
  dashboardState.controls = { ...INITIAL_CONTROLS };
  dashboardState.operatorMode = 'combat';
  dashboardState.powers = Object.fromEntries(
    POWER_DEFINITIONS.map(({ key, initial }) => [key, initial]),
  );
  dashboardState.hydrogenFuel = 0.99;
  dashboardState.quantumFuel = 1;
  dashboardState.quantumAfterCooldown = 'spooling';
  dashboardState.atcState = 'idle';
  dashboardState.controlTimers.forEach((timer) => clearTimeout(timer));
  dashboardState.controlTimers.clear();
  dashboardState.controlPending.clear();
  dashboardState.flight = { ...INITIAL_FLIGHT };
  cancelQuantumSequence();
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
  updateFlightDemo();
  render();
  renderDashboard();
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
      if (['live', 'mock'].includes(telemetryRuntime.source?.mode)) {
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
      if (dashboardState.controls.coupled) triggerTelemetryHotkey('cruise');
      return;
    }
    if (!dashboardState.controls.coupled) return;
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
  return liveTelemetry && ['live', 'mock'].includes(telemetryRuntime.source?.mode);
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
  } else if ((key === 'scan' && operator === 'SCANNING') ||
             (key === 'missile' && operator === 'MISSILE')) {
    action = nav ? 'v_set_quantum_mode' : 'v_set_guns_mode';
    target = nav ? 'QUANTUM_NAVIGATION' : 'COMBAT';
  } else if (key === 'scan') {
    action = 'v_set_scan_mode';
    target = 'SCANNING';
  } else {
    if (master !== 'SCM') {
      showTelemetryFeedback('请先切回 SCM，再进入导弹模式');
      return;
    }
    target = 'MISSILE';
  }

  const request = { target };
  pendingMode = request;
  const accepted = action
    ? await triggerTelemetryAction(action)
    : await triggerTelemetryHotkey('missile');
  if (pendingMode !== request) return;
  if (!accepted) {
    pendingMode = null;
    return;
  }
  request.timer = setTimeout(() => {
    pendingMode = null;
    showTelemetryFeedback(target === 'MISSILE'
      ? '未检测到导弹模式，请检查游戏焦点和 Ctrl+G 绑定'
      : '遥测未确认模式切换');
  }, 2500);
  confirmFlightMode();
}

async function triggerTelemetryHotkey(name) {
  if (!telemetrySourceCommandable()) {
    showTelemetryFeedback('当前数据源不能下发控制指令');
    return false;
  }
  try {
    await postJson('/api/hotkeys', { name });
    return true;
  } catch (error) {
    showTelemetryFeedback(error.message || String(error));
    return false;
  }
}

async function loadAllowedActions() {
  if (!liveTelemetry) return allowedActionNames;
  try {
    const response = await fetch('/api/actions');
    if (response.ok) {
      const actions = await response.json();
      if (Array.isArray(actions)) {
        allowedActionNames = actions.map((action) => action.action_name).filter(Boolean);
      }
    }
  } catch {
    // The connection status rendered above already exposes telemetry failures.
  }
  return allowedActionNames;
}

let allowedActionsLoadedFor = '';
async function triggerTelemetryActionFromCandidates(candidates) {
  if (!telemetrySourceCommandable()) {
    showTelemetryFeedback('当前数据源不能下发控制指令');
    return false;
  }
  if (!allowedActionNames.length) await loadAllowedActions();
  const actionName = candidates.find((candidate) => allowedActionNames.includes(candidate));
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

function mapTelemetryVehicle(vehicle) {
  if (!isObject(vehicle)) return;
  dashboardState.telemetryVehicle = vehicle;
  const faces = Array.isArray(vehicle.shields?.faces) ? vehicle.shields.faces : [];
  if (faces.length >= 4) {
    state.front = ratio01(faces[0], state.front);
    state.right = ratio01(faces[1], state.right);
    state.back = ratio01(faces[2], state.back);
    state.left = ratio01(faces[3], state.left);
  } else if (vehicle.shields?.level != null) {
    const level = ratio01(vehicle.shields.level, state.front);
    state.front = level;
    state.right = level;
    state.back = level;
    state.left = level;
  }
  if (vehicle.health != null) state.hull = ratio01(vehicle.health, state.hull);

  const instruments = vehicle.flight?.instruments;
  if (isObject(instruments)) {
    const speed = finiteNumber(instruments.speed);
    const altitudeSource = instruments.radar_altitude !== undefined
      ? instruments.radar_altitude
      : instruments.altitude;
    const altitude = instrumentNumber(altitudeSource);
    const vertical = finiteNumber(instruments.vertical_speed_indicator);
    const gRaw = finiteNumber(instruments.g_meter?.current);
    const heading = finiteNumber(instruments.heading);
    if (speed != null) dashboardState.flight.speed = speed;
    // Keep a visible gap for invalid or absent radar altitude instead of a stale reading.
    dashboardState.flight.radarAltitude = altitude;
    if (vertical != null) dashboardState.flight.verticalSpeed = vertical;
    if (gRaw != null) {
      dashboardState.flight.gLoad = gRaw > 15 ? dashboardState.flight.gLoad : Math.max(0, gRaw);
    }
    if (heading != null) dashboardState.flight.heading = ((heading % 360) + 360) % 360;
    if (instruments.hydrogen_fuel != null) {
      dashboardState.hydrogenFuel = ratio01(instruments.hydrogen_fuel, dashboardState.hydrogenFuel);
    }
    if (instruments.quantum_fuel != null) {
      dashboardState.quantumFuel = ratio01(instruments.quantum_fuel, dashboardState.quantumFuel);
    }
  }

  const power = vehicle.power;
  if (isObject(power)) {
    POWER_DEFINITIONS.forEach(({ key }) => {
      if (typeof power[key] === 'boolean') dashboardState.powers[key] = power[key];
    });
  }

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
  const doorLock = String(vehicle.doors?.lock_state || '').toUpperCase();
  if (doorLock === 'LOCKED' || doorLock === 'UNLOCKED') {
    dashboardState.controls['door-lock'] = doorLock === 'LOCKED';
  }

  const settings = vehicle.flight?.settings;
  const availability = (entry) => {
    if (!isObject(entry)) return null;
    if (typeof entry.active === 'boolean') return entry.active;
    if (typeof entry.enabled === 'boolean') return entry.enabled;
    return null;
  };
  if (settings) {
    const coupled = availability(settings.ifcs_coupled);
    if (coupled != null) dashboardState.controls.coupled = coupled;
    const cruise = availability(settings.ifcs_cruise_mode);
    if (cruise != null) dashboardState.controls.cruise = cruise;
    if (typeof settings.flight_light_amplification === 'boolean') {
      dashboardState.controls['light-amp'] = settings.flight_light_amplification;
    }
  }
  if (typeof vehicle.lights_enabled === 'boolean') {
    dashboardState.controls.lights = vehicle.lights_enabled;
  }
  if (isObject(vehicle.annunciators)) {
    dashboardState.telemetryAnnunciators = vehicle.annunciators;
  }
}

function mapTelemetryQuantum(actorState, vehicle) {
  const quantum = isObject(vehicle?.quantum_travel) ? vehicle.quantum_travel : {};
  const stateName = String(quantum.state || 'OFF').toUpperCase();
  const operator = String(actorState?.operator_mode || dashboardState.telemetryOperatorMode || '').toUpperCase();
  const active =
    operator === 'QUANTUM_NAVIGATION' ||
    ['ALIGNING', 'TRAVELING', 'COOLDOWN'].includes(stateName);
  const spool = clamp(finiteNumber(quantum.spool_ratio) ?? 0, 0, 1);
  const calibration = clamp(finiteNumber(quantum.calibration_ratio) ?? 0, 0, 1);

  dashboardState.quantumRoute = {
    destination: quantum.destination?.display_name || '未选择目的地',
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
  } else if (stateName === 'COOLDOWN') {
    dashboardState.quantumThermalPhase = 'cooling';
    // The SDK exposes only the cooldown state, without a remaining ratio.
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
        walkState.seatName = '';
        shipIdentityKnown = false;
      } else if (typeof actorState.seat_name === 'string') {
        const seatName = actorState.seat_name.trim();
        if (seatName && seatName !== walkState.seatName) {
          walkState.seatName = seatName;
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
    if (actorState.operator_mode) {
      dashboardState.telemetryOperatorMode = String(actorState.operator_mode).toUpperCase();
      dashboardState.operatorMode = dashboardState.telemetryOperatorMode.toLowerCase();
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

function applyTelemetryState() {
  confirmFlightMode();
  const root = isObject(transportState) ? transportState : {};
  const actor = isObject(root.actor) ? root.actor : null;
  const vehicle = isObject(root.vehicle) ? root.vehicle : null;
  const previous = walkState.occupancy;
  if (vehicle) mapTelemetryVehicle(vehicle);
  if (actor) mapTelemetryActor(actor);
  if (vehicle && vehicleHasIdentity(vehicle)) {
    shipIdentityKnown = true;
  } else if (walkState.occupancy === 'ship' && previous !== 'ship') {
    shipIdentityKnown = false;
  }
  syncShipTheme(vehicle, previous);
  mapTelemetryQuantum(actor?.state, vehicle || dashboardState.telemetryVehicle);

  if (selectedView() !== walkState.view) {
    if (healthTweenFrame !== null) {
      cancelAnimationFrame(healthTweenFrame);
      healthTweenFrame = null;
    }
    renderedValues.clear();
    renderView();
  }
  trackShieldMotion(vehicle);
  if (walkState.view === 'walk') {
    renderChanged(renderTopbar, walkState.playerName, walkState.locomotion);
    renderChanged(renderWalkVitals, walkState.vitals);
    renderChanged(renderWalkEnvironment, walkState.environment, walkState.locomotion);
    renderChanged(renderWalkLocation, walkState.location, walkState.jurisdiction,
      walkState.armisticeZone, walkState.uecBalance);
    const endsAt = walkState.contractTracked && walkState.contract?.endsAtUnixMs;
    const remaining = endsAt ? Math.ceil((endsAt - telemetryNowMs()) / 1000) : null;
    renderChanged(renderWalkContract, walkState.contractTracked, walkState.contract, remaining);
    return;
  }
  const ship = dashboardState;
  renderChanged(renderTopbar, ship.telemetryVehicle?.name,
    ship.telemetryVehicle?.master_mode?.mode, ship.quantumThermalPhase);
  renderChanged(render, state);
  renderChanged(renderAlerts, ship.telemetryAnnunciators || getAlertStatuses());
  renderChanged(renderFlight, ship.flight);
  renderChanged(renderPower, ship.powers);
  renderChanged(renderQuantum, ship.quantumThermalPhase, ship.quantumThermalProgress,
    ship.quantumCalibrationActive, ship.quantumCalibrationProgress, ship.quantumRoute,
    telemetryRuntime.source?.mode);
  renderChanged(renderControls, ship.controls, ship.operatorMode, ship.atcState,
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

function renderTelemetryRuntime() {
  if (!liveTelemetry) return;
  telemetryRuntime = isObject(telemetryRuntime) ? telemetryRuntime : {};
  const source = telemetryRuntime.source || {};
  const label = document.querySelector('#connection-label');
  const dot = document.querySelector('#connection-dot');
  dot.classList.remove('is-live', 'is-mock', 'is-replay', 'is-offline', 'is-error');
  if (source.mode === 'live') {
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
  if (source.connected && allowedActionsLoadedFor !== `${source.mode}:${source.status?.code}`) {
    allowedActionsLoadedFor = `${source.mode}:${source.status?.code}`;
    loadAllowedActions();
  }
  if (source.mode !== 'live' && source.mode !== 'mock') allowedActionsLoadedFor = '';
}

function connectTelemetryEvents() {
  telemetryEventSource = new EventSource('/events');
  telemetryEventSource.addEventListener('snapshot', (event) => {
    try {
      const payload = JSON.parse(event.data);
      const revision = Number(payload.revision || 0);
      lastShieldSample = null;
      // A reconnect may reach a restarted hub with a lower revision.
      transportRevision = revision;
      transportState = isObject(payload.state) ? payload.state : {};
      transportMeta = isObject(payload.meta) ? payload.meta : {};
      transportStatus = isObject(payload.status) ? payload.status : transportStatus;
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
      if (isObject(payload.status)) transportStatus = payload.status;
      if (isObject(payload.meta)) Object.assign(transportMeta, payload.meta);
      renderTelemetryRuntime();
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
      if (previousMode !== telemetryRuntime.source?.mode) scheduleTelemetryRender();
      renderTelemetryRuntime();
    } catch (error) {
      console.warn('Invalid runtime event', error);
    }
  });
  telemetryEventSource.onopen = () => renderTelemetryRuntime();
  telemetryEventSource.onerror = () => {
    document.querySelector('#connection-label').textContent = '页面已断开';
    document.querySelector('#connection-dot').className = 'live-dot is-error';
  };
}

async function initializeTelemetryBackend() {
  let session;
  try {
    const response = await fetch('/api/session');
    if (!response.ok) return;
    session = await response.json();
  } catch {
    return;
  }
  if (!isObject(session?.runtime)) return;
  liveTelemetry = true;
  dashboardState.atcState = 'idle';
  stopQuantumFrame();
  dashboardState.controlPending.clear();
  dashboardState.controlTimers.forEach((timer) => clearTimeout(timer));
  dashboardState.controlTimers.clear();
  document.querySelector('.footer-actions').hidden = true;
  telemetryRuntime = session.runtime;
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

initializeDashboard();
initializeWalk();
createShieldScene();
initializeScreenToggle();
applyShipTheme(document.documentElement.dataset.theme);
render();
renderWalk();
renderView();
updateClock();
const draftLogoPreload = document.querySelector('.draft-logo-final');
if (typeof draftLogoPreload?.decode === 'function') {
  void draftLogoPreload.decode().catch(() => {});
}
window.updateShieldDynamics = updateShieldDynamics;
if (displayOptions.get('demo') !== '1') initializeTelemetryBackend();

setInterval(updateClock, 1000);
setInterval(updateFlightDemo, 850);
