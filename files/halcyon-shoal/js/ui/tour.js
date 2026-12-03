// Guided drone fly-by tour: narrated scenes driven by audio/tour/script.json.
// Each segment is one scene: a smooth camera move (CatmullRom through a few keyframes, anchored to a
// fixed point or to a moving animal / vessel) plus scene actions (spawn a sighting, time of day, ...).
// Narration clips are optional: audio/tour/<id>.mp3, then .wav. Without them the caption is shown on its own.
import * as THREE from 'three';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const smooth = (x) => x * x * (3 - 2 * x);
const clamp = THREE.MathUtils.clamp;
const ZERO = V(0, 0, 0);
const MARINE_KINDS = ['whaleshark', 'whale', 'bluewhale', 'hammerheads', 'dolphins', 'flyingfish'];

// Camera move per scene. keys / looks are offsets from the anchor (a world point, or a moving object).
// Return null to skip the scene (e.g. an animal that could not be spawned).
const SCENES = {
  intro: { min: 16, build: (T) => { T.tryVessel(); return ({ keys: [V(-620, 260, 520), V(-330, 150, 330), V(-165, 92, 175)], looks: [V(-40, 20, 0), V(-30, 26, 0), V(-10, 30, 0)] }); } },
  cpp: { min: 16, build: (T) => { T.tryHeli(); return { keys: [V(95, 62, 120), V(165, 74, 25), V(115, 60, -95), V(20, 66, -125)], looks: [V(0, 32, 0), V(0, 34, 0), V(0, 34, 0), V(0, 34, 0)] }; } },
  flare: { min: 13, build: (T) => ({ anchor: () => T.ctx.field.flareTip, keys: [V(-70, -30, 55), V(-78, 2, 5), V(-60, 28, -48)], looks: [V(0, 6, 0), V(0, 12, 0), V(0, 14, 0)] }) },
  people: { min: 13, build: (T) => {
    T.tryVessel();
    const g = T.pickPeople(); if (!g) return null;
    return { anchor: g.anchor, keys: g.keys, looks: [V(0, 1.1, 0), V(0, 1.1, 0), V(0, 1.1, 0), V(0, 1.1, 0)] };
  } },
  helideck: { min: 20, build: (T) => { T.tryHeli(); return { anchor: () => T.ctx.field.helideck, keys: [V(-48, 26, 62), V(-62, 16, 6), V(-40, 20, -56), V(30, 30, -50)], looks: [V(0, 3, 0), V(0, 4, 0), V(0, 4, 0), V(0, 2, 0)] }; } },
  vessel: { min: 17, build: (T) => {
    T.tryVessel(); const v = T.ctx.vessel;
    // the ship is only worth following once it is near the platform; otherwise frame its berth and the crane
    const near = v.root.visible && Math.hypot(v.pos.x - T.station.x, v.pos.z - T.station.z) < 500;
    return { anchor: () => near ? v.pos : T.station, keys: [V(70, 24, 78), V(88, 20, 12), V(66, 26, -60), V(10, 30, -78)], looks: near ? [V(0, 6, 0), V(0, 8, 0), V(0, 8, 0), V(0, 8, 0)] : [V(0, 22, -30), V(0, 24, -30), V(0, 24, -30), V(0, 24, -30)] };
  } },
  gulls: { min: 13, build: (T) => {
    const g = T.pickGull(); if (!g) return null;
    return { anchor: () => T.gullPos(g), keys: [V(7, 5, 12), V(3, 3.5, 8), V(-3, 3.5, 7), V(-8, 5, 11)], looks: [V(0, 0.6, 0), V(0, 0.6, 0), V(0, 0.8, 0), V(0, 0.8, 0)] };
  } },
  flyingfish: { min: 15, build: (T) => {
    if (!T.spawn('flyingfish')) return null;
    // the HUD's own shot: low over the sea beside the shoal, riding along with it
    return { follow: true, keys: [ZERO], looks: [ZERO], onStart: () => T.ctx.hud.followMarine('flyingfish') };
  } },
  dolphins: { min: 14, anim: 'dolphins', maxY: -0.8, keys: [V(9, -1.6, 11), V(14, -1.3, 2), V(8, -1.6, -11), V(-3, -1.5, -14)], looks: [V(0, -1, 0), V(0, -1, 0), V(0, -1, 0), V(0, -1, 0)] },
  subsea: { min: 16, build: (T) => { T.underAt(-38, -9, 47); return { keys: [V(-38, -9, 47), V(-34, -13, 8), V(-6, -17, -30), V(24, -15, -26)], looks: [V(-20, -17, 26), V(-14, -17, 0), V(0, -16, 0), V(0, -15, 0)] }; } },
  whaleshark: { min: 15, anim: 'whaleshark', maxY: -2, keys: [V(17, 2, 17), V(24, 1, -2), V(12, -1, -20), V(-6, 1, -22)], looks: [V(0, 0, 0), V(0, 0, 0), V(0, 0, 0), V(0, 0, 0)] },
  hammerheads: { min: 13, anim: 'hammerheads', maxY: -2, keys: [V(7, 1, 7), V(9, 0, -3), V(2, 1, -11)], looks: [V(0, 0, 0), V(0, 0, 0), V(0, 0, 0)] },
  whale: { min: 13, anim: 'whale', pre: (m) => { m.sightings.whale.t = 46.5; }, keys: [V(14, 9, 18), V(22, 9, 4), V(15, 8, -14)], looks: [V(0, 1.5, 0), V(0, 1.5, 0), V(0, 1.5, 0)] },
  bluewhale: { min: 13, anim: 'bluewhale', pre: (m) => { m.sightings.bluewhale.t = 48; }, keys: [V(14, 7, 20), V(24, 8, 4), V(15, 7, -16)], looks: [V(0, 0.5, 0), V(0, 0.5, 0), V(0, 0.5, 0)] },
  wellhead: { min: 24, build: (T) => {
    const w = T.nearestWell(); if (!w) return null;
    const d = V(w.x, 0, w.z).normalize(), p = V(-d.z, 0, d.x);
    const k = (a, b, y) => V(d.x * a + p.x * b, y, d.z * a + p.z * b);
    return { anchor: () => V(w.x, 0, w.z), keys: [k(120, 60, 60), k(62, 38, 34), k(10, 62, 24), k(-30, 42, 30)], looks: [V(0, 14, 0), V(0, 15, 0), V(0, 14, 0), V(0, 12, 0)] };
  } },
  golden: { min: 16, tod: 'golden', build: (T) => {
    // wide sunset: camera on the far side of the complex from the sun, so the low sun sits behind it
    const sd = T.ctx.sky && T.ctx.sky.sunDir, h = sd ? V(sd.x, 0, sd.z) : V(0.7, 0, -0.7);
    if (h.lengthSq() < 1e-4) h.set(0.7, 0, -0.7);
    h.normalize();
    const R = 300, pt = (deg, y) => { const a = THREE.MathUtils.degToRad(deg), c = Math.cos(a), sn = Math.sin(a); return V(-45 - (h.x * c - h.z * sn) * R, y, -(h.z * c + h.x * sn) * R); };
    const ctr = V(-40, 36, 0);
    return { keys: [pt(-55, 44), pt(-22, 38), pt(12, 46), pt(40, 58)], looks: [ctr.clone().add(V(0, 8, 0)), ctr.clone().add(V(0, 12, 0)), ctr.clone().add(V(0, 12, 0)), ctr.clone().add(V(0, 8, 0))] };
  } },
  night: { min: 16, tod: 'night', build: () => ({ keys: [V(-120, 48, 110), V(-150, 66, 30), V(-120, 76, -70), V(-50, 68, -125)], looks: [V(10, 50, -10), V(20, 55, -25), V(25, 58, -30), V(30, 58, -30)] }) },
  outro: { min: 16, tod: 'restore', build: () => ({ keys: [V(190, 72, 160), V(-120, 140, 330), V(-420, 215, 440), V(-620, 260, 520)], looks: [V(0, 34, 0), V(-20, 30, 0), V(-40, 22, 0), V(-40, 20, 0)] }) }
};

