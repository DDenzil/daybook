// Automatic day-night cycle: a simulated clock, the sun's path for the field's latitude,
// and continuous sky/light parameters blended between the four time-of-day presets by sun elevation.
import * as THREE from 'three';
import { CONFIG } from '../config.js';

const D2R = Math.PI / 180;

export class DayClock {
  constructor(cfg = CONFIG.dayCycle) {
    this.cfg = cfg;
    this.hour = ((cfg.startHour % 24) + 24) % 24;
    this.paused = false;
    this.dirty = true;
  }
  get hoursPerSecond() { return 24 / (this.cfg.dayMinutes * 60); }
  advance(dt) { if (!this.paused) { this.hour = (this.hour + dt * this.hoursPerSecond) % 24; this.dirty = true; } }
  set(h) { this.hour = ((+h % 24) + 24) % 24; this.dirty = true; }
  pause() { this.paused = true; }
  resume() { this.paused = false; }
  get text() { const m = Math.floor(this.hour * 60 + 1e-6) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }
}

// Sun elevation and compass azimuth (degrees, 0 = north, 90 = east) at a clock hour.
// Real spherical astronomy at the cycle's latitude and declination; the hour angle is scaled so that
// sunrise and sunset fall at the configured clock times.
export function sunAt(hour, out = {}, cfg = CONFIG.dayCycle) {
  const lat = cfg.latitude * D2R, dec = cfg.declination * D2R;
  const noon = (cfg.sunrise + cfg.sunset) / 2;
  const hSet = Math.acos(Math.min(1, Math.max(-1, -Math.tan(lat) * Math.tan(dec))));
  const k = hSet / ((cfg.sunset - noon) * 15 * D2R);
  const H = (hour - noon) * 15 * D2R * k;
  const sinEl = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H);
  const north = Math.sin(dec) * Math.cos(lat) - Math.cos(dec) * Math.sin(lat) * Math.cos(H);
  const east = -Math.cos(dec) * Math.sin(H);
  out.elevation = Math.asin(Math.max(-1, Math.min(1, sinEl))) / D2R;
  out.azimuth = ((Math.atan2(east, north) / D2R) + 360) % 360;
  return out;
}

// Keyframes keyed on sun elevation (the night preset's own elevation is only a placeholder).
const STOPS = [
  { e: -12, key: 'night' },
  { e: -5, key: 'twilight' },
  { e: 1, key: 'dusk' },
  { e: 9, key: 'golden' },
  { e: 35, key: 'midday' }
];
const NUM = ['turbidity', 'rayleigh', 'mie', 'exposure', 'sun', 'hemi', 'env', 'moon', 'nightF', 'stars', 'milky', 'moonN', 'envN', 'cloud'];
const COL = ['fog', 'uwFog'];
const ca = new THREE.Color(), cb = new THREE.Color();

function lerpHex(a, b, t) { ca.setHex(a); cb.setHex(b); return ca.lerp(cb, t).getHex(); }

// Fill `out` with blended parameters for a sun at (elevation, azimuth).
export function paramsAt(elevation, azimuth, out = {}) {
  const T = CONFIG.timeOfDay;
  let i = 0;
  if (elevation >= STOPS[STOPS.length - 1].e) i = STOPS.length - 2;
  else if (elevation > STOPS[0].e) while (elevation > STOPS[i + 1].e) i++;
  const A = STOPS[i], B = STOPS[i + 1];
  const t = Math.min(1, Math.max(0, (elevation - A.e) / (B.e - A.e)));
  const pa = A.key === 'twilight' ? CONFIG.twilight : T[A.key], pb = B.key === 'twilight' ? CONFIG.twilight : T[B.key];
  for (const k of NUM) out[k] = (pa[k] || 0) + ((pb[k] || 0) - (pa[k] || 0)) * t;
  out.exposure = Math.exp(Math.log(pa.exposure) + (Math.log(pb.exposure) - Math.log(pa.exposure)) * t);   // log space keeps brightness sane
  for (const k of COL) out[k] = lerpHex(pa[k], pb[k], t);
  out.elevation = elevation; out.azimuth = azimuth;
  out.lightsOn = out.nightF > 0.3;
  return out;
}

// Nearest preset name, so legacy checks on presetName === 'night' keep working.
export function nearestPreset(elevation) {
  return elevation < -8 ? 'night' : elevation < 5 ? 'dusk' : elevation < 22 ? 'golden' : 'midday';
}
