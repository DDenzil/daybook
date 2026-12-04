// Physically based sky with clouds, sun and moon light, stars, and environment lighting.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { CONFIG } from '../config.js';
import { shared } from '../core/materials.js';

export class SkySystem {
  constructor(ctx) {
    this.ctx = ctx;
    const { renderer } = ctx;
    this.sky = new Sky();
    this.sky.scale.setScalar(100000);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    this.sunDir = new THREE.Vector3(0, 1, 0); this.skySun = new THREE.Vector3(0, 1, 0);
    for (const s of [this.sky]) {   // fade clouds well above the horizon so they never read as distant land
      s.material.fragmentShader = s.material.fragmentShader.replace('smoothstep( 0.0, 0.03 + 0.06 * cloudElevation, direction.y )', 'smoothstep( 0.05, 0.3, direction.y )');
    }

    // A second sky in its own scene, rendered into a cube map for reflections and image-based light
    this.envScene = new THREE.Scene();
    this.envSky = new Sky(); this.envSky.scale.setScalar(1500); this.envScene.add(this.envSky);
    this.envSky.material.fragmentShader = this.envSky.material.fragmentShader.replace('smoothstep( 0.0, 0.03 + 0.06 * cloudElevation, direction.y )', 'smoothstep( 0.05, 0.3, direction.y )');
    this.cubeRT = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.cubeCam = new THREE.CubeCamera(1, 5000, this.cubeRT);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envRT = null;

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.6;
    const sc = this.sun.shadow.camera; sc.near = 10; sc.far = 900; sc.left = -110; sc.right = 110; sc.top = 110; sc.bottom = -110;
    this.moon = new THREE.DirectionalLight(0x9db4ff, 0);
    this.hemi = new THREE.HemisphereLight(0xdfe8f2, 0x2a3c44, 0.5);
    this.group = new THREE.Group();
    this.group.add(this.sky, this.sun, this.sun.target, this.moon, this.moon.target, this.hemi);
    this.stars = makeStars(30000, 9000, 1); this.group.add(this.stars);
    this.meteors = makeMeteors(); this.group.add(this.meteors.group);
    this.forceMoon = null;   // debug: a lunar age fraction (0 new .. 0.5 full) instead of today's phase
    this.starTime = 0; this.meteorWait = 3;
    // a dim copy of the night sky in the reflection cube map, so the sea mirrors the stars and the Milky Way
    this.envStars = makeStars(3200, 5000, 4); this.envMilky = makeMilkyWay(3500, 0.55); this.envScene.add(this.envStars, this.envMilky);
    // night sky: Milky Way and the moon at today's real phase
    this.milky = makeMilkyWay(); this.moonMesh = makeMoon();
    this.nightGroup = new THREE.Group(); this.nightGroup.add(this.milky, this.moonMesh.mesh, this.moonMesh.halo);
    this.group.add(this.nightGroup);
    this.moonDir = new THREE.Vector3(0, -1, 0); this.moonInfo = moonPhase(new Date());
    this.preset = null;
    this.night = 0;
    this.moonShift = 0; this.moonShiftValid = false; this.moonLater = false;
  }