export class GuidedTour {
  constructor(ctx) {
    this.ctx = ctx; this.active = false; this.segments = null; this.debugSpeed = 1;
    this.clips = new Map(); this.noAudio = false;
    // narration has its own switch (on by default), independent of the ambient sound button
    try { this.narrate = localStorage.getItem('hs.narration') !== 'off'; } catch (e) { this.narrate = true; }
    this.token = 0; this.station = V(8, 0, 91);
    this.tmp = V(0, 0, 0); this.tmp2 = V(0, 0, 0);
    this.buildDom();
    this.onEsc = (e) => { if (e.key === 'Escape' && this.active) { e.preventDefault(); this.end('escape'); } };
    this.onUser = () => { if (this.active) this.end('user'); };
    this.onLeave = () => { if (this.active) this.end('view'); };
    this.onFollow = (e) => { if (this.active && e.detail && !this.selfFollow) this.end('follow'); };
    ctx.rig.controls.addEventListener('start', this.onUser);   // drag, wheel, touch on the canvas
    ctx.renderer.domElement.addEventListener('wheel', this.onUser, { passive: true });
    ctx.rig.addEventListener('preset', this.onLeave);
    ctx.rig.addEventListener('follow', this.onFollow);
    window.addEventListener('keydown', this.onEsc);
  }

