// Platform fluorescent light fittings (1.2 m weatherproof linear tubes, IP66 diffuser).
// Positions are found procedurally: vertical rays from the walkable deck points find ceilings and beam
// undersides 2.2-5 m above, and horizontal rays find module walls beside the walkways. Rendered as three
// instanced draw calls in total: fittings (housing + emissive diffuser), additive glow halos (billboards
// that keep the lights visible from hundreds of metres) and additive light pools on the deck below.
// Night and flicker are done in the shaders, so the per-frame CPU cost is a few uniforms.
import * as THREE from 'three';

const LEN = 1.2;
const FLOOR_MAT = /^(steel_deck|grating)/;
const NO_MOUNT = /^(grating|net|glass|emit_|helideck|jacket|anode)/;
const SKIP_NODE = /^(crane_|windsock|lamp_)/;
const CELL = 2;
const MAX_WH_SLOTS = 20, WH_EACH = 8;
const BUDGET = { cpp: [200, 90], lq: [90, 40], bridge: [0, 14] };       // [ceiling, wall] at the maximum count
const TIER_FRAC = { phone: 0.42, pc: 0.82, plus: 1 };
const WH_TIER = { phone: 3, pc: 6, plus: 8 };

function rng(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// ------------------------------------------------------------------ triangle soup with an xz bin grid
export class Soup {
  constructor(roots) {
    const P = [], mat = [], rid = [], names = [];
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    roots.forEach((root, ri) => {
      root.updateMatrixWorld(true);
      root.traverse((o) => {
        if (!o.isMesh || !o.visible || o.isInstancedMesh) return;
        for (let p = o; p; p = p.parent) if (SKIP_NODE.test(p.name)) return;
        const pos = o.geometry.attributes.position, idx = o.geometry.index;
        const n = idx ? idx.count : pos.count;
        const mn = (o.material && o.material.name) || ''; let mi = names.indexOf(mn); if (mi < 0) { mi = names.length; names.push(mn); }
        for (let i = 0; i < n; i += 3) {
          const i0 = idx ? idx.getX(i) : i, i1 = idx ? idx.getX(i + 1) : i + 1, i2 = idx ? idx.getX(i + 2) : i + 2;
          a.fromBufferAttribute(pos, i0).applyMatrix4(o.matrixWorld); b.fromBufferAttribute(pos, i1).applyMatrix4(o.matrixWorld); c.fromBufferAttribute(pos, i2).applyMatrix4(o.matrixWorld);
          P.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z); mat.push(mi); rid.push(ri);
        }
      });
    });
    this.T = new Float32Array(P); this.M = Uint8Array.from(mat); this.R = Uint8Array.from(rid); this.names = names;
    this.noMount = names.map((n) => NO_MOUNT.test(n)); this.isFloor = names.map((n) => FLOOR_MAT.test(n));
    const nT = this.T.length / 9, T = this.T;
    this.bins = new Map(); this.cache = new Map();
    this.N = new Float32Array(nT * 3);
    for (let t = 0; t < nT; t++) {
      const o = t * 9;
      const ux = T[o + 3] - T[o], uy = T[o + 4] - T[o + 1], uz = T[o + 5] - T[o + 2], vx = T[o + 6] - T[o], vy = T[o + 7] - T[o + 1], vz = T[o + 8] - T[o + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1;
      this.N[t * 3] = nx / l; this.N[t * 3 + 1] = ny / l; this.N[t * 3 + 2] = nz / l;
      const i0 = Math.floor(Math.min(T[o], T[o + 3], T[o + 6]) / CELL), i1 = Math.floor(Math.max(T[o], T[o + 3], T[o + 6]) / CELL);
      const j0 = Math.floor(Math.min(T[o + 2], T[o + 5], T[o + 8]) / CELL), j1 = Math.floor(Math.max(T[o + 2], T[o + 5], T[o + 8]) / CELL);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = i * 4096 + j; let L = this.bins.get(k); if (!L) this.bins.set(k, L = []); L.push(t); }
    }
  }
  bin(x, z) { return this.bins.get(Math.floor(x / CELL) * 4096 + Math.floor(z / CELL)); }

  // all surfaces crossed by a vertical line at (x, z) -> [{ y, t }] sorted by height
  column(x, z) {
    const key = (Math.round(x * 50) + 16384) * 65536 + Math.round(z * 50) + 16384;
    let out = this.cache.get(key); if (out) return out;
    out = []; this.cache.set(key, out);
    const L = this.bin(x, z); if (!L) return out;
    const T = this.T;
    for (const t of L) {
      const o = t * 9;
      const ax = T[o], az = T[o + 2], bx = T[o + 3], bz = T[o + 5], cx = T[o + 6], cz = T[o + 8];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz); if (Math.abs(d) < 1e-9) continue;
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d, w = 1 - u - v;
      if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
      out.push({ y: u * T[o + 1] + v * T[o + 4] + w * T[o + 7], t });
    }
    out.sort((p, q) => p.y - q.y); return out;
  }

  // nearest hit of a horizontal ray (dx, dz unit) at height y: { d, t } or null. Double sided.
  rayH(x, y, z, dx, dz, maxD) {
    const T = this.T; let best = null;
    let lastL = null;
    for (let s = 0; s <= maxD + CELL; s += CELL * 0.5) {
      const L = this.bin(x + dx * Math.min(s, maxD), z + dz * Math.min(s, maxD)); if (!L || L === lastL) continue; lastL = L;
      for (const t of L) {
        const o = t * 9;
        const e1x = T[o + 3] - T[o], e1y = T[o + 4] - T[o + 1], e1z = T[o + 5] - T[o + 2], e2x = T[o + 6] - T[o], e2y = T[o + 7] - T[o + 1], e2z = T[o + 8] - T[o + 2];
        // dir = (dx, 0, dz)
        const px = -dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y;
        const det = e1x * px + e1y * py + e1z * pz; if (Math.abs(det) < 1e-9) continue;
        const inv = 1 / det, tx = x - T[o], ty = y - T[o + 1], tz = z - T[o + 2];
        const u = (tx * px + ty * py + tz * pz) * inv; if (u < 0 || u > 1) continue;
        const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
        const v = (dx * qx + dz * qz) * inv; if (v < 0 || u + v > 1) continue;
        const d = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (d > 0.01 && d <= maxD && (!best || d < best.d)) best = { d, t };
      }
    }
    return best;
  }
}

