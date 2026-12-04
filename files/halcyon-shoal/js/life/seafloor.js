// Seafloor life: rays (stingrays and whiprays buried in the sand or gliding low, spotted eagle rays, guitarfish),
// flounders, sea cucumbers, garden eels, lionfish, cuttlefish, sea snakes, spiny lobsters, nudibranchs, sand dollars
// and shells. Everything is procedural: each species is ONE merged geometry in ONE InstancedMesh; fin and body motion
// run in the vertex shader (per-instance aAnim = [amount, frequency, phase, spare], per-vertex aTail), behaviour on the CPU.
// The animals live around one "zone" (the main platforms, or a wellhead when the camera goes there) and are respawned
// when the camera moves to another zone.
import * as THREE from 'three';
import { patchMaterial } from '../core/materials.js';
import { mulberry } from '../env/seabed.js';
import { CONFIG } from '../config.js';

const TAU = Math.PI * 2;
const { clamp, lerp, smoothstep: sstep } = THREE.MathUtils;
const T = { value: 0 };
const WHITE = [1, 1, 1];
const pick = (rnd, a) => a[Math.floor(rnd() * a.length) % a.length];
const wrap = (a) => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };
const tmpE = new THREE.Euler(0, 0, 0, 'YXZ'), tmpQ = new THREE.Quaternion(), tmpP = new THREE.Vector3(), tmpS = new THREE.Vector3(), tmpM = new THREE.Matrix4(), tmpD = new THREE.Vector3(), tmpC = new THREE.Color();

// ---------------------------------------------------------------- geometry builder
class GB {
  constructor() { this.p = []; this.c = []; this.u = []; this.t = []; this.i = []; }
  v(x, y, z, c, u = 0.5, w = 0.5, t = 0) { const n = this.p.length / 3; this.p.push(x, y, z); this.c.push(c[0], c[1], c[2]); this.u.push(u, w); this.t.push(t); return n; }
  tri(a, b, c) { this.i.push(a, b, c); }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('aTail', new THREE.Float32BufferAttribute(this.t, 1));
    g.setIndex(this.i); g.computeVertexNormals();
    return g;
  }
}
function ell(gb, cx, cy, cz, rx, ry, rz, col, uv = [0.5, 0.5], tail = 0, ws = 10, hs = 7, cfn) {
  const base = gb.p.length / 3;
  for (let j = 0; j <= hs; j++) {
    const ph = j / hs * Math.PI;
    for (let i = 0; i <= ws; i++) {
      const th = i / ws * TAU, x = Math.cos(th) * Math.sin(ph), y = Math.cos(ph), z = Math.sin(th) * Math.sin(ph);
      gb.v(cx + x * rx, cy + y * ry, cz + z * rz, cfn ? cfn(x, y, z) : col, uv[0], uv[1], typeof tail === 'function' ? tail(x, y, z) : tail);
    }
  }
  for (let j = 0; j < hs; j++) for (let i = 0; i < ws; i++) { const a = base + j * (ws + 1) + i; gb.quad(a, a + ws + 1, a + ws + 2, a + 1); }
}
// swept tube; fn(t) -> {x,y,z,rx,ry,c,tail,u,w}; axis 'z' rings in xy, 'y' rings in xz, 'x' rings in yz
function tube(gb, N, R, axis, fn) {
  const base = gb.p.length / 3;
  for (let k = 0; k <= N; k++) {
    const s = fn(k / N);
    for (let r = 0; r <= R; r++) {
      const a = r / R * TAU, ca = Math.cos(a), sa = Math.sin(a);
      const c = typeof s.c === 'function' ? s.c(a, k / N) : s.c;
      let x = s.x, y = s.y, z = s.z;
      if (axis === 'z') { x += ca * s.rx; y += sa * s.ry; } else if (axis === 'y') { x += ca * s.rx; z += sa * s.ry; } else { y += ca * s.rx; z += sa * s.ry; }
      gb.v(x, y, z, c, s.u ?? 0.5, s.w ?? 0.5, s.tail ?? 0);
    }
  }
  for (let k = 0; k < N; k++) for (let r = 0; r < R; r++) { const a = base + k * (R + 1) + r; gb.quad(a, a + R + 1, a + R + 2, a + 1); }
}
function fan(gb, pts, cols, tails, uv = [0.5, 0.5]) {
  const base = gb.p.length / 3;
  pts.forEach((p, i) => gb.v(p[0], p[1], p[2], Array.isArray(cols[0]) ? cols[i] : cols, uv[0], uv[1], tails ? tails[i] : 0));
  for (let i = 1; i < pts.length - 1; i++) gb.tri(base, base + i, base + i + 1);
}
// thin spine / strip from root to tip with a width
function spine(gb, a, b, w, nrm, colA, colB, tA = 0, tB = 1, seg = 3) {
  const base = gb.p.length / 3;
  for (let k = 0; k <= seg; k++) {
    const t = k / seg, ww = w * (1 - t);
    const c = typeof colA === 'function' ? colA(t) : [lerp(colA[0], colB[0], t), lerp(colA[1], colB[1], t), lerp(colA[2], colB[2], t)];
    const x = lerp(a[0], b[0], t), y = lerp(a[1], b[1], t), z = lerp(a[2], b[2], t);
    gb.v(x - nrm[0] * ww, y - nrm[1] * ww, z - nrm[2] * ww, c, 0.5, 0.5, lerp(tA, tB, t));
    gb.v(x + nrm[0] * ww, y + nrm[1] * ww, z + nrm[2] * ww, c, 0.5, 0.5, lerp(tA, tB, t));
  }
  for (let k = 0; k < seg; k++) { const i = base + k * 2; gb.quad(i, i + 1, i + 3, i + 2); }
}

// ---------------------------------------------------------------- ray / flatfish planforms
function discGeo(o) {
  const gb = new GB(), { Wmax, zl, zt, H, hb = 0.4, nS, nV, zr } = o;
  const hump = (x, z) => 0.28 + 0.72 * Math.exp(-(x * x) / (2 * (o.humpW * Wmax) ** 2) - ((z - o.hz) / o.humpL) ** 2);
  const P = (s, v, top) => {
    const a = Math.abs(s), x = s * Wmax, z = zl(a) + (zt(a) - zl(a)) * v;
    const e = Math.pow(Math.max(0, Math.sin(Math.PI * v)), 0.62) * Math.pow(Math.max(0, 1 - Math.pow(a, 2.4)), 0.55);
    const h = hump(x, z);
    return [x, top ? H * e * h : -H * hb * e * (0.55 + 0.45 * h), z];
  };
  const uvTop = (x, z) => [0.03 + (x / (2 * Wmax) + 0.5) * 0.9, 0.03 + ((z - zr[0]) / (zr[1] - zr[0])) * 0.9];
  const cols = nS * 2 + 1;
  for (const top of [true, false]) {
    const base = gb.p.length / 3;
    for (let j = 0; j <= nV; j++) for (let i = 0; i < cols; i++) {
      const p = P((i - nS) / nS, j / nV, top), uv = top ? uvTop(p[0], p[2]) : [0.985, 0.985];
      gb.v(p[0], p[1], p[2], top ? WHITE : o.belly, uv[0], uv[1], 0);
    }
    for (let j = 0; j < nV; j++) for (let i = 0; i < cols - 1; i++) { const a = base + j * cols + i; gb.quad(a, a + cols, a + cols + 1, a + 1); }
  }
  const dark = [0.985, 0.015];
  for (const e of o.eyes || []) {   // [s, v, radius, lift]
    for (const sg of [-1, 1]) {
      const p = P(sg * e[0], e[1], true);
      ell(gb, p[0], p[1] + e[2] * (e[3] ?? 0.35), p[2], e[2], e[2] * 0.85, e[2], [1, 1, 1], dark, 0, 8, 6);
    }
  }
  for (const e of o.spir || []) for (const sg of [-1, 1]) {   // spiracle slits behind the eyes
    const p = P(sg * e[0], e[1], true);
    ell(gb, p[0], p[1] + e[2] * 0.2, p[2], e[2] * 0.7, e[2] * 0.35, e[2] * 1.3, [1, 1, 1], dark, 0, 6, 4);
  }
  if (o.extra) o.extra(gb, P, uvTop);
  if (o.tail) {
    const t = o.tail, tuv = t.uv || [0.3, 0.45];
    tube(gb, 26, 6, 'z', (k) => {
      const r = Math.pow(1 - k, t.pw || 2.2);
      const dk = t.band ? 1 - 0.45 * sstep(0.45, 0.8, k) : 1;
      return { x: 0, y: t.yc - 0.01 * k * t.len, z: t.z0 + k * t.len, rx: t.r1 + (t.r0 - t.r1) * r, ry: (t.r1 + (t.r0 - t.r1) * r) * (t.flat ?? 0.65), c: [dk, dk, dk], u: tuv[0], w: tuv[1], tail: k };
    });
    if (t.barb) {   // serrated stinging spine on top of the tail
      const k0 = 0.1, z0 = t.z0 + k0 * t.len, y0 = t.yc + (t.r1 + (t.r0 - t.r1) * Math.pow(1 - k0, t.pw || 2.2)) * 0.5;
      spine(gb, [0, y0, z0], [0, y0 + 0.03, z0 + 0.22], 0.012, [1, 0, 0], [1.5, 1.45, 1.3], [1.7, 1.65, 1.5], k0, k0 + 0.12, 2);
    }
  }
  return gb.geo();
}
const diamond = (c, p, q, sh) => ({ zl: (a) => -c * a * a - 0.5 * Math.pow(Math.max(0, 1 - Math.pow(a, p)), q) - sh * Math.pow(1 - a, 4), zt: (a) => -c * a * a + 0.5 * Math.pow(Math.max(0, 1 - Math.pow(a, p)), q) });