  buildDom() {
    const bar = document.createElement('div');
    bar.id = 'tour-bar'; bar.className = 'hidden';
    bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Guided tour');
    bar.innerHTML = '<div class="tour-text" aria-live="polite"></div>' +
      '<div class="tour-row"><span class="tour-prog"></span><div class="tour-track"><i></i></div>' +
      '<button class="small ghost tour-sound" type="button" title="Turn the narration on">🔇</button>' +
      '<button class="small ghost tour-end" type="button">End tour ✕</button></div>';
    document.body.appendChild(bar);
    this.bar = bar; this.textEl = bar.querySelector('.tour-text'); this.progEl = bar.querySelector('.tour-prog');
    this.fillEl = bar.querySelector('.tour-track i'); this.soundBtn = bar.querySelector('.tour-sound');
    bar.querySelector('.tour-end').addEventListener('click', () => this.end('button'));
    this.soundBtn.addEventListener('click', () => { this.narrate = !this.narrate; try { localStorage.setItem('hs.narration', this.narrate ? 'on' : 'off'); } catch (e) { /* private mode */ } if (!this.narrate) this.stopVoice(); this.syncSoundBtn(); });
  }

  syncSoundBtn() {
    const on = this.narrate;
    this.soundBtn.textContent = on ? '🔊' : '🔇';
    this.soundBtn.title = on ? 'Narration on' : 'Turn the narration on';
    this.soundBtn.classList.toggle('hidden', this.noAudio);
  }

  toggle() { if (this.active) this.end('button'); else this.start(); }

  // ------------------------------------------------------------ lifecycle
  async start(from = 0) {
    if (this.active) return;
    const c = this.ctx;
    this.active = true; this.token++;
    c.rig.dispatchEvent(new CustomEvent('tour', { detail: true }));
    this.origTod = c.state.timeOfDay;
    try { c.audio.start(); } catch (e) { /* audio is optional */ }   // runs inside the user's tap: unlocks iOS audio
    this.unlockAudio();
    this.tryVessel();   // bring the supply ship in early so it is alongside for its scene
    if (c.rig.scene !== 'field') c.rig.go('overview', 0.01);
    c.rig.stopFollow(); c.rig.flight = null;
    if (!this.segments) {
      try {
        const j = await (await fetch('audio/tour/script.json', { cache: 'no-cache' })).json();
        this.segments = j.segments || []; this.available = Array.isArray(j.available) ? new Set(j.available) : null;
      } catch (e) { this.segments = []; }
      if (!this.active) return;
    }
    if (!this.segments.length) { this.end('error'); return; }
    // the tour is a daytime flight until the golden hour; night and dusk are visited on the way
    if (this.origTod !== 'midday') c.setTimeOfDay('midday');   // start in daylight; golden hour and night come later
    this.hadCinema = document.body.classList.contains('cinema');
    c.hud.setCinema(true);   // only the caption bar shows
    this.bar.classList.remove('hidden', 'out'); document.body.classList.add('touring');
    this.syncSoundBtn();
    this.begin(from);
  }

