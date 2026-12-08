// Crew on the supply vessel MV Halcyon Star. They ride with the ship (children of its hull node, in the hull's
// local space), walk the open cargo deck on three fore-and-aft lanes, and work the crane lifts:
//   - a banksman walks to a spot with a clear view of the hook and signals the crane driver,
//   - two deckhands go to the container to sling / unsling it while the hook is down and unloaded,
//   - everyone steps well clear while a load is suspended over the ship (never stand under a load).
// Off duty they check lashings, stroll the deck or stand at the rail. One officer watches from aft of the bridge.
import * as THREE from 'three';
import { CrewFactory, walkPose, CrewSpace, agentFields, bodyRadius, turnYaw, triBox } from './people.js';

const DECK = 2.3;                       // cargo deck height in hull space (m)
const CELL = 0.5, NX = 40, NZ = 112, GX0 = -10, GZ0 = -11;   // deck occupancy grid in hull space
const BOX_HX = 1.3, BOX_HZ = 3.0;       // a 20 ft container: half width / half length
const Z0 = -6, Z1 = 40;                 // open deck runs from aft of the superstructure to the stern
const rnd = (a, b) => a + Math.random() * (b - a);
const headingOf = (dx, dz) => Math.atan2(-dx, -dz);
const nav_y = (sc, p) => (sc.nav && sc.nav.ready ? p.y : DECK);
const pick = (a) => a[Math.floor(Math.random() * a.length)];


