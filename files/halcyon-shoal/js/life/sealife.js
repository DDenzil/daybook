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
const orient = (from, to, pos) => new THREE.Matrix4().compose(pos, new THREE.Quaternion().setFromUnitVectors(from, to.clone().normalize()), new THREE.Vector3(1, 1, 1));

// recursive branching: depth-first list of tapered tubes
function branching(rnd, o) {
  const parts = [];
  const grow = (base, dir, len, rad, depth) => {
    const tube = new THREE.CylinderGeometry(rad * 0.62, rad, len, 5, 1, true);
    tube.translate(0, len / 2, 0);
    const m = orient(UP, dir, base);
    const top = base.clone().addScaledVector(dir, len);
    const k = Math.min(1, top.y / o.h);
    parts.push(part(tube, { matrix: m, tint: o.base, tip: o.tip, h: Math.max(0.01, 1) }));   // tip tint by absolute height (below)
    if (depth > 0) {
      const n = depth === o.depth ? o.trunkKids : 2 + (rnd() < 0.5 ? 1 : 0);
      for (let i = 0; i < n; i++) {
        const d = dir.clone().add(new THREE.Vector3((rnd() - 0.5) * o.spread, (rnd() - 0.3) * o.spread * 0.4 + o.lift, (rnd() - 0.5) * o.spread)).normalize();
        grow(top, d, len * (0.62 + rnd() * 0.18), rad * 0.66, depth - 1);
      }
    } else {   // rounded polyp tip
      const cap = new THREE.IcosahedronGeometry(rad * 0.7, 0); cap.translate(top.x, top.y, top.z);
      parts.push(part(cap, { tint: o.tip }));
    }
    void k;
  };
  grow(new THREE.Vector3(0, -0.02, 0), UP.clone(), o.len, o.rad, o.depth);
  return mergeGeometries(parts);
}

function boulderGeo(rnd, ridges, detail = 4) {
  let g = new THREE.IcosahedronGeometry(0.5, detail);
  g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g, 1e-4);
  const p = g.attributes.position, col = new Float32Array(p.count * 3), v = new THREE.Vector3();
  const ph = rnd() * 6;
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

function starGeo(rnd) {
  const A = 40, R = 7;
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
  void rnd;
  return g.toNonIndexed();
}

function urchinGeo(rnd) {
  const body = new THREE.IcosahedronGeometry(0.3, 2);
  const parts = [part(body, { tint: [0.55, 0.5, 0.55] })];
  const dirs = new THREE.IcosahedronGeometry(1, 2).attributes.position, seen = new Set(), v = new THREE.Vector3();
  for (let i = 0; i < dirs.count; i++) {
    v.fromBufferAttribute(dirs, i).normalize();
    if (v.y < -0.35) continue;
    const key = v.toArray().map((x) => x.toFixed(3)).join(); if (seen.has(key)) continue; seen.add(key);
    const len = 0.5 + rnd() * 0.35;
    const cone = new THREE.ConeGeometry(0.028, len, 4, 1, true); cone.translate(0, len / 2, 0);
    parts.push(part(cone, { matrix: orient(UP, v.clone(), v.clone().multiplyScalar(0.27)), tint: [0.7, 0.65, 0.7], tip: [1.25, 1.2, 1.25], h: 1 }));
  }
  return mergeGeometries(parts);
}

function anemoneGeo(rnd) {
  const parts = [];
  const col = new THREE.CylinderGeometry(0.065, 0.09, 0.15, 10, 1, true); col.translate(0, 0.075, 0);
  parts.push(part(col, { tint: [0.55, 0.5, 0.5] }));
  const disc = new THREE.CylinderGeometry(0.17, 0.07, 0.04, 12); disc.translate(0, 0.16, 0);
  parts.push(part(disc, { tint: [0.7, 0.65, 0.65] }));
  const rings = [[0.04, 8, 0.12], [0.09, 15, 0.25], [0.14, 22, 0.4]];
  for (const [rr, n, lean] of rings) for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2 + rnd() * 0.2, len = 0.26 + rnd() * 0.08;
    const t = new THREE.CylinderGeometry(0.005, 0.02, len, 4, 4, true); t.translate(0, len / 2, 0);
    const bend = new THREE.Vector3(Math.cos(a) * (lean + rnd() * 0.2), 1, Math.sin(a) * (lean + rnd() * 0.2));
    const pp = t.attributes.position;
    for (let k = 0; k < pp.count; k++) { const y = pp.getY(k) / len; pp.setX(k, pp.getX(k) + y * y * len * 0.25 * Math.cos(a)); pp.setZ(k, pp.getZ(k) + y * y * len * 0.25 * Math.sin(a)); }
    const tip = new THREE.IcosahedronGeometry(0.014, 0); tip.translate(0, len, 0);
    const m = orient(UP, bend, new THREE.Vector3(Math.cos(a) * rr, 0.17, Math.sin(a) * rr));
    parts.push(part(t, { matrix: m, tint: [0.62, 0.62, 0.62], tip: [1.0, 1.0, 1.0], h: len }));
    parts.push(part(tip, { matrix: m, tint: [1.25, 1.2, 1.1] }));
  }
  return mergeGeometries(parts);
}

