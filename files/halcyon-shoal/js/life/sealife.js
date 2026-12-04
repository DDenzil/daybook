// Reef life on and around the jackets: branching and soft corals, brain corals, sea fans, starfish, urchins,
// anemones, sponges and small reef fish. Everything is procedural. Each species is ONE merged geometry drawn with one
// InstancedMesh per site (per-instance colour from instanceColor, gentle sway or orbiting swim in the vertex shader),
// so a site costs about nine draw calls and is hidden when the camera is far away.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from '../config.js';
import { patchMaterial } from '../core/materials.js';
import { mulberry } from '../env/seabed.js';

const UP = new THREE.Vector3(0, 1, 0);
const _pv = new THREE.Matrix4(), _inv = new THREE.Matrix4(), _fr = new THREE.Frustum();
const CELL = 12;           // metres: chunk edge for culling and LOD selection
// LOD switch points as the object's apparent radius in pixels (1080 px reference screen): below the last one it is not drawn
const LOD_PX = [70, 28, 10, 3.5, 2.4];
const SHARE_LOD = 2;       // from this LOD on, all variants of a species share one mesh
// per-species multiplier on those thresholds (small, high-detail-per-pixel things switch earlier or later)
const LOD_Q = { star: 1, urchin: 1, fish: 0.45 };
const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpQ2 = new THREE.Quaternion(), tmpS = new THREE.Vector3(), tmpP = new THREE.Vector3(), tmpN = new THREE.Vector3(), tmpC = new THREE.Color();

// ---------------------------------------------------------------- geometry helpers
// strip a geometry down to position, normal, colour (non-indexed, so parts can merge) with a tint gradient along +y
function part(geo, { matrix, tint = [1, 1, 1], tip, h = 1 } = {}) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  if (matrix) g.applyMatrix4(matrix);
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  const pos = g.attributes.position, col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const k = tip ? THREE.MathUtils.clamp(pos.getY(i) / h, 0, 1) : 0;
    for (let c = 0; c < 3; c++) col[i * 3 + c] = tint[c] + (tip ? (tip[c] - tint[c]) * k : 0);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
export const orient = (from, to, pos) => new THREE.Matrix4().compose(pos, new THREE.Quaternion().setFromUnitVectors(from, to.clone().normalize()), new THREE.Vector3(1, 1, 1));

// recursive branching: depth-first list of tapered tubes. The random layout is drawn ONCE into a spec (same random
// sequence as before, so level 0 is unchanged); lower LODs are built from the same spec with fewer sides, no polyp caps
// and the finest branch generations cut away, so the silhouette stays the same across LOD switches.
function branchSpec(rnd, o) {
  const nodes = [];
  const grow = (base, dir, len, rad, depth) => {
    const top = base.clone().addScaledVector(dir, len);
    const node = { base, dir, len, rad, depth, top, leaf: depth === 0 };
    nodes.push(node);
    if (depth > 0) {
      const n = depth === o.depth ? o.trunkKids : 2 + (rnd() < 0.5 ? 1 : 0);
      for (let i = 0; i < n; i++) {
        const d = dir.clone().add(new THREE.Vector3((rnd() - 0.5) * o.spread, (rnd() - 0.3) * o.spread * 0.4 + o.lift, (rnd() - 0.5) * o.spread)).normalize();
        grow(top, d, len * (0.62 + rnd() * 0.18), rad * 0.66, depth - 1);
      }
    }
  };
  grow(new THREE.Vector3(0, -0.02, 0), UP.clone(), o.len, o.rad, o.depth);
  return nodes;
}
// lod: { sides, cut (generations removed from the tips), caps (polyp tip blobs) }
function branchGeo(nodes, o, lod = { sides: 5, cut: 0, caps: true }) {
  const parts = [];
  const lastKept = lod.cut;      // generations below this are dropped (depth counts down to 0 at the twig tips)
  for (const nd of nodes) {
    if (nd.depth < lastKept) continue;
    const isTip = nd.leaf || nd.depth === lastKept;
    const grow = isTip && lod.cut > 0 ? 1 + 0.32 * lod.cut : 1;     // stubs stand in for the dropped twigs
    const len = nd.len * grow, rad = nd.rad * (isTip && lod.cut > 0 ? 1.18 : 1);
    const tube = new THREE.CylinderGeometry(rad * 0.62, rad, len, lod.sides, 1, true);
    tube.translate(0, len / 2, 0);
    parts.push(part(tube, { matrix: orient(UP, nd.dir, nd.base), tint: o.base, tip: o.tip, h: 1 }));
    if (isTip && lod.caps) {
      const top = nd.base.clone().addScaledVector(nd.dir, len);
      const cap = new THREE.IcosahedronGeometry(nd.rad * 0.7, 0); cap.translate(top.x, top.y, top.z);
      parts.push(part(cap, { tint: o.tip }));
    }
  }
  return mergeGeometries(parts);
}
const BR_LODS = [{ sides: 5, cut: 0, caps: true }, { sides: 4, cut: 0, caps: false }, { sides: 3, cut: 1, caps: false }, { sides: 3, cut: 2, caps: false }];
function branching(rnd, o) { const sp = branchSpec(rnd, o); return BR_LODS.map((l) => branchGeo(sp, o, l)); }

function boulderGeo(ph, ridges, detail = 4) {
  let g = new THREE.IcosahedronGeometry(0.5, detail);
  g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g, 1e-4);
  const p = g.attributes.position, col = new Float32Array(p.count * 3), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    // brain-like meanders: contours of a warped field
    const w = Math.sin(v.x * 22 + Math.sin(v.z * 13 + ph) * 2.2 + Math.sin(v.y * 9) * 1.5);
    const groove = ridges ? w : Math.sin(v.x * 7 + v.z * 5 + ph) * 0.4;
    let r = 0.5 * (1 + (ridges ? 0.075 : 0.03) * groove);
    let y = v.y;
    if (y < -0.05) { y = -0.05 + (y + 0.05) * 0.1; }       // flat base
    p.setXYZ(i, v.x * r, y * r * 0.72, v.z * r);
    const c = ridges ? 0.4 + 0.6 * (groove * 0.5 + 0.5) : 0.8 + 0.2 * (groove * 0.5 + 0.5);
    col[i * 3] = c; col[i * 3 + 1] = c; col[i * 3 + 2] = c;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g.toNonIndexed();
}
// one random phase, several resolutions of the same dome (the groove pattern is a function of position, so it matches)
const boulderLods = (rnd, ridges, details) => { const ph = rnd() * 6; return details.map((d) => boulderGeo(ph, ridges, d)); };

function starGeo(A = 40, R = 7) {
  const pos = [], col = [], idx = [];
  const armR = (th) => 0.42 + 0.58 * Math.pow(Math.max(0, Math.cos(th * 2.5)), 1.6);
  pos.push(0, 0.2, 0); col.push(1, 1, 1);
  for (let r = 1; r <= R; r++) for (let a = 0; a < A; a++) {
    const th = a / A * Math.PI * 2, s = r / R, rad = s * armR(th);
    const ridge = Math.pow(Math.max(0, Math.cos(th * 2.5)), 2) * (1 - s * 0.7);
    pos.push(Math.cos(th) * rad, 0.2 * (1 - s * s) * (0.55 + 0.45 * ridge) + 0.015 + 0.03 * ridge * (1 - s), Math.sin(th) * rad);
    const dots = 0.82 + 0.18 * Math.sin(a * 7.0 + r * 5.0) * Math.sin(r * 3.0) + (a % 8 === 0 && r > 1 ? 0.08 : 0);
    const k = r === 1 ? 1.12 : dots * (1 - 0.15 * s) * (1 - 0.28 * ridge * 0);
    col.push(k, k, k);
  }
  for (let a = 0; a < A; a++) idx.push(0, 1 + (a + 1) % A, 1 + a);
  for (let r = 0; r < R - 1; r++) for (let a = 0; a < A; a++) {
    const i0 = 1 + r * A + a, i1 = 1 + r * A + (a + 1) % A, j0 = i0 + A, j1 = i1 + A;
    idx.push(i0, i1, j0, i1, j1, j0);
  }
  // underside skirt so the rim reads as thick
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g.toNonIndexed();
}

function urchinLods(rnd) {
  const dirs = new THREE.IcosahedronGeometry(1, 2).attributes.position, seen = new Set(), v = new THREE.Vector3(), sp = [];
  for (let i = 0; i < dirs.count; i++) {
    v.fromBufferAttribute(dirs, i).normalize();
    if (v.y < -0.35) continue;
    const key = v.toArray().map((x) => x.toFixed(3)).join(); if (seen.has(key)) continue; seen.add(key);
    sp.push({ v: v.clone(), len: 0.5 + rnd() * 0.35 });
  }
  // [body detail, keep every nth spine, spine width factor]
  return [[2, 1, 1], [1, 2, 1.4], [1, 4, 1.8], [1, 0, 1]].map(([bd, step, wf]) => {
    const parts = [part(new THREE.IcosahedronGeometry(0.3, bd), { tint: [0.55, 0.5, 0.55] })];
    if (step) sp.forEach((q, i) => {
      if (i % step) return;
      const cone = new THREE.ConeGeometry(0.028 * wf, q.len, 4, 1, true); cone.translate(0, q.len / 2, 0);
      parts.push(part(cone, { matrix: orient(UP, q.v.clone(), q.v.clone().multiplyScalar(0.27)), tint: [0.7, 0.65, 0.7], tip: [1.25, 1.2, 1.25], h: 1 }));
    });
    return mergeGeometries(parts);
  });
}

