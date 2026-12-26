import * as THREE from './vendor/three.module.min.js';

document.body.insertAdjacentHTML('beforeend', `
  <div class="origin-reveal" id="origin-reveal" aria-hidden="true" hidden>
    <canvas id="origin-reveal-canvas"></canvas>
  </div>
`);
const overlay = document.querySelector('#origin-reveal');
const { clamp } = THREE.MathUtils;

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
    // Offset elliptical paths keep the two pools of light distinct as they cross.
    float angle = time * 0.92 - 0.88;
    vec2 a = vec2(0.43 * cos(angle), 0.24 * sin(angle));
    vec2 b = vec2(-0.46 * cos(angle + 0.32), -0.27 * sin(angle + 0.32));
    float glowA = exp(-dot(p - a, p - a) * 10.0);
    float glowB = exp(-dot(p - b, p - b) * 12.0);
    return vec3(0.45, 0.73, 1.0) * glowA * 1.08 +
      vec3(0.773, 0.796, 0.827) * glowB * 0.66;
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
    float logoClock = clamp((time - 0.95) / 2.75, 0.0, 1.0);
    if (logoClock <= 0.0) return;

    // The mark begins as refractive liquid glass in the dark.
    float halfWidth = min(uAspect * 0.3, 0.72);
    float halfHeight = halfWidth / 2.358974;
    float growthScale = mix(0.9, 1.0, smoothstep(0.0, 0.45, logoClock));
    vec2 local = p / (vec2(halfWidth, halfHeight) * growthScale);
    // The texture spans [-1, 1]; the liquid warp can move it by less than 0.08.
    if (max(abs(local.x), abs(local.y)) > 1.08) return;

    float componentStart = logoData(local).b * 0.78;
    float unit = smoothstep(componentStart, componentStart + 0.22, logoClock);
    if (unit <= 0.0) return;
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

    vec3 markData = logoData(fluidLocal);
    if (markData.r <= 0.0) return;

    float cells = fbm(local * 2.1 + vec2(flowTime * 0.21, -flowTime * 0.13) + warp * 0.45);
    float threshold = mix(1.08, -0.08, unit);
    float density = markData.r * (0.58 + cells * 0.55);
    float fragments = smoothstep(threshold, threshold + 0.12, density) * pieceVisible;
    float solidMorph = smoothstep(0.46, 0.92, unit);
    float coverage = mix(fragments, smoothstep(0.015, 0.985, markData.r) * pieceVisible, solidMorph);
    if (coverage <= 0.0) return;

    vec3 ink = vec3(0.0015, 0.0035, 0.008);
    if (inkMix >= 1.0) {
      gl_FragColor.rgb = mix(color, ink, coverage);
      return;
    }

    // Height-map normals give the flat SVG real liquid thickness and refraction.
    float texel = 2.0 / 1024.0;
    float heightC = markData.g;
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
  const image = new Image();
  image.src = './assets/origin-logo.svg';
  await image.decode();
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
    // Let the dashboard's initial shield draw settle before submitting the reveal.
    await afterPaint();
    if (token !== originRevealToken) return;
    ensureOriginRevealScene(overlay);
    await ensureOriginRevealLogo();
    if (token !== originRevealToken) return;
    resizeOriginReveal(overlay);
    const { uTime, uReveal, uFade } = originRevealMaterial.uniforms;
    uTime.value = 0;
    uReveal.value = 0;
    uFade.value = 1;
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
      delay: 6980 + index * 75,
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
  await completion;
}