// What is on the cargo deck, in hull space: a grid built once from the hull's real triangles (floor = deck-height
// plates; blocked = anything between knee and head height: rails, bulwark, hatches, deck cargo, deckhouse), plus the
// containers that move (the one the crane lands / lifts) tested live. Grid cells keep a body's width clear of obstacles.
class ShipNav {
  constructor(hull, model, skip) {
    this.floor = new Uint8Array(NX * NZ); this.blocked = new Uint8Array(NX * NZ); this.clear = new Uint8Array(NX * NZ); this.pen = new Uint8Array(NX * NZ); this.hgt = new Float32Array(NX * NZ);
    this.ready = false; this.spots = [];
    this.hull = hull; this.inv = new THREE.Matrix4();
    this.meshes = []; model.traverse((o) => { if (o.isMesh && o.geometry && o.geometry.attributes.position) { for (let p = o; p; p = p.parent) if (skip(p)) return; this.meshes.push(o); } });
    this.mi = 0; this.ti = 0; this.m = new THREE.Matrix4(); this.tri = new Float32Array(9); this.v = new THREE.Vector3();
    this.dyn = new Float32Array(16); this.nd = 0;    // moving boxes: cx, cz, hx, hz
    this.open = new Int32Array(NX * NZ); this.g = new Float32Array(NX * NZ); this.f = new Float32Array(NX * NZ); this.par = new Int32Array(NX * NZ); this.stamp = new Int32Array(NX * NZ); this.stampN = 0; this.closed = new Int32Array(NX * NZ);
  }
  cell(x, z) { const i = Math.floor((x - GX0) / CELL), j = Math.floor((z - GZ0) / CELL); return (i < 0 || j < 0 || i >= NX || j >= NZ) ? -1 : j * NX + i; }
  // time-sliced raster of the hull triangles; true when finished
  work(budgetMs) {
    if (this.ready) return true;
    const t0 = performance.now(), T = this.tri, v = this.v;
    while (this.mi < this.meshes.length) {
      const o = this.meshes[this.mi], pos = o.geometry.attributes.position, idx = o.geometry.index, n = idx ? idx.count : pos.count;
      this.inv.copy(this.hull.matrixWorld).invert(); this.m.multiplyMatrices(this.inv, o.matrixWorld);   // hull-relative, from the same render pass (the ship keeps moving)
      for (; this.ti < n; this.ti += 3) {
        for (let k = 0; k < 3; k++) { const i = idx ? idx.getX(this.ti + k) : this.ti + k; v.fromBufferAttribute(pos, i).applyMatrix4(this.m); T[k * 3] = v.x; T[k * 3 + 1] = v.y; T[k * 3 + 2] = v.z; }
        this.raster();
        if ((this.ti & 0x3ff) === 0 && performance.now() - t0 > budgetMs) { this.ti += 3; return false; }
      }
      this.mi++; this.ti = 0;
    }
    this.finish(); return true;
  }
  raster() {
    const T = this.tri, y0 = Math.min(T[1], T[4], T[7]), y1 = Math.max(T[1], T[4], T[7]);
    const isFloor = y0 > DECK - 0.12 && y1 < DECK + 0.12;
    if (!isFloor && !(y1 > DECK + 0.3 && y0 < DECK + 1.8)) return;
    const xa = Math.min(T[0], T[3], T[6]), xb = Math.max(T[0], T[3], T[6]), za = Math.min(T[2], T[5], T[8]), zb = Math.max(T[2], T[5], T[8]);
    const i0 = Math.max(0, Math.floor((xa - 0.1 - GX0) / CELL)), i1 = Math.min(NX - 1, Math.floor((xb + 0.1 - GX0) / CELL)), j0 = Math.max(0, Math.floor((za - 0.1 - GZ0) / CELL)), j1 = Math.min(NZ - 1, Math.floor((zb + 0.1 - GZ0) / CELL));
    const arr = isFloor ? this.floor : this.blocked, m = isFloor ? CELL * 0.5 : CELL * 0.5 + 0.08;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const c = j * NX + i; if (!arr[c] && triBox(T, 0, GX0 + (i + 0.5) * CELL, GZ0 + (j + 0.5) * CELL, m)) { arr[c] = 1; if (isFloor) this.hgt[c] = (T[1] + T[4] + T[7]) / 3; } }
  }
  finish() {
    for (let j = 1; j < NZ - 1; j++) for (let i = 1; i < NX - 1; i++) {
      let good = 1, near = 0;
      for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
        const jj = j + dj, ii = i + di; if (jj < 0 || ii < 0 || jj >= NZ || ii >= NX) { near = 1; continue; }
        const c = jj * NX + ii, inner = Math.abs(di) <= 1 && Math.abs(dj) <= 1;
        if (this.blocked[c] || !this.floor[c]) { if (inner) good = 0; else near = 1; }
      }
      const c = j * NX + i; this.clear[c] = good; this.pen[c] = good && near ? 1 : 0;
    }
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const z = GZ0 + (j + 0.5) * CELL; if (this.clear[j * NX + i] && z > Z0 + 1 && z < Z1) this.spots.push(j * NX + i); }
    this.ready = true; this.meshes = null;
  }
  // hard walkability: a floor cell with nothing standing on it (the final say on where anybody may be, whatever the avoidance did)
  walk(c) { return c >= 0 && this.floor[c] === 1 && this.blocked[c] === 0; }
  // nearest point on the walkable deck to (x, z): the point itself, else the closest walkable cell's nearest edge point (hull space)
  snap(x, z, out) {
    let c = this.cell(x, z);
    if (this.walk(c)) { out[0] = x; out[1] = z; return true; }
    const ci = Math.floor((x - GX0) / CELL), cj = Math.floor((z - GZ0) / CELL), e = 0.04;
    let best = 1e9;
    for (let R = 0; R <= Math.max(NX, NZ); R++) {
      for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== R) continue;
        const i = ci + di, j = cj + dj; if (i < 0 || j < 0 || i >= NX || j >= NZ || !this.walk(j * NX + i)) continue;
        const qx = Math.min(Math.max(x, GX0 + i * CELL + e), GX0 + (i + 1) * CELL - e), qz = Math.min(Math.max(z, GZ0 + j * CELL + e), GZ0 + (j + 1) * CELL - e);
        const d = (qx - x) ** 2 + (qz - z) ** 2; if (d < best) { best = d; out[0] = qx; out[1] = qz; }
      }
      if (best < 1e9 && R * CELL * R * CELL > best) return true;      // nothing nearer can be in a farther ring
    }
    return best < 1e9;
  }
  // deck height at (x, z) in hull space, from the plates the grid was built from
  height(x, z) { const c = this.cell(x, z); return c >= 0 && this.floor[c] && this.hgt[c] ? this.hgt[c] : DECK; }
  // moving containers (hull space); only ones whose underside is near deck level count as obstacles
  setDyn(hull, v) {
    this.nd = 0;
    const add = (o) => {
      if (!o || this.nd >= 4) return;
      o.updateWorldMatrix(true, false); const w = this.v.setFromMatrixPosition(o.matrixWorld); hull.worldToLocal(w);
      if (w.y > DECK + 2.6 || w.x < -14 || w.x > 14 || w.z < -14 || w.z > 50) return;       // up in the air / not over the ship
      const lifted = o.parent !== hull, k = this.nd * 4;
      this.dyn[k] = w.x; this.dyn[k + 1] = w.z; this.dyn[k + 2] = lifted ? 3.3 : BOX_HX; this.dyn[k + 3] = lifted ? 3.3 : BOX_HZ; this.nd++;
    };
    add(v.cargo); if (v.ops && v.ops.load && v.ops.load !== v.cargo) add(v.ops.load);
  }
  inDyn(x, z, r) { for (let k = 0; k < this.nd * 4; k += 4) if (Math.abs(x - this.dyn[k]) < this.dyn[k + 2] + r && Math.abs(z - this.dyn[k + 1]) < this.dyn[k + 3] + r) return true; return false; }
  ok(a, x, z) { const c = this.cell(x, z); return c >= 0 && this.clear[c] === 1 && !this.inDyn(x, z, a.r + 0.05); }
  free(x, z, r) { const c = this.cell(x, z); return c >= 0 && this.clear[c] === 1 && !this.inDyn(x, z, r); }
  line(ax, az, bx, bz, r) { const d = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(d / 0.25)); for (let k = 0; k <= n; k++) if (!this.free(ax + (bx - ax) * k / n, az + (bz - az) * k / n, r)) return false; return true; }
  nearestFree(x, z, r, out) {
    if (this.free(x, z, r)) { out[0] = x; out[1] = z; return true; }
    const ci = Math.floor((x - GX0) / CELL), cj = Math.floor((z - GZ0) / CELL);
    let best = 1e9;
    for (let R = 1; R < 24; R++) {
      for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== R) continue;
        const cx = GX0 + (ci + di + 0.5) * CELL, cz = GZ0 + (cj + dj + 0.5) * CELL;
        if (!this.free(cx, cz, r)) continue;
        const d = (cx - x) ** 2 + (cz - z) ** 2; if (d < best) { best = d; out[0] = cx; out[1] = cz; }
      }
      if (best < 1e9) return true;
    }
    return false;
  }
  // A* over free cells (8-connected, prefers open floor), then straightened by line of sight. Returns [[x, z], ...].
  plan(sx, sz, gx, gz, r) {
    const s = [0, 0], g = [0, 0];
    if (!this.nearestFree(sx, sz, r, s) || !this.nearestFree(gx, gz, r, g)) return [];
    const sc = this.cell(s[0], s[1]), gc = this.cell(g[0], g[1]);
    const stamp = ++this.stampN, open = this.open, G = this.g, F = this.f, P = this.par, ST = this.stamp, CL = this.closed;
    let n = 0;
    const hx = (c) => { const di = (c % NX) - (gc % NX), dj = ((c / NX) | 0) - ((gc / NX) | 0), ax = Math.abs(di), az = Math.abs(dj); return (ax + az) + (1.414 - 2) * Math.min(ax, az); };
    const push = (c) => { let i = n++; open[i] = c; while (i > 0) { const p = (i - 1) >> 1; if (F[open[p]] <= F[open[i]]) break; const t = open[p]; open[p] = open[i]; open[i] = t; i = p; } };
    const pop = () => { const top = open[0]; open[0] = open[--n]; let i = 0; for (;;) { const l = 2 * i + 1, rr = l + 1; let m = i; if (l < n && F[open[l]] < F[open[m]]) m = l; if (rr < n && F[open[rr]] < F[open[m]]) m = rr; if (m === i) break; const t = open[m]; open[m] = open[i]; open[i] = t; i = m; } return top; };
    ST[sc] = stamp; G[sc] = 0; F[sc] = hx(sc); P[sc] = -1; CL[sc] = 0; push(sc);
    let found = false;
    while (n > 0) {
      const c = pop(); if (CL[c] === stamp) continue; CL[c] = stamp;
      if (c === gc) { found = true; break; }
      const ci = c % NX, cj = (c / NX) | 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const i = ci + di, j = cj + dj; if (i < 0 || j < 0 || i >= NX || j >= NZ) continue;
        const nc = j * NX + i; if (!this.clear[nc] || CL[nc] === stamp) continue;
        if (this.nd && this.inDyn(GX0 + (i + 0.5) * CELL, GZ0 + (j + 0.5) * CELL, r + 0.05)) continue;
        if (di && dj && (!this.clear[cj * NX + i] || !this.clear[j * NX + ci])) continue;      // no corner cutting
        const ng = G[c] + (di && dj ? 1.414 : 1) + this.pen[nc] * 0.7;
        if (ST[nc] !== stamp || ng < G[nc]) { ST[nc] = stamp; G[nc] = ng; F[nc] = ng + hx(nc); P[nc] = c; push(nc); }
      }
    }
    if (!found) return [];
    const cells = []; for (let c = gc; c >= 0; c = P[c]) cells.push(c); cells.reverse();
    // string-pull
    const out = []; let ax = s[0], az = s[1], k = 0;
    const pt = (c) => [GX0 + ((c % NX) + 0.5) * CELL, GZ0 + (((c / NX) | 0) + 0.5) * CELL];
    while (k < cells.length - 1) {
      let b = cells.length - 1;
      for (; b > k + 1; b--) { const q = pt(cells[b]); if (this.line(ax, az, q[0], q[1], r)) break; }
      const q = pt(cells[b]); out.push(q); ax = q[0]; az = q[1]; k = b;
    }
    // the exact target when it is itself free
    if (out.length) { if (Math.abs(g[0] - gx) > 0.01 || Math.abs(g[1] - gz) > 0.01) { /* keep the cell centre */ } if (this.free(gx, gz, r) && this.line(out.length > 1 ? out[out.length - 2][0] : s[0], out.length > 1 ? out[out.length - 2][1] : s[1], gx, gz, r)) out[out.length - 1] = [gx, gz]; }
    else out.push([g[0], g[1]]);
    return out;
  }
}

