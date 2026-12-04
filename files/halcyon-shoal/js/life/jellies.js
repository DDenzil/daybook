// Jellyfish: moon jelly, blue blubber, box jelly, compass jelly, Portuguese man o' war (at the surface) and comb jellies.
// One merged geometry per species and one InstancedMesh per species for the whole field. Translucent standard material with
// a fresnel rim, subsurface-ish self-light and night bioluminescence (comb rows shimmer through the rainbow). The bell
// pulse (squeeze/relax), the lag of tentacles and oral arms behind the bell and their sway all happen in the vertex shader
// from per-vertex aK = (part type, along, rim weight, glow) and per-instance aI = (phase, period, sway rate, seed).
// The CPU only drifts "smacks" (groups) around the camera, recycles the ones that fall behind, and adds the upward
// kick of every pulse. Matrices are written straight into the instance arrays (no per-frame allocation).
import * as THREE from 'three';
import { mulberry } from '../env/seabed.js';
import { CONFIG } from '../config.js';

const _inv = new THREE.Matrix4(), _pv = new THREE.Matrix4(), _fr = new THREE.Frustum(), _tm = new Float32Array(16);
// build detail per LOD. 'near' is what you see within a few bell diameters; 'far' is a simple silhouette (fewer strands and rings).
const DET = {
  phone: { near: { A: 18, U: 6, fringe: 36, arm: 8, boxT: 2, cT: 1, mano: 6, cBranch: 4 }, far: { A: 10, U: 4, fringe: 8, arm: 5, boxT: 1, cT: 1, mano: 3, cBranch: 1 } },
  pc:    { near: { A: 28, U: 8, fringe: 72, arm: 11, boxT: 3, cT: 2, mano: 9, cBranch: 8 }, far: { A: 16, U: 5, fringe: 20, arm: 8, boxT: 2, cT: 2, mano: 6, cBranch: 4 } },
  plus:  { near: { A: 36, U: 9, fringe: 110, arm: 14, boxT: 4, cT: 3, mano: 12, cBranch: 12 }, far: { A: 20, U: 6, fringe: 30, arm: 10, boxT: 3, cT: 2, mano: 8, cBranch: 6 } }
};
// bounding radius of a whole jelly (bell + hanging parts) in units of its bell scale
const EXT = { moon: 1.5, blub: 2.4, box: 6, comp: 4.5, mano: 14, comb: 4.8 };


// part types: 0 bell, 1 inner organ (follows the bell), 2 oral arm, 3 tentacle, 4 comb row, 5 float / rigid
const TAU = Math.PI * 2;

class GB {
  constructor() { this.p = []; this.c = []; this.k = []; this.i = []; }
  v(x, y, z, col, type, along = 0, rim = 0, glow = 0) { const n = this.p.length / 3; this.p.push(x, y, z); this.c.push(col[0], col[1], col[2], col[3]); this.k.push(type, along, rim, glow); return n; }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 4));
    g.setAttribute('aK', new THREE.Float32BufferAttribute(this.k, 4));
    g.setIndex(this.i); g.computeVertexNormals();
    return g.toNonIndexed();
  }
}
// surface of revolution, apex (s=0) to margin (s=1). prof(s) -> [r, y]; shape(th, s) scales r
function lathe(gb, prof, U, A, colorFn, type, o = {}) {
  const shape = o.shape || (() => 1), glow = o.glow || 0, base = gb.p.length / 3;
  for (let i = 0; i <= U; i++) {
    const s = i / U, [r, y] = prof(s);
    for (let j = 0; j < A; j++) { const th = j / A * TAU, rr = r * shape(th, s); gb.v(Math.cos(th) * rr, y + (o.yo ? o.yo(th, s) : 0), Math.sin(th) * rr, colorFn(s, th), type, s, s, glow); }
  }
  for (let i = 0; i < U; i++) for (let j = 0; j < A; j++) {
    const a = base + i * A + j, b = base + i * A + (j + 1) % A, c = a + A, d = b + A;
    gb.i.push(a, c, b, b, c, d);
  }
}
// ribbon along a path; wdir is the sideways unit vector (fn of t), width fn of t
function ribbon(gb, n, path, width, wdir, colorFn, type, o = {}) {
  const base = gb.p.length / 3;
  for (let i = 0; i <= n; i++) {
    const t = i / n, p = path(t), w = width(t) * 0.5, d = wdir(t), c = colorFn(t);
    gb.v(p[0] - d[0] * w, p[1] - d[1] * w, p[2] - d[2] * w, c, type, t, o.rim || 0, o.glow || 0);
    gb.v(p[0] + d[0] * w, p[1] + d[1] * w, p[2] + d[2] * w, c, type, t, o.rim || 0, o.glow || 0);
  }
  for (let i = 0; i < n; i++) { const a = base + i * 2; gb.i.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
}
// thin strand drawn as two crossed ribbons so it never vanishes edge-on
function strand(gb, n, path, width, colorFn, type, ang, o = {}) {
  const ca = Math.cos(ang), sa = Math.sin(ang);
  ribbon(gb, n, path, width, () => [ca, 0, sa], colorFn, type, o);
  ribbon(gb, n, path, width, () => [-sa, 0, ca], colorFn, type, o);
}
function tube(gb, pts, radii, sides, colorFn, type, o = {}) {
  const n = pts.length, base = gb.p.length / 3;
  const T = new THREE.Vector3(), N = new THREE.Vector3(), B = new THREE.Vector3(), ref = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    T.set(...pts[Math.min(n - 1, i + 1)]).sub(new THREE.Vector3(...pts[Math.max(0, i - 1)])).normalize();
    ref.set(0, 0, 1); if (Math.abs(T.z) > 0.9) ref.set(1, 0, 0);
    N.crossVectors(ref, T).normalize(); B.crossVectors(T, N);
    const c = colorFn(i / (n - 1), i);
    for (let k = 0; k < sides; k++) { const a = k / sides * TAU, ca = Math.cos(a) * radii[i], sa = Math.sin(a) * radii[i]; gb.v(pts[i][0] + N.x * ca + B.x * sa, pts[i][1] + N.y * ca + B.y * sa, pts[i][2] + N.z * ca + B.z * sa, c, type, i / (n - 1), o.rim ? o.rim(pts[i]) : 0, o.glow || 0); }
  }
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < sides; k++) { const a = base + i * sides + k, b = base + i * sides + (k + 1) % sides, c = a + sides, d = b + sides; gb.i.push(a, c, b, b, c, d); }
}
const ell = (gb, cx, cy, cz, rx, ry, rz, col, type, A = 8, U = 5, rim = 0, glow = 0) => lathe(gb, (s) => [Math.sin(s * Math.PI), Math.cos(s * Math.PI)], U, A, () => col, type, { glow });
void ell;
function blobAt(gb, cx, cy, cz, rx, ry, rz, col, type, rimFn, A = 8, U = 5, glow = 0) {
  const base = gb.p.length / 3;
  for (let i = 0; i <= U; i++) {
    const s = i / U, r = Math.sin(s * Math.PI), y = Math.cos(s * Math.PI);
    for (let j = 0; j < A; j++) { const th = j / A * TAU; const x = cx + Math.cos(th) * r * rx, z = cz + Math.sin(th) * r * rz; gb.v(x, cy + y * ry, z, col, type, s, rimFn ? rimFn(x, z) : 0, glow); }
  }
  for (let i = 0; i < U; i++) for (let j = 0; j < A; j++) { const a = base + i * A + j, b = base + i * A + (j + 1) % A, c = a + A, d = b + A; gb.i.push(a, c, b, b, c, d); }
}

