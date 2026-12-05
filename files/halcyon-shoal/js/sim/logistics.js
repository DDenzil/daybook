// Logistics: supply vessel voyages with crane cargo lifts, and helicopter crew-change flights.
// Transits from shore are skipped (time-skip notice); the last few kilometres play in real time.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { findNode } from '../core/assets.js';
import { softSprite } from '../core/noise.js';
import { PathAgent } from './obstacles.js';
import { CraneOps } from './crane.js';
import { CrewFactory, walkPose, bodyRadius, agentFields, turnYaw } from '../life/people.js';

const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
const smooth = (t) => t * t * (3 - 2 * t);
const SPOOL_DOWN = 5, SPOOL_UP = 6, DOOR_TIME = 3.5, GROUND_IDLE = 0.62;   // seconds; rotors stay at ground idle during the crew change

// ---- single-file lanes for the helicopter passengers: a polyline with its corners rounded, sampled by arc length
const PACE = 1.25, GAP = 1.3, RELEASE = 1.1;     // m/s, m between people in a file, s between people leaving the door
const tmp3 = { x: 0, z: 0, dx: 0, dz: 1 };
function makeLane(pts, cut = 0.6) {
  const q = [pts[0]];
  for (let i = 1; i + 1 < pts.length; i++) {
    const a = pts[i - 1], v = pts[i], b = pts[i + 1];
    const la = Math.hypot(v.x - a.x, v.z - a.z), lb = Math.hypot(b.x - v.x, b.z - v.z), t = Math.min(cut, la * 0.4, lb * 0.4);
    q.push(new THREE.Vector3(v.x + (a.x - v.x) / la * t, v.y, v.z + (a.z - v.z) / la * t), new THREE.Vector3(v.x + (b.x - v.x) / lb * t, v.y, v.z + (b.z - v.z) / lb * t));
  }
  q.push(pts[pts.length - 1]);
  const cum = [0]; for (let i = 1; i < q.length; i++) cum.push(cum[i - 1] + Math.hypot(q[i].x - q[i - 1].x, q[i].z - q[i - 1].z));
  return { q, cum, len: cum[cum.length - 1] };
}
function laneAt(L, s, o) {
  const n = L.q.length; let i = 1; while (i < n - 1 && L.cum[i] < s) i++;
  const a = L.q[i - 1], b = L.q[i], l = Math.max(1e-6, L.cum[i] - L.cum[i - 1]), k = THREE.MathUtils.clamp((s - L.cum[i - 1]) / l, 0, 1);
  o.x = a.x + (b.x - a.x) * k; o.z = a.z + (b.z - a.z) * k; o.dx = (b.x - a.x) / l; o.dz = (b.z - a.z) / l;
  return o;
}
const headingOf = (dx, dz) => Math.atan2(-dx, -dz);     // model bow/nose is -Z
function angLerp(a, b, k) { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return a + d * k; }

