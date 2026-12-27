import * as THREE from './vendor/three.module.min.js';

// Only the moving hardware needs depth. Both heads sample the same enamel
// and steel plate, with separate stencils and independently lit contact edges.
function faceMaterial(plate, side) {
  const stencil = document.createElement('canvas');
  stencil.width = 384;
  stencil.height = 224;
  const ctx = stencil.getContext('2d');
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff';
  ctx.font = '900 135px Arial';
  ctx.fillText(side < 0 ? '01' : '02', 192, 130);
  ctx.fillRect(50, 152, 284, 5);
  ctx.font = 'bold 26px monospace';
  ctx.fillText('AR–GO   /   2243', 192, 195);

  return new THREE.ShaderMaterial({
    uniforms: {
      plate: {value: plate},
      stencil: {value: new THREE.CanvasTexture(stencil)},
      side: {value: side},
      weld: {value: 0},
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform sampler2D plate, stencil;
      uniform float side, weld;
      varying vec2 vUv;
      void main() {
        vec4 texel = texture2D(plate, vUv);
        vec3 base = texel.rgb;
        float luma = dot(base, vec3(.25,.65,.10));
        if (texel.a < .5) discard;
        vec2 p = (vUv-vec2(.5,.748)) / vec2(.57,.24) + .5;
        float ink = texture2D(stencil, p).a;
        // The texture already contains the metal highlights. Use a broad
        // overhead fill and let only the welding contacts cast moving light.
        vec3 color = base * (.59 + .26*vUv.y) * (1. - .93*ink);
        float edge = side * (vUv.x-.5) + .5;
        float arc = exp(-edge*5. - pow(abs(vUv.y-.5)*3., 2.));
        color += vec3(1.,.32,.045) * weld * arc * (.12 + 1.5*luma);
        gl_FragColor = vec4(color,1.);
        #include <colorspace_fragment>
      }`,
  });
}

function texture(image) {
  const map = new THREE.Texture(image);
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;
  return map;
}

export function createRail(canvas, [carriageImage, wheelImage, railImage]) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  const plate = texture(carriageImage);
  const track = texture(railImage);
  track.wrapS = THREE.MirroredRepeatWrapping;
  track.repeat.x = 26;
  const railFace = new THREE.MeshBasicMaterial({map: track, color: 0xd0d0d0});
  const hub = new THREE.MeshBasicMaterial({map: texture(wheelImage), color: 0xdadada, alphaTest: .5});
  const camera = new THREE.PerspectiveCamera(38, 1, .1, 90);
  const scene = new THREE.Scene();
  const paint = (color, specular = 0x666666) =>
    new THREE.MeshPhongMaterial({ color, specular, shininess: 32 });
  const black = paint(0x15191c, 0x34393c);
  const graphite = paint(0x434b52);
  const alloy = paint(0xa1abb1, 0xffffff);
  const lamp = new THREE.MeshBasicMaterial({ color: 0xffbd60 });
  const cube = new THREE.BoxGeometry();
  const roller = new THREE.CylinderGeometry(1, 1, 1, 28);
  const cap = new THREE.CircleGeometry(.193, 32);

  function add(parent, mesh, x, y, z) {
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }
  function box(parent, mat, x, y, z, w, h, d) {
    const mesh = add(parent, new THREE.Mesh(cube, mat), x, y, z);
    mesh.scale.set(w, h, d);
    return mesh;
  }
  function disc(parent, mat, x, y, z, r, depth) {
    const mesh = add(parent, new THREE.Mesh(roller, mat), x, y, z);
    mesh.rotation.x = Math.PI / 2;
    mesh.scale.set(r, depth, r);
    return mesh;
  }

  function rail(side) {
    const beam = add(scene, new THREE.Group(), 0, 0, -.55);
    box(beam, black, 0, 0, 0, 48, .56, .48);
    const face = add(beam, new THREE.Mesh(new THREE.PlaneGeometry(48, .56), railFace), 0, 0, .245);
    if (side < 0) face.rotation.z = Math.PI;
    return beam;
  }

  function carriage(side) {
    const body = add(scene, new THREE.Group(), 0, 0, 0);
    box(body, black, 0, 0, .05, 1.40, 2.74, .52);
    box(body, graphite, 0, 0, .34, 1.44, 2.06, .13);
    const panel = faceMaterial(plate, side);
    add(body, new THREE.Mesh(new THREE.PlaneGeometry(1.55, 2.15), panel), 0, 0, .46);
    const wheels = [];
    for (const edge of [-1, 1]) {
      box(body, black, 0, edge * 1.22, .53, 1.5, .32, .08);
      box(body, graphite, 0, edge * 1.22, .59, .62, .12, .06);
      for (const sign of [-1, 1]) {
        const x = sign * .51;
        const wheel = add(body, new THREE.Group(), x, edge * 1.22, .6);
        disc(wheel, graphite, 0, 0, 0, .195, .12);
        add(wheel, new THREE.Mesh(cap, hub), 0, 0, .062);
        wheels.push(wheel);
      }
    }
    const shoe = add(body, new THREE.Group(), 0, 0, .27);
    for (const y of [-.29, .29]) {
      box(shoe, alloy, -.82 * side, y, 0, .44, .094, .11);
    }
    box(shoe, black, -1.05 * side, 0, 0, .18, .94, .32);
    box(shoe, lamp, -1.14 * side, 0, .12, .035, .72, .07);
    const arc = add(shoe, new THREE.PointLight(0xff7a21, 0, 4), -1.23 * side, 0, .74);
    return { body, panel, wheels, shoe, arc, beam: rail(side), side };
  }

  const heads = [-1, 1].map(carriage);
  scene.add(new THREE.HemisphereLight(0xfff3e7, 0x778496, .94));
  add(scene, new THREE.DirectionalLight(0xfff1da, 2.15), -3, 5, 4);
  add(scene, new THREE.DirectionalLight(0xbce0ff, 2.7), 3, 2, -2);

  return {
    resize(width, height) {
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      const scale = Math.min(devicePixelRatio, 1600 / width, 1100 / height);
      const w = Math.floor(width * scale), h = Math.floor(height * scale);
      if (canvas.width !== w || canvas.height !== h) renderer.setSize(w, h, false);
    },
    draw(t, ease) {
      const align = ease(0, 2650);
      const approach = ease(100, 2120);
      const lock = ease(2100, 2450);
      const part = ease(2720, 4850);
      const exit = ease(4560, 5340);
      // End on a front elevation; the two shoes trace the logo's baseline.
      const distance = 12.9 * Math.max(1, 1.55 / camera.aspect);
      const near = 4.05 * Math.max(1, .92 / camera.aspect);
      camera.position.set(-4.88 * (1-align), .88 * (1-align), near + (distance-near) * align);
      camera.lookAt(-4.12 * (1-align), 0, 0);
      for (const { side, beam, body, panel, shoe, wheels, arc } of heads) {
        const x = 1.16 + 3.45 * (1-approach) + 3.6 * part + exit * (5 + 5 * camera.aspect);
        body.position.x = side * x;
        beam.position.y = side * (1.22 + 5 * ease(5050, 5650));
        shoe.position.x = side * .24 * (1-lock + ease(4550, 4880));
        arc.intensity = lock * (1-ease(4620, 4920)) * (4.8 + Math.sin(t * .055) * .9);
        panel.uniforms.weld.value = arc.intensity * .25;
        for (const wheel of wheels) wheel.rotation.z = -side * Math.sign(wheel.position.y) * x / .195;
      }
      renderer.render(scene, camera);
    },
    dispose() {
      const resources = new Set([plate, hub.map, track]);
      scene.traverse(node => {
        if (!node.geometry) return;
        resources.add(node.geometry);
        for (const mat of [node.material].flat()) {
          if (mat.isShaderMaterial) resources.add(mat.uniforms.stencil.value);
          resources.add(mat);
        }
      });
      resources.forEach(item => item.dispose());
      renderer.dispose();
    },
  };
}