// ---------------------------------------------------------------- species builders (bell radius ~1 along x/z, apex +y, hanging parts -y)
function buildMoon(D, rnd) {
  const gb = new GB(), A = D.A, hT = 0.36;
  const prof = (s) => [Math.sin(s * Math.PI / 2), hT * Math.pow(Math.cos(s * Math.PI / 2), 0.75)];
  const yIn = (r) => hT * Math.pow(Math.sqrt(Math.max(0, 1 - r * r)), 0.75) - 0.1 * (1 - r * 0.6);
  lathe(gb, prof, D.U, A, (s, th) => {
    const canal = Math.abs(Math.sin(th * 8)) > 0.965 && s > 0.3 ? 0.22 : 0;
    const ring = s > 0.93 ? 1 : 0;
    return [0.82 + ring * 0.05 + canal, 0.88 - ring * 0.1 + canal, 1.0, 0.2 + canal + ring * 0.28 + (s < 0.1 ? 0.1 : 0)];
  }, 0, { yo: (th, s) => -0.012 * Math.cos(th * 16) * s * s });
  lathe(gb, (s) => { const [r, y] = prof(s); return [r * 0.97, y - 0.09 * (1 - 0.6 * s) - 0.01]; }, D.U, A, (s) => [0.85, 0.9, 1.0, 0.2 + 0.1 * s], 0);
  for (let g = 0; g < 4; g++) {   // four horseshoe gonads
    const a0 = g * Math.PI / 2 + Math.PI / 4, cx = Math.cos(a0) * 0.37, cz = Math.sin(a0) * 0.37, pts = [], rad = [];
    for (let k = 0; k <= 12; k++) {
      const t = k / 12, aa = a0 + Math.PI + (0.22 + t * 1.0 * (2 * Math.PI - 0.44) / 1.0 / 1.0 * 0 + t * (TAU - 0.9));
      const x = cx + Math.cos(aa) * 0.17, z = cz + Math.sin(aa) * 0.17, r = Math.hypot(x, z);
      pts.push([x, yIn(Math.min(0.95, r)) - 0.02, z]); rad.push(0.034 * (0.6 + 0.8 * Math.sin(Math.PI * t) ** 0.5) + 0.008);
    }
    tube(gb, pts, rad, 5, (t) => [0.95, 0.5 + 0.1 * t, 0.9, 0.78], 1, { rim: (p) => Math.min(1, Math.hypot(p[0], p[2])), glow: 0.1 });
  }
  const nF = D.fringe;
  for (let i = 0; i < nF; i++) {   // short marginal fringe
    const th = i / nF * TAU, x = Math.cos(th), z = Math.sin(th), L = 0.11 + rnd() * 0.1;
    strand(gb, 3, (t) => [x * (1 - 0.01 * t), -t * L, z * (1 - 0.01 * t)], () => 0.014, (t) => [0.85, 0.85, 1.0, 0.5 * (1 - t * 0.6)], 3, th);
  }
  for (let a = 0; a < 4; a++) {   // four short frilly oral arms
    const th = a * Math.PI / 2 + 0.3;
    ribbon(gb, 8, (t) => [Math.cos(th) * (0.1 + 0.16 * t), -0.06 - t * 0.5, Math.sin(th) * (0.1 + 0.16 * t)], (t) => 0.12 * (1 - 0.5 * t) * (1 + 0.4 * Math.sin(t * 22)), () => [-Math.sin(th), 0, Math.cos(th)], (t) => [0.95, 0.75 + 0.1 * t, 0.95, 0.65 - 0.25 * t], 2);
  }
  return gb.geo();
}

