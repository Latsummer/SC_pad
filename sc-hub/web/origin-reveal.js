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

  vec3 backdrop(vec2 p, vec3 sources, float lightFill, float frost) {
    float time = uTime;
    // Continuous waves avoid lattice boundaries across the full-screen gradients.
    float wave = sin(p.y * 4.8 + time * 0.72 + sin(p.x * 3.1 - time * 0.53));
    float tide = cos(p.x * 4.2 - p.y * 2.1 - time * 0.86 + wave * 0.85);
    float swirl = 0.5 + 0.26 * wave + 0.24 * tide;
    float radius = length(p * vec2(0.64, 0.82));

    // Blue Origin silk emerges as light spreads outward from the center.
    float silkA = pow(
      max(0.0, 1.0 - abs(sin(
        p.x * 1.72 + p.y * 0.56 +
        sin(p.y * 3.25 + time * 0.22) * 1.08 +
        sin(p.x * 1.55 - time * 0.09) * 0.34 + time * 0.08
      ))),
      5.0
    );
    float silkB = pow(
      max(0.0, 1.0 - abs(sin(
        p.x * 1.02 - p.y * 1.58 + time * 0.15 +
        sin(p.x * 2.65 - time * 0.18) * 1.02 +
        sin(p.y * 2.1 + time * 0.11) * 0.42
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

    // Sweep the full viewport, including the refracted backdrop. Limit the
    // diagonal offset on portrait screens so the band spans the full height.
    float pulse = smoothstep(0.20, 0.31, uReveal) * (1.0 - smoothstep(0.74, 0.85, uReveal));
    if (pulse > 0.0) {
      float tilt = min(0.32, 0.18 * uAspect);
      float across = (p.x - tilt * p.y) / uAspect - (uReveal - 0.515) * 1.8;
      float glow = exp(-across * across * 48.0);
      color += vec3(0.025, 0.18, 0.21) * glow * pulse;
    }

    // Frost builds over the same blue silk, never a flat white screen.
    float pearl = 0.5 + 0.5 * sin(p.x * 3.5 + p.y * 3.2 + time * 1.08 + tide);
    vec3 mist = mix(vec3(0.54, 0.60, 0.67), vec3(0.63, 0.68, 0.73), pearl);
    // Fold cyan into the pearl mist as the mark turns to ink. The same
    // currents drive both layers, with no second directional sweep.
    if (frost > 0.0) {
      vec2 drift = p + vec2(tide, wave) * 0.16;
      float cloud = sin(drift.x * 3.9 + drift.y * 1.8 - time * 1.48 + wave * 0.5);
      float veil = cos(drift.y * 4.5 - drift.x * 1.9 - time * 1.12 + cloud * 0.65);
      float haze = smoothstep(-0.85, 0.95, 0.55 * cloud + 0.45 * veil);
      mist = mix(mist, vec3(0.41, 0.71, 0.79), haze * 0.58);
    }
    vec3 frosted = mix(ocean, mist, 0.72);
    float centerLight = exp(-dot(p, p) * 1.85);
    frosted += vec3(0.10) * centerLight;
    frosted += sources * 0.075;
    // Let the center lead slightly, with the full fade duration at every pixel.
    float lead = 0.32 - min(radius, 0.85) + (swirl - 0.5) * 0.32;
    float frostSpread = frost + lead * frost * (1.0 - frost);
    return mix(color, frosted, frostSpread);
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
    // Start lifting the blue just before the ink sets.
    float frost = smoothstep(0.62, 1.0, reveal);
    float inkMix = smoothstep(0.66, 1.0, reveal);

    // Orbiting light sources illuminate the darkness first.
    vec3 sources = lightSources(p, flowTime);
    vec3 color = backdrop(p, sources, lightFill, frost);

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
    // A travelling bend follows the wordmark. Keep its phase independent of
    // the baked arrival time so the inverse warp stays continuous across gaps.
    float shapeMotion = 1.0 - smoothstep(0.15, 0.88, logoClock);
    vec2 fluidLocal = local + (warp * 0.55 + ripple * 0.20) * (0.07 * shapeMotion * motion);

    float phase = logoClock - (0.35 + 0.32 * local.x - 0.045 * local.y);
    float bend = smoothstep(-0.14, 0.0, phase) * (1.0 - smoothstep(0.015, 0.145, phase));
    fluidLocal += bend * vec2(
      0.014 * sin(local.y * 7.2 + local.x * 5.0 - phase * 19.0),
      0.021 * cos(local.x * 15.0 + local.y * 2.0 - phase * 23.0)
    );

    vec3 markData = logoData(fluidLocal, logoLod);
    if (markData.r <= 0.0) return;
    // The center runs ahead of the contact line, rounding the advancing tip.
    // Sample timing at base resolution so mipmaps cannot mix adjacent letters.
    float arrival = logoData(fluidLocal, 0.0).b;
    float heightC = markData.g;
    // A thin stream leads the fill. Its shoulders reach full width behind it.
    float shoulder = 1.0 - smoothstep(0.45, 0.97, heightC);
    float age = logoClock - arrival + 0.009 * ripple.x - 0.017 * (1.0 - heightC)
      - 0.061 * shoulder * bend;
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
    vec3 normal = normalize(vec3(slope * 9.5 + tip * front * 2.6, 1.0));
    float grazing = 1.0 - normal.z;
    float edge = smoothstep(0.22, 0.65, grazing);
    float wake = exp(-age * 14.0) * sin(age * 85.0);
    // A convex stroke bends rays inward. The moving lip and its wake
    // displace the same background as the bevel, without tinting the face.
    float depth = heightC * (0.32 + 0.09 * front);
    vec2 innerWave = ripple * (0.17 + 0.52 * wake) * motion;
    vec2 bent = p - (normal.xy + innerWave) * depth;
    vec2 dispersion = normal.xy * depth * (0.025 + 0.10 * edge);
    vec3 refrR = lightSources(bent + dispersion, flowTime);
    vec3 refrG = lightSources(bent, flowTime);
    vec3 refrB = lightSources(bent - dispersion, flowTime);
    vec3 refractedLight = vec3(refrR.r, refrG.g, refrB.b);
    vec3 transmitted = backdrop(bent, refractedLight, lightFill, frost);

    // Keep the sharp rim separate from the softer light inside the stroke.
    vec2 axis = normalize(vec2(-0.52, 0.85) + ripple * 0.32);
    float facing = dot(normal.xy, axis);
    float glint = pow(max(dot(normal, vec3(axis * 0.8, 0.6)), 0.0), 48.0);
    float rim = edge * edge * (0.10 + 0.52 * abs(facing));
    vec3 fringe = mix(vec3(0.56, 0.86, 1.0), vec3(1.0, 0.81, 0.69),
      smoothstep(-0.4, 0.4, facing));
    float lip = front * front * (0.32 + 0.48 * heightC);
    vec3 glassColor = transmitted + fringe * rim +
      vec3(0.88, 0.97, 1.0) * (glint + lip);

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

export function preload() {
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

let ready = false;

function drawOpening() {
  resizeOriginReveal(overlay);
  const { uTime, uSequenceTime, uReveal, uFade, uLightIntensity } =
    originRevealMaterial.uniforms;
  uTime.value = 0;
  uSequenceTime.value = 0;
  uReveal.value = 0;
  uFade.value = 1;
  uLightIntensity.value.set(1, 1);
  originRevealRenderer.render(originRevealScene, originRevealCamera);
}

export function prepare(logo) {
  if (ready) return;
  ensureOriginRevealScene(overlay);
  const { uLogo, uLogoStep } = originRevealMaterial.uniforms;
  uLogo.value = logo;
  uLogoStep.value.set(2 / logo.image.width, 2 / logo.image.height);
  drawOpening();
  // A hidden canvas may leave GPU work queued until its first composite.
  // Fence the warm-up draw without waiting for a readback on the main thread.
  const gl = originRevealRenderer.getContext();
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  if (fence) gl.deleteSync(fence);
  ready = true;
}

export function dispose() {
  if (!overlay.hidden) return;
  originRevealMaterial?.uniforms.uLogo.value?.dispose();
  originRevealMaterial?.dispose();
  originRevealScene?.children[0]?.geometry.dispose();
  originRevealRenderer?.setSize(1, 1, false);
  originRevealRenderer?.dispose();
  originRevealRenderer = originRevealMaterial = originRevealScene = originRevealCamera = null;
  originRevealLogo = null;
  originRevealCanvasKey = '';
  ready = false;
}

export async function play(parts) {
  cancel();
  const token = originRevealToken;
  const root = document.documentElement;
  root.classList.add('is-origin-revealing');
  overlay.classList.add('is-preparing');
  overlay.hidden = false;
  try {
    if (!ready) {
      const [logo] = await Promise.all([preload(), afterPaint()]);
      if (token !== originRevealToken) return;
      prepare(logo);
      await afterPaint();
    } else {
      // WebGL may discard the drawing buffer between frames.
      drawOpening();
    }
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
