// Offshore workers: procedural variety on the shared crew model, a walkable-deck navigation grid that is
// precomputed from the platform meshes (no per-frame raycasts), and a light behaviour system (walking,
// inspecting, talking pairs, crane laydown crew). CrewFactory is also used for the helicopter passengers.
import * as THREE from 'three';
import { findNode } from '../core/assets.js';
import { LAYDOWN_SLOTS } from '../assets/cppmap.js';

const headingOf = (dx, dz) => Math.atan2(-dx, -dz);     // model nose is -Z
function angLerp(a, b, k) { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return a + d * k; }
const smooth = (t) => t * t * (3 - 2 * t);
const rnd = (a, b) => a + Math.random() * (b - a);
function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// =============================================================================== crew factory
const COVERALL = [0xe2611f, 0x1f4f8f, 0xc9282d, 0xd2aa1c, 0x2f6f4f, 0xd8d8d2, 0x3a3f47];
const HATS = [0xf2f2ee, 0xf2f2ee, 0xf2c200, 0x2b6fd0, 0xe2611f, 0x3a9a58];

export class CrewFactory {
  constructor(model) {
    this.model = model;
    let cov = null, hat = null;
    model.traverse((o) => { if (o.isMesh && o.material) { if (o.material.name === 'coverall') cov = o.material; else if (o.material.name === 'hardhat') hat = o.material; } });
    const variant = (base, hex) => {     // a few shared tinted copies, so every person does not need a material
      if (!base) return null;
      const m = base.clone(); m.color.setHex(hex);
      m.onBeforeCompile = base.onBeforeCompile; m.customProgramCacheKey = base.customProgramCacheKey;
      return m;
    };
    this.cov = COVERALL.map((h) => variant(cov, h));
    this.hat = HATS.map((h) => variant(hat, h));
    this.n = 0;
  }

  // a new person: random size / build / colours. Returns { obj, legs, arms, h, g, speed }.
  spawn(shadow = true) {
    const body = this.model.clone(true);
    const ci = Math.floor(Math.random() * this.cov.length), hi = Math.floor(Math.random() * this.hat.length);
    body.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = shadow; o.receiveShadow = false;
      if (o.material && o.material.name === 'coverall' && this.cov[ci]) o.material = this.cov[ci];
      else if (o.material && o.material.name === 'hardhat' && this.hat[hi]) o.material = this.hat[hi];
    });
    const obj = new THREE.Group(); obj.add(body);
    // height: short (~1.55 m) to tall (~1.95 m); build: thin, average, stocky or heavy
    const h = Math.random() < 0.5 ? rnd(0.86, 1.0) : rnd(1.0, 1.1) + (Math.random() < 0.25 ? rnd(0, 0.05) : 0);
    const builds = [[0.78, 0.8, 0.82], [1, 1, 1], [1.22, 1.2, 1.16], [1.5, 1.75, 1.3]];   // torso width, torso depth (belly), limb girth
    const b = builds[Math.random() < 0.2 ? 0 : Math.random() < 0.55 ? 1 : Math.random() < 0.6 ? 2 : 3];
    const jit = rnd(0.96, 1.04);
    const torso = findNode(body, 'crew_body'), legs = [findNode(body, 'leg_l'), findNode(body, 'leg_r')], arms = [findNode(body, 'arm_l'), findNode(body, 'arm_r')];
    if (torso) torso.scale.set(b[0] * jit, 1, b[1] * jit);
    for (const a of arms) if (a) { a.scale.set(b[2], 1, b[2]); a.position.x *= 0.15 + 0.85 * b[0] * jit; }   // shoulders follow the torso width
    for (const l of legs) if (l) { l.scale.set(b[2], 1, b[2]); l.position.x *= 0.3 + 0.7 * b[0]; }
    obj.scale.set(1, h, 1);
    const g = b[0];
    return { obj, legs, arms, h, g, speed: 1.15 * h * rnd(0.9, 1.15) / Math.sqrt(b[1]), phase: Math.random() * 6 };
  }
}


// =============================================================================== crowd: person-to-person avoidance
// Shared by the platform crew, the supply-vessel crew and the helicopter passengers. Every person is an "agent"
// (a disc on the deck plane); a coarse spatial hash per space gives O(n) neighbour queries, local steering keeps
// walkers out of everybody (sidestep / slow down / wait and yield) and a hard positional constraint guarantees no
// overlap, never moving anyone onto a cell that the space's walkable test refuses.
export const bodyRadius = (c) => (0.3 + 0.09 * c.g) * (0.92 + 0.08 * c.h);   // 0.37 m (slim) .. 0.45 m (heavy, tall)
export function turnYaw(yaw, want, k, maxStep) {         // damped, rate-limited heading change
  let d = want - yaw; d -= Math.PI * 2 * Math.round(d / (Math.PI * 2));
  let s = d * k; if (s > maxStep) s = maxStep; else if (s < -maxStep) s = -maxStep;
  return yaw + s;
}
// the steering state every agent carries (same shape for all, so the JIT stays monomorphic)
export function agentFields(id, r) {
  return { id, r, vx: 0, vz: 0, mv: false, side: 1, sideT: 0, wait: 0, sx: 0, sz: 1, sInit: false, blk: null, sf: 1, dx: 0, dz: 1, prio: 0, gid: -2, gt: 0, stx: 0, stz: 0, stT: 0, rp: 0, ucd: 0, file: false };
}

// who goes first when two people meet: someone on a job, then the lower id (deterministic, so the pair never both yield)
// a `file` agent (helicopter passengers walking a fixed lane) has absolute right of way: it never steers, and everybody else gives way
const wins = (a, n) => a.file !== n.file ? a.file : a.prio !== n.prio ? a.prio > n.prio : a.id < n.id;
// soft "shoulder brush": a has stopped caring about n (or about everybody, gid -1) for a moment
const brush = (a, n) => !a.file && !n.file && ((a.gt > 0 && (a.gid === -1 || a.gid === n.id)) || (n.gt > 0 && (n.gid === -1 || n.gid === a.id)));

