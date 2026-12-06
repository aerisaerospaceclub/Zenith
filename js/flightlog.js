// Import a real flight log (CSV) and compare it with the simulation.
//
// Accepted columns (header names are case-insensitive):
//   time:      t, time, time_s, t_ms, time_ms
//   altitude:  alt, altitude, altitude_m, alt_ft, height ...
//   or pressure: pressure, pressure_pa, press_hpa  (converted with the standard atmosphere)
import { pressureToAltitude } from './atmosphere.js';
import { interp } from './detector.js';

const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : 0.5 * (s[n / 2 - 1] + s[n / 2]);
};

export function parseFlightLog(text, units = {}) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (lines.length < 4) throw new Error('The log needs a header row and at least 3 data rows.');
  const delim = [',', ';', '\t'].find((d) => lines[0].includes(d));
  const split = (l) => (delim ? l.split(delim) : l.split(/\s+/)).map((s) => s.trim());
  const first = split(lines[0]);
  const hasHeader = first.some((c) => !Number.isFinite(Number(c)));
  let tCol = 0, vCol = 1, kind = 'altitude';
  let tScale = units.time === 'ms' ? 0.001 : 1;
  let vScale = units.alt === 'ft' ? 0.3048 : 1;
  if (hasHeader) {
    const names = first.map((c) => c.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
    tCol = names.findIndex((n) => /^(t|time|timestamp)(_|$)/.test(n));
    let aCol = names.findIndex((n) => /^(alt|altitude|height)(_|$)/.test(n));
    const pCol = names.findIndex((n) => /^(p|press|pressure)(_|$)/.test(n));
    if (tCol < 0 || (aCol < 0 && pCol < 0)) {
      throw new Error('Could not find a time column and an altitude or pressure column. Headers found: ' + first.join(', '));
    }
    if (/ms$/.test(names[tCol])) tScale = 0.001; else if (/(^|_)s$/.test(names[tCol])) tScale = 1;
    if (aCol >= 0) {
      vCol = aCol;
      if (/ft$/.test(names[aCol])) vScale = 0.3048; else if (/m$/.test(names[aCol])) vScale = 1;
    } else {
      vCol = pCol; kind = 'pressure';
      vScale = /hpa|mbar/.test(names[pCol]) ? 100 : 1;
    }
  }
  const t = [], v = [];
  for (const line of lines.slice(hasHeader ? 1 : 0)) {
    const c = split(line);
    const tt = Number(c[tCol]) * tScale;
    const vv = Number(c[vCol]) * vScale;
    if (Number.isFinite(tt) && Number.isFinite(vv)) { t.push(tt); v.push(vv); }
  }
  if (t.length < 4) throw new Error('Fewer than 4 numeric rows found in the log.');
  const t0 = t[0];
  const tRel = t.map((x) => x - t0);
  for (let i = 1; i < tRel.length; i++) if (tRel[i] <= tRel[i - 1]) throw new Error('Times must increase on every row (problem near row ' + (i + 1) + ').');
  const alt = kind === 'pressure' ? v.map((p) => pressureToAltitude(p)) : v;
  return { t: tRel, alt, kind };
}

function crossingTime(xs, ys, level) {
  for (let i = 1; i < ys.length; i++) {
    if (ys[i] >= level && ys[i - 1] < level) {
      const f = (level - ys[i - 1]) / (ys[i] - ys[i - 1]);
      return xs[i - 1] + f * (xs[i] - xs[i - 1]);
    }
  }
  return null;
}

/**
 * Zero the log on its pad average, line it up with the simulation (both pass
 * `level` metres at the same instant) and report errors.
 */
export function analyzeLog(log, sim, level = 2) {
  const n = log.t.length;
  const base = median(log.alt.slice(0, Math.min(n, Math.max(5, Math.floor(n * 0.05)))));
  const h = log.alt.map((v) => v - base);
  const tCross = crossingTime(log.t, h, level);
  const tSim = crossingTime(sim.t, sim.z, level);
  if (tCross === null) throw new Error('The log never rises ' + level + ' m above its starting altitude.');
  const offset = tCross - (tSim ?? 0);
  const t = log.t.map((x) => x - offset);
  // 5-point median filter before taking the maximum, so one noisy sample does not set the apogee
  const filt = h.map((_, i) => median(h.slice(Math.max(0, i - 2), Math.min(n, i + 3))));
  let imax = 0;
  for (let i = 1; i < n; i++) if (filt[i] > filt[imax]) imax = i;
  const apogee = filt[imax];
  const tApogee = t[imax];
  let se = 0, k = 0;
  for (let i = 0; i < n; i++) {
    if (t[i] >= 0 && t[i] <= sim.stats.tApogee) {
      const e = interp(sim.t, sim.z, t[i]) - h[i];
      se += e * e; k++;
    }
  }
  return {
    t, h, offset, apogee, tApogee,
    apogeeErrorPct: (100 * (sim.stats.apogee - apogee)) / apogee,
    timeErrorS: sim.stats.tApogee - tApogee,
    rmse: k ? Math.sqrt(se / k) : null,
  };
}

/** Find the drag coefficient that makes the simulated apogee match `target` (m). */
export function calibrateCd(runApogee, target, lo = 0.05, hi = 3) {
  if (runApogee(lo) < target || runApogee(hi) > target) return null; // target out of reach
  for (let i = 0; i < 40; i++) {
    const mid = 0.5 * (lo + hi);
    if (runApogee(mid) > target) lo = mid; else hi = mid;
  }
  return 0.5 * (lo + hi);
}