function guitarGeo(nS, nV) {
  const base = {
    Wmax: 0.32, zl: (a) => -0.52 + 0.64 * Math.pow(a, 0.8), zt: (a) => 0.24 - 0.1 * Math.pow(a, 1.5), zr: [-0.54, 0.3], H: 0.11, hb: 0.5, nS, nV,
    humpW: 0.5, hz: 0.0, humpL: 0.3, belly: [1.5, 1.45, 1.35], eyes: [[0.2, 0.34, 0.016, 0.5]], spir: [[0.28, 0.43, 0.014]]
  };
  base.extra = (gb) => {
    const sand = [0.55, 0.5, 0.42], pale = [0.7, 0.66, 0.58], z0 = 0.05, z1 = 0.92;
    tube(gb, 24, 7, 'z', (k) => {
      const z = lerp(z0, z1, k), r = lerp(0.12, 0.026, Math.pow(k, 0.7));
      return { x: 0, y: lerp(0.0, -0.01, k), z, rx: r, ry: r * 0.78, c: (a) => (Math.sin(a) < -0.2 ? [1.4, 1.35, 1.25] : WHITE), u: 0.3, w: 0.4, tail: k };
    });
    const fin = (za, zb, h, sweep, k0) => {   // vertical triangular dorsal fin
      const ya = 0.075 * (1 - (za - z0) / (z1 - z0) * 0.6);
      fan(gb, [[0, ya - 0.01, za], [0, ya + h, zb + sweep], [0, ya - 0.01, zb]], WHITE, [k0, k0 + 0.1, k0 + 0.08], [0.3, 0.4]);
    };
    fin(0.36, 0.5, 0.12, 0.08, 0.4); fin(0.56, 0.66, 0.09, 0.06, 0.6);
    // caudal fin: crescent
    fan(gb, [[0, 0.0, z1 - 0.02], [0, 0.12, z1 + 0.13], [0, 0.05, z1 + 0.1], [0, -0.01, z1 + 0.07], [0, -0.08, z1 + 0.12], [0, -0.02, z1 - 0.01]], WHITE, [1, 1, 1, 1, 1, 1].map(() => 0.97), [0.3, 0.4]);
    fan(gb, [[0, 0.0, z1 - 0.02], [0, 0.12, z1 + 0.13], [0, 0.05, z1 + 0.1], [0, -0.01, z1 + 0.07], [0, -0.08, z1 + 0.12], [0, -0.02, z1 - 0.01]], WHITE, [0.97, 1.04, 1.02, 1.0, 1.04, 0.97]);
    void sand; void pale;
  };
  return discGeo(base);
}

// ---------------------------------------------------------------- textures
function ctex(size, paint) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const x = c.getContext('2d'); paint(x, size);
  // patches the underside (white) and eyes / dark parts (black) map to
  x.fillStyle = '#e8e6e0'; x.fillRect(size * 0.95, 0, size * 0.05, size * 0.05);
  x.fillStyle = '#05080b'; x.fillRect(size * 0.95, size * 0.95, size * 0.05, size * 0.05);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
const dot = (x, px, py, r, col, a = 1) => { x.globalAlpha = a; x.fillStyle = col; x.beginPath(); x.arc(px, py, r, 0, TAU); x.fill(); x.globalAlpha = 1; };
function mottled(base, lights, darks, size, seed, n, sMin, sMax) {
  return ctex(size, (x, S) => {
    const r = mulberry(seed);
    x.fillStyle = base; x.fillRect(0, 0, S, S);
    for (let i = 0; i < n; i++) { const rr = (sMin + r() * (sMax - sMin)) * S; dot(x, r() * S, r() * S, rr, r() < 0.5 ? lights[Math.floor(r() * lights.length)] : darks[Math.floor(r() * darks.length)], 0.12 + r() * 0.22); }
    for (let i = 0; i < n * 0.5; i++) dot(x, r() * S, r() * S, S * (0.002 + r() * 0.004), darks[0], 0.45);
  });
}
const texEagle = (S) => ctex(S, (x, S2) => {
  const r = mulberry(31), g = x.createLinearGradient(0, 0, S2, 0);
  x.fillStyle = '#16222e'; x.fillRect(0, 0, S2, S2);
  for (let i = 0; i < 60; i++) dot(x, r() * S2, r() * S2, S2 * (0.02 + r() * 0.05), r() < 0.5 ? '#223646' : '#0d151d', 0.35);
  void g;
  // white spots, bigger and denser over the central disc, fading toward the wing tips
  for (let i = 0; i < 520; i++) {
    const u = r(), v = r(), cx = (u - 0.5) * 2, w = 1 - Math.min(1, Math.abs(cx)) * 0.55;
    dot(x, u * S2, v * S2, S2 * (0.004 + r() * 0.009) * w * 1.2, '#f2f4f0', 0.95);
  }
  for (let i = 0; i < 70; i++) dot(x, r() * S2, r() * S2, S2 * (0.012 + r() * 0.008), '#eef0ea', 0.95);
});
const texSting = (S) => mottled('#93805a', ['#b09c74', '#a38f68', '#bba783'], ['#5a4a35', '#6a5740'], S, 11, 380, 0.01, 0.05);
const texWhip = (S) => ctex(S, (x, S2) => {
  const r = mulberry(21);
  x.fillStyle = '#85796a'; x.fillRect(0, 0, S2, S2);
  for (let i = 0; i < 300; i++) dot(x, r() * S2, r() * S2, S2 * (0.01 + r() * 0.05), r() < 0.5 ? '#97957f' : '#5f6155', 0.14 + r() * 0.2);
  for (let i = 0; i < 160; i++) dot(x, r() * S2, r() * S2, S2 * (0.003 + r() * 0.005), '#cfd2c2', 0.65);
});
const texGuitar = (S) => ctex(S, (x, S2) => {
  const r = mulberry(41);
  x.fillStyle = '#9a8660'; x.fillRect(0, 0, S2, S2);
  for (let i = 0; i < 260; i++) dot(x, r() * S2, r() * S2, S2 * (0.01 + r() * 0.05), r() < 0.5 ? '#b9ad88' : '#7d7155', 0.15 + r() * 0.2);
  for (let i = 0; i < 160; i++) dot(x, r() * S2, r() * S2, S2 * (0.004 + r() * 0.006), '#ece4cc', 0.85);
});
const texFlat = (S) => ctex(S, (x, S2) => {
  const r = mulberry(51);
  x.fillStyle = '#b09e78'; x.fillRect(0, 0, S2, S2);
  for (let i = 0; i < 420; i++) dot(x, r() * S2, r() * S2, S2 * (0.006 + r() * 0.035), r() < 0.5 ? '#c9b992' : '#7c6c4e', 0.18 + r() * 0.25);
  for (let i = 0; i < 90; i++) { const px = r() * S2, py = r() * S2, rr = S2 * (0.012 + r() * 0.02); x.strokeStyle = '#5d4f38'; x.globalAlpha = 0.6; x.lineWidth = 2; x.beginPath(); x.arc(px, py, rr, 0, TAU); x.stroke(); x.globalAlpha = 1; }
});

// ---------------------------------------------------------------- materials
function animMat(key, glsl, o = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0, side: THREE.DoubleSide, ...o });
  patchMaterial(m, { caustic: true });
  const prev = m.onBeforeCompile, base = m.customProgramCacheKey;
  m.onBeforeCompile = (sh, r) => {
    prev(sh, r);
    sh.uniforms.uFT = T;
    sh.vertexShader = 'uniform float uFT;\nattribute float aTail;\nattribute vec4 aAnim;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + glsl);
  };
  m.customProgramCacheKey = () => base() + ':sf-' + key;
  return m;
}
const staticMat = (key, o = {}) => {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0, side: THREE.DoubleSide, ...o });
  patchMaterial(m, { caustic: true });
  const base = m.customProgramCacheKey; m.customProgramCacheKey = () => base() + ':sf-' + key;
  return m;
};
const f1 = (n) => n.toFixed(3);
const undulate = (WM, amp, freq, tamp, tfreq = 3.0) => `
  float sfA = abs(position.x) / ${f1(WM)};
  float sfW = uFT * ${f1(freq)} * aAnim.y + aAnim.z - position.z * 4.0 - sfA * 1.4;
  transformed.y += sin(sfW) * (${f1(amp * 0.18)} + ${f1(amp)} * aAnim.x) * pow(sfA, 1.5);
  transformed.x += sin(uFT * ${f1(tfreq)} * aAnim.y + aAnim.z * 1.7 - aTail * 6.0) * (${f1(tamp * 0.3)} + ${f1(tamp)} * aAnim.x) * aTail * aTail;
  transformed.y += sin(uFT * ${f1(tfreq * 0.8)} * aAnim.y + aAnim.z - aTail * 4.0) * ${f1(tamp * 0.25)} * aTail * aTail;`;
const flapShader = (WM) => `
  float sfA = abs(position.x) / ${f1(WM)};
  float sfF = sin(uFT * 5.2 * aAnim.y + aAnim.z - sfA * 0.9);
  float sfD = (sfF * aAnim.x * 0.38 - (1.0 - aAnim.x) * 0.1 + 0.05) * pow(sfA, 1.45) * ${f1(WM)};
  transformed.y += sfD; transformed.x -= sign(position.x) * abs(sfD) * 0.14;
  transformed.y += sin(uFT * 2.3 * aAnim.y + aAnim.z - aTail * 5.0) * 0.02 * aTail * aTail;
  transformed.x += sin(uFT * 2.1 * aAnim.y + aAnim.z * 1.7 - aTail * 6.0) * 0.09 * aTail * aTail;`;

