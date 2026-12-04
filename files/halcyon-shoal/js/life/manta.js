// Giant oceanic manta ray sighting (~6.5 m wingspan). The body is built procedurally (no model file): a diamond
// planform with a smooth cambered section, cephalic lobes (morph target: rolled <-> unrolled), a terminal mouth that
// opens when feeding, a whip tail and a painted countershading texture. Wing beats are a travelling wave in the vertex
// shader. Behaviours: cruise past the jackets, barrel-roll (backward somersault) feeding near the surface, a hover at a
// cleaning station by a jacket leg and, on about one sighting in three, a full leap with a belly-flop.
// The methods are mixed into Marine (see the bottom of marine.js).
import * as THREE from 'three';
import { patchMaterial } from '../core/materials.js';
import { mulberry } from '../env/seabed.js';
import { PathAgent } from '../sim/obstacles.js';

const HS = 3.25, ZMIN = -1.5, ZMAX = 1.5;                 // half span; planform z range (nose is -z)
// planform tables (s = |x| / half span): leading edge convex and swept back, trailing edge concave, pointed tips curving back
const LE = [[0, -1.40], [0.08, -1.395], [0.18, -1.36], [0.3, -1.22], [0.5, -0.93], [0.7, -0.45], [0.85, 0.05], [0.95, 0.5], [1, 0.74]];
const TE = [[0, 1.40], [0.06, 1.12], [0.14, 0.62], [0.25, 0.28], [0.45, 0.08], [0.65, 0.2], [0.82, 0.42], [0.94, 0.62], [1, 0.74]];
function tab(T, s) {
  s = Math.min(1, Math.max(0, s)); let i = 0; while (i < T.length - 2 && s > T[i + 1][0]) i++;
  const p0 = T[Math.max(0, i - 1)], p1 = T[i], p2 = T[i + 1], p3 = T[Math.min(T.length - 1, i + 2)];
  const u = (s - p1[0]) / (p2[0] - p1[0]), h = p2[0] - p1[0];
  const m1 = (p2[1] - p0[1]) / (p2[0] - p0[0]) * h, m2 = (p3[1] - p1[1]) / (p3[0] - p1[0]) * h;
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * p1[1] + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * p2[1] + (u3 - u2) * m2;
}
const leZ = (s) => tab(LE, s), teZ = (s) => tab(TE, s);
const sm01 = (k) => { k = Math.min(1, Math.max(0, k)); return k * k * (3 - 2 * k); };
const TAU = Math.PI * 2, G = 9.81;
const _p = new THREE.Vector3(), _q = new THREE.Vector3();

// ---------------------------------------------------------------- geometry
function bodyGeometry() {
  const nx = 192, nz = 48, M = nz * 2;
  const pos = [], uv = [], mouth = [];
  const ws = (j) => 0.5 - 0.5 * Math.cos(Math.PI * j / nz);        // denser near both edges
  for (let i = 0; i <= nx; i++) {
    const ss = -1 + 2 * i / nx, s = Math.abs(ss);
    const le = leZ(s), te = teZ(s);
    const H = 0.84 * Math.exp(-Math.pow(s / 0.2, 2.2)) + 0.05 * Math.pow(1 - s, 0.8) * (1 - Math.exp(-s * 40)) + 0.06 * Math.exp(-s * 40);
    for (let k = 0; k < M; k++) {
      const top = k < nz, j = top ? k : M - k, w = ws(j);
      const q = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(w, 0.85))), 0.6);
      const x = ss * HS, z = le + (te - le) * w, cam = 0.04 * s * s;
      const y = (top ? 0.62 : -0.38) * H * q + cam;
      pos.push(x, y, z); uv.push((x / HS + 1) / 2, (z - ZMIN) / (ZMAX - ZMIN));
      const lip = (1 - sm01(w / 0.07)) * (1 - sm01((Math.abs(x) - 0.45) / 0.3));
      mouth.push(!top || k === 0 ? (k === 0 ? 0.5 : 1) * lip : 0);
    }
  }
  const idx = [[], []];
  for (let i = 0; i < nx; i++) for (let k = 0; k < M; k++) {
    const a = i * M + k, b = (i + 1) * M + k, c = i * M + (k + 1) % M, d = (i + 1) * M + (k + 1) % M;
    const g = k < nz ? 0 : 1;
    idx[g].push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('aMouth', new THREE.Float32BufferAttribute(mouth, 1));
  geo.setIndex([...idx[0], ...idx[1]]);
  geo.addGroup(0, idx[0].length, 0); geo.addGroup(idx[0].length, idx[1].length, 1);
  geo.computeVertexNormals();
  // the tip and root collapse many vertices; make sure winding gives outward normals (flip if the top points down)
  const n = geo.attributes.normal, p = geo.attributes.position;
  let up = 0; for (let v = 0; v < p.count; v++) if (p.getY(v) > 0.15) up += n.getY(v);
  if (up < 0) { const ix = geo.index.array; for (let f = 0; f < ix.length; f += 3) { const t = ix[f + 1]; ix[f + 1] = ix[f + 2]; ix[f + 2] = t; } geo.computeVertexNormals(); }
  geo.computeBoundingSphere(); geo.boundingSphere.radius = 4.5;
  return geo;
}

