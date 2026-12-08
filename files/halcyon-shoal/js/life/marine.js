// Marine life and birds. Bodies bend with a travelling wave in the vertex shader
// (side-to-side for fish and sharks, up-and-down for the whale).
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { findNode, bakedMeshes, flatten } from '../core/assets.js';
import { patchMaterial } from '../core/materials.js';
import { softSprite } from '../core/noise.js';
import { mulberry } from '../env/seabed.js';
import { simplifyGeometry } from '../core/lod.js';
import { PathAgent } from '../sim/obstacles.js';
import { mantaMethods } from './manta.js';

const _pv = new THREE.Matrix4(), _inv = new THREE.Matrix4(), _fr = new THREE.Frustum();
const tmpV2 = new THREE.Vector3(), tmpV = new THREE.Vector3(), tmpQ = new THREE.Quaternion(), tmpS = new THREE.Vector3(1, 1, 1), tmpM = new THREE.Matrix4();
const headingOf = (dx, dz) => Math.atan2(-dx, -dz);
const _bp = new THREE.Vector3(), _bf = new THREE.Vector3();
// tail-anchored breach: the tail stock (pivot) stays below the surface; centre = pivot + axis * half length
const BREACH = { pitch: 1.13, half: 12.2, pivot0: -23, pivot1: -10, air: 3.8, launch: 1.3, floor: -31 };
const sm01 = (k) => { k = Math.min(1, Math.max(0, k)); return k * k * (3 - 2 * k); };

// Body-wave patch. axis: 'x' lateral (fish), 'y' vertical (whale). len: body length; amp: tail amplitude.
// Optional: shark:true swaps in a long travelling wave (about 1.1 wavelengths along the body, amplitude growing smoothly
// from the head to ~11% of body length at the tail) driven by an explicit phase uniform (uPhase), a head counter-yaw
// (uHeadYaw) and a follow-the-leader body curve: uTrail[9] holds the lateral offset (model units) of nine stations from
// snout to tail, taken from the path ahead (front half) and the path already swum (rear half), interpolated with a
// Catmull-Rom spline. bend:true adds a parabolic curve (uBend = curvature * scale) for the hammerheads.
function bodyWave(mat, opts) {
  const m = mat.clone();
  patchMaterial(m, { caustic: true });
  const base = m.onBeforeCompile;
  const u = { uWaveT: { value: 0 }, uWaveAmp: { value: opts.amp }, uWaveK: { value: opts.k }, uWaveSpeed: { value: opts.speed || 1 } };
  if (opts.shark) { u.uPhase = { value: 0 }; u.uHeadYaw = { value: 0 }; u.uTrail = { value: new Float32Array(9) }; }
  if (opts.bend) u.uBend = { value: 0 };
  m.userData.wave = u;
  const len = opts.tail - opts.head, zc = (opts.head + opts.tail) / 2;
  m.onBeforeCompile = (sh, r) => {
    base(sh, r);
    Object.assign(sh.uniforms, u);
    const decl = 'uniform float uWaveT; uniform float uWaveAmp; uniform float uWaveK; uniform float uWaveSpeed;\n' + (opts.instanced ? 'attribute float aPhase;\n' : '') +
      (opts.shark ? 'uniform float uPhase; uniform float uHeadYaw; uniform float uTrail[9];\n' : '') + (u.uBend ? 'uniform float uBend;\n' : '');
    const core = opts.shark ? `
        float wT = clamp((transformed.z - (${opts.head.toFixed(3)})) / (${len.toFixed(3)}), 0.0, 1.0);
        float wEnv = 0.035 + 0.965 * pow(wT, 1.8);
        transformed.x += sin(transformed.z * uWaveK - uPhase) * uWaveAmp * wEnv;
        float wHd = 1.0 - smoothstep(0.1, 0.38, wT);
        transformed.x += uHeadYaw * (transformed.z - (${(opts.head + len * 0.25).toFixed(3)})) * wHd;
        float wF = wT * 8.0; int wi = int(min(floor(wF), 7.0)); float wt = wF - float(wi);
        float wp0 = uTrail[max(wi - 1, 0)], wp1 = uTrail[wi], wp2 = uTrail[wi + 1], wp3 = uTrail[min(wi + 2, 8)];
        transformed.x += 0.5 * (2.0 * wp1 + (wp2 - wp0) * wt + (2.0 * wp0 - 5.0 * wp1 + 4.0 * wp2 - wp3) * wt * wt + (3.0 * wp1 - wp0 - 3.0 * wp2 + wp3) * wt * wt * wt);` : `
        float wPh = ${opts.instanced ? 'aPhase' : '0.0'};
        float wT = clamp((transformed.z - (${opts.head.toFixed(3)})) / (${len.toFixed(3)}), 0.0, 1.0);
        float wAmp = uWaveAmp * (${opts.bend ? '0.02 + wT * wT * 1.75' : '0.15 + wT * wT * 1.6'});
        float wS = sin(transformed.z * uWaveK - uWaveT * uWaveSpeed * 6.0 + wPh * 6.2831);
        transformed.${opts.axis} += wS * wAmp;` + (opts.bend ? `
        float wBz = transformed.z - (${zc.toFixed(3)});
        transformed.x -= 0.5 * uBend * wBz * wBz;` : '');
    sh.vertexShader = decl + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>' + core);
  };
  const k0 = m.customProgramCacheKey;
  m.customProgramCacheKey = () => k0() + ':wave' + opts.axis + (opts.instanced ? 'i' : '') + (opts.shark ? 's' : '') + (opts.bend ? 'b' : '');
  return m;
}
const setU = (root, name, v) => root.traverse((o) => { if (o.isMesh && o.material.userData.wave && o.material.userData.wave[name]) o.material.userData.wave[name].value = v; });

function meshesOf(root) { const out = []; root.updateMatrixWorld(true); root.traverse((o) => { if (o.isMesh) out.push(o); }); return out; }