// ---------------------------------------------------------------- other animals' geometry
function eelGeo() {
  const gb = new GB();
  tube(gb, LOWQ ? 9 : 14, LOWQ ? 5 : 6, 'y', (k) => {
    const rad = 0.0085 * (1 + 0.5 * sstep(0.9, 0.96, k)) * (1 - sstep(0.985, 1, k) * 0.95) * (0.85 + 0.15 * sstep(0, 0.12, k));
    const sp = Math.sin(k * 60) > 0.55 && k > 0.12 && k < 0.88;
    return { x: 0, y: k * 0.5, z: 0, rx: rad, ry: rad, c: (a) => (k > 0.93 && k < 0.965 && Math.abs(Math.sin(a)) > 0.7 && Math.cos(a) > -0.1 ? [0.05, 0.05, 0.05] : sp ? [0.35, 0.33, 0.28] : [1.0, 0.97, 0.88]), tail: k };
  });
  return gb.geo();
}
function cucumberGeo(rnd) {
  const gb = new GB();
  const bend = (rnd() - 0.5) * 0.3, ph = rnd() * 6;
  // the generic tube can't do per-vertex bumps, so rebuild with manual rings
  const g2 = new GB(), N = LOWQ ? 10 : 16, R = LOWQ ? 7 : 10;
  for (let k = 0; k <= N; k++) {
    const t = k / N, rad = Math.pow(Math.max(0, Math.sin(Math.PI * t)), 0.45) * 0.16;
    for (let r = 0; r <= R; r++) {
      const a = r / R * TAU, bump = 1 + 0.16 * Math.max(0, Math.sin(a * 6 + t * 40)) * Math.max(0, Math.sin(t * 26 + a * 2)) + (Math.sin(a) < -0.3 ? 0.0 : 0);
      const y = Math.sin(a) * rad * 0.8 * bump, z = Math.cos(a) * rad * bump, x = (t - 0.5) * 0.9;
      const dorsal = Math.sin(a) > 0, pap = Math.max(0, Math.sin(a * 6 + t * 40)) * Math.max(0, Math.sin(t * 26 + a * 2));
      const c = dorsal ? [0.55 + 0.5 * pap, 0.5 + 0.35 * pap, 0.42 + 0.2 * pap] : [1.2, 1.1, 0.95];
      g2.v(x, y + 0.08 + Math.sin(t * 3 + ph) * 0.0, z + Math.sin(t * 3 + ph) * bend * 0.4, c, 0.5, 0.5, 0);
    }
  }
  for (let k = 0; k < N; k++) for (let r = 0; r < R; r++) { const a = k * (R + 1) + r; g2.quad(a, a + R + 1, a + R + 2, a + 1); }
  return g2.geo();
}
function lionGeo() {
  const gb = new GB(), RED = [0.6, 0.12, 0.08], CRM = [1.15, 1.05, 0.95];
  const band = (z) => (Math.sin(z * 30 + 0.5) > 0.35 ? CRM : RED);
  ell(gb, 0, 0, 0, 0.075, 0.1, 0.27, RED, [0.5, 0.5], 0, 12, 10, (x, y, z) => band(z * 0.27));
  ell(gb, 0, -0.01, -0.28, 0.05, 0.065, 0.1, RED, [0.5, 0.5], 0, 8, 6, () => [0.8, 0.28, 0.2]);
  for (const s of [-1, 1]) ell(gb, s * 0.042, 0.015, -0.3, 0.02, 0.022, 0.025, [1, 1, 1], [0.985, 0.015], 0, 6, 5, (x, y, z) => (z < -0.5 ? [0.9, 0.8, 0.4] : [0.1, 0.08, 0.05]));
  const sc = (t) => (Math.sin(t * 22) > 0.2 ? [1.25, 1.15, 1.05] : [0.5, 0.12, 0.08]);
  for (const s of [-1, 1]) for (let k = 0; k < 13; k++) {   // pectoral fan
    const a = lerp(-0.2, 1.1, k / 12), len = 0.34 - Math.abs(k - 5) * 0.012;
    spine(gb, [s * 0.05, 0.0, -0.1 + k * 0.005], [s * (0.05 + Math.cos(a) * len * 0.95), -0.02 - Math.sin(a - 0.6) * 0.07, -0.1 + Math.sin(a) * len * 1.0 + 0.02], 0.014, [0, 1, 0], sc, null, 0.15, 1, 4);
  }
  for (let k = 0; k < 12; k++) {   // dorsal spines
    const z = lerp(-0.2, 0.12, k / 11), len = 0.26 * (1 - Math.abs(k - 4) * 0.045);
    spine(gb, [0, 0.085, z], [0, 0.085 + len, z + 0.08 + k * 0.012], 0.014, [1, 0, 0], sc, null, 0.1, 1, 4);
  }
  for (let k = 0; k < 7; k++) {   // soft dorsal and anal fins, tail
    const z = lerp(0.12, 0.27, k / 6);
    spine(gb, [0, 0.07, z], [0, 0.07 + 0.11 + 0.01 * k, z + 0.07], 0.012, [1, 0, 0], sc, null, 0.2, 0.8, 3);
    spine(gb, [0, -0.07, z], [0, -0.07 - 0.1, z + 0.06], 0.011, [1, 0, 0], sc, null, 0.2, 0.8, 3);
  }
  for (let k = 0; k < 9; k++) { const a = lerp(-0.7, 0.7, k / 8); spine(gb, [0, 0, 0.26], [0, Math.sin(a) * 0.17, 0.26 + Math.cos(a) * 0.2], 0.014, [1, 0, 0], sc, null, 0.3, 1, 3); }
  return gb.geo();
}
function cuttleGeo() {
  const gb = new GB(), MOT = (x, y, z) => { const s = Math.sin(z * 26 + Math.sin(x * 18) * 1.4); const dk = y > 0 ? (s > 0.1 ? 0.62 : 0.95) : 1.3; return [0.85 * dk, 0.6 * dk, 0.34 * dk]; };
  ell(gb, 0, 0, 0.12, 0.085, 0.045, 0.2, [1, 1, 1], [0.5, 0.5], 0, 14, 10, (x, y, z) => MOT(x * 0.085, y, z * 0.2 + 0.12));
  ell(gb, 0, -0.005, -0.1, 0.07, 0.045, 0.05, [0.7, 0.55, 0.4], [0.5, 0.5], 0, 10, 8);
  for (const s of [-1, 1]) {
    ell(gb, s * 0.065, 0.012, -0.105, 0.028, 0.03, 0.035, [1, 1, 1], [0.5, 0.5], 0, 8, 7, (x, y, z) => (Math.abs(y) < 0.28 && x * s > 0.3 ? [0.03, 0.02, 0.02] : [0.85, 0.7, 0.35]));
    const sk = [[], []];   // fin skirt, both sides, tail=1 on the outer edge
    for (let k = 0; k <= 12; k++) {
      const z = lerp(-0.02, 0.3, k / 12), wb = 0.085 * Math.sqrt(Math.max(0, 1 - Math.pow((z - 0.12) / 0.2, 2))), fw = 0.03 * Math.sin(Math.PI * k / 12) + 0.004;
      sk[0].push(gb.v(s * (wb * 0.9), -0.004, z, [0.9, 0.8, 0.65], 0.5, 0.5, 0));
      sk[1].push(gb.v(s * (wb + fw), -0.008, z, [1.0, 0.9, 0.75], 0.5, 0.5, 1));
    }
    for (let k = 0; k < 12; k++) gb.quad(sk[0][k], sk[1][k], sk[1][k + 1], sk[0][k + 1]);
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8 - 0.5) * 1.8, len = 0.1 + (i === 3 || i === 4 ? 0.02 : 0);
    tube(gb, 6, 5, 'z', (k) => ({ x: Math.sin(a) * (0.03 + k * len * 0.5), y: -0.02 - k * 0.012, z: -0.135 - k * len, rx: 0.011 * (1 - k * 0.85), ry: 0.011 * (1 - k * 0.85), c: [0.75, 0.6, 0.45], tail: 0.4 + k * 0.6 }));
  }
  return gb.geo();
}
function snakeGeo() {
  const gb = new GB(), N = 46;
  tube(gb, N, 8, 'z', (k) => {
    const z = (k - 0.45) * 1.25;
    const r = 0.02 * (0.75 + 0.55 * sstep(0, 0.25, k) * (1 - 0.65 * sstep(0.6, 1, k)) + 0.4 * Math.exp(-Math.pow((k - 0.04) * 22, 2)));   // head then neck
    const rrx = k > 0.78 ? r * (1 - (k - 0.78) * 1.6) : r, rry = k > 0.78 ? r * (1 + (k - 0.78) * 4.5) : r * 1.05;   // paddle tail
    const bd = Math.sin(k * 52) > 0.1 && k > 0.12;
    return { x: 0, y: 0, z, rx: Math.max(0.003, rrx), ry: Math.max(0.004, rry), c: (a) => (Math.sin(a) < -0.45 ? [0.95, 0.9, 0.7] : bd ? [0.06, 0.06, 0.05] : [0.5, 0.48, 0.26]), tail: k };
  });
  return gb.geo();
}
function lobsterGeo() {
  const gb = new GB(), SH = [0.85, 0.42, 0.22], PL = [1.1, 0.95, 0.75];
  ell(gb, 0, 0.055, -0.01, 0.062, 0.058, 0.1, SH, [0.5, 0.5], 0, 12, 9, (x, y, z) => (Math.sin(z * 20 + x * 9) > 0.7 ? [0.5, 0.2, 0.12] : SH));
  for (const s of [-1, 1]) { ell(gb, s * 0.03, 0.095, -0.1, 0.012, 0.012, 0.014, [0.1, 0.1, 0.1], [0.5, 0.5], 0, 6, 5); }
  for (let i = 0; i < 6; i++) {   // abdomen segments, curling down a little
    const z = 0.09 + i * 0.045, r = 0.052 - i * 0.004;
    ell(gb, 0, 0.045 - i * 0.004, z, r, r * 0.8, 0.032, i % 2 ? SH : [0.75, 0.34, 0.18], [0.5, 0.5], 0, 8, 5);
  }
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
    const a = (i - 1) * 0.35;
    fan(gb, [[s * 0.0, 0.02, 0.36], [s * Math.sin(a + s * 0.5) * 0.08, 0.02, 0.36 + Math.cos(a) * 0.07], [s * Math.sin(a + s * 0.5) * 0.1 + s * 0.02, 0.02, 0.36 + Math.cos(a) * 0.08]], SH);
  }
  for (const s of [-1, 1]) {
    tube(gb, 14, 5, 'z', (k) => ({ x: s * (0.03 + k * 0.16 + 0.04 * Math.sin(k * 3)), y: 0.075 + 0.03 * Math.sin(k * 2.5), z: -0.09 - k * 0.55, rx: 0.011 * (1 - k * 0.8) + 0.002, ry: 0.011 * (1 - k * 0.8) + 0.002, c: Math.sin(k * 30) > 0.3 ? PL : [0.7, 0.3, 0.16], tail: k }));
    tube(gb, 6, 4, 'z', (k) => ({ x: s * (0.02 + k * 0.03), y: 0.07, z: -0.095 - k * 0.12, rx: 0.003, ry: 0.003, c: PL, tail: k * 0.5 }));
    for (let i = 0; i < 5; i++) {
      const zz = -0.06 + i * 0.045;
      tube(gb, 4, 4, 'z', (k) => ({ x: s * (0.05 + k * 0.1), y: 0.03 - Math.sin(k * 2.8) * 0.0 - k * 0.03 + 0.03 * Math.sin(k * 3.1), z: zz - k * 0.03 - (i < 2 ? k * 0.04 : -k * 0.01), rx: 0.0055 * (1 - k * 0.6), ry: 0.0055 * (1 - k * 0.6), c: i % 2 ? PL : [0.8, 0.4, 0.22], tail: 0 }));
    }
  }
  return gb.geo();
}
function nudiGeo() {
  const gb = new GB(), WH = [1.2, 1.2, 1.1];
  tube(gb, LOWQ ? 7 : 10, LOWQ ? 6 : 8, 'z', (k) => {
    const r = 0.5 * Math.pow(Math.max(0, Math.sin(Math.PI * (0.06 + k * 0.88))), 0.6), z = (k - 0.5) * 2;
    return { x: 0, y: r * 0.25, z, rx: r * (1 + 0.1 * Math.sin(k * 40)), ry: r * 0.4, c: (a) => (Math.sin(a) < 0 ? [0.9, 0.9, 0.9] : WH), tail: 0 };
  });
  for (const s of [-1, 1]) tube(gb, 4, 5, 'y', (k) => ({ x: s * 0.12, y: 0.2 + k * 0.38, z: -0.78, rx: 0.07 * (1 - k * 0.6), ry: 0.07 * (1 - k * 0.6), c: [1.3, 1.25, 1.0], tail: 0.4 + k * 0.6 }));
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * TAU;
    tube(gb, 4, 5, 'y', (k) => ({ x: Math.cos(a) * (0.18 + k * 0.1), y: 0.18 + k * 0.45, z: 0.75 + Math.sin(a) * (0.18 + k * 0.1), rx: 0.06 * (1 - k * 0.7), ry: 0.06 * (1 - k * 0.7), c: [1.4, 1.35, 1.1], tail: 0.4 + k * 0.6 }));
  }
  return gb.geo();
}
let LOWQ = false;     // phone tier: coarser small-animal geometry
function sandDollarGeo() {
  const gb = new GB(), N = 2, A = LOWQ ? 12 : 20;   // ~80 triangles (was ~390): a 10 cm shell is a few pixels wide beyond a couple of metres
  for (let j = 0; j <= N; j++) for (let i = 0; i <= A; i++) {
    const r = j / N, a = i / A * TAU, y = 0.1 * Math.pow(Math.max(0, 1 - r * r), 0.6) * (0.7 + 0.3 * r) + 0.02;
    const pet = Math.abs(Math.sin(a * 2.5)) > 0.8 && r > 0.18 && r < 0.75 ? 0.82 : 1;
    gb.v(Math.cos(a) * r, y, Math.sin(a) * r, [pet, pet, pet * 0.95]);
  }
  for (let j = 0; j < N; j++) for (let i = 0; i < A; i++) { const a = j * (A + 1) + i; gb.quad(a, a + A + 1, a + A + 2, a + 1); }
  return gb.geo();
}
function scallopGeo() {
  const gb = new GB(), N = LOWQ ? 3 : 4, A = LOWQ ? 9 : 12;
  for (let j = 0; j <= N; j++) for (let i = 0; i <= A; i++) {
    const r = j / N, a = (i / A - 0.5) * 2.5, rib = 0.5 + 0.5 * Math.sin(a * 11), y = 0.22 * Math.sin(r * 1.3) * (1 - 0.3 * Math.abs(a / 1.25)) + rib * 0.035 * r;
    const c = 0.8 + 0.2 * rib;
    gb.v(Math.sin(a) * r * 0.95, y, -Math.cos(a) * r * 0.95 * 1.0 + 0.45, [c, c * 0.92, c * 0.85]);
  }
  for (let j = 0; j < N; j++) for (let i = 0; i < A; i++) { const a = j * (A + 1) + i; gb.quad(a, a + A + 1, a + A + 2, a + 1); }
  return gb.geo();
}
function coneShellGeo() {
  const gb = new GB(), N = LOWQ ? 6 : 9, A = LOWQ ? 6 : 8;
  for (let j = 0; j <= N; j++) for (let i = 0; i <= A; i++) {
    const h = j / N, a = i / A * TAU, bulge = 1 + 0.18 * Math.sin(a - h * 22), r = (1 - Math.pow(h, 0.9)) * 0.42 * bulge * (j === N ? 0 : 1) + 0.004;
    const band = Math.sin(h * 28) > 0.3 ? 0.78 : 1;
    gb.v(Math.cos(a) * r, h * 0.9, Math.sin(a) * r, [band, band * 0.94, band * 0.86]);
  }
  for (let j = 0; j < N; j++) for (let i = 0; i < A; i++) { const a = j * (A + 1) + i; gb.quad(a, a + A + 1, a + A + 2, a + 1); }
  return gb.geo();
}

