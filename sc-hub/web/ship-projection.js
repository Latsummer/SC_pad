import * as THREE from './vendor/three.module.min.js';
import { shipModel } from './ship-model.js';

export function createShipProjection(group, redraw) {
  const loader = new THREE.TextureLoader();
  const material = new THREE.MeshBasicMaterial({
    transparent: true, depthWrite: false, toneMapped: false,
  });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  plane.position.set(0, .205, .08);
  plane.renderOrder = 5;
  plane.visible = false;
  group.add(plane);

  let selected = null;
  let revision = 0;
  function select(vehicle) {
    const id = shipModel(vehicle);
    if (selected === id) return;
    selected = id;
    const request = ++revision;
    if (plane.visible) {
      plane.visible = false;
      material.map.dispose();
      material.map = null;
      redraw();
    }
    if (!id) return;
    loader.load('./assets/ships/' + id + '.webp', texture => {
      // A previous ship can finish loading after disembarking or changing seats.
      if (revision !== request) {
        texture.dispose();
        return;
      }
      const { width, height } = texture.image;
      const scale = Math.min(2.48 / width, 2.10 / height);
      plane.scale.set(width * scale, height * scale, 1);
      material.map = texture;
      material.needsUpdate = true;
      plane.visible = true;
      redraw();
    }, undefined, () => {
      // Keep the original gauge. Do not retry a broken image on every frame.
      if (revision === request) console.warn('无法加载飞船线框', id);
    });
  }

  function update(ratio, hull, theme) {
    const projected = plane.visible;
    const inline = projected && theme.inlineHullTitle === true;
    plane.position.y = inline ? .09 : .205;
    hull.title.visible = !projected || inline;
    hull.barGroup.visible = !projected;
    hull.title.position.set(inline ? -.81 : 0, inline ? .01 : .35, 0);
    hull.title.scale.setScalar(inline ? 1.28 : 1);
    hull.value.position.x = inline ? .41 : 0;
    hull.group.position.set(0, projected ? (inline ? -1.125 : -1.14) : (theme.hullOffset ?? 0), projected ? .08 : .62);
    hull.group.scale.setScalar(projected ? .60 : (theme.hullScale ?? 1));
    if (projected) material.color.setHex(ratio < .3 ? 0xff5055 : ratio < .6 ? 0xffc34a : (theme.projectionColor ?? 0xffffff));
  }

  return { select, update, color: material.color };
}