export class Marine {
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.schools = []; this.residents = []; this.turtles = [];
    this.sightings = { whaleshark: null, whale: null, bluewhale: null, hammerheads: null, dolphins: null, flyingfish: null, manta: null };
    this.podCentre = new THREE.Object3D();
    this.ffCentre = new THREE.Object3D();      // camera anchor that rides along with the shoal
    this.time = 0;
    this.wake = Array.from({ length: 4 }, () => [0, 0, 0, 0]); this.wakeK = 0; this.regSplash = false;
  }

  async build() {
    const { assets, quality } = this.ctx;
    const fish = await assets.get('fish');
    const total = quality.tier.fish;
    // schools: scad (many, small), trevally, barracuda
    const plan = [['fish_scad', Math.round(total * 0.55), 3], ['fish_trevally', Math.round(total * 0.3), 2], ['fish_barracuda', Math.max(12, Math.round(total * 0.15)), 1]];
    const rnd = mulberry(77);
    for (const [name, count, nSchools] of plan) {
      const node = findNode(fish.scene, name); if (!node) continue;
      const parts = bakedMeshes(node);
      const per = Math.max(6, Math.floor(count / nSchools));
      for (let s = 0; s < nSchools; s++) {
        const k = this.schools.length % 3;
        const around = k === 0 ? new THREE.Vector3(-22, 0, 30) : k === 1 ? new THREE.Vector3(0, 0, 0) : new THREE.Vector3(CONFIG.lq.x, 0, CONFIG.lq.z);
        const school = { fish: [], meshes: [], center: new THREE.Vector3(), angle: rnd() * 6.28, radius: k === 0 ? 9 + rnd() * 8 : 20 + rnd() * 30, depth: k === 0 ? -10 - rnd() * 8 : -6 - rnd() * 24, speed: 0.06 + rnd() * 0.06, dir: rnd() < 0.5 ? 1 : -1, around };
        for (const p of parts) {
          const geo = p.geometry.clone();
          const ph = new Float32Array(per); for (let i = 0; i < per; i++) ph[i] = rnd();
          geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(ph, 1));
          geo.computeBoundingBox();
          const bb = geo.boundingBox;
          const mat = bodyWave(p.material, { axis: 'x', head: bb.min.z, tail: bb.max.z, amp: (bb.max.z - bb.min.z) * 0.06, k: 9 / (bb.max.z - bb.min.z), speed: 2.2, instanced: true });
          const im = new THREE.InstancedMesh(geo, mat, per); im.frustumCulled = false; im.castShadow = false;
          school.meshes.push(im); this.group.add(im);
          // distant LOD: ~12 % of the triangles, same material, shares the instance matrices (and the per-fish phase) with the near mesh
          const gf = simplifyGeometry(p.geometry, quality.tierName === 'phone' ? 0.08 : 0.12); gf.setAttribute('aPhase', geo.attributes.aPhase);
          const imf = new THREE.InstancedMesh(gf, mat, per); imf.instanceMatrix = im.instanceMatrix; imf.frustumCulled = false; imf.castShadow = false; imf.visible = false;
          (school.far ||= []).push(imf); this.group.add(imf);
        }
        for (let i = 0; i < per; i++) {
          const slot = new THREE.Vector3((rnd() - 0.5) * 9, (rnd() - 0.5) * 4, (rnd() - 0.5) * 9);
          school.fish.push({ slot, pos: new THREE.Vector3(), vel: new THREE.Vector3(), ph: rnd() * 6.28, scale: 0.8 + rnd() * 0.45 });
        }
        this.schools.push(school);
      }
    }
    // resident groupers by the CPP jacket legs
    const grouper = findNode(fish.scene, 'fish_grouper');
    if (grouper) {
      for (let i = 0; i < 7; i++) {
        const g = grouper.clone(true); g.position.set(0, 0, 0); g.updateMatrixWorld(true);
        flatten(g).forEach((m) => { m.material = bodyWave(m.material, { axis: 'x', head: -0.45, tail: 0.45, amp: 0.035, k: 7, speed: 0.6 }); });
        const legs = this.ctx.field.cppLegs;
        const [lx, lz] = legs[i % legs.length];
        // legs batter outward with depth (1 in 10); groupers hold station ~3.5 m outside the leg
        const y = -12 - rnd() * 25, bx = Math.sign(lx) * -y * 0.1, bz = Math.sign(lz) * -y * 0.1;
        const out = new THREE.Vector3(lx, 0, lz).normalize();
        const leg = new THREE.Vector3(lx + bx, y, lz + bz);
        g.userData = { home: leg.clone().addScaledVector(out, 3.5), leg, ph: rnd() * 6.28 };
        g.scale.setScalar(0.9 + rnd() * 0.5);
        this.group.add(g); this.residents.push(g);
      }
    }
    // turtles
    const turtle = await assets.get('turtle');
    for (let i = 0; i < 3; i++) {
      const t = turtle.scene.clone(true);
      t.userData = { angle: i * 2.1, radius: 50 + i * 25, depth: -10 - i * 6, ph: i, nextBreath: 30 + i * 25, breathing: 0,
        fl: findNode(t, 'flipper_l'), fr: findNode(t, 'flipper_r'), hl: findNode(t, 'hind_l'), hr: findNode(t, 'hind_r') };
      t.scale.setScalar(1.0 + i * 0.15);
      this.group.add(t); this.turtles.push(t);
    }
    // whale shark and whale (hidden until a sighting)
    const ws = await assets.get('whaleshark');
    // an aggregation: the first is the lead (followed by the camera), the rest swim loosely with it
    const nShark = { phone: 2, pc: 3, plus: 4 }[quality.tierName] || 3;
    const sharkScale = [1.2, 1.0, 0.88, 1.08];          // 14 m model: ~16.5, 14, 12, 15 m
    this.sharks = [];
    for (let i = 0; i < nShark; i++) {
      const sh = ws.scene.clone(true);
      flatten(sh).forEach((m) => { m.material = bodyWave(m.material, { axis: 'x', head: -7.0, tail: 6.8, amp: 1.6, k: 0.5, speed: 0.3, shark: true }); });
      sh.scale.setScalar(sharkScale[i]);
      sh.visible = false; sh.userData.ph = i * 1.7; sh.userData.phi = i * 2.3; this.group.add(sh); this.sharks.push(sh);
    }
    this.whaleshark = this.sharks[0];
    const wh = await assets.get('whale');
    this.whale = wh.scene.clone(true);
    this.whale.scale.setScalar(1.3);                     // a big adult, ~19 m
    flatten(this.whale).forEach((m) => { m.material = bodyWave(m.material, { axis: 'y', head: -6.8, tail: 7.7, amp: 0.38, k: 0.42, speed: 0.3 }); });
    this.whale.visible = false; this.group.add(this.whale);
    this.blowhole = findNode(this.whale, 'blowhole');
    // blue whale (~25 m) and a group of scalloped hammerheads
    const bw = await assets.get('bluewhale');
    this.bluewhale = bw.scene.clone(true);
    flatten(this.bluewhale).forEach((m) => { m.material = bodyWave(m.material, { axis: 'y', head: -12.4, tail: 12.1, amp: 0.55, k: 0.24, speed: 0.2 }); });
    this.bluewhale.visible = false; this.group.add(this.bluewhale);
    this.blueBlowhole = findNode(this.bluewhale, 'blowhole');
    this.buildManta();
    const hh = await assets.get('hammerhead');
    const nH = { phone: 3, pc: 4, plus: 5 }[quality.tierName] || 4;
    this.hammers = [];
    for (let i = 0; i < nH; i++) {
      const h = hh.scene.clone(true);
      flatten(h).forEach((m) => { m.material = bodyWave(m.material, { axis: 'x', head: -1.6, tail: 1.74, amp: 0.1, k: 2.4, speed: 0.75, bend: true }); });
      h.scale.setScalar(0.9 + ((i * 37) % 10) / 40); h.userData.ph = i * 0.73;
      h.visible = false; this.group.add(h); this.hammers.push(h);
    }
    this.blow = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(240 * 3), 3)),
      new THREE.PointsMaterial({ size: 0.9, map: softSprite(32), color: 0xf2f6f8, transparent: true, opacity: 0, depthWrite: false }));
    this.blow.frustumCulled = false; this.ctx.scene.add(this.blow);
    this.blowSeeds = Array.from({ length: 240 }, () => [Math.random(), Math.random(), Math.random()]);
    this.blowT = -1;
    this.buildJellies();
    await this.buildBirds();
    await this.buildDolphins();
    await this.buildFlyingFish();
    this.perchModel = (await this.ctx.assets.get('gull_perched')).scene;
    this.buildPerchedGulls();
    this.buildHunters();
  }

  buildJellies() {
    this.jellies = [];
    const mat = new THREE.MeshPhysicalMaterial({ color: 0xcfe6f2, transparent: true, opacity: 0.35, roughness: 0.1, transmission: 0, depthWrite: false, side: THREE.DoubleSide, emissive: 0x335566, emissiveIntensity: 0.2 });
    const geo = new THREE.SphereGeometry(0.18, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    const rnd = mulberry(4);
    for (let i = 0; i < 18; i++) {
      const j = new THREE.Mesh(geo, mat); j.userData = { o: new THREE.Vector3((rnd() - 0.5) * 36, (rnd() - 0.5) * 16, (rnd() - 0.5) * 36), ph: rnd() * 6.28 };
      this.group.add(j); this.jellies.push(j);
    }
  }

  async buildBirds() {
    const gull = await this.ctx.assets.get('gull');
    this.gullModel = gull.scene;
    this.birds = [];
    const n = Math.round(this.ctx.quality.tier.birds * 1.6);
    const rnd = mulberry(31);
    for (let i = 0; i < n; i++) {
      const g = gull.scene.clone(true);
      g.userData = { wl: findNode(g, 'wing_l'), wr: findNode(g, 'wing_r'), c: i % 3 === 2 ? new THREE.Vector3(CONFIG.lq.x, 0, CONFIG.lq.z) : new THREE.Vector3(0, 0, 0),
        r: 40 + rnd() * 90, h: 25 + rnd() * 50, sp: (0.12 + rnd() * 0.12) * (rnd() < 0.5 ? 1 : -1), a: rnd() * 6.28, ph: rnd() * 6.28 };
      g.scale.setScalar(1.6);
      this.ctx.scene.add(g); this.birds.push(g);
    }
  }

  // ---------------------------------------------------------------- sightings
  spawnWhaleShark() {
    if (this.sightings.whaleshark) return false;
    const cam = this.ctx.camera.position;
    const under = this.ctx.underwater.active;
    const c = under ? new THREE.Vector3(cam.x, 0, cam.z) : new THREE.Vector3(30, 0, 40);
    const a = Math.random() * Math.PI * 2;
    const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const side = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(under ? 9 : 14);
    const y = under ? Math.min(-3, cam.y + 1) : -1.6;
    const path = new THREE.CatmullRomCurve3([c.clone().addScaledVector(dir, -40).add(side).setY(y - 1), c.clone().addScaledVector(dir, -12).add(side).setY(y), c.clone().addScaledVector(dir, 14).add(side).setY(y + 0.4), c.clone().addScaledVector(dir, 60).setY(y - 2), c.clone().addScaledVector(dir, 110).setY(y - 5)]);
    const pts = path.points;
    const side1 = new THREE.Vector3(-dir.z, 0, dir.x);
    const slots = [[0, 0, 0], [-1, -14, -1.5], [1, -26, -3], [-0.4, -40, -0.8]];   // lateral (x 16 m), behind (m), depth (m)
    const members = this.sharks.map((sh, i) => {
      const [lat, back, dy] = slots[i];
      const p2 = i === 0 ? path : new THREE.CatmullRomCurve3(pts.map((q, k) => q.clone().addScaledVector(side1, lat * 16 + Math.sin(k * 1.9 + i) * 4).addScaledVector(dir, back).setY(Math.min(q.y + dy, under ? q.y : -2.2))));
      sh.visible = true;
      return { sh, speed: 1.2 * (i ? 1.0 + (Math.random() - 0.5) * 0.08 : 1), agent: new PathAgent(this.ctx.obstacles, p2, { radius: 6, lead: 16, turn: 0.4, opt: { self: 'whaleshark', look: 32, margin: 10 } }) };
    });
    this.sightings.whaleshark = { path, s: 0, len: path.getLength(), speed: 1.2, agent: members[0].agent, members };
    this.ctx.events.emit('alert', { text: members.length > 1 ? `Sighting: ${members.length} whale sharks feeding near the platforms` : 'Sighting: whale shark feeding near the platforms', tone: 'cyan', follow: 'whaleshark' });
    this.ctx.events.emit('log', '[MARINE] Whale shark sighted near the jackets, feeding at the surface.');
    return true;
  }

  spawnWhale() {
    if (this.sightings.whale) return false;
    const a = Math.random() * Math.PI * 2, r = 260;
    const c = new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r);
    const dir = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
    const pts = [];
    for (let i = 0; i <= 8; i++) pts.push(c.clone().addScaledVector(dir, (i - 4) * 120).addScaledVector(c.clone().normalize(), Math.sin(i) * 40).setY(-14));
    const path = new THREE.CatmullRomCurve3(pts);
    this.sightings.whale = { path, s: 0, len: path.getLength(), speed: 2.6, surf: 0, t: 0, agent: new PathAgent(this.ctx.obstacles, path, { radius: 9, lead: 46, turn: 0.2, opt: { self: 'whale', look: 80, margin: 18 } }) };
    this.whale.visible = true;
    this.ctx.events.emit('alert', { text: "Rare sighting: Bryde's whale surfacing near the field", tone: 'indigo', follow: 'whale' });
    this.ctx.events.emit('log', "[MARINE] Bryde's whale sighted about 300 m from HS-CPP.");
    return true;
  }

  // the largest animal on Earth: a slow pass, a tall blow, then a fluke-up dive
  spawnBlueWhale() {
    if (this.sightings.bluewhale) return false;
    const a = Math.random() * Math.PI * 2, r = 320;
    const c = new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r);
    const dir = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
    const pts = [];
    for (let i = 0; i <= 8; i++) pts.push(c.clone().addScaledVector(dir, (i - 4) * 140).addScaledVector(c.clone().normalize(), Math.sin(i * 0.8) * 50).setY(-18));
    const path = new THREE.CatmullRomCurve3(pts);
    this.sightings.bluewhale = { will: Math.random() < 1 / 3, breached: false, br: null, force: false, path, speed: 2.2, t: 32, agent: new PathAgent(this.ctx.obstacles, path, { radius: 14, lead: 60, turn: 0.14, opt: { self: 'bluewhale', look: 110, margin: 24 } }) };
    this.bluewhale.visible = true;
    this.ctx.events.emit('alert', { text: 'Rare sighting: a blue whale passing the field', tone: 'indigo', follow: 'bluewhale' });
    this.ctx.events.emit('log', '[MARINE] Blue whale sighted about 300 m from HS-CPP, est. 25 m.');
    return true;
  }

  // a small group cruising mid-water past the jackets
  spawnHammerheads() {
    if (this.sightings.hammerheads) return false;
    const cam = this.ctx.camera.position, under = this.ctx.underwater.active;
    const c = under ? new THREE.Vector3(cam.x, 0, cam.z) : new THREE.Vector3(-20, 0, 25);
    const a = Math.random() * Math.PI * 2;
    const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), side = new THREE.Vector3(-dir.z, 0, dir.x);
    const y = under ? Math.min(-4, cam.y - 1) : -7;
    const base = [-50, -20, 10, 40, 80, 120].map((d, k) => c.clone().addScaledVector(dir, d).addScaledVector(side, Math.sin(k * 1.3) * 10).setY(y - Math.abs(Math.sin(k)) * 3));
    const members = this.hammers.map((h, i) => {
      const off = side.clone().multiplyScalar((i % 2 ? 1 : -1) * (2 + i * 1.6)).addScaledVector(dir, -i * 3.5);
      const path = new THREE.CatmullRomCurve3(base.map((q, k) => q.clone().add(off).setY(q.y + Math.sin(i * 2 + k) * 1.2)));
      h.visible = true;
      return { sh: h, speed: 1.7 + (Math.random() - 0.5) * 0.1, agent: new PathAgent(this.ctx.obstacles, path, { radius: 2, lead: 8, turn: 0.8, opt: { self: 'hammerheads', look: 14, margin: 4 } }) };
    });
    this.sightings.hammerheads = { members, agent: members[0].agent };
    this.ctx.events.emit('alert', { text: `Sighting: ${members.length} scalloped hammerheads near the jackets`, tone: 'cyan', follow: 'hammerheads' });
    this.ctx.events.emit('log', '[MARINE] Scalloped hammerheads cruising past the platform legs.');
    return true;
  }

  target(name) { return name === 'manta' ? this.manta : name === 'whale' ? this.whale : name === 'bluewhale' ? this.bluewhale : name === 'hammerheads' ? this.hammers[0] : name === 'flyingfish' ? this.ffCentre : name === 'dolphins' ? this.podCentre : this.whaleshark; }

  // ---------------------------------------------------------------- update
  update(dt, t, waves) {
    this.time = t;
    this.splashes = this.ctx.splashes;
    const under = this.ctx.underwater.active;
    const cam = this.ctx.camera.position;
    const nearField = Math.hypot(cam.x, cam.z) < 600;
    const doFish = under;     // the sea is opaque from above: nothing below the waterline can be seen from outside
    this.cullSchools(doFish, t);
    if (doFish) this.updateSchools(dt, t);
    for (const g of this.residents) {
      g.visible = under; if (!under) continue;
      const u = g.userData;
      g.position.set(u.home.x + Math.sin(t * 0.08 + u.ph) * 1.4, u.home.y + Math.sin(t * 0.3 + u.ph) * 0.6, u.home.z + Math.cos(t * 0.07 + u.ph) * 1.4);
      const dx = g.position.x - u.leg.x, dz = g.position.z - u.leg.z, d = Math.hypot(dx, dz);   // never inside the leg
      if (d < 2.4) { g.position.x = u.leg.x + dx / d * 2.4; g.position.z = u.leg.z + dz / d * 2.4; }
      g.rotation.y = headingOf(Math.cos(t * 0.08 + u.ph) * 1.4, -Math.sin(t * 0.07 + u.ph) * 1.4);
      g.traverse((o) => { if (o.isMesh) o.material.userData.wave.uWaveT.value = t; });
    }
    for (const tu of this.turtles) this.updateTurtle(tu, dt, t, waves);
    this.updateBigOnes(dt, t, waves);
    for (const j of this.jellies) {
      j.visible = under; if (!under) continue;
      const u = j.userData;
      u.o.y += dt * 0.08 * (0.5 + Math.sin(t * 1.4 + u.ph) * 0.5);
      if (u.o.y > 8) u.o.y = -8;
      const wrap = (v, h) => (((v + h) % (2 * h)) + 2 * h) % (2 * h) - h;
      j.position.set(cam.x + wrap(u.o.x - cam.x * 0, 18), Math.min(-1, cam.y + u.o.y), cam.z + wrap(u.o.z, 18));
      const p = 1 + Math.sin(t * 2.4 + u.ph) * 0.18; j.scale.set(p, 1 / p, p);
    }
    for (const b of this.birds) {
      const u = b.userData;
      u.a += u.sp * dt;
      const x = u.c.x + Math.cos(u.a) * u.r, z = u.c.z + Math.sin(u.a) * u.r, y = u.h + Math.sin(t * 0.4 + u.ph) * 6;
      const nx = u.c.x + Math.cos(u.a + u.sp * 0.1) * u.r, nz = u.c.z + Math.sin(u.a + u.sp * 0.1) * u.r;
      b.position.set(x, y, z);
      b.rotation.set(0, headingOf(nx - x, nz - z), -Math.sign(u.sp) * 0.35, 'YXZ');
      const flap = Math.sin(t * 6 + u.ph) > -0.2 && Math.sin(t * 0.35 + u.ph) > 0 ? Math.sin(t * 9 + u.ph) * 0.6 : 0.08;
      if (u.wl) { u.wl.rotation.z = -flap; u.wr.rotation.z = flap; }
      b.visible = !under && !this.isNight;
    }
    this.updatePerched(dt, t, waves);
    this.updateHunters(dt, t, waves);
    this.updateDolphins(dt, t, waves);
    this.updateFlyingFish(dt, t, waves);
  }

  get isNight() { return this.ctx.sky.presetName === 'night'; }

  // per school: out of the view frustum or beyond the fog -> hidden; close -> full model; otherwise the simplified one
  cullSchools(on, t) {
    const cam = this.ctx.camera, c = cam.position;
    cam.updateMatrixWorld();
    _pv.multiplyMatrices(cam.projectionMatrix, _inv.copy(cam.matrixWorld).invert()); _fr.setFromProjectionMatrix(_pv);
    const pl = _fr.planes, tier = this.ctx.quality.tierName, maxD = Math.sqrt(Math.log(50)) / CONFIG.fogBelowDensity * ({ phone: 0.8, pc: 1, plus: 1.05 }[tier] || 1), nearD = { phone: 10, pc: 24, plus: 36 }[tier] || 24;
    for (const sc of this.schools) {
      let mode = 0;      // 0 hidden, 1 near, 2 far
      if (on) {
        const x = sc.center.x, y = sc.center.y, z = sc.center.z, R = 15, d = Math.hypot(x - c.x, y - c.y, z - c.z);
        let seen = d - R < maxD;
        for (let i = 0; seen && i < 6; i++) { const p = pl[i]; if (p.normal.x * x + p.normal.y * y + p.normal.z * z + p.constant < -R) seen = false; }
        if (seen) mode = d - R < nearD ? 1 : 2;
      }
      sc.vis = mode > 0;
      for (const m of sc.meshes) { m.visible = mode === 1; if (on) m.material.userData.wave.uWaveT.value = t; }
      if (sc.far) for (const m of sc.far) m.visible = mode === 2;
    }
  }

  updateSchools(dt, t) {
    const cam = this.ctx.camera.position;
    const shark = this.sightings.whaleshark ? this.whaleshark.position : null;
    for (const sc of this.schools) {
      sc.angle += dt * sc.speed * sc.dir;
      sc.center.set(sc.around.x + Math.cos(sc.angle) * sc.radius, sc.depth + Math.sin(t * 0.2 + sc.radius) * 2, sc.around.z + Math.sin(sc.angle) * sc.radius);
      if (!sc.vis) { sc.hid = true; continue; }          // nobody is looking: skip the per-fish work
      if (sc.hid) { sc.hid = false; for (const f of sc.fish) { f.pos.set(0, 0, 0); f.vel.set(0, 0, 0); } }   // re-seat on the slots when it comes back into view
      const fwd = tmpV.set(-Math.sin(sc.angle) * sc.dir, 0, Math.cos(sc.angle) * sc.dir);
      const yaw = Math.atan2(fwd.x, fwd.z);
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      sc.fish.forEach((f, i) => {
        const sl = f.slot;
        const tx = sc.center.x + sl.x * cy + sl.z * sy + Math.sin(t * 0.7 + f.ph) * 0.8;
        const ty = sc.center.y + sl.y + Math.sin(t * 0.9 + f.ph) * 0.3;
        const tz = sc.center.z - sl.x * sy + sl.z * cy + Math.cos(t * 0.6 + f.ph) * 0.8;
        let ax = (tx - f.pos.x) * 0.9 - f.vel.x * 1.2, ay = (ty - f.pos.y) * 0.9 - f.vel.y * 1.2, az = (tz - f.pos.z) * 0.9 - f.vel.z * 1.2;
        for (const threat of [cam, shark]) {
          if (!threat) continue;
          const dx = f.pos.x - threat.x, dy = f.pos.y - threat.y, dz = f.pos.z - threat.z, d2 = dx * dx + dy * dy + dz * dz;
          const r = threat === cam ? 5 : 9;
          if (d2 < r * r) { const k = (r * r - d2) / (r * r) * 30 / Math.sqrt(d2 + 0.01); ax += dx * k; ay += dy * k * 0.5; az += dz * k; }
        }
        f.vel.x += ax * dt; f.vel.y += ay * dt; f.vel.z += az * dt;
        if (f.pos.lengthSq() === 0) f.pos.set(tx, ty, tz);
        f.pos.addScaledVector(f.vel, dt);
        const sp = Math.hypot(f.vel.x, f.vel.z) + 0.3;
        tmpQ.setFromEuler(new THREE.Euler(-f.vel.y * 0.2, headingOf(f.vel.x + fwd.x * 0.3, f.vel.z + fwd.z * 0.3), 0, 'YXZ'));
        tmpS.setScalar(f.scale);
        tmpM.compose(f.pos, tmpQ, tmpS);
        for (const m of sc.meshes) m.setMatrixAt(i, tmpM);
      });
      for (const m of sc.meshes) m.instanceMatrix.needsUpdate = true;
    }
  }

  updateTurtle(tu, dt, t, waves) {
    const u = tu.userData;
    if (!u.agent) {
      u.agent = new PathAgent(this.ctx.obstacles, new THREE.LineCurve3(new THREE.Vector3(Math.cos(u.angle) * u.radius, u.depth, Math.sin(u.angle) * u.radius), new THREE.Vector3(Math.cos(u.angle - 0.1) * u.radius, u.depth, Math.sin(u.angle - 0.1) * u.radius)), { radius: 1.5, turn: 0.5, opt: { self: 'turtle', look: 14, margin: 6 } });
    }
    u.angle -= dt * 0.35 / u.radius * 6;
    u.nextBreath -= dt;
    let y = u.depth + Math.sin(t * 0.2 + u.ph) * 1.5;
    const a = u.agent;
    if (u.nextBreath < 0) {        // rise to breathe, pause at the surface, dive again
      u.breathing += dt;
      const k = u.breathing < 15 ? u.breathing / 15 : u.breathing < 25 ? 1 : Math.max(0, 1 - (u.breathing - 25) / 15);
      y = THREE.MathUtils.lerp(y, waves.heightAt(a.pos.x, a.pos.z, t) - 0.2, k * k * (3 - 2 * k));
      if (u.breathing > 40) { u.breathing = 0; u.nextBreath = 60 + Math.random() * 60; }
    }
    // swim toward a point a little ahead on the orbit, steering round jackets and other animals
    const carrot = new THREE.Vector3(Math.cos(u.angle - 0.25) * u.radius, y, Math.sin(u.angle - 0.25) * u.radius);
    a.seek(dt, 0.45, carrot, false);
    a.pos.y = Math.max(y, this.floorAt(a.pos.x, a.pos.z) + 1.2);
    tu.position.copy(a.pos);
    tu.rotation.set(0, a.heading, 0);
    const flap = Math.sin(t * 1.6 + u.ph);
    if (u.fl) { u.fl.rotation.z = flap * 0.5; u.fr.rotation.z = -flap * 0.5; u.fl.rotation.y = flap * 0.2; u.fr.rotation.y = -flap * 0.2; }
    if (u.hl) { u.hl.rotation.z = flap * 0.2; u.hr.rotation.z = -flap * 0.2; }
  }

  floorAt(x, z) { return this.ctx.seabed && this.ctx.seabed.heightAt ? this.ctx.seabed.heightAt(x, z) : -45; }

  // spheres other agents (and the vessel) steer round
  spheres() {
    const out = [];
    if (this.sightings.whale) { const p = this.whale.position; out.push({ x: p.x, y: p.y, z: p.z, r: 9, owner: 'whale' }); }
    if (this.sightings.bluewhale) { const p = this.bluewhale.position; out.push({ x: p.x, y: p.y, z: p.z, r: 14, owner: 'bluewhale' }); }
    if (this.sightings.whaleshark) for (const m of this.sightings.whaleshark.members) { const p = m.sh.position; out.push({ x: p.x, y: p.y, z: p.z, r: 6, owner: 'whaleshark' }); }
    if (this.sightings.manta) { const p = this.manta.position; out.push({ x: p.x, y: p.y, z: p.z, r: 3.6, owner: 'manta' }); }
    if (this.sightings.dolphins) { const p = this.podCentre.position; out.push({ x: p.x, y: -2, z: p.z, r: 5, owner: 'dolphins' }); }
    return out;
  }

  updateBigOnes(dt, t, waves) {
    const s = this.sightings;
    this.whale.traverse((o) => { if (o.isMesh) o.material.userData.wave.uWaveT.value = t; });
    if (s.whaleshark) {
      let alive = 0;
      for (const m of s.whaleshark.members) {
        if (!m.sh.visible) continue;
        const a = m.agent, k = m.sh.scale.x;
        const y0 = a.pos.y;
        // body mechanics: a ~0.3 Hz travelling wave; a smoothed heading that leads into turns; the body lies along the path
        if (m.phi === undefined) { m.phi = m.sh.userData.phi; m.hd = a.heading; m.pitch = 0; m.roll = 0; m.kF = 0; m.trail = [[a.pos.x, a.pos.z]]; m.hdv = 0; }
        const surge = 1 + 0.05 * Math.sin(m.phi * 0.5 + 1.2);
        a.update(dt, m.speed * surge, true);
        // heading: damped spring toward the agent's heading (no snapping when the avoidance steering kicks in)
        const dHd = ((a.heading - m.hd + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        const wrapA = (x) => ((x + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        m.ra = (m.ra || 0) + (wrapA(a.heading - (m.pA ?? a.heading)) / Math.max(dt, 1e-3) - (m.ra || 0)) * Math.min(1, dt * 3); m.pA = a.heading;
        m.hdv += (dHd * 4.84 + (m.ra - m.hdv) * 4.4) * Math.min(dt, 0.1);   // critically damped, with the agent's turn rate fed forward
        m.hd += m.hdv * Math.min(dt, 0.1);
        const wob = 0.05 * Math.sin(m.phi - 1.0);                    // ~3 degrees of recoil yaw per stroke
        const yaw = m.hd + wob;
        m.phi += dt * Math.PI * 2 * 0.3 * THREE.MathUtils.clamp(m.speed * surge / 1.2, 0.7, 1.4);
        // follow-the-leader body curve: rear half from the trail already swum, front half from the arc to the path ahead
        const tr = m.trail, lastT = tr[tr.length - 1];
        if (Math.hypot(a.pos.x - lastT[0], a.pos.z - lastT[1]) > 0.5) { tr.push([a.pos.x, a.pos.z]); if (tr.length > 80) tr.shift(); }
        const cs = Math.cos(m.hd), sn = Math.sin(m.hd), xAx = [cs, -sn], fw = [-sn, -cs];
        const carrot = a.path.getPointAt(Math.min(1, (a.s + a.lead) / a.len));
        const wx = carrot.x - a.pos.x, wz = carrot.z - a.pos.z, lat = wx * xAx[0] + wz * xAx[1], fo = wx * fw[0] + wz * fw[1];
        const kTarget = fo > 0.5 ? THREE.MathUtils.clamp(2 * lat / (lat * lat + fo * fo), -0.07, 0.07) : 0;
        m.kF += (kTarget - m.kF) * Math.min(1, dt * 1.2);
        const trailLat = (d) => {          // lateral offset (world m) of the swum path d metres behind the origin
          let acc = 0, px = a.pos.x, pz = a.pos.z;
          for (let i = tr.length - 1; i >= 0; i--) {
            const sx = tr[i][0], sz = tr[i][1], seg = Math.hypot(sx - px, sz - pz);
            if (acc + seg >= d) { const f = seg > 1e-6 ? (d - acc) / seg : 0; return ((px + (sx - px) * f - a.pos.x) * xAx[0] + (pz + (sz - pz) * f - a.pos.z) * xAx[1]); }
            acc += seg; px = sx; pz = sz;
          }
          return ((px - a.pos.x) * xAx[0] + (pz - a.pos.z) * xAx[1]);
        };
        if (!m.tl) m.tl = new Float32Array(9);
        for (let i = 0; i < 9; i++) {
          const z = (-7.0 + i * 13.8 / 8) * k;                        // station along the body, world m (negative is ahead of the origin)
          m.tl[i] = (z < 0 ? 0.5 * m.kF * z * z : trailLat(z)) / k;   // model units
        }
        setU(m.sh, 'uPhase', m.phi); setU(m.sh, 'uTrail', m.tl);
        setU(m.sh, 'uHeadYaw', -0.06 * Math.sin(0.5 * -3.4 - m.phi));
        a.pos.y = Math.max(a.pos.y, this.floorAt(a.pos.x, a.pos.z) + 3 * k);
        a.pos.y = Math.min(a.pos.y, waves.heightAt(a.pos.x, a.pos.z, t) - 1.3 * k);   // dorsal fin just under the surface
        m.sh.position.copy(a.pos);
        const vy = (a.pos.y - y0) / Math.max(dt, 1e-3) / m.speed;
        m.pitch += (THREE.MathUtils.clamp(vy, -0.35, 0.35) * 0.6 - m.pitch) * Math.min(1, dt * 1.2);
        m.roll += (THREE.MathUtils.clamp(m.hdv * -0.5, -0.08, 0.08) - m.roll) * Math.min(1, dt * 1.5);
        m.sh.rotation.set(m.pitch + Math.sin(m.phi - 0.8) * 0.02, yaw, m.roll, 'YXZ');
        if (a.done) m.sh.visible = false; else alive++;
      }
      if (!alive || !this.whaleshark.visible) { s.whaleshark = null; for (const sh of this.sharks) sh.visible = false; }
    }
    if (s.whale) {
      const w = s.whale, a = w.agent;
      w.t += dt;
      // surfacing cycle every ~70 s: back and dorsal fin break the surface, then a blow
      const cyc = w.t % 70;
      const surf = cyc > 40 && cyc < 58 ? Math.sin((cyc - 40) / 18 * Math.PI) : 0;
      a.update(dt, w.speed, false);
      const p = a.pos;
      p.y = THREE.MathUtils.lerp(-16, waves.heightAt(p.x, p.z, t) - 0.8, surf);
      p.y = Math.max(p.y, this.floorAt(p.x, p.z) + 6);
      this.whale.position.copy(p);
      const pitch = cyc > 40 && cyc < 58 ? Math.cos((cyc - 40) / 18 * Math.PI) * 0.12 : 0;
      this.whale.rotation.set(pitch, a.heading, 0, 'YXZ');
      if (surf > 0.95 && this.blowT < 0) { this.blowT = 0; this.blowFrom = this.blowhole; this.ctx.events.emit('log', "[MARINE] Bryde's whale surfaced and blew."); this.ctx.events.emit('sound', { id: 'whale_blow', at: p.clone() }); }
      if (cyc < 1 && !w.called) { w.called = true; this.ctx.events.emit('sound', { id: 'uw_whale_call', at: p.clone() }); } else if (cyc > 2) w.called = false;
      if (a.done) { s.whale = null; this.whale.visible = false; }
    }
    this.updateBlue(dt, t, waves);
    this.updateManta(dt, t, waves);
    this.updateHammers(dt, t, waves);
    // blow spray
    if (this.blowT >= 0 && this.blowhole) {
      this.blowT += dt;
      const o = new THREE.Vector3(); (this.blowFrom || this.blowhole).getWorldPosition(o);
      const tall = this.blowFrom === this.blueBlowhole ? 2.6 : 1;
      const pos = this.blow.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const [a, b, c] = this.blowSeeds[i];
        const k = Math.min(1, this.blowT * (0.8 + a * 0.6));
        pos.setXYZ(i, o.x + (b - 0.5) * 2.2 * k * (0.6 + tall * 0.4), o.y + (k * (3.5 + a * 2.5) - k * k * 1.2) * tall, o.z + (c - 0.5) * 2.2 * k * (0.6 + tall * 0.4));
      }
      pos.needsUpdate = true;
      this.blow.material.opacity = Math.max(0, 0.7 * (1 - this.blowT / 4));
      if (this.blowT > 4) { this.blowT = -1; this.blow.material.opacity = 0; }
    }
  }

  // debug / forced: spawn a blue whale if there is none and make it breach now (HS.marine.breachBlueWhale())
  breachBlueWhale() {
    if (!this.sightings.bluewhale) this.spawnBlueWhale();
    const w = this.sightings.bluewhale; if (!w) return false;
    w.force = true; w.breached = false; return true;
  }

  // per-tier amount of spray (particles) and the sea-state foam source for the whale's back wake
  get fxScale() { return { phone: 0.7, pc: 1, plus: 1.6 }[this.ctx.quality && this.ctx.quality.tierName] || 1; }
  foamSpotsInto(out) { if (this.wakeK > 0.01) for (const s of this.wake) out.push(s); }
  axisOf(h, pitch, out) { const c = Math.cos(pitch); return out.set(-Math.sin(h) * c, Math.sin(pitch), -Math.cos(h) * c); }
  // emit helper that scales a base count by tier and by frame time (so the amount per second is frame-rate independent)
  spray(x, y, z, n, o) { _bp.set(x, y, z); o.n = Math.max(1, Math.round(n * this.fxScale)); this.splashes.emit(_bp, o); }

  updateBlue(dt, t, waves) {
    const w = this.sightings.bluewhale;
    if (!w) { this.wakeK = 0; return; }
    if (!this.regSplash && this.splashes) { this.splashes.sources.push(this); this.regSplash = true; }
    this.bluewhale.traverse((o) => { if (o.isMesh) o.material.userData.wave.uWaveT.value = t; });
    const a = w.agent; w.t += dt;
    let cyc = w.t % 80;
    if (!w.br && !w.breached && this.splashes && (w.force || (w.will && cyc >= 43 && cyc < 46))) this.startBreach(w);
    if (w.br) { this.stepBreach(dt, t, waves, w); return; }
    // 80 s cycle: rise (40-48), a few breaths at the surface (48-66), then arch and dive flukes-up (66-76)
    const rise = cyc < 40 ? 0 : cyc < 48 ? sm01((cyc - 40) / 8) : cyc < 70 ? 1 : cyc < 77 ? 1 - sm01((cyc - 70) / 7) : 0;
    a.update(dt, w.speed, false);
    const p = a.pos, surf = waves.heightAt(p.x, p.z, t);
    p.y = THREE.MathUtils.lerp(-20, surf - 1.1, rise) + (cyc > 48 && cyc < 66 ? Math.sin((cyc - 48) * 0.7) * 0.25 : 0);
    p.y = Math.max(p.y, this.floorAt(p.x, p.z) + 8);
    this.bluewhale.position.copy(p);
    // nose-down arch at the start of the dive lifts the flukes clear of the water
    const dive = cyc > 65 && cyc < 77 ? Math.sin((cyc - 65) / 12 * Math.PI) : 0;
    const pitch = (cyc > 40 && cyc < 48 ? Math.sin((cyc - 40) / 8 * Math.PI) * 0.12 : 0) - dive * 0.55;   // +x pitch lifts the head
    this.bluewhale.rotation.set(pitch, a.heading, 0, 'YXZ');
    this.blueSurfaceFx(dt, w, cyc, rise, dive, surf, p, a.heading, pitch);
    if (cyc > 50 && Math.floor((cyc - 50) / 5) !== w.lastBlow && cyc < 64 && this.blowT < 0) {
      w.lastBlow = Math.floor((cyc - 50) / 5); this.blowT = 0; this.blowFrom = this.blueBlowhole;
      this.ctx.events.emit('sound', { id: 'whale_blow', at: p.clone(), vol: 1 });
      if (w.lastBlow === 0) this.ctx.events.emit('log', '[MARINE] Blue whale surfaced: blow about 9 m tall.');
    }
    if (cyc < 1 && !w.called) { w.called = true; this.ctx.events.emit('sound', { id: 'uw_whale_call', at: p.clone(), vol: 1 }); } else if (cyc > 2) w.called = false;
    if (a.done) { this.sightings.bluewhale = null; this.bluewhale.visible = false; this.wakeK = 0; }
  }

  // everyday splashes: whitewater where the back and head break the surface, a wake along the back,
  // streaming water off the flukes as they lift and a smaller splash as they slip under
  blueSurfaceFx(dt, w, cyc, rise, dive, surf, p, h, pitch) {
    if (!this.splashes) return;
    const f = this.axisOf(h, pitch, _bf), fx = f.x, fy = f.y, fz = f.z, m = Math.min(4, Math.max(1, dt / 0.06));
    const near = Math.hypot(p.x - this.ctx.camera.position.x, p.z - this.ctx.camera.position.z) < 500;
    if (cyc < 40) { w.surfFx = false; w.up = false; }
    // the back reaches the surface: a boil at the head, sheeting along the back
    if (rise > 0.6 && cyc < 66 && !w.surfFx) {
      w.surfFx = true;
      this.spray(p.x + fx * 9, surf + 0.2, p.z + fz * 9, 60, { speed: 3.5, up: 6.5, size: 1.6, ttl: 2.2, grow: 0.5, jitter: 6, foamR: 11, foamS: 0.9, foamTtl: 9 });
      for (const u of [-3, 3, 9]) this.spray(p.x + fx * u, surf + 0.2, p.z + fz * u, 22, { speed: 2.6, up: 3.8, size: 1.1, ttl: 1.8, grow: 0.5, jitter: 4, foamR: 8, foamS: 0.8, foamTtl: 8 });
      this.splashes.addRing(p.x + fx * 7, p.z + fz * 7, 22, 9, 0.8, 4);
      if (near) this.ctx.events.emit('sound', { id: 'bluewhale_surface_wash', at: _bp.set(p.x + fx * 6, surf, p.z + fz * 6).clone(), vol: 1 });
    }
    // continuous wash: bow wave at the head and streaming off the back while it lies at the surface
    w.fxT = (w.fxT || 0) - dt;
    if (rise > 0.5 && w.fxT < 0) {
      w.fxT = 0.14;
      const busy = rise < 0.97 || cyc > 69 ? 2.2 : 1;
      this.spray(p.x + fx * 10.5, surf + 0.1, p.z + fz * 10.5, 5 * busy * m, { speed: 1.8, up: 2.6, size: 0.8, ttl: 1.4, grow: 0.6, jitter: 2.5, foam: false });
      for (let k = 0; k < 2; k++) { const u = -8 + Math.random() * 17; this.spray(p.x + fx * u, surf + 0.1, p.z + fz * u, 3 * busy * m, { speed: 1.0, up: 1.5, size: 0.7, ttl: 1.2, grow: 0.5, jitter: 2.2, foam: false, drag: 0.5 }); }
    }
    // wake foam patches along the back
    const k = Math.min(1, Math.max(0, (rise - 0.6) / 0.35));
    this.wakeK = k;
    if (k > 0) { const us = [11, 4, -3, -9], rs = [6.5, 5.5, 5, 4.5]; for (let i = 0; i < 4; i++) { const s = this.wake[i]; s[0] = p.x + fx * us[i]; s[1] = p.z + fz * us[i]; s[2] = rs[i]; s[3] = 0.55 * k; } }
    // flukes: the tail end of the body (local +z); the stock above water streams as well
    const ty = p.y - fy * 11.8, tx = p.x - fx * 11.8, tz = p.z - fz * 11.8;
    const up = dive > 0.05 && ty > surf + 0.3;
    if (up && !w.up) {
      this.spray(tx, surf + 0.2, tz, 34, { speed: 2.8, up: 4.5, size: 1.0, ttl: 1.6, grow: 0.5, jitter: 5, foamR: 6, foamS: 0.8, foamTtl: 7 });
      if (near) this.ctx.events.emit('sound', { id: 'bluewhale_fluke_drip', at: new THREE.Vector3(tx, surf + 1, tz), vol: 1 });
    }
    if (up) {
      w.dripT = (w.dripT || 0) - dt;
      if (w.dripT < 0) {
        w.dripT = 0.05;
        // sheets and streams falling from the span of the flukes (about 6 m across) and the trailing stock
        this.spray(tx, ty - 0.3, tz, 5 * m, { speed: 0.5, up: 0.5, upMin: 0, upRange: 0.6, size: 0.5, ttl: 1.8, grow: 0.15, jitter: 5.5, jitterY: 1.2, foam: false, drag: 0.3 });
        for (const u of [8, 10.5]) { const sy = p.y - fy * u; if (sy > surf + 0.3) this.spray(p.x - fx * u, sy, p.z - fz * u, 3 * m, { speed: 0.4, up: 0.3, upMin: 0, upRange: 0.6, size: 0.45, ttl: 1.4, grow: 0.15, jitter: 2.4, foam: false, drag: 0.3 }); }
      }
    }
    if (!up && w.up) {   // flukes slip under: a smaller splash
      this.spray(tx, surf + 0.2, tz, 40, { speed: 3.2, up: 6.5, size: 1.2, ttl: 1.8, grow: 0.5, jitter: 5, foamR: 8, foamS: 0.9, foamTtl: 8 });
      this.splashes.addRing(tx, tz, 12, 7, 0.8, 2);
    }
    w.up = up;
  }

  startBreach(w) {
    const a = w.agent, p = this.bluewhale.position;
    w.force = false; w.breached = true;
    if (this.floorAt(a.pos.x, a.pos.z) > BREACH.floor) return;    // too shallow here to launch a 25 m animal tail-down
    w.br = { ph: 0, t: 0, y: p.y, yS: p.y, pS: this.bluewhale.rotation.x, air: 0, fxT: 0, wl: 0, after: 0, vy: 0, exited: false, s2: false, s3: false, s4: false, imp: false };
    this.ctx.events.emit('alert', { text: 'Blue whale breaching!', tone: 'indigo', follow: 'bluewhale' });
    this.ctx.events.emit('log', '[MARINE] Blue whale breach! About 25 m, launching clear of the water.');
  }

  // pre-roll (nose up), launch (head surges out, tail deep), airborne (head ~14 m up, pitch falls, rolls onto its side),
  // slap-down along the front half, sink. The tail stock never leaves the water.
  stepBreach(dt, t, waves, w) {
    const b = w.br, a = w.agent, B = BREACH; b.t += dt;
    const near = Math.hypot(a.pos.x - this.ctx.camera.position.x, a.pos.z - this.ctx.camera.position.z) < 600;
    const sinP = Math.sin(B.pitch);
    let pitch = this.bluewhale.rotation.x, roll = this.bluewhale.rotation.z, speed = w.speed;
    if (b.ph === 0) {            // nose up at launch depth (centre height so that the pivot is at pivot0)
      const k = sm01(b.t / 2.6);
      b.y = THREE.MathUtils.lerp(b.yS, B.pivot0 + B.half * sinP, k); pitch = THREE.MathUtils.lerp(b.pS, B.pitch, k); speed = 2.2 + k * 3;
      if (b.t >= 2.6) { b.ph = 1; b.t1 = 0; if (near) this.ctx.events.emit('sound', { id: 'bluewhale_breach_exit', at: _bp.set(a.pos.x, 0, a.pos.z).clone(), vol: 1 }); }
    } else if (b.ph === 1) {     // accelerating: the pivot rises from pivot0 to pivot1
      b.t1 += dt; const k = Math.min(1, b.t1 / B.launch);
      b.y = B.pivot0 + (B.pivot1 - B.pivot0) * k * k + B.half * sinP; pitch = B.pitch; speed = 5 + 3 * k;
      if (k >= 1) { b.ph = 2; b.air = 0; }
    } else if (b.ph === 2) {     // head peaks ~14 m up, then the body falls back along the same line, pitch -> ~0
      b.air += dt; const u = Math.min(1, b.air / B.air); speed = 7;
      pitch = B.pitch - (B.pitch - 0.05) * sm01((u - 0.25) / 0.75);
      const pv = u < 0.3 ? THREE.MathUtils.lerp(B.pivot1, -8, sm01(u / 0.3)) : THREE.MathUtils.lerp(-8, -1.8, sm01((u - 0.3) / 0.7));
      b.y = pv + B.half * Math.sin(pitch);
      roll = Math.PI / 2 * sm01((u - 0.1) / 0.5);
    } else {                     // impact, then sink back to cruising depth
      b.after += dt; speed = 2.2;
      b.vy += (((-20 - b.y) * 0.6) - b.vy) * (1 - Math.exp(-dt * 1.8)); b.y += b.vy * dt;
      pitch += (-0.12 - pitch) * (1 - Math.exp(-dt * 0.8)); roll += (0 - roll) * (1 - Math.exp(-dt * 0.5));
    }
    a.update(dt, speed, false);
    const p = a.pos, surf = waves.heightAt(p.x, p.z, t);
    p.y = b.ph >= 3 ? Math.max(b.y, this.floorAt(p.x, p.z) + 9) : b.y;
    this.bluewhale.position.copy(p);
    this.bluewhale.rotation.set(pitch, a.heading, roll, 'YXZ');
    this.axisOf(a.heading, pitch, _bf);
    const fx = _bf.x, fy = _bf.y, fz = _bf.z, m = Math.min(4, Math.max(1, dt / 0.06));
    this.wakeK = Math.max(0, this.wakeK - dt * 0.5);
    if (b.ph === 1 || b.ph === 2) {
      // churning column at the waterline while the body slides out, and sheets streaming off the body
      b.fxT -= dt;
      const headY = p.y + fy * B.half;
      if (b.fxT < 0 && fy > 0.2 && headY > surf) {
        b.fxT = 0.1;
        const u = Math.max(-12, Math.min(12.4, (surf - p.y) / fy)), wx = p.x + fx * u, wz = p.z + fz * u, first = !b.exited;
        if (first) { b.exited = true; this.spray(wx, surf + 0.2, wz, 120, { speed: 5, up: 15, size: 2.6, ttl: 3, grow: 0.3, jitter: 6, ringR: 3, foamR: 12, foamS: 0.6, foamTtl: 12 }); this.splashes.addRing(wx, wz, 18, 8, 0.9, 3); }
        this.spray(wx, surf + 0.2, wz, 18 * m, { speed: 4.5, up: 9, size: 2.2, ttl: 2.4, grow: 0.3, jitter: 5, ringR: 2, foam: first ? false : (Math.random() < 0.3), foamR: 9, foamS: 0.6, foamTtl: 8 });
      }
      b.wl -= dt;
      if (b.wl < 0) {
        b.wl = 0.06;
        for (const u of [12, 8, 4, 0, -4, -8]) {
          const sy = p.y + fy * u; if (sy < surf + 0.8) continue;
          this.spray(p.x + fx * u, sy, p.z + fz * u, 4 * m, { speed: 0.9, up: 0.5, upMin: 0, upRange: 0.8, size: 1.1, ttl: 2.2, grow: 0.25, jitter: 3.5, jitterY: 1.5, foam: false, drag: 0.25 });
        }
      }
      if (b.ph === 2 && b.air >= B.air * 0.8) { b.ph = 3; b.imp = true; b.vy = -2.5; this.breachImpact(p, _bf, surf, near); }
    }
    if (b.ph === 3 && b.imp) {
      // the aftermath: curtain, low wide burst, droplets raining down, then a mist cloud drifting on the wind
      if (!b.s2 && b.after > 0.3) { b.s2 = true; this.spray(p.x, surf + 0.3, p.z, 190, { speed: 11, up: 12, size: 2.2, ttl: 2.8, grow: 0.2, jitter: 4, ringR: 7, foam: false, upMin: 0.5, upRange: 0.6 }); }
      if (!b.s3 && b.after > 0.8) { b.s3 = true; this.spray(p.x, surf + 0.3, p.z, 170, { speed: 15, up: 6, size: 2.2, ttl: 3, grow: 0.2, jitter: 5, ringR: 11, foam: false, upMin: 0.4, upRange: 0.6 }); }
      if (!b.s4 && b.after > 1.5) { b.s4 = true; this.spray(p.x, surf + 12, p.z, 260, { speed: 3, up: 3, size: 0.9, ttl: 3.2, grow: 0.1, jitter: 30, jitterY: 8, foam: false, drag: 0.4, upMin: 0, upRange: 1 }); }
      if (b.after < 3) { b.fxT -= dt; if (b.fxT < 0) { b.fxT = 0.12; this.spray(p.x + (Math.random() - 0.5) * 12, surf + 0.2, p.z + (Math.random() - 0.5) * 12, 14 * m, { speed: 3, up: 5, size: 1.8, ttl: 2, grow: 0.4, jitter: 6, foam: false }); } }
      if (b.after > 7) {
        // done: resume the normal cycle underwater (cyc 0)
        w.br = null; w.t = Math.ceil((w.t + 1) / 80) * 80; w.lastBlow = undefined; w.surfFx = false; w.up = false;
      }
    }
    if (a.done) { this.sightings.bluewhale = null; this.bluewhale.visible = false; this.wakeK = 0; w.br = null; }
  }

  // re-entry: a tall column and a curtain along the length of the body, a wide foam ring, ripples
  breachImpact(p, f, surf, near) {
    const x = p.x, z = p.z, fx = f.x, fz = f.z, sp = this.splashes;
    // the front half slaps down: a curtain along the body line (head end is at +u)
    this.spray(x + fx * 5, surf + 0.3, z + fz * 5, 340, { speed: 3.5, up: 21, size: 3.2, ttl: 3.6, grow: 0.2, jitter: 8, upMin: 0.35, upRange: 0.7, foamR: 15, foamS: 0.55, foamTtl: 16 });
    for (const u of [-4, 0, 4, 8, 11.5]) this.spray(x + fx * u, surf + 0.3, z + fz * u, 90, { speed: 7, up: 15, size: 2.5, ttl: 3, grow: 0.25, jitter: 4, ringR: 2.5, foam: u === 4, foamR: 9, foamS: 0.5, foamTtl: 14 });
    // lingering mist that drifts downwind
    this.spray(x + fx * 4, surf + 3, z + fz * 4, 34, { speed: 5, up: 7, size: 7, ttl: 11, grow: 0.12, jitter: 16, jitterY: 6, foam: false, drag: 0.5, g: 0.05, wind: 1, op: 0.45, bigP: 1, upMin: 0.2, upRange: 0.8 });
    sp.addRing(x + fx * 4, z + fz * 4, 30, 18, 1, 4); sp.addRing(x + fx * 4, z + fz * 4, 18, 12, 0.8, 2);
    this.ctx.events.emit('sound', { id: 'bluewhale_breach_impact', at: new THREE.Vector3(x + fx * 4, surf + 2, z + fz * 4), vol: 1 });
    this.ctx.events.emit('log', '[MARINE] Blue whale re-entered the water: splash column ~20 m.');
  }

  // Hammerhead school. The PathAgent is only a guide: what is drawn is a critically damped spring follower of it (position),
  // with yaw taken from the smoothed velocity (itself spring-limited), banking and curvature from the smoothed yaw rate,
  // tail-beat phase integrated from speed/acceleration, and a soft separation offset between school members. No allocations.
  updateHammers(dt, t, waves) {
    const s = this.sightings.hammerheads; if (!s) return;
    dt = Math.min(dt, 0.05); if (dt <= 0) return;
    const M = THREE.MathUtils, TAU = Math.PI * 2, mem = s.members, n = mem.length;
    // pass 1: guide agents + school-wide glide
    for (let i = 0; i < n; i++) {
      const m = mem[i], a = m.agent;
      let st = m.st;
      if (!st) { st = m.st = { px: a.pos.x, py: a.pos.y, pz: a.pos.z, vx: -a.dir.x * m.speed, vy: 0, vz: -a.dir.z * m.speed, yaw: a.heading, w: 0, roll: 0, pitch: 0, kap: 0, ph: m.sh.userData.ph * 5, f: 0.7, amp: 1, sp: m.speed, spP: m.speed, sx: 0, sy: 0, sz: 0, g: 1, ax: 0, az: 0, ay: 0, init: false };
        st.vx = a.dir.x * m.speed; st.vz = a.dir.z * m.speed; }   // dir is the travel direction (heading = atan2(-dx,-dz))
      if (m.done) continue;
      // occasional slow glides, shared by the school with a small per-fish offset, so the group eases together
      const gl = 0.5 + 0.5 * Math.sin(t * 0.11 + 0.35 * i + 1.3 * Math.sin(t * 0.037));
      const gt = 1 - 0.28 * M.smoothstep(gl, 0.55, 0.95);
      st.g += (gt - st.g) * Math.min(1, dt * 0.8);
      a.update(dt, m.speed * st.g, true);
      st.sx = st.sy = st.sz = 0;
    }
    // pass 2: soft separation (continuous in distance): offsets the spring targets of close members
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const A = mem[i].st, B = mem[j].st; if (mem[i].done || mem[j].done) continue;
      const dx = A.px - B.px, dy = (A.py - B.py) * 1.6, dz = A.pz - B.pz, d2 = dx * dx + dy * dy + dz * dz, R = 6;
      if (d2 >= R * R) continue;
      const d = Math.sqrt(d2), k = (1 - d / R) * 3.2;
      let ux, uy, uz;
      if (d > 0.05) { ux = dx / d; uy = dy / d; uz = dz / d; } else { ux = ((i + j) & 1) ? 1 : -1; uy = 0; uz = 0.5; }
      A.sx += ux * k; A.sy += uy * k * 0.5; A.sz += uz * k; B.sx -= ux * k; B.sy -= uy * k * 0.5; B.sz -= uz * k;
    }
    // pass 3: render state
    let alive = 0;
    for (let i = 0; i < n; i++) {
      const m = mem[i], h = m.sh, a = m.agent, st = m.st;
      if (m.done) continue;
      let ty = a.pos.y;
      ty = Math.max(ty, this.floorAt(st.px, st.pz) + 1.5);
      ty = Math.min(ty, waves.heightAt(st.px, st.pz, t) - 2.5);
      // smoothed target (the offsets low-pass through the same spring, so separation never pops)
      const kf = Math.min(1, dt * 1.5);
      st.fx = (st.fx || 0) + (st.sx - (st.fx || 0)) * kf; st.fy = (st.fy || 0) + (st.sy - (st.fy || 0)) * kf; st.fz = (st.fz || 0) + (st.sz - (st.fz || 0)) * kf;
      const tx = a.pos.x + st.fx, tz = a.pos.z + st.fz; ty += st.fy;
      const om = 3.2, om2 = om * om;
      st.vx += (om2 * (tx - st.px) - 2 * om * st.vx) * dt; st.vy += (om2 * (ty - st.py) - 2 * om * st.vy) * dt; st.vz += (om2 * (tz - st.pz) - 2 * om * st.vz) * dt;
      const v2 = st.vx * st.vx + st.vy * st.vy + st.vz * st.vz, vm = m.speed * 1.35;   // shoves from obstacle resolve cannot make it dart
      if (v2 > vm * vm) { const q = vm / Math.sqrt(v2); st.vx *= q; st.vy *= q; st.vz *= q; }
      st.px += st.vx * dt; st.py += st.vy * dt; st.pz += st.vz * dt;
      const hv = Math.hypot(st.vx, st.vz), sp = Math.hypot(hv, st.vy);
      // yaw: spring toward the velocity heading, rate- and acceleration-limited (turning radius a few body lengths)
      if (hv > 0.3) {
        let err = Math.atan2(-st.vx, -st.vz) - st.yaw; err -= TAU * Math.round(err / TAU);
        const oy = 2.6;
        st.w += (oy * oy * err - 2 * oy * st.w) * dt;
        st.w = M.clamp(st.w, -0.42, 0.42);
      } else st.w -= st.w * Math.min(1, dt * 3);
      st.yaw += st.w * dt;
      // curvature, bank and pitch from smoothed quantities
      const kt = M.clamp(st.w / Math.max(hv, 0.8), -0.25, 0.25);
      st.kap += (kt - st.kap) * Math.min(1, dt * 2.2);
      st.roll += (M.clamp(-st.w * 0.55, -0.3, 0.3) * -1 - st.roll) * Math.min(1, dt * 2);
      const pt = M.clamp(Math.atan2(st.vy, Math.max(hv, 0.3)), -0.35, 0.35);
      st.pitch += (pt - st.pitch) * Math.min(1, dt * 2);
      // tail beat: frequency 0.5..1 Hz rising with speed and acceleration, amplitude tracks speed (reduced glide)
      const acc = Math.abs(sp - st.spP) / dt; st.spP = sp;
      st.accS = (st.accS || 0) + (acc - (st.accS || 0)) * Math.min(1, dt * 1.5);
      const vn = M.clamp(sp / m.speed, 0, 1.3), ft = 0.5 + 0.38 * M.clamp(vn, 0, 1.1) + Math.min(0.25, st.accS * 0.6);
      st.f += (ft - st.f) * Math.min(1, dt * 1.2);
      st.ph += st.f * TAU * dt; if (st.ph > 1e4) st.ph -= 1e4 * 0 + TAU * Math.floor(st.ph / TAU);
      const at = 0.45 + 0.65 * M.smoothstep(vn, 0.55, 1.05) + Math.min(0.2, Math.abs(st.kap) * 1.2);
      st.amp += (at - st.amp) * Math.min(1, dt * 1.5);
      const U = h.userData.U || (h.userData.U = (() => { const o = []; h.traverse((q) => { if (q.isMesh) o.push(q.material.userData.wave); }); return o; })());
      for (let k = 0; k < U.length; k++) { U[k].uWaveT.value = st.ph / 4.5; U[k].uWaveAmp.value = 0.1 * st.amp; U[k].uBend.value = st.kap * h.scale.x; }
      h.position.set(st.px, st.py, st.pz);
      // cephalofoil sweeps against the tail beat; amplitude small and smooth
      h.rotation.set(st.pitch, st.yaw - Math.sin(st.ph + 0.6) * 0.07 * st.amp, st.roll, 'YXZ');
      if (a.done) { m.done = true; h.visible = false; } else alive++;
    }
    if (!alive) { this.sightings.hammerheads = null; for (const h of this.hammers) h.visible = false; }
  }

  // ================================================================ perched and rafting gulls
  // One InstancedMesh per part of gull_perched.glb. Perches are found by dropping rays onto the
  // CPP, LQ, bridge, wellhead platforms and the supply vessel, so gulls sit on whatever is up there
  // (rails, roofs, crane booms, deck edges). A few rafts of gulls also rest on the sea.
  buildPerchedGulls() {
    this.perched = [];
    const src = this.perchModel; if (!src) return;
    const tier = this.ctx.quality.tierName;
    const total = { phone: 60, pc: 120, plus: 180 }[tier] || 120;
    const rafts = { phone: 2, pc: 3, plus: 4 }[tier] || 3;
    const rnd = mulberry(55);
    // template: parts and their wing dependency
    const tpl = src.clone(true);
    this.pTpl = tpl; this.pWl = findNode(tpl, 'wing_l'); this.pWr = findNode(tpl, 'wing_r');
    tpl.position.set(0, 0, 0); tpl.rotation.set(0, 0, 0); tpl.scale.setScalar(1);
    if (this.pWl) this.pWl.rotation.z = 0; if (this.pWr) this.pWr.rotation.z = 0;
    tpl.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(tpl);
    this.pFoot = -bb.min.y;                                   // lift so the feet touch the perch
    this.pParts = meshesOf(tpl);
    this.pRest = this.pParts.map((m) => m.matrixWorld.clone());
    const cap = total + rafts * 10 + 4;
    this.pMeshes = this.pParts.map((m) => { const im = new THREE.InstancedMesh(m.geometry, m.material, cap); im.count = 0; im.castShadow = true; im.frustumCulled = false; this.ctx.scene.add(im); return im; });

    const f = this.ctx.field, used = [];
    const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0), nrm = new THREE.Vector3(), im4 = new THREE.Matrix4();
    const near = (p, d) => used.some((q) => q.distanceToSquared(p) < d * d);
    const bad = (hit) => { const n = ((Array.isArray(hit.object.material) ? hit.object.material[0] : hit.object.material).name || '').toLowerCase(); return /^(glass|rotor|emit_|net)/.test(n); };
    const add = (p, host) => {
      const g = { pos: p.clone(), host, yaw: 0, yawT: 0, next: 1 + rnd() * 8, stretch: -1, ph: rnd() * 6.28, raft: null, s: 1.2 + rnd() * 0.2 };
      g.yaw = g.yawT = this.windYaw() + (rnd() - 0.5) * 0.9;
      used.push(host ? p.clone().applyMatrix4(host.matrixWorld) : p.clone()); this.perched.push(g);
    };
    // drop rays over a box and keep upward-facing hits
    const scatter = (objects, box, want, opts = {}) => {
      let got = 0;
      for (let i = 0; i < want * 14 && got < want; i++) {
        const x = box.min.x + rnd() * (box.max.x - box.min.x), z = box.min.z + rnd() * (box.max.z - box.min.z);
        ray.set(new THREE.Vector3(x, box.max.y + 5, z), down);
        const hit = ray.intersectObjects(objects, true)[0];
        if (!hit || !hit.face || bad(hit)) continue;
        nrm.copy(hit.face.normal);
        if (hit.instanceId !== undefined) { hit.object.getMatrixAt(hit.instanceId, im4); nrm.transformDirection(im4); }
        nrm.transformDirection(hit.object.matrixWorld);
        if (nrm.y < 0.8 || hit.point.y < (opts.minY ?? 8)) continue;
        if (f.helideck && hit.point.distanceTo(f.helideck) < 13) continue;                  // keep the helideck clear
        if (f.flareTip && Math.hypot(hit.point.x - f.flareTip.x, hit.point.z - f.flareTip.z) < 22 && hit.point.y > f.flareTip.y - 40) continue;
        if (near(hit.point, 1.7)) continue;
        if (opts.host) { const local = hit.point.clone().applyMatrix4(new THREE.Matrix4().copy(opts.host.matrixWorld).invert()); add(local, opts.host); }
        else add(hit.point, null);
        got++;
      }
    };
    const boxOf = (o) => new THREE.Box3().setFromObject(o);
    const split = { cpp: 0.34, lq: 0.22, bridge: 0.18, whp: 0.16, vessel: 0.1 };
    if (f.cpp) scatter([f.cpp], boxOf(f.cpp), Math.round(total * split.cpp));
    if (f.lq) scatter([f.lq], boxOf(f.lq), Math.round(total * split.lq));
    if (f.bridge) scatter([f.bridge], boxOf(f.bridge), Math.round(total * split.bridge), { minY: 20 });
    const whps = f.wellheads || [];
    if (f.whpParts && whps.length) {
      const per = Math.max(2, Math.round(total * split.whp / whps.length));
      for (const w of whps) scatter(f.whpParts, new THREE.Box3(new THREE.Vector3(w.x - 16, -5, w.z - 16), new THREE.Vector3(w.x + 16, 60, w.z + 16)), per, { minY: 6 });
    }
    const v = this.ctx.vessel;
    if (v && v.root) {
      v.root.updateMatrixWorld(true);
      scatter([v.root], boxOf(v.root), Math.round(total * split.vessel), { host: v.root, minY: -1e9 });
    }
    this.nPerch = this.perched.length;
    // rafts resting on the sea around the field
    for (let r = 0; r < rafts; r++) {
      const a = rnd() * Math.PI * 2, d = 60 + rnd() * 160;
      const c = new THREE.Vector3(Math.cos(a) * d - (r % 2 ? 60 : 0), 0, Math.sin(a) * d);
      const n = 5 + ((rnd() * 6) | 0);
      for (let i = 0; i < n; i++) {
        const g = { pos: c.clone().add(new THREE.Vector3((rnd() - 0.5) * 9, 0, (rnd() - 0.5) * 9)), host: null, yaw: 0, yawT: 0, next: 1 + rnd() * 8, stretch: -1, ph: rnd() * 6.28, raft: c, s: 1.2 + rnd() * 0.2 };
        g.yaw = g.yawT = this.windYaw() + (rnd() - 0.5) * 1.2;
        this.perched.push(g);
      }
    }
    for (const m of this.pMeshes) m.count = this.perched.length;
    this.ctx.events.emit('log', `[MARINE] ${this.nPerch} gulls perched around the field, ${this.perched.length - this.nPerch} rafting on the sea.`);
  }

  windYaw() { return headingOf(-Math.sin(this.ctx.wind.dir), Math.cos(this.ctx.wind.dir)); }   // face into the wind

  updatePerched(dt, t, waves) {
    if (!this.perched || !this.pMeshes) return;
    const cam = this.ctx.camera.position;
    const show = !this.isNight && !this.ctx.underwater.active && this.ctx.activeScene === this.ctx.scene;
    for (const m of this.pMeshes) m.visible = show;
    if (!show) return;
    const v = this.ctx.vessel, vesselOn = v && v.root && v.root.visible;
    const G = new THREE.Matrix4(), P = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), world = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    this.perched.forEach((g, i) => {
      // world position (vessel gulls ride along; rafts bob on the swell)
      let hidden = false;
      if (g.host) { if (!vesselOn) hidden = true; world.copy(g.pos).applyMatrix4(g.host.matrixWorld); }
      else world.copy(g.pos);
      if (g.raft && waves) world.y = waves.heightAt(world.x, world.z, t) - 0.27 * g.s;   // floating: legs and belly under
      if (!hidden && world.distanceToSquared(cam) > 1600 * 1600) hidden = true;
      if (hidden) { for (const m of this.pMeshes) m.setMatrixAt(i, zero); return; }
      g.next -= dt;
      if (g.next < 0) {
        if (Math.random() < 0.3) g.stretch = 0;                       // wing stretch / short flap
        else g.yawT = this.windYaw() + (Math.random() - 0.5) * 1.4;  // look around
        g.next = 3 + Math.random() * 7;
      }
      g.yaw += (g.yawT - g.yaw) * Math.min(1, dt * 3);
      let lift = 0, wing = 0;
      if (g.stretch >= 0) {
        g.stretch += dt;
        const k = Math.sin(Math.min(1, g.stretch / 1.8) * Math.PI);
        wing = 1.35 * k + Math.max(0, Math.sin(t * 15 + g.ph) * 0.6 * k) * 0.4;
        lift = k * 0.03;
        if (g.stretch > 1.8) g.stretch = -1;
      }
      let yaw = g.yaw;
      if (g.host) { g.host.getWorldQuaternion(q); yaw += new THREE.Euler().setFromQuaternion(q, 'YXZ').y; }
      const roll = g.raft ? Math.sin(t * 1.3 + g.ph) * 0.08 : 0;
      q.setFromEuler(new THREE.Euler((g.raft ? -0.42 : 0) + roll * 0.6, yaw, roll, 'YXZ'));   // swimming gulls sit level
      world.y += this.pFoot * g.s + lift;
      G.compose(world, q, sc.setScalar(g.s));
      if (wing) {
        if (this.pWl) this.pWl.rotation.z = -wing; if (this.pWr) this.pWr.rotation.z = wing;
        this.pTpl.updateMatrixWorld(true);
        this.pParts.forEach((m, j) => this.pMeshes[j].setMatrixAt(i, P.multiplyMatrices(G, m.matrixWorld)));
        if (this.pWl) this.pWl.rotation.z = 0; if (this.pWr) this.pWr.rotation.z = 0;
        this.pTpl.updateMatrixWorld(true);
      } else this.pRest.forEach((r, j) => this.pMeshes[j].setMatrixAt(i, P.multiplyMatrices(G, r)));
    });
    for (const m of this.pMeshes) m.instanceMatrix.needsUpdate = true;
  }

  // ================================================================ hunting gulls
  // Patrol low over the sea; when a flying-fish shoal is up they gather over it and dive on fish
  // in the air (some catches, some misses). Otherwise the odd plunge on surface bait.
  buildHunters() {
    const n = { phone: 4, pc: 8, plus: 12 }[this.ctx.quality.tierName] || 8;
    const rnd = mulberry(91);
    this.hunters = [];
    for (let i = 0; i < n; i++) {
      const g = this.gullModel.clone(true);
      g.scale.setScalar(1.6);
      const home = new THREE.Vector3((rnd() - 0.5) * 260, 0, (rnd() - 0.5) * 260);
      g.userData = { wl: findNode(g, 'wing_l'), wr: findNode(g, 'wing_r'), state: 'patrol', home, a: rnd() * 6.28, r: 25 + rnd() * 35, h: 14 + rnd() * 18, sp: (0.25 + rnd() * 0.2) * (rnd() < 0.5 ? 1 : -1),
        pos: home.clone().setY(30), vel: new THREE.Vector3(8, 0, 0), next: 4 + rnd() * 12, ph: rnd() * 6.28, age: 0, start: new THREE.Vector3(), tgt: new THREE.Vector3(), fish: -1, D: 1 };
      g.position.copy(g.userData.pos);
      this.ctx.scene.add(g); this.hunters.push(g);
    }
  }

  updateHunters(dt, t, waves) {
    if (!this.hunters) return;
    const under = this.ctx.underwater.active, sh = this.sightings.flyingfish;
    let shoal = sh && sh.nAir > 15 ? sh.air : null;
    // when the camera is riding with the shoal, half the gulls work the near side of it, low and in frame
    const viewing = !!(shoal && this.ctx.rig && this.ctx.rig.followObj === this.ffCentre);
    const vc = viewing ? tmpV2.copy(sh.air).addScaledVector(sh.side, sh.camSide * 20) : null;
    let gi = 0;
    const des = new THREE.Vector3(), prev = new THREE.Vector3();
    for (const g of this.hunters) {
      const u = g.userData, near = viewing && (gi++ % 2 === 0);
      g.visible = !under && !this.isNight;
      prev.copy(u.pos);
      let flap = 0, tuck = 0;
      if (u.state === 'patrol' || u.state === 'climb') {
        const anchor = near ? vc : (shoal || u.home);
        u.a += u.sp * dt * (shoal ? 1.6 : 1);
        const r = near ? 12 + (u.r - 25) * 0.5 : shoal ? u.r * 0.9 : u.r, h = near ? 6 + (u.h - 14) * 0.5 : shoal ? u.h * 0.8 + 6 : u.h;
        des.set(anchor.x + Math.cos(u.a) * r, h + Math.sin(t * 0.5 + u.ph) * 3, anchor.z + Math.sin(u.a) * r).sub(u.pos);
        const spd = shoal ? 15 : 10;
        des.setLength(Math.min(spd, des.length() * 0.8 + 4));
        u.vel.lerp(des, Math.min(1, dt * (u.state === 'climb' ? 1.2 : 0.9)));
        u.pos.addScaledVector(u.vel, dt);
        flap = u.state === 'climb' || Math.sin(t * 0.6 + u.ph) > -0.1 ? Math.sin(t * 10 + u.ph) * 0.65 : 0.08;
        if (u.state === 'climb' && (u.age += dt) > 2.5) u.state = 'patrol';
        u.next -= dt;
        if (u.state === 'patrol' && u.next < 0) {
          u.next = shoal ? 1.5 + Math.random() * 4 : 10 + Math.random() * 20;
          let fi = -1;
          if (shoal && u.pos.distanceTo(shoal) < 160) fi = this.airborneFish(near ? vc : u.pos, near ? 40 : 110);
          if (fi >= 0 || (!shoal && Math.random() < 0.4)) {
            u.state = 'dive'; u.age = 0; u.fish = fi; u.start.copy(u.pos);
            if (fi < 0) u.tgt.copy(u.pos).addScaledVector(u.vel.clone().setY(0).normalize(), 12 + Math.random() * 10).setY(0);
            else u.tgt.copy(this.ff[fi].pos);
            u.D = THREE.MathUtils.clamp(u.start.distanceTo(u.tgt) / 24, 0.8, fi >= 0 ? 1.5 : 2.2);
          }
        }
      } else if (u.state === 'dive') {
        u.age += dt;
        if (u.fish >= 0) { const f = this.ff[u.fish]; if (!f.landed && f.age >= 0) u.tgt.copy(f.pos); }
        const surf = waves.heightAt(u.tgt.x, u.tgt.z, t);
        if (u.fish < 0) u.tgt.y = surf - 0.3;
        const k = Math.min(1, u.age / u.D), e = k * k * (1.6 - 0.6 * k);
        u.pos.lerpVectors(u.start, u.tgt, e);
        u.pos.y += Math.sin(k * Math.PI) * 3 * (1 - k);          // a short wing-over before the stoop
        u.vel.subVectors(u.pos, prev).divideScalar(Math.max(dt, 1e-3));
        tuck = Math.min(1, k * 2.5);
        if (k >= 1) {
          const caught = u.fish >= 0 && !this.ff[u.fish].landed && Math.random() < 0.6;
          if (caught) this.catchFish(u.fish);
          if (!caught || u.fish < 0) {
            const p = u.pos.clone().setY(surf + 0.05);
            this.splashes && this.splashes.emit(p, { n: u.fish < 0 ? 16 : 9, speed: 1.1, up: 2.0, size: 0.16, ttl: 0.8, foam: true, foamR: 1.2, foamS: 0.7, jitter: 0.3 });
          }
          if (u.pos.distanceTo(this.ctx.camera.position) < 200 && t - (this.gullCallT || -99) > 6) { this.gullCallT = t; this.ctx.events.emit('sound', { id: 'amb_gulls', at: u.pos.clone(), vol: 0.35 }); }
          u.pos.y = Math.max(u.pos.y, surf + 0.4);
          u.state = 'climb'; u.age = 0; u.vel.set(u.vel.x * 0.4, 7, u.vel.z * 0.4);
        }
      }
      if (viewing) {   // never through the lens
        const cp = this.ctx.camera.position, dx = u.pos.x - cp.x, dz = u.pos.z - cp.z, dd = Math.hypot(dx, dz);
        if (dd < 9 && Math.abs(u.pos.y - cp.y) < 9) { u.pos.x = cp.x + dx / (dd || 1) * 9; u.pos.z = cp.z + dz / (dd || 1) * 9; }
      }
      g.position.copy(u.pos);
      const hv = Math.hypot(u.vel.x, u.vel.z), pitch = Math.atan2(u.vel.y, Math.max(hv, 0.1));
      const yaw = headingOf(u.vel.x, u.vel.z);
      const turn = THREE.MathUtils.clamp(((yaw - (u.yaw ?? yaw) + Math.PI * 3) % (Math.PI * 2) - Math.PI) / Math.max(dt, 1e-3) * 0.25, -0.7, 0.7);
      u.yaw = yaw;
      g.rotation.set(pitch, yaw, u.state === 'dive' ? 0 : -turn, 'YXZ');
      const wz = tuck ? 1.15 * tuck : flap;
      if (u.wl) { u.wl.rotation.z = tuck ? -wz : -flap; u.wr.rotation.z = tuck ? wz : flap; }
    }
  }

  // ================================================================ dolphins
  async buildDolphins() {
    const m = await this.ctx.assets.get('dolphin');
    const n = { phone: 5, pc: 8, plus: 10 }[this.ctx.quality.tierName] || 8;
    this.dolphins = [];
    for (let i = 0; i < n; i++) {
      const d = m.scene.clone(true);
      flatten(d).forEach((o) => { o.material = bodyWave(o.material, { axis: 'y', head: -1.3, tail: 1.5, amp: 0.07, k: 2.2, speed: 1.3 }); o.castShadow = false; });
      d.visible = false;
      d.userData = { slot: new THREE.Vector3((Math.random() - 0.5) * 12, 0, (Math.random() - 0.5) * 16), depth: -1.6 - Math.random() * 2,
        pos: new THREE.Vector3(), vel: new THREE.Vector3(), heading: 0, pitch: 0, roll: 0, state: 'swim', st: 0,
        nextBreath: 2 + Math.random() * 10, nextLeap: 6 + Math.random() * 20, leaper: Math.random() < 0.55, ph: Math.random() * 6.28, whistle: 3 + Math.random() * 8 };
      this.group.add(d); this.dolphins.push(d);
    }
  }

  focusPoint(ahead = 80) {
    const cam = this.ctx.camera.position;
    const fwd = new THREE.Vector3(); this.ctx.camera.getWorldDirection(fwd); fwd.y = 0;
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1); fwd.normalize();
    const inField = Math.hypot(cam.x, cam.z) < 2500;
    const p = inField ? new THREE.Vector3(cam.x, 0, cam.z).addScaledVector(fwd, ahead) : new THREE.Vector3(60, 0, 140);
    return { p, fwd };
  }

  spawnDolphins() {
    if (this.sightings.dolphins || !this.dolphins) return false;
    const { p, fwd } = this.focusPoint(Math.max(60, Math.min(200, this.ctx.camera.position.y * 1.5 + 50)));
    const across = new THREE.Vector3(-fwd.z, 0, fwd.x).multiplyScalar(Math.random() < 0.5 ? 1 : -1);
    const pts = [p.clone().addScaledVector(across, -260).addScaledVector(fwd, 30), p.clone().addScaledVector(across, -90), p.clone().addScaledVector(across, 60).addScaledVector(fwd, -10), p.clone().addScaledVector(across, 380).addScaledVector(fwd, 40)];
    pts.forEach((q) => q.setY(-2));
    const path = new THREE.CatmullRomCurve3(pts);
    const agent = new PathAgent(this.ctx.obstacles, path, { radius: 7, lead: 25, turn: 0.35, opt: { self: 'dolphins', look: 35, margin: 10 } });
    this.sightings.dolphins = { agent, speed: 4.2, ride: 0, t: 0 };
    this.podCentre.position.copy(agent.pos);
    this.dolphins.forEach((d, i) => {   // a run of leaps soon after the sighting so a camera on the pod gets its payoff
      const u = d.userData; u.pos.copy(agent.pos).add(u.slot).setY(u.depth); u.vel.set(0, 0, 0); u.state = 'swim'; d.visible = true;
      u.leaper = i % 3 !== 2; u.nextLeap = 6 + Math.random() * 5; u.nextBreath = 14 + Math.random() * 6; u.chain = 3;
    });
    this.ctx.events.emit('alert', { text: 'Sighting: a pod of bottlenose dolphins', tone: 'cyan', follow: 'dolphins' });
    this.ctx.events.emit('log', `[MARINE] Pod of ${this.dolphins.length} Indo-Pacific bottlenose dolphins passing the field.`);
    return true;
  }

  updateDolphins(dt, t, waves) {
    const pod = this.sightings.dolphins; if (!pod || !this.dolphins) return;
    pod.t += dt;
    const a = pod.agent, v = this.ctx.vessel;
    for (const d of this.dolphins) d.traverse((o) => { if (o.isMesh) o.material.userData.wave.uWaveT.value = t + d.userData.ph; });
    // bow-riding: if the supply vessel is under way nearby, the pod joins its bow wave for a while
    let speed = pod.speed;
    if (v.root.visible && v.speed > 3 && (v.state === 'INBOUND' || v.state === 'OUTBOUND') && pod.ride < 100) {
      const fwd = new THREE.Vector3(-Math.sin(v.heading), 0, -Math.cos(v.heading));
      const bow = v.pos.clone().addScaledVector(fwd, 58);
      if (a.pos.distanceTo(bow) < 400 || pod.ride > 0) {
        if (pod.ride === 0) this.ctx.events.emit('log', '[MARINE] Dolphins riding the bow wave of MV Halcyon Star.');
        pod.ride += dt; speed = Math.min(9, v.speed + (a.pos.distanceTo(bow) > 20 ? 3 : 0.3));
        a.seek(dt, speed, bow, false, { self: 'dolphins', ignore: ['vessel'], look: 20, margin: 4 });
        if (pod.ride >= 100) a.setPath(new THREE.CatmullRomCurve3([a.pos.clone(), a.pos.clone().addScaledVector(a.dir, 200).add(new THREE.Vector3(a.dir.z * 80, 0, -a.dir.x * 80)), a.pos.clone().addScaledVector(a.dir, 450)]), a.pos);
      } else a.update(dt, speed, false);
    } else a.update(dt, speed, false);
    this.podCentre.position.set(a.pos.x, 0, a.pos.z);
    const yaw = a.heading, cy = Math.cos(yaw), sy = Math.sin(yaw);
    const camUnder = this.ctx.underwater.active, cam = this.ctx.camera.position;
    for (const d of this.dolphins) {
      const u = d.userData;
      // horizontal: chase the slot in the pod formation
      const tx = a.pos.x + u.slot.x * cy + u.slot.z * sy + Math.sin(t * 0.3 + u.ph) * 2, tz = a.pos.z - u.slot.x * sy + u.slot.z * cy + Math.cos(t * 0.25 + u.ph) * 2;
      const podV = new THREE.Vector3(a.dir.x * speed, 0, a.dir.z * speed);
      const want = podV.add(new THREE.Vector3((tx - u.pos.x) * 0.5, 0, (tz - u.pos.z) * 0.5));
      if (u.state === 'leap' && u.st > 0.7) want.copy(new THREE.Vector3(-Math.sin(u.heading), 0, -Math.cos(u.heading)).multiplyScalar(u.leapH));
      if (want.length() > 9.5) want.setLength(9.5);
      u.vel.x += (want.x - u.vel.x) * Math.min(1, dt * 1.5); u.vel.z += (want.z - u.vel.z) * Math.min(1, dt * 1.5);
      u.pos.x += u.vel.x * dt; u.pos.z += u.vel.z * dt;
      if (u.state !== 'leap' && Math.hypot(u.vel.x, u.vel.z) > 0.3) u.heading = headingOf(u.vel.x, u.vel.z);
      const surf = waves.heightAt(u.pos.x, u.pos.z, t);
      const base = surf + u.depth + Math.sin(t * 0.6 + u.ph) * 0.3;
      let y = base, pitch = 0;
      u.nextBreath -= dt; u.nextLeap -= dt;
      if (u.state === 'swim') {
        if (u.leaper && u.nextLeap < 0) { u.state = 'leap'; u.st = 0; u.leapH = 5.8; }
        else if (u.nextBreath < 0) { u.state = 'breathe'; u.st = 0; }
      }
      if (u.state === 'breathe') {
        u.st += dt; const k = Math.min(1, u.st / 1.7);
        y = THREE.MathUtils.lerp(base, surf + 0.02, Math.sin(Math.PI * k));
        pitch = Math.cos(Math.PI * k) * 0.4;
        if (!u.blew && k > 0.4) { u.blew = true; this.ctx.events.emit('sound', { id: 'dolphin_blow', at: new THREE.Vector3(u.pos.x, surf, u.pos.z), vol: 0.6 }); this.splashes && this.splashes.emit(new THREE.Vector3(u.pos.x, surf + 0.2, u.pos.z), { n: 6, speed: 0.4, up: 2, size: 0.18, ttl: 0.8, foam: false }); }
        if (k >= 1) { u.state = 'swim'; u.blew = false; u.nextBreath = 8 + Math.random() * 7; }
      } else if (u.state === 'leap') {
        u.st += dt;
        const vy0 = 6.9, y0 = surf - 0.45;
        if (u.st < 0.7) {                     // accelerate and angle up from depth
          const k = u.st / 0.7; y = THREE.MathUtils.lerp(base, y0, k * k); pitch = 0.75 * k;
        } else {
          const tt = u.st - 0.7;
          y = y0 + vy0 * tt - 4.905 * tt * tt;
          pitch = Math.atan2(vy0 - 9.81 * tt, u.leapH);
          u.roll = Math.sin(tt * 2.2) * 0.25;
          if (!u.exited) { u.exited = true; this.splash(u, surf, 0.8); }
          if (tt > 0.4 && y < y0) {
            this.splash(u, surf, 1.4);
            u.state = 'dive'; u.st = 0; u.exited = false; u.roll = 0;
          }
        }
      } else if (u.state === 'dive') {
        u.st += dt; const k = Math.min(1, u.st / 1.2);
        y = THREE.MathUtils.lerp(surf - 0.6, base, k); pitch = -0.7 * (1 - k);
        if (k >= 1) { u.state = 'swim'; u.nextLeap = u.chain-- > 0 ? 2.5 + Math.random() * 3.5 : 10 + Math.random() * 25; u.nextBreath = 5 + Math.random() * 6; }
      }
      u.pitch += (pitch - u.pitch) * Math.min(1, dt * (u.state === 'leap' ? 12 : 4));
      d.position.set(u.pos.x, y, u.pos.z);
      d.rotation.set(u.pitch, u.heading, u.roll, 'YXZ');
      // whistles and clicks when the camera is underwater nearby
      if (camUnder && u.pos.distanceTo(cam) < 70) { u.whistle -= dt; if (u.whistle < 0) { u.whistle = 4 + Math.random() * 8; this.ctx.events.emit('sound', { id: 'dolphin_whistle', at: d.position.clone(), vol: 0.8 }); } }
    }
    if (a.done) { this.sightings.dolphins = null; for (const d of this.dolphins) d.visible = false; this.ctx.events.emit('log', '[MARINE] Dolphin pod has moved on.'); }
  }

  splash(u, surf, power) {
    const p = new THREE.Vector3(u.pos.x, surf + 0.1, u.pos.z);
    if (this.splashes) this.splashes.emit(p, { n: Math.round(26 * power), speed: 1.6 * power, up: 2.4 * power, size: 0.28, ttl: 1.1, foamR: 2.2, foamS: 0.9 });
    if (Math.hypot(p.x - this.ctx.camera.position.x, p.z - this.ctx.camera.position.z) < 400) this.ctx.events.emit('sound', { id: 'dolphin_splash', at: p, vol: Math.min(1, 0.5 * power) });
  }

  // ================================================================ flying fish
  // A massive shoal: launches come in pulses across a wide front, and many fish taxi on the
  // surface and take off again for a second or third glide.
  async buildFlyingFish() {
    const m = await this.ctx.assets.get('flyingfish');
    const n = { phone: 450, pc: 1000, plus: 1600 }[this.ctx.quality.tierName] || 1000;
    const node = findNode(m.scene, 'flyingfish') || m.scene;
    const parts = bakedMeshes(node);
    this.ffMeshes = parts.map((p) => { const im = new THREE.InstancedMesh(p.geometry, p.material, n); im.frustumCulled = false; im.castShadow = false; im.visible = false; this.ctx.scene.add(im); return im; });
    this.ff = Array.from({ length: n }, () => ({ pos: new THREE.Vector3(), dir: new THREE.Vector3(), delay: 0, T: 1, h: 1, sp: 15, launched: false, landed: false, start: new THREE.Vector3(), glides: 0, maxG: 1, caught: false }));
    this.ffSplashEvery = Math.max(1, Math.round(n / 260));      // keep splash particles bounded on big shoals
  }

  spawnFlyingFish() {
    if (this.sightings.flyingfish || !this.ff) return false;
    const v = this.ctx.vessel;
    let c, dir;
    if (v.root.visible && v.speed > 2 && v.pos.distanceTo(this.ctx.camera.position) < 1200 && Math.random() < 0.6) {
      dir = new THREE.Vector3(-Math.sin(v.heading), 0, -Math.cos(v.heading));
      c = v.pos.clone().addScaledVector(dir, 90);              // startled ahead of the bow
    } else {
      const f = this.focusPoint(Math.max(70, Math.min(180, this.ctx.camera.position.y * 1.2 + 70)));
      c = f.p; dir = new THREE.Vector3(-f.fwd.z, 0, f.fwd.x).multiplyScalar(Math.random() < 0.5 ? 1 : -1).lerp(f.fwd, -0.3).normalize();
    }
    const side = new THREE.Vector3(-dir.z, 0, dir.x), up = new THREE.Vector3(0, 1, 0);
    // camera side: the sun side, so the shoal is front-lit; the shot is low and to the side of the travel direction
    const sun = this.ctx.sky && this.ctx.sky.sunDir;
    const camSide = sun && Math.abs(side.x * sun.x + side.z * sun.z) > 0.05 ? Math.sign(side.x * sun.x + side.z * sun.z) : 1;
    for (const f of this.ff) {
      // a wide, ragged front, but ~55% of it launches in a dense band on the camera side, close to the lens
      const near = Math.random() < 0.55;
      const lat = near ? camSide * (6 + Math.random() * 30) + (Math.random() - 0.5) * 6
        : ((Math.random() + Math.random() + Math.random()) / 3 - 0.5) * 130;
      const along = (Math.random() - 0.5) * (near ? 40 : 70) * (1 - Math.min(0.9, Math.abs(lat) / 100));
      f.dir.copy(dir).applyAxisAngle(up, (Math.random() - 0.5) * 0.35 + lat * 0.0008);
      f.start.copy(c).addScaledVector(side, lat).addScaledVector(dir, along);
      const pulse = (Math.random() * 4) | 0;                    // four bursts, ~2 s apart
      f.delay = pulse * 2.0 + Math.pow(Math.random(), 1.8) * 1.6 + Math.max(0, -along) * 0.01;
      this.ffGlide(f, true);
      f.glides = 0; f.maxG = Math.random() < 0.55 ? 1 + ((Math.random() * 2.2) | 0) : 0; f.caught = false;
      f.landed = false; f.age = -f.delay;
    }
    this.sightings.flyingfish = { t: 0, sound: 0, centre: c.clone(), dir: dir.clone(), air: c.clone(), nAir: 0, camSide, camDist: 38, camUp: 0.4, side: side.clone(), drift: Math.random() * 6.28 };
    this.ffCentre.position.set(c.x + dir.x * 10, 1.5, c.z + dir.z * 10);
    for (const m of this.ffMeshes) m.visible = true;
    // the local gulls have been shadowing the shoal: bring the hunters in from just out of view
    for (const g of this.hunters || []) {
      const u = g.userData, a = Math.random() * Math.PI * 2, d = 70 + Math.random() * 60;
      if (u.state === 'patrol' || u.state === 'climb') { u.pos.set(c.x + Math.cos(a) * d, 12 + Math.random() * 10, c.z + Math.sin(a) * d); u.next = 1 + Math.random() * 3; u.state = 'patrol'; }
    }
    this.ctx.events.emit('log', '[MARINE] A massive shoal of flying fish broke the surface.');
    return true;
  }

  ffGlide(f, first) {
    f.sp = 13 + Math.random() * 5; f.T = (first ? 55 + Math.random() * 60 : 25 + Math.random() * 35) / f.sp;
    f.h = (first ? 1.0 : 0.7) + Math.random() * (first ? 2.2 : 1.5); f.launched = false;
  }

  updateFlyingFish(dt, t, waves) {
    const sh = this.sightings.flyingfish; if (!sh) return;
    sh.t += dt; sh.sound -= dt;
    let alive = 0, nAir = 0; const air = tmpV.set(0, 0, 0);
    const cam = this.ctx.camera.position;
    const every = this.ffSplashEvery;
    this.ff.forEach((f, i) => {
      f.age += dt;
      let visible = false;
      if (f.age >= 0 && !f.landed) {
        const u = f.age / f.T;
        if (u >= 1) {
          const surf = waves.heightAt(f.pos.x, f.pos.z, t);
          if (i % every === 0) this.splashes && this.splashes.emit(f.pos.clone().setY(surf + 0.05), { n: 5, speed: 0.8, up: 1.4, size: 0.12, ttl: 0.6, foam: i % (4 * every) === 0, foamR: 0.8, foamS: 0.6, jitter: 0.2 });
          if (f.glides < f.maxG) {                                  // taxi on the tail and go again
            f.glides++; f.start.set(f.pos.x, 0, f.pos.z);
            f.dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), (Math.random() - 0.5) * 0.5);
            f.age = -(0.15 + Math.random() * 0.4); this.ffGlide(f, false);
          } else f.landed = true;
        } else {
          f.pos.copy(f.start).addScaledVector(f.dir, f.sp * f.age);
          const surf = waves.heightAt(f.pos.x, f.pos.z, t);
          const lift = u < 0.12 ? (u / 0.12) * 0.7 : 0.7 + 0.3 * Math.sin(Math.min(1, (u - 0.12) / 0.6) * Math.PI / 2);
          const fall = u > 0.8 ? 1 - Math.pow((u - 0.8) / 0.2, 2) : 1;
          f.pos.y = surf + f.h * lift * fall + 0.05;
          if (!f.launched) {
            f.launched = true;
            if (i % every === 0) this.splashes && this.splashes.emit(f.pos.clone().setY(surf + 0.05), { n: 4, speed: 0.6, up: 1.2, size: 0.1, ttl: 0.5, foam: false, jitter: 0.2 });
            if (sh.sound <= 0 && f.pos.distanceTo(cam) < 250) { sh.sound = 0.25; this.ctx.events.emit('sound', { id: 'flyingfish_splash', at: f.pos.clone(), vol: 0.6 }); }
          }
          const pitch = u < 0.12 ? 0.35 : u > 0.8 ? -0.3 : 0.02;
          tmpQ.setFromEuler(new THREE.Euler(pitch, headingOf(f.dir.x, f.dir.z), Math.sin(t * 7 + i) * 0.08, 'YXZ'));
          tmpS.setScalar(2.0);
          tmpM.compose(f.pos, tmpQ, tmpS);
          visible = true; air.add(f.pos); nAir++;
        }
      }
      if (!visible) tmpM.makeScale(0, 0, 0);
      for (const m of this.ffMeshes) m.setMatrixAt(i, tmpM);
      if (!f.landed) alive++;
    });
    if (nAir) {
      sh.air.copy(air.multiplyScalar(1 / nAir));
      const k = Math.min(1, dt * 0.7), an = this.ffCentre.position;
      // look slightly ahead of the shoal's middle, with a slow drift so the framing is never static
      sh.drift += dt * 0.25;
      const ax = sh.air.x + sh.dir.x * 10 + sh.side.x * Math.sin(sh.drift) * 4, az = sh.air.z + sh.dir.z * 10 + sh.side.z * Math.sin(sh.drift) * 4;
      an.x += (ax - an.x) * k; an.z += (az - an.z) * k;
    }
    {   // keep the lens a few metres above the sea (the anchor is the look-at point, 1 m above the camera's own water line)
      const an = this.ffCentre.position, cx = an.x + sh.side.x * sh.camSide * sh.camDist, cz = an.z + sh.side.z * sh.camSide * sh.camDist;
      const want = Math.max(waves.heightAt(cx, cz, t), waves.heightAt(an.x, an.z, t)) + 1.7 + Math.sin(sh.drift * 1.3) * 0.25;
      an.y += (want - an.y) * Math.min(1, dt * 3);
    }
    sh.nAir = nAir;
    for (const m of this.ffMeshes) m.instanceMatrix.needsUpdate = true;
    if (!alive) { this.sightings.flyingfish = null; for (const m of this.ffMeshes) m.visible = false; }
  }

  // a fish in the air that a hunting gull could take (and the one it took)
  airborneFish(near, maxD = 140) {
    if (!this.sightings.flyingfish) return -1;
    let best = -1, bd = maxD * maxD;
    for (let k = 0; k < 40; k++) {
      const i = (Math.random() * this.ff.length) | 0, f = this.ff[i];
      if (f.age < 0 || f.landed || f.caught || f.age / f.T > 0.4 || f.age / f.T < 0.08) continue;
      const d = f.pos.distanceToSquared(near); if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  catchFish(i) { const f = this.ff[i]; f.caught = true; f.landed = true; f.maxG = 0; }
}
Object.assign(Marine.prototype, mantaMethods);
