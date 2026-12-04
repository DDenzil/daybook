// Shared spray / splash particles (bow slams, dolphin leaps, flying fish) plus short-lived foam patches on the sea.
import * as THREE from 'three';

const VERT = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
attribute float aLife; attribute float aSize; attribute float aOp; attribute vec3 aVel;
uniform float uScale; uniform float uAspect;
varying float vA; varying float vOp; varying vec2 vDir; varying float vStretch;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec4 c0 = projectionMatrix * mv;
  vec4 c1 = projectionMatrix * (modelViewMatrix * vec4(position + aVel * 0.05, 1.0));
  gl_Position = c0;
  // fast small droplets are drawn as streaks along their screen-space velocity
  vec2 sd = c1.xy / c1.w - c0.xy / c0.w; sd.x *= uAspect;
  float sl = length(sd);
  vDir = sl > 1e-6 ? sd / sl : vec2(1.0, 0.0);
  vStretch = min(2.2, length(aVel) * 0.14) * (1.0 - smoothstep(0.4, 1.8, aSize)) * smoothstep(0.0005, 0.004, sl);
  float px = aSize * uScale / max(-mv.z, 0.5) * (1.0 + vStretch * 0.4);
  gl_PointSize = aLife > 0.0 ? max(px, 1.6) : 0.0;
  vA = aLife * min(1.0, px / 1.6);       // sub-pixel droplets fade rather than shimmer
  vOp = aOp;
  #include <logdepthbuf_vertex>
}`;
const FRAG = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uColor; uniform float uBright;
varying float vA; varying float vOp; varying vec2 vDir; varying float vStretch;
void main() {
  #include <logdepthbuf_fragment>
  vec2 q = (gl_PointCoord - 0.5) * 2.0; q.y = -q.y;
  float along = dot(q, vDir), perp = q.x * -vDir.y + q.y * vDir.x;
  float d = length(vec2(along, perp * (1.0 + vStretch)));
  float f = clamp(1.0 - d, 0.0, 1.0);
  float a = f * f * (3.0 - 2.0 * f) * f * vA * vA * vOp;   // soft radial falloff, no hard edge
  if (a < 0.004) discard;
  gl_FragColor = vec4(uColor * uBright, a);
}`;