export class CrewSpace {
  constructor(x0, z0, w, d, cell = 2) {
    this.x0 = x0; this.z0 = z0; this.cell = cell; this.nx = Math.ceil(w / cell); this.nz = Math.ceil(d / cell);
    this.head = new Int32Array(this.nx * this.nz).fill(-1); this.next = new Int32Array(128);
    this.ag = []; this.n = 0; this.nb = []; this.nn = 0;
    this.ok = null;            // (agent, x, z) => may this agent stand here? (set by the owner of the space)
  }
  begin() { this.head.fill(-1); this.n = 0; }
  add(a) {
    if (this.n >= this.next.length) { const m = new Int32Array(this.next.length * 2); m.set(this.next); this.next = m; }
    const i = this.n++; this.ag[i] = a;
    const c = this.cellOf(a.x, a.z); this.next[i] = this.head[c]; this.head[c] = i;
  }
  cellOf(x, z) {
    let i = Math.floor((x - this.x0) / this.cell), j = Math.floor((z - this.z0) / this.cell);
    i = i < 0 ? 0 : i >= this.nx ? this.nx - 1 : i; j = j < 0 ? 0 : j >= this.nz ? this.nz - 1 : j;
    return j * this.nx + i;
  }
  // everyone within `range` of (x, z) on roughly the same floor, into this.nb[0..nn)
  gather(a, x, z, range) {
    this.nn = 0;
    const c = this.cell, i0 = Math.max(0, Math.floor((x - range - this.x0) / c)), i1 = Math.min(this.nx - 1, Math.floor((x + range - this.x0) / c));
    const j0 = Math.max(0, Math.floor((z - range - this.z0) / c)), j1 = Math.min(this.nz - 1, Math.floor((z + range - this.z0) / c));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      for (let k = this.head[j * this.nx + i]; k >= 0; k = this.next[k]) {
        const n = this.ag[k]; if (n === a || Math.abs(n.y - a.y) > 1.5) continue;
        this.nb[this.nn++] = n;
      }
    }
    return this.nn;
  }
  // someone standing (not walking) on or right next to (x, z)
  occupant(a, x, z) {
    this.gather(a, x, z, 1.6);
    for (let k = 0; k < this.nn; k++) { const n = this.nb[k]; if (n.mv || n === a.partner) continue; const dx = n.x - x, dz = n.z - z; const m = a.r + n.r + 0.1; if (dx * dx + dz * dz < m * m) return n; }
    return null;
  }

  // move to (nx, nz) unless the space refuses it; slides along a refused edge; an agent that is already off the
  // walkable area may move freely (so it can get back)
  tryMove(a, nx, nz) {
    const ok = this.ok;
    if (!ok || ok(a, nx, nz)) { a.x = nx; a.z = nz; return true; }
    if (!ok(a, a.x, a.z)) { a.x = nx; a.z = nz; return true; }
    if (ok(a, nx, a.z)) { a.x = nx; return true; }
    if (ok(a, a.x, nz)) { a.z = nz; return true; }
    return false;
  }

  // Local steering for a walker that wants to go in direction (dx, dz) (unit). Writes a.dx/a.dz (smoothed, adjusted
  // heading), a.sf (speed factor 0..1), a.wait (seconds spent blocked) and a.blk (who is in the way).
  steer(a, dx, dz, dt) {
    this.gather(a, a.x, a.z, 2.8);
    const px = -dz, pz = dx, ok = this.ok;
    let ax = dx, az = dz, sf = 1, sepx = 0, sepz = 0, blk = null, stopped = false;
    for (let k = 0; k < this.nn; k++) {
      const n = this.nb[k]; if (n === a.partner || brush(a, n)) continue;
      const rx = n.x - a.x, rz = n.z - a.z, d = Math.sqrt(rx * rx + rz * rz) || 1e-3, sum = a.r + n.r;
      const fl = n.file, soft = sum + (fl ? 0.9 : 0.22);                // a file of passengers gets a wide berth
      if (d < soft) { const w = (soft - d) / soft * (fl ? 2.2 : n.mv ? 1 : 1.6); sepx -= rx / d * w; sepz -= rz / d * w; }   // personal space
      const ahead = rx * dx + rz * dz;
      if (ahead < 0 || ahead > (fl ? 3.2 : 2.4)) continue;
      const lat = rx * px + rz * pz;
      if (Math.abs(lat) >= sum + (fl ? 0.7 : 0.18)) continue;          // not in my way
      const nv = n.vx * dx + n.vz * dz;
      if (n.mv && nv > 0.25 && !fl) { const g = (ahead - sum - 0.3) / 1.0; if (g < sf) sf = g < 0 ? 0 : g; continue; }   // same way: keep a gap
      const head = n.mv && nv < -0.25;                                  // coming towards me
      const str = 1 - ahead / 2.4;
      if (a.sideT <= 0) a.side = head ? 1 : lat > 0 ? -1 : lat < 0 ? 1 : (a.id & 1) ? 1 : -1;   // head-on: both pass on the same hand; else away from it
      a.sideT = 1.0;                                                    // hysteresis: keep the chosen side
      let side = a.side;
      if (ok && !ok(a, a.x + px * side * 0.8 + dx * 0.6, a.z + pz * side * 0.8 + dz * 0.6)) {
        if (ok(a, a.x - px * side * 0.8 + dx * 0.6, a.z - pz * side * 0.8 + dz * 0.6)) { side = a.side = -side; }
        else {                                                          // no room either side: wait / yield
          blk = n;
          if (n.mv && wins(a, n)) { if (sf > 0.5) sf = 0.5; continue; }   // I have the way: keep going, the other one gives (and brushes past if it must)
          stopped = true; sf = 0;
          continue;
        }
      }
      ax += px * side * str * 1.8; az += pz * side * str * 1.8;
      if (Math.abs(lat) < sum * 0.9) { let g = (ahead - sum) / 1.6 + 0.25; g = g < 0.15 ? 0.15 : g > 1 ? 1 : g; if (g < sf) sf = g; }
      if (!blk) blk = n;
    }
    ax += sepx * 1.4; az += sepz * 1.4;
    let l = Math.hypot(ax, az) || 1; ax /= l; az /= l;
    if (!a.sInit) { a.sx = ax; a.sz = az; a.sInit = true; }
    else { const k = dt * 6 > 1 ? 1 : dt * 6; a.sx += (ax - a.sx) * k; a.sz += (az - a.sz) * k; l = Math.hypot(a.sx, a.sz) || 1; a.sx /= l; a.sz /= l; }
    a.dx = a.sx; a.dz = a.sz; a.sf = sf; a.blk = blk; a.sideT -= dt;
    if (a.gt > 0) a.gt -= dt;
    if ((stopped || sf < 0.12) && !(blk && blk.file)) a.wait += dt; else a.wait = a.wait > dt * 1.5 ? a.wait - dt * 1.5 : 0;
    // blocked for too long: brush past the blocker (small temporary overlap) rather than freeze for good
    if (a.wait > 1.8 && a.gt <= 0) { a.gid = blk && a.wait < 3.5 ? blk.id : -1; a.gt = 2.5; a.wait = 0.5; }
  }

  // progress watchdog for a walker that wants to move: 0 fine, 1 stuck ~1.5 s (owner should replan / pick another way /
  // accept a nearby spot), 2 stuck ~3 s (everybody becomes soft for a moment)
  stall(a, dt, wanting) {
    if (!wanting) { a.stT = 0; a.rp = 0; a.stx = a.x; a.stz = a.z; return 0; }
    const dx = a.x - a.stx, dz = a.z - a.stz;
    if (dx * dx + dz * dz > 0.09) { a.stx = a.x; a.stz = a.z; a.stT = 0; a.rp = 0; return 0; }
    a.stT += dt;
    if (a.stT > 3) { a.gid = -1; a.gt = 2.5; a.stT = 1.6; a.rp = 1; return 2; }
    if (a.stT > 1.5 && !a.rp) { a.rp = 1; return 1; }
    return 0;
  }

  // hard constraint: nobody stays overlapped (movers give way to standers; two movers share the correction)
  resolve(a, dt) {
    this.gather(a, a.x, a.z, 1.3);
    for (let k = 0; k < this.nn; k++) {
      const n = this.nb[k]; if (n === a.partner || a.file || brush(a, n)) continue;
      const rx = n.x - a.x, rz = n.z - a.z, d = Math.sqrt(rx * rx + rz * rz), sum = (a.r + n.r) * 0.97;
      if (d >= sum) continue;
      const ov = sum - d;
      let ux, uz; if (d > 1e-4) { ux = -rx / d; uz = -rz / d; } else { ux = Math.cos(a.id * 2.4); uz = Math.sin(a.id * 2.4); }
      let push;
      if (n.file) push = ov; else if (a.mv && n.mv) push = ov * (wins(a, n) ? 0.25 : 0.75); else if (a.mv) push = ov; else if (n.mv) continue; else push = Math.min(ov * 0.5, 0.5 * dt);   // two standers drift apart slowly
      if (!this.tryMove(a, a.x + ux * push, a.z + uz * push) && !n.mv && a.mv) this.tryMove(n, n.x - ux * ov * 0.5, n.z - uz * ov * 0.5);
    }
  }
}