function spongeGeo(rnd) {
  const parts = [];
  const n = 5;
  for (let i = 0; i < n; i++) {
    const a = i / n * 6.28 + rnd(), r = i === 0 ? 0 : 0.12 + rnd() * 0.06, h = 0.4 + rnd() * 0.5, w = 0.045 + rnd() * 0.03;
    const tube = new THREE.CylinderGeometry(w * 1.0, w * 1.35, h, 9, 1, true); tube.translate(Math.cos(a) * r, h / 2 - 0.02, Math.sin(a) * r);
    const lean = new THREE.Vector3((rnd() - 0.5) * 0.3, 1, (rnd() - 0.5) * 0.3);
    parts.push(part(tube, { matrix: orient(UP, lean, new THREE.Vector3()), tint: [0.78, 0.78, 0.78], tip: [1.05, 1.05, 1.05], h: 0.7 }));
    const inner = new THREE.CylinderGeometry(w * 0.7, w * 0.7, h * 0.9, 9, 1, true); inner.scale(1, 1, 1); inner.translate(Math.cos(a) * r, h * 0.55 - 0.02, Math.sin(a) * r);
    parts.push(part(inner, { matrix: orient(UP, lean, new THREE.Vector3()), tint: [0.4, 0.4, 0.4] }));
  }
  return mergeGeometries(parts);
}

function fishGeo() {
  // head toward +z, length 1: lens-shaped body, forked tail, dorsal and pectoral fin, stripe bands
  const parts = [];
  const body = new THREE.SphereGeometry(0.5, 12, 8); body.scale(0.17, 0.3, 0.5); body.translate(0, 0, 0.02);
  const bp = body.attributes.position, bc = new Float32Array(bp.count * 3);
  for (let i = 0; i < bp.count; i++) {
    const z = bp.getZ(i), band = Math.abs(Math.sin(z * 9 + 0.4)) > 0.86 ? 0.35 : 1, belly = bp.getY(i) < -0.05 ? 1.2 : 1;
    const v = band * belly;
    bc[i * 3] = v; bc[i * 3 + 1] = v; bc[i * 3 + 2] = v;
  }
  body.setAttribute('color', new THREE.BufferAttribute(bc, 3));
  body.deleteAttribute('uv');
  parts.push(body.toNonIndexed());
  const tail = new THREE.BufferGeometry();
  tail.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.38, 0, 0.26, -0.78, 0, 0, -0.62, 0, 0, -0.38, 0, 0, -0.62, 0, -0.26, -0.78], 3));
  tail.computeVertexNormals();
  const tailD = tail.clone(); // two-sided: add reversed copy
  const tp = tailD.attributes.position.array; const rev = new Float32Array(tp.length);
  for (let i = 0; i < tp.length; i += 9) { rev.set(tp.slice(i + 3, i + 6), i); rev.set(tp.slice(i, i + 3), i + 3); rev.set(tp.slice(i + 6, i + 9), i + 6); }
  const tailR = new THREE.BufferGeometry(); tailR.setAttribute('position', new THREE.BufferAttribute(rev, 3)); tailR.computeVertexNormals();
  parts.push(part(tail, { tint: [0.9, 0.9, 0.9] }), part(tailR, { tint: [0.9, 0.9, 0.9] }));
  const dorsal = new THREE.BufferGeometry();
  dorsal.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.28, 0.2, 0, 0.5, -0.12, 0, 0.26, -0.2, 0, 0.26, -0.2, 0, 0.5, -0.12, 0, 0.28, 0.2], 3));
  dorsal.computeVertexNormals();
  parts.push(part(dorsal, { tint: [0.95, 0.95, 0.95] }));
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
  fish: hex(['#ff8a1a', '#ffd23a', '#3a8aff', '#ffffff', '#ff5a8a', '#58e0c8', '#ffb060'])
};