function buildBlubber(D, rnd) {
  const gb = new GB(), A = D.A, H = 0.78;
  const prof = (s) => [Math.sin(s * Math.PI / 2), H * Math.cos(s * Math.PI / 2)];
  lathe(gb, prof, D.U + 2, A, (s, th) => {
    if (s > 0.86) return [0.32 + 0.1 * Math.sin(th * 8), 0.2, 0.62, 0.7];                    // deep violet margin band
    const m = Math.sin(th * 14) * 0.03;
    return [0.52 + s * 0.15 + m, 0.62 - s * 0.1, 1.0 - s * 0.05, 0.5 - 0.12 * s];            // milky blue dome
  }, 0, { yo: (th, s) => -0.04 * Math.pow(s, 4) * (0.5 + 0.5 * Math.cos(th * 16)) });
  lathe(gb, (s) => { const [r, y] = prof(s); return [r * 0.9, y * 0.9 - 0.08]; }, D.U, A, (s) => [0.7, 0.72, 1.0, 0.3], 0);
  blobAt(gb, 0, -0.14, 0, 0.3, 0.22, 0.3, [0.95, 0.9, 0.95, 0.85], 1, (x, z) => Math.min(1, Math.hypot(x, z)), 10, 6);
  for (let a = 0; a < 8; a++) {   // eight frilly oral arms, three wings each
    const th = a / 8 * TAU + 0.2, ca = Math.cos(th), sa = Math.sin(th);
    for (let w = 0; w < 3; w++) {
      const wa = th + (w - 1) * 0.6 + (rnd() - 0.5) * 0.15;
      ribbon(gb, D.arm, (t) => { const r = 0.2 + 0.1 * Math.sin(t * 3) + 0.08 * t; return [ca * r + Math.cos(wa) * 0.04 * t, -0.18 - t * 1.05 + 0.05 * Math.sin(t * 7 + w), sa * r + Math.sin(wa) * 0.04 * t]; },
        (t) => (0.07 + 0.13 * Math.sin(Math.PI * Math.min(1, t * 1.3)) + 0.03) * (1 + 0.35 * Math.sin(t * 26 + w * 2 + a)) , () => [Math.cos(wa), 0, Math.sin(wa)],
        (t) => t < 0.8 ? [0.98, 0.93, 0.85, 0.85] : [0.55 + 0.2 * (t - 0.8) * 5, 0.4, 0.95, 0.85], 2);
    }
  }
  return gb.geo();
}

function buildBox(D, rnd) {
  const gb = new GB(), A = Math.max(24, D.A - (D.A % 4)), hH = 1.2, W = 0.7;
  const prof = (s) => [Math.pow(Math.sin(s * Math.PI / 2), 0.5) * W, hH * Math.pow(Math.cos(s * Math.PI / 2), 0.5)];
  const sq = (th) => 1 / Math.pow(Math.pow(Math.abs(Math.cos(th)), 4) + Math.pow(Math.abs(Math.sin(th)), 4), 0.25);
  lathe(gb, prof, D.U + 3, A, (s, th) => { const e = Math.abs(Math.sin(2 * th)) > 0.985 ? 0.14 : 0; return [0.82 + e, 0.95 + e, 1.0, 0.13 + e + (s > 0.97 ? 0.3 : 0)]; }, 0, { shape: (th) => sq(th) });
  lathe(gb, (s) => { const [r, y] = prof(s); return [r * 0.93, y * 0.96 - 0.02]; }, D.U, A, () => [0.9, 0.95, 1.0, 0.12], 0, { shape: (th) => sq(th) });
  blobAt(gb, 0, 0.55, 0, 0.1, 0.35, 0.1, [0.95, 0.75, 0.95, 0.7], 1, null, 6, 4);           // manubrium
  for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2; blobAt(gb, Math.cos(a) * 0.62, 0.62, Math.sin(a) * 0.62, 0.06, 0.06, 0.06, [0.45, 0.15, 0.35, 0.95], 1, null, 5, 3); }
  for (let k = 0; k < 4; k++) {   // four corners: pedalium blade, then thin trailing tentacles
    const a = k * Math.PI / 2 + Math.PI / 4, cx = Math.cos(a) * 0.7 * 1.19 * 0.84, cz = Math.sin(a) * 0.7 * 1.19 * 0.84;
    ribbon(gb, 4, (t) => [cx, -t * 0.4, cz], (t) => 0.1 * (1 - 0.7 * t), () => [-Math.sin(a), 0, Math.cos(a)], (t) => [0.95, 0.75, 0.9, 0.55], 3);
    for (let s = 0; s < D.boxT; s++) {
      const L = 2.6 + rnd() * 1.4, off = (s - (D.boxT - 1) / 2) * 0.045, ph = rnd() * 6;
      strand(gb, 14, (t) => [cx + off + Math.sin(t * 6 + ph) * 0.02 * t, -0.4 - t * L, cz - off + Math.cos(t * 5 + ph) * 0.02 * t], (t) => 0.012 * (1 - 0.5 * t), (t) => [0.95, 0.72 + 0.1 * Math.sin(t * 40), 0.9, 0.72 * (1 - 0.5 * t)], 3, rnd() * 3);
    }
  }
  return gb.geo();
}

function buildCompass(D, rnd) {
  const gb = new GB(), A = D.A * 2, H = 0.62;
  const prof = (s) => [Math.sin(s * Math.PI / 2), H * Math.pow(Math.cos(s * Math.PI / 2), 0.85)];
  const lob = (th, s) => 1 + 0.035 * Math.cos(th * 32) * s * s * s;
  lathe(gb, prof, D.U + 2, A, (s, th) => {
    const v = Math.abs(Math.sin(th * 8)), thr = 0.97 - 0.5 * s, st = THREE.MathUtils.smoothstep(v, thr - 0.12, thr + 0.1);
    let c = [0.98, 0.86, 0.6, 0.4];
    c = [c[0] + (0.5 - c[0]) * st, c[1] + (0.2 - c[1]) * st, c[2] + (0.1 - c[2]) * st, c[3] + (0.82 - c[3]) * st];
    if (s < 0.14) { const k = 1 - s / 0.14; c = [c[0] + (0.45 - c[0]) * k, c[1] + (0.24 - c[1]) * k, c[2] + (0.12 - c[2]) * k, c[3] + (0.75 - c[3]) * k]; }
    if (s > 0.94) c = [0.9, 0.7, 0.45, 0.62];
    return c;
  }, 0, { shape: lob });
  lathe(gb, (s) => { const [r, y] = prof(s); return [r * 0.93, y * 0.9 - 0.07]; }, D.U, D.A, () => [0.98, 0.88, 0.7, 0.28], 0);
  for (let g = 0; g < 8; g++) for (let k = 0; k < D.cT; k++) {   // eight clusters of long thin tentacles
    const th = g / 8 * TAU + (k - (D.cT - 1) / 2) * 0.09, L = 2.0 + rnd() * 0.8, ph = rnd() * 6, x = Math.cos(th) * 0.98, z = Math.sin(th) * 0.98;
    strand(gb, 14, (t) => [x * (1 - 0.1 * t) + Math.sin(t * 7 + ph) * 0.03 * t, -t * L, z * (1 - 0.1 * t) + Math.cos(t * 6 + ph) * 0.03 * t], (t) => 0.02 * (1 - 0.6 * t), (t) => [0.85, 0.5 + 0.1 * t, 0.3, 0.7 * (1 - 0.35 * t)], 3, rnd() * 3);
  }
  for (let a = 0; a < 4; a++) {   // four long frilly oral arms
    const th = a * Math.PI / 2 + 0.5, ca = Math.cos(th), sa = Math.sin(th);
    for (let w = 0; w < 2; w++) ribbon(gb, D.arm + 4, (t) => [ca * (0.1 + 0.1 * t) + Math.sin(t * 5 + a) * 0.04 * t, -0.08 - t * 2.4, sa * (0.1 + 0.1 * t) + Math.cos(t * 4 + a + w) * 0.05 * t],
      (t) => 0.2 * (1 - 0.65 * t) * (1 + 0.45 * Math.sin(t * 30 + w * 3)), () => [Math.cos(th + w * 1.5), 0, Math.sin(th + w * 1.5)], (t) => [0.8 - 0.1 * t, 0.42 + 0.2 * t, 0.28 + 0.1 * t, 0.78 * (1 - 0.3 * t)], 2);
  }
  return gb.geo();
}