  setShadowSize(size) {
    if (!size) { this.sun.castShadow = false; return; }
    this.sun.castShadow = true;
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    }
  }

  // A fixed preset by name.
  apply(name, scene) {
    const p = CONFIG.timeOfDay[name] ? name : 'golden';
    this.applyParams(CONFIG.timeOfDay[p], p, scene, true, true);
  }

  // Shared path for presets and the day cycle: p holds elevation/azimuth, the sky and light numbers,
  // fog colours and the continuous night factors (nightF, stars, milky, moonN, envN, cloud).
  // env: re-render the reflection cube map + PMREM (expensive); fresh: re-place the moon from scratch.
  applyParams(p, name, scene, env = true, fresh = false) {
    this.preset = p; this.presetName = name;
    const el = THREE.MathUtils.degToRad(p.elevation), az = THREE.MathUtils.degToRad(p.azimuth);
    this.sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
    // the sky model goes black as soon as the sun is ~2 deg down: stretch the twilight so the blue hour lasts to about -12 deg
    const skyEl = p.elevation >= 1 ? p.elevation : 1 - (1 - p.elevation) * 0.45;
    const sel = THREE.MathUtils.degToRad(skyEl);
    this.skySun.set(Math.sin(az) * Math.cos(sel), Math.sin(sel), -Math.cos(az) * Math.cos(sel)).normalize();
    for (const s of [this.sky, this.envSky]) {
      const u = s.material.uniforms;
      u.turbidity.value = p.turbidity; u.rayleigh.value = p.rayleigh; u.mieCoefficient.value = p.mie;
      u.mieDirectionalG.value = 0.82; u.sunPosition.value.copy(this.skySun);
      u.cloudCoverage.value = p.cloud; u.cloudDensity.value = 0.32; u.cloudScale.value = 0.00022; u.cloudElevation.value = 1.0;
    }
    const sunCol = this.sun.color.setHSL(0.09, 0.55, 0.5 + Math.min(1, Math.max(0, p.elevation) / 40) * 0.5);
    if (p.elevation < 12) sunCol.lerp(WARM, 1 - Math.max(0, p.elevation) / 12);
    this.sun.intensity = p.sun;
    this.sun.visible = p.sun > 0.01;
    this.hemi.intensity = p.hemi;
    this.night = p.nightF;
    this.stars.material.opacity = p.stars;
    this.stars.visible = this.stars.material.opacity > 0;
    this.setupNight(p, fresh);
    this.ctx.renderer.toneMappingExposure = p.exposure;
    shared.uSunDir.value.copy(this.sunDir);
    shared.uSunColor.value.copy(this.sun.color).multiplyScalar(Math.max(p.sun, (p.moon || 0) * 2) * 0.35);
    if (env) this.updateEnvironment(scene);
  }

  // Moon placed from today's phase: its elongation from the sun, rotated about the celestial pole
  // (latitude ~25 N). A moon that is not yet up when night begins is shown as it appears later tonight:
  // that extra turn of the sky (moonShift) is chosen once per night, so the moon then drifts smoothly.
  setupNight(p, fresh) {
    const nightF = p.moonN;
    const info = this.moonInfo = this.forceMoon != null ? phaseFromF(this.forceMoon) : moonPhase(new Date());
    this.milky.material.uniforms.uOpacity.value = p.milky;
    this.milky.visible = p.milky > 0.003;
    this.envMilky.material.uniforms.uOpacity.value = p.envN; this.envMilky.visible = p.envN > 0.003;
    this.envStars.material.uniforms.uOpacity.value = this.envStars.material.opacity = p.envN; this.envStars.visible = p.envN > 0.003;
    const D = THREE.MathUtils.degToRad;
    const pole = POLE.set(0, Math.sin(D(25)), -Math.cos(D(25)));
    if (fresh || p.nightF < 0.5) this.moonShiftValid = false;
    if (!this.moonShiftValid && (fresh || p.nightF >= 0.5)) {
      this.moonShiftValid = true; this.moonShift = 0; this.moonLater = false;
      const m0 = _m.copy(this.sunDir).applyAxisAngle(pole, info.elong);
      if (Math.asin(m0.y) < D(18)) {
        for (let h = 0; h < 360; h += 2) {          // let the sky turn (westward) until the moon is well up
          const r = -D(h);
          if (Math.asin(_mm.copy(m0).applyAxisAngle(pole, r).y) > D(32)) { this.moonShift = r; this.moonLater = h > 0; break; }
        }
      }
    }
    info.later = this.moonLater;
    const sun = _sun.copy(this.sunDir).applyAxisAngle(pole, this.moonShift || 0);
    const m = this.moonDir.copy(this.sunDir).applyAxisAngle(pole, info.elong).applyAxisAngle(pole, this.moonShift || 0);
    const up = m.y > 0 ? Math.min(1, m.y / 0.1) : 0;       // fades in as it clears the horizon
    const visible = nightF > 0.05 && info.illum > 0.03 && m.y > 0;
    const mm = this.moonMesh;
    mm.mesh.visible = mm.halo.visible = visible;
    // light direction on the moon: in the plane of moon and sun, at the true phase angle
    const phaseAng = Math.PI - info.elong;
    const sp = _sp.copy(sun).addScaledVector(m, -sun.dot(m)).normalize();
    const L = _L.copy(m).multiplyScalar(-Math.cos(phaseAng)).addScaledVector(sp, Math.sin(phaseAng)).normalize();
    mm.mesh.material.uniforms.uLight.value.copy(L);
    // below the bloom threshold so the phase stays readable
    mm.mesh.material.uniforms.uBright.value = (0.3 + 0.32 * THREE.MathUtils.smoothstep(nightF, 0.25, 1)) * THREE.MathUtils.smoothstep(nightF, 0, 0.25) / p.exposure;
    mm.halo.material.opacity = 0.3 * Math.pow(info.illum, 0.8) * nightF * up;
    const base = Math.max(p.moon || 0, 0.04 * Math.min(1, nightF * 4));
    this.moon.intensity = visible ? base * (0.25 + 0.75 * info.illum) * 1.6 * up : 0;
    this.moonVisible = visible;
    this.moonGlitter = (this.moonGlitter || new THREE.Color()).setRGB(0.75, 0.82, 1.0).multiplyScalar(visible ? info.illum * 0.6 * nightF * up : 0);
  }

  updateEnvironment(scene) {
    const r = this.ctx.renderer;
    this.cubeCam.update(r, this.envScene);
    if (this.envRT) this.envRT.dispose();
    this.envRT = this.pmrem.fromCubemap(this.cubeRT.texture);
    scene.environment = this.envRT.texture;
    scene.environmentIntensity = this.preset.env;
    this.envNeedsTime = 0;
    this.envSunDir = (this.envSunDir || new THREE.Vector3()).copy(this.sunDir);
    this.envNight = this.preset.nightF;
  }

  update(dt, camera, target) {
    this.sky.position.copy(camera.position);
    this.stars.position.copy(camera.position);
    this.starTime += dt;
    const su = this.stars.material.uniforms;
    su.uTime.value = this.starTime; su.uPR.value = this.ctx.renderer.getPixelRatio(); su.uOpacity.value = this.stars.material.opacity;
    this.meteors.update(dt, this);
    const t = this.sky.material.uniforms.time; t.value += dt;
    this.envSky.material.uniforms.time.value = t.value;
    // keep the shadow camera on the area being looked at (snapped to texels to avoid shimmer)
    // light direction follows the sun but never drops below ~8 deg (smooth through sunset), for stable shadows
    const s = this.sun, d = _d.copy(this.sunDir);
    if (d.y < 0.14) { const h = Math.hypot(d.x, d.z) || 1; d.set(d.x / h * 0.99, 0.14, d.z / h * 0.99).normalize(); }
    const size = s.shadow.mapSize.x || 2048;
    const span = (s.shadow.camera.right - s.shadow.camera.left) / size;
    const tx = Math.round(target.x / span) * span, tz = Math.round(target.z / span) * span;
    s.target.position.set(tx, Math.max(0, target.y * 0.5), tz);
    s.position.copy(s.target.position).addScaledVector(d, 450);
    this.moon.position.copy(target).addScaledVector(this.moonVisible ? this.moonDir : new THREE.Vector3(-0.4, 0.8, 0.3).normalize(), 600);
    this.moon.target.position.copy(target);
    this.nightGroup.position.copy(camera.position);
    const mm = this.moonMesh;
    mm.mesh.position.copy(this.moonDir).multiplyScalar(30000);
    mm.halo.position.copy(this.moonDir).multiplyScalar(29800);
  }
}

