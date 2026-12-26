import * as THREE from './vendor/three.module.min.js';

document.body.insertAdjacentHTML('beforeend', `
  <div class="origin-reveal" id="origin-reveal" aria-hidden="true" hidden>
    <canvas id="origin-reveal-canvas"></canvas>
  </div>
`);
const overlay = document.querySelector('#origin-reveal');
const { clamp } = THREE.MathUtils;

const OPENING_EXTENSION_MS = 1280;
const ORIGIN_REVEAL_VISIBLE_UNTIL = 6720 + OPENING_EXTENSION_MS;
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
  uniform float uSequenceTime;
  uniform float uReveal;
  uniform float uFade;
  uniform float uAspect;
  uniform vec2 uLightIntensity;
  uniform sampler2D uLogo;
  uniform vec2 uLogoStep;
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

  vec3 logoData(vec2 local, float lod) {
    vec2 uv = local * 0.5 + 0.5;
    float inside =
      step(0.0, uv.x) * step(uv.x, 1.0) *
      step(0.0, uv.y) * step(uv.y, 1.0);
    vec4 data = texture2DLodEXT(uLogo, clamp(uv, 0.0, 1.0), lod);
    return data.rgb * inside;
  }

  vec3 lightSources(vec2 p, float time) {
    // Offset elliptical paths keep the two pools of light distinct as they cross.
    float angle = time * 0.92 - 0.88;
    vec2 a = vec2(0.43 * cos(angle), 0.24 * sin(angle));
    vec2 b = vec2(-0.46 * cos(angle + 0.32), -0.27 * sin(angle + 0.32));
    float glowA = exp(-dot(p - a, p - a) * 10.0);
    float glowB = exp(-dot(p - b, p - b) * 12.0);
    return vec3(0.45, 0.73, 1.0) * glowA * (1.08 * uLightIntensity.x) +
      vec3(0.773, 0.796, 0.827) * glowB * (0.66 * uLightIntensity.y);
  }

  void main() {
    float time = uTime;
    vec2 p = vec2((vUv.x - 0.5) * uAspect, vUv.y - 0.5);

    float reveal = clamp(uReveal, 0.0, 1.0);
    float settled = smoothstep(0.68, 1.0, reveal);
    float motion = 1.0 - settled;
    // The logo settles independently of the moving lights and silk.
    float flowTime = time;
    float lightFill = smoothstep(0.14, 0.84, reveal);
    float frost = smoothstep(0.42, 0.98, reveal);
    float inkMix = smoothstep(0.66, 1.0, reveal);

    // Orbiting light sources illuminate the darkness first.
    vec3 sources = lightSources(p, flowTime);
    // Continuous waves avoid lattice boundaries across the full-screen gradients.
    float wave = sin(p.y * 4.8 + time * 0.72 + sin(p.x * 3.1 - time * 0.53));
    float tide = cos(p.x * 4.2 - p.y * 2.1 - time * 0.86 + wave * 0.85);
    float swirl = 0.5 + 0.26 * wave + 0.24 * tide;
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
    float pearl = 0.5 + 0.5 * sin(p.x * 3.5 + p.y * 3.2 + time * 0.74 + tide);
    vec3 mist = mix(vec3(0.63, 0.69, 0.76), vec3(0.76, 0.77, 0.79), pearl);
    vec3 frosted = mix(ocean, mist, 0.72);
    float centerLight = exp(-dot(p, p) * 1.85);
    frosted += vec3(0.13, 0.13, 0.12) * centerLight;
    frosted += sources * 0.10;
    float frostSpread = smoothstep(
      0.0, 0.4,
      frost * 1.38 - radius * 0.62 + (swirl - 0.5) * 0.16
    );
    color = mix(color, frosted, frostSpread);

    // Static, pixel-scale dithering softens quantization without animated grain.
    float grain = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584))));
    color += (grain - 0.5) / 255.0;

    gl_FragColor = vec4(color, uFade);
    float logoClock = clamp((uSequenceTime - 0.95) / 2.75, 0.0, 1.0);
    if (logoClock <= 0.0) return;

    // The mark begins as refractive liquid glass in the dark.
    float halfWidth = min(uAspect * 0.3, 0.72);
    float halfHeight = halfWidth / 2.358974;
    float growthScale = mix(0.9, 1.0, smoothstep(0.0, 0.45, logoClock));
    vec2 local = p / (vec2(halfWidth, halfHeight) * growthScale);
    // Use a pixel-sized footprint for coverage and bevel on small screens.
    vec2 footprint = fwidth(local) / uLogoStep;
    float logoLod = max(0.0, log2(max(footprint.x, footprint.y)));
    // Leave room around the texture for the maximum liquid warp.
    if (max(abs(local.x), abs(local.y)) > 1.11) return;

    float flowA = fbm(local * 1.55 + vec2(flowTime * 0.23, -flowTime * 0.15));
    float flowB = fbm(local * 1.55 + vec2(5.1 - flowTime * 0.12, 2.7 + flowTime * 0.18));
    vec2 warp = vec2(flowA, flowB) - 0.5;
    vec2 ripple = vec2(
      sin(local.y * 4.1 + flowTime * 1.02 + flowB * 4.0),
      cos(local.x * 3.6 - flowTime * 0.88 + flowA * 4.0)
    );
    // Use one continuous warp across strokes and the gaps between them.
    // Stroke timing only affects visibility after sampling the warped shape.
    float shapeMotion = 1.0 - smoothstep(0.15, 0.88, logoClock);
    vec2 fluidLocal = local + (warp * 0.55 + ripple * 0.20) * (0.07 * shapeMotion * motion);

    vec3 markData = logoData(fluidLocal, logoLod);
    if (markData.r <= 0.0) return;
    // The center runs ahead of the contact line, rounding the advancing tip.
    // Sample timing at base resolution so mipmaps cannot mix adjacent letters.
    float arrival = logoData(fluidLocal, 0.0).b;
    float heightC = markData.g;
    float age = logoClock - arrival + 0.009 * ripple.x - 0.017 * (1.0 - heightC);
    if (age <= 0.0) return;
    float coverage = markData.r * smoothstep(0.0, 0.009, age);

    vec3 ink = vec3(0.0015, 0.0035, 0.008);
    if (inkMix >= 1.0) {
      gl_FragColor.rgb = mix(color, ink, coverage);
      return;
    }

    // Match the normal taps to the filtered height map.
    vec2 bevelStep = uLogoStep * exp2(0.65 * logoLod);
    vec2 left = logoData(fluidLocal - vec2(bevelStep.x, 0.0), logoLod).gb;
    vec2 right = logoData(fluidLocal + vec2(bevelStep.x, 0.0), logoLod).gb;
    vec2 down = logoData(fluidLocal - vec2(0.0, bevelStep.y), logoLod).gb;
    vec2 up = logoData(fluidLocal + vec2(0.0, bevelStep.y), logoLod).gb;
    // Bend the surface toward the direction of travel only at the moving tip.
    vec2 slope = vec2(left.x - right.x, down.x - up.x);
    vec2 travel = vec2(right.y - left.y, up.y - down.y);
    float front = 1.0 - smoothstep(0.004, 0.035, age);
    vec2 tip = travel * inversesqrt(dot(travel, travel) + 0.000016);
    vec3 normal = normalize(vec3(slope * 7.5 + tip * front * 2.6, 1.0));
    float grazing = 1.0 - normal.z;
    float edge = smoothstep(0.22, 0.65, grazing);
    float wake = exp(-age * 14.0) * sin(age * 85.0);
    vec2 innerWave = ripple * (0.12 + 0.48 * wake) * motion * heightC;
    vec2 refraction = (normal.xy + innerWave) * (0.09 + 0.13 * edge + 0.09 * front);
    vec2 dispersion = normal.xy * (0.003 + 0.031 * edge);
    vec3 refrR = lightSources(p + refraction + dispersion, flowTime);
    vec3 refrG = lightSources(p + refraction, flowTime);
    vec3 refrB = lightSources(p + refraction - dispersion, flowTime);
    vec3 refractedLight = vec3(refrR.r, refrG.g, refrB.b);
    // Transmit the backdrop through the glass and bend its moving light pools.
    float lightWeight = mix((0.44 - 0.35 * frost) * (1.0 - lightSpread) +
      0.26 * (1.0 - frost) + 0.055, 0.10, frostSpread);
    vec3 transmitted = color + (refractedLight - sources) * lightWeight;

    // Narrow, moving reflections leave the flat center clear.
    vec2 axis = normalize(vec2(-0.52, 0.85) + ripple * 0.32);
    float facing = dot(normal.xy, axis);
    float glint = pow(max(dot(normal, vec3(axis * 0.8, 0.6)), 0.0), 48.0);
    float rim = edge * edge * (0.14 + 0.62 * abs(facing));
    // A soft reflected light band follows the fill, then slides across the face.
    float band = sin(age * 19.0 + ripple.x * 1.6 + fluidLocal.x * 5.0);
    float sheen = exp(-band * band * 15.0) * heightC * (0.10 + 0.23 * exp(-age * 9.0));
    vec3 fringe = mix(vec3(0.56, 0.86, 1.0), vec3(1.0, 0.81, 0.69),
      smoothstep(-0.4, 0.4, facing));
    float lip = front * front * (0.32 + 0.48 * heightC);
    vec3 glassColor = transmitted + fringe * rim +
      vec3(0.88, 0.97, 1.0) * (glint + lip + sheen);

    vec3 logoColor = mix(glassColor, ink, inkMix);
    gl_FragColor.rgb = mix(color, logoColor, coverage);
  }