export class ShipCrew {
  constructor(ctx, crewModel) {
    this.ctx = ctx;
    this.v = ctx.vessel;
    this.list = [];
    if (!this.v || !this.v.cargoParent) return;
    this.factory = ctx.crewFactory || (ctx.crewFactory = new CrewFactory(crewModel));
    this.hull = this.v.cargoParent;
    this.cargoNode = this.v.cargo;
    this.nav = new ShipNav(this.hull, this.v.model, (o) => o === this.cargoNode);   // the lifted container is tracked live, not baked in
    this.space = new CrewSpace(-12, -12, 24, 62, 2);
    this.space.ok = (a, x, z) => this.nav.ok(a, x, z);
    this.wp = new THREE.Vector3(); this.tmpA = [0, 0];
    const roles = ['banksman', 'deckhand', 'deckhand', 'rover', 'officer'];
    for (const role of roles) {
      const c = this.factory.spawn(true);
      const p = { c, role, x: 0, z: 0, y: DECK, yaw: 0, path: [], goal: null, replans: 0, speed: c.speed * 0.9, state: 'stand', timer: rnd(1, 6), face: 0, gest: 0, gestAmp: 0, gestArm: 0 };
      Object.assign(p, agentFields(this.list.length, bodyRadius(c)));
      if (role === 'officer') { p.x = -3.2; p.z = -7.2; p.face = Math.PI; }   // aft door of the superstructure, looking aft over the deck
      else { p.x = pick([-6, 0, 6]); p.z = rnd(Z0 + 2, Z1 - 4); p.face = rnd(-3, 3); }
      p.yaw = p.face;
      this.hull.add(c.obj);
      this.list.push(p);
      this.place(p);
    }
    this.hookLocal = new THREE.Vector3(); this.slotLocal = new THREE.Vector3();
  }

