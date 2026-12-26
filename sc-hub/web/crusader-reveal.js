import * as THREE from './vendor/three.module.min.js';

// March through a moving density field. World-space sampling keeps nearby
// wisps moving faster than distant cloud banks as the camera climbs.
const cloudShader = `
  uniform highp sampler3D volume;
  uniform float seconds;
  uniform float aspect;
  varying vec2 screen;

  float noiseAt(vec3 point) {
    return texture(volume, point / 64.0).r - .5;
  }

  float density(vec3 p) {
    vec3 wind = vec3(.13, .045, -.07) * seconds;
    vec3 q = p * 1.17 + wind;
    float billows = noiseAt(q) + .51 * noiseAt(q * 2.13 - wind)
      + .32 * noiseAt(q * 4.4 + wind) + .18 * noiseAt(q * 9.2 - wind * 2.)
      + .085 * noiseAt(q * 18.6 + wind * 2.5);
    float sides = smoothstep(.25, 1.9, abs(p.x + .36 * sin(p.z * 1.7)));
    // A low ridge crosses the flight path just before the sun breaks through.
    float ridge = 1.1 * exp(-1.45 * (p.z - 3.4) * (p.z - 3.4));
    return 1.18 * sides + ridge + 1.52 * billows - p.y - .25;
  }

  void main() {
    float t = seconds;
    vec2 view = screen * vec2(aspect, 1.);
    vec3 eye = vec3(.15 * sin(t * 1.6), -1.58 + .73 * t, 1.85 * t);
    vec3 ray = normalize(vec3(view.x, view.y + .12, 1.35));
    vec3 sun = normalize(vec3(.76, .72, .75));
    float light = smoothstep(.1, 3.7, t);
    float forward = pow(max(dot(ray, sun), 0.), 5.);
    vec3 shadow = mix(vec3(.035,.09,.21), vec3(.25,.30,.54), light);
    vec3 bright = mix(vec3(.39,.48,.68), vec3(1.,.75,.69), light);
    vec4 fog = vec4(0.);
    float jitter = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711,.005837))));
    float distanceAlong = .05 + .10 * jitter;
    for (int i = 0; i < 32; i++) {
      vec3 p = eye + ray * distanceAlong;
      float stepSize = .10 + distanceAlong * .055;
      float d = density(p);
      if (d > 0.) {
        float edge = clamp((d - density(p + sun * .27)) * 2.4, 0., 1.);
        float scatter = edge * exp(-.95 * d);
        vec3 color = mix(shadow, bright, scatter + .13 * forward);
        color += vec3(.31,.18,.10) * pow(scatter, 3.) * light;
        float opacity = 1. - exp(-min(d, 1.) * stepSize * 7.2);
        fog += (1. - fog.a) * vec4(color, 1.) * opacity;
        if (fog.a > .993) break;
      }
      distanceAlong += stepSize;
    }
    gl_FragColor = fog * (1. - smoothstep(3.05, 5.2, t));
  }
`;