`;

let originRevealToken = 0;
let originRevealFrame = null;
let originRevealAnimations = [];
let originRevealRenderer = null;
let originRevealScene = null;
let originRevealCamera = null;
let originRevealMaterial = null;
let originRevealLogo = null;
let originRevealCanvasKey = '';

function revealSmoothstep(edge0, edge1, value) {
  const progress = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return progress * progress * (3 - 2 * progress);
}

function heartbeat(time) {
  const phase = time % 1.02;
  const first = revealSmoothstep(0.04, 0.13, phase) * (1 - revealSmoothstep(0.13, 0.29, phase));
  const second = revealSmoothstep(0.29, 0.36, phase) * (1 - revealSmoothstep(0.36, 0.56, phase));
  return first + 0.48 * second;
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
      uSequenceTime: { value: 0 },
      uReveal: { value: 0 },
      uFade: { value: 1 },
      uAspect: { value: 1 },
      uLightIntensity: { value: new THREE.Vector2(1, 1) },
      uLogo: { value: null },
      uLogoStep: { value: new THREE.Vector2() },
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

function loadOriginRevealLogo() {
  if (!originRevealLogo) {
    // Lossless RGB packs the mask, bevel height, and liquid arrival time.
    originRevealLogo = new THREE.TextureLoader().loadAsync('./assets/origin-reveal-logo.webp')
      .catch((error) => {
        originRevealLogo = null;
        throw error;
      });
  }
  return originRevealLogo;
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

function afterPaint() {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  });
}

export function cancel() {
  originRevealToken += 1;
  if (originRevealFrame !== null) {
    cancelAnimationFrame(originRevealFrame);
    originRevealFrame = null;
  }
  originRevealAnimations.forEach((animation) => animation.cancel());
  originRevealAnimations = [];
  document.documentElement.classList.remove('is-origin-revealing');
  overlay.classList.remove('is-preparing');
  overlay.hidden = true;
}

export async function play(parts) {
  cancel();
  const token = originRevealToken;
  const root = document.documentElement;
  root.classList.add('is-origin-revealing');
  overlay.classList.add('is-preparing');
  overlay.hidden = false;
  try {
    // Load the texture while the dashboard's initial shield draw settles.
    const [logo] = await Promise.all([loadOriginRevealLogo(), afterPaint()]);
    if (token !== originRevealToken) return;
    ensureOriginRevealScene(overlay);
    resizeOriginReveal(overlay);
    const { uTime, uSequenceTime, uReveal, uFade, uLightIntensity, uLogo, uLogoStep } =
      originRevealMaterial.uniforms;
    uLogo.value = logo;
    uLogoStep.value.set(2 / logo.image.width, 2 / logo.image.height);
    uTime.value = 0;
    uSequenceTime.value = 0;
    uReveal.value = 0;
    uFade.value = 1;
    uLightIntensity.value.set(1, 1);
    originRevealRenderer.render(originRevealScene, originRevealCamera);
    // Give the browser a frame to composite the initial shader and texture.
    await afterPaint();
  } catch (error) {
    console.warn('Unable to initialize Origin reveal', error);
    if (token === originRevealToken) cancel();
    return;
  }
  if (token !== originRevealToken) return;
  overlay.classList.remove('is-preparing');
  const startedAt = performance.now();
  originRevealAnimations = [];
  const animateOrigin = (target, delay, duration, keyframes) => {
    if (!target || target.closest('[hidden]')) return null;
    const animation = target.animate(keyframes, {
      duration,
      delay: delay + OPENING_EXTENSION_MS,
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
  animateOrigin(parts.topbar, 6250, 260, chromeFade);
  animateOrigin(parts.status, 6240, 240, chromeFade);
  animateOrigin(parts.controls, 6240, 240, chromeFade);
  animateOrigin(parts.shield, 6380, 360, pearlArrival);
  animateOrigin(parts.flight, 6490, 330, pearlArrival);
  animateOrigin(parts.alerts, 6590, 330, pearlArrival);
  animateOrigin(parts.power, 6690, 340, pearlArrival);
  animateOrigin(parts.fuel, 6770, 260, pearlArrival);
  animateOrigin(parts.quantum, 6840, 340, pearlArrival);
  parts.cards.forEach((card, index) => {
    const animation = card.animate(pearlArrival, {
      duration: 360,
      delay: 6980 + OPENING_EXTENSION_MS + index * 75,
      easing: 'cubic-bezier(0.22, 0.68, 0.25, 1)',
      fill: 'backwards',
    });
    originRevealAnimations.push(animation);
  });
  animateOrigin(parts.footer, 7590, 410, chromeFade);
  const completion = Promise.all(originRevealAnimations.map((animation) => animation.finished))
    .catch(() => null)
    .then(() => {
      if (token !== originRevealToken) return;
      originRevealAnimations.forEach((animation) => animation.cancel());
      originRevealAnimations = [];
      root.classList.remove('is-origin-revealing');
    });
  const paint = (now) => {
    if (token !== originRevealToken) return;
    const elapsed = Math.max(0, now - startedAt);
    const seconds = elapsed / 1000;
    const sequenceSeconds = (elapsed - OPENING_EXTENSION_MS) / 1000;
    const heartbeatFade = 1 - revealSmoothstep(1.23, 2.25, sequenceSeconds);
    originRevealMaterial.uniforms.uLightIntensity.value.set(
      1 + 0.48 * heartbeatFade * heartbeat(seconds),
      1 + 0.40 * heartbeatFade * heartbeat(Math.max(0, seconds - 0.06)),
    );
    originRevealMaterial.uniforms.uTime.value = seconds;
    originRevealMaterial.uniforms.uSequenceTime.value = sequenceSeconds;
    originRevealMaterial.uniforms.uReveal.value = clamp((sequenceSeconds - 0.08) / 4.15, 0, 1);
    originRevealMaterial.uniforms.uFade.value =
      1 - revealSmoothstep(6.12, 6.72, sequenceSeconds);
    originRevealRenderer.render(originRevealScene, originRevealCamera);
    if (elapsed < ORIGIN_REVEAL_VISIBLE_UNTIL) {
      originRevealFrame = requestAnimationFrame(paint);
    } else {
      originRevealFrame = null;
      overlay.hidden = true;
    }
  };
  originRevealFrame = requestAnimationFrame(paint);
  await completion;
}