  // hard final clamp: whatever avoidance / soft mode / pushes did, nobody is ever off the deck plates, and they stand at plate height
  clamp(p) {
    const nav = this.nav, q = this.tmpA;
    if (nav && nav.ready) { if (!nav.walk(nav.cell(p.x, p.z)) && nav.snap(p.x, p.z, q)) { p.x = q[0]; p.z = q[1]; } p.y = nav.height(p.x, p.z); }
  }
  place(p) { this.clamp(p); p.c.obj.position.set(p.x, nav_y(this, p), p.z); p.c.obj.rotation.y = p.yaw; }

  // a random open spot on the deck for a stroll (not under a container)
  spot() {
    const nav = this.nav;
    for (let k = 0; k < 12; k++) {
      const c = nav.spots[Math.floor(Math.random() * nav.spots.length)], x = GX0 + ((c % NX) + 0.5) * CELL, z = GZ0 + (((c / NX) | 0) + 0.5) * CELL;
      if (!nav.inDyn(x, z, 1.0)) return [x, z];
    }
    const q = [0, 0]; return nav.snap(0, rnd(Z0 + 2, Z1 - 4), q) ? q : [0, 0];
  }

  // walk to (tx, tz): path planned over the free deck cells, round the containers and deck gear
  route(p, tx, tz) {
    p.goal = [tx, tz];
    p.path = this.nav.ready ? this.nav.plan(p.x, p.z, tx, tz, p.r) : [];
    p.state = 'walk'; p.sInit = false;
  }