  end(reason) {
    if (!this.active) return;
    const c = this.ctx;
    this.active = false; this.token++;
    this.stopVoice(); this.duck(false);
    this.bar.classList.add('hidden'); document.body.classList.remove('touring');
    c.rig.stopFollow(); c.rig.flight = null;
    c.hud.setCinema(!!this.hadCinema);
    if (c.state.timeOfDay !== this.origTod) c.setTimeOfDay(this.origTod);
    c.rig.controls.target.copy(this.look || c.rig.controls.target);   // camera stays where it is
    c.rig.dispatchEvent(new CustomEvent('tour', { detail: false }));
    this.scene = null;
  }

  // ------------------------------------------------------------ segments
  async begin(i) {
    const tok = ++this.token;
    if (!this.active) return;
    if (i >= this.segments.length) { this.end('done'); return; }
    const seg = this.segments[i], spec = SCENES[seg.scene];
    this.idx = i; this.stopVoice();
    // scene actions and camera plan
    let plan = null;
    this.ctx.rig.stopFollow();
    if (spec) {
      if (spec.tod === 'restore') this.setTod(this.origTod);
      else if (spec.tod) this.setTod(spec.tod);
      if (spec.anim) { plan = this.spawn(spec.anim) ? { anchor: () => this.pos(this.ctx.marine.target(spec.anim)), keys: spec.keys, looks: spec.looks, maxY: spec.maxY } : null; }
      else plan = spec.build(this);
      if (plan && spec.maxY !== undefined) plan.maxY = spec.maxY;
      if (plan && spec.pre) spec.pre(this.ctx.marine);
    }
    if (!plan) { this.begin(i + 1); return; }   // nothing to show here: carry on
    // narration
    const clip = await this.loadClip(seg.id, tok);
    if (tok !== this.token || !this.active) return;
    const words = seg.text.split(/\s+/).length;
    const audioDur = clip ? clip.duration + 1.2 : 0;
    const dur = Math.max(spec.min, clip ? audioDur : words / 2.6 + 1.5);
    if (this.segments[i + 1]) this.loadClip(this.segments[i + 1].id, tok);   // preload the next
    this.scene = { plan, dur, t: 0, curve: null, lcurve: null, startPos: this.ctx.camera.position.clone(), startLook: this.ctx.rig.controls.target.clone() };
    const keys = plan.keys, looks = plan.looks;
    this.scene.curve = new THREE.CatmullRomCurve3(keys.length > 1 ? keys : [keys[0], keys[0].clone().add(V(0.01, 0, 0))], false, 'centripetal');
    this.scene.lcurve = new THREE.CatmullRomCurve3(looks.length > 1 ? looks : [looks[0], looks[0].clone().add(V(0.01, 0, 0))], false, 'centripetal');
    const a = plan.anchor ? plan.anchor() : ZERO;
    const first = a.clone().add(keys[0]);
    this.scene.blend = clamp(first.distanceTo(this.scene.startPos) / 70, 2.5, 9);
    this.scene.blend = Math.min(this.scene.blend, dur * 0.65);
    this.scene.far = first.distanceTo(this.scene.startPos);
    this.textEl.textContent = seg.text;
    this.progEl.textContent = `${i + 1} / ${this.segments.length}`;
    this.fillEl.style.width = '0%';
    this.bar.classList.remove('out');
    if (plan.onStart) { this.selfFollow = true; plan.onStart(); this.selfFollow = false; }
    if (clip) this.speak(clip);
    this.syncSoundBtn();
  }

  setTod(name) { if (this.ctx.state.timeOfDay !== name) this.ctx.setTimeOfDay(name); }