function anemoneLods(rnd) {
  // draw the tentacle layout once (same random sequence as always), then build several resolutions from it
  const rings = [[0.04, 8, 0.12], [0.09, 15, 0.25], [0.14, 22, 0.4]], tents = [];
  for (const [rr, n, lean] of rings) for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2 + rnd() * 0.2, len = 0.26 + rnd() * 0.08;
    const bend = new THREE.Vector3(Math.cos(a) * (lean + rnd() * 0.2), 1, Math.sin(a) * (lean + rnd() * 0.2));
    tents.push({ a, len, bend, rr });
  }
  // [column sides, disc sides, tentacle: keep every nth, width factor, radial sides, height segments, tip blob]
  const L = [[10, 12, 1, 1, 4, 2, true], [7, 9, 2, 1.45, 3, 2, false], [6, 7, 4, 2.2, 3, 1, false], [6, 6, 0, 1, 3, 1, false]];
  return L.map(([cs, ds, step, wf, sides, hs, tipB]) => {
    const parts = [];
    const col = new THREE.CylinderGeometry(0.065, 0.09, 0.15, cs, 1, true); col.translate(0, 0.075, 0);
    parts.push(part(col, { tint: [0.55, 0.5, 0.5] }));
    const disc = new THREE.CylinderGeometry(0.17, 0.07, 0.04, ds); disc.translate(0, 0.16, 0);
    parts.push(part(disc, { tint: [0.7, 0.65, 0.65] }));
    if (step) tents.forEach((q, i) => {
      if (i % step) return;
      const t = new THREE.CylinderGeometry(0.005 * wf, 0.02 * wf, q.len, sides, hs, true); t.translate(0, q.len / 2, 0);
      const pp = t.attributes.position;
      for (let k = 0; k < pp.count; k++) { const y = pp.getY(k) / q.len; pp.setX(k, pp.getX(k) + y * y * q.len * 0.25 * Math.cos(q.a)); pp.setZ(k, pp.getZ(k) + y * y * q.len * 0.25 * Math.sin(q.a)); }
      const m = orient(UP, q.bend, new THREE.Vector3(Math.cos(q.a) * q.rr, 0.17, Math.sin(q.a) * q.rr));
      parts.push(part(t, { matrix: m, tint: [0.62, 0.62, 0.62], tip: [1.0, 1.0, 1.0], h: q.len }));
      if (tipB) { const tip = new THREE.OctahedronGeometry(0.016, 0); tip.translate(0, q.len, 0); parts.push(part(tip, { matrix: m, tint: [1.25, 1.2, 1.1] })); }
    });
    return mergeGeometries(parts);
  });
}

function spongeLods(rnd) {
  const n = 5, tubes = [];
  for (let i = 0; i < n; i++) {
    const a = i / n * 6.28 + rnd(), r = i === 0 ? 0 : 0.12 + rnd() * 0.06, h = 0.4 + rnd() * 0.5, w = 0.045 + rnd() * 0.03;
    tubes.push({ a, r, h, w, lean: new THREE.Vector3((rnd() - 0.5) * 0.3, 1, (rnd() - 0.5) * 0.3) });
  }
  return [[9, true], [6, true], [4, false]].map(([sides, inner]) => {
    const parts = [];
    for (const { a, r, h, w, lean } of tubes) {
      const tube = new THREE.CylinderGeometry(w * 1.0, w * 1.35, h, sides, 1, true); tube.translate(Math.cos(a) * r, h / 2 - 0.02, Math.sin(a) * r);
      parts.push(part(tube, { matrix: orient(UP, lean, new THREE.Vector3()), tint: [0.78, 0.78, 0.78], tip: [1.05, 1.05, 1.05], h: 0.7 }));
      if (inner) {
        const ig = new THREE.CylinderGeometry(w * 0.7, w * 0.7, h * 0.9, sides, 1, true); ig.translate(Math.cos(a) * r, h * 0.55 - 0.02, Math.sin(a) * r);
        parts.push(part(ig, { matrix: orient(UP, lean, new THREE.Vector3()), tint: [0.4, 0.4, 0.4] }));
      }
    }
    return mergeGeometries(parts);
  });
}

// Fish, head toward +z. o: body width/height/half-length, tail and dorsal size, and a colour pattern fn(nx, ny, nz) where
// ny is -1 belly .. 1 back and nz is -1 tail .. 1 snout. Species are variations on this one lens-shaped body.
function fishGeo(o = {}, seg = [12, 8]) {
  const { w = 0.2, h = 0.3, l = 0.36, tail = 1, tailSpan = 0.26, dorsal = 1, dh = 0.2, pat = null, tailCol = [0.9, 0.9, 0.9], fin = [0.95, 0.95, 0.95], taper = 0.55 } = o;
  const parts = [];
  const body = new THREE.SphereGeometry(0.5, seg[0], seg[1]); body.scale(w, h, l * 2);
  body.deleteAttribute('uv');
  const bp = body.attributes.position, bc = new Float32Array(bp.count * 3);
  for (let i = 0; i < bp.count; i++) {
    const z = bp.getZ(i), nz = z / l;
    if (nz < 0) { const k = 1 - taper * Math.pow(-nz, 1.6); bp.setX(i, bp.getX(i) * k); bp.setY(i, bp.getY(i) * (0.35 + 0.65 * k)); }
    const ny = bp.getY(i) / (h * 0.5), nx = bp.getX(i) / (w * 0.5);
    const c = pat ? pat(nx, ny, nz) : (Math.abs(Math.sin(z * 9 + 0.4)) > 0.86 ? [0.35, 0.35, 0.35] : ny < -0.1 ? [1.2, 1.2, 1.2] : [1, 1, 1]);
    bc[i * 3] = c[0]; bc[i * 3 + 1] = c[1]; bc[i * 3 + 2] = c[2];
  }
  body.setAttribute('color', new THREE.BufferAttribute(bc, 3));
  body.computeVertexNormals();
  parts.push(body.toNonIndexed());
  const z0 = -l * 0.82, tl = 0.4 * tail, ts = tailSpan * tail;
  const tg = new THREE.BufferGeometry();
  tg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, z0, 0, ts, z0 - tl, 0, 0, z0 - tl * 0.62, 0, 0, z0, 0, 0, z0 - tl * 0.62, 0, -ts, z0 - tl], 3));
  tg.computeVertexNormals(); parts.push(part(tg, { tint: tailCol }));
  if (dorsal > 0) {
    const hy = h * 0.5 - 0.02, d = new THREE.BufferGeometry();
    d.setAttribute('position', new THREE.Float32BufferAttribute([0, hy, l * 0.45, 0, hy + dh * dorsal, -l * 0.25, 0, hy, -l * 0.55], 3));
    d.computeVertexNormals(); parts.push(part(d, { tint: fin }));
    const an = new THREE.BufferGeometry();
    an.setAttribute('position', new THREE.Float32BufferAttribute([0, -hy, -l * 0.1, 0, -hy - dh * 0.55 * dorsal, -l * 0.5, 0, -hy, -l * 0.6], 3));
    an.computeVertexNormals(); parts.push(part(an, { tint: fin }));
  }
  const pf = new THREE.BufferGeometry();
  pf.setAttribute('position', new THREE.Float32BufferAttribute([w * 0.4, -h * 0.05, l * 0.3, w * 0.9, -h * 0.28, -l * 0.05, w * 0.4, -h * 0.12, -l * 0.08, -w * 0.4, -h * 0.05, l * 0.3, -w * 0.4, -h * 0.12, -l * 0.08, -w * 0.9, -h * 0.28, -l * 0.05], 3));
  pf.computeVertexNormals(); parts.push(part(pf, { tint: fin }));
  return mergeGeometries(parts);
}
const hash3 = (a, b, c) => { const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return s - Math.floor(s); };
const FISH_DEF = {
  reef:   {},
  jack:   { w: 0.17, h: 0.34, l: 0.4, tail: 1.1, dh: 0.14, tailCol: [1.0, 0.95, 0.6], fin: [0.8, 0.85, 0.9], pat: (x, y) => y > 0.25 ? [0.5, 0.62, 0.74] : [1.05, 1.08, 1.12] },
  fus:    { w: 0.15, h: 0.24, l: 0.42, tail: 1.0, dh: 0.1, tailCol: [1.0, 0.85, 0.35], fin: [0.9, 0.8, 0.4], pat: (x, y) => y > 0.45 ? [0.2, 0.5, 0.95] : (y > 0.05 ? [0.35, 0.7, 0.85] : [1.1, 1.1, 1.05]) },
  snap:   { w: 0.18, h: 0.3, l: 0.4, tail: 1.0, dh: 0.2, tailCol: [1.0, 0.82, 0.2], fin: [1.0, 0.85, 0.3], pat: (x, y, z) => y < -0.5 ? [1.1, 1.1, 1.0] : (y > 0.3 && y < 0.55 && z > -0.8 ? [0.35, 0.55, 0.95] : [1.0, 0.82, 0.14]) },
  bat:    { w: 0.07, h: 0.62, l: 0.3, tail: 0.6, tailSpan: 0.18, dh: 0.42, dorsal: 1.25, taper: 0.3, tailCol: [1.0, 0.85, 0.4], fin: [0.95, 0.95, 0.9], pat: (x, y, z) => (z > 0.5 && z < 0.78) ? [0.08, 0.08, 0.1] : (Math.abs(y) > 0.85 ? [1.0, 0.8, 0.3] : [0.95, 0.97, 0.98]) },
  grp:    { w: 0.28, h: 0.36, l: 0.38, tail: 0.8, tailSpan: 0.3, dh: 0.14, taper: 0.4, tailCol: [0.6, 0.45, 0.3], fin: [0.6, 0.45, 0.3], pat: (x, y, z) => { const sp = hash3(Math.floor(x * 5 + 5), Math.floor(y * 5 + 5), Math.floor(z * 6 + 6)); return [(y < -0.4 ? 1.25 : 1) * (0.7 + sp * 0.5), (y < -0.4 ? 1.25 : 1) * (0.7 + sp * 0.5), (y < -0.4 ? 1.25 : 1) * (0.7 + sp * 0.5)]; } },
  clown:  { w: 0.2, h: 0.32, l: 0.34, tail: 0.8, dh: 0.16, tailCol: [1.0, 0.5, 0.1], fin: [1.0, 0.5, 0.1], pat: (x, y, z) => (Math.abs(z - 0.55) < 0.1 || Math.abs(z + 0.15) < 0.09) ? [1.5, 1.5, 1.45] : [1.25, 0.55, 0.1] },
  damsel: { w: 0.16, h: 0.34, l: 0.34, tail: 0.9, dh: 0.18, pat: (x, y) => y < -0.3 ? [1.2, 1.2, 1.2] : [1, 1, 1], tailCol: [0.95, 0.95, 0.95] }
};

