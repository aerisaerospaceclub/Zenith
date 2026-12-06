// Apogee detection from barometer samples. This is the same logic the nose-cone
// flight computer should run, written so it can be ported line-for-line to C/C++.
// See firmware/apogee_detector.hpp for the C++ version.

/** Small seeded random generator so a test run can be repeated exactly. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rand) {
  const u = Math.max(rand(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

export function interp(xs, ys, x) {
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid; else hi = mid;
  }
  const f = (x - xs[lo]) / (xs[hi] - xs[lo] || 1);
  return ys[lo] + f * (ys[hi] - ys[lo]);
}

/**
 * Turn a simulated flight into what a barometer would log: sampled at fs,
 * with Gaussian noise, zeroed on the pad average.
 * Sample times start 1 s before launch (t = 0 is launch).
 */
export function sampleBarometer(sim, fs, sigma, seed = 1, tail = 3) {
  const rand = mulberry32(seed);
  const t = [], truth = [], h = [];
  const tEnd = sim.stats.tApogee + tail;
  for (let k = -Math.round(fs); k / fs <= tEnd; k++) {
    const tk = k / fs;
    const z = tk < 0 ? 0 : interp(sim.t, sim.z, tk);
    t.push(tk); truth.push(z); h.push(z + sigma * gaussian(rand));
  }
  let sum = 0, n = 0;
  for (let i = 0; i < t.length; i++) if (t[i] < 0) { sum += h[i]; n++; }
  const pad = n ? sum / n : 0;
  return { t, truth, h: h.map((v) => v - pad) };
}

/**
 * Causal apogee detector.
 * 1. Moving average of the last `window` samples.
 * 2. Launch = filtered altitude above `launchThreshold` m.
 * 3. After `lockout` s from launch, apogee is declared when the filtered altitude
 *    has been more than `margin` m below its maximum for `consecutive` samples in a row.
 */
export function runDetector(samples, p) {
  const { t, h } = samples;
  const filtered = [];
  let sum = 0;
  let launchT = null, maxF = -Infinity, maxT = null, run = 0;
  let detected = null;
  for (let i = 0; i < h.length; i++) {
    sum += h[i];
    if (i >= p.window) sum -= h[i - p.window];
    const f = sum / Math.min(i + 1, p.window);
    filtered.push(f);
    if (launchT === null && f > p.launchThreshold) launchT = t[i];
    if (launchT === null) continue;
    if (f > maxF) { maxF = f; maxT = t[i]; }
    if (detected || t[i] - launchT < p.lockout) continue;
    run = f < maxF - p.margin ? run + 1 : 0;
    if (run >= p.consecutive) detected = { index: i, t: t[i], maxAlt: maxF, tMax: maxT };
  }
  return { filtered, launchT, detected };
}
