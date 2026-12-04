// Crabs on the seabed: swimming/blue crabs scuttling sideways across the sand and rubble round the jacket bases, and
// hermit crabs (spiral shell + legs) near the coral. One merged geometry per kind, ONE InstancedMesh each for the whole
// field. Leg cycling, claw raising and the sink-into-sand burrow are vertex-shader work driven by a per-instance
// attribute aW = (gait phase, walk amount, claw raise, burrow); the CPU only steps a tiny state machine for crabs near
// the camera and writes their matrices straight into the instance array (no per-frame allocation).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry } from '../env/seabed.js';
import { patchMaterial } from '../core/materials.js';
import { orient } from './sealife.js';
import { CONFIG } from '../config.js';

const UP = new THREE.Vector3(0, 1, 0);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
// geometry detail switch used by the builders below: lod 0 = full, lod 1 = distant (fewer sides, no teeth/joint balls/finger detail)
let LOD = 0;
const _fr = new THREE.Frustum(), _pv = new THREE.Matrix4(), _inv = new THREE.Matrix4();

// ------------------------------------------------------------ geometry. aJ = (part type, leg phase, side, weight 0 root..1 tip)
// types: 0 body, 1 leg, 2 claw arm, 3 movable finger
function piece(geo, { type = 0, ph = 0, side = 1, w0 = 0, w1 = 0, tint = [1, 1, 1], tip, lenAxis = 1, len = 1, matrix } = {}) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  const p = g.attributes.position, col = new Float32Array(p.count * 3), aj = new Float32Array(p.count * 4);
  for (let i = 0; i < p.count; i++) {
    const t = THREE.MathUtils.clamp(p.getY(i) / len, 0, 1), w = w0 + (w1 - w0) * (lenAxis ? t : 0.5);
    for (let c = 0; c < 3; c++) col[i * 3 + c] = tint[c] + (tip ? (tip[c] - tint[c]) * t : 0);
    aj[i * 4] = type; aj[i * 4 + 1] = ph; aj[i * 4 + 2] = side; aj[i * 4 + 3] = w;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('aJ', new THREE.BufferAttribute(aj, 4));
  if (matrix) g.applyMatrix4(matrix);
  return g;
}
// tapered cylinder from a to b (weights wa..wb along the segment)
function seg(a, b, r0, r1, o) {
  const d = b.clone().sub(a), len = d.length();
  const g = new THREE.CylinderGeometry(r1, r0, len, LOD ? 3 : 5, 1, true); g.translate(0, len / 2, 0);
  return piece(g, { ...o, len, w0: o.w0, w1: o.w1, matrix: orient(UP, d, a) });
}
const ball = (c, r, o, sy = 1, sx = 1, sz = 1) => { const g = LOD ? new THREE.TetrahedronGeometry(r, 0) : new THREE.IcosahedronGeometry(r, 0); g.scale(sx, sy, sz); g.translate(c.x, c.y, c.z); return piece(g, { ...o, lenAxis: 0 }); };

