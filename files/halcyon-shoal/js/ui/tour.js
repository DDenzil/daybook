// Guided drone fly-by tour: narrated scenes driven by audio/tour/script.json.
// Each segment is one scene: a smooth camera move (CatmullRom through a few keyframes, anchored to a
// fixed point or to a moving animal / vessel) plus scene actions (spawn a sighting, time of day, ...).
// Narration clips are optional: audio/tour/<id>.mp3, then .wav. Without them the caption is shown on its own.
import * as THREE from 'three';
import { FS } from './fullscreen.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const smooth = (x) => x * x * (3 - 2 * x);
const clamp = THREE.MathUtils.clamp;
const ZERO = V(0, 0, 0);
const MARINE_KINDS = ['whaleshark', 'whale', 'bluewhale', 'hammerheads', 'dolphins', 'flyingfish', 'manta'];

// Camera move per scene. keys / looks are offsets from the anchor (a world point, or a moving object).
// Return null to skip the scene (e.g. an animal that could not be spawned).
const SCENES = {
  intro: { min: 16, build: () => ({ keys: [V(-620, 260, 520), V(-330, 150, 330), V(-165, 92, 175)], looks: [V(-40, 20, 0), V(-30, 26, 0), V(-10, 30, 0)] }) },
  cpp: { min: 16, build: () => ({ keys: [V(95, 62, 120), V(165, 74, 25), V(115, 60, -95), V(20, 66, -125)], looks: [V(0, 32, 0), V(0, 34, 0), V(0, 34, 0), V(0, 34, 0)] }) },
  flare: { min: 13, build: (T) => ({ anchor: () => T.ctx.field.flareTip, keys: [V(-70, -30, 55), V(-78, 2, 5), V(-60, 28, -48)], looks: [V(0, 6, 0), V(0, 12, 0), V(0, 14, 0)] }) },
  people: { min: 13, build: (T) => {
    const g = T.pickPeople(); if (!g) return null;
    return { anchor: g.anchor, keys: g.keys, looks: [V(0, 1.1, 0), V(0, 1.1, 0), V(0, 1.1, 0), V(0, 1.1, 0)] };
  } },
  // The crew-change helicopter is started here, 140 m out on final approach, so it is seen coming in, hovering, landing and
  // settling to ground idle. The scene lasts until the rotors are at idle and the door starts to open (state driven, not clock driven).
  helideck: { min: 36, build: (T) => {
    const c = T.ctx, h = c.heli, d = c.field.helideck;
    T.heliPrime(140);
    const w = c.wind ? c.wind.dir : 0, f = V(Math.sin(w), 0, -Math.cos(w)), p = V(-f.z, 0, f.x);   // f: the side the helicopter arrives from
    const k = (a, b, y) => V(f.x * a + p.x * b, y, f.z * a + p.z * b);
    const W = (x, y, z) => V(x - d.x, y - d.y, z - d.z);   // a world point as an offset from the helideck anchor
    const o = V(0, 0, 0);
    // Follows the narration (about 14 s): "A bridge links the process platform to the living quarters" (0-6 s) = a dolly along the
    // bridge from the CPP end, seen broadside from the south; "home to the crew" (6-8.5 s) = the accommodation block, windows and
    // stairs; "On top sits the helideck" (8.5-11 s) = a rise over the block to the helideck; "a crew-change flight is coming in to
    // land" = the lens turns to the helicopter and follows the landing (state driven, below).
    return { anchor: () => d, times: [0, 4.5, 8, 11.5, 17, 24, 31, 38], blendMax: 4.5,
      keys: [W(-21, 43, 60), W(-46, 40, 52), W(-60, 41, 42), W(-72, 74, 40), k(60, 38, 22), k(30, 40, 15), k(2, 34, 12), k(-26, 30, 14)],
      looks: [W(-50, 31, 6), W(-62, 32, 6), W(-93, 33, 6), W(-100, 47, 6), V(0, 8, 0), V(0, 6, 0), V(0, 4, 0), V(0, 3, 0)],
      lookFn: () => (h && h.root.visible && h.state !== 'OUTBOUND') ? o.copy(h.pos).add(V(0, 2.2, 0)) : null, lookFnT: [11.5, 15.5],
      until: () => !h || h.state === 'IDLE' || h.state === 'OUTBOUND' || (h.state === 'ONDECK' && h.phase !== 'spooldown') || h.state === 'LIFTOFF', cap: 30 };
  } },
  // The cabin door seen from the side: the camera stands 14-18 m out on the door side, a little above deck level, so the idling
  // rotor, the sliding door and the crew walking between the door and the helideck stairs are all in frame. It is anchored to the
  // helicopter (not the deck), so even if the scene begins while it is still settling the lens never ends up under the belly.
  crewchange: { min: 15, build: (T) => {
    const c = T.ctx, h = c.heli;
    T.vesselPrime();   // the supply ship starts its run in now, so it is alongside when its scene comes
    if (!h || (h.state !== 'ONDECK' && h.state !== 'LANDING')) return null;
    const Y = V(0, 1, 0), yaw = h.landYaw !== undefined ? h.landYaw : h.yaw;
    const toW = (x, y, z) => { const v = V(x, 0, z).applyAxisAngle(Y, yaw); v.y = y; return v; };   // helicopter frame: +x door side, -z nose
    return { anchor: () => h.pos, keys: [toW(17, 4.2, -11), toW(16, 4.0, -5), toW(15, 4.0, 2), toW(14.5, 4.2, 9)], looks: [toW(1.8, 3.0, -3), toW(2.4, 2.4, 0), toW(3.4, 2.0, 3), toW(4.0, 1.8, 6)],
      until: () => h.state !== 'ONDECK' || (h.phase === 'pax' && h.pt > 7), cap: 30 };
  } },
  vessel: { min: 17, build: (T) => {
    T.vesselPrime(); const v = T.ctx.vessel;
    return { anchor: () => v.root.visible ? v.pos : T.station, keys: [V(70, 24, 78), V(88, 20, 12), V(66, 26, -60), V(10, 30, -78)], looks: [V(0, 6, 0), V(0, 8, 0), V(0, 8, 0), V(0, 8, 0)],
      tick: (dt) => T.craneBoost(dt), until: () => v.state !== 'APPROACH', cap: 40 };
  } },
  // The platform crane mid-lift: the camera rides (smoothed) with the hook until a load is on it.
  cranelift: { min: 22, build: (T) => {
    const c = T.ctx, v = c.vessel; T.vesselPrime();
    c.field.hookWorld(T.hookS);
    const LAY = V(9, 37, 19), mix = V(0, 0, 0);   // the laydown area on the CPP main deck, where the deck crew receive the loads
    // 0-7 s "the crane swings containers and pipe from the ship onto the platform": the camera rides with the hook, looking down on
    // the ship's deck and the load; 7-11 s "watched over by the deck crew below": it rises beside the ship to deck height and
    // looks along the laydown area, where the crew stand, with the boom and the load in view.
    return { times: [0, 3.5, 7, 11.5], anchor: () => {
        c.field.hookWorld(T.tmp3); T.hookS.lerp(T.tmp3, 0.05);
        mix.copy(T.hookS).multiplyScalar(0.6).addScaledVector(v.root.visible ? v.pos : T.station, 0.4);
        const k = smooth(clamp((((T.scene && T.scene.t) || 0) - 4.5) / 5, 0, 1));
        return T.tmp4.copy(mix).lerp(LAY, k);
      }, keys: [V(52, 10, 52), V(58, 14, 14), V(48, 12, -26), V(-26, 9, 62)], looks: [V(0, -6, 0), V(0, -6, 0), V(0, -4, 0), V(0, 1.5, 0)],
      tick: (dt) => T.craneBoost(dt), until: (s) => (v.state !== 'ALONGSIDE' && v.state !== 'APPROACH') || (v.state === 'ALONGSIDE' && v.ops.done) || (!!v.ops.load && s.t > 10), cap: 50 };
  } },
  gulls: { min: 13, build: (T) => {
    const g = T.pickGull(); if (!g) return null;
    return { anchor: () => T.gullPos(g), keys: [V(7, 5, 12), V(3, 3.5, 8), V(-3, 3.5, 7), V(-8, 5, 11)], looks: [V(0, 0.6, 0), V(0, 0.6, 0), V(0, 0.8, 0), V(0, 0.8, 0)] };
  } },
  flyingfish: { min: 15, build: (T) => {
    if (!T.spawn('flyingfish')) return null;
    // the shoal launches within about a second of the cut, so fish are already in the air close to the lens
    const m = T.ctx.marine;
    for (const f of m.ff || []) if (f.age < 0) f.age = Math.max(f.age * 0.22, -1.1);
    // the HUD's own shot: low over the sea beside the shoal, riding along with it
    return { follow: true, keys: [ZERO], looks: [ZERO], onStart: () => T.ctx.hud.followMarine('flyingfish') };
  } },
  // dolphins and the blue whale use the HUD's own follow shot (it tracks them underwater, then out of the water as they leap / surface)
  dolphins: { min: 16, build: (T) => {
    if (!T.spawn('dolphins')) return null;
    return { follow: true, keys: [ZERO], looks: [ZERO], onStart: () => T.ctx.hud.followMarine('dolphins') };
  } },
  subsea: { min: 16, build: (T) => {
    // low down beside a jacket leg, near its base, circling it
    const legs = T.ctx.field.cppLegs || [[-19.8, 28.8]];
    const leg = legs.slice().sort((a, b) => (a[0] - b[0]) || (b[1] - a[1]))[0];
    T.underAt();
    // the jacket seen whole, then the coral, sponges, urchins, starfish and crabs on the seabed round the footing, then up the leg through the fish schools
    // (the camera stays on the outside, south of the leg row, so it never meets a brace)
    return { anchor: () => V(leg[0], -44, leg[1]), keys: [V(-26, 22, 24), V(-14, 6, 15), V(-5, 3, 11.5), V(7, 12, 13)], looks: [V(0, 14, 0), V(0, 3, 0), V(0, 2.8, 0), V(-2, 15, -3)] };
  } },
  whaleshark: { min: 15, anim: 'whaleshark', maxY: -2, keys: [V(17, 2, 17), V(24, 1, -2), V(12, -1, -20), V(-6, 1, -22)], looks: [V(0, 0, 0), V(0, 0, 0), V(0, 0, 0), V(0, 0, 0)] },
  hammerheads: { min: 13, anim: 'hammerheads', maxY: -2, keys: [V(7, 1, 7), V(9, 0, -3), V(2, 1, -11)], looks: [V(0, 0, 0), V(0, 0, 0), V(0, 0, 0)] },
  whale: { min: 13, anim: 'whale', pre: (m) => { m.sightings.whale.t = 46.5; }, keys: [V(14, 9, 18), V(22, 9, 4), V(15, 8, -14)], looks: [V(0, 1.5, 0), V(0, 1.5, 0), V(0, 1.5, 0)] },
  bluewhale: { min: 15, build: (T) => {
    if (!T.spawn('bluewhale')) return null;
    T.ctx.marine.sightings.bluewhale.t = 48;
    return { follow: true, keys: [ZERO], looks: [ZERO], onStart: () => T.ctx.hud.followMarine('bluewhale') };
  } },
  wellhead: { min: 24, build: (T) => {
    const w = T.nearestWell(); if (!w) return null;
    const d = V(w.x, 0, w.z).normalize(), p = V(-d.z, 0, d.x);
    const k = (a, b, y) => V(d.x * a + p.x * b, y, d.z * a + p.z * b);
    return { anchor: () => V(w.x, 0, w.z), keys: [k(120, 60, 60), k(62, 38, 34), k(10, 62, 24), k(-30, 42, 30)], looks: [V(0, 14, 0), V(0, 15, 0), V(0, 14, 0), V(0, 12, 0)] };
  } },
  golden: { min: 16, tod: 'golden', build: (T) => {
    // wide sunset: the camera looks across the complex with the low sun well off to one side (out of frame, 40-80 degrees
    // from the view axis), so the platforms are warmly side-lit against a glowing sea instead of washed out by the disc
    const sd = T.ctx.sky && T.ctx.sky.sunDir, h = sd ? V(sd.x, 0, sd.z) : V(0.7, 0, -0.7);
    if (h.lengthSq() < 1e-4) h.set(0.7, 0, -0.7);
    h.normalize();
    const R = 300, pt = (deg, y) => { const a = THREE.MathUtils.degToRad(deg), c = Math.cos(a), sn = Math.sin(a); return V(-45 - (h.x * c - h.z * sn) * R, y, -(h.z * c + h.x * sn) * R); };
    const ctr = V(-40, 34, 0);
    return { keys: [pt(40, 42), pt(52, 40), pt(64, 44), pt(78, 50)], looks: [ctr.clone().add(V(0, 8, 0)), ctr.clone().add(V(0, 12, 0)), ctr.clone().add(V(0, 12, 0)), ctr.clone().add(V(0, 8, 0))] };
  } },
  // Night: a wide lens from the north looks up over the lit platforms at the Milky Way and the stars (the galactic core stands
  // high in the south), then tilts down to the lights.
  night: { min: 18, tod: 'night', build: () => ({ fov: 74,
    keys: [V(-70, 34, -165), V(-55, 38, -150), V(-30, 44, -130), V(-5, 50, -112)],
    looks: [V(-45, 175, 95), V(-42, 120, 40), V(-38, 62, 6), V(-35, 40, 0)] }) },
  // Close along the east deck edge of the production platform, outside the camera collision box: rows of tube lights under the
  // deck above and along the walkway, 10-18 m away.
  lights: { min: 14, tod: 'night', build: () => ({ fov: 62, keys: [V(29, 43.4, -27), V(28, 43.2, -24), V(28, 43.2, -21), V(28.5, 43.3, -18)], looks: [V(17, 42.5, -10), V(17, 42.5, -6), V(17, 42.5, -2), V(17, 42.5, 2)] }) },
  outro: { min: 16, tod: 'restore', build: () => ({ keys: [V(190, 72, 160), V(-120, 140, 330), V(-420, 215, 440), V(-620, 260, 520)], looks: [V(0, 34, 0), V(-20, 30, 0), V(-40, 22, 0), V(-40, 20, 0)] }) }
};