  // what the crane is doing over the ship: 'none', 'hookdown' (empty hook low over the ship), 'suspended' (load over the ship)
  craneState() {
    const v = this.v, ops = v.ops, f = this.ctx.field;
    if (!ops || ops.done || v.state !== 'ALONGSIDE' || !f || !f.hookWorld) return 'none';
    f.hookWorld(this.hookLocal); this.hull.worldToLocal(this.hookLocal);
    ops.vesselSlot(this.slotLocal); this.hull.worldToLocal(this.slotLocal);
    const over = Math.abs(this.hookLocal.x) < 14 && this.hookLocal.z > Z0 - 4 && this.hookLocal.z < Z1 + 6;
    if (!over) return 'none';
    const loaded = !!ops.load;
    if (loaded) return 'suspended';
    return this.hookLocal.y < DECK + 16 ? 'hookdown' : 'approach';
  }

  update(dt) {
    if (!this.list.length) return;
    const v = this.v, cam = this.ctx.camera.position;
    const vis = v.root.visible && !this.ctx.underwater.active;
    for (const p of this.list) p.c.obj.visible = vis && this.nav.ready;     // nobody is shown before the deck grid exists
    if (!vis) return;
    const wp = this.hull.getWorldPosition(this.wp);
    if (wp.distanceToSquared(cam) > 900 * 900) return;      // too far to see anyone
    const nav = this.nav;
    if (!nav.ready) {
      if (nav.work(5)) for (const p of this.list) {
        if (p.role !== 'officer' && nav.nearestFree(p.x, p.z, p.r, this.tmpA)) { p.x = this.tmpA[0]; p.z = this.tmpA[1]; }
        this.place(p); p.c.obj.visible = true;
      }
      return;
    }
    nav.setDyn(this.hull, v);
    const cs = this.craneState();
    // banksman's whistle: two blasts to the crane driver when the hook comes down to the deck and when a load is lifted
    if (cs !== this.lastCs) {
      const b = this.list[0];
      if ((cs === 'hookdown' || cs === 'suspended') && b && b.job === 'bank') {
        const at = this.hull.localToWorld(new THREE.Vector3(b.x, DECK + 1.6, b.z));
        this.ctx.events.emit('sound', { id: 'banksman_whistle', at, vol: 0.8 });
      }
      this.lastCs = cs;
    }
    const slot = this.slotLocal, sp = this.space;
    sp.begin(); for (const p of this.list) sp.add(p);
    for (const p of this.list) if (p.role !== 'officer') this.decide(p, cs, slot, dt);
    let rem = dt;
    do {                                         // small sub-steps keep the avoidance stable at high sim speed
      const s = rem > 0.1 ? 0.1 : rem; rem -= s;
      for (const p of this.list) this.step(p, s, cs);
    } while (rem > 1e-4);
    for (const p of this.list) this.place(p);
  }

