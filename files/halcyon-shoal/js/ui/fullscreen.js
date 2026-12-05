// Full screen helper: Fullscreen API on the whole page (with webkit prefixes), Android landscape lock, and a friendly
// "Add to Home Screen" hint where the API does not exist (iPhone Safari). Already-installed / standalone runs hide the buttons.
const root = document.documentElement;
const reqFn = () => root.requestFullscreen || root.webkitRequestFullscreen || null;

export const FS = {
  buttons: [], locked: false,
  supported() {
    if (!reqFn()) return false;
    const en = document.fullscreenEnabled !== undefined ? document.fullscreenEnabled : document.webkitFullscreenEnabled;
    return en !== false;
  },
  isFull() { return !!(document.fullscreenElement || document.webkitFullscreenElement); },
  standalone() {
    try {
      if (navigator.standalone) return true;
      return ['standalone', 'fullscreen', 'minimal-ui'].some((m) => window.matchMedia(`(display-mode: ${m})`).matches);
    } catch (e) { return false; }
  },
  isIOS() { return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); },
  touch() { return (navigator.maxTouchPoints || 0) > 0 || 'ontouchstart' in window; },
  // can the "Play full screen" option do anything on this device?
  available() { return this.supported() && !this.standalone(); },

  // Must be called inside a user gesture. Never throws; resolves true when full screen was entered.
  async enter(opts = {}) {
    if (this.isFull()) return true;
    if (!this.supported()) return false;
    try {
      const p = reqFn().call(root, { navigationUI: 'hide' });
      if (p && p.then) await p;
    } catch (e) { return false; }
    if (opts.lock) this.lockLandscape();
    return this.isFull();
  },
  async exit() {
    this.unlockOrientation();
    try {
      const f = document.exitFullscreen || document.webkitExitFullscreen;
      if (f && this.isFull()) { const p = f.call(document); if (p && p.then) await p; }
    } catch (e) { /* already out */ }
  },
  toggle() {
    if (this.isFull()) return this.exit();
    if (!this.supported()) { this.showHint(); return Promise.resolve(false); }
    return this.enter();
  },
  lockLandscape() {
    try {
      const o = screen.orientation;
      if (o && o.lock) { const p = o.lock('landscape'); if (p && p.then) p.then(() => { this.locked = true; }, () => {}); }
    } catch (e) { /* not allowed here */ }
  },
  unlockOrientation() {
    try { if (this.locked && screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch (e) { /* ignore */ }
    this.locked = false;
  },

  // Wire a button: click toggles, icon / label follow the state, hidden when running as an installed app.
  bind(btn) {
    this.buttons.push(btn);
    btn.addEventListener('click', () => this.toggle());
    this.sync();
  },
  sync() {
    const full = this.isFull(), hide = this.standalone();
    const enter = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
    const exit = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>';
    for (const b of this.buttons) {
      b.innerHTML = full ? exit : enter;
      const t = full ? 'Exit full screen' : 'Full screen';
      b.title = t; b.setAttribute('aria-label', t); b.setAttribute('aria-pressed', full ? 'true' : 'false');
      b.classList.toggle('hidden', hide);
    }
  },

  showHint() {
    if (!this.hint) {
      const d = document.createElement('div');
      d.id = 'fs-hint'; d.className = 'hidden';
      d.innerHTML = '<div class="fh-card" role="dialog" aria-modal="true" aria-labelledby="fh-title">' +
        '<h2 id="fh-title">Play full screen</h2><p class="fh-text"></p>' +
        '<button type="button" class="accent fh-ok">Got it</button></div>';
      document.body.appendChild(d);
      const close = () => { d.classList.add('hidden'); if (this.hintFocus && this.hintFocus.focus) { try { this.hintFocus.focus({ preventScroll: true }); } catch (e) { /* gone */ } } };
      d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('.fh-ok')) close(); });
      d.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
      this.hint = d;
    }
    this.hint.querySelector('.fh-text').textContent = this.isIOS()
      ? 'On iPhone: tap Share → Add to Home Screen, then open Halcyon Shoal from your home screen to play full screen without browser bars.'
      : 'This browser cannot go full screen from a web page. Use the browser menu → Install app (or Add to Home screen), then open Halcyon Shoal from your home screen.';
    this.hintFocus = document.activeElement;
    this.hint.classList.remove('hidden');
    this.hint.querySelector('.fh-ok').focus({ preventScroll: true });
  }
};

function onChange() {
  FS.sync();
  if (!FS.isFull()) FS.unlockOrientation();
  // make sure the renderer picks up the new size even where the browser fires no resize event
  setTimeout(() => window.dispatchEvent(new Event('resize')), 60);
}
document.addEventListener('fullscreenchange', onChange);
document.addEventListener('webkitfullscreenchange', onChange);
try { window.matchMedia('(display-mode: standalone)').addEventListener('change', () => FS.sync()); } catch (e) { /* old browser */ }