// ------------------------------------------------------------------ candidate search
// ceiling mounts above walkable floor points (steel_deck / grating, facing up)
function* findCandidates(soup, ri, bounds, R) {
  const ceil = [], floors = [];
  const { N } = soup;
  for (let x = bounds.min.x; x <= bounds.max.x; x += 1) {
    for (let z = bounds.min.z; z <= bounds.max.z; z += 1) {
      yield;
      const col = soup.column(x, z); if (col.length < 2) continue;
      for (let k = 0; k < col.length; k++) {
        const f = col[k], ft = f.t;
        if (soup.R[ft] !== ri || !soup.isFloor[soup.M[ft]] || N[ft * 3 + 1] < 0.7 || f.y < 12) continue;
        floors.push([x, f.y, z]);
        // first surface above the head-height band must be an underside 2.2-5 m up
        let up = -1;
        for (let m = k + 1; m < col.length; m++) if (col[m].y > f.y + 0.15) { up = m; break; }
        if (up < 0) continue;
        const c = col[up], gap = c.y - f.y;
        if (gap < 2.2 || gap > 7.7 || N[c.t * 3 + 1] > -0.5 || soup.noMount[soup.M[c.t]]) continue;
        // pick the direction in which the ceiling is continuous
        const supp = (dx, dz, ext) => {
          let ok = 0;
          for (let s = -ext; s <= ext + 1e-6; s += 0.3) for (const off of [-0.12, 0, 0.12]) {
            const px = x + dx * s - dz * off, pz = z + dz * s + dx * off;
            const cc = soup.column(px, pz); let good = false;
            for (const h of cc) { if (h.y <= f.y + 0.15) continue; good = Math.abs(h.y - c.y) < 0.04 && N[h.t * 3 + 1] < -0.5 && !soup.noMount[soup.M[h.t]]; break; }
            if (!good) return -1; ok++;
          }
          return ok;
        };
        const sx = supp(1, 0, LEN / 2 + 0.05), sz = supp(0, 1, LEN / 2 + 0.05);
        if (sx < 0 && sz < 0) continue;
        let dir;
        if (sx >= 0 && sz >= 0) dir = (supp(1, 0, 2.4) >= 0) === (supp(0, 1, 2.4) >= 0) ? (R() < 0.5 ? 0 : 1) : (supp(1, 0, 2.4) >= 0 ? 0 : 1);
        else dir = sx >= 0 ? 0 : 1;
        // nothing taller than 1 m underneath the footprint (equipment, pipes)
        let blocked = false;
        for (let s = -0.6; s <= 0.61 && !blocked; s += 0.3) {
          const px = x + (dir === 0 ? s : 0), pz = z + (dir === 1 ? s : 0);
          for (const h of soup.column(px, pz)) if (h.y > f.y + 1.0 && h.y < c.y - 0.06) { blocked = true; break; }
        }
        if (blocked) continue;
        // pool size: shrinks near deck edges so the glow does not hang in the air
        let on = 0;
        for (let a = 0; a < 8; a++) {
          const px = x + Math.cos(a * 0.785) * 2.2, pz = z + Math.sin(a * 0.785) * 2.2;
          if (soup.column(px, pz).some((h) => Math.abs(h.y - f.y) < 0.1 && soup.isFloor[soup.M[h.t]])) on++;
        }
        ceil.push({ kind: 'ceil', x, y: c.y, z, nx: 0, ny: -1, nz: 0, tx: dir === 0 ? 1 : 0, tz: dir === 0 ? 0 : 1, fy: f.y, pool: 0.45 + 0.55 * on / 8, ri });
      }
    }
  }
  return { ceil, floors };
}

