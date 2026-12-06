// Motors: thrust curves, RASP .eng import, and a small built-in library.
//
// IMPORTANT: the built-in curves are APPROXIMATE. They use the nominal total
// impulse and burn time of each Estes motor with a typical black-powder curve
// shape. For real predictions, import the exact .eng file for your motor from
// https://www.thrustcurve.org (free) with the "Import .eng" button.

export function motorClass(totalImpulse) {
  const I = totalImpulse;
  if (I <= 1.25) return '1/2A';
  const edges = [[2.5, 'A'], [5, 'B'], [10, 'C'], [20, 'D'], [40, 'E'], [80, 'F'], [160, 'G'], [320, 'H']];
  for (const [limit, letter] of edges) if (I <= limit * 1.0001) return letter;
  return 'I+';
}

/** Build a motor object (adds cumulative impulse table and summary numbers). */
export function makeMotor(spec) {
  const curve = spec.curve.map((p) => [Number(p[0]), Number(p[1])]);
  if (curve.length < 2) throw new Error('A thrust curve needs at least two points.');
  for (const [t, f] of curve) {
    if (!Number.isFinite(t) || !Number.isFinite(f) || f < 0) throw new Error('Thrust curve has an invalid number.');
  }
  curve.sort((a, b) => a[0] - b[0]);
  if (curve[0][0] > 0) curve.unshift([0, 0]);
  const cum = [0];
  for (let i = 1; i < curve.length; i++) {
    cum.push(cum[i - 1] + 0.5 * (curve[i][1] + curve[i - 1][1]) * (curve[i][0] - curve[i - 1][0]));
  }
  const totalImpulse = cum[cum.length - 1];
  const burnTime = curve[curve.length - 1][0];
  if (!(totalImpulse > 0) || !(burnTime > 0)) throw new Error('Thrust curve has no impulse.');
  const propMass = spec.propMass;
  const totalMass = spec.totalMass;
  if (!(propMass > 0) || !(totalMass > propMass)) throw new Error('Motor masses are invalid (total must exceed propellant).');
  const name = spec.name || 'Custom motor';
  return {
    id: spec.id || name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    name,
    mfr: spec.mfr || '',
    diameter: spec.diameter || 18,   // mm
    length: spec.length || 70,       // mm
    delays: spec.delays || [],       // seconds
    propMass,                        // kg
    totalMass,                       // kg (before ignition)
    curve,
    cum,
    totalImpulse,
    burnTime,
    maxThrust: Math.max(...curve.map((p) => p[1])),
    avgThrust: totalImpulse / burnTime,
    cls: motorClass(totalImpulse),
    source: spec.source || 'custom',
    approx: !!spec.approx,
  };
}

/** Thrust in newtons at time t after ignition (linear interpolation). */
export function thrustAt(m, t) {
  const c = m.curve;
  if (t < 0 || t >= c[c.length - 1][0]) return 0;
  for (let i = 1; i < c.length; i++) {
    if (t <= c[i][0]) {
      const [t0, f0] = c[i - 1];
      const [t1, f1] = c[i];
      return t1 === t0 ? f1 : f0 + ((f1 - f0) * (t - t0)) / (t1 - t0);
    }
  }
  return 0;
}

/** Impulse delivered between ignition and time t, in N s. */
export function impulseUpTo(m, t) {
  if (t <= 0) return 0;
  if (t >= m.burnTime) return m.totalImpulse;
  const c = m.curve;
  for (let i = 1; i < c.length; i++) {
    if (t <= c[i][0]) {
      const [t0, f0] = c[i - 1];
      const ft = thrustAt(m, t);
      return m.cum[i - 1] + 0.5 * (f0 + ft) * (t - t0);
    }
  }
  return m.totalImpulse;
}

/**
 * Parse a RASP .eng file (may hold several motors).
 * Header: name diameter(mm) length(mm) delays propellantMass(kg) totalMass(kg) manufacturer
 * @returns {object[]} motors
 */