function buildMano(D, rnd) {
  const gb = new GB();
  // gas float: long ellipsoid along z, blue-violet, with a ruffled pink-violet crest
  const base = gb.p.length / 3, U = 12, A = 12;
  for (let i = 0; i <= U; i++) {
    const t = i / U, z = (t - 0.5) * 1.0, r = Math.pow(Math.sin(Math.PI * Math.min(0.999, Math.max(0.001, t))), 0.65);
    for (let j = 0; j < A; j++) { const th = j / A * TAU, up = Math.sin(th) > 0; gb.v(Math.cos(th) * 0.17 * r, Math.sin(th) * (up ? 0.17 : 0.13) * r + 0.02, z, up ? [0.42, 0.6, 1.0, 0.78] : [0.35, 0.3, 0.85, 0.8], 5, t, 0, 0); }
  }
  for (let i = 0; i < U; i++) for (let j = 0; j < A; j++) { const a = base + i * A + j, b = base + i * A + (j + 1) % A, c = a + A, d = b + A; gb.i.push(a, c, b, b, c, d); }
  ribbon(gb, 16, (t) => { const z = (t - 0.5) * 0.92; return [0, 0.17 + 0.0, z]; }, (t) => 0.001, () => [1, 0, 0], () => [1, 1, 1, 0], 5);   // (placeholder zero-width spine, keeps indices simple)
  const cb = gb.p.length / 3, N = 16, R = 4;
  for (let i = 0; i <= N; i++) for (let j = 0; j <= R; j++) {
    const t = i / N, h = j / R, z = (t - 0.5) * 0.92, H = 0.3 * Math.pow(Math.sin(Math.PI * (0.06 + t * 0.88)), 0.8) * (0.7 + 0.3 * t);
    gb.v(0.05 * Math.sin(t * 5) * h + 0.03 * Math.sin(h * 3 + t * 9) * h, 0.17 + H * h * (1 + 0.1 * Math.sin(t * 40)), z, [1.0 - 0.35 * h, 0.5 + 0.1 * h, 0.78 + 0.2 * h, 0.78 - 0.3 * h], 5, t, 0, 0.1);
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < R; j++) { const a = cb + i * (R + 1) + j, b = a + 1, c = a + R + 1, d = c + 1; gb.i.push(a, c, b, b, c, d); }
  for (let k = 0; k < D.mano; k++) {   // long blue fishing tentacles and short feeding polyps
    const z0 = (rnd() - 0.5) * 0.7, x0 = (rnd() - 0.5) * 0.1, L = k < 2 ? 9 + rnd() * 3 : 3 + rnd() * 5, ph = rnd() * 6, coil = 0.06 + rnd() * 0.08;
    const pts = [], rad = [];
    for (let i = 0; i <= 16; i++) { const t = i / 16; pts.push([x0 + Math.sin(t * 24 + ph) * coil * t, -0.08 - t * L, z0 + Math.cos(t * 24 + ph) * coil * t]); rad.push(0.014 * (1 - 0.5 * t) + 0.003); }
    tube(gb, pts, rad, 4, (t, i) => [0.12 + 0.1 * (i % 2), 0.22 + 0.15 * (i % 2), 0.95, 0.85 - 0.3 * t], 3);
  }
  for (let k = 0; k < 7; k++) blobAt(gb, (rnd() - 0.5) * 0.14, -0.1 - rnd() * 0.15, (rnd() - 0.5) * 0.5, 0.04, 0.05, 0.04, [0.55, 0.4, 0.95, 0.85], 3, null, 5, 3);
  return gb.geo();
}