  decide(p, cs, slot, dt) {
    const busy = cs !== 'none';
    if (p.role === 'banksman' && busy) {
      // stand 8 m forward of the load on the centre lane with a clear line of sight to the hook, signalling
      const tz = Math.max(Z0 + 2, slot.z - 8);
      if (!p.job || p.job !== 'bank') { p.job = 'bank'; this.route(p, 0, tz); }
      return;
    }
    if (p.role === 'deckhand' && busy) {
      const k = this.list.indexOf(p) % 2 ? 1 : -1;
      if (cs === 'hookdown') {
        // at the container to hook on / off (only while nothing hangs on the hook)
        const tx = slot.x + k * 2.6, tz = slot.z + k * 1.2;
        if (p.job !== 'sling') { p.job = 'sling'; this.route(p, tx, tz); }
      } else if (p.job !== 'clear') {
        // stand by, clear: forward of the load and out to the side, ready to go in once the hook is down
        p.job = 'clear'; this.route(p, k * 6, Math.max(Z0 + 1, slot.z - 10 - Math.random() * 3));
      }
      return;
    }
    if (busy && p.role === 'rover' && p.job !== 'clear') { p.job = 'clear'; this.route(p, -6, Z0 + 2); return; }
    if (!busy && p.job) { p.job = null; p.timer = rnd(1, 4); p.state = 'stand'; }
    // off duty: stroll, check lashings, look over the rail
    if (p.state === 'stand') {
      p.timer -= dt;
      if (p.timer <= 0) {
        if (Math.random() < 0.6) { const q = this.spot(); this.route(p, q[0], q[1]); }
        else { p.timer = rnd(4, 10); p.face = Math.random() < 0.5 ? (p.x < 0 ? Math.PI / 2 : -Math.PI / 2) : rnd(-3, 3); p.gestKind = Math.random() < 0.3 ? 'point' : 'none'; }
      }
    }
  }

  // blocked too long: ask an idle blocker to move on, replan round whoever is there, and eventually give up for a while
  unstick(p, hard) {
    p.sideT = 0; const b = p.blk;
    if (b && !b.mv && b.state === 'stand' && !b.job && b.role !== 'officer' && b.timer > 0.3) b.timer = 0;
    if (hard) {                                                  // no progress: another goal altogether (or give up for a while)
      if (++p.replans > 2) { p.replans = 0; p.path.length = 0; p.state = 'stand'; p.timer = rnd(1, 3); return; }
      if (!p.job) { const q = this.spot(); p.goal = [q[0], q[1]]; }
    }
    if (p.goal) { p.path = this.nav.plan(p.x, p.z, p.goal[0], p.goal[1], p.r); p.sInit = false; }
  }