// ---------------------------------------------------------------- the manager
const TYPES = {
  hard:   { sw: null,                                  sc: [0.7, 1.5], surf: 1.0, sea: 1.0, pal: 'hard' },
  soft:   { sw: { amp: 0.08, freq: 1.5, height: 1.0 }, sc: [0.6, 1.3],  surf: 0.8, sea: 0.5, pal: 'soft' },
  brain:  { sw: null,                                  sc: [0.45, 1.1], surf: 0.5, sea: 1.1, pal: 'brain' },
  fan:    { sw: { amp: 0.07, freq: 1.2, height: 1.0, tipOnly: 1.4 }, sc: [0.7, 1.5], surf: 1.0, sea: 0.6, pal: 'fan' },
  star:   { sw: null,                                  sc: [0.14, 0.27], surf: 0.25, sea: 1.2, pal: 'star' },
  urchin: { sw: null,                                  sc: [0.12, 0.26], surf: 0.25, sea: 1.2, pal: 'urchin' },
  anem:   { sw: { amp: 0.06, freq: 1.7, height: 0.5, tipOnly: 1.1 }, sc: [0.9, 1.7], surf: 0.7, sea: 0.5, pal: 'anem' },
  sponge: { sw: null,                                  sc: [0.5, 1.0],  surf: 0.7, sea: 0.6, pal: 'sponge' }
};