// =============================================================================== vessel
export class Vessel {
  constructor(ctx, model) {
    this.ctx = ctx;
    this.root = new THREE.Group(); this.root.add(model);
    this.model = model;
    this.radar = [findNode(model, 'radar_1'), findNode(model, 'radar_2')];
    this.cargo = findNode(model, 'cargo_lift');
    this.cargoHome = this.cargo ? this.cargo.position.clone() : new THREE.Vector3();
    this.cargoParent = this.cargo ? this.cargo.parent : null;
    this.exhaust = [findNode(model, 'exhaust_l'), findNode(model, 'exhaust_r')];
    this.state = 'IDLE'; this.timer = ctx.settings.logistics.vesselFirstVoyageSeconds;
    this.pos = new THREE.Vector3(CONFIG.vesselSpawn.x, 0, CONFIG.vesselSpawn.z);
    this.heading = 0; this.speed = 0;
    // ship motion: heave, pitch and roll as damped oscillators driven by the sea under the hull
    this.motion = { heave: 0, pitch: 0, roll: 0, vh: 0, vp: 0, vr: 0, bowRel: 0, slamCool: 0, yawRate: 0 };
    this.trail = []; this.trailAcc = 0;
    this.root.visible = false;
    const st = CONFIG.vesselStation;
    this.station = new THREE.Vector3(st.x, 0, st.z);
    this.standby = new THREE.Vector3(st.x + 70, 0, st.z + 160);
    this.agentOpt = { vessel: true, self: 'vessel', look: 160, margin: 25 };
    const far = new THREE.Vector3(1500, 0, 1250);
    this.inbound = new THREE.CatmullRomCurve3([far, new THREE.Vector3(800, 0, 760), new THREE.Vector3(300, 0, 380), this.standby]);
    this.outbound = new THREE.CatmullRomCurve3([this.standby.clone().add(new THREE.Vector3(30, 0, 40)), new THREE.Vector3(400, 0, 600), new THREE.Vector3(1100, 0, 1500), new THREE.Vector3(1900, 0, 2300)]);
    this.s = 0;
    this.ops = new CraneOps(ctx, this);
    // exhaust haze
    const tex = softSprite(32);
    this.puffs = [];
    for (let i = 0; i < 12; i++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0x4a4644, transparent: true, depthWrite: false, opacity: 0 })); s.userData.ph = i / 12; this.puffs.push(s); ctx.scene.add(s); }
  }

  // spheres along the hull, for animals steering round the vessel
  hullSpheres() {
    if (!this.root.visible) return [];
    const ch = Math.cos(this.heading), sh = Math.sin(this.heading);
    return [-30, 0, 30].map((lz) => ({ x: this.pos.x + lz * sh, y: -3, z: this.pos.z + lz * ch, r: 11, owner: 'vessel' }));
  }

  // service speed drops in heavy weather (involuntary speed loss)
  get maxSpeed() { return 7 * (1 - THREE.MathUtils.clamp((this.ctx.waves.amp - 0.45) * 0.16, 0, 0.28)); }

  trigger() {
    if (this.state !== 'IDLE') return false;
    this.agent = new PathAgent(this.ctx.obstacles, this.inbound, { radius: 14, lead: 60, turn: 0.07, opt: this.agentOpt });
    this.state = 'INBOUND'; this.s = 0; this.speed = 7; this.root.visible = true; this.trail = [];
    this.pos.copy(this.inbound.getPointAt(0));
    tmp.copy(this.inbound.getTangentAt(0)); this.heading = headingOf(tmp.x, tmp.z);
    this.ctx.events.emit('log', '[OSV] MV Halcyon Star: transit from the shore supply base skipped (about 6 h). Now 2 km out.');
    this.ctx.events.emit('alert', { text: 'Supply vessel MV Halcyon Star inbound, 2 km out', tone: 'sky' });
    this.ctx.events.emit('timeskip', 'Vessel transit from shore skipped · about 6 h');
    this.ctx.events.emit('sound', { id: 'osv_horn', at: this.pos });
    return true;
  }

  // Skip the inbound transit (used by the guided tour): appear at standby and back in to the station.
  arriveNow() {
    if (this.state !== 'IDLE' && this.state !== 'INBOUND') return false;
    if (this.state === 'IDLE') this.trigger();
    this.pos.set(this.standby.x, 0, this.standby.z); this.root.visible = true; this.trail = [];
    this.state = 'APPROACH'; this.timer = 20; this.apStart = this.pos.clone();
    this.heading = headingOf(this.station.x - this.pos.x, this.station.z - this.pos.z); this.apHead = this.heading; this.speed = 1.5;
    return true;
  }

  status() {
    return { IDLE: 'In port', INBOUND: 'Inbound', APPROACH: 'Positioning (DP)', ALONGSIDE: 'Cargo ops', DEPART: 'Departing', OUTBOUND: 'Outbound' }[this.state];
  }

  update(dt, t, waves) {
    const L = this.ctx.settings.logistics;
    const field = this.ctx.field;
    let thrusters = false;
    this.motion.yawRate = 0;
    switch (this.state) {
      case 'IDLE':
        this.timer -= dt; if (this.timer <= 0) this.trigger(); break;
      case 'INBOUND': {
        const a = this.agent;
        const remain = a.len - a.s + (a.s >= a.len ? Math.hypot(this.standby.x - this.pos.x, this.standby.z - this.pos.z) : 0);
        const vT = Math.max(1.2, Math.min(this.maxSpeed, Math.sqrt(2 * 0.045 * remain) + 0.6));
        this.speed += THREE.MathUtils.clamp(vT - this.speed, -0.15 * dt, 0.08 * dt);
        const h0 = this.heading;
        a.update(dt, this.speed, false);
        this.pos.set(a.pos.x, 0, a.pos.z);
        this.heading = angLerp(this.heading, a.heading, Math.min(1, dt * 0.8));
        this.motion.yawRate = angLerp(0, this.heading - h0, 1) / Math.max(dt, 1e-3);
        if (a.done) { this.state = 'APPROACH'; this.timer = 0; this.apStart = this.pos.clone(); this.apHead = this.heading; this.ctx.events.emit('log', '[OSV] At standby. Dynamic positioning engaged, backing in stern-to.'); }
        break;
      }
      case 'APPROACH': {
        this.timer += dt; thrusters = true;
        const k = smooth(Math.min(1, this.timer / 75));
        this.pos.lerpVectors(this.apStart, this.station, k);
        this.heading = angLerp(this.apHead, CONFIG.vesselStation.heading, smooth(Math.min(1, this.timer / 45)));
        this.speed = 1.5 * (1 - k);
        if (k >= 1) { this.state = 'ALONGSIDE'; this.timer = 0; this.ops.start(); this.ctx.events.emit('log', '[OSV] Alongside HS-CPP. Crane operations under way.'); this.ctx.events.emit('sound', { id: 'crane_alarm', loop: true, key: 'crane' }); }
        break;
      }
      case 'ALONGSIDE':
        thrusters = true;
        this.timer += dt;
        this.pos.x = this.station.x + Math.sin(t * 0.2) * 0.4; this.pos.z = this.station.z + Math.cos(t * 0.17) * 0.4;
        this.ops.update(dt);
        if (this.ops.done && this.timer > 6) { this.state = 'DEPART'; this.timer = 0; this.dpStart = this.pos.clone(); field.setCrane(null, 1); this.ctx.events.emit('sound', { stop: 'crane' }); this.ctx.events.emit('log', '[OSV] Cargo transfer complete. Departing for shore.'); this.ctx.events.emit('sound', { id: 'osv_horn', at: this.pos }); }
        break;
      case 'DEPART': {
        this.timer += dt; thrusters = true;
        const k = smooth(Math.min(1, this.timer / 50));
        const p0 = this.outbound.getPointAt(0);
        this.pos.lerpVectors(this.dpStart, p0, k);
        tmp.copy(this.outbound.getTangentAt(0));
        this.heading = angLerp(CONFIG.vesselStation.heading, headingOf(tmp.x, tmp.z), smooth(Math.min(1, this.timer / 40)));
        if (k >= 1) { this.state = 'OUTBOUND'; this.s = 0; this.speed = 1.5; this.agent = new PathAgent(this.ctx.obstacles, this.outbound, { radius: 14, lead: 60, turn: 0.07, opt: this.agentOpt }); this.agent.pos.copy(this.pos); this.agent.dir.set(-Math.sin(this.heading), 0, -Math.cos(this.heading)); }
        break;
      }
      case 'OUTBOUND': {
        this.speed = Math.min(this.maxSpeed, this.speed + dt * 0.08);
        const a = this.agent, h0 = this.heading;
        a.update(dt, this.speed, false);
        this.pos.set(a.pos.x, 0, a.pos.z);
        this.heading = angLerp(this.heading, a.heading, Math.min(1, dt));
        this.motion.yawRate = angLerp(0, this.heading - h0, 1) / Math.max(dt, 1e-3);
        if (a.done) { this.state = 'IDLE'; this.timer = L.vesselIdleSeconds; this.root.visible = false; this.trail = []; this.resetCargo(); this.ctx.events.emit('log', '[OSV] MV Halcyon Star clear of the field.'); }
        break;
      }
    }
    if (this.root.visible) this.float(dt, t, waves);
    if (this.radar[0]) this.radar[0].rotation.y += dt * 2.6;
    if (this.radar[1]) this.radar[1].rotation.y -= dt * 3.4;
    this.thrusters = thrusters && this.root.visible;
    this.updateTrail(dt);
    this.updatePuffs(dt, t);
  }

  // Ship motion. The sea surface is sampled over the hull footprint (3 x 5 points) and fitted with a
  // plane; heave, pitch and roll then follow it as damped oscillators with a PSV's natural periods
  // (heave ~5 s, pitch ~4.5 s, roll ~8 s, roll lightly damped). Long swell lifts the whole hull;
  // short chop averages out along 80 m, as on a real ship. Bow slams throw spray in heavy weather.
  float(dt, t, waves) {
    const ch = Math.cos(this.heading), sh = Math.sin(this.heading);
    const at = (lx, lz) => waves.heightAt(this.pos.x + lx * ch + lz * sh, this.pos.z - lx * sh + lz * ch, t);
    let sum = 0, sx = 0, sz = 0, n = 0;
    for (const lz of [-34, -17, 0, 17, 34]) for (const lx of [-8, 0, 8]) { const h = at(lx, lz); const w = Math.abs(lz) > 20 ? 0.4 : 1; sum += h * w; n += w; sx += lx * h; sz += lz * h; }
    const mean = sum / n, slopeX = sx / (5 * 2 * 64), slopeZ = sz / (3 * 2 * (34 * 34 + 17 * 17));
    const m = this.motion;
    const sq = -0.004 * this.speed;                                             // running trim: bow lifts a little with speed
    const heel = THREE.MathUtils.clamp(-m.yawRate * this.speed * 0.35, -0.06, 0.06) + this.ctx.wind.speed * 0.0006;  // turning and wind heel
    const osc = (x, v, target, period, zeta, h) => { const w = Math.PI * 2 / period; return v + (w * w * (target - x) - 2 * zeta * w * v) * h; };
    const step = Math.min(dt, 0.05);
    for (let k = 0, steps = Math.ceil(dt / step); k < steps; k++) {
      const h = dt / steps;
      m.vh = osc(m.heave, m.vh, mean, 5.0, 0.45, h); m.heave += m.vh * h;
      m.vp = osc(m.pitch, m.vp, Math.atan(-slopeZ) * 0.9 + sq, 4.5, 0.4, h); m.pitch += m.vp * h;
      m.vr = osc(m.roll, m.vr, Math.atan(slopeX) * 1.15 + heel, 8.0, 0.12, h); m.roll += m.vr * h;
    }
    this.root.position.set(this.pos.x, m.heave, this.pos.z);
    this.root.rotation.set(m.pitch, this.heading, m.roll, 'YXZ');
    // bow slam: the sea at the bow rises fast relative to the bow
    const bowY = m.heave + Math.sin(m.pitch) * 40;
    const rel = at(0, -40) - bowY, relV = (rel - m.bowRel) / Math.max(dt, 1e-3);
    m.bowRel = rel; m.slamCool -= dt;
    const amp = waves.amp;
    if (m.slamCool <= 0 && relV > 0.9 && rel > 0.4 && (this.speed > 2 || amp > 1.2) && this.ctx.splashes) {
      const power = THREE.MathUtils.clamp(relV * 0.5 + this.speed * 0.08, 0.6, 2.2) * Math.min(1.6, amp);
      const bow = new THREE.Vector3(this.pos.x - 41 * sh, Math.max(bowY, at(0, -40)), this.pos.z - 41 * ch);
      const side = new THREE.Vector3(ch, 0, -sh);
      for (const sgn of [-1, 1]) this.ctx.splashes.emit(bow.clone().addScaledVector(side, sgn * 3), { n: Math.round(50 * power), speed: 3 + power * 2, up: 5 + power * 3, size: 0.7, ttl: 1.8, dir: side.clone().multiplyScalar(sgn), spread: 0.6, foamR: 9, foamS: 0.9 });
      this.ctx.events.emit('sound', { id: 'osv_bow_slam', at: bow, vol: Math.min(1, power * 0.6) });
      m.slamCool = 2.5;
    }
  }

  // cargo stays where the crane put it: the container backloaded on this voyage is delivered on the next
  resetCargo() {}

  updateTrail(dt) {
    if (!this.root.visible) { this.trail.length = 0; this.ctx.ocean.setTrail([]); return; }
    const moving = this.speed > 0.4;
    this.trailAcc += this.speed * dt;
    const ch = Math.cos(this.heading), sh = Math.sin(this.heading);
    const stern = new THREE.Vector3(this.pos.x + 38 * sh, 0, this.pos.z + 38 * ch);
    if (moving && this.trailAcc > 10) { this.trailAcc = 0; this.trail.unshift({ x: stern.x, z: stern.z, w: 5, s: 0.55 }); }
    for (const p of this.trail) { p.w += dt * 0.7; p.s *= Math.pow(0.97, dt * 10); }
    while (this.trail.length > 38 || (this.trail.length && this.trail[this.trail.length - 1].s < 0.05)) this.trail.pop();
    const pts = [{ x: stern.x, z: stern.z, w: 4.5, s: moving ? 0.75 : 0 }, ...this.trail];
    this.ctx.ocean.setTrail(pts);
  }

  foamSpots() {
    if (!this.root.visible) return [];
    const ch = Math.cos(this.heading), sh = Math.sin(this.heading);
    const P = (lx, lz) => [this.pos.x + lx * ch + lz * sh, this.pos.z - lx * sh + lz * ch];
    const out = [];
    const sp = Math.min(1, this.speed / 5);
    out.push([...P(0, -42), 7 + sp * 6, 0.3 + sp * 0.8]);          // bow wave
    out.push([...P(-9.8, -20), 4, 0.25 + sp * 0.5], [...P(9.8, -20), 4, 0.25 + sp * 0.5]);
    out.push([...P(-9.8, 15), 4, 0.3], [...P(9.8, 15), 4, 0.3]);
    if (this.thrusters) { out.push([...P(0, 46), 10, 0.85], [...P(-11, -34), 5, 0.6], [...P(11, -34), 5, 0.6]); }
    return out;
  }

  updatePuffs(dt, t) {
    for (const s of this.puffs) {
      s.visible = this.root.visible;
      if (!s.visible) continue;
      const src = this.exhaust[(s.userData.ph * 12) % 2 | 0]; if (!src) continue;
      src.getWorldPosition(tmp);
      const p = (s.userData.ph + t * 0.25) % 1;
      s.position.set(tmp.x + p * 14, tmp.y + p * 10, tmp.z + p * 8);
      s.scale.setScalar(1.5 + p * 9);
      s.material.opacity = 0.18 * Math.sin(p * Math.PI);
    }
  }
}

