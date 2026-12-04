// Crew on the supply vessel MV Halcyon Star. They ride with the ship (children of its hull node, in the hull's
// local space), walk the open cargo deck on three fore-and-aft lanes, and work the crane lifts:
//   - a banksman walks to a spot with a clear view of the hook and signals the crane driver,
//   - two deckhands go to the container to sling / unsling it while the hook is down and unloaded,
//   - everyone steps well clear while a load is suspended over the ship (never stand under a load).
// Off duty they check lashings, stroll the deck or stand at the rail. One officer watches from aft of the bridge.
import * as THREE from 'three';
import { CrewFactory, walkPose } from './people.js';

const DECK = 2.3;                       // cargo deck height in hull space (m)
const LANES = [-6, 0, 6];               // clear fore-and-aft lanes (x)
const CROSS = [-6, 0, 16, 28, 40];      // z where it is clear to cross between lanes
const Z0 = -6, Z1 = 40;                 // open deck runs from aft of the superstructure to the stern
const rnd = (a, b) => a + Math.random() * (b - a);
const headingOf = (dx, dz) => Math.atan2(-dx, -dz);
const pick = (a) => a[Math.floor(Math.random() * a.length)];

export class ShipCrew {
  constructor(ctx, crewModel) {
    this.ctx = ctx;
    this.v = ctx.vessel;
    this.list = [];
    if (!this.v || !this.v.cargoParent) return;
    this.factory = ctx.crewFactory || (ctx.crewFactory = new CrewFactory(crewModel));
    this.hull = this.v.cargoParent;
    const roles = ['banksman', 'deckhand', 'deckhand', 'rover', 'officer'];
    for (const role of roles) {
      const c = this.factory.spawn(true);
      const p = { c, role, x: 0, z: 0, yaw: 0, path: [], speed: c.speed * 0.9, state: 'stand', timer: rnd(1, 6), face: 0, gest: 0, gestAmp: 0, gestArm: 0 };
      if (role === 'officer') { p.x = -3.2; p.z = -7.2; p.face = Math.PI; }   // aft door of the superstructure, looking aft over the deck
      else { p.x = pick(LANES); p.z = rnd(Z0 + 2, Z1 - 4); p.face = rnd(-3, 3); }
      p.yaw = p.face;
      this.hull.add(c.obj);
      this.list.push(p);
      this.place(p);
    }
    this.hookLocal = new THREE.Vector3(); this.slotLocal = new THREE.Vector3();
  }

  place(p) { p.c.obj.position.set(p.x, DECK, p.z); p.c.obj.rotation.y = p.yaw; }

  // a walk along the lane grid from (x, z) to (tx, tz): cross at the nearest clear z, then run down the target lane
  route(p, tx, tz) {
    const near = (v, arr) => arr.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
    const lane = near(tx, LANES), cur = near(p.x, LANES), path = [];
    if (Math.abs(p.x - cur) > 0.2) path.push([cur, p.z]);
    if (cur !== lane) { const cz = near(p.z, CROSS); path.push([cur, cz], [lane, cz]); }
    path.push([lane, tz]);
    if (Math.abs(tx - lane) > 0.2) path.push([tx, tz]);
    p.path = path; p.state = 'walk';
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
    for (const p of this.list) p.c.obj.visible = vis;
    if (!vis) return;
    const wp = this.hull.getWorldPosition(new THREE.Vector3());
    if (wp.distanceToSquared(cam) > 900 * 900) return;      // too far to see anyone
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
    const slot = this.slotLocal;
    for (const p of this.list) {
      if (p.role !== 'officer') this.decide(p, cs, slot, dt);
      this.step(p, dt, cs);
    }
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
        if (Math.random() < 0.6) this.route(p, pick(LANES), rnd(Z0 + 2, Z1 - 1));
        else { p.timer = rnd(4, 10); p.face = Math.random() < 0.5 ? (p.x < 0 ? Math.PI / 2 : -Math.PI / 2) : rnd(-3, 3); p.gestKind = Math.random() < 0.3 ? 'point' : 'none'; }
      }
    }
  }

  step(p, dt, cs) {
    const c = p.c;
    if (p.state === 'walk' && p.path.length) {
      const [tx, tz] = p.path[0];
      const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
      const s = p.speed * dt;
      if (d <= s) { p.x = tx; p.z = tz; p.path.shift(); }
      else { p.x += dx / d * s; p.z += dz / d * s; }
      const want = headingOf(dx, dz);
      p.yaw += ((want - p.yaw + Math.PI * 3) % (Math.PI * 2) - Math.PI) * Math.min(1, dt * 8);
      c.phase += dt * p.speed * 5.2; walkPose(c, c.phase, 1);
      if (!p.path.length) { p.state = 'stand'; p.timer = rnd(4, 9); }
    } else {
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
      p.yaw += ((face - p.yaw + Math.PI * 3) % (Math.PI * 2) - Math.PI) * Math.min(1, dt * 4);
      if (c.legs[0]) { c.legs[0].rotation.x *= 0.85; c.legs[1].rotation.x *= 0.85; }
      if (c.arms[0]) {
        const k = Math.min(1, dt * 5);
        c.arms[0].rotation.x += (armL - c.arms[0].rotation.x) * k;
        c.arms[1].rotation.x += (armR - c.arms[1].rotation.x) * k;
      }
    }
    this.place(p);
  }
}
