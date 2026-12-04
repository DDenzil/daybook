// Build-time geometry simplification by vertex clustering (uniform grid snap): every vertex falling in the same grid cell is
// merged into one, attributes are averaged, triangles that collapse are dropped. Crude but fast, keeps the silhouette and
// works on any model, so distant copies of detailed meshes can be drawn with a fraction of the triangles.
import * as THREE from 'three';

export function simplifyGeometry(geo, ratio) {
  const pos = geo.attributes.position, n = pos.count;
  const index = geo.index ? geo.index.array : null;
  const triCount = (index ? index.length : n) / 3, target = Math.max(8, Math.round(triCount * ratio));
  geo.computeBoundingBox();
  const bb = geo.boundingBox, size = new THREE.Vector3().subVectors(bb.max, bb.min), maxDim = Math.max(size.x, size.y, size.z, 1e-6);
  const ids = new Int32Array(n);
  const run = (res) => {
    const cell = maxDim / res, map = new Map(); let c = 0;
    for (let i = 0; i < n; i++) {
      const ix = Math.floor((pos.getX(i) - bb.min.x) / cell), iy = Math.floor((pos.getY(i) - bb.min.y) / cell), iz = Math.floor((pos.getZ(i) - bb.min.z) / cell);
      const key = (ix * 4096 + iy) * 4096 + iz;
      let id = map.get(key); if (id === undefined) { id = c++; map.set(key, id); }
      ids[i] = id;
    }
    let t = 0;
    for (let f = 0; f < triCount; f++) {
      const a = ids[index ? index[f * 3] : f * 3], b = ids[index ? index[f * 3 + 1] : f * 3 + 1], d = ids[index ? index[f * 3 + 2] : f * 3 + 2];
      if (a !== b && b !== d && a !== d) t++;
    }
    return { c, t };
  };
  let lo = 2, hi = 96, res = 8;
  for (let k = 0; k < 7; k++) { res = (lo + hi) >> 1; if (run(res).t > target) hi = res; else lo = res + 1; }
  res = Math.max(2, Math.min(lo, hi));
  const { c } = run(res);
  const out = new THREE.BufferGeometry();
  for (const [name, at] of Object.entries(geo.attributes)) {
    if (at.isInterleavedBufferAttribute || !(at.array instanceof Float32Array)) continue;
    const s = at.itemSize, acc = new Float32Array(c * s), cnt = new Float32Array(c);
    for (let i = 0; i < n; i++) { const id = ids[i]; cnt[id]++; for (let k = 0; k < s; k++) acc[id * s + k] += at.array[i * s + k]; }
    for (let id = 0; id < c; id++) for (let k = 0; k < s; k++) acc[id * s + k] /= cnt[id] || 1;
    if (name === 'normal') for (let id = 0; id < c; id++) { const x = acc[id * 3], y = acc[id * 3 + 1], z = acc[id * 3 + 2], l = Math.hypot(x, y, z) || 1; acc[id * 3] = x / l; acc[id * 3 + 1] = y / l; acc[id * 3 + 2] = z / l; }
    out.setAttribute(name, new THREE.BufferAttribute(acc, s, at.normalized));
  }
  const idx = [];
  for (let f = 0; f < triCount; f++) {
    const a = ids[index ? index[f * 3] : f * 3], b = ids[index ? index[f * 3 + 1] : f * 3 + 1], d = ids[index ? index[f * 3 + 2] : f * 3 + 2];
    if (a !== b && b !== d && a !== d) idx.push(a, b, d);
  }
  out.setIndex(idx);
  return out;
}

// Per-frame instance compaction for a static InstancedMesh: copies the instances that are inside the view frustum and within
// maxD of the camera into `near` (or into `far`, a simplified copy of the same mesh, when they are beyond what the near
// geometry is worth). `master` holds all the original matrices; `planes` are the camera frustum planes.
export function cullInstances({ master, n, geoR, planes, cam, maxD, nearPx, K, near, far }) {
  const nm = near.instanceMatrix.array, fm = far ? far.instanceMatrix.array : null;
  let nn = 0, nf = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 16, x = master[o + 12], y = master[o + 13], z = master[o + 14];
    const s = Math.hypot(master[o], master[o + 1], master[o + 2]), rad = geoR * s;
    const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d - rad > maxD) continue;
    let ok = true;
    for (let k = 0; k < 6; k++) { const p = planes[k]; if (p.normal.x * x + p.normal.y * y + p.normal.z * z + p.constant < -rad) { ok = false; break; } }
    if (!ok) continue;
    if (far && rad * K / Math.max(0.3, d) < nearPx) { fm.set(master.subarray(o, o + 16), nf * 16); nf++; }
    else { nm.set(master.subarray(o, o + 16), nn * 16); nn++; }
  }
  for (const [m, c] of [[near, nn], [far, nf]]) {
    if (!m) continue;
    m.count = c; m.visible = c > 0;
    if (c) { const at = m.instanceMatrix; at.clearUpdateRanges(); at.addUpdateRange(0, c * 16); at.needsUpdate = true; }
  }
}