function flyThroughClouds(stage, clock) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2', { alpha: true, depth: false, antialias: false });
  if (!context) return;

  const renderer = new THREE.WebGLRenderer({ canvas, context, alpha: true });
  const samples = new Uint8Array(64 ** 3);
  let seed = 714;
  for (let i = 0; i < samples.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    samples[i] = seed >>> 24;
  }
  const volume = new THREE.Data3DTexture(samples, 64, 64, 64);
  volume.format = THREE.RedFormat;
  volume.minFilter = volume.magFilter = THREE.LinearFilter;
  volume.wrapS = volume.wrapT = volume.wrapR = THREE.RepeatWrapping;
  volume.needsUpdate = true;
  const uniforms = { volume: { value: volume }, seconds: { value: 0 }, aspect: { value: 1 } };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      varying vec2 screen;
      void main() {
        screen = position.xy;
        gl_Position = vec4(position.xy, 0., 1.);
      }`,
    fragmentShader: cloudShader,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  const camera = new THREE.Camera();
  quad.frustumCulled = false;
  stage.querySelector('.sunrise').before(canvas);
  stage.classList.add('volumetric');
  let frame;
  function dispose() {
    cancelAnimationFrame(frame);
    canvas.remove();
    quad.geometry.dispose();
    material.dispose();
    volume.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
  function render() {
    const seconds = clock.currentTime / 1000;
    if (seconds >= 5.2 || context.isContextLost()) {
      if (seconds < 5.2) stage.classList.remove('volumetric');
      dispose();
      return;
    }
    // Bound the fragment cost independently of device pixel ratio.
    const aspect = stage.clientWidth / Math.max(stage.clientHeight, 1);
    if (aspect !== uniforms.aspect.value || frame === undefined) {
      uniforms.aspect.value = aspect;
      const height = Math.sqrt(125000 / Math.max(aspect, .1));
      renderer.setSize(Math.ceil(height * aspect), Math.ceil(height), false);
    }
    uniforms.seconds.value = seconds;
    renderer.render(quad, camera);
    frame = requestAnimationFrame(render);
  }
  render();
  return () => {
    if (canvas.isConnected) dispose();
  };
}


const INTRO_MS = 8000;
let stop;

export function cancel() {
  stop?.();
}

// The arc follows the centre of the C in the manufacturer's 192-unit artwork.
const arc = 'A25 25 0 1 1 122 86';
const logo = '<image href="./assets/crusader.svg" width="192" height="192"/>';

export function play(parts) {
  cancel();
  const stage = document.createElement('div');
  stage.className = 'crusader-boot';
  stage.setAttribute('aria-hidden', 'true');
  stage.innerHTML = `
    <div class="sky"></div>
    <svg class="port" viewBox="0 0 420 150" fill="currentColor">
      <defs>
        <g id="crusader-dock">
          <path d="M0 56H24L36 50H63V45H82L87 33H95V20H102V44H107V10H112V44H128V50H155L165 55H206L189 61H143L133 68H119L108 100H102L96 73H83L74 87L68 67H35Z"/>
          <path d="M43 55V25H45V55M109 12V0H110V12M150 55V31H152V55M70 60H77V105H70M122 60H126V80H122"/>
          <path d="M10 56H194M38 59H82" stroke="#ffe2ca" stroke-width="1.6"/>
        </g>
      </defs>
      <use href="#crusader-dock" transform="translate(33 25)"/>
      <use href="#crusader-dock" transform="translate(290 49) scale(.49)"/>
      <path d="M0 80L355 74" stroke="currentColor" stroke-width="2"/>
    </svg>
    <div class="bank far"></div><div class="bank near"></div>
    <div class="mist"></div><div class="sunrise"></div>
    <svg class="crest" viewBox="0 0 192 192">
      <defs>
        <clipPath id="crusader-blade"><path d="M70 8H124V54H104V104H89V54H70Z"/></clipPath>
        <clipPath id="crusader-type"><rect y="124" width="192" height="68"/></clipPath>
        <mask id="crusader-ring">
          <path class="orbit" d="M122 92 ${arc}" pathLength="1" fill="none" stroke="white" stroke-width="20"/>
          <path d="M88 55H105V105H88Z" fill="black"/>
        </mask>
        <mask id="crusader-metal" mask-type="alpha">${logo}</mask>
        <linearGradient id="crusader-glint">
          <stop stop-color="white" stop-opacity="0"/>
          <stop offset=".5" stop-color="#fff9e3"/>
          <stop offset="1" stop-color="white" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <g mask="url(#crusader-ring)">${logo}</g>
      <path class="trail" d="M420 22C310 23 150 19 122 92 ${arc}" pathLength="1" fill="none" stroke="#fffbe6" stroke-width="1.4"/>
      <g class="blade"><g clip-path="url(#crusader-blade)">${logo}</g></g>
      <g class="letters" clip-path="url(#crusader-type)">${logo}</g>
      <g mask="url(#crusader-metal)">
        <rect class="glint" y="-20" width="36" height="240" fill="url(#crusader-glint)"/>
      </g>
    </svg>`;
  document.body.append(stage);
  const motions = [];
  function animate(target, frames, delay, duration, easing = 'ease-in-out') {
    const node = typeof target === 'string' ? stage.querySelector(target) : target;
    const motion = node.animate(frames, { delay, duration, easing, fill: 'both' });
    motions.push(motion);
    return motion;
  }

  const sky = animate('.sky', [
    { transform: 'scale(1)' },
    { transform: 'scale(1.04)', offset: .5 },
    { transform: 'scale(1.085)' },
  ], 0, INTRO_MS);
  animate('.port', [
    { transform: 'translate(18%,-28%) scale(.7)', opacity: 0 },
    { transform: 'translate(0,0)', opacity: .58, offset: .53 },
    { transform: 'translate(-27%,50%) scale(1.13)', opacity: 0 },
  ], 1550, 4800);
  animate('.far', { transform: ['translate(6%,-43%) scale(-1.17,1.17)', 'translate(-7%,49%) scale(-1.46,1.46)'] }, 0, 6700);
  animate('.near', { transform: ['translate(-7%,-39%) scale(1.34)', 'translate(15%,77%) scale(2)'] }, 0, 4650);
  animate('.mist', { opacity: [.96, .76, 0] }, 0, 3650);
  animate('.sunrise', { opacity: [0, .83, .24] }, 2460, 2080);
  animate('.trail', { strokeDashoffset: [.27, -1.04] }, 3540, 1910, 'linear');
  animate('.orbit', { strokeDashoffset: [1, 0] }, 4890, 510, 'linear');
  animate('.blade', [
    { transform: 'translateY(-128px)', opacity: 0 },
    { transform: 'translateY(-49px)', opacity: 1, offset: .4 },
    { transform: 'translateY(0)', opacity: 1 },
  ], 5250, 870, 'cubic-bezier(.3,0,.15,1)');
  animate('.letters', { clipPath: ['inset(64% 50% 0)', 'inset(64% 0 0)'] }, 5910, 970);
  animate('.glint', { transform: ['translateX(-40px) skewX(-14deg)', 'translateX(249px) skewX(-14deg)'] }, 6130, 1340);
  animate(stage, { opacity: [1, 0] }, INTRO_MS - 510, 510);
  [parts.topbar, parts.shield, parts.flight, parts.alerts, parts.power, parts.quantum, ...parts.cards]
    .forEach((node, i) => animate(node, { opacity: [0, 1] }, INTRO_MS - 340 + i * 26, 370));
  const releaseClouds = flyThroughClouds(stage, sky);
  const last = animate(parts.footer, { opacity: [0, 1] }, INTRO_MS + 400, 320);
  stop = () => {
    last.onfinish = null;
    releaseClouds?.();
    motions.forEach(motion => motion.cancel());
    stage.remove();
    stop = null;
  };
  last.onfinish = stop;
}