// cephalic lobe: a tight rolled horn, morphing to a flat paddle that funnels toward the mouth
function lobeGeometry(sgn) {
  const nu = 16, nr = 12, rolled = [], flat = [], col = [];
  for (let i = 0; i <= nu; i++) {
    const u = i / nu;
    const pr = [sgn * (0.56 - 0.05 * u * u), -0.10 - 0.04 * u, -1.36 - 0.58 * u];
    const rr = 0.062 * (1 - 0.55 * u) + 0.012;
    const pf = [sgn * (0.60 - 0.10 * u), -0.14 - 0.03 * u, -1.36 - 0.55 * u];
    const af = 0.085 * (1 - 0.35 * u * u) + 0.01, bf = 0.012;
    for (let r = 0; r < nr; r++) {
      const a = r / nr * TAU, c = Math.cos(a), s = Math.sin(a);
      rolled.push(pr[0] + rr * c, pr[1] + rr * s, pr[2]);
      flat.push(pf[0] + af * c, pf[1] + bf * s, pf[2]);
      const k = s > 0 ? 0.07 : 0.62; col.push(k, k * 1.02, k * 1.05);
    }
  }
  const index = [];
  for (let i = 0; i < nu; i++) for (let r = 0; r < nr; r++) {
    const a = i * nr + r, b = i * nr + (r + 1) % nr, c = (i + 1) * nr + r, d = (i + 1) * nr + (r + 1) % nr;
    index.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(rolled, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(index); geo.computeVertexNormals();
  const delta = flat.map((v, i) => v - rolled[i]);
  geo.morphAttributes.position = [new THREE.Float32BufferAttribute(delta, 3)]; geo.morphTargetsRelative = true;
  geo.computeBoundingSphere(); geo.boundingSphere.radius = 3;
  return geo;
}

// small pelvic fin / clasper at the rear of the disc
function finGeometry(sgn) {
  const nu = 6, nr = 8, pos = [], col = [], index = [];
  for (let i = 0; i <= nu; i++) {
    const u = i / nu, x = sgn * (0.26 + 0.2 * u), y = -0.14 - 0.02 * u, z = 1.12 + 0.5 * u, a = 0.07 * (1 - u * 0.7), b = 0.016;
    for (let k = 0; k < nr; k++) { const t = k / nr * TAU; pos.push(x + Math.cos(t) * a, y + Math.sin(t) * b, z); col.push(0.45, 0.47, 0.5); }
  }
  for (let i = 0; i < nu; i++) for (let k = 0; k < nr; k++) {
    const a = i * nr + k, b = i * nr + (k + 1) % nr, c = (i + 1) * nr + k, d = (i + 1) * nr + (k + 1) % nr; index.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(index); geo.computeVertexNormals(); geo.computeBoundingSphere(); geo.boundingSphere.radius = 3;
  return geo;
}

function tailGeometry() {
  const nu = 12, nr = 8, pos = [], col = [], index = [];
  for (let i = 0; i <= nu; i++) {
    const u = i / nu, z = 1.25 + u * 2.5, y = -0.02 + 0.08 * u * u, r = 0.05 * Math.pow(1 - u, 0.9) + 0.006;
    for (let k = 0; k < nr; k++) {
      const a = k / nr * TAU; pos.push(Math.cos(a) * r * 1.2, y + Math.sin(a) * r * 0.8, z);
      const l = Math.sin(a) > 0 ? 0.05 : 0.3; col.push(l, l, l * 1.05);
    }
  }
  for (let i = 0; i < nu; i++) for (let k = 0; k < nr; k++) {
    const a = i * nr + k, b = i * nr + (k + 1) % nr, c = (i + 1) * nr + k, d = (i + 1) * nr + (k + 1) % nr;
    index.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(index); geo.computeVertexNormals(); geo.computeBoundingSphere(); geo.boundingSphere.radius = 3;
  return geo;
}

// ---------------------------------------------------------------- textures (planform projection)
function paintTextures() {
  const W = 1024, H = 472, rnd = mulberry(4242);
  const px = (x) => (x / HS + 1) / 2 * W, py = (z) => (1 - (z - ZMIN) / (ZMAX - ZMIN)) * H;
  const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return [c, c.getContext('2d')]; };
  const poly = (ctx, pts, mirror) => {
    for (const m of mirror ? [1, -1] : [1]) {
      ctx.beginPath(); pts.forEach(([a, z], i) => { const X = px(a * m), Y = py(z); if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y); }); ctx.closePath(); ctx.fill();
    }
  };
  // top: black, with the pale shoulder chevrons of an oceanic manta and a grey wash toward the trailing edges
  const [ct, t] = mk();
  t.fillStyle = '#080b0f'; t.fillRect(0, 0, W, H);
  const grd = t.createRadialGradient(W / 2, py(0.2), 10, W / 2, py(0.2), 330); grd.addColorStop(0, 'rgba(34,42,50,0.0)'); grd.addColorStop(1, 'rgba(30,38,46,0.55)');
  t.fillStyle = grd; t.fillRect(0, 0, W, H);
  t.filter = 'blur(5px)'; t.fillStyle = '#e8eef0';
  poly(t, [[0.2, -1.0], [0.8, -1.04], [1.35, -0.95], [1.85, -0.72], [2.25, -0.35], [1.75, -0.42], [1.25, -0.4], [0.75, -0.36], [0.28, -0.42]], true);
  t.filter = 'none';
  t.fillStyle = 'rgba(10,13,17,0.9)'; t.fillRect(px(-0.1), py(-1.0), px(0.2) - px(0.0), py(-0.25) - py(-1.0));   // dark midline between the patches
  t.fillStyle = 'rgba(8,10,12,0.95)'; t.fillRect(px(-0.65), py(-1.3), px(0.65) - px(-0.65), py(-1.5) - py(-1.3));  // dark mouth edge
  for (let i = 0; i < 1400; i++) { t.fillStyle = `rgba(${rnd() < 0.5 ? '255,255,255' : '0,0,0'},${0.02 + rnd() * 0.04})`; t.fillRect(rnd() * W, rnd() * H, 2 + rnd() * 3, 2 + rnd() * 3); }
  // bottom: white, dark trailing edge band, spots, gill slits, dark mouth
  const [cb, b] = mk();
  const bg = b.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#f1f4f4'); bg.addColorStop(1, '#dde3e6');
  b.fillStyle = bg; b.fillRect(0, 0, W, H);
  b.filter = 'blur(7px)'; b.strokeStyle = 'rgba(28,34,42,0.95)'; b.lineWidth = 26; b.lineJoin = 'round';
  b.beginPath(); for (let i = -48; i <= 48; i++) { const s = Math.abs(i) / 48, X = px(i / 48 * HS), Y = py(teZ(s) + 0.04 * (1 - s)); if (i === -48) b.moveTo(X, Y); else b.lineTo(X, Y); } b.stroke();
  b.lineWidth = 8; b.beginPath(); for (let i = -48; i <= 48; i++) { const s = Math.abs(i) / 48, X = px(i / 48 * HS), Y = py(leZ(s) - 0.0); if (i === -48) b.moveTo(X, Y); else b.lineTo(X, Y); } b.strokeStyle = 'rgba(60,70,80,0.55)'; b.stroke();
  b.fillStyle = 'rgba(70,82,92,0.5)'; b.beginPath(); b.ellipse(px(-3.0), py(0.58), 34, 12, 0, 0, TAU); b.ellipse(px(3.0), py(0.58), 34, 12, 0, 0, TAU); b.fill();
  b.filter = 'blur(1.5px)';
  for (let i = 0; i < 34; i++) {
    const a = (rnd() - 0.5) * 2.2, z = -0.55 + rnd() * 1.3 - Math.abs(a) * 0.15, r = 2 + rnd() * 5;
    b.fillStyle = `rgba(28,33,39,${0.55 + rnd() * 0.35})`; b.beginPath(); b.ellipse(px(a), py(z), r, r * (0.7 + rnd() * 0.5), rnd() * 3, 0, TAU); b.fill();
  }
  b.fillStyle = 'rgba(52,60,68,0.4)'; poly(b, [[0.3, 0.7], [1.0, 0.62], [1.2, 0.95], [0.4, 1.15]], true);       // darker patches either side of the abdomen
  b.filter = 'none'; b.lineCap = 'round';
  for (const m of [1, -1]) for (let i = 0; i < 5; i++) {
    b.strokeStyle = '#161a1f'; b.lineWidth = 4.5; b.beginPath();
    const z0 = -0.78 + 0.16 * i, a0 = 0.34 + 0.05 * i;
    b.moveTo(px(m * a0), py(z0)); b.quadraticCurveTo(px(m * (a0 + 0.2)), py(z0 + 0.1), px(m * (0.85 - 0.06 * i)), py(z0 + 0.06)); b.stroke();
  }
  b.fillStyle = '#0c0f12'; b.beginPath(); b.moveTo(px(-0.65), py(-1.5)); b.lineTo(px(0.65), py(-1.5)); b.lineTo(px(0.58), py(-1.2)); b.lineTo(px(-0.58), py(-1.2)); b.closePath(); b.fill();   // the wide terminal mouth
  b.fillStyle = '#c9ced1'; b.fillRect(px(-0.55), py(-1.18), px(0.5) - px(-0.5), 5);
  const tex = (c) => { const x = new THREE.CanvasTexture(c); x.colorSpace = THREE.SRGBColorSpace; x.anisotropy = 4; x.generateMipmaps = true; return x; };
  return [tex(ct), tex(cb)];
}

// wing wave in the vertex shader (tips lag the root, the wave runs from front to back); normals follow the slope
const DECL = `uniform float uPh; uniform float uAmp; uniform float uDroop; uniform float uMouth; attribute float aMouth;
float hsDy(vec3 p) {
  float s = abs(p.x) / ${HS.toFixed(2)};
  float e = smoothstep(0.07, 0.55, s);
  float ph = uPh - s * 1.7 - p.z * 0.45;
  return e * sqrt(e) * (uAmp * 0.85 * sin(ph) + 0.15 * uAmp * sin(2.0 * ph + 1.0) * s) - uDroop * pow(e, 1.5) * 0.9;
}`;
function mantaMaterial(map, u, extra) {
  const m = new THREE.MeshStandardMaterial({ map, roughness: 0.55, metalness: 0, side: extra && extra.double ? THREE.DoubleSide : THREE.FrontSide });
  patchMaterial(m, { caustic: true });
  const base = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    base(sh, r); Object.assign(sh.uniforms, u);
    sh.vertexShader = DECL + '\n' + sh.vertexShader
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        { vec3 hp = position; float d0 = hsDy(hp); float sx = hp.x >= 0.0 ? 1.0 : -1.0;
          float fx = (hsDy(hp + vec3(0.06 * sx, 0.0, 0.0)) - d0) / 0.06 * sx; float fz = (hsDy(hp + vec3(0.0, 0.0, 0.06)) - d0) / 0.06;
          objectNormal = normalize(vec3(objectNormal.x - fx * objectNormal.y, objectNormal.y, objectNormal.z - fz * objectNormal.y)); }`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        { float dyv = hsDy(transformed); transformed.y += dyv;
          float ax = abs(transformed.x); transformed.x = sign(transformed.x) * sqrt(max(ax * ax - dyv * dyv * 0.5, 0.0));
          transformed.y -= uMouth * 0.2 * aMouth; }`);
  };
  const k0 = m.customProgramCacheKey; m.customProgramCacheKey = () => k0() + ':manta' + (extra && extra.double ? 'd' : '');
  return m;
}
// plain dark material (lobes, tail): the tail whips from side to side
function partMaterial(u, tail) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0 });
  patchMaterial(m, { caustic: true });
  const base = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    base(sh, r); Object.assign(sh.uniforms, u);
    if (tail) sh.vertexShader = 'uniform float uPh;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      { float tw = clamp((transformed.z - 1.25) / 2.5, 0.0, 1.0); transformed.x += sin(uPh * 0.8 - transformed.z * 1.8) * 0.16 * tw * tw; transformed.y += sin(uPh - transformed.z * 0.9) * 0.05 * tw; }`);
  };
  const k0 = m.customProgramCacheKey; m.customProgramCacheKey = () => k0() + (tail ? ':mtail' : ':mpart');
  return m;
}