// walking cycle on a spawned person
export function walkPose(c, phase, amount = 1) {
  const sw = Math.sin(phase) * 0.55 * amount;
  if (c.legs[0]) { c.legs[0].rotation.x = sw; c.legs[1].rotation.x = -sw; }
  if (c.arms[0]) { c.arms[0].rotation.x = -sw * 0.7; c.arms[1].rotation.x = sw * 0.7; }
}

// =============================================================================== deck navigation
const CELL = 0.5, MARGIN = 0.3, HEAD = 2.0, BAND0 = 0.3, BAND1 = 1.8;
const REGIONS = [[-34, 34, -34, 74], [-114, -70, -14, 26], [-78, -22, 0.5, 12]];   // CPP, LQ, bridge (x0, x1, z0, z1)
// walkable deck levels (metres): [y, label]; a floor within 0.35 m of one of these counts
const FLOOR_MAT = /^(steel_deck|grating)/;
const LEVELS = { cpp: [22, 29, 36], lq: [22, 28], bridge: [30] };

function collectTris(roots) {
  const out = [], mats = [], names = []; const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const skip = /^(crane_|windsock|lamp_)/;
  for (const root of roots) {
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (!o.isMesh || !o.visible) return;
      for (let p = o; p; p = p.parent) if (skip.test(p.name)) return;
      const pos = o.geometry.attributes.position, idx = o.geometry.index;
      const n = idx ? idx.count : pos.count;
      const mn = o.material && o.material.name || ''; let mi = names.indexOf(mn); if (mi < 0) { mi = names.length; names.push(mn); }
      for (let i = 0; i < n; i += 3) {
        const i0 = idx ? idx.getX(i) : i, i1 = idx ? idx.getX(i + 1) : i + 1, i2 = idx ? idx.getX(i + 2) : i + 2;
        a.fromBufferAttribute(pos, i0).applyMatrix4(o.matrixWorld); b.fromBufferAttribute(pos, i1).applyMatrix4(o.matrixWorld); c.fromBufferAttribute(pos, i2).applyMatrix4(o.matrixWorld);
        out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z); mats.push(mi);
      }
    });
  }
  return { T: new Float32Array(out), M: Uint8Array.from(mats), names };
}