function crabGeo() {
  const parts = [];
  // carapace: wide flattened shell with a rear ridge, pale belly, lateral spines
  const sh = LOD ? new THREE.SphereGeometry(1, 8, 5) : new THREE.SphereGeometry(1, 14, 8); sh.scale(0.5, 0.17, 0.31); sh.translate(0, 0.17, 0);
  const sp = sh.attributes.position;
  for (let i = 0; i < sp.count; i++) { const y = sp.getY(i); if (y < 0.14) sp.setY(i, 0.14 + (y - 0.14) * 0.35); sp.setZ(i, sp.getZ(i) * (sp.getZ(i) > 0 ? 0.9 : 1)); }
  sh.computeVertexNormals();
  const shg = piece(sh, { lenAxis: 0, tint: [1, 1, 1] });
  const col = shg.attributes.color, pp = shg.attributes.position;
  for (let i = 0; i < pp.count; i++) { const y = pp.getY(i), k = y < 0.16 ? 1.5 : 0.82 + 0.3 * Math.max(0, y - 0.2) * 5 + 0.1 * Math.sin(pp.getX(i) * 20) * Math.sin(pp.getZ(i) * 17); col.setXYZ(i, k, k, k * (y < 0.16 ? 1.05 : 1)); }
  parts.push(shg);
  for (const s of [-1, 1]) {
    const sg = new THREE.ConeGeometry(0.03, 0.17, LOD ? 3 : 5); sg.rotateZ(-s * Math.PI / 2); sg.translate(s * 0.55, 0.17, 0.02);
    parts.push(piece(sg, { lenAxis: 0, tint: [1.15, 0.9, 0.8] }));
    for (let k = 0; k < (LOD ? 0 : 4); k++) {   // frontal teeth between the eyes
      const t = new THREE.ConeGeometry(0.014, 0.05, 4); t.rotateX(Math.PI / 2); t.translate(s * (0.03 + k * 0.045 - 0.0), 0.2, 0.3);
      parts.push(piece(t, { lenAxis: 0, tint: [1.2, 1.1, 1.0] }));
    }
    // eye stalks
    parts.push(seg(V(s * 0.1, 0.27, 0.27), V(s * 0.14, 0.36, 0.33), 0.015, 0.012, { lenAxis: 0, tint: [1, 1, 1], tip: [1, 1, 1] }));
    parts.push(ball(V(s * 0.14, 0.375, 0.34), 0.026, { tint: [0.03, 0.03, 0.03] }));
    // 4 walking legs per side: coxa up/out, merus up, carpus/propodus down to the ground
    for (let l = 0; l < 4; l++) {
      const z = 0.13 - l * 0.11, reach = 0.88 + (l === 0 ? 0.1 : l === 3 ? -0.05 : 0.05) + (l === 1 ? 0.12 : 0);
      const a = V(s * 0.38, 0.16, z), k = V(s * (0.58 + 0.08 * reach), 0.28, z + (l - 1.5) * -0.03), m = V(s * (0.82 * reach + 0.1), 0.2, z + (l - 1.5) * -0.12), tp = V(s * (0.98 * reach + 0.14), 0.0, z + (l - 1.5) * -0.2);
      const o = { type: 1, ph: (l % 2) * Math.PI + (s > 0 ? 0 : Math.PI), side: s, tint: [0.95, 0.95, 0.95], tip: [1.2, 0.9, 0.8] };
      parts.push(seg(a, k, 0.048, 0.04, { ...o, w0: 0, w1: 0.2 }), seg(k, m, 0.04, 0.032, { ...o, w0: 0.2, w1: 0.6 }));
      if (l === 3) {   // swimming paddle
        const pg = new THREE.IcosahedronGeometry(0.06, 0); pg.scale(0.5, 0.16, 1.2); pg.translate(0, 0, 0);
        const mid = m.clone().lerp(tp, 0.5), q = new THREE.Matrix4().compose(mid, new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), tp.clone().sub(m).normalize()), V(1, 1, 1));
        parts.push(piece(pg, { ...o, w0: 0.8, w1: 0.8, lenAxis: 0, matrix: q }));
      } else parts.push(seg(m, tp, 0.03, 0.014, { ...o, w0: 0.6, w1: 1.0 }));
      parts.push(ball(k, 0.05, { ...o, w0: 0.2, w1: 0.2, lenAxis: 0 }), ball(m, 0.04, { ...o, w0: 0.6, w1: 0.6, lenAxis: 0 }));
    }
    // cheliped: arm, wrist, palm, fixed + movable finger
    const o = { type: 2, side: s, tint: [1, 1, 1] };
    const sh0 = V(s * 0.3, 0.16, 0.24), el = V(s * 0.56, 0.2, 0.42), wr = V(s * 0.46, 0.2, 0.68);
    parts.push(seg(sh0, el, 0.05, 0.04, { ...o, w0: 0, w1: 0.4 }), seg(el, wr, 0.04, 0.045, { ...o, w0: 0.4, w1: 0.7 }));
    const pg = new THREE.IcosahedronGeometry(0.095, LOD ? 0 : 1); pg.scale(0.85, 0.8, 1.35); pg.translate(s * 0.45, 0.2, 0.78);
    parts.push(piece(pg, { ...o, w0: 0.85, w1: 0.85, lenAxis: 0, tint: [1.05, 1.05, 1.1] }));
    const fg = new THREE.ConeGeometry(0.04, 0.22, LOD ? 3 : 5); fg.rotateX(Math.PI / 2); fg.translate(s * 0.42, 0.2, 0.95);
    parts.push(piece(fg, { ...o, w0: 1, w1: 1, lenAxis: 0, tint: [1.45, 0.85, 0.7] }));
    const mg = new THREE.ConeGeometry(0.034, 0.21, LOD ? 3 : 5); mg.rotateX(Math.PI / 2); mg.translate(s * 0.5, 0.18, 0.95);
    parts.push(piece(mg, { ...o, type: 3, w0: 1, w1: 1, lenAxis: 0, tint: [1.45, 0.85, 0.7] }));
  }
  return mergeGeometries(parts);
}