  // ------------------------------------------------------------ per frame (called before rig.update)
  update(dt) {
    if (!this.active || !this.scene) return;
    const c = this.ctx, s = this.scene, p = s.plan;
    dt *= this.debugSpeed;
    s.t += dt;
    const t = clamp(s.t / s.dur, 0, 1);
    const u = THREE.MathUtils.lerp(t, smooth(t), 0.45);   // gentle ease: the drone never quite stops between scenes
    const a = p.anchor ? p.anchor() : ZERO;
    const pos = this.tmp.copy(s.curve.getPoint(u)).add(a);
    const look = this.tmp2.copy(s.lcurve.getPoint(u)).add(a);
    if (p.maxY !== undefined) pos.y = Math.min(pos.y, p.maxY);
    // glide in from wherever the camera was
    if (p.follow) { c.rig.flight = null; this.look = this.look || V(0, 0, 0); this.look.copy(c.rig.controls.target); this.fillEl.style.width = (t * 100).toFixed(1) + '%'; if (s.t >= s.dur) { this.scene = null; this.begin(this.idx + 1); } return; }
    const w = smooth(clamp(s.t / s.blend, 0, 1));
    const wl = smooth(clamp(s.t / (s.blend * 0.4), 0, 1));   // the lens turns to the subject first
    if (w < 1) {
      pos.lerpVectors(s.startPos, pos, w);
      if (s.far > 300 && s.startPos.y > 2 && pos.y > 2) pos.y += Math.sin(Math.PI * w) * s.far * 0.1;   // rise over a long hop
    }
    if (wl < 1) look.lerpVectors(s.startLook, look, wl);
    c.rig.flight = null;
    c.camera.position.copy(pos); c.rig.controls.target.copy(look);
    this.look = this.look || V(0, 0, 0); this.look.copy(look);
    this.fillEl.style.width = (t * 100).toFixed(1) + '%';
    if (s.t >= s.dur) { this.scene = null; this.begin(this.idx + 1); }
  }