// lofted tube along a polyline with a radius profile; tint(t) -> [r,g,b]
function loft(pts, radii, sides, tint) {
  const n = pts.length, pos = [], col = [], idx = [];
  const T = new THREE.Vector3(), N = new THREE.Vector3(), B = new THREE.Vector3(), ref = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    T.copy(pts[Math.min(n - 1, i + 1)]).sub(pts[Math.max(0, i - 1)]).normalize();
    ref.set(0, 0, 1); if (Math.abs(T.z) > 0.9) ref.set(1, 0, 0);
    N.crossVectors(ref, T).normalize(); B.crossVectors(T, N);
    const c = tint(i / (n - 1), i);
    for (let k = 0; k < sides; k++) {
      const a = k / sides * 6.2832, ca = Math.cos(a) * radii[i], sa = Math.sin(a) * radii[i];
      pos.push(pts[i].x + N.x * ca + B.x * sa, pts[i].y + N.y * ca + B.y * sa, pts[i].z + N.z * ca + B.z * sa);
      col.push(c[0], c[1], c[2]);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < sides; k++) {
    const a = i * sides + k, b = i * sides + (k + 1) % sides, c = a + sides, d = b + sides;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g.toNonIndexed();
}
const blob = (r, x, y, z, sx, sy, sz, tint, detail = 1) => {
  const g = new THREE.IcosahedronGeometry(r, detail); g.scale(sx, sy, sz); g.translate(x, y, z);
  return part(g, { tint });
};

function tableGeo(ph, rings = 4, A = 22, stemSides = 6) {
  const parts = [];
  const stem = new THREE.CylinderGeometry(0.05, 0.09, 0.3, stemSides, 1, true); stem.translate(0, 0.13, 0);
  parts.push(part(stem, { tint: [0.6, 0.6, 0.6] }));
  const pos = [], col = [], idx = [];
  pos.push(0, 0.3, 0); col.push(0.65, 0.65, 0.65);
  for (let r = 1; r <= rings; r++) for (let a = 0; a < A; a++) {
    const th = a / A * 6.2832, s = r / rings, rad = 0.85 * s * (1 + 0.12 * Math.sin(th * 5 + ph));
    pos.push(Math.cos(th) * rad, 0.3 + 0.1 * s + 0.025 * Math.sin(th * 9 + s * 6) * s - 0.04 * s * s, Math.sin(th) * rad);
    const k = 0.7 + 0.35 * s + (r === rings ? 0.2 : 0) + 0.06 * Math.sin(th * 14);
    col.push(k, k, k);
  }
  for (let a = 0; a < A; a++) idx.push(0, 1 + (a + 1) % A, 1 + a);
  for (let r = 0; r < rings - 1; r++) for (let a = 0; a < A; a++) {
    const i0 = 1 + r * A + a, i1 = 1 + r * A + (a + 1) % A, j0 = i0 + A, j1 = i1 + A;
    idx.push(i0, i1, j0, i1, j1, j0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals(); parts.push(g.toNonIndexed());
  return mergeGeometries(parts);
}

const tableLods = (rnd) => { const ph = rnd() * 6; return [[4, 22, 6], [3, 14, 5], [2, 10, 4], [1, 8, 3]].map(([r, A, st]) => tableGeo(ph, r, A, st)); };

function rockGeo(rnd, detail) {
  let g = new THREE.IcosahedronGeometry(0.5, detail);
  g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g, 1e-4);
  const p = g.attributes.position, col = new Float32Array(p.count * 3), v = new THREE.Vector3(), o = [rnd() * 9, rnd() * 9, rnd() * 9];
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const n = Math.sin(v.x * 4.1 + o[0]) * Math.cos(v.y * 3.7 + o[1]) + Math.sin(v.z * 5.3 + o[2] + v.x * 2.0) * 0.6 + (rnd() - 0.5) * 0.35;
    const r = 0.5 * (1 + 0.28 * n);
    let y = v.y; if (y < -0.1) y = -0.1 + (y + 0.1) * 0.15;
    p.setXYZ(i, v.x * r * 1.1, y * r * 0.78, v.z * r);
    const c = 0.62 + 0.38 * (n * 0.5 + 0.5) - (v.y < -0.1 ? 0.2 : 0) + (rnd() - 0.5) * 0.12;
    col[i * 3] = c; col[i * 3 + 1] = c; col[i * 3 + 2] = c * 0.98;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g.toNonIndexed();
}

// patch of marine growth: barnacle cones, soft mounds and a few worm tubes
function crustLods(rnd) {
  const cones = [], mounds = [], worms = [];
  for (let i = 0; i < 11; i++) { const a = rnd() * 6.283, r = Math.sqrt(rnd()) * 0.3, h = 0.04 + rnd() * 0.07; cones.push({ a, r, h, rad: 0.03 + rnd() * 0.025 }); }
  for (let i = 0; i < 5; i++) { const a = rnd() * 6.283, r = Math.sqrt(rnd()) * 0.27; mounds.push({ a, r, rad: 0.05 + rnd() * 0.05 }); }
  for (let i = 0; i < 3; i++) { const a = rnd() * 6.283, r = 0.1 + rnd() * 0.17, h = 0.1 + rnd() * 0.12; worms.push({ a, r, h }); }
  // [base blob detail, cone count, cone sides, mound blob detail (-1 none), worms]
  return [[1, 11, 6, 1, true], [1, 11, 4, 0, false], [0, 6, 4, -1, false]].map(([bd, nc, cs, md, w]) => {
    const parts = [blob(0.2, 0, 0.0, 0, 1, 0.16, 1, [0.5, 0.5, 0.48], bd)];
    cones.slice(0, nc).forEach(({ a, r, h, rad }) => {
      const c = new THREE.ConeGeometry(rad, h, cs, 1, true); c.translate(Math.cos(a) * r, h / 2, Math.sin(a) * r);
      parts.push(part(c, { tint: [0.95, 0.92, 0.85], tip: [1.2, 1.15, 1.1], h: 0.09 }));
    });
    if (md >= 0) mounds.forEach(({ a, r, rad }, i) => parts.push(blob(rad, Math.cos(a) * r, 0.04, Math.sin(a) * r, 1, 0.8, 1, i % 2 ? [0.75, 1.0, 0.55] : [1.1, 0.6, 0.45], md)));
    if (w) worms.forEach(({ a, r, h }) => {
      const t = new THREE.CylinderGeometry(0.012, 0.016, h, 5, 1, true); t.translate(Math.cos(a) * r, h / 2, Math.sin(a) * r);
      parts.push(part(t, { tint: [0.8, 0.75, 0.7] }));
    });
    return mergeGeometries(parts);
  });
}

function eelGeo() {
  const P = [[0, -0.05, 0], [0.0, 0.35, 0.05], [0.12, 0.7, -0.05], [0.4, 0.92, 0], [0.72, 0.9, 0.04], [0.98, 0.78, 0]].map((a) => new THREE.Vector3(...a));
  const curve = new THREE.CatmullRomCurve3(P), pts = curve.getPoints(18);
  const rad = pts.map((_, i) => { const t = i / (pts.length - 1); return 0.075 * (1 - 0.15 * t) * (t > 0.88 ? 1 - (t - 0.88) * 3.5 : 1) + 0.002; });
  const body = loft(pts, rad, 7, (t, i) => { const sp = hash3(i, 2, 5); return [0.75 + sp * 0.4, 0.75 + sp * 0.4, 0.7 + sp * 0.3]; });
  const head = pts[pts.length - 1];
  const parts = [body];
  const tan = pts[pts.length - 1].clone().sub(pts[pts.length - 4]).normalize();
  const hg = new THREE.SphereGeometry(0.075, 8, 6); hg.scale(1.9, 1, 1);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), tan);
  hg.applyMatrix4(new THREE.Matrix4().compose(head.clone().addScaledVector(tan, -0.03), q, new THREE.Vector3(1, 1, 1)));
  parts.push(part(hg, { tint: [1.05, 1.0, 0.9] }));
  const jaw = new THREE.SphereGeometry(0.05, 7, 5); jaw.scale(1.8, 0.55, 0.9);
  jaw.applyMatrix4(new THREE.Matrix4().compose(head.clone().addScaledVector(tan, -0.01).add(new THREE.Vector3(0, -0.055, 0)), q, new THREE.Vector3(1, 1, 1)));
  parts.push(part(jaw, { tint: [0.95, 0.9, 0.8] }));
  const mouth = new THREE.SphereGeometry(0.045, 6, 4); mouth.scale(1.6, 0.5, 0.8);
  mouth.applyMatrix4(new THREE.Matrix4().compose(head.clone().addScaledVector(tan, 0.0).add(new THREE.Vector3(0, -0.028, 0)), q, new THREE.Vector3(1, 1, 1)));
  parts.push(part(mouth, { tint: [0.25, 0.06, 0.06] }));
  for (const sd of [-1, 1]) {
    const e = new THREE.IcosahedronGeometry(0.014, 0); e.translate(head.x - 0.05, head.y + 0.035, sd * 0.05);
    parts.push(part(e, { tint: [0.05, 0.05, 0.05] }));
  }
  return mergeGeometries(parts);
}

