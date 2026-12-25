import * as THREE from './vendor/three.module.min.js';

function enamel(side) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 768;
  const c = canvas.getContext('2d');
  const paint = c.createLinearGradient(0, 0, 512, 740);
  paint.addColorStop(0, '#ff992c');
  paint.addColorStop(.5, '#ef5d10');
  paint.addColorStop(1, '#a33809');
  c.fillStyle = paint;
  c.fillRect(0, 0, 512, 768);
  c.fillStyle = '#241f1c';
  c.fillRect(0, 95, 512, 90);
  c.fillStyle = '#ffca75';
  for (let i = 0; i < 13; i++) {
    c.fillRect(i * 42, 106, 3, 16);
    c.fillRect(i * 42 + 21, 106, 2, 7);
  }
  c.font = 'bold 32px monospace';
  c.fillText('AR–GO    /    2243', 80, 164);
  c.fillStyle = '#271c18';
  c.font = '900 118px Arial';
  c.fillText(side < 0 ? '01' : '02', 185, 325);
  c.font = 'bold 23px monospace';
  c.fillText('TRACK  SERVICE', 161, 365);
  for (let i = -2; i < 13; i++) {
    c.beginPath();
    const x = i * 52;
    c.moveTo(x, 600);
    c.lineTo(x + 24, 600);
    c.lineTo(x + 66, 663);
    c.lineTo(x + 42, 663);
    c.fill();
  }
  for (let i = 0; i < 22000; i++) {
    c.fillStyle = i % 2 ? '#0000001c' : '#fff4de20';
    c.fillRect(Math.random() * 512, Math.random() * 768, 1 + Math.random() * 4, 1);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

export function createRail(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  const camera = new THREE.PerspectiveCamera(38, 1, .1, 90);
  const scene = new THREE.Scene();
  const paint = (color, specular = 0x666666) =>
    new THREE.MeshPhongMaterial({ color, specular, shininess: 32 });
  const black = paint(0x15191c, 0x34393c);
  const graphite = paint(0x434b52);
  const alloy = paint(0xa1abb1, 0xffffff);
  const orange = paint(0xf26713);
  const lamp = new THREE.MeshBasicMaterial({ color: 0xffbd60 });
  const cube = new THREE.BoxGeometry();
  const roller = new THREE.CylinderGeometry(1, 1, 1, 28);
  const bolt = new THREE.CylinderGeometry(1, 1, 1, 6);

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
  function disc(parent, mat, x, y, z, r, depth, geometry = roller) {
    const mesh = add(parent, new THREE.Mesh(geometry, mat), x, y, z);
    mesh.rotation.x = Math.PI / 2;
    mesh.scale.set(r, depth, r);
    return mesh;
  }

  function rail(side) {
    const beam = add(scene, new THREE.Group(), 0, 0, -.55);
    box(beam, black, 0, 0, 0, 48, .56, .48);
    box(beam, graphite, 0, .15 * side, .26, 48, .11, .09);
    box(beam, alloy, 0, -.21 * side, .26, 48, .052, .13);
    box(beam, orange, 0, .23 * side, .31, 48, .024, .03);
    const rack = new THREE.InstancedMesh(cube, graphite, 240);
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < rack.count; i++) {
      matrix.makeScale(.095, .16, .09).setPosition((i - 120) * .16, -.04 * side, .26);
      rack.setMatrixAt(i, matrix);
    }
    beam.add(rack);
    return beam;
  }

  function carriage(side) {
    const body = add(scene, new THREE.Group(), 0, 0, 0);
    box(body, black, 0, 0, .09, 1.62, 2.84, .62);
    box(body, graphite, 0, 0, .42, 1.54, 2.48, .23);
    // Chamfered casing. Planar UVs keep the stencilling upright on both heads.
    const shape = new THREE.Shape();
    const points = [[-.66,-.85],[-.48,-1],[.48,-1],[.66,-.85],[.66,.85],[.48,1],[-.48,1],[-.66,.85]];
    for (const [i, [x,y]] of points.entries()) {
      if (i === 0) shape.moveTo(x,y);
      else shape.lineTo(x,y);
    }
    shape.closePath();
    const shell = new THREE.ExtrudeGeometry(shape, {
      depth: .19, bevelThickness: .038, bevelSize: .038, bevelSegments: 2,
    });
    const { position, uv } = shell.attributes;
    for (let i = 0; i < position.count; i++) {
      uv.setXY(i, position.getX(i) / 1.4 + .5, position.getY(i) / 2.08 + .5);
    }
    const panel = paint(0xffffff);
    panel.map = enamel(side);
    add(body, new THREE.Mesh(shell, [panel, orange]), 0, 0, .54);
    const wheels = [];
    for (const edge of [-1, 1]) {
      box(body, black, 0, edge * 1.22, .53, 1.5, .32, .08);
      box(body, alloy, 0, edge * 1.22, .59, .46, .05, .06);
      for (const sign of [-1, 1]) {
        const x = sign * .51;
        const wheel = add(body, new THREE.Group(), x, edge * 1.22, .6);
        disc(wheel, alloy, 0, 0, 0, .195, .12);
        disc(wheel, black, 0, 0, .065, .158, .04);
        disc(wheel, graphite, 0, 0, .1, .093, .06, bolt);
        box(wheel, orange, 0, .126, .092, .028, .049, .01);
        wheels.push(wheel);
        disc(body, graphite, x, edge * .83, .78, .047, .026);
        disc(body, black, x, edge * .83, .798, .026, .018, bolt);
      }
    }
    for (let i = 0; i < 5; i++) {
      box(body, black, 0, -.13 - i * .068, .778, .98, .046, .026);
      box(body, graphite, 0, -.147 - i * .068, .795, .94, .012, .009);
    }
    const shoe = add(body, new THREE.Group(), 0, 0, .27);
    for (const y of [-.29, .29]) {
      box(shoe, alloy, -.82 * side, y, 0, .44, .094, .11);
    }
    box(shoe, black, -1.05 * side, 0, 0, .18, .94, .32);
    box(shoe, lamp, -1.14 * side, 0, .12, .035, .72, .07);
    const arc = add(shoe, new THREE.PointLight(0xff7a21, 0, 4), -1.23 * side, 0, .74);
    return { body, wheels, shoe, arc, beam: rail(side), side };
  }

  const heads = [-1, 1].map(carriage);
  scene.add(new THREE.HemisphereLight(0xfff3e7, 0x778496, .94));
  add(scene, new THREE.DirectionalLight(0xfff1da, 2.15), -3, 5, 4);
  add(scene, new THREE.DirectionalLight(0xbce0ff, 2.7), 3, 2, -2);
  const key = add(scene, new THREE.PointLight(0xffdda9, 26, 12), -5, 3, 4);

  return {
    resize(width, height) {
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      const scale = Math.min(devicePixelRatio, 1600 / width, 1100 / height);
      renderer.setSize(width * scale, height * scale, false);
    },
    draw(t, ease) {
      const align = ease(0, 2650);
      const approach = ease(100, 2120);
      const lock = ease(2100, 2450);
      const part = ease(2720, 4850);
      const exit = ease(4560, 5340);
      // End on a front elevation; the two shoes trace the logo's baseline.
      const distance = 12.9 * Math.max(1, 1.55 / camera.aspect);
      camera.position.set(-5.4 * (1-align), 1.8 * (1-align), 3.65 + (distance-3.65) * align);
      camera.lookAt(-3.55 * (1-align), 0, 0);
      key.position.x = -5 + 10 * ease(0, 4050);
      for (const { side, beam, body, shoe, wheels, arc } of heads) {
        const x = 1.16 + 3.45 * (1-approach) + 3.6 * part + exit * (5 + 5 * camera.aspect);
        body.position.x = side * x;
        beam.position.y = side * (1.22 + 5 * ease(5050, 5650));
        shoe.position.x = side * .24 * (1-lock + ease(4550, 4880));
        arc.intensity = lock * (1-ease(4620, 4920)) * (4.8 + Math.sin(t * .055) * .9);
        for (const wheel of wheels) wheel.rotation.z = -side * Math.sign(wheel.position.y) * x / .195;
      }
      renderer.render(scene, camera);
    },
    dispose() {
      const resources = new Set();
      scene.traverse(node => {
        if (!node.geometry) return;
        resources.add(node.geometry);
        if (node.isInstancedMesh) resources.add(node);
        for (const mat of [node.material].flat()) {
          if (mat.map) resources.add(mat.map);
          resources.add(mat);
        }
      });
      resources.forEach(item => item.dispose());
      renderer.dispose();
    },
  };
}