const WARM = new THREE.Color(1.0, 0.62, 0.38);
const POLE = new THREE.Vector3(), _m = new THREE.Vector3(), _mm = new THREE.Vector3(), _sun = new THREE.Vector3(), _sp = new THREE.Vector3(), _L = new THREE.Vector3(), _d = new THREE.Vector3();

function phaseFromF(f) {
  const names = ['new moon', 'waxing crescent', 'first quarter', 'waxing gibbous', 'full moon', 'waning gibbous', 'last quarter', 'waning crescent'];
  return { f, illum: (1 - Math.cos(2 * Math.PI * f)) / 2, elong: 2 * Math.PI * f, name: names[Math.round(f * 8) % 8] };
}

// Blackbody-ish star colours from hot blue-white to cool orange-red, weighted like the real sky (mostly white to orange).
const STAR_COLS = [[0.62, 0.74, 1.0, 0.07], [0.8, 0.88, 1.0, 0.14], [1.0, 1.0, 1.0, 0.2], [1.0, 0.95, 0.82, 0.22], [1.0, 0.85, 0.62, 0.2], [1.0, 0.68, 0.45, 0.12], [1.0, 0.52, 0.36, 0.05]];

function makeStars(R, n, sizeK) {
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), inten = new Float32Array(n), size = new Float32Array(n), ph = new Float32Array(n);
  const d = new THREE.Vector3(), mmin = -1.2, mmax = 6.4, k = 0.5;     // star counts rise about 3x per magnitude
  const lo = Math.pow(10, k * mmin), hi = Math.pow(10, k * mmax);
  for (let i = 0; i < n; i++) {
    // more stars along the galactic plane, densest toward the core
    for (let tries = 0; tries < 40; tries++) {
      d.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
      if (d.lengthSq() > 1 || d.lengthSq() < 0.05) continue;
      d.normalize();
      if (d.y < -0.05) continue;
      const b = d.dot(GAL_N), core = Math.pow(Math.max(d.dot(GAL_C), 0), 3);
      if (Math.random() < 0.3 + 0.7 * Math.exp(-b * b / 0.04) * (0.55 + 0.45 * core)) break;
    }
    pos[i * 3] = d.x * R; pos[i * 3 + 1] = d.y * R; pos[i * 3 + 2] = d.z * R;
    const m = Math.log10(lo + Math.random() * (hi - lo)) / k;           // apparent magnitude
    const I = 0.55 * Math.pow(1.62, 6.0 - m);                              // linear brightness: m6 barely there, m0 blazing
    inten[i] = Math.min(I, 6.0);
    size[i] = (1.5 + Math.max(0, 5.6 - m) * 0.6) * sizeK;
    let r = Math.random(), c = STAR_COLS[2];
    for (const q of STAR_COLS) { r -= q[3]; if (r <= 0) { c = q; break; } }
    const sat = 0.75 + Math.random() * 0.4;                                // keep faint ones from all looking identical
    col[i * 3] = 1 + (c[0] - 1) * sat; col[i * 3 + 1] = 1 + (c[1] - 1) * sat; col[i * 3 + 2] = 1 + (c[2] - 1) * sat;
    ph[i] = Math.random();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aInt', new THREE.BufferAttribute(inten, 1));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  g.setAttribute('aPh', new THREE.BufferAttribute(ph, 1));
  const m = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uPR: { value: 1 }, uOpacity: { value: 0 } },
    vertexShader: LOGDEPTH_V + `attribute vec3 aCol; attribute float aInt, aSize, aPh; uniform float uTime, uPR, uOpacity; varying vec3 vCol; varying float vI;
      void main() {
        vec3 d = normalize(position);
        float low = 1.0 - clamp(d.y, 0.0, 1.0);
        float ext = smoothstep(-0.03, 0.22, d.y);                           // atmospheric extinction near the horizon
        float sc = 0.16 + 0.55 * low * low;                                 // scintillation grows toward the horizon
        float tw = 1.0 + sc * (0.6 * sin(uTime * (4.0 + aPh * 5.0) + aPh * 40.0) + 0.4 * sin(uTime * (9.0 + aPh * 7.0) + aPh * 91.0));
        vCol = aCol * mix(vec3(1.0), vec3(1.0, 0.72, 0.55), low * low * 0.85);
        vI = aInt * ext * max(tw, 0.1) * uOpacity;
        gl_PointSize = max(1.0, aSize * uPR * (0.9 + 0.1 * tw));
        vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: LOGDEPTH_F + `varying vec3 vCol; varying float vI;
      void main() {
        #include <logdepthbuf_fragment>
        vec2 c = gl_PointCoord - 0.5; float r2 = dot(c, c) * 4.0;
        float a = exp(-r2 * 3.2);
        gl_FragColor = vec4(vCol * vI * a, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false
  });
  m.opacity = 0;
  const p = new THREE.Points(g, m); p.frustumCulled = false; p.renderOrder = -9;
  return p;
}

