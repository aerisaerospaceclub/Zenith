// Run with: node tests/run.mjs   (no dependencies)
import assert from 'node:assert/strict';
import { isa, pressureToAltitude, G0 } from '../js/atmosphere.js';
import { BUILTIN_MOTORS, makeMotor, parseENG, thrustAt, impulseUpTo } from '../js/motors.js';
import { barrowman, stabilityCalibers } from '../js/barrowman.js';
import { defaultRocket, massAndCg, estimateCd, validateRocket } from '../js/rocket.js';
import { simulate, idealDelay } from '../js/sim.js';
import { sampleBarometer, runDetector } from '../js/detector.js';
import { parseFlightLog, analyzeLog, calibrateCd } from '../js/flightlog.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + e.message); }
}
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} expected ${b} +/- ${tol}, got ${a}`);
const relNear = (a, b, rel, msg) => near(a, b, Math.abs(b) * rel, msg);

const env = { siteAlt: 0, dT: 0, wind: 0, railLength: 1, tiltDeg: 0, deployMode: 'delay', delay: 5, chute: { diameter: 0.3, cd: 0.8 } };
const C6 = BUILTIN_MOTORS.find((m) => m.id === 'estes-c6');

console.log('Atmosphere');
test('sea level density 1.225 kg/m3', () => near(isa(0).rho, 1.225, 0.001));
test('11 km: 216.65 K, 22632 Pa, 0.3639 kg/m3', () => {
  const a = isa(11000);
  near(a.T, 216.65, 0.01); near(a.p, 22632, 5); near(a.rho, 0.3639, 0.001);
});
test('pressure to altitude round trip', () => near(pressureToAltitude(isa(5000).p), 5000, 1));
test('speed of sound at sea level 340.3 m/s', () => near(isa(0).a, 340.3, 0.2));

console.log('Motors');
test('built-in curves integrate to the nominal impulse', () => {
  const nominal = { 'estes-a8': 2.5, 'estes-b6': 5, 'estes-c6': 10, 'estes-d12': 20, 'estes-e9': 28, 'estes-f15-4': 49.61, 'estes-f15-6': 49.61 };
  for (const m of BUILTIN_MOTORS) near(m.totalImpulse, nominal[m.id], 1e-9, m.id);
});
test('cumulative impulse reaches the total at burnout', () => near(impulseUpTo(C6, C6.burnTime), C6.totalImpulse, 1e-9));
test('thrust is zero after burnout', () => assert.equal(thrustAt(C6, C6.burnTime + 0.01), 0));
test('class letters', () => assert.deepEqual(BUILTIN_MOTORS.map((m) => m.cls), ['A', 'B', 'C', 'D', 'E', 'F', 'F']));
test('F15 variants differ only in delay and mass', () => {
  const f4 = BUILTIN_MOTORS.find((m) => m.id === 'estes-f15-4'), f6 = BUILTIN_MOTORS.find((m) => m.id === 'estes-f15-6');
  assert.deepEqual(f4.delays, [4]); assert.deepEqual(f6.delays, [6]);
  assert.equal(f4.diameter, 29); assert.ok(f6.totalMass > f4.totalMass);
  const pk = Math.max(...f4.curve.map((c) => c[1])); assert.ok(pk > 22 && pk < 30, 'peak ' + pk);
});
test('parses a RASP .eng file', () => {
  const [m] = parseENG('; test\nC6 18 70 3-5-7 0.0123 0.024 Estes\n   0.04 14.0\n   0.2 5.0\n   1.6 5.5\n   1.7 0.0\n');
  assert.equal(m.name, 'C6'); assert.deepEqual(m.delays, [3, 5, 7]);
  near(m.propMass, 0.0123, 1e-12); assert.equal(m.curve[0][0], 0); // t=0 point added
  assert.ok(m.totalImpulse > 5 && m.totalImpulse < 12);
});
test('rejects a bad .eng file', () => assert.throws(() => parseENG('hello world')));

console.log('Barrowman');
test('nose cone alone: CP at 0.466 L for an ogive', () => {
  const r = defaultRocket(); r.fins.span = 0;
  const b = barrowman(r); near(b.cp, 0.466 * r.nose.length, 1e-9);
});
test('fin CP matches a hand calculation (BT-50 sport rocket)', () => {
  // Hand-worked from Barrowman: CN_fins = 15.44 at x = 300.8 mm, nose CN = 2 at 37.28 mm -> CP = 270.6 mm
  const b = barrowman(defaultRocket());
  near(b.parts[1].cn, 15.44, 0.05); near(b.parts[1].x, 300.8, 0.2); near(b.cp, 270.6, 0.3);
});
test('moving the fins aft moves the CP aft', () => {
  const r = defaultRocket(); const a = barrowman(r).cp;
  r.fins.offset = -10; assert.ok(barrowman(r).cp > a);
});
test('default rocket is stable at liftoff and burnout', () => {
  const r = defaultRocket(); const cp = barrowman(r).cp;
  for (const t of [0, C6.burnTime]) {
    const { cg } = massAndCg(r, C6, t);
    const cal = stabilityCalibers(cp, cg, r.body.diameter);
    assert.ok(cal > 1 && cal < 4, `margin ${cal} at t=${t}`);
  }
});
test('CG moves forward as propellant burns', () => {
  const r = defaultRocket(); assert.ok(massAndCg(r, C6, C6.burnTime).cg < massAndCg(r, C6, 0).cg);
});
test('default rocket validates; broken one does not', () => {
  assert.equal(validateRocket(defaultRocket()).length, 0);
  const r = defaultRocket(); r.body.diameter = 0; assert.ok(validateRocket(r).length > 0);
});
test('drag estimate is in a plausible range', () => { const c = estimateCd(defaultRocket()); assert.ok(c > 0.4 && c < 0.9, String(c)); });

console.log('Flight simulation');
test('vacuum flight matches the closed-form rocket equation', () => {
  // Constant thrust F for tb, no drag, vertical, constant g.
  const F = 20, tb = 1, mp = 0.01, m0 = 0.1;
  const motor = makeMotor({ name: 'test', curve: [[0, F], [tb, F]], propMass: mp, totalMass: 0.03, diameter: 18, length: 70 });
  const rocket = defaultRocket(); rocket.masses = [{ label: 'x', mass: 70, pos: 100 }]; rocket.cd = 0;
  const e = { ...env, railLength: 0, deployMode: 'none' };
  const sim = simulate(rocket, motor, e, { dt: 0.001, stopAtApogee: true });
  const mdot = mp / tb, ve = F / mdot, u = 1 - (mdot * tb) / m0;
  const vb = -ve * Math.log(u) - G0 * tb;
  const hb = ve * (m0 / mdot) * (u * Math.log(u) - u + 1) - 0.5 * G0 * tb * tb;
  const apogee = hb + (vb * vb) / (2 * G0);
  relNear(sim.stats.apogee, apogee, 0.003, 'apogee');
  relNear(sim.stats.maxSpeed, vb, 0.003, 'burnout speed');
});
test('default rocket on a C6 gives a sensible flight', () => {
  const s = simulate(defaultRocket(), C6, env).stats;
  assert.ok(s.apogee > 120 && s.apogee < 450, 'apogee ' + s.apogee);
  assert.ok(s.maxSpeed > 40 && s.maxSpeed < 160, 'max speed ' + s.maxSpeed);
  assert.ok(s.railExitSpeed > 8, 'rail exit ' + s.railExitSpeed);
  assert.ok(s.flightTime > 20 && s.flightTime < 120, 'flight time ' + s.flightTime);
  assert.ok(s.maxMach < 0.5, 'mach ' + s.maxMach);
});
test('descent speed under the parachute matches terminal velocity', () => {
  const r = defaultRocket(); const sim = simulate(r, C6, env);
  const m = massAndCg(r, C6, 99).mass;
  const CdS = 0.8 * Math.PI * 0.15 ** 2 + r.cd * Math.PI * (r.body.diameter / 2000) ** 2;
  const vt = Math.sqrt((2 * m * G0) / (isa(0).rho * CdS));
  relNear(sim.stats.descentRate, vt, 0.06, 'descent rate');
});
test('more drag means a lower apogee', () => {
  const lo = simulate(defaultRocket(), C6, env, { cd: 0.4, stopAtApogee: true }).stats.apogee;
  const hi = simulate(defaultRocket(), C6, env, { cd: 0.9, stopAtApogee: true }).stats.apogee;
  assert.ok(lo > hi);
});
test('a bigger motor flies higher', () => {
  const a = simulate(defaultRocket(), BUILTIN_MOTORS[1], env, { stopAtApogee: true }).stats.apogee;
  const c = simulate(defaultRocket(), C6, env, { stopAtApogee: true }).stats.apogee;
  assert.ok(c > a);
});
test('thinner air at a high launch site gives a higher apogee', () => {
  const sea = simulate(defaultRocket(), C6, env, { stopAtApogee: true }).stats.apogee;
  const high = simulate(defaultRocket(), C6, { ...env, siteAlt: 2000 }, { stopAtApogee: true }).stats.apogee;
  assert.ok(high > sea);
});
test('wind makes the rocket land downwind', () => {
  const s = simulate(defaultRocket(), C6, { ...env, wind: 5 }).stats;
  assert.ok(s.landingDistance > 20, 'drift ' + s.landingDistance);
});
test('a rocket too heavy for the motor does not lift off', () => {
  const r = defaultRocket(); r.masses[0].mass = 2000;
  assert.ok(simulate(r, BUILTIN_MOTORS[0], env).flags.noLiftoff);
});
test('ideal delay lies between 0 and the flight time to apogee', () => {
  const d = idealDelay(defaultRocket(), C6, env); assert.ok(d > 1 && d < 15, 'delay ' + d);
});
test('parachute deploying at apogee is gentler than a long delay', () => {
  const near = simulate(defaultRocket(), C6, { ...env, deployMode: 'apogee' }).events.deploy.speed;
  const late = simulate(defaultRocket(), C6, { ...env, delay: 12 }).events.deploy.speed;
  assert.ok(near < late);
});

console.log('Apogee detector');
test('detects apogee within 1 s on clean data', () => {
  const sim = simulate(defaultRocket(), C6, { ...env, deployMode: 'apogee' });
  const smp = sampleBarometer(sim, 25, 0, 1);
  const r = runDetector(smp, { window: 5, consecutive: 4, margin: 0.3, launchThreshold: 5, lockout: C6.burnTime });
  assert.ok(r.detected, 'no detection');
  near(r.detected.t, sim.stats.tApogee, 1.0, 'detect time');
  near(r.detected.maxAlt, sim.stats.apogee, 1.5, 'detected altitude');
});
test('detects apogee on noisy data without firing early', () => {
  const sim = simulate(defaultRocket(), C6, { ...env, deployMode: 'apogee' });
  for (let seed = 1; seed <= 20; seed++) {
    const smp = sampleBarometer(sim, 25, 0.3, seed);
    const r = runDetector(smp, { window: 5, consecutive: 4, margin: 0.5, launchThreshold: 5, lockout: C6.burnTime });
    assert.ok(r.detected, 'seed ' + seed + ' missed apogee');
    assert.ok(r.detected.t > sim.stats.tApogee - 0.2, `seed ${seed} fired early: ${r.detected.t} vs ${sim.stats.tApogee}`);
    assert.ok(r.detected.t < sim.stats.tApogee + 1.5, `seed ${seed} fired late: ${r.detected.t}`);
  }
});

console.log('Flight log');
test('parses time/altitude with unit suffixes', () => {
  const l = parseFlightLog('t_ms,alt_ft\n0,0\n100,3\n200,10\n300,20\n');
  near(l.t[3], 0.3, 1e-9); near(l.alt[3], 6.096, 1e-6);
});
test('parses pressure logs', () => {
  const l = parseFlightLog('time_s,pressure_pa\n0,101325\n1,101325\n2,100000\n3,99000\n');
  assert.equal(l.kind, 'pressure'); assert.ok(l.alt[3] > l.alt[0]);
});
test('rejects a log with no recognisable columns', () => assert.throws(() => parseFlightLog('a,b\n1,2\n2,3\n3,4\n4,5\n')));
test('analysis recovers a known offset and apogee error', () => {
  const sim = simulate(defaultRocket(), C6, env);
  const rows = ['time_s,altitude_m'];
  for (let t = -1; t < sim.stats.tApogee + 5; t += 0.05) rows.push(`${(t + 1).toFixed(3)},${((t < 0 ? 0 : 0.9 * interpZ(sim, t)) + 30).toFixed(3)}`);
  const a = analyzeLog(parseFlightLog(rows.join('\n')), sim);
  near(a.apogee, 0.9 * sim.stats.apogee, 1, 'apogee');
  near(a.offset, 1, 0.15, 'offset');
  near(a.apogeeErrorPct, 100 * (1 / 0.9 - 1), 1.5, 'apogee error');
});
function interpZ(sim, t) { let i = 0; while (i < sim.t.length - 1 && sim.t[i + 1] < t) i++; return sim.z[i]; }
test('drag calibration recovers a known Cd', () => {
  const r = defaultRocket();
  const target = simulate(r, C6, env, { cd: 0.7, stopAtApogee: true }).stats.apogee;
  const cd = calibrateCd((c) => simulate(r, C6, env, { cd: c, stopAtApogee: true }).stats.apogee, target);
  near(cd, 0.7, 0.01);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