export class Splashes {
  constructor(ctx, max) {
    // bigger pools on stronger tiers: the blue whale breach alone emits several hundred droplets
    max = max ?? ({ phone: 1500, pc: 2800, plus: 4200 }[ctx.quality && ctx.quality.tierName] || 1500);
    this.ctx = ctx; this.max = max; this.next = 0;
    this.opA = new Float32Array(max).fill(0.6); this.windA = new Float32Array(max); this.wind = new THREE.Vector3();
    this.dragA = new Float32Array(max).fill(0.8); this.gA = new Float32Array(max).fill(1);
    this.rings = []; this.sources = []; this._rg = new Float32Array(8);
    this.pos = new Float32Array(max * 3); this.life = new Float32Array(max); this.size = new Float32Array(max);
    this.vel = new Float32Array(max * 3); this.age = new Float32Array(max); this.ttl = new Float32Array(max).fill(1); this.grow = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aLife', new THREE.BufferAttribute(this.life, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aOp', new THREE.BufferAttribute(this.opA, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aVel', new THREE.BufferAttribute(this.vel, 3).setUsage(THREE.DynamicDrawUsage));
    this.uniforms = { uAspect: { value: 1 }, uScale: { value: 500 }, uColor: { value: new THREE.Color(0xf4f8fa) }, uBright: { value: 1 } };
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false }));
    this.points.frustumCulled = false; this.points.renderOrder = 2;
    ctx.scene.add(this.points);
    this.foam = [];      // {x, z, r, s, ttl, age}
    this.ringPool = [];
    this.live = 0;
  }

  // burst of spray at p. opts: n, speed, up, size, ttl, dir (Vector3, optional bias), spread, jitter, grow,
  // upMin/upRange (vertical speed = up * (upMin + rand * upRange)), ringR (spawn on a ring, flung outward), drag, g (gravity scale)
  emit(p, o = {}) {
    const n = o.n ?? 30, speed = o.speed ?? 3, up = o.up ?? 4, size = o.size ?? 0.5, ttl = o.ttl ?? 1.4, spread = o.spread ?? 1;
    const upMin = o.upMin ?? 0.4, upRange = o.upRange ?? 0.8, jit = o.jitter ?? 0.6, ringR = o.ringR ?? 0, drag = o.drag ?? 0.8, gs = o.g ?? 1;
    for (let k = 0; k < n; k++) {
      const i = this.next; this.next = (this.next + 1) % this.max;
      const a = Math.random() * Math.PI * 2, r = Math.random();
      let vx, vz, ox = 0, oz = 0;
      if (ringR > 0) {
        const ca = Math.cos(a), sa = Math.sin(a);
        ox = ca * ringR * (0.8 + Math.random() * 0.4); oz = sa * ringR * (0.8 + Math.random() * 0.4);
        const sp = speed * (0.6 + Math.random() * 0.6); vx = ca * sp * spread; vz = sa * sp * spread;
      } else { vx = Math.cos(a) * speed * r * spread; vz = Math.sin(a) * speed * r * spread; }
      if (o.dir) { vx += o.dir.x * speed * (0.5 + Math.random() * 0.6); vz += o.dir.z * speed * (0.5 + Math.random() * 0.6); }
      this.pos[i * 3] = p.x + ox + (Math.random() - 0.5) * jit; this.pos[i * 3 + 1] = p.y + (o.jitterY ? (Math.random() - 0.5) * o.jitterY : 0); this.pos[i * 3 + 2] = p.z + oz + (Math.random() - 0.5) * jit;
      this.vel[i * 3] = vx; this.vel[i * 3 + 1] = up * (upMin + Math.random() * upRange); this.vel[i * 3 + 2] = vz;
      // many tiny droplets, fewer large soft puffs
      const big = Math.random() < (o.bigP ?? 0.22);
      this.size[i] = size * (big ? 0.9 + Math.random() * 0.9 : 0.25 + Math.random() * 0.45) * (o.sizeMul ?? 1); this.opA[i] = (big ? 0.34 : 0.8) * (o.op ?? 1); this.windA[i] = o.wind ?? 0.3; this.grow[i] = o.grow ?? 1.2; this.dragA[i] = drag; this.gA[i] = gs;
      this.age[i] = 0; this.ttl[i] = ttl * (0.6 + Math.random() * 0.6); this.life[i] = 1;
    }
    this.live = this.max;
    if (o.foam !== false) this.foam.push({ x: p.x, z: p.z, r: o.foamR ?? Math.max(1.5, size * 6), s: o.foamS ?? 0.8, ttl: o.foamTtl ?? 5, age: 0 });
    if (this.foam.length > 24) this.foam.shift();
  }

  // an expanding foam ring on the sea (rMax metres after ttl seconds), drawn by the ocean shader
  addRing(x, z, rMax, ttl, s = 1, r0 = 1) {
    const q = { x, z, r0, rMax, ttl, s, age: 0 };
    this.rings.push(q); if (this.rings.length > 3) this.rings.shift();
  }

  foamSpots() {
    const out = this.foam.map((f) => [f.x, f.z, f.r * (1 + f.age / f.ttl * 0.8), f.s * (1 - f.age / f.ttl)]);
    for (const s of this.sources) s.foamSpotsInto(out);
    return out;
  }

  update(dt, camera, night, exposure) {
    const h = this.ctx.renderer.domElement.height;
    this.uniforms.uScale.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    this.uniforms.uBright.value = (night > 0.9 ? 0.06 : night > 0.5 ? 0.3 : 0.9) / Math.max(0.05, exposure);
    // sun-lit white above, a cooler grey in shade / low sun
    const sun = this.ctx.sky && this.ctx.sky.sunDir, up = sun ? Math.min(1, Math.max(0, sun.y * 3)) : 1;
    this.uniforms.uColor.value.setRGB(0.62 + 0.36 * up, 0.68 + 0.3 * up, 0.76 + 0.2 * up);
    this.uniforms.uAspect.value = camera.aspect;
    const wd = this.ctx.ocean && this.ctx.ocean.windDir; if (wd !== undefined) this.wind.set(Math.cos(wd) * 3, 0, Math.sin(wd) * 3);
    for (const f of this.foam) f.age += dt;
    this.foam = this.foam.filter((f) => f.age < f.ttl);
    this.updateRings(dt);
    if (!this.live) return;
    let any = 0;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      this.age[i] += dt;
      const k = this.age[i] / this.ttl[i];
      if (k >= 1) { this.life[i] = 0; continue; }
      any++;
      this.vel[i * 3 + 1] -= 9.81 * this.gA[i] * dt;
      const drag = Math.max(0, 1 - this.dragA[i] * dt);
      this.vel[i * 3] *= drag; this.vel[i * 3 + 2] *= drag;
      this.pos[i * 3] += (this.vel[i * 3] + this.wind.x * this.windA[i]) * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += (this.vel[i * 3 + 2] + this.wind.z * this.windA[i]) * dt;
      this.size[i] *= 1 + this.grow[i] * dt;
      this.life[i] = (1 - k) * Math.min(1, k * 8);
    }
    this.live = any;
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true; g.attributes.aLife.needsUpdate = true; g.attributes.aSize.needsUpdate = true; g.attributes.aOp.needsUpdate = true; g.attributes.aVel.needsUpdate = true;
  }

  // pack the live rings into the ocean's uniform: (x, z, radius, half-width) and a strength per ring
  updateRings(dt) {
    const ocean = this.ctx.ocean; let n = 0;
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const q = this.rings[i]; q.age += dt;
      if (q.age >= q.ttl) { this.rings.splice(i, 1); continue; }
    }
    if (!ocean || !ocean.setRings) return;
    ocean.setRings(this.rings);
  }
}
