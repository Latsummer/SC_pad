// Offline orthographic renderer for scsh/sc-ships' single-mesh GLBs.
// Run with Node and ImageMagick. No models or 3D loaders are shipped to clients.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const [source, output] = process.argv.slice(2);
if (!source || !output) throw Error('Usage: node render_ships.mjs DATASET OUTPUT');
const size = 1024;
const count = size * size;

function readMesh(file) {
  const bytes = readFileSync(file);
  const end = 20 + bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.toString('utf8', 20, end));
  const part = doc.meshes[0].primitives[0];
  function array(index, type, width) {
    const accessor = doc.accessors[index];
    const view = doc.bufferViews[accessor.bufferView];
    if (accessor.componentType !== type || (view.byteStride && view.byteStride !== width * 4))
      throw Error('Unsupported vertex format: ' + file);
    const Data = type === 5126 ? Float32Array : Uint32Array;
    return new Data(bytes.buffer, bytes.byteOffset + end + 8 + (view.byteOffset || 0)
      + (accessor.byteOffset || 0), accessor.count * width);
  }
  if (doc.nodes.length !== 1 || doc.meshes.length !== 1 || doc.meshes[0].primitives.length !== 1 ||
      (part.mode ?? 4) !== 4) throw Error('Unsupported scene: ' + file);
  return { points: array(part.attributes.POSITION, 5126, 3),
    normals: array(part.attributes.NORMAL, 5126, 3), indices: array(part.indices, 5125, 1) };
}

// Signed axes specify screen right, screen down and direction toward the camera.
function project({points, normals}, axes) {
  for (const data of [points, normals]) {
    const xyz = new Float32Array(3);
    for (let i = 0; i < data.length; i += 3) {
      for (let k = 0; k < 3; k++) xyz[k] = data[i + Math.abs(axes[k]) - 1] * Math.sign(axes[k]);
      data.set(xyz, i);
    }
  }
  const min = [Infinity, Infinity], max = [-Infinity, -Infinity];
  for (let i = 0; i < points.length; i += 3) {
    for (let k = 0; k < 2; k++) {
      min[k] = Math.min(min[k], points[i+k]);
      max[k] = Math.max(max[k], points[i+k]);
    }
  }
  const scale = size * .94 / Math.max(max[0]-min[0], max[1]-min[1]);
  for (let i = 0; i < points.length; i += 3) {
    for (let k = 0; k < 2; k++) points[i+k] = (points[i+k] - (min[k]+max[k])/2)*scale + size/2;
    points[i+2] *= scale;
  }
}

// Interpolate depth and surface normals only for the nearest visible triangle.
function rasterize({points: p, normals, indices}) {
  const depth = new Float32Array(count).fill(-Infinity);
  const surface = new Float32Array(count * 3);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]*3, b = indices[i+1]*3, c = indices[i+2]*3;
    const x0 = p[a], y0 = p[a+1];
    const bx = p[b]-x0, by = p[b+1]-y0, cx = p[c]-x0, cy = p[c+1]-y0;
    const det = bx*cy - by*cx;
    if (!det) continue;
    const left = Math.ceil(Math.min(x0,p[b],p[c])), right = Math.max(x0,p[b],p[c]);
    const top = Math.ceil(Math.min(y0,p[b+1],p[c+1])), bottom = Math.max(y0,p[b+1],p[c+1]);
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        const u = ((x-x0)*cy - (y-y0)*cx)/det;
        const v = ((y-y0)*bx - (x-x0)*by)/det;
        if (u < 0 || v < 0 || u+v > 1) continue;
        const j = y*size+x, w = 1-u-v;
        const z = p[a+2]*w + p[b+2]*u + p[c+2]*v;
        if (z <= depth[j]) continue;
        depth[j] = z;
        for (let k = 0; k < 3; k++)
          surface[3*j+k] = normals[a+k]*w + normals[b+k]*u + normals[c+k]*v;
      }
    }
  }
  return {depth, surface};
}

// Distinguish silhouette, occlusion boundaries and creases. Ignore flat tessellation.
function outline({depth, surface}) {
  const alpha = Buffer.alloc(count);
  for (let i = 0; i < count; i++) {
    if (!Number.isFinite(depth[i])) continue;
    alpha[i] = Math.max(alpha[i], 14);
    for (const j of [i-1,i+1,i-size,i+size]) {
      const dz = Math.abs(depth[i]-depth[j]);
      let delta = 0;
      for (let k = 0; k < 3; k++)
        delta = Math.max(delta, Math.abs(surface[i*3+k]-surface[j*3+k]));
      const intensity = dz === Infinity ? 255 : Math.min(218, Math.max((dz-19)*6, (delta-.29)*187));
      if (intensity <= 14) continue;
      const width = dz === Infinity ? 3 : dz > 28 || delta > .78 ? 2 : 1;
      for (let y = -width; y <= width; y++) {
        for (let x = -width; x <= width; x++) {
          const index = i+y*size+x;
          alpha[index] = Math.max(alpha[index], intensity);
        }
      }
    }
  }
  if (!alpha.includes(255)) throw Error('Empty projection');
  return execFileSync('magick', ['-size', size+'x'+size, '-depth','8','gray:-',
    '-trim','+repage','-resize','448x448','+dither','-posterize','24','-alpha','copy','-channel','RGB','-evaluate','set','100%',
    '+channel','-define','webp:lossless=true','webp:-'], {input:alpha});
}

function axesFor(folder) {
  // Syulen stands on its tail. A few exports have reversed local axes.
  if (folder === 'Syulen') return [1, -2, 3];
  if (/^(Razor|Hammerhead)\b/.test(folder)) return [-1, -3, 2];
  if (['Ursa', 'Ursa Medivac', 'Asgard', 'Legionnaire'].includes(folder)) return [-1, 3, -2];
  return [1, 3, 2];
}

const index = JSON.parse(readFileSync(join(source, 'index.json')));
const catalog = {};
mkdirSync(output, {recursive:true});
for (const {folder, id, local_model} of index) {
  if (!local_model?.endsWith('.glb')) continue;
  if (!/^\d+$/.test(id) || Object.hasOwn(catalog, id)) throw Error('Invalid ship ID: ' + id);
  const mesh = readMesh(join(source, local_model));
  project(mesh, axesFor(folder));
  writeFileSync(join(output, id + '.webp'), outline(rasterize(mesh)));
  catalog[id] = folder;
  console.log(id, folder);
}
writeFileSync(join(output, 'catalog.js'),
  '// Generated by scripts/render_ships.mjs. Keys are scsh dataset IDs.\n' +
  'export default ' + JSON.stringify(catalog, null, 2) + ';\n');