// ---------------------------------------------------------------- mixin (installed on Marine.prototype)
export const mantaMethods = {
  buildManta() {
    const u = { uPh: { value: 0 }, uAmp: { value: 1 }, uDroop: { value: 0.1 }, uMouth: { value: 0 } };
    this.mantaU = u;
    const [topTex, botTex] = paintTextures();
    const g = new THREE.Group(), body = new THREE.Mesh(bodyGeometry(), [mantaMaterial(topTex, u), mantaMaterial(botTex, u, { double: true })]);
    body.frustumCulled = false; g.add(body);
    this.mantaLobes = [lobeGeometry(1), lobeGeometry(-1)].map((geo) => { const m = new THREE.Mesh(geo, partMaterial(u, false)); m.morphTargetInfluences = [0]; m.frustumCulled = false; g.add(m); return m; });
    const tail = new THREE.Mesh(tailGeometry(), partMaterial(u, true)); tail.frustumCulled = false; g.add(tail);
    for (const sg of [1, -1]) { const f = new THREE.Mesh(finGeometry(sg), partMaterial(u, false)); f.frustumCulled = false; g.add(f); }
    g.visible = false; this.group.add(g); this.manta = g;
  },

  // a pass broadside to a jacket leg: open-water feeding on the way in, a cleaning-station hover at the leg, then away
  spawnManta() {
    if (this.sightings.manta || !this.manta) return false;
    const legs = this.ctx.field.cppLegs || [[-18, -27]];
    const [lx, lz] = legs[Math.floor(Math.random() * legs.length)];
    const o = new THREE.Vector3(lx, 0, lz).normalize(), sgn = Math.random() < 0.5 ? 1 : -1;
    const dir = new THREE.Vector3(-o.z * sgn, 0, o.x * sgn);
    const station = new THREE.Vector3(lx, -13.5, lz).addScaledVector(o, 9.5);
    const pts = [];
    for (let k = -5; k <= 5; k++) {
      const p = station.clone().addScaledVector(dir, k * 48).addScaledVector(o, Math.sin(k * 0.7) * 10 + (k < 0 ? -k * 1.5 : 0));
      p.y = k === 0 ? -13.5 : -10.5 - Math.abs(Math.sin(k * 1.3)) * 3; pts.push(p);
    }
    const path = new THREE.CatmullRomCurve3(pts);
    const agent = new PathAgent(this.ctx.obstacles, path, { radius: 4, lead: 28, turn: 0.35, opt: { self: 'manta', look: 40, margin: 6 } });
    this.sightings.manta = { path, agent, station, phase: 'cruise', pt: 0, t: 0, ph: Math.random() * 6, amp: 1, droop: 0.1, om: TAU / 5, speed: 2.0, y: agent.pos.y, fed: false, cleaned: false,
      will: Math.random() < 1 / 3, leapDone: false, force: false, hd: agent.heading, turn: 0, lobe: 0, mouth: 0, nLoops: 3 + (Math.random() < 0.5 ? 1 : 0), hold: 0 };
    this.manta.visible = true;
    this.ctx.events.emit('alert', { text: 'Rare sighting: a giant manta ray gliding past the jackets', tone: 'indigo', follow: 'manta' });
    this.ctx.events.emit('log', '[MARINE] Giant oceanic manta ray sighted, wingspan about 6.5 m, cruising at mid-depth.');
    return true;
  },

  // debug / forced: spawn one if needed and send it into a leap now (HS.marine.mantaLeap())
  mantaLeap() {
    if (!this.sightings.manta) this.spawnManta();
    const m = this.sightings.manta; if (!m) return false;
    if (m.phase.startsWith('leap') || m.phase === 'air' || m.phase === 'after') return true;
    m.leapDone = false; this.startMantaLeap(m, true); return true;
  },

  startMantaLeap(m, force) {
    if (this.floorAt(m.agent.pos.x, m.agent.pos.z) > -20 && !force) { m.leapDone = true; return; }
    m.phase = 'leap0'; m.pt = 0; m.leapDone = true; m.y0 = m.y;
    this.ctx.events.emit('log', '[MARINE] The manta is diving to build speed ...');
  },

  mantaSpray(x, z, surf, n) {
    const sp = this.splashes; if (!sp) return;
    const s = (k, o) => this.spray(x, surf + 0.3, z, k, o);
    s(110 * n, { speed: 4.2, up: 9 * n, size: 1.4, ttl: 2.4, grow: 0.3, jitter: 2.6, ringR: 1.8, foamR: 6, foamS: 0.7, foamTtl: 10, upMin: 0.35, upRange: 0.7 });
    s(70 * n, { speed: 8, up: 3.5, size: 1.1, ttl: 2.0, grow: 0.25, jitter: 2, ringR: 3.4, foam: false, upMin: 0.4, upRange: 0.6 });
    s(14 * n, { speed: 3, up: 3, size: 4.5, ttl: 8, grow: 0.12, jitter: 6, jitterY: 2, foam: false, drag: 0.5, g: 0.05, wind: 1, op: 0.4, bigP: 1, upMin: 0.2, upRange: 0.8 });
    sp.addRing(x, z, 11 * n, 6, 0.9, 2);
  },

  updateManta(dt, t, waves) {
    const m = this.sightings.manta; if (!m) return;
    const a = m.agent, U = this.mantaU, g = this.manta, ev = this.ctx.events;
    m.t += dt; m.pt += dt;
    const surf = waves.heightAt(a.pos.x, a.pos.z, t), floor = this.floorAt(a.pos.x, a.pos.z) + 3.5;
    const near = Math.hypot(a.pos.x - this.ctx.camera.position.x, a.pos.z - this.ctx.camera.position.z) < 500;
    let y = m.y, pitch = 0, roll = 0, bank = true, offX = 0, offZ = 0;
    let amp = 1, droop = 0.1, om = TAU / 5, lobe = 0, mouth = 0;
    const cruiseAmp = () => { const c = m.t % 26; return c < 17 ? 1 : 0.1; };   // three or four beats, then a glide
    const ph = m.phase;

    if (ph === 'cruise') {
      a.update(dt, m.speed, false);
      const yt = a.path.getPointAt(Math.min(1, a.s / a.len)).y;
      y += (yt - y) * Math.min(1, dt * 0.4); pitch = THREE.MathUtils.clamp((yt - y) * 0.15, -0.15, 0.15);
      amp = cruiseAmp(); droop = amp > 0.5 ? 0.1 : 0.6; lobe = 0;
      if (!m.fed && a.s > a.len * 0.22) { m.phase = 'feed'; m.pt = 0; m.y0 = y; m.theta = 0; this.mantaFeedLog = true; ev.emit('log', '[MARINE] Manta ray feeding: lobes unrolled, slow backward somersaults at the surface.'); }
      else if (m.fed && m.will && !m.leapDone && a.s > a.len * 0.32) this.startMantaLeap(m);
      else if (m.fed && !m.cleaned && a.s > a.len * 0.46) { m.phase = 'clean'; m.pt = 0; m.hold = 0; m.arrived = false; ev.emit('log', '[MARINE] Manta ray approaching a jacket leg: cleaning station.'); }
    } else if (ph === 'feed') {
      // slow vertical loops: a backward somersault every ~9 s on a circle of radius R, lobes unrolled, mouth open
      const R = 2.4, k = sm01(m.pt / 6), w = TAU / 9;
      a.update(dt, 0.7, false);
      if (m.pt > 6) m.theta += w * dt;
      const th = m.theta, yc = surf - 1.7 - R;
      y = THREE.MathUtils.lerp(m.y0, yc - R * Math.cos(th), k); const f = R * Math.sin(th) * k;
      offX = a.dir.x * f; offZ = a.dir.z * f; pitch = th * k; bank = false;
      amp = 0.3; om = TAU / 6; droop = 0.2; lobe = 1; mouth = 0.9;
      if (th >= TAU * m.nLoops) { m.phase = 'cruise'; m.fed = true; m.y = y; }
    } else if (ph === 'clean') {
      // hold station ~8 m off the leg, head to the current, wings barely moving
      const S = m.station, dist = Math.hypot(S.x - a.pos.x, S.z - a.pos.z);
      if (dist < 3) m.arrived = true;
      let carrot = S;
      if (m.arrived) { m.hold += dt; carrot = _q.set(S.x + Math.cos(m.hold * 0.12) * 3, S.y, S.z + Math.sin(m.hold * 0.12) * 3); }
      a.seek(dt, m.arrived ? 0.3 : THREE.MathUtils.clamp(dist * 0.2, 0.4, 1.8), carrot, false);
      y += (S.y + Math.sin(m.t * 0.35) * 0.4 - y) * Math.min(1, dt * 0.5); pitch = m.arrived ? 0.06 : 0;
      amp = 0.3; om = TAU / 8; droop = 0.15; lobe = 0.15;
      if (m.hold > 30) { m.phase = 'cruise'; m.cleaned = true; ev.emit('log', '[MARINE] Manta ray leaving the cleaning station.'); }
    } else if (ph === 'leap0') {
      a.update(dt, 3.5, false); y += ((-8.5 - y) * Math.min(1, dt * 0.7)); pitch = -0.12; amp = 0.8; om = TAU / 3.5; droop = 0.1;
      if (m.pt > 4.5) { m.phase = 'leap1'; m.pt = 0; ev.emit('log', '[MARINE] Manta ray accelerating toward the surface ...'); }
    } else if (ph === 'leap1' || ph === 'air') {
      let vh, vy, ang;
      if (ph === 'leap1') {
        const k = sm01(m.pt / 1.5); ang = THREE.MathUtils.lerp(-0.1, 0.95, k); const sp = THREE.MathUtils.lerp(3.5, 9.6, k);
        vh = sp * Math.cos(ang); vy = sp * Math.sin(ang); m.vy = vy; pitch = ang; amp = 0.8; om = TAU / 2.5; droop = 0;
        y += vy * dt;
        if (y > surf - 0.1 && vy > 3) {
          m.phase = 'air'; m.air = 0; m.p0 = pitch; m.T = 2 * vy / G; m.vh = vh;
          this.mantaSpray(a.pos.x + a.dir.x * 0.8, a.pos.z + a.dir.z * 0.8, surf, 0.5);
          if (near) ev.emit('sound', { id: 'dolphin_splash', at: new THREE.Vector3(a.pos.x, surf, a.pos.z), vol: 0.8, rate: 0.7 });
          ev.emit('alert', { text: 'Manta ray leaping!', tone: 'indigo', follow: 'manta' });
          ev.emit('log', '[MARINE] Manta ray leaps clear of the water!');
        }
      } else {
        m.air += dt; m.vy -= G * dt; vh = m.vh; y += m.vy * dt;
        const u = Math.min(1, m.air / m.T);
        pitch = m.p0 + (TAU - 0.12 - m.p0) * u; roll = 0.3 * Math.sin(TAU * u);   // one backward somersault, landing belly-first
        amp = 0.6; om = TAU / 1.6; droop = 0.3 * (1 - u); lobe = 1;
        if (m.vy < 0 && y <= surf + 0.05) {
          m.phase = 'after'; m.pt = 0; m.vy = -3; this.mantaSpray(a.pos.x, a.pos.z, surf, 1);
          ev.emit('sound', { id: 'manta_bellyflop', at: new THREE.Vector3(a.pos.x, surf, a.pos.z), vol: 1 });
          ev.emit('log', '[MARINE] Belly-flop! The manta ray crashes back onto the sea.');
        }
      }
      a.update(dt, vh, false); bank = false;
    } else if (ph === 'after') {
      m.vy += ((-9 - y) * 0.5 - m.vy) * (1 - Math.exp(-dt * 1.5)); y += m.vy * dt;
      a.update(dt, 2.2, false); pitch = -0.12 * Math.min(1, m.pt / 2); amp = 0.8; om = TAU / 3; droop = 0.2;
      if (m.pt < 4 && Math.random() < dt * 4) this.spray(a.pos.x + (Math.random() - 0.5) * 6, surf + 0.2, a.pos.z + (Math.random() - 0.5) * 6, 6, { speed: 2, up: 3, size: 1.0, ttl: 1.6, grow: 0.4, jitter: 3, foam: false });
      if (m.pt > 7) { m.phase = 'cruise'; m.y = y; }
    }

    m.y = y;
    if (m.phase !== 'air') y = Math.max(y, floor);
    // smooth the beat parameters; the wing phase runs at the current beat rate (slowly while gliding)
    const k = 1 - Math.exp(-dt * 1.2);
    m.amp += (amp - m.amp) * k; m.droop += (droop - m.droop) * k; m.om += (om - m.om) * k; m.lobe += (lobe - m.lobe) * k * 1.5; m.mouth += (mouth - m.mouth) * k * 1.5;
    m.ph += m.om * (0.35 + 0.65 * Math.min(1, m.amp * 1.5)) * dt;
    U.uPh.value = m.ph; U.uAmp.value = m.amp; U.uDroop.value = m.droop; U.uMouth.value = m.mouth;
    for (const l of this.mantaLobes) l.morphTargetInfluences[0] = m.lobe;
    // gentle banking into turns
    let dh = a.heading - m.hd; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); m.hd = a.heading;
    m.turn += (dh / Math.max(dt, 1e-3) - m.turn) * Math.min(1, dt * 1.5);
    if (bank) roll += THREE.MathUtils.clamp(m.turn * 2.2, -0.45, 0.45);
    a.pos.y = y;
    g.position.set(a.pos.x + offX, y, a.pos.z + offZ);
    g.rotation.set(pitch, a.heading, roll, 'YXZ');
    if (a.done && m.phase === 'cruise') { this.sightings.manta = null; g.visible = false; ev.emit('log', '[MARINE] Manta ray has moved on.'); }
  },
};