function* findWalls(soup, ri, floors, R) {
  const out = [], { N } = soup;
  const keep = Math.min(1, 900 / Math.max(1, floors.length)), pick = floors.filter(() => R() < keep);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (const [x, fy, z] of pick) {
    yield;
    for (const hgt of [2.3, 3.0, 3.7]) for (const [dx, dz] of dirs) {
      const y = fy + hgt;
      const h = soup.rayH(x, y, z, dx, dz, 2.2);
      if (!h || h.d < 0.25) continue;
      const t = h.t; if (Math.abs(N[t * 3 + 1]) > 0.2 || soup.noMount[soup.M[t]] || soup.R[t] !== ri) continue;
      let nx = N[t * 3], nz = N[t * 3 + 2]; const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
      if (nx * dx + nz * dz > 0) { nx = -nx; nz = -nz; }          // face the walkway
      if (nx * -dx + nz * -dz < 0.9) continue;                      // wall roughly perpendicular to the ray
      // wall must be flat and unobstructed along the fitting and at the sides
      const tx = -nz, tz = nx; let ok = true;
      for (let k = -2; k <= 2 && ok; k++) for (const dy of [-0.08, 0.08]) {
        const hh = soup.rayH(x + tx * k * 0.325, y + dy, z + tz * k * 0.325, dx, dz, h.d + 0.5);
        if (!hh || Math.abs(hh.d - h.d) > 0.05 || soup.noMount[soup.M[hh.t]]) { ok = false; break; }
      }
      if (!ok) continue;
      out.push({ kind: 'wall', x: x + dx * h.d, y, z: z + dz * h.d, nx, ny: 0, nz, tx, tz, fy, pool: 0.5, ri });
    }
  }
  return out;
}