export function parseENG(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const motors = [];
  let head = null;
  let curve = [];
  const finish = () => {
    if (!head) return;
    motors.push(makeMotor({ ...head, curve, source: 'imported .eng' }));
    head = null;
    curve = [];
  };
  for (const line of lines) {
    if (!line || line.startsWith(';')) continue;
    const tok = line.split(/\s+/);
    const isData = tok.length === 2 && tok.every((x) => Number.isFinite(Number(x)));
    if (isData && head) {
      curve.push([Number(tok[0]), Number(tok[1])]);
    } else if (tok.length >= 6) {
      finish();
      const delays = /^p$/i.test(tok[3]) ? [] : tok[3].split('-').map(Number).filter((x) => Number.isFinite(x));
      head = {
        name: tok[0],
        diameter: Number(tok[1]),
        length: Number(tok[2]),
        delays,
        propMass: Number(tok[4]),
        totalMass: Number(tok[5]),
        mfr: tok.slice(6).join(' '),
      };
    } else {
      throw new Error('Unrecognised line in .eng file: "' + line.slice(0, 40) + '"');
    }
  }
  finish();
  if (!motors.length) throw new Error('No motor found in that .eng file.');
  return motors;
}

// ---- Built-in approximate Estes motors -----------------------------------
// Typical black-powder shape: sharp peak, then a lower plateau, then a short tail.
const PROFILE = [[0, 0], [0.04, 0.6], [0.09, 1.0], [0.2, 0.45], [0.5, 0.38], [0.8, 0.36], [0.93, 0.3], [1.0, 0]];

// F15 has a lower, flatter peak than the small motors (about 25 N peak, 14 N average).
const PROFILE_F15 = [[0, 0], [0.03, 0.6], [0.05, 1.0], [0.12, 0.62], [0.3, 0.56], [0.9, 0.5], [0.97, 0.4], [1.0, 0]];

function shapedCurve(impulse, burn, profile = PROFILE) {
  const raw = profile.map(([f, r]) => [f * burn, r]);
  let area = 0;
  for (let i = 1; i < raw.length; i++) area += 0.5 * (raw[i][1] + raw[i - 1][1]) * (raw[i][0] - raw[i - 1][0]);
  const k = impulse / area;
  return raw.map(([t, r]) => [t, r * k]);
}

// name, diameter mm, length mm, total impulse N s, burn s, propellant g, total g, delays s
const SPECS = [
  ['A8', 18, 70, 2.5, 0.5, 3.1, 16.2, [3]],
  ['B6', 18, 70, 5.0, 0.83, 6.2, 18.8, [2, 4, 6]],
  ['C6', 18, 70, 10.0, 1.67, 12.3, 24.0, [3, 5, 7]],
  ['D12', 24, 70, 20.0, 1.67, 21.1, 43.8, [3, 5, 7]],
  ['E9', 24, 95, 28.0, 3.1, 35.0, 58.0, [4, 6, 8]],
  // F15 (29 mm): 49.61 N s, 3.45 s burn, 60 g propellant. Sold as separate -4 and -6 delay versions.
  ['F15-4', 29, 114, 49.61, 3.45, 60.0, 101.8, [4], PROFILE_F15],
  ['F15-6', 29, 114, 49.61, 3.45, 60.0, 103.8, [6], PROFILE_F15],
];

export const BUILTIN_MOTORS = SPECS.map(([n, d, len, I, burn, prop, tot, delays, prof]) =>
  makeMotor({
    id: 'estes-' + n.toLowerCase(),
    name: 'Estes ' + n,
    mfr: 'Estes (approximate curve)',
    diameter: d,
    length: len,
    delays,
    propMass: prop / 1000,
    totalMass: tot / 1000,
    curve: shapedCurve(I, burn, prof),
    source: 'built-in, approximate',
    approx: true,
  })
);