// ---------------------------------------------------------------- sand puffs
class Puffs {
  constructor(ctx, parent, n = 160) {
    this.ctx = ctx; this.n = n; this.k = 0;
    this.pos = new Float32Array(n * 3); this.vel = new Float32Array(n * 3); this.life = new Float32Array(n); this.age = new Float32Array(n).fill(9); this.size0 = new Float32Array(n);
    this.col = new Float32Array(n * 4);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const x = c.getContext('2d'), gr = x.createRadialGradient(32, 32, 2, 32, 32, 31);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
    const m = new THREE.PointsMaterial({ size: 0.9, map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, vertexColors: true, sizeAttenuation: true });
    this.pts = new THREE.Points(g, m); this.pts.frustumCulled = false; this.pts.renderOrder = 4;
    parent.add(this.pts);
  }
  emit(x, y, z, n, spread = 0.6, up = 0.5, size = 0.35, life = 2.4) {
    for (let i = 0; i < n; i++) {
      const j = this.k = (this.k + 1) % this.n, a = Math.random() * TAU, s = Math.random() * spread;
      this.pos[j * 3] = x + Math.cos(a) * s * 0.6; this.pos[j * 3 + 1] = y + 0.05; this.pos[j * 3 + 2] = z + Math.sin(a) * s * 0.6;
      this.vel[j * 3] = Math.cos(a) * s * 0.6; this.vel[j * 3 + 1] = up * (0.35 + Math.random() * 0.8); this.vel[j * 3 + 2] = Math.sin(a) * s * 0.6;
      this.life[j] = life * (0.6 + Math.random() * 0.6); this.age[j] = 0; this.size0[j] = size;
    }
    this.pts.material.size = clamp(size * 2.2, 0.35, 1.6);
  }
  update(dt) {
    const light = lerp(1, 0.28, this.ctx.night || 0), damp = Math.exp(-dt * 1.6);
    for (let i = 0; i < this.n; i++) {
      if (this.age[i] >= this.life[i]) { this.col[i * 4 + 3] = 0; continue; }
      this.age[i] += dt; const k = this.age[i] / this.life[i];
      this.vel[i * 3] *= damp; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * damp - dt * 0.02; this.vel[i * 3 + 2] *= damp;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.col[i * 4] = 1.0 * light; this.col[i * 4 + 1] = 0.92 * light; this.col[i * 4 + 2] = 0.74 * light;
      this.col[i * 4 + 3] = 0.65 * (1 - k) * Math.min(1, this.age[i] * 4);
    }
    const g = this.pts.geometry; g.attributes.position.needsUpdate = g.attributes.color.needsUpdate = true;
  }
}

// ---------------------------------------------------------------- the manager
const PAL = (a) => a.map((h) => new THREE.Color(h));
const COL = {
  sting: PAL(['#ffffff', '#f4ecdf', '#e9ddc8', '#ffffff', '#d8d4c8']),
  whip: PAL(['#ffffff', '#efeee6', '#e0dfd5']),
  cuke: PAL(['#9a7a55', '#7a6048', '#8a8458', '#a0805a', '#b0602f', '#6a6050']),
  lion: PAL(['#ffffff', '#f1dccc', '#ffe9d8']),
  nudi: PAL(['#2a64e8', '#ff7a1a', '#c43aff', '#ffd21a', '#ff3a8a', '#1ad0c8', '#ff5a2a']),
  shell: PAL(['#f0e0cc', '#f5c6b0', '#ffffff', '#e6d3a5', '#d8a890', '#f0d8e0']),
  dollar: PAL(['#e0cfae', '#d4c4a4', '#ece0c4']),
  lobster: PAL(['#ffffff', '#f0d8c8', '#e6c0a8'])
};

export class SeaFloor {
  constructor(ctx) {
    this.ctx = ctx; this.tier = ctx.quality.tierName;
    this.m = { phone: 0.5, pc: 1, plus: 1.5 }[this.tier] || 1;
    this.group = new THREE.Group(); this.group.name = 'seafloor';
    ctx.seabed.group.add(this.group);
    this.t = 0; this.acc = 9; this.zone = null; this.items = {};
    this.puffs = new Puffs(ctx, this.group, this.tier === 'phone' ? 80 : 160);
    this.rnd = Math.random;
    LOWQ = this.tier === 'phone';
    this.makeAssets();
  }