export class SeaLife {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group(); this.group.name = 'sealife';
    this.sites = [];
    this.keys = new Set();
    this.tier = ctx.quality.tierName;
    this.mult = { phone: 0.45, pc: 1, plus: 1.5 }[this.tier] || 1;
    this.t = 0;
    this.lastCheck = -9;
    this.building = false;
    this.makeAssets();
  }

  makeAssets() {
    const rnd = mulberry(4242);
    const G = {
      hard: [branching(rnd, { len: 0.28, rad: 0.065, depth: 3, trunkKids: 3, spread: 1.2, lift: 0.25, base: [0.85, 0.85, 0.85], tip: [1.15, 1.12, 1.0], h: 1 }),
             branching(rnd, { len: 0.22, rad: 0.05, depth: 3, trunkKids: 4, spread: 1.6, lift: 0.05, base: [0.8, 0.8, 0.8], tip: [1.2, 1.2, 1.1], h: 1 })],
      soft: [branching(rnd, { len: 0.34, rad: 0.032, depth: 3, trunkKids: 2, spread: 0.9, lift: 0.3, base: [0.7, 0.7, 0.7], tip: [1.25, 1.25, 1.2], h: 1 })],
      brain: [boulderGeo(rnd, true, this.tier === 'phone' ? 9 : 14), boulderGeo(rnd, false, 8)],
      star: [starGeo(rnd)],
      urchin: [urchinGeo(rnd)],
      anem: [anemoneGeo(rnd)],
      sponge: [spongeGeo(rnd)],
      fan: [(() => { const g = new THREE.PlaneGeometry(1, 1, 6, 6); g.translate(0, 0.5, 0); return g; })()]
    };
    this.geos = G; this.fishG = fishGeo();
    const fanTex = fanTexture();
    this.mats = {};
    for (const [k, t] of Object.entries(TYPES)) {
      let m = k === 'fan'
        ? new THREE.MeshStandardMaterial({ map: fanTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.7, vertexColors: false })
        : stdMat(k === 'sponge' ? { side: THREE.DoubleSide, roughness: 0.9 } : k === 'urchin' ? { roughness: 0.5 } : k === 'star' ? { roughness: 0.65 } : k === 'anem' ? { side: THREE.DoubleSide, roughness: 0.55 } : {});
      if (t.sw) sway(m, k, t.sw); else { patchMaterial(m, { caustic: true }); const kk = m.customProgramCacheKey; m.customProgramCacheKey = () => kk() + ':sl-' + k; }
      this.mats[k] = m;
    }
    // fish: elliptical orbit round the instance anchor, yaw along the tangent, tail wag, all in the vertex shader
    const fm = stdMat({ roughness: 0.5, side: THREE.DoubleSide });
    patchMaterial(fm, { caustic: true });
    const prev = fm.onBeforeCompile, base = fm.customProgramCacheKey;
    fm.onBeforeCompile = (sh, r) => {
      prev(sh, r);
      sh.uniforms.uSwT = this_time;
      sh.vertexShader = 'uniform float uSwT;\nattribute vec4 aOrb;\n' + sh.vertexShader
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
          transformed = fRot * transformed + fOff;`);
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
    const nSea = N(site.kind === 'jacket' ? 2600 : 700);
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
      const nJ = N(site.kind === 'jacket' ? 900 : 0);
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
        if ((type === 'star' || type === 'urchin') && nrm.y < 0.3) continue;
        add(type, hit.point, nrm.clone(), 1.35);
        i++;
        const ex = type === 'star' || type === 'urchin' ? 0 : 1 + Math.floor(rnd() * 4);   // a cluster: re-cast beside the first hit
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
    // 4. reef fish orbit coral clusters near the legs
    const fish = [];
    const nF = N(site.kind === 'jacket' ? 54 : 18);
    const nClusters = Math.max(2, Math.round(nF / 9));
    for (let c = 0; c < nClusters; c++) {
      const l = pick(legs), a = rnd() * 6.283, r = 7 + rnd() * 9;
      const x = site.x + l[0] + Math.cos(a) * r, z = site.z + l[1] + Math.sin(a) * r;
      const y = seabed.heightAt(x, z) + 1.2 + rnd() * 3.5;
      fishAnchors.push([x, y, z]);
    }
    for (let i = 0; i < nF; i++) {
      const an = fishAnchors[i % fishAnchors.length], sc = 0.14 + rnd() * 0.15;
      const rad = 1.2 + rnd() * 2.0;
      fish.push({ p: an, sc, orb: [rad / sc, (0.3 + rnd() * 0.4) * (rnd() < 0.5 ? -1 : 1), rnd() * 6.283, (rnd() - 0.5) * 2.2 / sc], c: pick(PAL.fish).clone().offsetHSL(0, 0, (rnd() - 0.5) * 0.1) });
    }

    // build instanced meshes
    const grp = new THREE.Group(); grp.name = 'sealife-site';
    const meshes = [];
    const mkInst = (geo, mat, list, extra) => {
      if (!list.length) return null;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((o, i) => { im.setMatrixAt(i, o.m); im.setColorAt(i, o.c); });
      im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true;
      im.castShadow = false; im.receiveShadow = true;
      if (extra) extra(im);
      im.computeBoundingSphere(); im.boundingSphere.radius += 6;
      grp.add(im); meshes.push(im); return im;
    };
    for (const [k, list] of Object.entries(inst)) {
      if (!list.length) continue;
      const variants = this.geos[k];
      variants.forEach((geo, vi) => mkInst(geo, this.mats[k], list.filter((o) => o.v % variants.length === vi)));
    }
    if (fish.length) {
      const g = this.fishG.clone();
      const orb = new Float32Array(fish.length * 4);
      fish.forEach((f, i) => orb.set(f.orb, i * 4));
      g.setAttribute('aOrb', new THREE.InstancedBufferAttribute(orb, 4));
      const list = fish.map((f) => ({ m: new THREE.Matrix4().compose(new THREE.Vector3(...f.p), new THREE.Quaternion(), new THREE.Vector3(f.sc, f.sc, f.sc)), c: f.c }));
      const im = mkInst(g, this.mats.fish, list);
      im.boundingSphere.radius += 8;
    }
    const centre = new THREE.Vector3(site.x, -20, site.z);
    grp.visible = false;
    return { group: grp, centre, site, meshes, radius: site.kind === 'jacket' ? 220 : 130 };
  }

  update(dt, t, camera) {
    this_time.value = t;
    const c = camera.position;
    for (const s of this.sites) s.group.visible = Math.hypot(c.x - s.centre.x, c.z - s.centre.z) < s.radius;
  }

  // how many draw calls are in play for the sites currently shown
  stats() { let n = 0; for (const s of this.sites) if (s.group.visible) n += s.meshes.length; return n; }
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
      sl.addSite({ x: cx, z: cz, kind: 'jacket', legs, meshes, scale: i === 0 ? 1 : 0.6 });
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
        if (Math.hypot(camera.position.x - w.x, camera.position.z - w.z) < 260) sl.addSite({ x: w.x, z: w.z, kind: 'wh', legs: [[-13, -13], [13, -13], [13, 13], [-13, 13]], scale: 0.8 });
      }
    }
    sl.update(dt, t, camera);
  };
  return sl;
}