function hermitGeo() {
  const parts = [];
  // spiral shell: a run of growing balls along a rising helix, banded cream/brown, aperture facing forward-down
  const N = 7;
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1), r = 0.15 - 0.11 * t, ang = t * 7.0, hr = 0.12 * (1 - t) + 0.02;
    const c = V(Math.cos(ang) * hr, 0.17 + t * 0.34, -0.1 + Math.sin(ang) * hr * 0.8 - t * 0.1);
    const g = new THREE.IcosahedronGeometry(r, LOD ? 0 : 1); g.scale(1, 0.95, 1); g.translate(c.x, c.y, c.z);
    const pg = piece(g, { lenAxis: 0, tint: [1, 1, 1] }); const cc = pg.attributes.color, pos = pg.attributes.position;
    for (let k = 0; k < pos.count; k++) { const b = Math.sin((pos.getY(k) - c.y) * 40 + i * 2) > 0.2 ? 0.55 : 1.15; cc.setXYZ(k, b, b * 0.97, b * 0.92); }
    parts.push(pg);
  }
  const ap = new THREE.IcosahedronGeometry(0.1, LOD ? 0 : 1); ap.scale(1, 0.85, 1.15); ap.translate(0, 0.15, 0.0);
  parts.push(piece(ap, { lenAxis: 0, tint: [1.15, 1.1, 1.0] }));
  // body peeking out: soft red-orange
  const body = new THREE.IcosahedronGeometry(0.07, LOD ? 0 : 1); body.scale(1, 0.9, 1.4); body.translate(0, 0.1, 0.17);
  parts.push(piece(body, { lenAxis: 0, tint: [1.0, 0.55, 0.35] }));
  for (const s of [-1, 1]) {
    parts.push(seg(V(s * 0.04, 0.12, 0.22), V(s * 0.05, 0.19, 0.27), 0.01, 0.008, { lenAxis: 0, tint: [1, 0.7, 0.5] }), ball(V(s * 0.05, 0.2, 0.275), 0.015, { tint: [0.03, 0.03, 0.03] }));
    const ant = seg(V(s * 0.03, 0.15, 0.27), V(s * 0.1, 0.17, 0.4), 0.005, 0.002, { type: 2, side: s, w0: 0.5, w1: 1, tint: [1, 0.4, 0.3] }); parts.push(ant);
    // big claw + small claw
    for (const [k, big] of [[0, true], [1, false]]) {
      const o = { type: 2, side: s, tint: [1.0, 0.55, 0.4] };
      const a = V(s * 0.06, 0.1, 0.22), e = V(s * (0.14 + k * 0.03), 0.09, 0.32 + k * 0.03), p = V(s * (0.12 + k * 0.05), 0.08, 0.38 + k * 0.05);
      parts.push(seg(a, e, 0.02, 0.018, { ...o, w0: 0, w1: 0.5 }), seg(e, p, 0.018, 0.02, { ...o, w0: 0.5, w1: 0.8 }));
      const pg = new THREE.IcosahedronGeometry(big ? 0.05 : 0.036, 0); pg.scale(0.9, 0.7, 1.2); pg.translate(p.x, p.y, p.z + 0.04);
      parts.push(piece(pg, { ...o, w0: 1, w1: 1, lenAxis: 0, tint: [1.2, 0.6, 0.45] }));
    }
    for (let l = 0; l < 3; l++) {   // walking legs
      const z = 0.17 - l * 0.045, o = { type: 1, ph: (l % 2) * Math.PI + (s > 0 ? 0 : Math.PI), side: s, tint: [1.0, 0.6, 0.45], tip: [1.2, 1.0, 0.9] };
      const a = V(s * 0.06, 0.09, z), k = V(s * 0.17, 0.17, z - 0.01), tp = V(s * 0.24, 0.0, z - 0.04 - l * 0.02);
      parts.push(seg(a, k, 0.014, 0.012, { ...o, w0: 0, w1: 0.45 }), seg(k, tp, 0.012, 0.006, { ...o, w0: 0.45, w1: 1 }), ball(k, 0.016, { ...o, w0: 0.45, w1: 0.45, lenAxis: 0 }));
    }
  }
  return mergeGeometries(parts);
}