function octoGeo() {
  const parts = [];
  parts.push(blob(0.17, 0, 0.26, 0, 1, 1.05, 1.2, [1, 1, 1], 2));
  parts.push(blob(0.11, 0.1, 0.18, 0.0, 1, 1.0, 1, [1.0, 0.95, 0.9], 1));
  for (const sd of [-1, 1]) {
    parts.push(blob(0.05, 0.16, 0.27, sd * 0.11, 1, 1, 1, [1.3, 1.2, 0.9], 1));
    parts.push(blob(0.022, 0.2, 0.27, sd * 0.12, 1, 1, 1, [0.04, 0.04, 0.04], 0));
  }
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * 6.283, pts = [], rad = [];
    for (let k = 0; k <= 9; k++) {
      const t = k / 9, rr = 0.1 + 0.62 * t, aa = a + Math.sin(t * 4 + i) * 0.35 + t * (i % 2 ? 0.7 : -0.7);
      pts.push(new THREE.Vector3(Math.cos(aa) * rr, 0.06 + 0.1 * Math.sin(t * 3.1) * (1 - t) + Math.pow(Math.max(0, t - 0.65), 1.5) * 0.9, Math.sin(aa) * rr));
      rad.push(0.062 * (1 - t) + 0.006);
    }
    parts.push(loft(pts, rad, 5, (t) => [0.9 + 0.3 * t, 0.9 + 0.3 * t, 0.9 + 0.2 * t]));
  }
  return mergeGeometries(parts);
}