// Shooting stars: a short pool of thin streaks that cross the sky now and then
function makeMeteors() {
  const group = new THREE.Group();
  const geo = new THREE.PlaneGeometry(1, 1); geo.translate(-0.5, 0, 0);       // head at x = 0, tail toward -x
  const pool = [];
  for (let i = 0; i < 3; i++) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uA: { value: 0 } },
      vertexShader: LOGDEPTH_V + `varying vec2 vUv;
        void main() { vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
        }`,
      fragmentShader: LOGDEPTH_F + `uniform float uA; varying vec2 vUv;
        void main() {
          #include <logdepthbuf_fragment>
          float x = vUv.x;                                                    // 0 at the tail, 1 at the head
          float along = pow(x, 3.0), across = exp(-pow((vUv.y - 0.5) * 2.0, 2.0) * 7.0);
          float head = smoothstep(0.93, 1.0, x) * 1.8;
          gl_FragColor = vec4(vec3(0.85, 0.92, 1.0) * (along + head) * across * uA * 2.2, 1.0);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide
    });
    const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.renderOrder = -8; m.visible = false;
    group.add(m); pool.push({ m, t: 0, life: 0, p0: new THREE.Vector3(), tan: new THREE.Vector3(), speed: 0, len: 0 });
  }
  const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), M4 = new THREE.Matrix4();
  const R = 26000;
  function spawn(mt, dir) {
    // a point in the upper sky, and a direction along the sky (tangent), mostly downward
    const az = Math.random() * Math.PI * 2, el = 0.35 + Math.random() * 0.9;
    mt.p0.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
    const up = new THREE.Vector3(0, 1, 0), t = up.clone().addScaledVector(mt.p0, -up.dot(mt.p0)).normalize().negate();   // down the sky
    const side = new THREE.Vector3().crossVectors(mt.p0, t);
    mt.tan.copy(t).addScaledVector(side, (Math.random() - 0.5) * 1.8).normalize();
    mt.life = 0.55 + Math.random() * 0.6; mt.t = 0; mt.speed = 0.5 + Math.random() * 0.35; mt.len = 0.12 + Math.random() * 0.1;   // radians/s, radians
    mt.m.visible = true;
  }
  return {
    group,
    update(dt, sky) {
      const on = sky.night > 0.5 && sky.stars.visible && sky.nightGroup.visible;
      group.position.copy(sky.stars.position);
      if (on) { sky.meteorWait -= dt; if (sky.meteorWait <= 0) { const f = pool.find((q) => !q.m.visible); if (f) spawn(f); sky.meteorWait = 5 + Math.random() * 14; } }
      for (const q of pool) {
        if (!q.m.visible) continue;
        q.t += dt;
        if (q.t > q.life || !on) { q.m.visible = false; continue; }
        const u = q.t / q.life, ang = q.speed * q.t;
        const head = Z.copy(q.p0).multiplyScalar(Math.cos(ang)).addScaledVector(q.tan, Math.sin(ang)).normalize();
        X.copy(q.tan).multiplyScalar(Math.cos(ang)).addScaledVector(q.p0, -Math.sin(ang)).normalize();   // direction of travel at the head
        Y.crossVectors(head, X).normalize();
        M4.makeBasis(X.multiplyScalar(q.len * R), Y.multiplyScalar(q.len * R * 0.012), head.clone());
        M4.setPosition(head.multiplyScalar(R));
        q.m.matrixAutoUpdate = false; q.m.matrix.copy(M4); q.m.matrixWorldNeedsUpdate = true;
        q.m.material.uniforms.uA.value = Math.sin(Math.PI * Math.min(1, u)) * (0.7 + 0.5 * q.speed);
      }
    }
  };
}

// ---------------------------------------------------------------- moon phase
// Mean synodic month from a known new moon (2000-01-06 18:14 UTC). Accurate to about half a day.
export function moonPhase(date) {
  const days = (date.getTime() - Date.UTC(2000, 0, 6, 18, 14)) / 86400000;
  const f = ((days / 29.530588853) % 1 + 1) % 1;
  const illum = (1 - Math.cos(2 * Math.PI * f)) / 2;
  const names = ['new moon', 'waxing crescent', 'first quarter', 'waxing gibbous', 'full moon', 'waning gibbous', 'last quarter', 'waning crescent'];
  const name = names[Math.round(f * 8) % 8];
  return { f, illum, elong: 2 * Math.PI * f, name };
}

const LOGDEPTH_V = '#include <common>\n#include <logdepthbuf_pars_vertex>\n';
const LOGDEPTH_F = '#include <common>\n#include <logdepthbuf_pars_fragment>\n';

// Galactic plane: a band tilted across the sky, its bright core low in the south-west
const GAL_N = new THREE.Vector3(0.62, 0.42, -0.66).normalize();
const GAL_C = new THREE.Vector3(-0.55, 0.12, 0.83).projectOnPlane(GAL_N).normalize();

function makeMilkyWay(R = 32000, gain = 1) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uOpacity: { value: 0 }, uGain: { value: gain }, uN: { value: GAL_N }, uC: { value: GAL_C } },
    vertexShader: LOGDEPTH_V + `varying vec3 vDir;
      void main() { vDir = normalize(position); vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
      #include <logdepthbuf_vertex>
      }`,
    fragmentShader: LOGDEPTH_F + `uniform float uOpacity, uGain; uniform vec3 uN, uC; varying vec3 vDir;
      float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float noise(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z); }
      float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * noise(p); p *= 2.07; a *= 0.5; } return s; }
      void main() {
        #include <logdepthbuf_fragment>
        vec3 d = normalize(vDir);
        float b = dot(d, uN);
        float core = pow(max(dot(d, uC), 0.0), 8.0);
        float wob = (fbm(d * 3.0) - 0.5) * 0.05;                       // the band meanders a little
        float bb = b + wob;
        float width = 0.055 + core * 0.09;
        float band = exp(-bb * bb / (width * width));
        float halo = exp(-bb * bb / (width * width * 6.0)) * 0.18;     // faint wide glow
        float n = fbm(d * 9.0), n2 = fbm(d * 31.0 + 3.1), grain = noise(d * 140.0);
        float clouds = smoothstep(0.35, 0.85, n) * 0.8 + 0.2;
        float glow = band * clouds * (0.6 + core * 2.2) + halo;
        float dust = smoothstep(0.45, 0.7, fbm(d * 14.0 + 7.0)) * exp(-bb * bb / (width * width * 0.18));   // dark lanes along the plane
        glow *= 1.0 - dust * 0.85;
        glow *= 0.65 + 0.7 * pow(n2, 1.5) + 0.35 * grain;                                                  // star clouds and grain
        float horizon = smoothstep(0.03, 0.35, d.y);
        vec3 col = mix(vec3(0.72, 0.78, 0.95), vec3(0.98, 0.9, 0.78), clamp(core * 2.5, 0.0, 1.0));
        gl_FragColor = vec4(col * glow * 0.3 * uGain * horizon * uOpacity, 1.0);
      }`,
    side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(R, 64, 32), mat);
  m.frustumCulled = false; m.renderOrder = -9; m.visible = false;
  return m;
}

function makeMoon() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uLight: { value: new THREE.Vector3(0, 0, 1) }, uBright: { value: 2 } },
    vertexShader: LOGDEPTH_V + `varying vec3 vN, vP;
      void main() { vN = normalize(normal); vP = position; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
      #include <logdepthbuf_vertex>
      }`,
    fragmentShader: LOGDEPTH_F + `uniform vec3 uLight; uniform float uBright; varying vec3 vN, vP;
      float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float noise(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z); }
      void main() {
        #include <logdepthbuf_fragment>
        vec3 n = normalize(vN);
        float lit = smoothstep(-0.03, 0.08, dot(n, uLight));
        vec3 q = n * 3.0;
        float maria = smoothstep(0.45, 0.7, noise(q) * 0.6 + noise(q * 2.3) * 0.4);
        float crater = noise(n * 22.0) * 0.12;
        float albedo = 0.95 - maria * 0.38 + crater;
        vec3 col = vec3(0.98, 0.96, 0.9) * albedo * (lit + 0.012) * uBright;
        gl_FragColor = vec4(col, 1.0);
      }`,
    fog: false
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(700, 64, 32), mat);
  mesh.frustumCulled = false; mesh.renderOrder = -8; mesh.visible = false;
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTexture(), color: 0xbfd0ff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, opacity: 0 }));
  halo.scale.setScalar(9000); halo.renderOrder = -8; halo.visible = false; halo.frustumCulled = false;
  return { mesh, halo };
}

function haloTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); const gr = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,0.3)'); gr.addColorStop(0.12, 'rgba(255,255,255,0.3)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.08)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