// ------------------------------------------------------------ material (shared shader for both kinds)
const T = { value: 0 };
function crabMaterial(hermit) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.05, side: THREE.DoubleSide });
  patchMaterial(m, { caustic: true });
  const prev = m.onBeforeCompile, base = m.customProgramCacheKey;
  m.onBeforeCompile = (sh, r) => {
    prev(sh, r); sh.uniforms.uCT = T;
    sh.vertexShader = 'uniform float uCT;\nattribute vec4 aJ;\nattribute vec4 aW;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      float cTy = aJ.x, cW = aJ.w;
      if (cTy > 0.5 && cTy < 1.5) {                                   // walking leg: swing along travel axis, lift on the return stroke
        float ph = aW.x + aJ.y;
        float sw = sin(ph), lift = max(0.0, cos(ph));
        float walk = aW.y;
        ${hermit ? 'transformed.z += sw * 0.09 * cW * walk; ' : 'transformed.x += sw * 0.17 * cW * walk * aW.w; '}
        transformed.y += lift * 0.11 * cW * walk * (0.4 + cW);
        transformed.y += sin(uCT * 14.0 + aJ.y * 3.0 + aW.x) * 0.004 * (1.0 - walk) * cW;   // idle twitch
      } else if (cTy > 1.5) {                                          // claw / antenna: raised and waved
        float up = aW.z * (cW * cW);
        ${hermit ? 'transformed.y += up * 0.07; transformed.x += aJ.z * up * 0.03 * sin(uCT * 5.0 + aW.x);' : 'transformed.y += up * 0.42; transformed.z -= up * 0.1 * cW; transformed.x -= aJ.z * up * 0.13 * cW + aJ.z * up * 0.03 * sin(uCT * 6.0 + aW.x * 2.0);'}
        ${hermit ? '' : 'if (cTy > 2.5) transformed.y += aW.z * 0.07 * (0.5 + 0.5 * sin(uCT * 7.0 + aW.x)) * cW;'}
      }`);
  };
  m.customProgramCacheKey = () => base() + (hermit ? ':crab-h' : ':crab-c');
  return m;
}

const PAL_CRAB = ['#a8864a', '#2f8f86', '#2a6fa8', '#b8452a', '#8a4a2a', '#4a5a7a', '#3f7a4a', '#c86a3a'].map((h) => new THREE.Color(h));
const PAL_HERM = ['#e8d0a0', '#d8a878', '#e0c0a0', '#c88a5a'].map((h) => new THREE.Color(h));

// ------------------------------------------------------------ manager
export class Crabs {
  constructor(ctx) {
    this.ctx = ctx;
    const tier = ctx.quality.tierName;
    this.cap = { phone: 40, pc: 120, plus: 250 }[tier] || 120;
    this.group = new THREE.Group(); this.group.name = 'crabs';
    this.n = 0; this.homes = new Set(); this.sites = 0;
    const cap = this.cap, hcap = Math.max(6, Math.round(cap * 0.2));
    this.kinds = [
      this.makeKind(crabGeo(), (LOD = 1, crabGeo()), crabMaterial(false), cap - hcap, false),
      this.makeKind(hermitGeo(), hermitGeo(), crabMaterial(true), hcap, true)
    ];
    LOD = 0;
    this.maxDist = Math.sqrt(Math.log(50)) / CONFIG.fogBelowDensity * ({ phone: 0.8, pc: 1, plus: 1.05 }[tier] || 1);
    this.lodBias = { phone: 1.6, pc: 1, plus: 0.7 }[tier] || 1;
    this.rnd = mulberry(8123);
    this.acc = 0; this.t = 0; this.pos = new THREE.Vector3();
  }

  makeKind(geo, geoF, mat, cap, hermit) {
    // two LODs: each is its own mesh, refilled every frame with the crabs that are in view at that distance
    const mk = (g) => {
      const aW = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); aW.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('aW', aW);
      const im = new THREE.InstancedMesh(g, mat, cap);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
      im.count = 0; im.visible = false; im.frustumCulled = false; im.castShadow = false; im.receiveShadow = true;
      this.group.add(im); return im;
    };
    const im = mk(geo), imF = mk(geoF), aW = im.geometry.attributes.aW;
    const k = { im, imF, arr: new Float32Array(cap * 16), awm: new Float32Array(cap * 4), col: new Float32Array(cap * 3), cap, hermit, aW, n: 0, x: new Float32Array(cap), z: new Float32Array(cap), hx: new Float32Array(cap), hz: new Float32Array(cap), yaw: new Float32Array(cap), head: new Float32Array(cap), sc: new Float32Array(cap), st: new Uint8Array(cap), tm: new Float32Array(cap), spd: new Float32Array(cap), dir: new Float32Array(cap), claw: new Float32Array(cap), bur: new Float32Array(cap), burT: new Float32Array(cap), ph: new Float32Array(cap), walk: new Float32Array(cap), ny: new Float32Array(cap), nx: new Float32Array(cap), nz: new Float32Array(cap), gy: new Float32Array(cap), dirty: new Uint8Array(cap), legs: [] };
    return k;
  }

  // add crabs round the footings of a SeaLife site
  addSite(site, share) {
    const rnd = this.rnd, seabed = this.ctx.seabed;
    for (const k of this.kinds) {
      const want = Math.min(k.cap - k.n, Math.round(k.cap * share * (k.hermit ? 1 : 1)));
      for (let c = 0; c < want; c++) {
        const l = site.legs[Math.floor(rnd() * site.legs.length)], a = rnd() * 6.283, r = 3.2 + Math.pow(rnd(), 1.3) * (k.hermit ? 11 : 16);
        const x = site.x + l[0] + Math.cos(a) * r, z = site.z + l[1] + Math.sin(a) * r;
        this.place(k, x, z, rnd);
        k.legs.push(site);
      }
    }
  }

  place(k, x, z, rnd = Math.random, idx = -1) {
    const i = idx >= 0 ? idx : k.n++;
    k.x[i] = x; k.z[i] = z; k.hx[i] = x; k.hz[i] = z;
    k.head[i] = rnd() * 6.283; k.yaw[i] = k.head[i];
    k.sc[i] = k.hermit ? 0.14 + rnd() * 0.1 : 0.2 + Math.pow(rnd(), 1.6) * 0.3;
    k.st[i] = 0; k.tm[i] = rnd() * 4; k.spd[i] = 0; k.dir[i] = rnd() < 0.5 ? 1 : -1; k.claw[i] = 0; k.bur[i] = 0; k.ph[i] = rnd() * 6.283; k.walk[i] = 0;
    k.nx[i] = 0; k.ny[i] = 1; k.nz[i] = 0; k.dirty[i] = 1;
    const pal = k.hermit ? PAL_HERM : PAL_CRAB;
    const c = pal[Math.floor(rnd() * pal.length)];
    const cc = c.clone().offsetHSL((rnd() - 0.5) * 0.03, (rnd() - 0.5) * 0.12, (rnd() - 0.5) * 0.1);
    k.col[i * 3] = cc.r; k.col[i * 3 + 1] = cc.g; k.col[i * 3 + 2] = cc.b;
    k.gy[i] = this.ctx.seabed.heightAt(x, z);
    return i;
  }

  // debug: move `n` crabs (and a hermit or two) onto the seabed in front of the camera
  spawnNear(n = 6, dist = 4) {
    const cam = this.ctx.camera, d = new THREE.Vector3(); cam.getWorldDirection(d);
    const k = this.kinds[0], h = this.kinds[1];
    for (let j = 0; j < n; j++) {
      const i = j % Math.max(1, k.n); if (!k.n) break;
      const a = (j / n - 0.5) * 1.3, c = Math.cos(a), s = Math.sin(a);
      const x = cam.position.x + (d.x * c - d.z * s) * (dist + (j % 3)), z = cam.position.z + (d.x * s + d.z * c) * (dist + (j % 3));
      this.place(k, x, z, this.rnd, i); k.hx[i] = x; k.hz[i] = z;
    }
    for (let j = 0; j < Math.min(3, h.n); j++) { const x = cam.position.x + d.x * (dist - 0.5) + j * 0.7 - 0.7, z = cam.position.z + d.z * (dist - 0.5) + (j - 1) * 0.5; this.place(h, x, z, this.rnd, j); h.hx[j] = x; h.hz[j] = z; }
  }

  update(dt, t, camera) {
    T.value = t; this.t = t;
    // adopt new reef sites as SeaLife builds them (wellheads appear when the camera comes near)
    this.acc += dt;
    const sl = this.ctx.sealife;
    if (sl && this.acc > 1.2) {
      this.acc = 0;
      for (const s of sl.sites) if (!this.homes.has(s.key)) {
        this.homes.add(s.key);
        const st = s.site, share = st.kind === 'jacket' ? (st.scale >= 1 ? 0.5 : 0.28) : 0.05;
        this.addSite(st, share);
      }
    }
    const under = this.ctx.underwater.active;   // the sea is opaque from above
    this.snd = (this.snd ?? 4) - dt;
    const cx = camera.position.x, cz = camera.position.z, R2 = 70 * 70;
    camera.updateMatrixWorld();
    _pv.multiplyMatrices(camera.projectionMatrix, _inv.copy(camera.matrixWorld).invert()); _fr.setFromProjectionMatrix(_pv);
    const pl = _fr.planes, K = 540 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), maxD = this.maxDist, bias = this.lodBias;
    for (const k of this.kinds) {
      const vis = under && k.n > 0;
      if (!vis) { k.im.visible = k.imF.visible = false; continue; }
      const arr = k.arr, aw = k.awm;
      let nN = 0, nF = 0;
      const mN = k.im.instanceMatrix.array, mF = k.imF.instanceMatrix.array, cN = k.im.instanceColor.array, cF = k.imF.instanceColor.array, wN = k.aW.array, wF = k.imF.geometry.attributes.aW.array;
      for (let i = 0; i < k.n; i++) {
        const dx = k.x[i] - cx, dz = k.z[i] - cz;
        if (dx * dx + dz * dz <= R2) {
          this.step(k, i, Math.min(dt, 0.1), arr, aw);
          if (this.snd < 0 && k.st[i] === 1 && dx * dx + dz * dz < 64 && this.ctx.underwater.active) {   // quiet scuttle from a walking crab close by
            this.snd = 6 + Math.random() * 9;
            this.pos.set(k.x[i], k.gy[i] + 0.1, k.z[i]); this.ctx.events.emit('sound', { id: 'crab_scuttle', at: this.pos.clone(), vol: 0.35 });
          }
        }
        const o = i * 16;
        if (arr[o + 15] === 0) continue;     // never stepped yet
        const sc = k.sc[i], x = arr[o + 12], y = arr[o + 13], z = arr[o + 14], rad = sc * 0.95;
        const jx = x - camera.position.x, jy = y - camera.position.y, jz = z - camera.position.z, d = Math.sqrt(jx * jx + jy * jy + jz * jz);
        if (d - rad > maxD) continue;
        let seen = true;
        for (let q = 0; q < 6; q++) { const p = pl[q]; if (p.normal.x * x + p.normal.y * y + p.normal.z * z + p.constant < -rad) { seen = false; break; } }
        if (!seen) continue;
        const px = sc * K / Math.max(0.3, d) / bias;
        if (px < 1.5) continue;
        if (px > 40) { mN.set(arr.subarray(o, o + 16), nN * 16); cN.set(k.col.subarray(i * 3, i * 3 + 3), nN * 3); wN.set(aw.subarray(i * 4, i * 4 + 4), nN * 4); nN++; }
        else { mF.set(arr.subarray(o, o + 16), nF * 16); cF.set(k.col.subarray(i * 3, i * 3 + 3), nF * 3); wF.set(aw.subarray(i * 4, i * 4 + 4), nF * 4); nF++; }
      }
      for (const [m, c] of [[k.im, nN], [k.imF, nF]]) {
        m.count = c; m.visible = c > 0;
        if (!c) continue;
        for (const at of [m.instanceMatrix, m.instanceColor, m.geometry.attributes.aW]) { at.clearUpdateRanges(); at.addUpdateRange(0, c * at.itemSize); at.needsUpdate = true; }
      }
    }
  }

  step(k, i, dt, arr, aw) {
    const sc = k.sc[i], rnd = Math.random;
    k.tm[i] -= dt;
    const st = k.st[i];
    if (k.tm[i] <= 0) {            // pick the next behaviour
      const r = rnd();
      if (st === 3) { k.st[i] = 4; k.tm[i] = 1.2; }
      else if (st === 4) { k.st[i] = 0; k.tm[i] = 1 + rnd() * 3; }
      else if (r < 0.5) { k.st[i] = 1; k.tm[i] = 1.5 + rnd() * 4; k.spd[i] = sc * (k.hermit ? 0.8 : 1.6) * (0.6 + rnd() * 0.8); k.dir[i] = rnd() < 0.5 ? 1 : -1; k.head[i] += (rnd() - 0.5) * 1.4;
        const hx = k.hx[i] - k.x[i], hz = k.hz[i] - k.z[i];
        if (hx * hx + hz * hz > 144) k.head[i] = Math.atan2(hx, hz) + (k.hermit ? 0 : (k.dir[i] > 0 ? 1.5708 : -1.5708)) * 0; }
      else if (r < 0.68 && !k.hermit) { k.st[i] = 2; k.tm[i] = 2 + rnd() * 2.5; }
      else if (r < 0.8) { k.st[i] = 3; k.tm[i] = 6 + rnd() * 10; }
      else { k.st[i] = 0; k.tm[i] = 0.8 + rnd() * 3; }
    }
    const s2 = k.st[i];
    let walkT = 0;
    if (s2 === 1) {
      walkT = 1;
      // body faces head; a blue crab travels sideways (heading +/- 90 deg from the way it faces), a hermit forward
      const th = k.head[i], tv = k.hermit ? th : th + k.dir[i] * 1.5708;
      const vx = Math.sin(tv) * k.spd[i], vz = Math.cos(tv) * k.spd[i];
      const nx = k.x[i] + vx * dt, nz = k.z[i] + vz * dt;
      // stay out of the jacket footings
      let blocked = false;
      const lg = k.legs[i]; if (lg) for (const q of lg.legs) { const ddx = nx - lg.x - q[0], ddz = nz - lg.z - q[1]; if (ddx * ddx + ddz * ddz < 7) { blocked = true; break; } }
      if (blocked) { k.dir[i] = -k.dir[i]; k.head[i] += 0.8; } else { k.x[i] = nx; k.z[i] = nz; k.gy[i] = this.ctx.seabed.heightAt(nx, nz); k.dirty[i] = 1; }
      k.ph[i] += k.spd[i] / sc * dt * 4.2; k.dir[i] = k.dir[i];
      k.yaw[i] += (th - k.yaw[i]) * Math.min(1, dt * 3);
    } else k.yaw[i] += (k.head[i] - k.yaw[i]) * Math.min(1, dt * 2);
    k.walk[i] += (walkT - k.walk[i]) * Math.min(1, dt * 6);
    const clawT = (s2 === 2) ? 1 : (s2 === 0 && k.hermit ? 0 : 0);
    k.claw[i] += (clawT - k.claw[i]) * Math.min(1, dt * 4);
    const burT = (s2 === 3 || s2 === 4) ? (s2 === 3 ? 1 : 0) : 0;
    k.bur[i] += (burT - k.bur[i]) * Math.min(1, dt * 1.6);
    // slope from two extra samples when the position moved
    if (k.dirty[i]) {
      const sd = this.ctx.seabed, x = k.x[i], z = k.z[i];
      const hx = sd.heightAt(x + 0.3, z) - k.gy[i], hz = sd.heightAt(x, z + 0.3) - k.gy[i];
      const il = 1 / Math.hypot(hx / 0.3, 1, hz / 0.3); k.nx[i] = -hx / 0.3 * il; k.ny[i] = il; k.nz[i] = -hz / 0.3 * il; k.dirty[i] = 0;
    }
    // basis: right = up x fwd, fwd = right x up
    const ux = k.nx[i], uy = k.ny[i], uz = k.nz[i], fy = k.yaw[i], fx0 = Math.sin(fy), fz0 = Math.cos(fy);
    let rx = uy * fz0, ry = uz * fx0 - ux * fz0, rz = -uy * fx0;
    const rl = 1 / Math.hypot(rx, ry, rz); rx *= rl; ry *= rl; rz *= rl;
    const fx = ry * uz - rz * uy, fyy = rz * ux - rx * uz, fz = rx * uy - ry * ux;
    const sink = k.bur[i] * 0.42 * sc, o = i * 16;
    arr[o] = rx * sc; arr[o + 1] = ry * sc; arr[o + 2] = rz * sc; arr[o + 3] = 0;
    arr[o + 4] = ux * sc; arr[o + 5] = uy * sc; arr[o + 6] = uz * sc; arr[o + 7] = 0;
    arr[o + 8] = fx * sc; arr[o + 9] = fyy * sc; arr[o + 10] = fz * sc; arr[o + 11] = 0;
    arr[o + 12] = k.x[i] - ux * sink; arr[o + 13] = k.gy[i] + 0.01 - uy * sink; arr[o + 14] = k.z[i] - uz * sink; arr[o + 15] = 1;
    const a = i * 4; aw[a] = k.ph[i]; aw[a + 1] = k.walk[i]; aw[a + 2] = k.claw[i] * (0.65 + 0.35 * Math.sin(this.t * 2.2 + i)); aw[a + 3] = k.dir[i];
  }
}

export function setupCrabs(ctx) {
  const c = new Crabs(ctx);
  ctx.scene.add(c.group);
  return c;
}