// ---------------------------------------------------------------- textures
function fanTexture() {
  const s = 256, c = document.createElement('canvas'); c.width = c.height = s;
  const x = c.getContext('2d'); x.lineCap = 'round'; x.strokeStyle = '#fff';
  const rnd = mulberry(77);
  const stem = (px, py, ang, len, w, d) => {
    const ex = px + Math.sin(ang) * len, ey = py - Math.cos(ang) * len;
    x.lineWidth = w; x.beginPath(); x.moveTo(px, py); x.lineTo(ex, ey); x.stroke();
    if (d > 0) { stem(ex, ey, ang - 0.38 - rnd() * 0.12, len * 0.72, w * 0.72, d - 1); stem(ex, ey, ang + 0.38 + rnd() * 0.12, len * 0.72, w * 0.72, d - 1); if (rnd() < 0.5) stem(ex, ey, ang + (rnd() - 0.5) * 0.2, len * 0.6, w * 0.6, d - 1); }
  };
  stem(s / 2, s - 4, 0, 52, 6, 4);
  // fine cross-links make it read as a lattice
  x.lineWidth = 1.3;
  const img = x.getImageData(0, 0, s, s);
  x.putImageData(img, 0, 0);
  for (let i = 0; i < 160; i++) {
    const px = s / 2 + (rnd() - 0.5) * 220, py = 20 + rnd() * 220;
    x.beginPath(); x.moveTo(px, py); x.lineTo(px + (rnd() - 0.5) * 22, py - 4 - rnd() * 8); x.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// ---------------------------------------------------------------- materials
function sway(mat, key, { amp, freq, height, tipOnly = 2 }) {
  patchMaterial(mat, { caustic: true });
  const prev = mat.onBeforeCompile, base = mat.customProgramCacheKey;
  mat.onBeforeCompile = (sh, r) => {
    prev(sh, r);
    sh.uniforms.uSwT = this_time;
    sh.vertexShader = 'uniform float uSwT;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec4 swG = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
      float swH = clamp(position.y / ${height.toFixed(3)}, 0.0, 1.0);
      float swK = pow(swH, ${tipOnly.toFixed(2)});
      float swP = swG.x * 0.37 + swG.z * 0.29 + swG.y * 0.2;
      transformed.x += (sin(uSwT * ${freq.toFixed(2)} + swP + position.y * 2.0) + 0.4 * sin(uSwT * ${(freq * 2.3).toFixed(2)} + swP * 1.7)) * ${amp.toFixed(3)} * swK;
      transformed.z += cos(uSwT * ${(freq * 0.83).toFixed(2)} + swP * 1.3 + position.x * 2.0) * ${(amp * 0.7).toFixed(3)} * swK;`);
  };
  mat.customProgramCacheKey = () => base() + ':sl-' + key;
  return mat;
}
let this_time = { value: 0 };
const scareCam = { value: new THREE.Vector3(0, 1e5, 0) };   // camera position: fish dart away from it (vertex shader)

const stdMat = (o = {}) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0, ...o });

// species palettes (instance colours)
const hex = (a) => a.map((h) => new THREE.Color(h));
const PAL = {
  hard: hex(['#e9a15c', '#d97a5a', '#c9a0d4', '#e3d26f', '#b78bd0', '#e88aa0', '#d9b27a']),
  soft: hex(['#ff7a8c', '#ff9a4a', '#f2e6d0', '#c47ae0', '#ff5e7a', '#ffb347']),
  brain: hex(['#b8a86a', '#8fb06a', '#c98a5a', '#a5897a', '#7fa37e', '#d2b36a']),
  fan: hex(['#b84ad0', '#ff5a5a', '#ff9a3a', '#e84a8a', '#a05ae0']),
  star: hex(['#ff6a2a', '#e83a3a', '#c43aa8', '#f0b429', '#ff8aa0', '#7a4ac0', '#e8e0d0']),
  urchin: hex(['#2a1f3a', '#3a1a2a', '#5a2a4a', '#5a5a2a', '#1a1a22', '#8a3a3a']),
  anem: hex(['#ff7aa8', '#9be05a', '#c47aff', '#ffa040', '#7ae0d0', '#ff5a5a']),
  sponge: hex(['#ffcc33', '#ff7a2a', '#9a5acf', '#c45a3a', '#f0e08a', '#d94a7a']),
  table: hex(['#c8b06a', '#a8c070', '#7fb8a8', '#d8a86a', '#b098c8', '#98b8d8']),
  rock: hex(['#c0b49a', '#cdbfa2', '#a49e8c', '#c4ae8c', '#a4ab94', '#d8ccb2']),
  crust: hex(['#a8a090', '#8c9a78', '#c8b8a0', '#b08a70', '#98a8a0']),
  eel: hex(['#c9a34a', '#9a8a4a', '#b09a6a', '#b0603a', '#8a9060']),
  octo: hex(['#b0503a', '#a08060', '#7a6a8a', '#c07a5a', '#8a5a4a']),
  fish: hex(['#ff8a1a', '#ffd23a', '#3a8aff', '#ffffff', '#ff5a8a', '#58e0c8', '#ffb060'])
};

// ---------------------------------------------------------------- the manager
const TYPES = {
  hard:   { sw: null,                                  sc: [0.7, 1.5], surf: 1.0, sea: 1.0, pal: 'hard' },
  soft:   { sw: { amp: 0.08, freq: 1.5, height: 1.0 }, sc: [0.6, 1.3],  surf: 0.8, sea: 0.5, pal: 'soft' },
  brain:  { sw: null,                                  sc: [0.45, 1.1], surf: 0.5, sea: 1.1, pal: 'brain' },
  fan:    { sw: { amp: 0.07, freq: 1.2, height: 1.0, tipOnly: 1.4 }, sc: [0.7, 1.5], surf: 1.0, sea: 0.6, pal: 'fan' },
  star:   { sw: null,                                  sc: [0.14, 0.27], surf: 0.25, sea: 0.7, pal: 'star' },
  urchin: { sw: null,                                  sc: [0.12, 0.26], surf: 0.25, sea: 0.7, pal: 'urchin' },
  anem:   { sw: { amp: 0.06, freq: 1.7, height: 0.5, tipOnly: 1.1 }, sc: [0.9, 1.7], surf: 0.7, sea: 0.5, pal: 'anem' },
  sponge: { sw: null,                                  sc: [0.5, 1.0],  surf: 0.7, sea: 0.6, pal: 'sponge' },
  table:  { sw: null,                                  sc: [0.3, 0.65],  surf: 0.3, sea: 0.9, pal: 'table' },
  rock:   { sw: null,                                  sc: [0.5, 1.3],  surf: 0,   sea: 1.6, pal: 'rock' },
  crust:  { sw: null,                                  sc: [0.6, 1.2],  surf: 2.4, sea: 0.1, pal: 'crust' },
  eel:    { sw: { amp: 0.09, freq: 1.1, height: 1.0, tipOnly: 1.1 }, sc: [0.5, 0.9], surf: 0, sea: 0, pal: 'eel' },
  octo:   { sw: { amp: 0.04, freq: 1.3, height: 0.5, tipOnly: 1.0 }, sc: [0.45, 0.8], surf: 0, sea: 0, pal: 'octo' }
};

export class SeaLife {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group(); this.group.name = 'sealife';
    this.sites = [];
    this.keys = new Set();
    this.tier = ctx.quality.tierName;
    this.mult = { phone: 0.45, pc: 1, plus: 1.5 }[this.tier] || 1;
    // underwater fog is exp2: beyond the distance where it has swallowed 98 % of the scene nothing is worth drawing
    this.fogReach = Math.sqrt(Math.log(50)) / CONFIG.fogBelowDensity;
    this.maxDist = this.fogReach * ({ phone: 0.8, pc: 1, plus: 1.05 }[this.tier] || 1);
    this.lodBias = { phone: 3, pc: 1, plus: 0.7 }[this.tier] || 1;   // bigger = coarser LODs sooner
    this.drawn = 0;
    this.t = 0;
    this.lastCheck = -9;
    this.building = false;
    this.makeAssets();
  }

  makeAssets() {
    const rnd = mulberry(4242);
    const bph = this.tier === 'phone' ? [9, 5, 3, 1] : [14, 6, 3, 1];
    // every species: array of variants, each an array of LODs (index 0 = full detail)
    const G = {
      hard: [branching(rnd, { len: 0.28, rad: 0.065, depth: 3, trunkKids: 3, spread: 1.2, lift: 0.25, base: [0.85, 0.85, 0.85], tip: [1.15, 1.12, 1.0], h: 1 }),
             branching(rnd, { len: 0.22, rad: 0.05, depth: 3, trunkKids: 4, spread: 1.6, lift: 0.05, base: [0.8, 0.8, 0.8], tip: [1.2, 1.2, 1.1], h: 1 })],
      soft: [branching(rnd, { len: 0.34, rad: 0.032, depth: 3, trunkKids: 2, spread: 0.9, lift: 0.3, base: [0.7, 0.7, 0.7], tip: [1.25, 1.25, 1.2], h: 1 })],
      brain: [boulderLods(rnd, true, bph), boulderLods(rnd, false, [8, 4, 2, 1])],
      star: [[[40, 7], [28, 4], [18, 3], [10, 2]].map(([A, R]) => starGeo(A, R))],
      urchin: [urchinLods(rnd)],
      anem: [anemoneLods(rnd)],
      sponge: [spongeLods(rnd)],
      table: [tableLods(rnd), tableLods(rnd)],
      rock: [[rockGeo(rnd, 1)], [rockGeo(rnd, 1)], [rockGeo(rnd, 2)]].map((v, i) => { const r2 = mulberry(31 + i); return i === 2 ? [v[0], rockGeo(r2, 1), rockGeo(r2, 0)] : [v[0], rockGeo(r2, 0)]; }),
      crust: [crustLods(rnd), crustLods(rnd)],
      eel: [[eelGeo()]],
      octo: [[octoGeo()]],
      fan: [[[6, 6], [3, 3], [2, 2]].map(([w, h]) => { const g = new THREE.PlaneGeometry(1, 1, w, h); g.translate(0, 0.5, 0); return g; })]
    };
    this.geos = G; this.fishG = {}; for (const [k, o] of Object.entries(FISH_DEF)) this.fishG[k] = [[12, 8], [6, 3]].map((sg) => fishGeo(o, sg));
    const fanTex = fanTexture();
    this.mats = {};
    for (const [k, t] of Object.entries(TYPES)) {
      let m = k === 'fan'
        ? new THREE.MeshStandardMaterial({ map: fanTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.7, vertexColors: false })
        : stdMat(k === 'sponge' ? { side: THREE.DoubleSide, roughness: 0.9 } : k === 'table' ? { side: THREE.DoubleSide, roughness: 0.7 } : k === 'rock' || k === 'crust' ? { roughness: 0.97 } : k === 'eel' || k === 'octo' ? { roughness: 0.4 } : k === 'urchin' ? { roughness: 0.5 } : k === 'star' ? { roughness: 0.65 } : k === 'anem' ? { side: THREE.DoubleSide, roughness: 0.55 } : {});
      if (t.sw) sway(m, k, t.sw); else { patchMaterial(m, { caustic: true }); const kk = m.customProgramCacheKey; m.customProgramCacheKey = () => kk() + ':sl-' + k; }
      this.mats[k] = m;
    }
    // fish: elliptical orbit round the instance anchor, yaw along the tangent, tail wag, all in the vertex shader
    const fm = stdMat({ roughness: 0.5, side: THREE.DoubleSide });
    patchMaterial(fm, { caustic: true });
    const prev = fm.onBeforeCompile, base = fm.customProgramCacheKey;
    fm.onBeforeCompile = (sh, r) => {
      prev(sh, r);
      sh.uniforms.uSwT = this_time; sh.uniforms.uCam = scareCam;
      sh.vertexShader = 'uniform float uSwT;\nuniform vec3 uCam;\nattribute vec4 aOrb;\n' + sh.vertexShader
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
          float fAng = uSwT * aOrb.y + aOrb.z;
          vec3 fOff = vec3(cos(fAng) * aOrb.x, aOrb.w + sin(fAng * 2.3 + aOrb.z) * 0.18, sin(fAng) * aOrb.x * 0.7);
          vec2 fTan = vec2(-sin(fAng) * aOrb.x, cos(fAng) * aOrb.x * 0.7) * sign(aOrb.y);
          float fYaw = atan(fTan.x, fTan.y);
          float fC = cos(fYaw), fS = sin(fYaw);
          mat3 fRot = mat3(fC, 0.0, -fS, 0.0, 1.0, 0.0, fS, 0.0, fC);
          objectNormal = fRot * objectNormal;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          transformed.x += sin(uSwT * 11.0 + aOrb.z * 5.0 - position.z * 7.0) * 0.12 * (0.55 - position.z) * (0.55 - position.z);
          vec3 fW = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz + fRot * vec3(0.0);
          vec3 fAway = fW - uCam; float fD = length(fAway); float fSc = length(instanceMatrix[0].xyz);
          float fSr = smoothstep(10.0, 2.5, fD) / (0.5 + fSc * 2.0);
          transformed.x += sin(uSwT * 24.0 + aOrb.z * 5.0 - position.z * 9.0) * 0.1 * fSr * (0.55 - position.z);
          transformed = fRot * transformed + fOff + fAway / max(fD, 0.2) * fSr * 5.0 / fSc;`);
    };
    fm.customProgramCacheKey = () => base() + ':sl-fish';
    this.mats.fish = fm;
  }

  // sites: [{x, z, kind:'jacket'|'wh', legs:[[x,z]...], meshes?: Mesh[], scale}]
  async addSite(site) {
    const key = Math.round(site.x) + ',' + Math.round(site.z);
    if (this.keys.has(key)) return;
    this.keys.add(key);
    const s = this.build(site);
    s.key = key; this.sites.push(s); this.group.add(s.group);
  }

  clear() { for (const s of this.sites) this.group.remove(s.group); this.sites = []; this.keys.clear(); }

  build(site) {
    const seabed = this.ctx.seabed;
    const rnd = mulberry(Math.round(site.x * 13 + site.z * 7) + 99);
    const N = (n) => Math.round(n * this.mult * (site.scale ?? 1));
    const inst = {}; for (const k of Object.keys(TYPES)) inst[k] = [];
    const fishAnchors = [];
    const legs = site.legs;
    const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
    const wsum = (key) => Object.values(TYPES).reduce((a, t) => a + t[key], 0);
    const choose = (key) => { let r = rnd() * wsum(key); for (const [k, t] of Object.entries(TYPES)) { r -= t[key]; if (r <= 0) return k; } return 'hard'; };
    const add = (type, p, normal, boost = 1) => {
      const t = TYPES[type];
      const sc = (t.sc[0] + (t.sc[1] - t.sc[0]) * Math.pow(rnd(), 1.3)) * boost;
      tmpQ.setFromUnitVectors(UP, normal);
      tmpQ2.setFromAxisAngle(UP, rnd() * 6.283);
      tmpQ.multiply(tmpQ2);
      tmpS.set(sc * (0.9 + rnd() * 0.25), sc * (0.85 + rnd() * 0.35), sc * (0.9 + rnd() * 0.25));
      tmpP.copy(p).addScaledVector(normal, -0.02 * sc);
      inst[type].push({ m: new THREE.Matrix4().compose(tmpP, tmpQ, tmpS), v: Math.floor(rnd() * 8), c: pick(PAL[t.pal]).clone().offsetHSL((rnd() - 0.5) * 0.03, (rnd() - 0.5) * 0.15, (rnd() - 0.5) * 0.12), sc });
    };

    // 1. seabed round each footing: dense at the legs, falling off exponentially
    const nSea = N(site.kind === 'jacket' ? 3400 : 900);
    for (let i = 0, tries = 0; i < nSea && tries < nSea * 6; tries++) {
      const l = pick(legs), a = rnd() * 6.283, r = 2.6 - Math.log(1 - rnd() * 0.97) * 4.8;
      const x = l[0] + site.x + Math.cos(a) * r, z = l[1] + site.z + Math.sin(a) * r;
      if (legs.some((q) => Math.hypot(x - q[0] - site.x, z - q[1] - site.z) < 2.3)) continue;
      const y = seabed.heightAt(x, z);
      const type = choose('sea');
      tmpN.set(0, 1, 0);
      add(type, tmpP.set(x, y, z), tmpN.clone());
      i++;
    }
    // 2. loose starfish and urchins on open sand across the field (very sparse)
    const nOpen = N(site.kind === 'jacket' ? 160 : 50);
    for (let i = 0; i < nOpen; i++) {
      const a = rnd() * 6.283, r = 18 + Math.pow(rnd(), 1.5) * (site.kind === 'jacket' ? 120 : 55);
      const x = site.x + Math.cos(a) * r, z = site.z + Math.sin(a) * r;
      add(rnd() < 0.55 ? 'star' : 'urchin', new THREE.Vector3(x, seabed.heightAt(x, z), z), UP.clone());
    }
    // 3. on the jacket legs and braces: rays from outside aimed into the structure pick real surfaces
    if (site.meshes && site.meshes.length) {
      const nJ = N(site.kind === 'jacket' ? 2000 : 0);
      const ray = new THREE.Raycaster(), org = new THREE.Vector3(), dir = new THREE.Vector3(), nrm = new THREE.Vector3();
      const surfY = 0;
      for (let i = 0, tries = 0; i < nJ && tries < nJ * 8; tries++) {
        const depth = 3 + Math.pow(rnd(), 1.7) * 41;                                       // m below the surface, shallow-biased
        if (rnd() > Math.exp(-depth / 30) * 1.1) continue;
        const y = surfY - depth;
        const l = pick(legs);
        const cx = site.x + l[0] * 0.8, cz = site.z + l[1] * 0.8;
        const a = rnd() * 6.283;
        org.set(site.x + Math.cos(a) * 60, y + (rnd() - 0.5) * 3, site.z + Math.sin(a) * 60 * 0.9);
        dir.set(cx + (rnd() - 0.5) * 8 - org.x, (rnd() - 0.5) * 0.04, cz + (rnd() - 0.5) * 8 - org.z).normalize();
        ray.set(org, dir); ray.far = 140;
        const hit = ray.intersectObjects(site.meshes, false)[0];
        if (!hit || !hit.face || hit.point.y > -2.5 || hit.point.y < -43) continue;
        nrm.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
        if (nrm.dot(dir) > 0) nrm.negate();
        const type = choose('surf');
        if ((type === 'star' || type === 'urchin' || type === 'table') && nrm.y < 0.3) continue;
        add(type, hit.point, nrm.clone(), 1.35);
        i++;
        const ex = type === 'star' || type === 'urchin' ? 0 : type === 'crust' ? 1 + Math.floor(rnd() * 3) : 1 + Math.floor(rnd() * 4);   // a cluster: re-cast beside the first hit
        for (let e = 0; e < ex; e++) {
          const tg = new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).cross(nrm).normalize();
          const o2 = hit.point.clone().addScaledVector(nrm, 1.4).addScaledVector(tg, 0.25 + rnd() * 1.1);
          ray.set(o2, nrm.clone().negate()); ray.far = 2.6;
          const h2 = ray.intersectObjects(site.meshes, false)[0];
          if (!h2 || !h2.face || h2.point.y > -2.5) continue;
          const n2 = h2.face.normal.clone().transformDirection(h2.object.matrixWorld); if (n2.dot(nrm) < 0.1) continue;
          add(choose('surf'), h2.point, n2, 1.35); i++;
        }
      }
    }
    // 4. artificial-reef mounds: rock rubble heaps round and under the jacket, crowded with coral, eels and octopus
    const cen = legs.reduce((a, l) => [a[0] + l[0] / legs.length, a[1] + l[1] / legs.length], [0, 0]);
    const maxR = Math.max(...legs.map((l) => Math.hypot(l[0] - cen[0], l[1] - cen[1])));
    const rf = site.reef ?? 1;
    const coralTypes = ['hard', 'hard', 'soft', 'table', 'table', 'brain', 'fan', 'sponge', 'anem', 'star', 'soft', 'hard'];
    const tops = [], anems = [];
    const nM = N((site.kind === 'jacket' ? 170 : 34) * rf);
    for (let m = 0, tries = 0; m < nM && tries < nM * 6; tries++) {
      let x, z;
      if (rnd() < 0.62) { const l = pick(legs), a = rnd() * 6.283, r = 3.4 + Math.pow(rnd(), 1.4) * 13; x = site.x + l[0] + Math.cos(a) * r; z = site.z + l[1] + Math.sin(a) * r; }
      else { const a = rnd() * 6.283, r = Math.sqrt(rnd()) * (maxR + 14); x = site.x + cen[0] + Math.cos(a) * r; z = site.z + cen[1] + Math.sin(a) * r; }
      if (legs.some((q) => Math.hypot(x - q[0] - site.x, z - q[1] - site.z) < 3)) continue;
      m++;
      const R = 0.8 + rnd() * 1.1, y = seabed.heightAt(x, z);
      add('rock', tmpP.set(x, y, z), UP.clone(), R * 1.9);
      for (let k = 2 + Math.floor(rnd() * 4); k > 0; k--) { const a = rnd() * 6.283, d = R * (0.7 + rnd() * 1.1); add('rock', tmpP.set(x + Math.cos(a) * d, seabed.heightAt(x + Math.cos(a) * d, z + Math.sin(a) * d), z + Math.sin(a) * d), UP.clone(), 0.5 + rnd() * 0.9); }
      for (let k = 8 + Math.floor(rnd() * 9); k > 0; k--) {
        const a = rnd() * 6.283, d = rnd() * R * 1.15, cx = x + Math.cos(a) * d, cz = z + Math.sin(a) * d, ty = pick(coralTypes);
        const cy = Math.max(seabed.heightAt(cx, cz), y + 0.62 * R * (1 - Math.pow(d / (R * 1.2), 2)));
        add(ty, tmpP.set(cx, cy, cz), UP.clone(), 1.6);
        if (ty === 'anem') anems.push([cx, cy, cz]);
      }
      tops.push({ x, z, y: y + 0.6 * R, R });
    }
    for (let k = 0; k < tops.length && k < N(site.kind === 'jacket' ? 16 : 4); k++) {          // moray eels in the rubble
      const t = tops[Math.floor(rnd() * tops.length)], a = rnd() * 6.283;
      add('eel', tmpP.set(t.x + Math.cos(a) * t.R * 0.8, t.y - 0.3 * t.R, t.z + Math.sin(a) * t.R * 0.8), UP.clone(), 1);
    }
    for (let k = 0; k < N(site.kind === 'jacket' ? 14 : 4) && tops.length; k++) {               // octopus on the rock flanks
      const t = pick(tops), a = rnd() * 6.283, x = t.x + Math.cos(a) * t.R * 1.5, z = t.z + Math.sin(a) * t.R * 1.5;
      add('octo', tmpP.set(x, seabed.heightAt(x, z), z), UP.clone(), 1);
    }

    // 5. fish: schools holding station round the legs, big groupers by the rubble, clownfish in anemones, damsels over coral
    const fish = [];
    const addFish = (sp, an, sc, rad, speed, ph, yo, c) => fish.push({ sp, p: an, sc, orb: [rad / sc, speed, ph, yo / sc], c });
    const pale = () => new THREE.Color(1, 1, 1).offsetHSL(0, 0, -rnd() * 0.12);
    const hold = Math.max(1, rf);
    const schoolAnchors = [];
    const school = (sp, n, an, rad, sc, speed, spread, col) => {
      if (n >= 6) schoolAnchors.push(an);
      const base = rnd() * 6.283, sgn = rnd() < 0.5 ? -1 : 1;
      for (let i = 0; i < n; i++) addFish(sp, an, sc * (0.85 + rnd() * 0.3), rad * (0.7 + rnd() * 0.6), speed * sgn * (0.9 + rnd() * 0.2), base + (rnd() - 0.5) * spread, (rnd() - 0.5) * rad * 0.5, col ? col() : pale());
    };
    const nPer = (n) => Math.max(6, Math.round(n * Math.max(this.mult, 0.7)));
    const bedY = (x, z) => seabed.heightAt(x, z);
    for (let k = 0; k < Math.max(1, Math.round(2 * hold)); k++) { const a = rnd() * 6.283, r = 5 + rnd() * 6; school('jack', nPer(26), [site.x + cen[0] + Math.cos(a) * r, -16 - rnd() * 12, site.z + cen[1] + Math.sin(a) * r], maxR * (0.6 + rnd() * 0.3) + 6, 0.8, 0.11, 1.6); }
    for (let k = 0; k < Math.round(4 * hold); k++) { const l = pick(legs); school('fus', nPer(24), [site.x + l[0], -9 - rnd() * 22, site.z + l[1]], 4.5 + rnd() * 3, 0.42, 0.45 + rnd() * 0.2, 2.4); }
    for (let k = 0; k < Math.round(3 * hold) && tops.length; k++) { const t = pick(tops); school('snap', nPer(14), [t.x, t.y + 2.4, t.z], 2.6 + rnd() * 1.6, 0.5, 0.3 + rnd() * 0.15, 2.0); }
    for (let k = 0; k < Math.round(4 * hold) && tops.length; k++) { const t = pick(tops); school('bat', 2, [t.x, t.y + 1.8, t.z], 1.4, 0.7, 0.18, 1.0); }
    for (let k = 0; k < Math.round(7 * hold) && tops.length; k++) { const t = pick(tops); addFish('grp', [t.x, t.y + 1.0 + rnd(), t.z], 0.85 + rnd() * 0.55, 0.5 + rnd() * 0.8, 0.12 + rnd() * 0.08, rnd() * 6.283, 0, new THREE.Color().setHSL(0.05 + rnd() * 0.05, 0.5, 0.42 + rnd() * 0.15)); }
    const dam = [new THREE.Color('#2a6aff'), new THREE.Color('#ffd23a'), new THREE.Color('#58e0c8'), new THREE.Color('#ff7aa8')];
    for (let k = 0; k < Math.round(12 * hold) && tops.length; k++) { const t = pick(tops), c = pick(dam); school('damsel', nPer(9), [t.x, t.y + 1.0, t.z], 0.8 + rnd() * 1.0, 0.16, 0.9 + rnd() * 0.8, 6.28, () => c.clone().offsetHSL(0, 0, (rnd() - 0.5) * 0.1)); }
    for (let k = 0; k < Math.min(anems.length, nPer(12)); k++) { const a = pick(anems); school('clown', 2, [a[0], a[1] + 0.3, a[2]], 0.28, 0.14, 1.1, 3, () => new THREE.Color(1, 1, 1)); }
    // original small reef fish round the coral clusters
    const nF = N(site.kind === 'jacket' ? 54 : 18), anchors = [];
    const nClusters = Math.max(2, Math.round(nF / 9));
    for (let c = 0; c < nClusters; c++) {
      const l = pick(legs), a = rnd() * 6.283, r = 7 + rnd() * 9;
      const x = site.x + l[0] + Math.cos(a) * r, z = site.z + l[1] + Math.sin(a) * r;
      anchors.push([x, bedY(x, z) + 1.2 + rnd() * 3.5, z]);
    }
    for (let i = 0; i < nF; i++) {
      const sc = 0.14 + rnd() * 0.15, rad = 1.2 + rnd() * 2.0;
      addFish('reef', anchors[i % anchors.length], sc, rad, (0.3 + rnd() * 0.4) * (rnd() < 0.5 ? -1 : 1), rnd() * 6.283, (rnd() - 0.5) * 2.2, pick(PAL.fish).clone().offsetHSL(0, 0, (rnd() - 0.5) * 0.1));
    }

    // ---- chunked, LOD'd instance storage. Every species/variant keeps its instances sorted by spatial cell in plain typed arrays;
    // each frame the cells that are in view are copied into a few per-LOD InstancedMeshes (see update()), so off-screen and
    // far-away cells cost nothing and distant ones are drawn with coarser geometry.
    const grp = new THREE.Group(); grp.name = 'sealife-site';
    const groups = [], recs = [];
    // one group per species. Variants (different random shapes) only keep their own mesh at the two finest LODs; further out
    // they share one mesh, which saves draw calls where nobody can tell the shapes apart.
    const mkGroup = (variantGeos, mat, list, o = {}) => {
      if (!list.length) return;
      const n = list.length, gi = groups.length, V = variantGeos.length;
      const cells = new Map();
      for (const it of list) {
        const e = it.m.elements;
        it.x = e[12]; it.y = e[13]; it.z = e[14];
        const key = Math.floor((it.x - site.x) / CELL) + ',' + Math.floor(it.y / CELL) + ',' + Math.floor((it.z - site.z) / CELL) + '|' + (it.vi || 0);
        let c = cells.get(key); if (!c) cells.set(key, c = []); c.push(it);
      }
      const mats = new Float32Array(n * 16), cols = new Float32Array(n * 3), orb = o.fish ? new Float32Array(n * 4) : null;
      const exts = variantGeos.map((gs) => { gs[0].computeBoundingSphere(); return gs[0].boundingSphere.radius + gs[0].boundingSphere.center.length(); });
      const lodN = Math.max(...variantGeos.map((gs) => gs.length));
      const g = { variantGeos, mat, n, mats, cols, orb, recs: [], mesh: [], q: o.q ?? 1, lodN };
      let at = 0;
      for (const list2 of cells.values()) {
        const vi = list2[0].vi || 0, ext0 = exts[vi];
        let cx = 0, cy = 0, cz = 0, sc = 0;
        for (const it of list2) { cx += it.x; cy += it.y; cz += it.z; sc += it.sc; }
        const k = list2.length; cx /= k; cy /= k; cz /= k; sc /= k;
        const rec = { g: gi, vi, lodN: variantGeos[vi].length, start: at, count: k, cx, cy, cz, r: 0, ext: ext0 * sc, lod: -2 };
        for (const it of list2) {
          mats.set(it.m.elements, at * 16); cols[at * 3] = it.c.r; cols[at * 3 + 1] = it.c.g; cols[at * 3 + 2] = it.c.b;
          let pad = ext0 * it.sc * 1.05 + 0.1 * it.sc + 0.15;
          if (orb) { orb.set(it.orb, at * 4); pad += it.orb[0] * it.sc + Math.abs(it.orb[3]) * it.sc + 0.25 * it.sc + 6; }
          rec.r = Math.max(rec.r, Math.hypot(it.x - cx, it.y - cy, it.z - cz) + pad);
          at++;
        }
        g.recs.push(rec); recs.push(rec);
      }
      // meshes, filled on demand: mesh[lod][slot]
      for (let l = 0; l < lodN; l++) {
        g.mesh[l] = [];
        const slots = l >= SHARE_LOD ? 1 : V;
        for (let sl = 0; sl < slots; sl++) {
          const gs = variantGeos[sl], geo = gs[Math.min(l, gs.length - 1)];
          let gg = geo;
          if (orb) { gg = geo.clone(); gg.setAttribute('aOrb', new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage)); }
          const im = new THREE.InstancedMesh(gg, mat, n);
          im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
          im.castShadow = false; im.receiveShadow = true; im.frustumCulled = false; im.visible = false; im.count = 0;
          grp.add(im); g.mesh[l].push(im);
        }
      }
      groups.push(g);
    };
    for (const [k, list] of Object.entries(inst)) {
      if (!list.length) continue;
      const variants = this.geos[k];
      for (const it of list) it.vi = it.v % variants.length;
      mkGroup(variants, this.mats[k], list, { q: LOD_Q[k] ?? 1 });
    }
    for (const sp of Object.keys(this.fishG)) {
      const fl = fish.filter((f) => f.sp === sp); if (!fl.length) continue;
      const list = fl.map((f) => ({ m: new THREE.Matrix4().compose(new THREE.Vector3(...f.p), new THREE.Quaternion(), new THREE.Vector3(f.sc, f.sc, f.sc)), c: f.c, sc: f.sc, orb: f.orb, vi: 0 }));
      mkGroup([this.fishG[sp]], this.mats.fish, list, { fish: true, q: LOD_Q.fish });
    }
    // site-level bounds for the cheap early-out
    let sx = 0, sy = 0, sz = 0; for (const r of recs) { sx += r.cx; sy += r.cy; sz += r.cz; }
    sx /= Math.max(1, recs.length); sy /= Math.max(1, recs.length); sz /= Math.max(1, recs.length);
    let sr = 0; for (const r of recs) sr = Math.max(sr, Math.hypot(r.cx - sx, r.cy - sy, r.cz - sz) + r.r);
    grp.visible = false;
    return { group: grp, centre: new THREE.Vector3(sx, sy, sz), site, groups, recs, schools: schoolAnchors.map((a) => ({ a, cool: 0 })), radius: sr };
  }

  // Copy the instances of every chunk that is in view into the per-LOD meshes of its species
  refill(g, s) {
    const slotOf = (l, vi) => (l >= SHARE_LOD ? 0 : vi);
    const cnt = g.mesh.map((m) => new Int32Array(m.length)), off = g.mesh.map((m) => new Int32Array(m.length));
    for (const r of g.recs) if (r.lod >= 0) cnt[r.lod][slotOf(r.lod, r.vi)] += r.count;
    for (const r of g.recs) {
      if (r.lod < 0) continue;
      const sl = slotOf(r.lod, r.vi), im = g.mesh[r.lod][sl], o = off[r.lod][sl];
      im.instanceMatrix.array.set(g.mats.subarray(r.start * 16, (r.start + r.count) * 16), o * 16);
      im.instanceColor.array.set(g.cols.subarray(r.start * 3, (r.start + r.count) * 3), o * 3);
      if (g.orb) im.geometry.attributes.aOrb.array.set(g.orb.subarray(r.start * 4, (r.start + r.count) * 4), o * 4);
      off[r.lod][sl] += r.count;
    }
    for (let l = 0; l < g.mesh.length; l++) for (let sl = 0; sl < g.mesh[l].length; sl++) {
      const im = g.mesh[l][sl], c = cnt[l][sl];
      im.count = c; im.visible = c > 0;
      if (!c) continue;
      for (const at of [im.instanceMatrix, im.instanceColor, g.orb ? im.geometry.attributes.aOrb : null]) {
        if (!at) continue;
        at.clearUpdateRanges(); at.addUpdateRange(0, c * at.itemSize); at.needsUpdate = true;
      }
    }
  }

  update(dt, t, camera) {
    this_time.value = t;
    const c = camera.position;
    scareCam.value.copy(c);
    const uw = this.ctx.underwater && this.ctx.underwater.active;
    // the sea is opaque from above: nothing down here can be seen, so do no work at all
    if (!uw) { this.group.visible = false; this.drawn = 0; return; }
    this.group.visible = true;
    camera.updateMatrixWorld();
    _pv.multiplyMatrices(camera.projectionMatrix, _inv.copy(camera.matrixWorld).invert());
    _fr.setFromProjectionMatrix(_pv);
    const pl = _fr.planes;
    const K = 540 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));    // px per metre at 1 m, 1080 px reference height
    const maxD = this.maxDist, bias = this.lodBias;
    let drawn = 0;
    for (const s of this.sites) {
      const sd = Math.hypot(c.x - s.centre.x, c.y - s.centre.y, c.z - s.centre.z);
      const near = sd < maxD + s.radius;
      s.group.visible = near;
      if (!near) { if (s.shown) { for (const r of s.recs) r.lod = -2; for (const g of s.groups) this.refill(g, s); s.shown = false; } continue; }
      s.shown = true;
      const dirty = new Set();
      for (const r of s.recs) {
        const dx = r.cx - c.x, dy = r.cy - c.y, dz = r.cz - c.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        let lod = -1;
        if (d - r.r < maxD) {
          let vis = true;
          for (let i = 0; i < 6; i++) { const p = pl[i]; if (p.normal.x * r.cx + p.normal.y * r.cy + p.normal.z * r.cz + p.constant < -r.r) { vis = false; break; } }
          if (vis) {
            const g = s.groups[r.g], de = Math.max(0.3, d - 0.6 * r.r), rp = r.ext * K / de, q = bias * g.q;
            if (rp > LOD_PX[4] * q) lod = Math.min(r.lodN - 1, rp > LOD_PX[0] * q ? 0 : rp > LOD_PX[1] * q ? 1 : rp > LOD_PX[2] * q ? 2 : 3);
            if (de > maxD) lod = -1;
          }
        }
        if (r.lod !== lod) { r.lod = lod; dirty.add(r.g); }
        if (lod >= 0) drawn += r.count;
      }
      for (const gi of dirty) this.refill(s.groups[gi], s);
      if (uw) for (const q of s.schools) {      // whoosh when a school darts away from the camera
        const d = Math.hypot(c.x - q.a[0], c.y - q.a[1], c.z - q.a[2]);
        if (d < 9 && t > q.cool) { q.cool = t + 12; this.ctx.events.emit('sound', { id: 'fish_school_scatter', at: new THREE.Vector3(q.a[0], q.a[1], q.a[2]), vol: 0.6 }); }
      }
    }
    this.drawn = drawn;
  }

  // how many draw calls are in play for the sites currently shown
  stats() { let n = 0; for (const s of this.sites) if (s.group.visible) for (const g of s.groups) for (const ms of g.mesh) for (const m of ms) if (m.visible) n++; return n; }
}