  mk(name, geo, mat, cap, { anim = true, color = true } = {}) {
    const im = new THREE.InstancedMesh(geo, mat, Math.max(1, cap));
    im.name = 'sf-' + name; im.frustumCulled = false; im.count = 0;
    if (color) im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, cap) * 3).fill(1), 3);
    if (anim) { im.anim = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, cap) * 4), 4); im.anim.setUsage(THREE.DynamicDrawUsage); geo.setAttribute('aAnim', im.anim); }
    this.group.add(im); this[name] = im; return im;
  }

  makeAssets() {
    const hi = this.tier !== 'phone', S = hi ? 512 : 256, m = this.m;
    const nS = hi ? 22 : 14, nV = hi ? 18 : 12;
    const sting = { Wmax: 0.6, ...diamond(0.09, 1.35, 0.8, 0.03), zr: [-0.56, 0.52], H: 0.15, hb: 0.4, nS, nV, humpW: 0.5, hz: -0.05, humpL: 0.4, belly: [1.0, 0.96, 0.88],
      eyes: [[0.17, 0.22, 0.019, 0.45]], spir: [[0.24, 0.34, 0.016]], tail: { z0: 0.38, len: 1.7, r0: 0.04, r1: 0.004, yc: -0.008, band: true, barb: true } };
    const whip = { Wmax: 0.58, ...diamond(0.06, 1.12, 0.9, 0.06), zr: [-0.58, 0.5], H: 0.13, hb: 0.4, nS, nV, humpW: 0.45, hz: -0.05, humpL: 0.4, belly: [1.0, 0.98, 0.9],
      eyes: [[0.15, 0.2, 0.016, 0.45]], spir: [[0.21, 0.3, 0.014]], tail: { z0: 0.36, len: 2.5, r0: 0.032, r1: 0.003, yc: -0.006, band: true, barb: true, pw: 2.6 } };
    const eagle = { Wmax: 1.25, zl: (a) => -0.4 + 0.66 * Math.pow(a, 1.3), zt: (a) => 0.42 - 0.14 * Math.pow(a, 0.75), zr: [-0.72, 0.42], H: 0.075, hb: 0.5, nS: nS + 6, nV: nV - 4, humpW: 0.22, hz: -0.02, humpL: 0.4, belly: [1.15, 1.15, 1.1],
      eyes: [[0.1, 0.0, 0.03, 0.2]], spir: [], tail: { z0: 0.36, len: 2.6, r0: 0.026, r1: 0.003, yc: 0.0, pw: 1.8, uv: [0.985, 0.015], flat: 1 },
      extra: (gb, P, uvTop) => { ell(gb, 0, 0.012, -0.5, 0.12, 0.055, 0.16, WHITE, uvTop(0, -0.5), 0, 12, 9); ell(gb, 0, -0.0, -0.64, 0.08, 0.02, 0.07, WHITE, uvTop(0, -0.55), 0, 8, 5); } };
    // eyes on an eagle ray sit on the side of the head: override with extra spheres
    eagle.eyes = [];
    const _ex = eagle.extra;
    eagle.extra = (gb, P, uvTop) => { _ex(gb, P, uvTop); for (const s of [-1, 1]) ell(gb, s * 0.14, 0.012, -0.5, 0.032, 0.03, 0.032, WHITE, [0.985, 0.015], 0, 8, 6); };
    const flat = { Wmax: 0.36, zl: (a) => -0.5 * Math.pow(Math.max(0, 1 - a * a), 0.5), zt: (a) => 0.4 * Math.pow(Math.max(0, 1 - a * a), 0.5), zr: [-0.5, 0.4], H: 0.05, hb: 0.15, nS: hi ? 14 : 10, nV: hi ? 14 : 10, humpW: 0.6, hz: -0.05, humpL: 0.4, belly: [1.5, 1.45, 1.3],
      eyes: [], spir: [], tail: { z0: 0.38, len: 0.22, r0: 0.07, r1: 0.01, yc: 0, pw: 1, flat: 0.15, uv: [0.5, 0.5] },
      extra: (gb, P) => { for (const s of [0.05, 0.15]) { const p = P(-s, 0.2 + s * 0.2, true); ell(gb, p[0], p[1] + 0.012, p[2], 0.022, 0.022, 0.022, WHITE, [0.985, 0.015], 0, 6, 5); } } };
    const geos = { sting: discGeo(sting), whip: discGeo(whip), eagle: discGeo(eagle), guitar: guitarGeo(nS, nV), flat: discGeo(flat) };
    const tex = { sting: texSting(S), whip: texWhip(S), eagle: texEagle(S), guitar: texGuitar(S), flat: texFlat(S) };
    const mats = {
      sting: animMat('sting', undulate(0.6, 0.075, 6.0, 0.16), { map: tex.sting, roughness: 0.92 }),
      whip: animMat('whip', undulate(0.58, 0.075, 5.4, 0.22), { map: tex.whip, roughness: 0.92 }),
      eagle: animMat('eagle', flapShader(1.25), { map: tex.eagle, roughness: 0.5 }),
      guitar: animMat('guitar', undulate(0.32, 0.025, 5.0, 0.12, 3.4), { map: tex.guitar, roughness: 0.92 }),
      flat: animMat('flat', undulate(0.36, 0.05, 11.0, 0.1, 9.0), { map: tex.flat, roughness: 0.95 })
    };
    this.geoms = geos;
    this.cap = { sting: Math.ceil(7 * m), whip: Math.ceil(3 * m), eagle: Math.max(1, Math.round(2 * Math.min(1, m))) + (m > 1 ? 1 : 0), guitar: Math.max(1, Math.round(2 * Math.min(1, m))), flat: Math.ceil(11 * m) };
    for (const k of Object.keys(geos)) this.mk(k, geos[k], mats[k], this.cap[k]);

    // garden eels
    this.cap.eel = Math.ceil(80 * m);
    this.mk('eel', eelGeo(), animMat('eel', `
      float sfE = aAnim.x;
      transformed.y *= sfE; transformed.xz *= smoothstep(0.0, 0.25, sfE);
      transformed.x += sin(uFT * 1.5 + aAnim.z + position.y * 5.0) * 0.05 * position.y * sfE + position.y * position.y * 0.3 * sfE;
      transformed.z += cos(uFT * 1.1 + aAnim.z * 1.3 + position.y * 4.0) * 0.035 * position.y * sfE;`, { roughness: 0.5 }), this.cap.eel);
    this.cap.cuke = Math.ceil(46 * m);
    const cg = [cucumberGeo(mulberry(5)), cucumberGeo(mulberry(9))];
    this.cukeGeos = cg;
    this.mk('cuke', cg[0], staticMat('cuke', { roughness: 0.9 }), this.cap.cuke, { anim: false });
    this.mk('cuke2', cg[1], this.cuke.material, this.cap.cuke, { anim: false });
    this.cap.lion = Math.ceil(8 * m);
    this.mk('lion', lionGeo(), animMat('lion', `
      transformed.y += sin(uFT * 3.2 + aAnim.z + position.x * 24.0 + position.z * 14.0) * 0.016 * aTail;
      transformed.x += sign(position.x) * sin(uFT * 2.4 + aAnim.z) * 0.02 * aTail;`, { roughness: 0.7, color: 0x9a9a9a }), this.cap.lion);
    this.cap.cuttle = Math.max(1, Math.round(3 * Math.min(m, 1.4)));
    this.mk('cuttle', cuttleGeo(), animMat('cuttle', `
      transformed.y += sin(uFT * 8.0 - position.z * 22.0 + aAnim.z) * 0.012 * aTail * aTail;
      transformed.x += sin(uFT * 2.2 + aAnim.z + aTail * 5.0) * 0.012 * step(0.3, aTail) * (1.0 - step(0.999, aTail));`, { roughness: 0.75, color: 0x8a8a8a }), this.cap.cuttle);
    this.cap.snake = Math.max(1, Math.round(2 * Math.min(1, m)));
    this.mk('snake', snakeGeo(), animMat('snake', `
      float sfS = smoothstep(-0.55, 0.6, position.z);
      transformed.x += sin(uFT * 5.5 * aAnim.y + aAnim.z - position.z * 8.0) * 0.07 * (0.2 + 0.8 * sfS) * aAnim.x;`, { roughness: 0.7, color: 0x8a8a8a }), this.cap.snake);
    this.cap.lobster = Math.ceil(5 * m);
    this.mk('lobster', lobsterGeo(), animMat('lobster', `
      transformed.x += sin(uFT * 1.4 + aAnim.z - aTail * 3.0) * 0.05 * aTail * aTail;
      transformed.y += sin(uFT * 1.1 + aAnim.z * 1.3 - aTail * 2.0) * 0.03 * aTail * aTail;`, { roughness: 0.7, color: 0xa8a8a8 }), this.cap.lobster);
    this.cap.nudi = Math.ceil(26 * m);
    this.mk('nudi', nudiGeo(), animMat('nudi', `transformed.x += sin(uFT * 2.6 + aAnim.z + position.y * 14.0) * 0.05 * aTail; transformed.z += cos(uFT * 2.1 + aAnim.z + position.x * 12.0) * 0.04 * aTail;`, { roughness: 0.35 }), this.cap.nudi);
    this.cap.dollar = Math.ceil(130 * m); this.cap.shell = Math.ceil(50 * m); this.cap.cone = Math.ceil(50 * m);
    this.mk('dollar', sandDollarGeo(), staticMat('dollar', { roughness: 0.9 }), this.cap.dollar, { anim: false });
    this.mk('shell', scallopGeo(), staticMat('shell', { roughness: 0.55 }), this.cap.shell, { anim: false });
    this.mk('cone', coneShellGeo(), staticMat('cone', { roughness: 0.55 }), this.cap.cone, { anim: false });
  }

  // ------------------------------------------------------------ zones and placement
  zones() {
    const f = this.ctx.field, st = f.structures(), out = [];
    const L = (s) => s.legs.map((l) => [s.x + l[0], s.z + l[1]]);
    out.push({ id: 'main', x: -46, z: 3, r: 150, legs: [...L(st[0]), ...L(st[1])], main: true });
    (f.wellheads || []).forEach((w, i) => out.push({ id: 'wh' + i + ':' + Math.round(w.x) + ',' + Math.round(w.z), x: w.x, z: w.z, r: 90, legs: L(st[2 + i] || { x: w.x, z: w.z, legs: [[-13, -13], [13, -13], [13, 13], [-13, 13]] }) }));
    return out;
  }
  pickZone(cam) {
    let best = null, bd = 1e9;
    for (const z of this.zones()) { const d = Math.hypot(cam.x - z.x, cam.z - z.z) - z.r; if (d < bd) { bd = d; best = z; } }
    if (best && (!this.zone || (best.id !== this.zone.id && bd < 60 && Math.hypot(cam.x - this.zone.x, cam.z - this.zone.z) > this.zone.r + 100))) this.spawn(best);
  }
  spot(rnd, minLeg = 5.5, sc = 22) {
    const z = this.zone, boxes = this.ctx.obstacles.boxes;
    for (let k = 0; k < 40; k++) {
      const ref = rnd() < 0.8 && z.legs.length ? z.legs[Math.floor(rnd() * z.legs.length)] : [z.x, z.z];
      const r = 7 + -Math.log(1 - rnd() * 0.97) * sc, a = rnd() * TAU, x = ref[0] + Math.cos(a) * r, zz = ref[1] + Math.sin(a) * r;
      if (Math.hypot(x - z.x, zz - z.z) > z.r) continue;
      if (z.legs.some((l) => Math.hypot(x - l[0], zz - l[1]) < minLeg)) continue;
      if (boxes.some((b) => !b.vesselOnly && x > b.x0 - 3 && x < b.x1 + 3 && zz > b.z0 - 3 && zz < b.z1 + 3)) continue;
      return [x, zz];
    }
    return [z.x + 25, z.z + 25];
  }
  rocks(zone) {
    const out = [], m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    for (const im of this.ctx.seabed.props || []) {
      if (!im.geometry.boundingSphere) im.geometry.computeBoundingSphere();
      const bs = im.geometry.boundingSphere;
      if (bs.radius * 0.5 > 3 || bs.radius < 0.2) continue;
      const mst = im.userData.master, nI = mst ? im.userData.n : im.count;      // the seabed keeps the full instance list aside (its mesh only holds what is in view)
      for (let i = 0; i < nI; i++) {
        if (mst) m.fromArray(mst, i * 16); else im.getMatrixAt(i, m);
        m.decompose(p, q, s);
        if (Math.hypot(p.x - zone.x, p.z - zone.z) > zone.r) continue;
        const rr = bs.radius * s.x;
        if (rr > 0.45 && rr < 2.8 && !zone.legs.some((l) => Math.hypot(p.x - l[0], p.z - l[1]) < 5)) out.push({ x: p.x, z: p.z, r: rr, cy: p.y + bs.center.y * s.y });
      }
    }
    return out;
  }
  put(im, i, x, y, z, yaw, sc, pitch = 0, roll = 0, sy = sc) {
    tmpE.set(pitch, yaw, roll); tmpQ.setFromEuler(tmpE); tmpP.set(x, y, z); tmpS.set(sc, sy, sc);
    tmpM.compose(tmpP, tmpQ, tmpS); im.setMatrixAt(i, tmpM);
  }
  setCol(im, i, c) { im.instanceColor.setXYZ(i, c.r, c.g, c.b); }

  spawn(zone) {
    this.zone = zone;
    let h = 7; for (const ch of zone.id) h = (h * 31 + ch.charCodeAt(0)) | 0;
    const rnd = mulberry(h), sb = this.ctx.seabed, bed = (x, z) => sb.heightAt(x, z);
    const m = this.m, main = zone.main, zs = main ? 1 : 0.7;
    const N = (n) => Math.max(1, Math.round(n * m * zs));
    const it = this.items = { sting: [], whip: [], eagle: [], guitar: [], flat: [], eel: [], cuke: [], lion: [], cuttle: [], snake: [], lobster: [], nudi: [], rocks: this.rocks(zone) };
    const rocks = it.rocks;
    const cnt = {};
    // rays
    const rays = (kind, n, nGlide, o) => {
      n = Math.min(n, this.cap[kind]);
      for (let i = 0; i < n; i++) {
        const [x, z] = this.spot(rnd, 7, 28), gl = i < nGlide;
        const r = { kind, sp: o, x, z, y: bed(x, z), h: rnd() * TAU, sc: o.sc[0] + rnd() * (o.sc[1] - o.sc[0]), speed: 0, hgt: o.bury * o.H * 1, amt: 0, state: gl ? 'glide' : 'bury', st: gl ? 10 + rnd() * 40 : 20 + rnd() * 80, lt: 0, ph: rnd() * TAU, pitch: 0, roll: 0, cyc: rnd() * 6, fl: 1, col: pick(rnd, COL[kind] || [new THREE.Color(1, 1, 1)]) };
        r.buryM = o.bury * o.H * r.sc; r.hgt = gl ? o.cruise : r.buryM;
        if (gl) { r.speed = o.speed; r.amt = 1; }
        it[kind].push(r);
      }
      cnt[kind] = it[kind].length;
    };
    rays('sting', N(7), Math.round(2 * Math.min(m, 1.5)), { H: 0.15, sc: [0.9, 1.5], bury: -0.75, cruise: 0.5, speed: 1.0, turn: 0.5, startle: 2.2, lands: 0.5, rest: [30, 120], glide: [20, 50], rad: 1.2, flapF: 1 });
    rays('whip', N(3), 1, { H: 0.13, sc: [1.2, 1.9], bury: -0.75, cruise: 0.55, speed: 0.9, turn: 0.4, startle: 2.6, lands: 0.5, rest: [30, 120], glide: [20, 50], rad: 1.4, flapF: 0.9 });
    rays('guitar', N(2), 1, { H: 0.1, sc: [1.4, 1.9], bury: -0.5, cruise: 0.3, speed: 0.75, turn: 0.45, startle: 2.0, lands: 0.6, rest: [40, 140], glide: [12, 30], rad: 1.2, flapF: 0.8 });
    rays('eagle', N(2), 99, { H: 0.075, sc: [1.0, 1.25], bury: 0, cruise: 2.2, speed: 2.1, turn: 0.28, startle: 0, lands: 0, rest: [1, 1], glide: [1, 1], rad: 2.8, flapF: 1 });
    for (const r of it.eagle) { r.hgt = 1.4 + rnd() * 2; r.speed = 2.1; }
    // flatfish
    for (let i = 0; i < Math.min(N(11), this.cap.flat); i++) {
      const [x, z] = this.spot(rnd, 6, 30);
      it.flat.push({ x, z, y: bed(x, z), h: rnd() * TAU, sc: 0.28 + rnd() * 0.16, state: 'rest', st: 10 + rnd() * 60, lt: 0, speed: 0, amt: 0, ph: rnd() * TAU, hgt: -0.04, col: new THREE.Color(0.7 + rnd() * 0.25, 0.68 + rnd() * 0.22, 0.6 + rnd() * 0.2) });
    }
    // garden eels: colonies on open sand
    const nCol = main ? 3 : 1, perCol = Math.floor(this.cap.eel / nCol);
    for (let c = 0; c < nCol; c++) {
      const [cx, cz] = this.spot(rnd, 8, 55), yaw = rnd() * TAU;
      for (let i = 0; i < perCol; i++) {
        const a = rnd() * TAU, r = Math.sqrt(rnd()) * 5.5, x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
        it.eel.push({ x, z, y: bed(x, z), yaw: yaw + (rnd() - 0.5) * 0.5, sc: 0.8 + rnd() * 0.5, ext: 0.0, thr: 3.5 + rnd() * 3, ph: rnd() * TAU, c: nudge(rnd) });
      }
    }
    // sea cucumbers
    for (let i = 0; i < N(46); i++) {
      const [x, z] = rnd() < 0.5 && rocks.length ? nearRock(rocks, rnd) : this.spot(rnd, 5, 24), sc = 0.3 + rnd() * 0.35;
      it.cuke.push({ x, z, y: bed(x, z) - 0.02, yaw: rnd() * TAU, sc, col: pick(rnd, COL.cuke), v: rnd() < 0.5 ? 0 : 1 });
    }
    // lionfish near rocks and jacket bases
    for (let i = 0; i < Math.min(N(8), this.cap.lion); i++) {
      let x, z, y;
      if (rocks.length && rnd() < 0.6) { const r = rocks[Math.floor(rnd() * rocks.length)], a = rnd() * TAU; x = r.x + Math.cos(a) * (r.r + 0.5); z = r.z + Math.sin(a) * (r.r + 0.5); y = Math.max(bed(x, z) + 0.6, r.cy + r.r * 0.3) + rnd() * 0.5; }
      else { const l = zone.legs[Math.floor(rnd() * zone.legs.length)], a = rnd() * TAU; x = l[0] + Math.cos(a) * (3.8 + rnd() * 2); z = l[1] + Math.sin(a) * (3.8 + rnd() * 2); y = bed(x, z) + 1 + rnd() * 3; }
      it.lion.push({ x, y, z, ph: rnd() * TAU, rad: 0.4 + rnd() * 0.5, spd: 0.07 + rnd() * 0.08, sc: 0.85 + rnd() * 0.4, col: pick(rnd, COL.lion) });
    }
    // cuttlefish
    for (let i = 0; i < Math.min(N(3), this.cap.cuttle); i++) {
      let x, z; if (rocks.length) { const r = rocks[Math.floor(rnd() * rocks.length)]; x = r.x + (rnd() - 0.5) * 3; z = r.z + (rnd() - 0.5) * 3; } else[x, z] = this.spot(rnd, 6, 20);
      it.cuttle.push({ x, z, ph: rnd() * TAU, rad: 1 + rnd() * 1.5, spd: 0.05 + rnd() * 0.05, hov: 0.55 + rnd() * 0.6, sc: 1.3 + rnd() * 0.4, col: new THREE.Color(1, 1, 1) });
    }
    // sea snakes
    for (let i = 0; i < Math.min(2, this.cap.snake); i++) {
      const [x, z] = this.spot(rnd, 8, 40);
      it.snake.push({ x, z, y: bed(x, z) + 1.2, h: rnd() * TAU, state: 'swim', st: 8 + rnd() * 25, pitch: 0, speed: 0.6, ph: rnd() * TAU, sc: 1.0 + rnd() * 0.3, col: new THREE.Color(1, 1, 1), hold: 0 });
    }
    // spiny lobsters: half under rocks, antennae out
    for (let i = 0; i < Math.min(rocks.length ? N(5) : 0, this.cap.lobster); i++) {
      const r = rocks[(i * 3 + Math.floor(rnd() * rocks.length)) % rocks.length], a = rnd() * TAU, sc = 1.0 + rnd() * 0.5;
      it.lobster.push({ x: r.x + Math.cos(a) * r.r * 0.8, z: r.z + Math.sin(a) * r.r * 0.8, yaw: -a - Math.PI / 2, sc, ph: rnd() * TAU, col: pick(rnd, COL.lobster), out: 0.0 });
    }
    // nudibranchs
    for (let i = 0; i < N(26); i++) {
      let x, z; if (rocks.length && rnd() < 0.7) { [x, z] = nearRock(rocks, rnd, 0.9); } else[x, z] = this.spot(rnd, 5, 20);
      it.nudi.push({ x, z, y: bed(x, z) + 0.01, yaw: rnd() * TAU, sc: 0.09 + rnd() * 0.07, col: pick(rnd, COL.nudi), ph: rnd() * TAU });
    }
    // fill static instanced meshes
    const setStatic = (im, list, f) => { im.count = Math.min(list.length, im.instanceMatrix.count); for (let i = 0; i < im.count; i++) f(list[i], i); im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; };
    const c1 = it.cuke.filter((c) => c.v === 0), c2 = it.cuke.filter((c) => c.v === 1);
    for (const [im, list] of [[this.cuke, c1], [this.cuke2, c2]]) setStatic(im, list, (c, i) => { this.put(im, i, c.x, c.y, c.z, c.yaw, c.sc); this.setCol(im, i, c.col); });
    setStatic(this.nudi, it.nudi, (c, i) => { this.put(this.nudi, i, c.x, c.y, c.z, c.yaw, c.sc); this.setCol(this.nudi, i, c.col); this.nudi.anim.setXYZW(i, 1, 1, c.ph, 0); });
    this.nudi.anim.needsUpdate = true;
    setStatic(this.lobster, it.lobster, (c, i) => { this.lobster.anim.setXYZW(i, 1, 1, c.ph, 0); this.setCol(this.lobster, i, c.col); });
    this.lobster.anim.needsUpdate = true;
    // sand dollars and shells scattered over the sand (more near the structures)
    const dl = [], sh = [], co = [];
    for (let i = 0; i < this.cap.dollar; i++) { const [x, z] = this.spot(rnd, 5, 40); dl.push({ x, z, yaw: rnd() * TAU, sc: 0.04 + rnd() * 0.04, col: pick(rnd, COL.dollar) }); }
    for (let i = 0; i < this.cap.shell; i++) { const [x, z] = this.spot(rnd, 5, 40); sh.push({ x, z, yaw: rnd() * TAU, sc: 0.04 + rnd() * 0.045, col: pick(rnd, COL.shell), tilt: (rnd() - 0.5) * 0.4 }); }
    for (let i = 0; i < this.cap.cone; i++) { const [x, z] = this.spot(rnd, 5, 40); co.push({ x, z, yaw: rnd() * TAU, sc: 0.05 + rnd() * 0.05, col: pick(rnd, COL.shell), tilt: 1.3 + rnd() * 0.3 }); }
    setStatic(this.dollar, dl, (c, i) => { this.put(this.dollar, i, c.x, bed(c.x, c.z) - 0.005, c.z, c.yaw, c.sc, 0, 0, c.sc * 0.5); this.setCol(this.dollar, i, c.col); });
    setStatic(this.shell, sh, (c, i) => { this.put(this.shell, i, c.x, bed(c.x, c.z) + 0.005, c.z, c.yaw, c.sc, c.tilt, c.tilt * 0.5); this.setCol(this.shell, i, c.col); });
    setStatic(this.cone, co, (c, i) => { this.put(this.cone, i, c.x, bed(c.x, c.z) + 0.01, c.z, c.yaw, c.sc, c.tilt); this.setCol(this.cone, i, c.col); });
    for (const k of ['sting', 'whip', 'eagle', 'guitar', 'flat', 'eel', 'lion', 'cuttle', 'snake']) this[k].count = it[k].length;
    this.counts = Object.fromEntries(Object.entries(it).map(([k, v]) => [k, v.length]));
    this.lobsterPlace();
  }
  lobsterPlace() {
    const bed = (x, z) => this.ctx.seabed.heightAt(x, z);
    this.items.lobster.forEach((l, i) => { this.put(this.lobster, i, l.x, bed(l.x, l.z) + 0.0, l.z, l.yaw, l.sc); });
    this.lobster.instanceMatrix.needsUpdate = true;
  }

  // ------------------------------------------------------------ per-frame behaviour
  steer(o, dt, turn, rad, look, margin) {
    const ob = this.ctx.obstacles, z = this.zone;
    tmpD.set(-Math.sin(o.h), 0, -Math.cos(o.h)); tmpP.set(o.x, o.y, o.z);
    const s = ob.steer(tmpP, tmpD, rad, { look, margin, self: 'seafloor' });
    let dx = tmpD.x + s.x * 1.4, dz = tmpD.z + s.z * 1.4;
    const dc = Math.hypot(o.x - z.x, o.z - z.z);
    if (dc > z.r * 0.85) { const k = Math.min(1, (dc - z.r * 0.85) / (z.r * 0.15)) * 1.5; dx += (z.x - o.x) / dc * k; dz += (z.z - o.z) / dc * k; }
    const want = Math.atan2(-dx, -dz), d = wrap(want - o.h), step = clamp(d, -turn * dt, turn * dt);
    o.h += step; o.turnRate = step / Math.max(dt, 1e-3);
  }
  move(o, dt, rad) {
    o.x += -Math.sin(o.h) * o.speed * dt; o.z += -Math.cos(o.h) * o.speed * dt;
    tmpP.set(o.x, o.y, o.z); this.ctx.obstacles.resolve(tmpP, rad, { self: 'seafloor' }); o.x = tmpP.x; o.z = tmpP.z;
  }
  updateRay(r, dt, cam, t) {
    const sp = r.sp, sb = this.ctx.seabed, bed = sb.heightAt(r.x, r.z), cd = Math.hypot(cam.x - r.x, cam.y - r.y, cam.z - r.z);
    r.st -= dt;
    const k = 1 - Math.exp(-dt * 3);
    if (r.kind === 'eagle') {
      r.cyc -= dt;
      if (r.cyc < 0) { r.fl = r.fl > 0.5 ? 0 : 1; r.cyc = r.fl ? 7 + Math.random() * 8 : 2 + Math.random() * 2.2; }
      r.amt = lerp(r.amt, r.fl ? 1 : 0.0, 1 - Math.exp(-dt * 1.6));
      r.speed = lerp(r.speed, sp.speed * (r.fl ? 1 : 0.88), k * 0.5);
      this.steer(r, dt, sp.turn, 2.8, 16, 7);
      r.h += Math.sin(t * 0.21 + r.ph) * 0.08 * dt;
      this.move(r, dt, 2.8);
      const tgt = bed + 1.4 + (1 + Math.sin(t * 0.07 + r.ph * 3)) * 1.4, oy = r.y;
      r.y = lerp(r.y, tgt, 1 - Math.exp(-dt * 0.6)); r.hgt = r.y - bed;
      r.pitch = clamp(((r.y - oy) / Math.max(dt, 1e-3)) / Math.max(0.5, r.speed), -0.4, 0.4) + 0.05 * (r.amt) * Math.sin(t * 5.2 + r.ph);
      r.roll = lerp(r.roll, clamp(-(r.turnRate || 0) * 2.2, -0.5, 0.5), k) + 0.0;
      return;
    }
    switch (r.state) {
      case 'bury':
        r.amt = lerp(r.amt, 0, k); r.speed = 0; r.hgt = lerp(r.hgt, r.buryM, k);
        if (r.st < 0 || (cd < sp.startle * r.sc && this.ctx.underwater.active)) this.lift(r);
        break;
      case 'lift':
        r.lt += dt; r.amt = lerp(r.amt, 1, k); r.hgt = lerp(r.hgt, sp.cruise, 1 - Math.exp(-dt * 2.4));
        r.speed = sp.speed * sstep(r.lt, 0.2, 1.8);
        this.steer(r, dt, sp.turn, sp.rad * r.sc, 10, 3); this.move(r, dt, sp.rad * r.sc);
        if (r.lt > 1.9) { r.state = 'glide'; r.st = sp.glide[0] + Math.random() * (sp.glide[1] - sp.glide[0]); }
        break;
      case 'glide':
        r.amt = lerp(r.amt, 1, k); r.speed = lerp(r.speed, sp.speed * (0.85 + 0.3 * Math.sin(t * 0.3 + r.ph)), k * 0.4);
        r.hgt = lerp(r.hgt, sp.cruise * (0.6 + 0.4 * Math.sin(t * 0.2 + r.ph)), k * 0.4);
        r.h += Math.sin(t * 0.37 + r.ph) * 0.12 * dt;
        this.steer(r, dt, sp.turn, sp.rad * r.sc, 12, 4); this.move(r, dt, sp.rad * r.sc);
        if (r.st < 0) { if (Math.random() < sp.lands) { r.state = 'land'; r.lt = 0; } else r.st = sp.glide[0] + Math.random() * (sp.glide[1] - sp.glide[0]); }
        break;
      case 'land':
        r.lt += dt; r.speed = lerp(r.speed, 0, 1 - Math.exp(-dt * 1.2)); r.amt = lerp(r.amt, 0.5, k);
        r.hgt = lerp(r.hgt, r.buryM - 0.01, 1 - Math.exp(-dt * (r.lt > 1.8 ? 2.6 : 0.9)));
        this.steer(r, dt, sp.turn, sp.rad * r.sc, 10, 3); this.move(r, dt, sp.rad * r.sc);
        if (r.lt > 1.8 && !r.puffed) { r.puffed = true; this.puffs.emit(r.x, bed, r.z, 9, 0.9 * r.sc, 0.25, 0.4 * r.sc, 2.2); }
        if (r.lt > 4.2) { r.state = 'bury'; r.speed = 0; r.puffed = false; r.st = sp.rest[0] + Math.random() * (sp.rest[1] - sp.rest[0]); }
        break;
    }
    const gy = bed + sp.H * r.sc * 0.4 + r.hgt;   // origin sits near mid-thickness; hgt = clearance above the sand (negative when buried)
    r.y = lerp(r.y, gy, 1 - Math.exp(-dt * 6));
    const ahead = sb.heightAt(r.x - Math.sin(r.h) * 1.2, r.z - Math.cos(r.h) * 1.2);
    r.pitch = lerp(r.pitch, clamp(Math.atan2(ahead - bed, 1.2), -0.3, 0.3), k);
    r.roll = lerp(r.roll, clamp(-(r.turnRate || 0) * 0.9, -0.3, 0.3), k);
  }
  lift(r) {
    r.state = 'lift'; r.lt = 0; r.puffed = false;
    const bed = this.ctx.seabed.heightAt(r.x, r.z);
    this.puffs.emit(r.x, bed, r.z, 26, 1.7 * r.sc, 0.7, 0.5 * r.sc, 3.2);
    if (r.kind !== 'eagle') r.h += (Math.random() - 0.5) * 1.2;
  }

  updateFlat(f, dt, cam) {
    const sb = this.ctx.seabed, bed = sb.heightAt(f.x, f.z), cd = Math.hypot(cam.x - f.x, cam.y - f.y, cam.z - f.z);
    f.st -= dt;
    if (f.state === 'rest') {
      f.amt = lerp(f.amt, 0, 1 - Math.exp(-dt * 4));
      if ((f.st < 0 && Math.random() < 0.5) || (cd < 1.8 && this.ctx.underwater.active)) {
        f.state = 'skit'; f.lt = 0; f.speed = 3.2 + Math.random() * 1.6;
        if (cd < 5) f.h = Math.atan2(-(f.x - cam.x), -(f.z - cam.z)) + (Math.random() - 0.5) * 1.4; else f.h += (Math.random() - 0.5) * 2.5;
        this.puffs.emit(f.x, bed, f.z, 7, 0.5, 0.45, 0.22, 1.6);
      } else if (f.st < 0) f.st = 15 + Math.random() * 60;
    } else {
      f.lt += dt; f.amt = 1; f.speed = lerp(f.speed, 0, 1 - Math.exp(-dt * 3.2));
      this.move(f, dt, 0.4);
      if (f.lt > 0.9) { f.state = 'rest'; f.speed = 0; f.st = 25 + Math.random() * 80; this.puffs.emit(f.x, bed, f.z, 5, 0.35, 0.2, 0.18, 1.4); }
    }
    f.y = bed + 0.012 * f.sc + (f.state === 'skit' ? 0.05 : 0);
  }

  update(dt, t, camera) {
    if (!this.zone) return;
    const ctx = this.ctx, cam = camera.position;
    this.acc += dt;
    if (this.acc > 2) { this.acc = 0; this.pickZone(cam); }
    const z = this.zone, far = Math.hypot(cam.x - z.x, cam.z - z.z) > z.r + 180;
    this.group.visible = !far && ctx.underwater.active;     // the sea is opaque from above
    if (far || !ctx.underwater.active) return;
    dt = Math.min(dt, 0.1); this.t += dt; T.value = this.t; const tt = this.t;
    const night = ctx.night || 0, it = this.items, sb = ctx.seabed;
    // rays
    for (const kind of ['sting', 'whip', 'guitar', 'eagle']) {
      const im = this[kind], list = it[kind];
      for (let i = 0; i < list.length; i++) {
        const r = list[i]; this.updateRay(r, dt, cam, tt);
        const sc = r.kind === 'guitar' ? r.sc : r.sc;
        this.put(im, i, r.x, r.y, r.z, r.h, sc, r.pitch, r.roll);
        this.setCol(im, i, r.col);
        const buried = r.state === 'bury';
        im.anim.setXYZW(i, r.amt, (r.sp.flapF || 1) * (r.state === 'glide' || r.state === 'lift' ? 1 : 0.7), r.ph, buried ? 1 : 0);
      }
      im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; im.anim.needsUpdate = true;
    }
    for (let i = 0; i < it.flat.length; i++) {
      const f = it.flat[i]; this.updateFlat(f, dt, cam);
      this.put(this.flat, i, f.x, f.y, f.z, f.h, f.sc, 0, 0); this.setCol(this.flat, i, f.col); this.flat.anim.setXYZW(i, f.amt, 1, f.ph, 0);
    }
    this.flat.instanceMatrix.needsUpdate = this.flat.instanceColor.needsUpdate = this.flat.anim.needsUpdate = true;
    // garden eels retract as the camera approaches (and at night)
    const eels = it.eel;
    if (eels.length) {
      const e0 = eels[0], near = Math.hypot(cam.x - e0.x, cam.z - e0.z) < z.r + 100;
      if (near) {
        for (let i = 0; i < eels.length; i++) {
          const e = eels[i], d = Math.hypot(cam.x - e.x, cam.y - e.y - 0.3, cam.z - e.z);
          const want = night > 0.7 ? 0 : d < e.thr ? 0 : 1;
          e.ext += clamp(want - e.ext, -dt * 5, dt * 0.35);
          this.put(this.eel, i, e.x, e.y - 0.01, e.z, e.yaw, e.sc, 0.0, 0.0);
          this.setCol(this.eel, i, tmpC.set(1, 1, 1));
          this.eel.anim.setXYZW(i, e.ext, 1, e.ph, 0);
        }
        this.eel.instanceMatrix.needsUpdate = this.eel.instanceColor.needsUpdate = this.eel.anim.needsUpdate = true;
      }
    }
    // lionfish: hovering, small loops
    it.lion.forEach((l, i) => {
      const a = l.ph + tt * l.spd * (night > 0.5 ? 1.8 : 1), x = l.x + Math.cos(a) * l.rad, zz = l.z + Math.sin(a * 1.1) * l.rad, y = l.y + Math.sin(tt * 0.6 + l.ph) * 0.12;
      const yaw = Math.atan2(Math.sin(a), -1.1 * Math.cos(a * 1.1)); l.wx = x; l.wz = zz; l.wy = y;
      this.put(this.lion, i, x, Math.max(y, sb.heightAt(x, zz) + 0.35), zz, yaw, l.sc, Math.sin(tt * 0.7 + l.ph) * 0.06, 0);
      this.setCol(this.lion, i, l.col); this.lion.anim.setXYZW(i, 1, 1, l.ph, 0);
    });
    this.lion.instanceMatrix.needsUpdate = this.lion.instanceColor.needsUpdate = this.lion.anim.needsUpdate = true;
    // cuttlefish: slow drifts, colour shimmer
    it.cuttle.forEach((c, i) => {
      const a = c.ph + tt * c.spd, x = c.x + Math.cos(a) * c.rad, zz = c.z + Math.sin(a) * c.rad * 0.8, y = sb.heightAt(x, zz) + c.hov + Math.sin(tt * 0.5 + c.ph) * 0.08;
      const dx = -Math.sin(a) * c.rad, dz = Math.cos(a) * c.rad * 0.8; c.wx = x; c.wz = zz; c.wy = y;
      this.put(this.cuttle, i, x, y, zz, Math.atan2(-dx, -dz) * (c.spd > 0 ? 1 : -1), c.sc, Math.sin(tt * 0.9 + c.ph) * 0.05, 0);
      const sh = 0.8 + 0.25 * Math.sin(tt * 0.9 + c.ph) * Math.sin(tt * 0.37 + i);
      this.cuttle.instanceColor.setXYZ(i, sh, sh * (0.95 + 0.1 * Math.sin(tt * 0.5 + i)), sh * 0.92);
      this.cuttle.anim.setXYZW(i, 1, 1, c.ph, 0);
    });
    this.cuttle.instanceMatrix.needsUpdate = this.cuttle.instanceColor.needsUpdate = this.cuttle.anim.needsUpdate = true;
    // sea snakes
    it.snake.forEach((s, i) => {
      this.updateSnake(s, dt, tt);
      this.put(this.snake, i, s.x, s.y, s.z, s.h, s.sc, s.pitch, 0);
      this.snake.anim.setXYZW(i, 1, 0.6 + s.speed * 0.5, s.ph, 0);
    });
    this.snake.instanceMatrix.needsUpdate = this.snake.anim.needsUpdate = true;
    // lobsters step out from the rocks at night (their antennae always wave)
    if (it.lobster.length) {
      const target = night > 0.5 ? 1 : 0;
      for (let i = 0; i < it.lobster.length; i++) {
        const l = it.lobster[i]; l.out += clamp(target - l.out, -dt * 0.1, dt * 0.1);
        const dx = Math.sin(l.yaw) * -1, dz = Math.cos(l.yaw) * -1, mx = l.x + dx * 0.25 * l.out * 0 , mz = l.z + dz * 0 ;
        void mx; void mz;
      }
    }
    this.puffs.update(dt);
    if ((this.cullN = ((this.cullN || 0) + 1) % 3) === 0) this.cullMeshes(cam);
  }

  // bounding sphere of each species' live instances -> real frustum culling (and a fog-distance cut) per mesh, instead of always drawing all
  cullMeshes(cam) {
    const maxD = Math.sqrt(Math.log(50)) / CONFIG.fogBelowDensity * ({ phone: 0.8, pc: 1, plus: 1.05 }[this.tier] || 1);
    for (const im of this.group.children) {
      if (!im.isInstancedMesh) continue;
      const n = im.count, a = im.instanceMatrix.array;
      if (!n) { im.visible = false; continue; }
      if (!im.geometry.boundingSphere) im.geometry.computeBoundingSphere();
      let cx = 0, cy = 0, cz = 0, ms = 0;
      for (let i = 0; i < n; i++) { const o = i * 16; cx += a[o + 12]; cy += a[o + 13]; cz += a[o + 14]; const sx = Math.max(Math.abs(a[o]) + Math.abs(a[o + 1]) + Math.abs(a[o + 2]), Math.abs(a[o + 4]) + Math.abs(a[o + 5]) + Math.abs(a[o + 6])); if (sx > ms) ms = sx; }
      cx /= n; cy /= n; cz /= n;
      let r = 0; for (let i = 0; i < n; i++) { const o = i * 16; r = Math.max(r, Math.hypot(a[o + 12] - cx, a[o + 13] - cy, a[o + 14] - cz)); }
      const bs = im.geometry.boundingSphere;
      r += (bs.radius + bs.center.length()) * Math.max(1, ms) * 1.15 + 0.5;
      if (!im.boundingSphere) im.boundingSphere = new THREE.Sphere();
      im.boundingSphere.center.set(cx, cy, cz); im.boundingSphere.radius = r;
      im.frustumCulled = true;
      im.visible = Math.hypot(cx - cam.x, cy - cam.y, cz - cam.z) - r < maxD;
    }
  }

  updateSnake(s, dt, t) {
    const sb = this.ctx.seabed, bed = sb.heightAt(s.x, s.z), k = 1 - Math.exp(-dt * 1.5);
    s.st -= dt;
    let vy = 0, hs = 0.6;
    if (s.state === 'swim') {
      const ty = bed + 1.0 + 0.9 * Math.sin(t * 0.17 + s.ph);
      vy = clamp((ty - s.y) * 0.5, -0.4, 0.4); hs = 0.55 + 0.25 * Math.sin(t * 0.3 + s.ph);
      if (s.st < 0) { s.state = 'rise'; }
    } else if (s.state === 'rise') {
      vy = 1.3; hs = 0.45;
      if (s.y > -0.5) { s.state = 'breathe'; s.hold = 4 + Math.random() * 2; }
    } else if (s.state === 'breathe') {
      vy = 0; hs = 0.2; s.hold -= dt; s.y = lerp(s.y, -0.12, k);
      if (s.hold < 0) { s.state = 'dive'; }
    } else if (s.state === 'dive') {
      vy = -1.4; hs = 0.45;
      if (s.y < bed + 3) { s.state = 'swim'; s.st = 25 + Math.random() * 50; }
    }
    s.speed = lerp(s.speed, hs, k);
    s.y += vy * dt;
    s.h += Math.sin(t * 0.43 + s.ph) * 0.2 * dt;
    s.o = s.o || { x: 0, z: 0 }; this.steer(s, dt, 0.6, 1.0, 10, 4);
    this.move(s, dt, 1.0);
    const ptarget = clamp(Math.atan2(vy, Math.max(0.2, s.speed)), -1.2, 1.2);
    s.pitch = lerp(s.pitch, ptarget, k);
  }

  // ------------------------------------------------------------ debug
  list(kind) { return (this.items[kind] || []).map((o, i) => ({ i, x: +o.x.toFixed(2), y: +(o.y ?? 0).toFixed(2), z: +o.z.toFixed(2), state: o.state })); }
  // camera pose looking at an animal: returns {pos, target}
  focus(kind, i = 0, dist = 3, elev = 1) {
    const o = (this.items[kind] || [])[i]; if (!o) return null;
    const ox = o.wx ?? o.x, oz = o.wz ?? o.z, y = o.wy ?? o.y ?? this.ctx.seabed.heightAt(ox, oz);
    const hd = o.h ?? o.yaw ?? 0, fx = -Math.sin(hd), fz = -Math.cos(hd);   // in front of the animal, a little to the side
    return { pos: [ox + fx * dist * 0.9 - fz * dist * 0.4, y + elev, oz + fz * dist * 0.9 + fx * dist * 0.4], target: [ox, y, oz] };
  }
  liftAll() { for (const k of ['sting', 'whip', 'guitar']) for (const r of this.items[k]) if (r.state === 'bury') this.lift(r); }
  stats() { return { tier: this.tier, zone: this.zone && this.zone.id, counts: this.counts, drawCalls: this.group.children.filter((c) => c.isInstancedMesh && c.count > 0).length + 1 }; }
}

function nudge(rnd) { return rnd(); }
function nearRock(rocks, rnd, f = 1.1) {
  const r = rocks[Math.floor(rnd() * rocks.length)], a = rnd() * TAU, d = r.r * f + rnd() * 0.5;
  return [r.x + Math.cos(a) * d, r.z + Math.sin(a) * d];
}

export function setupSeaFloor(ctx) {
  const sf = new SeaFloor(ctx);
  sf.pickZone(ctx.camera.position);
  if (!sf.zone) sf.spawn(sf.zones()[0]);
  return sf;
}