// poisson-like greedy selection
function spread(list, R, count, sMax, sMin, fixed = []) {
  const shuffled = list.slice();
  for (let i = shuffled.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }
  let best = [];
  for (let s = sMax; s >= sMin - 1e-6; s -= 0.25) {
    const chosen = [], s2 = s * s, hash = new Map();
    const key = (p) => `${Math.floor(p.x / s)},${Math.floor(p.y / s)},${Math.floor(p.z / s)}`;
    const near = (p) => { const ix = Math.floor(p.x / s), iy = Math.floor(p.y / s), iz = Math.floor(p.z / s); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) { const L = hash.get(`${ix + a},${iy + b},${iz + c}`); if (L) for (const q of L) if ((q.x - p.x) ** 2 + (q.y - p.y) ** 2 + (q.z - p.z) ** 2 < s2) return true; } return false; };
    const put = (p) => { const k = key(p); let L = hash.get(k); if (!L) hash.set(k, L = []); L.push(p); };
    fixed.forEach(put);
    for (const p of shuffled) { if (chosen.length >= count) break; if (near(p)) continue; chosen.push(p); put(p); }
    best = chosen;
    if (chosen.length >= count) break;
  }
  return best;
}

// ------------------------------------------------------------------ shaders
const NIGHT_GLSL = /* glsl */`
  float hs_hash(float n) { return fract(sin(n * 91.345) * 47453.5453); }
  // x = base brightness, y = mode: 0 steady, 1 flickering, 2 dead
  float hs_glow(vec2 L, float t, float id) {
    float g = L.x;
    if (L.y > 1.5) return 0.0;
    if (L.y > 0.5) {
      float s = floor(t * 7.0 + id);
      float on = step(0.35, hs_hash(s + id * 3.1));
      float fast = step(0.3, hs_hash(floor(t * 31.0) + id)) ;
      g *= mix(0.12, 1.0, on * mix(1.0, fast, step(0.8, hs_hash(s * 1.7 + id))));
    }
    return g;
  }`;