// Collect the underwater meshes of the field near a site (jacket members and risers) for surface sampling.
export function jacketMeshes(root, x, z, rad) {
  const out = [], b = new THREE.Box3();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh) return;
    b.setFromObject(o);
    if (b.min.y > -10 || b.max.y < -4 || b.max.x < x - rad || b.min.x > x + rad || b.max.z < z - rad || b.min.z > z + rad) return;
    if (b.max.x - b.min.x > 400) return;
    out.push(o);
  });
  return out;
}

// Leg footings read from the model itself: cluster the lowest vertices of the jacket members.
export function footings(meshes, cx, cz, rad) {
  const v = new THREE.Vector3(), cl = [];
  for (const o of meshes) {
    const pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      if (v.y > -41 || Math.abs(v.x - cx) > rad || Math.abs(v.z - cz) > rad) continue;
      let c = cl.find((q) => Math.hypot(q.x / q.n - v.x, q.z / q.n - v.z) < 4);
      if (!c) { c = { x: 0, z: 0, n: 0 }; cl.push(c); }
      c.x += v.x; c.z += v.z; c.n++;
    }
  }
  return cl.filter((c) => c.n > 6).map((c) => [c.x / c.n - cx, c.z / c.n - cz]);
}

export function setupSeaLife(ctx) {
  const sl = new SeaLife(ctx);
  ctx.seabed.group.add(sl.group);
  const sync = () => {
    const st = ctx.field.structures();
    st.slice(0, 2).forEach((s, i) => {
      const cx = i === 0 ? 0 : CONFIG.lq.x, cz = i === 0 ? 0 : CONFIG.lq.z;
      const meshes = jacketMeshes(ctx.field.group, cx, cz, 40);
      let legs = footings(meshes, cx, cz, 45);
      if (legs.length < 4) legs = s.legs.map(([x, z]) => [x - cx, z - cz]);
      sl.addSite({ x: cx, z: cz, kind: 'jacket', legs, meshes, scale: i === 0 ? 1 : 0.6, reef: i === 0 ? 1.7 : 1 });
    });
  };
  sync();
  // wellhead jackets are built when the camera first comes within reach of one
  let acc = 0;
  sl.updateAll = (dt, t, camera) => {
    acc += dt;
    if (acc > 1.5) {
      acc = 0;
      for (const w of ctx.field.wellheads || []) {
        if (Math.hypot(camera.position.x - w.x, camera.position.z - w.z) < 260) sl.addSite({ x: w.x, z: w.z, kind: 'wh', legs: [[-13, -13], [13, -13], [13, 13], [-13, 13]], scale: 0.8, reef: 0.7 });
      }
    }
    sl.update(dt, t, camera);
  };
  return sl;
}