// =============================================================================== helicopter
export class Helicopter {
  constructor(ctx, model, crewModel) {
    this.ctx = ctx;
    this.root = new THREE.Group(); this.root.add(model); this.model = model;
    this.mainRotor = findNode(model, 'main_rotor'); this.tailRotor = findNode(model, 'tail_rotor');
    this.disc = findNode(model, 'rotor_disc'); this.tailDisc = findNode(model, 'tail_disc');
    this.strobes = [];
    model.traverse((o) => { if (o.isMesh && o.material && o.material.name === 'emit_red') this.strobes.push(o); });
    this.landLight = new THREE.SpotLight(0xffffff, 0, 160, 0.5, 0.6, 1.5);
    const ll = findNode(model, 'landing_light');
    if (ll) { ll.add(this.landLight); this.landLight.target.position.set(0, -10, -6); ll.add(this.landLight.target); }
    this.rpm = 0;
    this.state = 'IDLE';
    this.timer = ctx.settings.logistics.helicopterFirstFlightSeconds;
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3();
    this.yaw = 0; this.pitch = 0; this.roll = 0; this.prevYaw = 0;
    this.root.visible = false;
    this.crew = [];
    this.factory = ctx.crewFactory || (ctx.crewFactory = new CrewFactory(crewModel));
    this.phase = 'spooldown'; this.pt = 0; this.door = 0;
    this.buildDoor(model);
  }