// does triangle t overlap the xz box (cx, cz, half m)? separating-axis test, tolerant of vertical triangles
export function triBox(T, o, cx, cz, m) {
  const x0 = T[o] - cx, z0 = T[o + 2] - cz, x1 = T[o + 3] - cx, z1 = T[o + 5] - cz, x2 = T[o + 6] - cx, z2 = T[o + 8] - cz;
  if (Math.min(x0, x1, x2) > m || Math.max(x0, x1, x2) < -m || Math.min(z0, z1, z2) > m || Math.max(z0, z1, z2) < -m) return false;
  const ed = [[x1 - x0, z1 - z0], [x2 - x1, z2 - z1], [x0 - x2, z0 - z2]];
  for (const [ex, ez] of ed) {
    const nx = -ez, nz = ex; if (Math.abs(nx) + Math.abs(nz) < 1e-9) continue;
    const r = m * (Math.abs(nx) + Math.abs(nz));
    const p0 = nx * x0 + nz * z0, p1 = nx * x1 + nz * z1, p2 = nx * x2 + nz * z2;
    if (Math.min(p0, p1, p2) > r || Math.max(p0, p1, p2) < -r) return false;
  }
  return true;
}

export class DeckNav {
  constructor(roots) {
    const t0 = performance.now();
    const col = collectTris(roots); const T = this.T = col.T; this.M = col.M; this.names = col.names; const nT = T.length / 9;
    this.x0 = -118; this.z0 = -40; this.nx = Math.ceil(160 / CELL); this.nz = Math.ceil(120 / CELL);
    const { nx, nz, x0, z0 } = this;
    // bin triangles into cells (CSR)
    const cellRange = (o) => {
      const xa = Math.min(T[o], T[o + 3], T[o + 6]), xb = Math.max(T[o], T[o + 3], T[o + 6]), za = Math.min(T[o + 2], T[o + 5], T[o + 8]), zb = Math.max(T[o + 2], T[o + 5], T[o + 8]);
      return [Math.max(0, Math.floor((xa - MARGIN - x0) / CELL)), Math.min(nx - 1, Math.floor((xb + MARGIN - x0) / CELL)), Math.max(0, Math.floor((za - MARGIN - z0) / CELL)), Math.min(nz - 1, Math.floor((zb + MARGIN - z0) / CELL))];
    };
    const count = new Uint32Array(nx * nz + 1);
    for (let t = 0; t < nT; t++) { const [i0, i1, j0, j1] = cellRange(t * 9); for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) count[j * nx + i + 1]++; }
    for (let i = 0; i < nx * nz; i++) count[i + 1] += count[i];
    const fill = count.slice(0, nx * nz), list = new Uint32Array(count[nx * nz]);
    for (let t = 0; t < nT; t++) { const [i0, i1, j0, j1] = cellRange(t * 9); for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) list[fill[j * nx + i]++] = t; }
    this.count = count; this.list = list;
    // per level: walkable flag and floor height
    this.levels = []; this.byName = {};
    for (const [name, ys] of Object.entries(LEVELS)) for (const y of ys) this.levels.push({ name, y, walk: new Uint8Array(nx * nz), fy: new Float32Array(nx * nz), comp: new Int32Array(nx * nz).fill(-1) });
    // cells are scanned in time-sliced batches (work()) so start-up does not hitch
    this.queue = []; this.qi = 0; this.hits = []; this.done = false; this.ms = 0;
    for (const r of REGIONS) {
      const i0 = Math.floor((r[0] - x0) / CELL), i1 = Math.floor((r[1] - x0) / CELL), j0 = Math.floor((r[2] - z0) / CELL), j1 = Math.floor((r[3] - z0) / CELL);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.queue.push(i, j);
    }
    this.ms = performance.now() - t0;
  }

  // scan queued cells for about `budget` ms; returns true when finished
  work(budget) {
    if (this.done) return true;
    const t0 = performance.now();
    while (this.qi < this.queue.length) {
      for (let k = 0; k < 64 && this.qi < this.queue.length; k++, this.qi += 2) this.scanCell(this.queue[this.qi], this.queue[this.qi + 1], this.hits);
      if (performance.now() - t0 > budget) { this.ms += performance.now() - t0; return false; }
    }
    this.label(); this.done = true; this.ms += performance.now() - t0; this.queue = null;
    return true;
  }

  scanCell(i, j, hits) {
    const { T, nx, x0, z0 } = this, ci = j * nx + i;
    const px = x0 + (i + 0.5) * CELL, pz = z0 + (j + 0.5) * CELL;
    const s = this.count[ci], e = this.count[ci + 1]; if (s === e) return;
    hits.length = 0;
    for (let k = s; k < e; k++) {
      const o = this.list[k] * 9;
      const ax = T[o], ay = T[o + 1], az = T[o + 2], bx = T[o + 3], by = T[o + 4], bz = T[o + 5], cx = T[o + 6], cy = T[o + 7], cz = T[o + 8];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz); if (Math.abs(d) < 1e-9) continue;
      const u = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / d, v = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / d, w = 1 - u - v;
      if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
      const y = u * ay + v * by + w * cy;
      const nxx = (by - ay) * (cz - az) - (bz - az) * (cy - ay), nyy = (bz - az) * (cx - ax) - (bx - ax) * (cz - az), nzz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      const up = nyy / (Math.hypot(nxx, nyy, nzz) || 1) > 0.7;
      hits.push(y, up && FLOOR_MAT.test(this.names[this.M[this.list[k]]]) ? 1 : (up ? 2 : 0));
    }
    for (let a = 0; a < hits.length; a += 2) {
      if (hits[a + 1] !== 1) continue;
      const fy = hits[a];
      const L = this.levels.find((l) => Math.abs(l.y - fy) < 0.35 && !l.walk[ci] && this.regionOk(l.name, px, pz)); if (!L) continue;
      let clear = true;
      for (let b = 0; b < hits.length; b += 2) if (hits[b] > fy + 0.05 && hits[b] < fy + HEAD) { clear = false; break; }   // upward ray: nothing within 2 m
      if (!clear) continue;
      const m = CELL / 2 + MARGIN;
      for (let k = s; k < e && clear; k++) {
        const o = this.list[k] * 9;
        const lo = Math.min(T[o + 1], T[o + 4], T[o + 7]), hi = Math.max(T[o + 1], T[o + 4], T[o + 7]);
        if (hi < fy + BAND0 || lo > fy + BAND1) continue;
        if (triBox(T, o, px, pz, m)) clear = false;
      }
      if (clear) { L.walk[ci] = 1; L.fy[ci] = fy; }
    }
  }
  regionOk(name, x, z) { const r = REGIONS[name === 'cpp' ? 0 : name === 'lq' ? 1 : 2]; return x >= r[0] && x <= r[1] && z >= r[2] && z <= r[3]; }

  // connected components per level; small islands (equipment tops, roof scraps) are dropped
  label() {
    const { nx, nz } = this; const minCells = 30 / (CELL * CELL);
    for (const L of this.levels) {
      let id = 0; L.areas = [];
      for (let s = 0; s < nx * nz; s++) {
        if (!L.walk[s] || L.comp[s] >= 0) continue;
        const stack = [s], cells = []; L.comp[s] = id;
        while (stack.length) {
          const c = stack.pop(); cells.push(c);
          const ci = c % nx, cj = (c / nx) | 0;
          for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const ni = ci + di, nj = cj + dj; if (ni < 0 || nj < 0 || ni >= nx || nj >= nz) continue;
            const n = nj * nx + ni;
            if (L.walk[n] && L.comp[n] < 0 && Math.abs(L.fy[n] - L.fy[c]) < 0.1) { L.comp[n] = id; stack.push(n); }
          }
        }
        if (cells.length < minCells) for (const c of cells) { L.walk[c] = 0; L.comp[c] = -2; } else { L.areas.push(cells.length * CELL * CELL); id++; }
      }
    }
  }

  cellAt(x, z) { const i = Math.floor((x - this.x0) / CELL), j = Math.floor((z - this.z0) / CELL); return (i < 0 || j < 0 || i >= this.nx || j >= this.nz) ? -1 : j * this.nx + i; }

  // a straight segment is walkable if every step along it is a walkable cell at the same floor height
  segOK(L, ax, az, bx, bz) {
    const d = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(d / 0.2));
    const f0 = L.fy[this.cellAt(ax, az)];
    for (let k = 0; k <= n; k++) {
      const c = this.cellAt(ax + (bx - ax) * k / n, az + (bz - az) * k / n);
      if (c < 0 || !L.walk[c] || Math.abs(L.fy[c] - f0) > 0.1) return false;
    }
    return true;
  }
}