function fittingMaterial(uni) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.1 });
  m.userData.sh = null;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uni);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec2 aLight; attribute float aEmit; varying float vGlowE; uniform float uTime; uniform float uNight;\n${NIGHT_GLSL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n vGlowE = aEmit * (0.05 + uNight * 1.6) * hs_glow(aLight, uTime, float(gl_InstanceID));`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlowE;')
      .replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = vec3(0.72, 0.86, 1.0) * min(vGlowE * 4.0, 3.2);');
  };
  m.customProgramCacheKey = () => 'hs-platformlights-fit';
  return m;
}

// The renderer uses a logarithmic depth buffer, so every custom shader must write depth with the logdepth chunks; without
// them these glows were depth-tested against the sea and structures with the wrong depth and showed or vanished with the background.
const withLogDepth = (vs, fs) => ({
  vs: '#include <common>\n#include <logdepthbuf_pars_vertex>\n' + vs.replace(/\}\s*$/, '  #include <logdepthbuf_vertex>\n}'),
  fs: '#include <common>\n#include <logdepthbuf_pars_fragment>\n' + fs.replace(/void main\(\) \{/, 'void main() {\n  #include <logdepthbuf_fragment>')
});

function additiveMaterial(uni, vs0, fs0) {
  const { vs, fs } = withLogDepth(vs0, fs0);
  return new THREE.ShaderMaterial({
    uniforms: uni, vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
  });
}

const HALO_VS = /* glsl */`
  attribute vec2 aLight; uniform float uTime; uniform float uNight; uniform float uFog; varying vec2 vUv; varying float vI;
  ${NIGHT_GLSL}
  void main() {
    vUv = position.xy * 2.0;
    vec4 c = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float d = max(1.0, -c.z);
    float g = hs_glow(aLight, uTime, float(gl_InstanceID));
    // close up the glow is a small soft bloom around the fitting (the tube itself is the bright line); with distance it
    // grows into a sparkle that keeps a platform visible from hundreds of metres
    float size = clamp(d * 0.011, 0.38, 30.0);
    float near = smoothstep(5.0, 70.0, d);
    vI = uNight * g * mix(0.1, 1.0, near * near) * (1.0 - 0.75 * (1.0 - exp(-uFog * uFog * d * d)));
    vec4 mv = c + vec4(position.xy * size * 2.0, 0.0, 0.0);
    gl_Position = projectionMatrix * mv;
    if (g < 0.01 || vI < 0.002) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }`;
const HALO_FS = /* glsl */`
  varying vec2 vUv; varying float vI;
  void main() {
    float r2 = dot(vUv, vUv); if (r2 > 1.0) discard;
    float core = exp(-r2 * 14.0), glow = exp(-r2 * 4.0) * 0.28 + (1.0 - r2) * (1.0 - r2) * 0.05;
    gl_FragColor = vec4(vec3(0.74, 0.88, 1.0) * (core * 7.0 + glow * 2.0) * vI, 1.0);
  }`;
const POOL_VS = /* glsl */`
  attribute vec2 aLight; uniform float uTime; uniform float uNight; uniform float uFog; varying vec2 vUv; varying float vI;
  ${NIGHT_GLSL}
  void main() {
    vUv = position.xy * 2.0;
    vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    float d = -mv.z;
    vI = uNight * hs_glow(aLight, uTime, float(gl_InstanceID)) * (1.0 - 0.8 * (1.0 - exp(-uFog * uFog * d * d)));
    gl_Position = projectionMatrix * mv;
  }`;
const POOL_FS = /* glsl */`
  varying vec2 vUv; varying float vI;
  void main() {
    float r2 = dot(vUv, vUv); if (r2 > 1.0) discard;
    float f = (1.0 - r2); f *= f;
    gl_FragColor = vec4(vec3(0.62, 0.78, 1.0) * f * 0.2 * vI, 1.0);
  }`;

// ------------------------------------------------------------------ the system
export class PlatformLights {
  constructor(ctx) {
    this.ctx = ctx; this.group = new THREE.Group(); this.group.name = 'platform_lights';
    this.main = []; this.whp = []; this.stats = {};
    this.uni = { uTime: { value: 0 }, uNight: { value: 0 }, uFog: { value: 0.002 } };
    this.tier = ctx.quality.tierName;
    this.seaPts = [];
  }

  // find mount points on the three fixed structures and on one wellhead platform
  *run() {
    const t0 = performance.now();
    const f = this.ctx.field, R = rng(7311);
    const roots = [f.cpp, f.lq, f.bridge], names = ['cpp', 'lq', 'bridge'];
    const soup = new Soup(roots); this.stats.soupMs = Math.round(performance.now() - t0);
    const picked = [];
    for (let ri = 0; ri < roots.length; ri++) {
      const bb = new THREE.Box3().setFromObject(roots[ri]);
      const tc = performance.now();
      const { ceil, floors } = yield* findCandidates(soup, ri, bb, R);
      const tw = performance.now();
      const walls = yield* findWalls(soup, ri, floors, R);
      this.stats[names[ri] + 'Ms'] = [Math.round(tw - tc), Math.round(performance.now() - tw)];
      const [bc, bw] = BUDGET[names[ri]];
      const c = spread(ceil, R, bc, 7, 3);
      const w = spread(walls, R, bw, 6, 3, c);
      this.stats[names[ri]] = { ceilCand: ceil.length, wallCand: walls.length, ceil: c.length, wall: w.length };
      picked.push(...c, ...w);
      // clustered spots for sea reflections (platform centre and a few corners)
      const ctr = new THREE.Vector3(); bb.getCenter(ctr);
      this.seaPts.push({ ri, centre: new THREE.Vector3(ctr.x, 21, ctr.z), size: bb.getSize(new THREE.Vector3()) });
    }
    this.main = picked.map((p, i) => ({ ...p, id: i })).sort(() => R() - 0.5);

    // wellhead platform (local to its origin, the same for every instance)
    if (f.whpParts.length) {
      const holder = new THREE.Group();
      for (const im of f.whpParts) { const m = new THREE.Mesh(im.geometry, im.material); m.matrixAutoUpdate = false; m.matrix.copy(im.userData.local); holder.add(m); }
      holder.updateMatrixWorld(true);
      const ws = new Soup([holder]);
      const bb = new THREE.Box3().setFromObject(holder);
      const { ceil, floors } = yield* findCandidates(ws, 0, bb, R);
      const walls = yield* findWalls(ws, 0, floors, R);
      const c = spread(ceil, R, 5, 6, 3), w = spread(walls, R, 3, 5, 3, c);
      this.whp = [...c, ...w].sort(() => R() - 0.5);
      this.stats.whp = { ceil: c.length, wall: w.length };
    }
    this.buildMeshes();
    this.pack();
    this.stats.buildMs = Math.round(performance.now() - t0);
  }

  // time-sliced build (a few ms per frame), so start-up does not hitch
  start() {
    const g = this.gen = this.run(); this.built = false;
    const step = () => {
      if (this.built) return;
      const t = performance.now();
      while (performance.now() - t < 10) { if (g.next().done) { this.built = true; return; } }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    return this;
  }

  buildMeshes() {
    const cap = this.main.length + MAX_WH_SLOTS * WH_EACH;
    // fitting geometry: housing (grey) + diffuser (emissive); z is the emission direction, the mount face at z = 0
    const box = (sx, sy, sz, cx, cy, cz, col, emit) => {
      const g = new THREE.BoxGeometry(sx, sy, sz).translate(cx, cy, cz).toNonIndexed();
      const n = g.attributes.position.count;
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(Array.from({ length: n }, () => col).flat()), 3));
      g.setAttribute('aEmit', new THREE.BufferAttribute(new Float32Array(n).fill(emit), 1));
      return g;
    };
    const parts = [box(LEN, 0.1, 0.06, 0, 0, 0.03, [0.46, 0.5, 0.52], 0), box(LEN - 0.06, 0.075, 0.035, 0, 0, 0.0775, [0.9, 0.95, 1.0], 1),
      box(0.05, 0.11, 0.1, LEN / 2, 0, 0.05, [0.3, 0.32, 0.34], 0), box(0.05, 0.11, 0.1, -LEN / 2, 0, 0.05, [0.3, 0.32, 0.34], 0)];
    const merged = mergeGeos(parts);
    this.fit = new THREE.InstancedMesh(merged, fittingMaterial(this.uni), cap);
    this.fit.castShadow = false; this.fit.receiveShadow = true; this.fit.frustumCulled = false; this.fit.name = 'platform_light_fittings';
    const lightAttr = () => new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2);
    this.aLight = lightAttr();
    this.fit.geometry.setAttribute('aLight', this.aLight);

    const quad = new THREE.PlaneGeometry(1, 1); quad.setAttribute('aLight', this.aLight);
    this.halo = new THREE.InstancedMesh(quad, additiveMaterial(this.uni, HALO_VS, HALO_FS), cap);
    this.halo.frustumCulled = false; this.halo.renderOrder = 6; this.halo.name = 'platform_light_halos';
    const pq = new THREE.PlaneGeometry(1, 1); pq.setAttribute('aLight', this.aLight);
    this.pool = new THREE.InstancedMesh(pq, additiveMaterial(this.uni, POOL_VS, POOL_FS), cap);
    this.pool.frustumCulled = false; this.pool.renderOrder = 5; this.pool.name = 'platform_light_pools';
    for (const m of [this.fit, this.halo, this.pool]) { m.matrixAutoUpdate = false; m.count = 0; this.group.add(m); }
  }

  // write instance data for the current tier and wellheads
  pack() {
    const tier = this.ctx.quality.tierName; this.tier = tier;
    const nMain = Math.round(this.main.length * (TIER_FRAC[tier] ?? 1));
    const whEach = Math.min(WH_TIER[tier] ?? 6, this.whp.length);
    const wells = this.ctx.field.wellheads;
    let i = 0;
    const m = new THREE.Matrix4(), x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3(), pm = new THREE.Matrix4();
    const put = (p, ox, oy, oz, uid) => {
      z.set(p.nx, p.ny, p.nz); x.set(p.tx, 0, p.tz); y.crossVectors(z, x);
      m.makeBasis(x, y, z).setPosition(p.x + ox, p.y + oy, p.z + oz);
      this.fit.setMatrixAt(i, m);
      // halo sits a little off the diffuser
      pm.makeTranslation(p.x + ox + p.nx * 0.12, p.y + oy + p.ny * 0.12, p.z + oz + p.nz * 0.12); this.halo.setMatrixAt(i, pm);
      // pool: on the deck below a ceiling fitting, a wall wash beside a wall fitting
      const s = 5.2 * p.pool;
      if (p.kind === 'ceil') {
        // basis columns: X (long axis), Y (across), Z up -> the quad lies flat facing up
        pm.makeBasis(new THREE.Vector3(p.tx, 0, p.tz).multiplyScalar(s * 1.25), new THREE.Vector3(0, 0, 0).set(p.tz, 0, -p.tx).multiplyScalar(s * 0.85), new THREE.Vector3(0, 1, 0)).setPosition(p.x + ox, p.fy + oy + 0.04, p.z + oz);
      } else {
        pm.makeBasis(new THREE.Vector3(p.nz, 0, -p.nx).multiplyScalar(3.4), new THREE.Vector3(0, 2.6, 0), new THREE.Vector3(p.nx, 0, p.nz)).setPosition(p.x + ox + p.nx * 0.04, p.y + oy - 0.3, p.z + oz + p.nz * 0.04);
      }
      this.pool.setMatrixAt(i, pm);
      const h = Math.sin(uid * 12.9898) * 43758.5453, r = h - Math.floor(h);
      const mode = r < 0.035 ? 2 : r < 0.085 ? 1 : 0;           // a few dead and flickering tubes
      this.aLight.setXY(i, 0.82 + ((r * 977) % 1) * 0.28, mode);
      i++;
    };
    for (let k = 0; k < nMain; k++) put(this.main[k], 0, 0, 0, this.main[k].id + 1);
    wells.slice(0, MAX_WH_SLOTS).forEach((w, wi) => { for (let k = 0; k < whEach; k++) put(this.whp[k], w.x, 0, w.z, 5000 + wi * 31 + k); });
    for (const mesh of [this.fit, this.halo, this.pool]) { mesh.count = i; mesh.instanceMatrix.needsUpdate = true; }
    this.aLight.needsUpdate = true;
    this.stats[tier] = { main: nMain, whp: whEach * Math.min(wells.length, MAX_WH_SLOTS), total: i };
  }

  finishNow() { while (!this.built) if (this.gen.next().done) this.built = true; }   // (testing)

  // wellheads added / moved
  refreshWells() { if (this.fit) this.pack(); }

  // clustered reflection sources for the sea (a handful of lights, intensity scaled by night)
  seaLights(out) {
    const n = this.uni.uNight.value; if (n < 0.05 || !this.fit) return;
    const c = this.seaCol || (this.seaCol = new THREE.Color(0.75, 0.88, 1.0));
    for (const s of this.seaPts) out.push({ p: s.centre, c, i: 0.12 * n });
  }

  update(night, fogDensity, t, camY) {
    const u = this.uni;
    u.uTime.value = t; u.uNight.value = night; if (fogDensity !== undefined) u.uFog.value = fogDensity;
    this.group.visible = camY > -0.5;
    if (this.fit && this.ctx.quality.tierName !== this.tier) this.pack();
  }
}

function mergeGeos(list) {
  let n = 0; for (const g of list) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3), em = new Float32Array(n);
  let o = 0;
  for (const g of list) {
    const c = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); col.set(g.attributes.color.array, o * 3); em.set(g.attributes.aEmit.array, o);
    o += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3)); out.setAttribute('aEmit', new THREE.BufferAttribute(em, 1));
  return out;
}