  // Sliding cabin door (right side, crew door at local (1.6, 0, -1.7)). The cabin side is a flat wall at x = 1.2:
  // the door is cut from the body's own triangles (so it keeps the stripes/colours), lifted 4 cm off the wall on a
  // thin core, and slides aft over a dark opening patch that stays on the wall.
  buildDoor(model) {
    const body = findNode(model, 'heli_body'); if (!body) return;
    model.updateMatrixWorld(true);
    const WALL = 1.2, Z0 = -2.45, Z1 = -0.95, Y0 = 1.12, Y1 = 2.7;
    const inv = new THREE.Matrix4().copy(model.matrixWorld).invert();
    const a = new THREE.Vector3();
    const byMat = new Map();
    body.traverse((o) => {
      if (!o.isMesh) return;
      const pos = o.geometry.attributes.position, idx = o.geometry.index; const n = idx ? idx.count : pos.count;
      for (let i = 0; i < n; i += 3) {
        const poly = [];
        for (let k = 0; k < 3; k++) { a.fromBufferAttribute(pos, idx ? idx.getX(i + k) : i + k).applyMatrix4(o.matrixWorld).applyMatrix4(inv); poly.push([a.y, a.z, a.x]); }
        if (poly.some((p) => p[2] < WALL - 0.03)) continue;                  // only triangles lying on the flat wall
        let pl = poly;
        for (const [ax, lim, keepLess] of [[1, Z1, true], [1, Z0, false], [0, Y1, true], [0, Y0, false]]) {   // clip to the door rectangle
          const out = [];
          for (let j = 0; j < pl.length; j++) {
            const p = pl[j], q = pl[(j + 1) % pl.length];
            const pin = keepLess ? p[ax] <= lim : p[ax] >= lim, qin = keepLess ? q[ax] <= lim : q[ax] >= lim;
            if (pin) out.push(p);
            if (pin !== qin) { const t = (lim - p[ax]) / (q[ax] - p[ax]); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]); }
          }
          pl = out; if (pl.length < 3) break;
        }
        if (pl.length < 3) continue;
        if (!byMat.has(o.material)) byMat.set(o.material, []);
        const arr = byMat.get(o.material);
        for (let j = 1; j < pl.length - 1; j++) for (const p of [pl[0], pl[j], pl[j + 1]]) arr.push(p);
      }
    });
    const face = (arr, x) => {   // arr: [y, z, x] points on the wall -> flat triangles at x facing +x
      const v = [], nrm = [];
      for (let i = 0; i < arr.length; i += 3) {
        const t = [arr[i], arr[i + 1], arr[i + 2]];
        const cr = (t[1][1] - t[0][1]) * (t[2][0] - t[0][0]) - (t[1][0] - t[0][0]) * (t[2][1] - t[0][1]);   // orientation in (y, z)
        const ord = cr < 0 ? [0, 1, 2] : [0, 2, 1];
        for (const k of ord) { v.push(x, t[k][0], t[k][1]); nrm.push(1, 0, 0); }
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(v.length).fill(1), 3)); return g;
    };
    const mats = new Map();       // the body's materials expect UVs for baked AO, which the door geometry lacks: use plain copies
    const plain = (m) => {
      if (!mats.has(m)) { const c = m.clone(); for (const k of ['aoMap', 'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'lightMap']) c[k] = null; c.onBeforeCompile = m.onBeforeCompile; c.customProgramCacheKey = m.customProgramCacheKey; mats.set(m, c); }
      return mats.get(m);
    };
    this.doorGroup = new THREE.Group(); this.doorSlide = 1.65;
    const panel = new THREE.Group(); this.doorPanel = panel; this.doorGroup.add(panel);
    let whiteMat = null, glass = null;
    for (const [mat, arr] of byMat) {
      if (!arr.length) continue;
      const m = new THREE.Mesh(face(arr, WALL + 0.07), plain(mat)); m.castShadow = true; panel.add(m);
      if (mat.name === 'heli_white') whiteMat = mat;
    }
    if (!whiteMat) whiteMat = byMat.keys().next().value;
    body.traverse((o) => { if (o.isMesh && o.material && o.material.name === 'glass') glass = o.material; });
    // core slab gives the panel its thickness and edge
    const coreG = new THREE.BoxGeometry(0.045, Y1 - Y0, Z1 - Z0);   // the model's materials use vertex colours
    coreG.setAttribute('color', new THREE.Float32BufferAttribute(new Array(coreG.attributes.position.count * 3).fill(1), 3));
    const core = new THREE.Mesh(coreG, plain(whiteMat));
    core.position.set(WALL + 0.0465, (Y0 + Y1) / 2, (Z0 + Z1) / 2); core.castShadow = true; panel.add(core);
    if (glass) { const wg = new THREE.PlaneGeometry(0.62, 0.42); wg.setAttribute('color', new THREE.Float32BufferAttribute(new Array(12).fill(1), 3)); const w = new THREE.Mesh(wg, plain(glass)); w.rotation.y = Math.PI / 2; w.position.set(WALL + 0.072, Y1 - 0.38, Z0 + 0.45); panel.add(w); }
    // handle bar
    const hm = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.22, 0.04), new THREE.MeshStandardMaterial({ color: 0x2a2d31, roughness: 0.6, metalness: 0.5 }));
    hm.position.set(WALL + 0.085, (Y0 + Y1) / 2 - 0.1, Z1 - 0.18); panel.add(hm);
    // dark cabin opening on the wall + guide rails
    const dark = new THREE.Mesh(new THREE.PlaneGeometry(Z1 - Z0, Y1 - Y0), new THREE.MeshStandardMaterial({ color: 0x07090c, roughness: 1, metalness: 0 }));
    dark.rotation.y = Math.PI / 2; dark.position.set(WALL + 0.02, (Y0 + Y1) / 2, (Z0 + Z1) / 2); this.doorGroup.add(dark);
    const railMat = new THREE.MeshStandardMaterial({ color: 0x45494f, roughness: 0.5, metalness: 0.6 });
    for (const y of [Y0 - 0.025, Y1 + 0.025]) { const r = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, Z1 - Z0 + this.doorSlide + 0.1), railMat); r.position.set(WALL + 0.04, y, (Z0 + Z1 + this.doorSlide) / 2); this.doorGroup.add(r); }
    model.add(this.doorGroup);
  }

  get deck() { return this.ctx.field.helideck; }

  get night() { return this.ctx.sky.presetName === 'night'; }

  // Returns true if a flight started, false if one is already under way, null if grounded for the night.
  trigger() {
    if (this.night) { this.ctx.events.emit('alert', { text: 'Helicopter operations are suspended at night', tone: 'amber' }); return null; }
    if (this.state !== 'IDLE') return false;
    const wind = this.ctx.wind;
    // approach from downwind, landing into wind
    const into = new THREE.Vector3(-Math.sin(wind.dir), 0, Math.cos(wind.dir));    // direction the wind comes from
    const d = this.deck;
    const finalDir = into.clone().negate();                                          // the downwind side
    const p4 = d.clone().add(new THREE.Vector3(0, 15, 0));
    const p3 = p4.clone().addScaledVector(finalDir, 320).setY(d.y + 70);
    const p2 = p4.clone().addScaledVector(finalDir, 1300).add(new THREE.Vector3(finalDir.z * 300, 0, -finalDir.x * 300)).setY(220);
    const p0 = new THREE.Vector3(CONFIG.heliSpawn.x, CONFIG.heliSpawn.y, CONFIG.heliSpawn.z).multiplyScalar(0.65).setY(400);
    const p1 = p0.clone().lerp(p2, 0.55).setY(330);
    this.path = new THREE.CatmullRomCurve3([p0, p1, p2, p3, p4]);
    this.pathLen = this.path.getLength();
    this.landYaw = headingOf(into.x, into.z);
    this.s = 0; this.v = 65; this.state = 'INBOUND'; this.rpm = 1; this.root.visible = true;
    this.pos.copy(p0); tmp.copy(this.path.getTangentAt(0)); this.yaw = headingOf(tmp.x, tmp.z); this.prevYaw = this.yaw;
    this.ctx.events.emit('log', '[HELI] Crew-change flight: transit from shore skipped (about 35 min). Now 6 km out.');
    this.ctx.events.emit('alert', { text: 'Crew-change helicopter inbound to the HS-LQ helideck', tone: 'amber' });
    this.ctx.events.emit('timeskip', 'Helicopter transit from shore skipped · about 35 min');
    return true;
  }

  // Guided tour: have a crew-change flight on final approach `remain` m from the helideck (starts one if idle).
  tourApproach(remain = 140) {
    if (this.state === 'IDLE' && !this.trigger()) return false;
    if (this.state !== 'INBOUND') return false;
    this.s = Math.max(this.s, this.pathLen - remain); this.v = Math.min(this.v, 24);
    const u = this.s / this.pathLen; tmp.copy(this.path.getTangentAt(u));
    this.pos.copy(this.path.getPointAt(u)); this.yaw = this.prevYaw = headingOf(tmp.x, tmp.z);
    return true;
  }

  status() {
    return { IDLE: 'Standby ashore', INBOUND: 'Inbound', HOVER: 'Hover', LANDING: 'Landing', ONDECK: 'On deck · crew change', LIFTOFF: 'Lift-off', OUTBOUND: 'Outbound' }[this.state];
  }

  update(dt, t) {
    const L = this.ctx.settings.logistics;
    const d = this.deck;
    let pitchT = 0, rollT = 0;
    switch (this.state) {
      case 'IDLE': if (!this.night) { this.timer -= dt; if (this.timer <= 0) this.trigger(); } break;
      case 'INBOUND': {
        const remain = this.pathLen - this.s;
        const vT = Math.max(3, Math.min(65, Math.sqrt(2 * 1.0 * Math.max(0, remain - 10))));
        const acc = THREE.MathUtils.clamp((vT - this.v), -1.6, 1.2);
        this.v += acc * dt; this.s += this.v * dt;
        const u = Math.min(1, this.s / this.pathLen);
        this.pos.copy(this.path.getPointAt(u));
        tmp.copy(this.path.getTangentAt(u));
        let yawT = headingOf(tmp.x, tmp.z);
        if (remain < 250) yawT = angLerp(yawT, this.landYaw, 1 - remain / 250);
        this.yaw = angLerp(this.yaw, yawT, Math.min(1, dt * 1.2));
        const yawRate = (this.yaw - this.prevYaw) / Math.max(dt, 1e-3);
        pitchT = THREE.MathUtils.clamp(-acc * 0.1, -0.12, 0.2) + (this.v > 20 ? -0.06 : 0);
        rollT = THREE.MathUtils.clamp(yawRate * this.v * 0.02, -0.45, 0.45);
        if (u >= 1) { this.state = 'HOVER'; this.timer = 0; this.ctx.events.emit('log', '[HELI] Hovering over the HS-LQ helideck.'); }
        break;
      }
      case 'HOVER':
        this.timer += dt;
        this.yaw = angLerp(this.yaw, this.landYaw, Math.min(1, dt * 1.5));
        this.pos.set(d.x + Math.sin(t * 0.7) * 0.4, d.y + 15 + Math.sin(t * 1.1) * 0.3, d.z + Math.cos(t * 0.6) * 0.4);
        rollT = Math.sin(t * 0.9) * 0.02; pitchT = 0.03;
        if (this.timer > 5) { this.state = 'LANDING'; this.timer = 0; }
        break;
      case 'LANDING': {
        this.timer += dt;
        const k = smooth(Math.min(1, this.timer / 9));
        this.pos.set(d.x, d.y + 15 * (1 - k), d.z);
        if (k >= 1) { this.state = 'ONDECK'; this.timer = 0; this.phase = 'spooldown'; this.pt = 0; this.ctx.events.emit('log', '[HELI] Touchdown on HS-LQ. Rotors to ground idle.'); this.ctx.events.emit('sound', { id: 'heli_touchdown', at: this.pos }); }
        break;
      }
      case 'ONDECK':
        this.timer += dt; this.pt += dt;
        this.pos.set(d.x, d.y - 0.03, d.z);
        if (this.phase === 'spooldown') {               // rotors settle at ground idle (they keep turning while the crew change happens)
          this.rpm = Math.max(GROUND_IDLE, this.rpm - dt * (1 - GROUND_IDLE) / SPOOL_DOWN);
          if (this.rpm <= GROUND_IDLE) { this.phase = 'dooropen'; this.pt = 0; this.ctx.events.emit('log', '[HELI] Rotors at ground idle. Cabin door opening.'); this.ctx.events.emit('sound', { id: 'heli_door_open', at: this.pos.clone(), vol: 0.9 }); }
        } else if (this.phase === 'dooropen') {
          this.door = smooth(Math.min(1, this.pt / DOOR_TIME));
          if (this.pt >= DOOR_TIME) { this.phase = 'pax'; this.pt = 0; this.startCrew(); this.ctx.events.emit('log', '[HELI] Crew change under way.'); }
        } else if (this.phase === 'pax') {
          this.updateCrew(dt, t);
          if (this.crewDone && this.timer >= L.helicopterTurnaroundSeconds - SPOOL_UP - DOOR_TIME) { this.phase = 'doorclose'; this.pt = 0; this.endCrew(); this.ctx.events.emit('log', '[HELI] Crew change complete. Closing door.'); this.ctx.events.emit('sound', { id: 'heli_door_close', at: this.pos.clone(), vol: 0.9 }); }
        } else if (this.phase === 'doorclose') {
          this.door = 1 - smooth(Math.min(1, this.pt / DOOR_TIME));
          if (this.pt >= DOOR_TIME) { this.phase = 'spoolup'; this.pt = 0; this.door = 0; this.ctx.events.emit('sound', { id: 'heli_spool_up', at: this.pos.clone(), vol: 0.6 }); this.ctx.events.emit('log', '[HELI] Door closed. Rotors to flight power.'); }
        } else {
          this.rpm = Math.min(1, this.rpm + dt * (1 - GROUND_IDLE) / SPOOL_UP);
          if (this.rpm >= 1) { this.state = 'LIFTOFF'; this.timer = 0; this.ctx.events.emit('log', '[HELI] Lifting off from HS-LQ.'); }
        }
        break;
      case 'LIFTOFF': {
        this.timer += dt;
        const k = smooth(Math.min(1, this.timer / 7));
        this.pos.set(d.x, d.y + 22 * k, d.z);
        pitchT = 0.02;
        if (k >= 1) {
          this.state = 'OUTBOUND'; this.timer = 0; this.v = 2;
          const fwd = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
          const a = this.pos.clone(), b = a.clone().addScaledVector(fwd, 600).setY(a.y + 60);
          const shore = new THREE.Vector3(CONFIG.heliSpawn.x, 0, CONFIG.heliSpawn.z).normalize();
          const c = b.clone().addScaledVector(fwd, 600).addScaledVector(shore, 900).setY(260);
          const e = shore.clone().multiplyScalar(6500).setY(420);
          this.path = new THREE.CatmullRomCurve3([a, b, c, e]); this.pathLen = this.path.getLength(); this.s = 0;
        }
        break;
      }
      case 'OUTBOUND': {
        const acc = this.v < 65 ? 1.4 : 0;
        this.v = Math.min(65, this.v + acc * dt); this.s += this.v * dt;
        const u = Math.min(1, this.s / this.pathLen);
        this.pos.copy(this.path.getPointAt(u)); tmp.copy(this.path.getTangentAt(u));
        this.yaw = angLerp(this.yaw, headingOf(tmp.x, tmp.z), Math.min(1, dt * 0.9));
        const yawRate = (this.yaw - this.prevYaw) / Math.max(dt, 1e-3);
        pitchT = -0.12 * (acc > 0 ? 1 : 0.5); rollT = THREE.MathUtils.clamp(yawRate * this.v * 0.02, -0.45, 0.45);
        if (u >= 1) { this.state = 'IDLE'; this.timer = L.helicopterIdleSeconds; this.root.visible = false; this.rpm = 0; this.ctx.events.emit('log', '[HELI] Helicopter clear of the field, returning to shore.'); }
        break;
      }
    }
    this.prevYaw = this.yaw;
    this.pitch += (pitchT - this.pitch) * Math.min(1, dt * 1.5);
    this.roll += (rollT - this.roll) * Math.min(1, dt * 1.5);
    this.root.position.copy(this.pos);
    this.root.rotation.set(this.pitch, this.yaw, this.roll, 'YXZ');
    // rotors: blades when slow, blurred discs when fast
    if (this.state !== 'ONDECK') this.rpm += ((this.state === 'IDLE' ? 0 : 1) - this.rpm) * Math.min(1, dt * 0.4);   // on deck the phases above drive rpm
    if (this.doorPanel) { this.doorPanel.position.z = this.door * this.doorSlide; this.doorGroup.visible = this.root.visible; }
    if (this.mainRotor) this.mainRotor.rotation.y += dt * 31 * this.rpm * (this.rpm > 0.7 ? 0.11 : 1);
    if (this.tailRotor) this.tailRotor.rotation.x += dt * 140 * this.rpm * (this.rpm > 0.7 ? 0.07 : 1);
    if (this.disc) { this.disc.visible = this.rpm > 0.5; this.disc.rotation.y += dt * 9; }
    if (this.tailDisc) this.tailDisc.visible = this.rpm > 0.5;
    if (this.mainRotor) this.mainRotor.traverse((o) => { if (o.isMesh) o.visible = this.rpm < 0.85 || (t * 30 % 1) < 0.5; });
    const strobe = Math.sin(t * 9) > 0.85;
    for (const s of this.strobes) s.visible = strobe || this.ctx.night < 0.5;
    this.landLight.intensity = this.root.visible && this.ctx.night > 0.3 && this.state !== 'OUTBOUND' ? 2500 : 0;
  }

  // Night falls: a flight still on its way in turns back; one already landing or on deck
  // completes the crew change and departs.
  onNight() {
    if (this.state === 'INBOUND' || this.state === 'HOVER') {
      const shore = new THREE.Vector3(CONFIG.heliSpawn.x, 0, CONFIG.heliSpawn.z).normalize();
      const a = this.pos.clone();
      const fwd = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      const b = a.clone().addScaledVector(fwd, Math.max(150, this.v * 6)).setY(Math.max(a.y, 120));
      const c = b.clone().lerp(shore.clone().multiplyScalar(3000), 0.4).setY(300);
      const e = shore.clone().multiplyScalar(6500).setY(420);
      this.path = new THREE.CatmullRomCurve3([a, b, c, e]); this.pathLen = this.path.getLength(); this.s = 0;
      this.v = Math.max(this.v, 3); this.state = 'OUTBOUND';
      this.ctx.events.emit('log', '[HELI] Night falling: helicopter operations suspended. Inbound flight returning to shore.');
      this.ctx.events.emit('alert', { text: 'Night: the inbound helicopter is returning to shore', tone: 'amber' });
    } else if (this.state === 'LANDING' || this.state === 'ONDECK') {
      this.ctx.events.emit('log', '[HELI] Night falling: crew change will complete, then the helicopter departs. No further flights tonight.');
    } else {
      this.ctx.events.emit('log', '[HELI] Helicopter operations suspended until daylight.');
    }
  }

  foamSpots(waves, t) {
    if (!this.root.visible) return [];
    const h = this.pos.y - waves.heightAt(this.pos.x, this.pos.z, t);
    if (h > 45) return [];
    const overDeck = Math.hypot(this.pos.x - this.deck.x, this.pos.z - this.deck.z) < 15;
    if (overDeck) return [];
    return [[this.pos.x, this.pos.z, 16, (1 - h / 45) * 1.2]];
  }

  // Passengers. Disembarking: four step out of the cabin door one after another (fixed release interval) and
  // walk one common lane (a polyline, nobody is routed individually) to the helideck stairs at a steady pace,
  // each keeping a fixed gap behind the person in front. Embarking: four come up from the stairs to a short
  // holding queue on the nose side of the door, outside the rotor disc and well away from the tail rotor, in
  // view of the pilot and clear of the outgoing file; once the last passenger has left they file to the door
  // along their own lane and board one by one. The files have absolute right of way over the platform crew
  // (agent.file, see CrewSpace). The pax phase lasts until the last person has boarded.
  startCrew() {
    const d = this.deck, Y = new THREE.Vector3(0, 1, 0);
    const W = (x, z) => { const v = new THREE.Vector3(x, 0, z).applyAxisAngle(Y, this.yaw); v.x += d.x; v.y = d.y; v.z += d.z; return v; };
    const stairs = new THREE.Vector3(CONFIG.lq.x + 2.0, d.y, CONFIG.lq.z + 2.0);
    const local = stairs.clone().sub(d).applyAxisAngle(Y, -this.yaw);       // stairs in the helicopter frame
    const hit = (ax, az, bx, bz) => {                                        // does a segment cross the fuselage or the tail-rotor zone?
      for (let k = 0; k <= 24; k++) { const x = ax + (bx - ax) * k / 24, z = az + (bz - az) * k / 24; if ((Math.abs(x) < 2.6 && z > -8.3 && z < 11) || Math.hypot(x + 0.42, z - 10.2) < 3.7) return true; }
      return false;
    };
    // out lane (heli frame): door, a step clear of the cabin, then straight to the stairs (round the nose if that is in the way)
    const A = [4.0, -2.2], lane = [[0.55, -1.7], [1.75, -1.7], A];
    if (hit(A[0], A[1], local.x, local.z)) { lane.push([3.8, -8.8]); lane.push([local.x < 0 ? -3.8 : 3.8, -8.8]); }
    lane.push([local.x, local.z]);
    const outPts = lane.map((q) => W(q[0], q[1])); outPts[outPts.length - 1].copy(stairs);
    const outPath = makeLane(outPts);
    // holding queue: a line parallel to the heli axis on the door side, front slot level with the door
    const dist2lane = (x, z) => { let m = 1e9; for (let i = 0; i + 1 < lane.length; i++) { const [x0, z0] = lane[i], [x1, z1] = lane[i + 1]; const l2 = (x1 - x0) ** 2 + (z1 - z0) ** 2 || 1; const t = Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (z - z0) * (z1 - z0)) / l2)); m = Math.min(m, Math.hypot(x - x0 - t * (x1 - x0), z - z0 - t * (z1 - z0))); } return m; };
    let qx = 8.2, best = -1;
    for (const x of [7.6, 8.4, 9.2, 10.0]) { let m = 1e9; for (let k = -1; k < 5; k++) m = Math.min(m, dist2lane(x, -1.7 + 1.3 * k)); if (m > best + 0.05) { best = m; qx = x; } }
    const N = 4, Qz = (k) => -1.7 + GAP * k;                                  // slot k (0 = front, next to the door line)
    const approach = makeLane([stairs.clone(), W(qx, Qz(N) + 1.2), W(qx, Qz(0))]);
    const board = makeLane([W(qx, Qz(N - 1)), W(qx, Qz(0)), W(1.75, -1.7), W(0.55, -1.7)]);
    this.crew = []; this.outPath = outPath; this.boardPath = board;
    const mk = (out, i) => {
      const c = this.factory.spawn(true); c.obj.visible = false; this.ctx.scene.add(c.obj);
      c.ag = Object.assign(agentFields(1000 + this.crew.length, bodyRadius(c)), { x: stairs.x, z: stairs.z, y: d.y, partner: null, file: true, prio: 9, mv: false });
      c.reg = false; c.out = out; c.done = false; c.started = false; c.amt = 0;
      c.path = out ? outPath : approach; c.s = 0; c.sStop = out ? outPath.len : approach.len - i * GAP; c.stage = out ? 'out' : 'approach';
      c.lead = i > 0 ? this.crew[this.crew.length - 1] : null; c.delay = (out ? 0.4 : 0.8) + i * RELEASE * (out ? 1 : 1.2);
      const p0 = laneAt(c.path, 0, tmp3); c.obj.position.set(p0.x, d.y, p0.z); c.obj.rotation.y = this.yaw + Math.PI / 2;
      this.crew.push(c);
    };
    for (let i = 0; i < N; i++) mk(true, i);
    for (let i = 0; i < N; i++) mk(false, i);
    this.crewDone = false; this.boarding = false;
  }
  updateCrew(dt, t) {
    const d = this.deck, Y = new THREE.Vector3(0, 1, 0);
    const people = this.ctx.people && this.ctx.people.ready ? this.ctx.people : null;
    const outs = this.crew.filter((c) => c.out), ins = this.crew.filter((c) => !c.out);
    // the queue boards once the last person has left the cabin and cleared the file
    if (!this.boarding && outs.every((c) => c.done) && ins.every((c) => c.stage === 'wait')) {
      this.boarding = true;
      ins.forEach((c, i) => { c.stage = 'board'; c.path = this.boardPath; c.s = (ins.length - 1 - i) * GAP; c.sStop = this.boardPath.len; c.lead = i > 0 ? ins[i - 1] : null; });
    }
    let all = true;
    for (const c of this.crew) {
      if (c.done) continue;
      all = false;
      c.delay -= dt;
      if (c.delay > 0) continue;
      c.started = true;
      const p = c.obj.position, ag = c.ag;
      if (!c.reg && people) { c.reg = true; people.ext.push(ag); }
      // fixed pace along the lane; the only reason to stop is the person in front
      let ns = Math.min(c.s + PACE * dt, c.sStop);
      const ld = c.lead;
      if (ld && ld.started && !ld.done && ld.path === c.path) ns = Math.min(ns, ld.s - GAP);
      ns = Math.max(ns, c.s);
      const moving = ns - c.s > 1e-5; c.s = ns;
      const ox = p.x, oz = p.z;
      laneAt(c.path, c.s, tmp3); p.x = tmp3.x; p.z = tmp3.z;
      if (moving) c.obj.rotation.y = turnYaw(c.obj.rotation.y, headingOf(tmp3.dx, tmp3.dz), Math.min(1, dt * 9), 9 * dt);
      else if (c.stage === 'wait') c.obj.rotation.y = turnYaw(c.obj.rotation.y, headingOf(d.x - p.x, d.z - p.z), Math.min(1, dt * 3), 3 * dt);   // wait facing the helicopter
      if (c.s >= c.sStop - 1e-4) {
        if (c.stage === 'approach') c.stage = 'wait';
        else if (c.stage !== 'wait') { c.done = true; c.obj.visible = false; this.unreg(c); continue; }
      }
      ag.x = p.x; ag.z = p.z; ag.y = d.y; ag.mv = moving; ag.sf = moving ? 1 : 0;
      if (dt > 1e-4) { ag.vx = (p.x - ox) / dt; ag.vz = (p.z - oz) / dt; }
      c.amt += ((moving ? 1 : 0) - c.amt) * Math.min(1, dt * 8);
      // cabin floor sits above the deck: step down as the door is passed
      tmp.set(p.x - d.x, 0, p.z - d.z).applyAxisAngle(Y, -this.yaw);
      let lift = 0;
      if (Math.abs(tmp.z + 1.7) < 1.0 && tmp.x < 2.1 && tmp.x > 0) lift = 0.62 * (1 - smooth(THREE.MathUtils.clamp((tmp.x - 1.25) / 0.85, 0, 1)));
      c.obj.position.y = d.y + lift;
      c.obj.visible = tmp.x > 1.15 || Math.abs(tmp.z + 1.7) > 1.1 || tmp.x > 2.2;
      if (c.amt > 0.03) { c.phase += dt * PACE * 5.2 * Math.min(1, c.amt + 0.2); walkPose(c, c.phase, Math.min(1, c.amt * 1.3)); }
    }
    this.crewDone = all;
  }
  endCrew() { for (const c of this.crew) { this.ctx.scene.remove(c.obj); this.unreg(c); } this.crew = []; }
  unreg(c) { if (!c.reg) return; c.reg = false; const ext = this.ctx.people && this.ctx.people.ext; if (ext) { const i = ext.indexOf(c.ag); if (i >= 0) ext.splice(i, 1); } }
}