// waypoint graph over the walkable cells
function buildGraph(nav) {
  const R = mulberry32(20260);
  const nodes = [];
  nav.levels.forEach((L, li) => {
    const cells = []; for (let c = 0; c < L.walk.length; c++) if (L.walk[c]) cells.push(c);
    for (let i = cells.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [cells[i], cells[j]] = [cells[j], cells[i]]; }
    const mine = [];
    for (const c of cells) {
      const x = nav.x0 + ((c % nav.nx) + 0.5) * CELL, z = nav.z0 + (((c / nav.nx) | 0) + 0.5) * CELL;
      if (mine.some((n) => (n.x - x) ** 2 + (n.z - z) ** 2 < 3.2 * 3.2)) continue;
      const n = { x, z, y: L.fy[c], li, adj: [], id: nodes.length, grp: -1, plat: x < -72 ? 'lq' : (x < -34 && z < 14 && L.name === 'bridge') ? 'bridge' : L.name === 'bridge' ? 'bridge' : 'cpp' };
      if (L.name === 'lq') n.plat = 'lq'; else if (L.name === 'bridge') n.plat = 'bridge'; else n.plat = 'cpp';
      mine.push(n); nodes.push(n);
    }
  });
  for (const a of nodes) {
    const cand = nodes.filter((b) => b !== a && b.li === a.li && (b.x - a.x) ** 2 + (b.z - a.z) ** 2 < 14 * 14).sort((p, q) => ((p.x - a.x) ** 2 + (p.z - a.z) ** 2) - ((q.x - a.x) ** 2 + (q.z - a.z) ** 2));
    for (const b of cand) { if (a.adj.length >= 6) break; if (nav.segOK(nav.levels[a.li], a.x, a.z, b.x, b.z)) { if (!a.adj.includes(b)) a.adj.push(b); if (!b.adj.includes(a)) b.adj.push(a); } }
  }
  // connected groups; drop tiny ones
  let g = 0; const groups = [];
  for (const n of nodes) {
    if (n.grp >= 0) continue;
    const st = [n], mem = []; n.grp = g;
    while (st.length) { const c = st.pop(); mem.push(c); for (const o of c.adj) if (o.grp < 0) { o.grp = g; st.push(o); } }
    groups.push(mem); g++;
  }
  const keep = nodes.filter((n) => groups[n.grp].length >= 4);
  keep.forEach((n, i) => { n.id = i; n.adj = n.adj.filter((o) => groups[o.grp].length >= 4); });
  return { nodes: keep, groups: groups.filter((m) => m.length >= 4) };
}

function route(from, to) {      // BFS over the waypoint graph
  if (from === to) return [];
  const prev = new Map([[from, null]]); const q = [from];
  for (let h = 0; h < q.length; h++) {
    const c = q[h]; if (c === to) break;
    for (const o of c.adj) if (!prev.has(o)) { prev.set(o, c); q.push(o); }
  }
  if (!prev.has(to)) return [];
  const out = []; for (let c = to; c !== from; c = prev.get(c)) out.push(c);
  return out.reverse();
}

// =============================================================================== people
const COUNT = { phone: 12, pc: 24, plus: 36 };
const PAIRS = { phone: 1, pc: 3, plus: 4 };