  // ------------------------------------------------------------ helpers for scenes
  pos(obj) { return obj ? obj.getWorldPosition(new THREE.Vector3()) : ZERO; }
  spawn(kind) {
    const m = this.ctx.marine, fn = { whaleshark: 'spawnWhaleShark', whale: 'spawnWhale', bluewhale: 'spawnBlueWhale', hammerheads: 'spawnHammerheads', dolphins: 'spawnDolphins', flyingfish: 'spawnFlyingFish' }[kind];
    if (m[fn]) m[fn]();
    return !!(m.sightings && m.sightings[kind]);
  }
  tryHeli() { const h = this.ctx.heli; if (h && h.state === 'IDLE' && this.ctx.sky.presetName !== 'night') h.trigger(); }
  tryVessel() { const v = this.ctx.vessel; if (v && (v.state === 'IDLE' || v.state === 'INBOUND') && v.arriveNow) v.arriveNow(); }
  underAt() { /* the blend carries the camera through the surface */ }
  nearestWell() { const w = this.ctx.field.wellheads || []; return w.length ? w.slice().sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))[0] : null; }
  gullPos(g) { const v = g.pos.clone(); return g.host ? v.applyMatrix4(g.host.matrixWorld) : v; }
  pickGull() {
    const list = (this.ctx.marine.perched || []).filter((g) => { const p = this.gullPos(g); return p.y > 6; });
    if (!list.length) return null;
    // the perched gull nearest the middle of the platforms (the camera passes over decks and rails)
    const mid = V(-45, 25, 0);
    const top = list.filter((g) => { const p = this.gullPos(g); return p.x < -26 && p.x > -80 && p.y > 33 && Math.abs(p.z - 6) < 9; });   // gulls on top of the bridge are in the open
    if (top.length) return top[0];
    return list.sort((a, b) => this.gullPos(a).distanceToSquared(mid) - this.gullPos(b).distanceToSquared(mid))[0];
  }

  // a group of crew with a camera path 12-20 m away, outside every collision box
  pickPeople() {
    const P = this.ctx.people; if (!P || !P.persons) return null;
    const live = P.persons.filter((p) => p.on !== false && p.c && !(p.x < -28 && p.x > -80 && Math.abs(p.z - 6) < 9));   // the bridge is a thin target: pick decks
    if (!live.length) return null;
    const boxes = this.ctx.colliders || [], q = V(0, 0, 0);
    const free = (x, y, z) => !boxes.some((b) => b.containsPoint(q.set(x, y, z)));
    let best = null, bs = -1;
    for (const p of live) {
      let n = 0; for (const o of live) if (Math.abs(o.y - p.y) < 3 && Math.hypot(o.x - p.x, o.z - p.z) < 10) n++;
      let ok = 0; for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; if (free(p.x + Math.cos(a) * 15, p.y + 5, p.z + Math.sin(a) * 15)) ok++; }
      const score = n * 4 + ok * 1.5;
      if (ok >= 2 && score > bs) { bs = score; best = p; }
    }
    best = best || live[0];
    const fr = []; for (let k = 0; k < 16; k++) { const a = k * Math.PI / 8; if (free(best.x + Math.cos(a) * 15, best.y + 5, best.z + Math.sin(a) * 15)) fr.push(a); }
    const a0 = fr.length ? fr[Math.floor(fr.length / 2)] : 0;
    const key = (da, r, y) => V(Math.cos(a0 + da) * r, y, Math.sin(a0 + da) * r);
    const pos = V(0, 0, 0);
    return { anchor: () => pos.set(best.c.obj.position.x, best.c.obj.position.y, best.c.obj.position.z), keys: [key(-0.5, 18, 6), key(-0.15, 15, 5), key(0.2, 13, 4.5), key(0.55, 14, 5)] };
  }

  // ------------------------------------------------------------ narration
  unlockAudio() {
    const a = this.ctx.audio;
    if (!a.started) a.start();   // creates the AudioContext synchronously inside this tap
    const ac = a.listener && a.listener.context;
    if (!ac) return;
    this.ac = ac;
    try { ac.resume(); const b = ac.createBuffer(1, 1, 22050), s = ac.createBufferSource(); s.buffer = b; s.connect(ac.destination); s.start(0); } catch (e) { /* ignore */ }
    if (!this.voiceGain) { this.voiceGain = ac.createGain(); this.voiceGain.connect(ac.destination); }
  }

  loadClip(id, tok) {
    if (this.noAudio || !this.ac) return Promise.resolve(null);
    if (this.available && !this.available.has(id)) return Promise.resolve(null);
    if (this.clips.has(id)) return this.clips.get(id);
    const pr = (async () => {
      for (const ext of ['mp3', 'wav']) {
        try {
          const res = await fetch(`audio/tour/${id}.${ext}`);
          if (!res.ok) continue;
          const buf = await this.ac.decodeAudioData(await res.arrayBuffer());
          return buf;
        } catch (e) { /* try the next format */ }
      }
      if (id === this.segments[0].id) { this.noAudio = true; this.syncSoundBtn(); }   // no narration pack installed: stop probing
      return null;
    })();
    this.clips.set(id, pr);
    return pr;
  }

  speak(buf) {
    if (!this.ac || !this.narrate) return;   // narration off: captions only
    try {
      this.ac.resume();
      const src = this.ac.createBufferSource(); src.buffer = buf;
      this.voiceGain.gain.value = 1; src.connect(this.voiceGain);
      src.onended = () => { if (this.voice === src) { this.voice = null; this.duck(false); } };
      src.start(this.ac.currentTime + 0.25); this.voice = src; this.duck(true);
    } catch (e) { /* ignore */ }
  }
  stopVoice() { if (this.voice) { const v = this.voice; this.voice = null; try { v.onended = null; v.stop(); } catch (e) { /* already stopped */ } } this.duck(false); }
  duck(on) {   // lower the ambience under the narrator
    const a = this.ctx.audio; if (!a.listener) return;
    const g = a.listener.gain.gain, now = a.listener.context.currentTime, full = a.enabled ? a.volume : 0;
    g.cancelScheduledValues(now); g.setTargetAtTime(on ? full * 0.35 : full, now, 0.4);
  }
}