function buildComb(D, rnd) {
  const gb = new GB(), A = D.A, H = 0.6;
  const prof = (s) => [0.52 * Math.pow(Math.sin(Math.PI * s), 0.7), H * Math.cos(Math.PI * s)];
  lathe(gb, prof, D.U + 2, A, (s) => [0.8, 0.98, 1.0, 0.24], 0, { glow: 0.25 });
  lathe(gb, (s) => { const [r, y] = prof(s); return [r * 0.45, y * 0.6]; }, 5, 10, () => [0.75, 0.95, 1.0, 0.35], 0, { glow: 0.6 });   // gut
  for (let k = 0; k < 8; k++) {   // eight comb rows along the meridians
    const th = k / 8 * TAU, n = 14, hw = 0.03;
    const pt = (t) => { const s = 0.1 + t * 0.78, [r, y] = prof(s); return [Math.cos(th) * r * 1.02, y, Math.sin(th) * r * 1.02]; };
    ribbon(gb, n, pt, () => hw * 2, (t) => { const s = 0.1 + t * 0.78; const e = (s + 0.0001); void e; return [-Math.sin(th), 0, Math.cos(th)]; }, () => [1, 1, 1, 0.9], 4, { glow: 1 });
    // encode the row phase in `along`
    const nv = gb.k.length / 4; for (let q = nv - (n + 1) * 2; q < nv; q++) gb.k[q * 4 + 1] = gb.k[q * 4 + 1] * 0.7 + k * 0.173;
  }
  for (const sd of [-1, 1]) {   // two long feathery tentacles
    const L = 3.0 + rnd() * 1.2, ph = rnd() * 6, pts = [], rad = [];
    for (let i = 0; i <= 18; i++) { const t = i / 18; pts.push([sd * 0.25 * (1 - t * 0.3) + Math.sin(t * 14 + ph) * 0.07 * t, -0.42 - t * L, Math.cos(t * 12 + ph) * 0.07 * t]); rad.push(0.012 * (1 - 0.5 * t) + 0.003); }
    tube(gb, pts, rad, 4, (t) => [0.85, 1.0, 1.0, 0.6 * (1 - 0.4 * t)], 3);
    for (let b = 0; b < D.cBranch; b++) { const t = 0.08 + b / D.cBranch * 0.9, p = pts[Math.min(18, Math.floor(t * 18))], d = rnd() * 6; strand(gb, 3, (u) => [p[0] + Math.cos(d) * 0.14 * u, p[1] - 0.05 * u - 0.1 * u * u, p[2] + Math.sin(d) * 0.14 * u], () => 0.01, (u) => [0.8, 1, 1, 0.5 * (1 - u)], 3, d); }
  }
  return gb.geo();
}