export class People {
  constructor(ctx, crewModel) {
    this.ctx = ctx;
    this.group = new THREE.Group(); this.group.name = 'people';
    ctx.scene.add(this.group);
    const f = ctx.field;
    this.factory = ctx.crewFactory || (ctx.crewFactory = new CrewFactory(crewModel));
    this.nav = new DeckNav([f.cpp, f.lq, f.bridge]);
    this.nodes = []; this.persons = []; this.pairs = []; this.frame = 0; this.active = -1; this.ready = false;
    // crowd space (world xz of the platform); other crews that share it (helicopter passengers) list their agents in `ext`
    this.space = new CrewSpace(-118, -40, 160, 120, 2); this.ext = [];
    this.space.ok = (a, x, z) => { if (a.li === undefined) return true; const nav = this.nav, c = nav.cellAt(x, z); return c >= 0 && nav.levels[a.li].walk[c] === 1; };
  }

  finish() {
    this.nodes = buildGraph(this.nav).nodes; this.ready = true;
    if (!this.nodes.length) { console.warn('[people] no walkable deck found'); return; }
    this.spawnAll();
  }

  spawnAll() {
    const tier = this.ctx.quality.tierName, N = COUNT[tier] || 24, nPairs = PAIRS[tier] ?? 3;
    const shadow = tier !== 'phone';
    const byPlat = { cpp: [], lq: [], bridge: [] };
    for (const n of this.nodes) byPlat[n.plat].push(n);
    const used = new Set();
    const pick = (plat) => { const l = byPlat[plat].length ? byPlat[plat] : this.nodes; let n; for (let k = 0; k < 8; k++) { n = l[Math.floor(Math.random() * l.length)]; if (!used.has(n)) break; } used.add(n); return n; };
    const mk = (node) => {
      const c = this.factory.spawn(shadow);
      const p = { c, node, x: node.x, y: node.y, z: node.z, yaw: rnd(0, 6.28), state: 'stand', timer: rnd(0.5, 6), route: [], ri: 0, from: node, segT: 0, segLen: 1, gest: 0, gestT: rnd(1, 4), gestArm: 1, gestAmp: 0, kind: 'roam', acc: 0, prev: null, li: node.li };
      Object.assign(p, agentFields(this.persons.length, bodyRadius(c))); p.y = node.y;
      this.group.add(c.obj); this.persons.push(p); return p;
    };
    // crane/laydown crew first (they join the nearest group to the laydown slots when the vessel is alongside)
    const slot = LAYDOWN_SLOTS[0];
    const main = this.nodes.filter((n) => this.nav.levels[n.li].name === 'cpp' && Math.abs(n.y - 36) < 1);
    this.craneNodes = main.sort((a, b) => Math.hypot(a.x - slot[0], a.z - slot[1]) - Math.hypot(b.x - slot[0], b.z - slot[1])).slice(0, 3);
    const craneGrp = this.craneNodes[0] ? this.craneNodes[0].grp : -1;
    const share = { cpp: 0.5, lq: 0.32, bridge: 0.18 };
    const quota = { cpp: Math.round(N * share.cpp), lq: Math.round(N * share.lq), bridge: Math.max(1, Math.round(N * share.bridge)) };
    // talking pairs (counted as 2 people each), alternating between the CPP and the LQ
    this.pairs = [];
    const sites = this.talkSites();
    for (let i = 0; i < nPairs && sites.length; i++) {
      const plat = i % 2 ? 'lq' : 'cpp';
      const mine = sites.filter((s) => s.node.plat === plat && !used.has(s.node)); const s = (mine.length ? mine : sites)[Math.floor(Math.random() * (mine.length || sites.length))];
      used.add(s.node); const a = mk(s.node), b = mk(s.node); a.kind = b.kind = 'talk'; a.partner = b; b.partner = a;
      const pair = { a, b, site: s, state: 'walk', timer: 0 }; a.pair = b.pair = pair; this.pairs.push(pair);
      quota[plat] = Math.max(0, quota[plat] - 2);
      this.sendToSite(pair, s, true);
    }
    for (const plat of ['cpp', 'lq', 'bridge']) for (let i = 0; i < quota[plat]; i++) mk(pick(plat));
    // two of the cpp roamers are the laydown crew
    let n = 0; for (const p of this.persons) if (n < 2 && p.kind === 'roam' && p.node.plat === 'cpp' && p.node.grp === craneGrp) { p.crane = true; n++; }
    // order: roamers first, then pairs, so night hides the pairs first
    this.persons.sort((a, b) => (a.kind === 'talk') - (b.kind === 'talk'));
    this.persons.forEach((p) => { this.place(p); });
  }

  // pairs of adjacent positions for two people to chat
  talkSites() {
    const out = [], nav = this.nav;
    for (const n of this.nodes) {
      if (n.plat === 'bridge') continue;
      const L = nav.levels[n.li];
      for (let k = 0; k < 8; k++) {
        const ang = k * Math.PI / 4, dx = Math.cos(ang), dz = Math.sin(ang);
        if (nav.segOK(L, n.x - dx * 0.6, n.z - dz * 0.6, n.x + dx * 0.6, n.z + dz * 0.6)) { out.push({ node: n, ang }); break; }
      }
    }
    return out;
  }
  sendToSite(pair, site, instant) {
    pair.site = site; pair.state = 'walk'; pair.arrived = 0;
    for (const [p, sg] of [[pair.a, -1], [pair.b, 1]]) {
      p.siteX = site.node.x + Math.cos(site.ang) * 0.45 * sg; p.siteZ = site.node.z + Math.sin(site.ang) * 0.45 * sg; p.siteFace = headingOf(-Math.cos(site.ang) * sg, -Math.sin(site.ang) * sg);
      if (instant) { p.x = p.siteX; p.z = p.siteZ; p.y = site.node.y; p.node = site.node; p.yaw = p.siteFace; p.state = 'stand'; p.arrivedAtSite = true; p.timer = 1e9; p.face = p.siteFace; p.gestKind = 'talk'; }
      else { p.arrivedAtSite = false; this.walkTo(p, site.node); p.final = true; }
    }
    if (instant) { pair.state = 'talk'; pair.timer = rnd(15, 40); }
  }

  place(p) { p.c.obj.position.set(p.x, p.y, p.z); p.c.obj.rotation.y = p.yaw; }