export class GuidedTour {
  constructor(ctx) {
    this.ctx = ctx; this.active = false; this.segments = null; this.debugSpeed = 1;
    this.clips = new Map(); this.noAudio = false; this.dead = new Set();
    this.voices = [{ id: 'charon', label: 'English · Charon', lang: 'en' }];
    try { this.voiceId = localStorage.getItem('hs.voice') || 'charon'; } catch (e) { this.voiceId = 'charon'; }
    this.savedVoice = this.voiceId;   // the full voice list arrives with script.json; don't lose the saved choice before then
    this.hookS = V(0, 40, -60); this.tmp3 = V(0, 0, 0); this.tmp4 = V(0, 0, 0); this.baseFov = null;
    // narration has its own switch (on by default), independent of the ambient sound button
    try { this.narrate = localStorage.getItem('hs.narration') !== 'off'; } catch (e) { this.narrate = true; }
    // captions have their own switch (on by default); narration audio is not affected by it
    try { this.captions = localStorage.getItem('hs.captions') !== 'off'; } catch (e) { this.captions = true; }
    this.token = 0; this.previewTok = 0; this.station = V(8, 0, 91);
    this.tmp = V(0, 0, 0); this.tmp2 = V(0, 0, 0);
    this.buildDom();
    this.onEsc = (e) => {
      if (!this.active) return;
      if (e.key === 'Escape') { e.preventDefault(); this.end('escape'); return; }
      if ((e.key === 'c' || e.key === 'C') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
        const t = e.target, tag = t && t.tagName;
        if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || (t && t.isContentEditable)) return;
        e.preventDefault(); this.setCaptions(!this.captions);
      }
    };
    this.onUser = () => { if (this.active) this.end('user'); };
    this.onLeave = () => { if (this.active) this.end('view'); };
    // a follow shot started by the tour (or re-targeted by the HUD while the scene runs) is not the viewer taking over
    this.onFollow = (e) => { if (this.active && e.detail && !this.selfFollow && !(this.scene && this.scene.plan.follow)) this.end('follow'); };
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
      '<select class="tour-voice" aria-label="Narrator voice and language" title="Narrator"></select>' +
      '<button class="small ghost tour-cc" type="button" aria-pressed="true" aria-label="Captions" title="Captions on/off (C)"><span aria-hidden="true">CC</span></button>' +
      '<button class="small ghost tour-fs" type="button" aria-pressed="false" aria-label="Full screen"></button>' +
      '<button class="small ghost tour-sound" type="button" title="Turn the narration on">🔇</button>' +
      '<button class="small ghost tour-end" type="button">End tour ✕</button></div>' +
      // compact phone UI (shown by CSS on small screens): a thin overall-progress strip plus two round buttons
      '<div class="tour-strip" aria-hidden="true"><i></i></div>' +
      '<div class="tour-fab"><button class="tour-x" type="button" aria-label="End tour" title="End tour (Esc)"><span aria-hidden="true">✕</span></button>' +
      '<button class="tour-cc2" type="button" aria-pressed="true" aria-label="Captions on" title="Captions (C)"><span aria-hidden="true">CC</span></button></div>';
    document.body.appendChild(bar);
    this.bar = bar; this.textEl = bar.querySelector('.tour-text'); this.progEl = bar.querySelector('.tour-prog');
    this.fillEl = bar.querySelector('.tour-track i'); this.soundBtn = bar.querySelector('.tour-sound');
    bar.querySelector('.tour-end').addEventListener('click', () => this.end('button'));
    this.ccBtn = bar.querySelector('.tour-cc'); this.cc2Btn = bar.querySelector('.tour-cc2'); this.stripEl = bar.querySelector('.tour-strip i');
    bar.querySelector('.tour-x').addEventListener('click', () => this.end('button'));
    this.cc2Btn.addEventListener('click', () => this.setCaptions(!this.captions));
    this.ccBtn.addEventListener('click', () => this.setCaptions(!this.captions));
    FS.bind(bar.querySelector('.tour-fs'));
    this.syncCaptions();
    this.voiceSel = bar.querySelector('.tour-voice'); this.fillVoices();
    this.voiceSel.addEventListener('change', () => this.setVoice(this.voiceSel.value));
    this.soundBtn.addEventListener('click', () => { this.narrate = !this.narrate; try { localStorage.setItem('hs.narration', this.narrate ? 'on' : 'off'); } catch (e) { /* private mode */ } if (!this.narrate) this.stopVoice(); this.syncSoundBtn(); });
  }

  // Captions on/off: remembered, instant, and independent of the narration audio. The caption text is always kept
  // up to date underneath, so turning them on shows the current line at once.
  setCaptions(on) {
    this.captions = !!on;
    try { localStorage.setItem('hs.captions', this.captions ? 'on' : 'off'); } catch (e) { /* private mode */ }
    this.syncCaptions();
  }
  syncCaptions() {
    const on = this.captions;
    this.bar.classList.toggle('cc-off', !on);
    this.ccBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    this.ccBtn.title = on ? 'Captions on (C)' : 'Captions off (C)';
    this.ccBtn.setAttribute('aria-label', on ? 'Captions on' : 'Captions off');
    this.ccBtn.classList.toggle('on', on);
    this.cc2Btn.setAttribute('aria-pressed', on ? 'true' : 'false'); this.cc2Btn.setAttribute('aria-label', on ? 'Captions on' : 'Captions off'); this.cc2Btn.classList.toggle('on', on);
    if (this.dlg) { const b = this.dlg.querySelector('.ts-cc-box'); if (b) b.checked = on; }
  }

  get voice_() { return this.voices.find((v) => v.id === this.voiceId) || this.voices[0]; }

  fillVoices() {
    const sel = this.voiceSel; sel.textContent = '';
    if (this.voices.some((v) => v.id === this.savedVoice)) this.voiceId = this.savedVoice;
    if (!this.voices.some((v) => v.id === this.voiceId)) this.voiceId = this.voices[0].id;
    const groups = [['English', this.voices.filter((v) => v.lang === 'en')], ['Other languages', this.voices.filter((v) => v.lang !== 'en')]];
    for (const [name, list] of groups) {
      if (!list.length) continue;
      const host = groups[1][1].length ? Object.assign(document.createElement('optgroup'), { label: name }) : sel;
      for (const v of list) { const o = document.createElement('option'); o.value = v.id; o.textContent = v.label; o.lang = v.lang; host.appendChild(o); }
      if (host !== sel) sel.appendChild(host);
    }
    sel.value = this.voiceId;
  }

  // Changing voice: remembered; the caption language switches at once and the current line restarts if it still fits.
  async setVoice(id) {
    if (!this.voices.some((v) => v.id === id)) return;
    this.voiceId = id; this.savedVoice = id; this.voiceSel.value = id;
    try { localStorage.setItem('hs.voice', id); } catch (e) { /* private mode */ }
    if (!this.active || !this.scene || !this.segments) return;
    const seg = this.segments[this.idx], tok = this.token, s = this.scene;
    this.showCaption(seg);
    this.stopVoice();
    if (seg.silent) return;
    const clip = await this.loadClip(seg.id);
    if (tok !== this.token || !this.active || this.scene !== s) return;
    this.syncSoundBtn();
    if (clip) { s.voiceEnd = Math.max(s.voiceEnd || 0, s.t + clip.duration + 1.2); this.speak(clip); }
  }

  showCaption(seg) {
    const v = this.voice_, t = this.textEl;
    t.textContent = seg.silent ? '' : ((v.lang !== 'en' && seg.i18n && seg.i18n[v.lang]) || seg.text);
    this.bar.classList.toggle('silent', !!seg.silent);
    t.lang = v.lang; t.dir = v.dir === 'rtl' ? 'rtl' : 'ltr'; t.classList.toggle('rtl', v.dir === 'rtl');
  }

  syncSoundBtn() {
    const on = this.narrate;
    this.soundBtn.textContent = on ? '🔊' : '🔇';
    this.soundBtn.title = on ? 'Narration on' : 'Turn the narration on';
    this.soundBtn.classList.toggle('hidden', this.dead.has(this.voiceId) && this.dead.has('charon'));
  }

  // The Tour button: stops a running tour at once, otherwise opens the start dialog (voice choice).
  toggle() { if (this.active) this.end('button'); else if (this.dlg && !this.dlg.classList.contains('hidden')) this.closeDialog(); else this.openDialog(); }

  // script.json (segments + narrator list) is fetched once, by the dialog or by start()
  loadScript() {
    if (this.segments) return Promise.resolve();
    if (!this.scriptP) this.scriptP = (async () => {
      try {
        const j = await (await fetch('audio/tour/script.json', { cache: 'no-cache' })).json();
        this.segments = j.segments || []; this.available = Array.isArray(j.available) ? new Set(j.available) : null;
        if (Array.isArray(j.voices) && j.voices.length) { this.voices = j.voices.map((v) => ({ id: v.id, label: v.label || v.id, lang: v.lang || 'en', dir: v.dir })); this.fillVoices(); }
      } catch (e) { this.segments = []; }
    })();
    return this.scriptP;
  }

  // rough running time: every scene lasts at least its minimum or its narration, whichever is longer
  estimateMinutes() {
    let sec = 0;
    for (const g of this.segments || []) { const sp = SCENES[g.scene]; if (!sp) continue; sec += Math.max(sp.min, g.text.split(/\s+/).length / 2.6 + 1.5); }
    return Math.max(1, Math.round(sec / 60));
  }

  // ------------------------------------------------------------ start dialog
  async openDialog() {
    if (this.active || this.opening) return;
    this.opening = true;
    await this.loadScript();
    this.opening = false;
    if (this.active) return;
    if (!this.dlg) this.buildDialog();
    this.fillDialog();
    this.returnFocus = document.activeElement;
    this.dlg.classList.remove('hidden');
    document.body.classList.add('tour-dialog-open');
    const on = this.dlg.querySelector('input[name="tour-voice"]:checked') || this.dlg.querySelector('input');
    if (on) on.focus({ preventScroll: true });
    const row = on && on.closest('.tv-row'); if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
    this.dlgCue();
  }

  closeDialog(refocus = true) {
    if (!this.dlg || this.dlg.classList.contains('hidden')) return;
    this.stopPreview();
    this.dlg.classList.add('hidden'); document.body.classList.remove('tour-dialog-open');
    if (refocus && this.returnFocus && this.returnFocus.focus) { try { this.returnFocus.focus({ preventScroll: true }); } catch (e) { /* gone */ } }
  }

  buildDialog() {
    const d = document.createElement('div');
    d.id = 'tour-start'; d.className = 'hidden';
    d.innerHTML = '<div class="ts-card" role="dialog" aria-modal="true" aria-labelledby="ts-title" aria-describedby="ts-sub">' +
      '<div class="ts-grab" aria-hidden="true"></div>' +
      '<div class="ts-head"><h2 id="ts-title">Guided tour</h2>' +
      '<p id="ts-sub" class="ts-sub"><span class="ts-long"></span><span class="ts-short"></span></p></div>' +
      '<div class="ts-voices"><div class="ts-label" id="ts-lbl">Narrator voice</div>' +
      '<div class="ts-listwrap"><div class="ts-list" role="radiogroup" aria-labelledby="ts-lbl"></div></div></div>' +
      '<div class="ts-opts">' +
      '<label class="ts-off ts-opt"><input type="checkbox" class="ts-cc-box"><span class="ts-box" aria-hidden="true"></span><span><b>Captions</b><small>Show the narration text on screen (press C during the tour)</small></span></label>' +
      '<label class="ts-off ts-opt ts-fs"><input type="checkbox" class="ts-fs-box"><span class="ts-box" aria-hidden="true"></span><span><b>Play full screen</b><small>Hides the browser bars</small></span></label>' +
      '<label class="ts-off"><input type="checkbox" class="ts-off-box"><span class="ts-box" aria-hidden="true"></span><span><b>Narration off</b><small>Captions use the language selected above</small></span></label></div>' +
      '<div class="ts-actions"><button type="button" class="ts-cancel">Cancel</button><button type="button" class="accent ts-go">▶ Start tour</button></div></div>';
    document.body.appendChild(d);
    this.dlg = d; this.dlgList = d.querySelector('.ts-list');
    const wrap = d.querySelector('.ts-listwrap'), cue = () => { const l = this.dlgList; wrap.classList.toggle('more', l.scrollHeight - l.scrollTop - l.clientHeight > 4); wrap.classList.toggle('less', l.scrollTop > 4); };
    this.dlgList.addEventListener('scroll', cue, { passive: true }); this.dlgCue = cue; window.addEventListener('resize', cue);
    d.addEventListener('mousedown', (e) => { if (e.target === d) this.closeDialog(); });
    d.addEventListener('click', (e) => { if (e.target === d) this.closeDialog(); });
    d.querySelector('.ts-cancel').addEventListener('click', () => this.closeDialog());
    d.querySelector('.ts-go').addEventListener('click', () => this.startFromDialog());
    d.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.closeDialog(); return; }
      if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); this.startFromDialog(); return; }
      if (e.key === 'Tab') {   // focus trap: one tab stop for the radio group, then the rest
        const f = [...d.querySelectorAll('input:not([type=radio]), button, input[type=radio]:checked')].filter((x) => !x.disabled && x.offsetParent !== null);
        if (!f.length) return;
        const i = f.indexOf(document.activeElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && (i === f.length - 1)) { e.preventDefault(); f[0].focus(); }
      }
    });
  }

  fillDialog() {
    const d = this.dlg, mins = this.estimateMinutes();
    d.querySelector('.ts-long').textContent = `A narrated drone flight over the whole field, about ${mins} minute${mins === 1 ? '' : 's'}. Tap anything to take over at any time.`;
    d.querySelector('.ts-short').textContent = `Narrated drone flight · about ${mins} min`;
    const list = this.dlgList; list.textContent = '';
    const DESC = { charon: 'deep, calm', sulafat: 'warm, friendly', iapetus: 'steady, authoritative', aoede: 'bright, clear' };
    const LANG = { hi: 'Hindi', ne: 'Nepali', ar: 'Arabic', pa: 'Punjabi', ml: 'Malayalam' };
    for (const v of this.voices) {
      const en = v.lang === 'en';
      const row = document.createElement('div'); row.className = 'tv-row';
      const lab = document.createElement('label'); lab.className = 'tv-main';
      const inp = document.createElement('input'); inp.type = 'radio'; inp.name = 'tour-voice'; inp.value = v.id; inp.checked = v.id === this.voiceId;
      const dot = document.createElement('span'); dot.className = 'tv-dot'; dot.setAttribute('aria-hidden', 'true');
      const tx = document.createElement('span'); tx.className = 'tv-text';
      const nm = document.createElement('b'); nm.className = 'tv-name';
      const ds = document.createElement('small');
      if (en) { nm.textContent = v.label.replace(/^English\s*·\s*/, ''); ds.innerHTML = `English<i class="tv-x"> — ${DESC[v.id] || 'narration'}</i>`; }
      else { nm.textContent = v.label.replace(/\s*\(.*\)\s*$/, ''); nm.lang = v.lang; if (v.dir === 'rtl') nm.dir = 'rtl'; ds.innerHTML = `${LANG[v.lang] || v.lang}<i class="tv-x"> — narration and captions</i>`; }
      tx.append(nm, ds); lab.append(inp, dot, tx);
      const pv = document.createElement('button'); pv.type = 'button'; pv.className = 'tv-play'; pv.dataset.voice = v.id;
      pv.textContent = '▶'; pv.setAttribute('aria-label', `Preview ${en ? nm.textContent : (LANG[v.lang] || v.lang)} voice`);
      pv.addEventListener('click', (e) => { e.stopPropagation(); this.preview(v.id); });
      inp.addEventListener('change', () => { row.parentNode.querySelectorAll('.tv-row').forEach((r) => r.classList.toggle('on', r === row)); });
      row.classList.toggle('on', inp.checked);
      row.append(lab, pv); list.appendChild(row);
    }
    d.querySelector('.ts-off-box').checked = !this.narrate;
    d.querySelector('.ts-cc-box').checked = this.captions;
    const fsRow = d.querySelector('.ts-fs'), fsOk = FS.available();
    fsRow.classList.toggle('hidden', !fsOk);
    let pref = null; try { pref = localStorage.getItem('hs.tourfs'); } catch (e) { /* private mode */ }
    d.querySelector('.ts-fs-box').checked = fsOk && (pref ? pref === 'on' : FS.touch());
  }

  startFromDialog() {
    const sel = this.dlg.querySelector('input[name="tour-voice"]:checked');
    const off = this.dlg.querySelector('.ts-off-box').checked;
    this.narrate = !off;
    try { localStorage.setItem('hs.narration', off ? 'off' : 'on'); } catch (e) { /* private mode */ }
    if (sel) { this.voiceId = sel.value; this.savedVoice = sel.value; this.voiceSel.value = sel.value; try { localStorage.setItem('hs.voice', sel.value); } catch (e) { /* private mode */ } }
    this.setCaptions(this.dlg.querySelector('.ts-cc-box').checked);
    if (FS.available()) {
      const fs = this.dlg.querySelector('.ts-fs-box').checked;
      try { localStorage.setItem('hs.tourfs', fs ? 'on' : 'off'); } catch (e) { /* private mode */ }
      if (fs && !FS.isFull()) FS.enter({ lock: true });   // inside the tap; errors are caught inside
    }
    this.closeDialog(false);
    this.start();   // still inside the click: start() unlocks the audio context
  }

  // ▶ in the list: the first ~4 s of that voice's opening clip. Stops the previous preview; closing the dialog stops it too.
  async preview(id) {
    const again = this.previewId === id;
    this.stopPreview();
    if (again) return;   // second tap on the same button just stops it
    this.unlockAudio();   // inside the tap: resumes the AudioContext for iOS
    const ac = this.ac; if (!ac) return;
    const tok = ++this.previewTok; this.previewId = id; this.markPreview(id);
    try {
      this.previews = this.previews || new Map();
      if (!this.previews.has(id)) this.previews.set(id, fetch(`audio/tour/${id}/tour_01.mp3`).then((r) => { if (!r.ok) throw new Error('missing'); return r.arrayBuffer(); }).then((b) => ac.decodeAudioData(b)));
      const buf = await this.previews.get(id);
      if (tok !== this.previewTok) return;
      ac.resume();
      const src = ac.createBufferSource(), g = ac.createGain(), now = ac.currentTime, len = Math.min(4, buf.duration);
      src.buffer = buf; src.connect(g); g.connect(ac.destination);
      g.gain.setValueAtTime(1, now); g.gain.setValueAtTime(1, now + len - 0.4); g.gain.linearRampToValueAtTime(0, now + len);
      src.onended = () => { if (this.previewSrc === src) { this.previewSrc = null; this.previewId = null; this.markPreview(null); } };
      src.start(now, 0, len); this.previewSrc = src;
      this.duck(true);
    } catch (e) { if (tok === this.previewTok) { this.previewId = null; this.markPreview(null); } this.previews && this.previews.delete(id); }
  }
  stopPreview() {
    this.previewTok = (this.previewTok || 0) + 1;
    if (this.previewSrc) { const s = this.previewSrc; this.previewSrc = null; try { s.onended = null; s.stop(); } catch (e) { /* done */ } }
    this.previewId = null; this.markPreview(null);
    if (!this.active) this.duck(false);
  }
  markPreview(id) {
    if (!this.dlg) return;
    this.dlg.querySelectorAll('.tv-play').forEach((b) => { const on = b.dataset.voice === id; b.textContent = on ? '■' : '▶'; b.classList.toggle('on', on); });
  }

  // ------------------------------------------------------------ lifecycle
  async start(from = 0) {
    if (this.active) return;
    const c = this.ctx;
    this.stopPreview(); this.active = true; this.token++;
    c.rig.dispatchEvent(new CustomEvent('tour', { detail: true }));
    this.origTod = c.state.timeOfDay;
    try { c.audio.start(); } catch (e) { /* audio is optional */ }   // runs inside the user's tap: unlocks iOS audio
    this.unlockAudio();
    this.baseFov = c.camera.fov;
    // hold the helicopter and the supply ship back: the tour starts each one just before its scene, so the action is on camera
    this.held = [];
    for (const o of [c.heli, c.vessel]) if (o && o.state === 'IDLE') { this.held.push([o, o.timer]); o.timer = 1e9; }
    if (c.rig.scene !== 'field') c.rig.go('overview', 0.01);
    c.rig.stopFollow(); c.rig.flight = null;
    await this.loadScript();
    if (!this.active) return;
    if (!this.segments.length) { this.end('error'); return; }
    // the tour is a daytime flight until the golden hour; night and dusk are visited on the way
    if (this.origTod !== 'midday') c.setTimeOfDay('midday');   // start in daylight; golden hour and night come later
    this.hadCinema = document.body.classList.contains('cinema');
    c.hud.setCinema(true);   // only the caption bar shows
    this.bar.classList.remove('hidden', 'out'); document.body.classList.add('touring');
    this.syncSoundBtn();
    this.begin(from);
  }

  // debug / test helper: jump straight to segment i
  async jump(i) { if (this.active) this.end('jump'); await this.start(i); }

  end(reason) {
    if (!this.active) return;
    const c = this.ctx;
    this.active = false; this.token++;
    this.stopVoice(); this.duck(false);
    this.bar.classList.add('hidden'); document.body.classList.remove('touring');
    c.rig.stopFollow(); c.rig.flight = null;
    c.hud.setCinema(!!this.hadCinema);
    if (c.state.timeOfDay !== this.origTod) c.setTimeOfDay(this.origTod);
    for (const [o, t0] of (this.held || [])) if (o.state === 'IDLE' && o.timer > 1e8) o.timer = Math.min(t0, 30);   // back to the normal schedule
    this.held = [];
    if (this.baseFov && c.camera.fov !== this.baseFov) { c.camera.fov = this.baseFov; c.camera.updateProjectionMatrix(); }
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
    const clip = seg.silent ? null : await this.loadClip(seg.id);   // silent segments: pictures only
    if (tok !== this.token || !this.active) return;
    const words = ((this.voice_.lang !== 'en' && seg.i18n && seg.i18n[this.voice_.lang]) || seg.text).split(/\s+/).length;
    const audioDur = clip ? clip.duration + 1.2 : 0;
    const dur = seg.silent ? spec.min : Math.max(spec.min, clip ? audioDur : words / (this.voice_.lang === 'en' ? 2.6 : 2.0) + 1.5);
    if (this.segments[i + 1]) this.loadClip(this.segments[i + 1].id);   // preload the next
    this.scene = { plan, dur, t: 0, curve: null, lcurve: null, startPos: this.ctx.camera.position.clone(), startLook: this.ctx.rig.controls.target.clone() };
    const keys = plan.keys, looks = plan.looks;
    this.scene.curve = new THREE.CatmullRomCurve3(keys.length > 1 ? keys : [keys[0], keys[0].clone().add(V(0.01, 0, 0))], false, 'centripetal');
    this.scene.lcurve = new THREE.CatmullRomCurve3(looks.length > 1 ? looks : [looks[0], looks[0].clone().add(V(0.01, 0, 0))], false, 'centripetal');
    const a = plan.anchor ? plan.anchor() : ZERO;
    const first = a.clone().add(keys[0]);
    this.scene.blend = clamp(first.distanceTo(this.scene.startPos) / 70, 2.5, 9);
    this.scene.blend = Math.min(this.scene.blend, dur * 0.65, plan.blendMax || 99);
    this.scene.far = first.distanceTo(this.scene.startPos);
    this.showCaption(seg);
    this.progEl.textContent = `${i + 1} / ${this.segments.length}`;
    this.fillEl.style.width = '0%'; this.stripEl.style.width = (i / this.segments.length * 100).toFixed(2) + '%';
    this.bar.classList.remove('out');
    if (plan.onStart) { this.selfFollow = true; plan.onStart(); this.selfFollow = false; }
    this.scene.until = plan.until || null; this.scene.cap = plan.cap || 0; this.scene.voiceEnd = clip ? clip.duration + 1.2 : 0;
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
    let u = THREE.MathUtils.lerp(t, smooth(t), 0.45);   // gentle ease: the drone never quite stops between scenes
    if (p.times) {   // keys placed at chosen times (s) so the shots follow the narration
      const T = p.times, n = T.length; let i = 0; while (i < n - 2 && s.t >= T[i + 1]) i++;
      const g = clamp((s.t - T[i]) / (T[i + 1] - T[i]), 0, 1);
      u = (i + THREE.MathUtils.lerp(g, smooth(g), 0.25)) / (n - 1);
    }
    const a = p.anchor ? p.anchor() : ZERO;
    const pos = this.tmp.copy(s.curve.getPoint(u)).add(a);
    const look = this.tmp2.copy(s.lcurve.getPoint(u)).add(a);
    if (p.maxY !== undefined) pos.y = Math.min(pos.y, p.maxY);
    // glide in from wherever the camera was
    if (p.tick) p.tick(dt);
    this.easeFov(p.fov, dt);
    if (p.follow) { c.rig.flight = null; this.look = this.look || V(0, 0, 0); this.look.copy(c.rig.controls.target); this.fillEl.style.width = (t * 100).toFixed(1) + '%'; this.stripEl.style.width = ((this.idx + t) / this.segments.length * 100).toFixed(2) + '%'; if (this.sceneOver(s)) { this.scene = null; this.begin(this.idx + 1); } return; }
    if (p.lookFn) { const lw = p.lookFn(s); if (lw) { const T = p.lookFnT, k = T ? smooth(clamp((s.t - T[0]) / (T[1] - T[0]), 0, 1)) : 1; look.lerp(lw, k); } }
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
    this.fillEl.style.width = (t * 100).toFixed(1) + '%'; this.stripEl.style.width = ((this.idx + t) / this.segments.length * 100).toFixed(2) + '%';
    if (this.sceneOver(s)) { this.scene = null; this.begin(this.idx + 1); }
  }

  // A scene ends when its time is up, its narration has finished and (for the scenes that wait on the simulation) the
  // event it is showing has happened; `cap` bounds the wait.
  sceneOver(s) {
    if (s.t < s.dur || s.t < (s.voiceEnd || 0)) return false;
    if (!s.until || s.t >= s.dur + s.cap) return true;
    let ok = true; try { ok = s.until(s); } catch (e) { ok = true; }
    return ok;
  }

  easeFov(target, dt) {
    const cam = this.ctx.camera, want = target || this.baseFov || cam.fov;
    if (Math.abs(cam.fov - want) < 0.02) return;
    cam.fov += (want - cam.fov) * Math.min(1, dt * 2.2); cam.updateProjectionMatrix();
  }

  // ------------------------------------------------------------ helpers for scenes
  pos(obj) { return obj ? obj.getWorldPosition(new THREE.Vector3()) : ZERO; }
  spawn(kind) {
    const m = this.ctx.marine, fn = { whaleshark: 'spawnWhaleShark', whale: 'spawnWhale', bluewhale: 'spawnBlueWhale', hammerheads: 'spawnHammerheads', dolphins: 'spawnDolphins', flyingfish: 'spawnFlyingFish', manta: 'spawnManta' }[kind];
    if (m[fn]) m[fn]();
    return !!(m.sightings && m.sightings[kind]);
  }
  // The first crane lift takes ~45 s to get going; run the crane at 3x until a load is on the hook so the lift is on camera.
  craneBoost(dt) {
    const v = this.ctx.vessel;
    if (v && v.state === 'ALONGSIDE' && v.ops && !v.ops.done && !v.ops.load && !v.ops.landedOnce) v.ops.update(dt * 2);
  }
  // a crew-change flight `remain` metres from the helideck on final approach (see Helicopter.tourApproach)
  heliPrime(remain) { const h = this.ctx.heli; if (h && h.tourApproach && this.ctx.sky.presetName !== 'night') h.tourApproach(remain); }
  // the supply ship appears at its standby point and backs in; its approach is shortened so it arrives within ~30 s
  vesselPrime() {
    const v = this.ctx.vessel;
    if (v && (v.state === 'IDLE' || v.state === 'INBOUND') && v.arriveNow && v.arriveNow()) v.timer = 48;
  }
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
      let ok = 0; for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; if (free(p.x + Math.cos(a) * 17, p.y + 8, p.z + Math.sin(a) * 17)) ok++; }
      const score = n * 4 + ok * 1.5;
      if (ok >= 3 && score > bs) { bs = score; best = p; }
    }
    best = best || live[0];
    const fr = []; for (let k = 0; k < 16; k++) { const a = k * Math.PI / 8; if (free(best.x + Math.cos(a) * 17, best.y + 8, best.z + Math.sin(a) * 17)) fr.push(a); }
    const a0 = fr.length ? fr[Math.floor(fr.length / 2)] : 0;
    const key = (da, r, y) => V(Math.cos(a0 + da) * r, y, Math.sin(a0 + da) * r);
    const pos = V(0, 0, 0);
    return { anchor: () => pos.set(best.x, best.y, best.z), keys: [key(-0.5, 21, 10), key(-0.15, 18, 8.5), key(0.2, 16, 7.5), key(0.55, 17, 8)] };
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

  // Clips live in audio/tour/<voice>/<id>.mp3 (then .wav). An English voice with no file falls back to Charon; a voice in
  // another language never plays English audio: that line is captions only.
  loadClip(id) {
    if (!this.ac) return Promise.resolve(null);
    const v = this.voice_, folders = [v.id]; if (v.lang === 'en' && v.id !== 'charon') folders.push('charon');
    const key = folders.join('+') + '/' + id;
    if (this.clips.has(key)) return this.clips.get(key);
    if (this.available && !this.available.has(id)) return Promise.resolve(null);
    const pr = (async () => {
      for (const f of folders) {
        if (this.dead.has(f)) continue;
        for (const ext of ['mp3', 'wav']) {
          try {
            const res = await fetch(`audio/tour/${f}/${id}.${ext}`);
            if (!res.ok) continue;
            return await this.ac.decodeAudioData(await res.arrayBuffer());
          } catch (e) { /* try the next format */ }
        }
        if (id === this.segments[0].id) { this.dead.add(f); this.syncSoundBtn(); }   // that voice's pack is not installed: stop probing it
      }
      return null;
    })();
    this.clips.set(key, pr);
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