// ---------------------------------------------------------------- material
const SH = { uT: { value: 0 }, uNight: { value: 0 } };
function jellyMat(sp) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.28, metalness: 0, envMapIntensity: 0.6 });
  const u = { uSq: { value: sp.squeeze }, uSw: { value: sp.sway }, uRim: { value: new THREE.Color(...sp.rim) }, uGlow: { value: new THREE.Color(...sp.glow) }, uSss: { value: sp.sss } };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, SH, u);
    sh.vertexShader = `uniform float uT, uSq, uSw; attribute vec4 aK; attribute vec4 aI; varying vec4 vK;
      float jPc(float u) { return u < 0.3 ? smoothstep(0.0, 0.3, u) : 1.0 - smoothstep(0.3, 1.0, u); }
    ` + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vK = aK;
      float jTy = aK.x, jD = max(0.0, -position.y);
      float jC = 0.0, jU = 0.0;
      if (uSq > 0.0) { jU = fract(uT / aI.y + aI.x); jC = jPc(jU); }
      if (jTy < 1.5) {
        float k = uSq * jC * (0.25 + 0.75 * aK.z);
        transformed.xz *= 1.0 - k; transformed.y *= 1.0 + uSq * jC * 0.5;
      } else if (jTy < 3.5) {
        float jL = uSq > 0.0 ? jPc(fract(jU - 0.1 * min(jD, 3.0))) : 0.0;
        float jK = uSq * (jTy < 2.5 ? 0.3 * jC : mix(jC, jL, smoothstep(0.0, 2.0, jD)));
        transformed.xz *= 1.0 - jK;
        transformed.y *= 1.0 - 0.12 * jL * uSq * smoothstep(0.0, 1.5, jD);
        float jP = uT * aI.z + aI.w * 6.2832 + jD * 1.7;
        float jA = 0.06 * pow(jD, 1.25) * uSw;
        transformed.x += sin(jP) * jA + sin(jP * 2.3 + 1.0) * jA * 0.3;
        transformed.z += cos(jP * 0.83 + 1.3) * jA;
      }`);
    sh.fragmentShader = `uniform float uT, uNight, uSss; uniform vec3 uRim, uGlow; varying vec4 vK;
    ` + sh.fragmentShader.replace('#include <opaque_fragment>', `
      vec3 jV = normalize(vViewPosition);
      float jF = pow(1.0 - abs(dot(normalize(normal), jV)), 2.2);
      vec3 jCol = outgoingLight + diffuseColor.rgb * uSss * (1.0 - 0.8 * uNight) + uRim * jF * 0.5 * (1.0 - 0.7 * uNight);
      float jA = clamp(diffuseColor.a + jF * 0.4, 0.0, 1.0);
      if (vK.x > 3.5 && vK.x < 4.5) {
        float jW = smoothstep(0.55, 1.0, sin(vK.y * 26.0 - uT * 6.0) * 0.5 + 0.5);
        vec3 jR = 0.5 + 0.5 * cos(6.2832 * (vK.y * 1.6 - uT * 0.25 + vec3(0.0, 0.33, 0.67)));
        jCol = mix(jCol, jR, 0.65) + jR * jW * (0.5 + 2.2 * uNight);
        jA = 0.92;
      }
      jCol += uGlow * vK.w * uNight * (1.4 + 0.5 * sin(uT * 1.7 + vK.y * 5.0));
      gl_FragColor = vec4(jCol, jA);`);
  };
  m.customProgramCacheKey = () => 'jelly-' + sp.key;
  return m;
}

// ---------------------------------------------------------------- manager
const SPECIES = [
  { key: 'moon',    frac: 0.26, size: [0.28, 0.55], squeeze: 0.30, sway: 0.8, period: [1.5, 2.2], rim: [0.7, 0.75, 1.0], glow: [0.4, 0.5, 1.0], sss: 0.2, vm: 0.34, sink: 0.05, build: buildMoon, pal: ['#ffffff', '#f0e8ff', '#e8f4ff', '#ffe8f6'], y: (c, b) => c + (Math.random() - 0.5) * 20 },
  { key: 'blub',    frac: 0.14, size: [0.38, 0.75], squeeze: 0.17, sway: 0.7, period: [1.8, 2.6], rim: [0.6, 0.6, 1.0], glow: [0.3, 0.4, 1.0], sss: 0.25, vm: 0.4, sink: 0.05, build: buildBlubber, pal: ['#ffffff', '#ffe8ff', '#dcecff', '#f4f0e0'], y: (c, b) => c + (Math.random() - 0.5) * 14 },
  { key: 'box',     frac: 0.14, size: [0.12, 0.2],  squeeze: 0.12, sway: 1.1, period: [1.0, 1.5], rim: [0.7, 0.9, 1.0], glow: [0.4, 0.8, 1.0], sss: 0.12, vm: 0.42, sink: 0.06, build: buildBox, pal: ['#ffffff', '#eef8ff'], y: (c, b) => b + 2 + Math.random() * 14 },
  { key: 'comp',    frac: 0.14, size: [0.32, 0.6],  squeeze: 0.24, sway: 1.0, period: [1.6, 2.3], rim: [1.0, 0.8, 0.5], glow: [1.0, 0.6, 0.3], sss: 0.2, vm: 0.34, sink: 0.05, build: buildCompass, pal: ['#ffffff', '#fff0e0', '#ffe8d8'], y: (c, b) => c + (Math.random() - 0.5) * 16 },
  { key: 'mano',    frac: 0.08, size: [0.9, 1.5],   squeeze: 0,    sway: 0.9, period: [0, 0],     rim: [0.6, 0.6, 1.0], glow: [0.5, 0.4, 1.0], sss: 0.3, vm: 0, sink: 0, build: buildMano, pal: ['#ffffff', '#f0f0ff'], surface: true },
  { key: 'comb',    frac: 0.24, size: [0.1, 0.18],  squeeze: 0,    sway: 0.9, period: [0, 0],     rim: [0.7, 1.0, 1.0], glow: [0.2, 0.9, 0.9], sss: 0.15, vm: 0, sink: 0, build: buildComb, pal: ['#ffffff', '#f0ffff'], y: (c, b) => c + (Math.random() - 0.5) * 24, comb: true }
];

export class Jellies {
  constructor(ctx) {
    this.ctx = ctx;
    const tier = ctx.quality.tierName;
    this.total = { phone: 60, pc: 160, plus: 300 }[tier] || 160;
    const DD = DET[tier] || DET.pc;
    this.tier = tier;
    this.maxDist = Math.sqrt(Math.log(50)) / CONFIG.fogBelowDensity * ({ phone: 0.8, pc: 1, plus: 1.05 }[tier] || 1);
    this.lodBias = { phone: 2.5, pc: 1, plus: 0.7 }[tier] || 1;
    this.group = new THREE.Group(); this.group.name = 'jellies';
    this.R = tier === 'phone' ? 70 : 100;
    this.t = 0; this.cur = 0.6; this.bloomT = 60 + Math.random() * 60; this.bloomEnd = 0; this.bloomSp = null; this.bloomC = new THREE.Vector3();
    this.S = SPECIES.map((sp, si) => {
      const rnd = mulberry(901 + si * 17);
      const n = Math.max(4, Math.round(this.total * sp.frac)), geo = sp.build(DD.near, rnd), geoF = sp.build(DD.far, mulberry(901 + si * 17));
      const mat = jellyMat(sp);
      // two LODs, each its own mesh that is refilled every frame with just the jellies that are in view at that distance
      const mk = (g) => {
        const m = new THREE.InstancedMesh(g, mat, n);
        m.frustumCulled = false; m.renderOrder = 6; m.castShadow = false; m.receiveShadow = false; m.count = 0; m.visible = false;
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
        g.setAttribute('aI', new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage));
        this.group.add(m); return m;
      };
      const im = mk(geo), imF = mk(geoF);
      const aI = new Float32Array(n * 4), col = new Float32Array(n * 3);
      const gsz = sp.surface ? 4 : 6, ng = Math.max(1, Math.ceil(n / gsz));
      const S = { sp, im, imF, aI, col, ext: EXT[sp.key] || 3, n, ng, rnd, x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), ox: new Float32Array(n), oy: new Float32Array(n), oz: new Float32Array(n), grp: new Uint16Array(n), yaw: new Float32Array(n), sc: new Float32Array(n), ph: new Float32Array(n), per: new Float32Array(n), seed: new Float32Array(n), vy: new Float32Array(n),
        gx: new Float32Array(ng), gy: new Float32Array(ng), gz: new Float32Array(ng), gvx: new Float32Array(ng), gvz: new Float32Array(ng), gbed: new Float32Array(ng), gnext: new Float32Array(ng), gyaw: new Float32Array(ng) };
      for (let i = 0; i < n; i++) {
        const pc = new THREE.Color(sp.pal[i % sp.pal.length]).offsetHSL((Math.random() - 0.5) * 0.03, 0, -Math.random() * 0.08);
        col[i * 3] = pc.r; col[i * 3 + 1] = pc.g; col[i * 3 + 2] = pc.b;
        S.grp[i] = i % ng; S.sc[i] = sp.size[0] + (sp.size[1] - sp.size[0]) * Math.pow(Math.random(), 1.4);
        S.ph[i] = Math.random(); S.per[i] = sp.period[0] ? sp.period[0] + Math.random() * (sp.period[1] - sp.period[0]) : 0; S.seed[i] = Math.random();
        S.ox[i] = (Math.random() - 0.5) * 7; S.oz[i] = (Math.random() - 0.5) * 7; S.oy[i] = (Math.random() - 0.5) * 2.4;
        aI.set([S.ph[i], S.per[i] || 1, 0.55 + Math.random() * 0.6, Math.random()], i * 4);
      }
      return S;
    });
    this.S.forEach((S) => { for (let g = 0; g < S.ng; g++) this.respawn(S, g, true); });
  }

  bedAt(x, z) { return this.ctx.seabed.heightAt(x, z); }

  // (re)place group g of species S around the camera; denser near, random depth by species habit
  respawn(S, g, initial = false, at = null) {
    const cam = this.ctx.camera.position, R = this.R, a = Math.random() * TAU;
    let x, z;
    if (at) { x = at.x + (Math.random() - 0.5) * 14; z = at.z + (Math.random() - 0.5) * 14; }
    else if (this.bloomSp === S && this.t < this.bloomEnd && Math.random() < 0.7) { x = this.bloomC.x + (Math.random() - 0.5) * 30; z = this.bloomC.z + (Math.random() - 0.5) * 30; }
    else { const r = 8 + (R - 8) * Math.pow(initial ? Math.random() : 0.55 + Math.random() * 0.45, 1.4); x = cam.x + Math.cos(a) * r; z = cam.z + Math.sin(a) * r; }
    const bed = this.bedAt(x, z); S.gbed[g] = bed; S.gnext[g] = this.t + 1.5 + Math.random();
    const camY = Math.min(-3, Math.max(bed + 3, cam.y));
    let y = S.sp.surface ? 0 : S.sp.y(camY, bed);
    if (at && at.y !== undefined && !S.sp.surface) y = at.y;
    y = Math.min(-1.8, Math.max(bed + 1.2, y));
    S.gx[g] = x; S.gz[g] = z; S.gy[g] = y;
    const ang = this.cur + (Math.random() - 0.5) * 0.9, sp = (S.sp.comb ? 0.04 : 0.1) + Math.random() * 0.1;
    S.gvx[g] = Math.cos(ang) * sp; S.gvz[g] = Math.sin(ang) * sp; S.gyaw[g] = Math.atan2(S.gvx[g], S.gvz[g]);
    for (let i = g; i < S.n; i += S.ng) { S.x[i] = x + S.ox[i]; S.z[i] = z + S.oz[i]; S.y[i] = Math.min(-1.5, Math.max(bed + 0.8, y + S.oy[i])); S.yaw[i] = S.gyaw[g] + (Math.random() - 0.5) * 0.6; }
  }

  // debug helper: put `n` jellyfish of species key `type` (moon, blub, box, comp, mano, comb) just in front of the camera
  spawnNear(type = 'moon', n = 8, dist = 5) {
    const S = this.S.find((q) => q.sp.key === type) || this.S.find((q) => q.sp.key.startsWith(String(type).slice(0, 3))); if (!S) return 0;
    const cam = this.ctx.camera, d = new THREE.Vector3(); cam.getWorldDirection(d);
    const ng = Math.min(S.ng, Math.max(1, Math.ceil(n / 6)));
    let placed = 0;
    for (let g = 0; g < ng; g++) {
      const lat = (g - (ng - 1) / 2) * 3, px = cam.position.x + d.x * dist - d.z * lat, pz = cam.position.z + d.z * dist + d.x * lat;
      this.respawn(S, g, true, { x: px, z: pz, y: S.sp.surface ? 0 : cam.position.y + d.y * dist });
      S.gx[g] = px; S.gz[g] = pz;
      const bed = S.gbed[g];
      for (let i = g, c = 0; i < S.n && placed < n; i += S.ng, c++) {
        const a = c / 6 * TAU, rr = ng > 1 ? 0.9 : 1.1 + c * 0.1;
        S.ox[i] = Math.cos(a) * rr * (1 + c * 0.1); S.oz[i] = Math.sin(a) * rr * (1 + c * 0.1); S.oy[i] = (c % 3 - 1) * 0.45;
        S.x[i] = px + S.ox[i]; S.z[i] = pz + S.oz[i]; S.y[i] = S.sp.surface ? 0 : Math.max(bed + 0.8, Math.min(-1.5, cam.position.y + d.y * dist + S.oy[i])); S.yaw[i] = Math.random() * 6; placed++;
      }
      S.gvx[g] *= 0.1; S.gvz[g] *= 0.1;
    }
    this.hold = 6;   // keep them from being recycled for a few seconds
    return placed;
  }

  bloom(type) {
    const cands = this.S.filter((q) => !q.sp.surface && !q.sp.comb && !q.sp.key.startsWith('box'));
    const S = type ? (this.S.find((q) => q.sp.key === type) || this.S.find((q) => q.sp.key.startsWith(String(type).slice(0, 3)))) : cands[Math.floor(Math.random() * cands.length)];
    const cam = this.ctx.camera, d = new THREE.Vector3(); cam.getWorldDirection(d);
    this.bloomSp = S; this.bloomEnd = this.t + 100;
    this.bloomC.set(cam.position.x + d.x * 40, cam.position.y, cam.position.z + d.z * 40);
    for (let g = 0; g < S.ng; g += 1) if (g % 3 !== 2) this.respawn(S, g, true, { x: this.bloomC.x, z: this.bloomC.z, y: Math.min(-3, this.bloomC.y + (Math.random() - 0.5) * 8) });
    this.ctx.hud && this.ctx.hud.log && this.ctx.hud.log(`[SEA] A bloom of ${S.sp.key === 'moon' ? 'moon' : S.sp.key === 'blub' ? 'blubber' : 'compass'} jellyfish is drifting through.`);
  }

  update(dt, t, camera) {
    dt = Math.min(dt, 0.1);
    this.t = t; SH.uT.value = t; SH.uNight.value = this.ctx.night || 0;
    this.cur = 0.6 + 0.5 * Math.sin(t * 0.004);
    if (this.hold > 0) this.hold -= dt;
    const under = this.ctx.underwater.active, cam = camera.position, surfY = this.ctx.waves.heightAt(cam.x, cam.z, t);
    const above = !under && cam.y > surfY + 1.5;
    if (under && t > this.bloomT) { this.bloom(); this.bloomT = t + 150 + Math.random() * 200; }
    const R2 = this.R * this.R * 1.2, waves = this.ctx.waves;
    camera.updateMatrixWorld();
    _pv.multiplyMatrices(camera.projectionMatrix, _inv.copy(camera.matrixWorld).invert()); _fr.setFromProjectionMatrix(_pv);
    const pl = _fr.planes, K = 540 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), maxD = this.maxDist, bias = this.lodBias;
    for (const S of this.S) {
      const sp = S.sp, vis = sp.surface ? true : !above;
      if (!vis) { S.im.visible = S.imF.visible = false; continue; }
      const arr = _tm, mN = S.im.instanceMatrix.array, mF = S.imF.instanceMatrix.array, cN = S.im.instanceColor.array, cF = S.imF.instanceColor.array, aN = S.im.geometry.attributes.aI.array, aF = S.imF.geometry.attributes.aI.array;
      let nN = 0, nF = 0;
      for (let g = 0; g < S.ng; g++) {
        S.gx[g] += S.gvx[g] * dt; S.gz[g] += S.gvz[g] * dt;
        const dx = S.gx[g] - cam.x, dz = S.gz[g] - cam.z;
        if (dx * dx + dz * dz > R2 && !(this.hold > 0)) this.respawn(S, g);
        else if (t > S.gnext[g]) { S.gbed[g] = this.bedAt(S.gx[g], S.gz[g]); S.gnext[g] = t + 2; }
      }
      for (let i = 0; i < S.n; i++) {
        const g = S.grp[i], sc = S.sc[i];
        S.x[i] += (S.gvx[g] + (S.gx[g] + S.ox[i] - S.x[i]) * 0.12) * dt;
        S.z[i] += (S.gvz[g] + (S.gz[g] + S.oz[i] - S.z[i]) * 0.12) * dt;
        let y = S.y[i], tilt = 0, tz = 0;
        if (sp.surface) {
          const x = S.x[i], z = S.z[i], h = waves.heightAt(x, z, t);
          const hx = waves.heightAt(x + 0.6, z, t) - h, hz = waves.heightAt(x, z + 0.6, t) - h;
          y = h + 0.03 * sc; tilt = Math.atan(hz / 0.6) * 0.8; tz = -Math.atan(hx / 0.6) * 0.8;
          S.yaw[i] += (S.gyaw[g] + Math.sin(t * 0.2 + S.seed[i] * 6) * 0.2 - S.yaw[i]) * dt * 0.3;
        } else {
          const ty = S.gy[g] + S.oy[i];
          if (sp.vm > 0) {
            const u = (t / S.per[i] + S.ph[i]) % 1, bump = u < 0.55 ? Math.sin(Math.PI * u / 0.55) : 0;
            y += ((sp.vm * (0.5 + sc) * bump - sp.sink) + (ty - y) * 0.06) * dt;
            tilt = 0.12 * Math.sin(t * 0.5 + S.seed[i] * 9); tz = 0.1 * Math.sin(t * 0.37 + S.seed[i] * 7);
          } else {
            y += (Math.sin(t * 0.3 + S.seed[i] * 9) * 0.03 + (ty - y) * 0.05) * dt;
            tilt = 0.3 * Math.sin(t * 0.4 + S.seed[i] * 9); tz = 0.3 * Math.cos(t * 0.33 + S.seed[i] * 5);
            S.x[i] += Math.sin(S.yaw[i]) * 0.05 * dt; S.z[i] += Math.cos(S.yaw[i]) * 0.05 * dt;
          }
          const lo = S.gbed[g] + 0.8; if (y < lo) y = lo; if (y > -1.6) y = -1.6;
          S.yaw[i] += (S.gyaw[g] - S.yaw[i]) * dt * 0.1 + Math.sin(t * 0.3 + S.seed[i] * 6) * 0.004;
        }
        S.y[i] = y;
        const cy = Math.cos(S.yaw[i]), sy = Math.sin(S.yaw[i]), cx = Math.cos(tilt), sx = Math.sin(tilt), cz = Math.cos(tz), sz = Math.sin(tz), o = 0;
        arr[o] = (cy * cz + sy * sx * sz) * sc; arr[o + 1] = cx * sz * sc; arr[o + 2] = (-sy * cz + cy * sx * sz) * sc; arr[o + 3] = 0;
        arr[o + 4] = (-cy * sz + sy * sx * cz) * sc; arr[o + 5] = cx * cz * sc; arr[o + 6] = (sy * sz + cy * sx * cz) * sc; arr[o + 7] = 0;
        arr[o + 8] = sy * cx * sc; arr[o + 9] = -sx * sc; arr[o + 10] = cy * cx * sc; arr[o + 11] = 0;
        arr[o + 12] = S.x[i]; arr[o + 13] = y; arr[o + 14] = S.z[i]; arr[o + 15] = 1;
        // cull what is out of view or lost in the water, send the rest to the near or the far mesh
        const jx = S.x[i] - cam.x, jy = y - cam.y, jz = S.z[i] - cam.z, d = Math.sqrt(jx * jx + jy * jy + jz * jz), rad = sc * S.ext;
        if (d - rad > maxD) continue;
        let seen = true;
        for (let k = 0; k < 6; k++) { const q = pl[k]; if (q.normal.x * S.x[i] + q.normal.y * y + q.normal.z * S.z[i] + q.constant < -rad) { seen = false; break; } }
        if (!seen) continue;
        const bellPx = sc * K / Math.max(0.3, d) / bias;
        if (bellPx < 1.2) continue;
        if (bellPx > 55) { mN.set(arr, nN * 16); cN[nN * 3] = S.col[i * 3]; cN[nN * 3 + 1] = S.col[i * 3 + 1]; cN[nN * 3 + 2] = S.col[i * 3 + 2]; aN.set(S.aI.subarray(i * 4, i * 4 + 4), nN * 4); nN++; }
        else { mF.set(arr, nF * 16); cF[nF * 3] = S.col[i * 3]; cF[nF * 3 + 1] = S.col[i * 3 + 1]; cF[nF * 3 + 2] = S.col[i * 3 + 2]; aF.set(S.aI.subarray(i * 4, i * 4 + 4), nF * 4); nF++; }
      }
      for (const [m, c] of [[S.im, nN], [S.imF, nF]]) {
        m.count = c; m.visible = c > 0;
        if (!c) continue;
        for (const at of [m.instanceMatrix, m.instanceColor, m.geometry.attributes.aI]) { at.clearUpdateRanges(); at.addUpdateRange(0, c * at.itemSize); at.needsUpdate = true; }
      }
    }
  }
}

export function setupJellies(ctx) {
  const j = new Jellies(ctx);
  ctx.scene.add(j.group);
  return j;
}