  walkTo(p, node) {
    p.route = route(p.node, node); p.ri = 0; p.final = false;
    if (!p.route.length) { this.arrive(p); return; }
    this.nextSeg(p);
    p.state = 'walk';
  }
  nextSeg(p) { const t = p.route[p.ri]; p.from = p.node; p.segLen = Math.max(0.01, Math.hypot(t.x - p.x, t.z - p.z)); p.segT = 0; p.y0 = p.y; p.sx = p.x; p.sz = p.z; }

  // pick what to do next at a node
  arrive(p) {
    if (p.kind === 'talk') {
      p.state = 'walk'; p.route = []; p.toSite = true;   // final approach to the exact standing spot
      p.sx = p.x; p.sz = p.z; p.y0 = p.y; p.segLen = Math.max(0.01, Math.hypot(p.siteX - p.x, p.siteZ - p.z)); p.segT = 0;
      return;
    }
    if (p.job === 'crane') { p.state = 'stand'; p.timer = 4; p.face = headingOf(p.hookX - p.x, p.hookZ - p.z); p.gestKind = 'point'; return; }
    if (Math.random() < 0.6) {      // stop and inspect something
      p.state = 'stand'; p.timer = rnd(4, 12); p.face = Math.round(rnd(0, 4)) * Math.PI / 2 + rnd(-0.2, 0.2); p.gestKind = Math.random() < 0.5 ? 'point' : 'none';
    } else this.wander(p);
  }
  wander(p) {
    const opts = p.node.adj.filter((o) => o !== p.prev); const next = (opts.length ? opts : p.node.adj)[Math.floor(Math.random() * (opts.length || p.node.adj.length))];
    if (!next) { p.state = 'stand'; p.timer = 5; return; }
    p.route = [next]; p.ri = 0; p.prev = p.node; this.nextSeg(p); p.state = 'walk';
    if (Math.random() < 0.3 && p.node.adj.length > 1) {   // sometimes a longer trip across the deck
      const far = this.nodes.filter((n) => n.grp === p.node.grp && Math.hypot(n.x - p.x, n.z - p.z) > 12); if (far.length) this.walkTo(p, far[Math.floor(Math.random() * far.length)]);
    }
  }

  setActiveCount(n) {
    if (n === this.active) return; this.active = n;
    let used = 0;
    for (let i = 0; i < this.persons.length; i++) {
      const p = this.persons[i]; const on = i < n; p.on = on;
      if (!on) p.c.obj.visible = false;
    }
    for (const pr of this.pairs) { if (!(pr.a.on && pr.b.on)) pr.a.on = pr.b.on = false; used++; }
  }

  update(dt, t) {
    const ctx = this.ctx;
    if (!this.ready) { if (this.nav.work(5)) this.finish(); return; }
    if (!this.persons.length) return;
    const hide = ctx.underwater.active || ctx.activeScene !== ctx.scene;
    this.group.visible = !hide;
    if (hide) return;
    const night = ctx.sky.presetName === 'night';
    this.setActiveCount(night ? Math.max(4, Math.round(this.persons.length * 0.3)) : this.persons.length);
    this.frame++;
    // laydown crew while the vessel is alongside
    const alongside = ctx.vessel && ctx.vessel.state === 'ALONGSIDE';
    const cam = ctx.camera.position, sp = this.space;
    sp.begin();
    for (const p of this.persons) if (p.on) sp.add(p);
    for (const a of this.ext) sp.add(a);
    for (const p of this.persons) {
      if (!p.on) continue;
      if (p.crane) {
        if (alongside && p.job !== 'crane' && this.craneNodes.length) {
          p.job = 'crane'; const nd = this.craneNodes[Math.min(this.craneNodes.length - 1, p.craneIdx ?? (p.craneIdx = Math.floor(Math.random() * 3)))];
          const h = ctx.field.hookWorld(new THREE.Vector3()); p.hookX = h.x; p.hookZ = h.z;
          this.walkTo(p, nd);
        } else if (!alongside && p.job === 'crane') { p.job = null; this.wander(p); }
      }
      const dx = p.x - cam.x, dy = p.y - cam.y, dz = p.z - cam.z, d2 = dx * dx + dy * dy + dz * dz;
      const near = d2 < 90 * 90, mid = d2 < 220 * 220;
      p.acc += dt;
      if (!near && (p.acc < (mid ? 0.25 : 1.0))) continue;     // distance throttling: far people step coarsely
      let rem = Math.min(p.acc, 2); p.acc = 0;
      do { const s = rem > 0.1 ? 0.1 : rem; this.step(p, s, near); rem -= s; } while (rem > 1e-4);   // small sub-steps keep avoidance stable at high sim speed
      p.c.obj.visible = mid;
      if (mid) this.place(p);
    }
    // pairs
    for (const pr of this.pairs) {
      if (!pr.a.on) continue;
      if (pr.state === 'walk' && pr.a.arrivedAtSite && pr.b.arrivedAtSite) { pr.state = 'talk'; pr.timer = rnd(20, 45); }
      else if (pr.state === 'talk') {
        pr.timer -= dt;
        if (pr.timer <= 0) { const sites = this._sites || (this._sites = this.talkSites()); const s = sites[Math.floor(Math.random() * sites.length)]; if (s && this.nodes[0]) { const g = pr.site.node.grp; const ok = sites.filter((q) => q.node.grp === g && q.node !== pr.site.node); if (ok.length) this.sendToSite(pr, ok[Math.floor(Math.random() * ok.length)], false); else pr.timer = 20; } }
      }
    }
  }