  step(p, dt, cs) {
    const c = p.c, sp = this.space, ox = p.x, oz = p.z;
    p.prio = p.job ? 1 : 0;
    if (p.state === 'walk' && p.path.length) {
      p.mv = true;
      const tx = p.path[0][0], tz = p.path[0][1];
      const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
      if (d > 0.02) sp.steer(p, dx / d, dz / d, dt); else { p.dx = 0; p.dz = 1; p.sf = 1; }
      const s = p.speed * dt;
      if (d <= s && p.sf > 0.5) { p.x = tx; p.z = tz; p.path.shift(); p.replans = 0; }
      else { const m = s * p.sf; sp.tryMove(p, p.x + p.dx * m, p.z + p.dz * m); if (m > 0.002) p.yaw = turnYaw(p.yaw, headingOf(p.dx, p.dz), Math.min(1, dt * 8), 6 * dt); }
      if (p.sf > 0.05) { c.phase += dt * p.speed * 5.2 * p.sf; walkPose(c, c.phase, Math.min(1, p.sf * 1.3)); }
      else if (c.legs[0]) { c.legs[0].rotation.x *= 0.85; c.legs[1].rotation.x *= 0.85; }
      if (p.wait > 1.2 && p.ucd <= 0) { p.ucd = 2; this.unstick(p, false); }
      p.ucd -= dt;
      const stl = sp.stall(p, dt, true);
      if (stl) {
        if (p.path.length === 1 && d < 1.5) { p.path.length = 0; }                    // near enough to the spot (taken / unreachable): stand here
        else this.unstick(p, true);
      }
      if (!p.path.length) { p.state = 'stand'; p.timer = rnd(4, 9); }
    } else {
      p.mv = false; p.sInit = false; p.wait = 0; p.state = 'stand'; sp.stall(p, dt, false);
      // standing: face the job, signal or work
      let face = p.face, armL = 0, armR = 0;
      if (p.job === 'bank' && cs !== 'none') {
        face = headingOf(this.hookLocal.x - p.x, this.hookLocal.z - p.z);
        const t = performance.now() / 1000;
        armR = 2.75; armL = cs === 'suspended' ? 0.2 : 1.2 + Math.sin(t * 3) * 0.6;   // arm raised: hoist / travel signals
      } else if (p.job === 'sling') {
        face = headingOf(this.slotLocal.x - p.x, this.slotLocal.z - p.z);
        armL = armR = 1.1 + Math.sin(performance.now() / 300) * 0.15;              // reaching for the sling
      } else if (p.job === 'clear' && cs === 'suspended') {
        face = headingOf(this.hookLocal.x - p.x, this.hookLocal.z - p.z);         // watching the load from a safe spot
      } else if (p.gestKind === 'point') {
        armR = Math.sin(performance.now() / 900) > 0.6 ? 1.45 : 0;
      }
      p.yaw = turnYaw(p.yaw, face, Math.min(1, dt * 4), 4 * dt);
      if (c.legs[0]) { c.legs[0].rotation.x *= 0.85; c.legs[1].rotation.x *= 0.85; }
      if (c.arms[0]) {
        const k = Math.min(1, dt * 5);
        c.arms[0].rotation.x += (armL - c.arms[0].rotation.x) * k;
        c.arms[1].rotation.x += (armR - c.arms[1].rotation.x) * k;
      }
      this.outOfBoxes(p);
    }
    sp.resolve(p, dt);
    this.clamp(p);
    if (dt > 1e-4) { p.vx = (p.x - ox) / dt; p.vz = (p.z - oz) / dt; }
  }

  // a container has been set down on somebody: step out of its footprint to the nearest free spot
  outOfBoxes(p) {
    const nav = this.nav; if (!nav.nd || p.role === 'officer' || !nav.inDyn(p.x, p.z, p.r + 0.05)) return;
    if (nav.nearestFree(p.x, p.z, p.r + 0.05, this.tmpA)) { const dx = this.tmpA[0] - p.x, dz = this.tmpA[1] - p.z, d = Math.hypot(dx, dz) || 1; const m = Math.min(d, 0.1); p.x += dx / d * m; p.z += dz / d * m; }
  }
}