  step(p, dt, near) {
    const c = p.c, sp = this.space, ox = p.x, oz = p.z;
    p.prio = p.job ? 1 : 0;
    if (p.state === 'walk') {
      const tgt = p.toSite ? { x: p.siteX, z: p.siteZ, y: p.node.y } : p.route[p.ri];
      if (!tgt) { this.arrive(p); return; }
      p.mv = true;
      let ddx = tgt.x - p.x, ddz = tgt.z - p.z, dist = Math.hypot(ddx, ddz);
      // the spot I was heading for is taken by someone standing there: stop here instead of walking into them
      if (!p.toSite && p.kind === 'roam' && dist < 1.6 && dist > 0.05 && p.ri >= p.route.length - 1 && sp.occupant(p, tgt.x, tgt.z)) { p.node = tgt; p.ri++; p.mv = false; p.vx = p.vz = 0; this.arrive(p); return; }
      if (dist > 0.02) sp.steer(p, ddx / dist, ddz / dist, dt); else { p.dx = 0; p.dz = 1; p.sf = 1; }
      const move = c.speed * dt * p.sf;
      if (c.speed * dt >= dist && p.sf > 0.5) {
        p.x = tgt.x; p.z = tgt.z; p.y = tgt.y;
        if (dist > 0.02) p.yaw = turnYaw(p.yaw, headingOf(ddx, ddz), Math.min(1, dt * 6), 6 * dt);
        if (p.toSite) { p.toSite = false; p.arrivedAtSite = true; p.state = 'stand'; p.timer = 1e9; p.face = p.siteFace; p.gestKind = 'talk'; }
        else { p.node = tgt; p.ri++; if (p.ri >= p.route.length) this.arrive(p); else this.nextSeg(p); }
      } else {
        sp.tryMove(p, p.x + p.dx * move, p.z + p.dz * move);
        if (move > 0.002) p.yaw = turnYaw(p.yaw, headingOf(p.dx, p.dz), Math.min(1, dt * 6), 6 * dt);
        const k = Math.min(1, Math.hypot(p.x - p.sx, p.z - p.sz) / p.segLen); p.y = p.y0 + (tgt.y - p.y0) * k;
      }
      if (p.wait > 1.2 && p.ucd <= 0) { p.ucd = 2; this.unstick(p); }
      p.ucd -= dt;
      const stl = sp.stall(p, dt, true);
      if (stl) {
        if (!p.toSite && p.ri >= p.route.length - 1 && dist < 1.8) { p.node = tgt; p.ri++; p.mv = false; p.vx = p.vz = 0; this.arrive(p); return; }   // good enough: stand here
        if (stl === 1 && !p.toSite && p.kind !== 'talk' && p.job !== 'crane') { p.prev = p.route[p.ri] || p.prev; this.wander(p); }
      }
      if (near) { if (p.sf > 0.05) { c.phase += dt * c.speed * 5.2 * p.sf; walkPose(c, c.phase, Math.min(1, p.sf * 1.3)); } else if (c.legs[0]) { c.legs[0].rotation.x *= 0.85; c.legs[1].rotation.x *= 0.85; } }
    } else {
      p.mv = false; p.sInit = false; p.wait = 0; sp.stall(p, dt, false);
      if (p.face !== undefined) p.yaw = turnYaw(p.yaw, p.face, Math.min(1, dt * 4), 4 * dt);
      p.timer -= dt;
      if (p.timer <= 0 && p.kind !== 'talk') { if (p.job === 'crane') p.timer = 4; else this.wander(p); }
      if (near) this.gesture(p, dt);
    }
    sp.resolve(p, dt);
    if (dt > 1e-4) { p.vx = (p.x - ox) / dt; p.vz = (p.z - oz) / dt; }
  }

  // a walker has been blocked for a while: ask an idle blocker to move on, otherwise take another way
  unstick(p) {
    const b = p.blk; p.sideT = 0;
    if (b && !b.mv && b.state === 'stand' && b.kind === 'roam' && !b.job && !b.crane && b.timer > 0.3) { b.timer = 0; return; }   // idle blocker: end its idle and send it on
    // (a mover that is in the way is handled by the priority rule; the progress watchdog replans if it does not clear)
  }

  // standing: arms and legs relax, with occasional pointing / talking gestures
  gesture(p, dt) {
    const c = p.c;
    if (c.legs[0]) { c.legs[0].rotation.x *= 0.85; c.legs[1].rotation.x *= 0.85; }
    p.gestT -= dt;
    const kind = p.gestKind || 'none';
    if (p.gestT <= 0) {
      if (p.gest) { p.gest = 0; p.gestT = kind === 'talk' ? rnd(0.8, 3) : rnd(2, 6); }
      else if (kind !== 'none') { p.gest = 1; p.gestT = kind === 'talk' ? rnd(1.2, 2.8) : rnd(1.2, 2.2); p.gestArm = Math.random() < 0.5 ? 0 : 1; }
      else p.gestT = rnd(3, 8);
    }
    const target = p.gest ? (kind === 'point' ? 1.45 : 0.9 + Math.sin(p.c.phase * 1.7) * 0.25) : 0;
    p.gestAmp += (target - p.gestAmp) * Math.min(1, dt * 6);
    if (p.gest) c.phase += dt * 3;
    const a = c.arms;
    if (a[0]) {
      const rest = Math.sin(c.phase * 0.5) * 0.04;
      a[0].rotation.x = p.gestArm === 0 ? p.gestAmp : a[0].rotation.x * 0.85 + rest * 0.15;
      a[1].rotation.x = p.gestArm === 1 ? p.gestAmp : a[1].rotation.x * 0.85 + rest * 0.15;
    }
  }

  // debug: coloured points on every walkable cell (HS.people.debugPoints())
  debugPoints() {
    const pts = [], col = [], nav = this.nav; const C = [[1, 0.2, 0.2], [0.2, 1, 0.2], [0.3, 0.5, 1], [1, 1, 0.2], [1, 0.3, 1], [0.2, 1, 1]];
    nav.levels.forEach((L, li) => { for (let c = 0; c < L.walk.length; c++) if (L.walk[c]) { pts.push(nav.x0 + ((c % nav.nx) + 0.5) * CELL, L.fy[c] + 0.15, nav.z0 + (((c / nav.nx) | 0) + 0.5) * CELL); col.push(...C[li % C.length]); } });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return new THREE.Points(g, new THREE.PointsMaterial({ size: 0.35, vertexColors: true, depthTest: false }));
  }
}
