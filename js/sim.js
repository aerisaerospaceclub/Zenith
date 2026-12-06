// Flight simulator: 2-D point mass (downrange x, altitude z), RK4, SI units.
//
// What it models
//  - thrust curve with propellant mass loss
//  - ISA atmosphere (site altitude and temperature offset)
//  - constant-Cd drag on the body, parachute drag with a short opening ramp
//  - launch rail, launch tilt, steady horizontal wind
//  - simplified weathercocking: the thrust axis turns from the rail direction
//    towards the airflow direction as airspeed rises from 5 to 20 m/s
//
// What it does NOT model yet (see roadmap): pitch dynamics (6-DOF), Mach-dependent
// drag, gusts, parachute oscillation, spin, fin flutter. Treat results above
// about Mach 0.5 with caution.
import { isa, G0 } from './atmosphere.js';
import { thrustAt, impulseUpTo } from './motors.js';
import { dryMassKg } from './rocket.js';

const smoothstep = (e0, e1, x) => {
  const k = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return k * k * (3 - 2 * k);
};

/**
 * @param {object} rocket  see rocket.js
 * @param {object} motor   see motors.js
 * @param {object} env     { siteAlt m, dT K, wind m/s (towards +x), railLength m, tiltDeg (into the wind),
 *                           deployMode 'delay'|'apogee'|'time'|'none', delay s, deployTime s,
 *                           chute: { diameter m, cd } }
 * @param {object} opts    { dt s, cd, stopAtApogee, maxTime s }
 */
export function simulate(rocket, motor, env, opts = {}) {
  const dt = opts.dt ?? 0.005;
  const d = rocket.body.diameter / 1000;
  const A = (Math.PI * d * d) / 4;
  const CdA = (opts.cd ?? rocket.cd) * A;
  const th = ((env.tiltDeg || 0) * Math.PI) / 180;
  const u0x = -Math.sin(th); // tilt is into the wind, wind blows towards +x
  const u0z = Math.cos(th);
  const wind = env.wind || 0;
  const siteAlt = env.siteAlt || 0;
  const dT = env.dT || 0;
  const railLen = Math.max(0, env.railLength || 0);
  const dry = dryMassKg(rocket);
  const burn = motor.burnTime;
  const mAt = (t) => dry + motor.totalMass - (motor.propMass * impulseUpTo(motor, t)) / motor.totalImpulse;

  const mode = env.deployMode || 'delay';
  const chuteCdS = env.chute ? env.chute.cd * Math.PI * (env.chute.diameter / 2) ** 2 : 0;
  let tDep = Infinity;
  if (mode === 'delay') tDep = burn + (env.delay ?? 0);
  else if (mode === 'time') tDep = env.deployTime ?? Infinity;
  const OPEN_TIME = 0.4; // s, linear opening ramp
  const open = (t) => (t <= tDep ? 0 : Math.min(1, (t - tDep) / OPEN_TIME));

  function axis(rx, rz, sp) {
    if (sp < 1e-6) return [u0x, u0z];
    const w = smoothstep(5, 20, sp);
    const ax = (1 - w) * u0x + (w * rx) / sp;
    const az = (1 - w) * u0z + (w * rz) / sp;
    const n = Math.hypot(ax, az);
    return n > 1e-9 ? [ax / n, az / n] : [u0x, u0z];
  }

  let extra = { T: 0, D: 0, m: 0, mach: 0, sp: 0 };
  function dFree(t, x, z, vx, vz) {
    const m = mAt(t);
    const atm = isa(siteAlt + (z > 0 ? z : 0), dT);
    const rx = vx - wind;
    const rz = vz;
    const sp = Math.hypot(rx, rz);
    const T = thrustAt(motor, t);
    let nx = u0x;
    let nz = u0z;
    if (sp > 1e-6) { nx = rx / sp; nz = rz / sp; }
    const [ax, az] = axis(rx, rz, sp);
    const D = 0.5 * atm.rho * sp * sp * (CdA + open(t) * chuteCdS);
    extra = { T, D, m, mach: sp / atm.a, sp };
    return [vx, vz, (T * ax - D * nx) / m, (T * az - D * nz) / m - G0];
  }

  function aRail(t, s, vs) {
    const m = mAt(t);
    const atm = isa(siteAlt + s * u0z, dT);
    const vrel = vs - wind * u0x;
    const D = 0.5 * atm.rho * CdA * Math.abs(vrel) * vrel;
    let a = (thrustAt(motor, t) - D) / m - G0 * u0z;
    if (s <= 0 && vs <= 0 && a < 0) a = 0; // sits on the pad until thrust beats weight
    return a;
  }

  const out = { t: [], x: [], z: [], vz: [], speed: [], accG: [], mach: [], thrust: [], mass: [] };
  const push = (t, x, z, vx, vz, ex) => {
    out.t.push(t); out.x.push(x); out.z.push(z); out.vz.push(vz);
    out.speed.push(Math.hypot(vx, vz));
    out.accG.push((ex.T - ex.D) / (ex.m * G0));
    out.mach.push(ex.mach); out.thrust.push(ex.T); out.mass.push(ex.m);
  };

  let t = 0, s = 0, vs = 0, x = 0, z = 0, vx = 0, vz = 0;
  let rail = railLen > 0;
  const ev = {};
  const flags = { noLiftoff: false, noRailExit: false };
  let zmax = -Infinity;
  const maxTime = opts.maxTime ?? 1500;
  const m0 = mAt(0);

  while (t < maxTime) {
    if (rail) { x = s * u0x; z = s * u0z; vx = vs * u0x; vz = vs * u0z; }
    dFree(t, x, z, vx, vz); // fills `extra` for recording
    push(t, x, z, vx, vz, extra);

    if (!ev.burnout && t >= burn) ev.burnout = { t, z, speed: Math.hypot(vx, vz) };
    if (z > zmax) { zmax = z; ev.apogee = { t, z, x }; }
    if (mode === 'apogee' && tDep === Infinity && !rail && t > burn && vz <= 0 && z > 0) tDep = t;
    if (!ev.deploy && tDep < Infinity && t >= tDep) ev.deploy = { t, z, speed: extra.sp, vz };
    if (opts.stopAtApogee && !rail && t > 0.05 && vz < 0) break;
    if (rail && t > burn + 0.3 && vs <= 0.01) {
      if (s <= 0) flags.noLiftoff = true; else flags.noRailExit = true;
      break;
    }

    const px = x, pz = z, pt = t;
    if (rail) {
      const k1s = vs, k1v = aRail(t, s, vs);
      const k2s = vs + 0.5 * dt * k1v, k2v = aRail(t + 0.5 * dt, s + 0.5 * dt * k1s, vs + 0.5 * dt * k1v);
      const k3s = vs + 0.5 * dt * k2v, k3v = aRail(t + 0.5 * dt, s + 0.5 * dt * k2s, vs + 0.5 * dt * k2v);
      const k4s = vs + dt * k3v, k4v = aRail(t + dt, s + dt * k3s, vs + dt * k3v);
      s += (dt / 6) * (k1s + 2 * k2s + 2 * k3s + k4s);
      vs += (dt / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);
      if (s < 0) { s = 0; if (vs < 0) vs = 0; }
      t += dt;
      if (s >= railLen) {
        ev.railExit = { t, speed: vs };
        rail = false;
        x = s * u0x; z = s * u0z; vx = vs * u0x; vz = vs * u0z;
      }
      continue;
    }

    const y = [x, z, vx, vz];
    const step = (k, h) => [y[0] + h * k[0], y[1] + h * k[1], y[2] + h * k[2], y[3] + h * k[3]];
    const k1 = dFree(t, ...y);
    const k2 = dFree(t + dt / 2, ...step(k1, dt / 2));
    const k3 = dFree(t + dt / 2, ...step(k2, dt / 2));
    const k4 = dFree(t + dt, ...step(k3, dt));
    x += (dt / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]);
    z += (dt / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]);
    vx += (dt / 6) * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]);
    vz += (dt / 6) * (k1[3] + 2 * k2[3] + 2 * k3[3] + k4[3]);
    t += dt;

    if (z < 0 && t > 0.5) {
      const f = pz / (pz - z);
      ev.landing = { t: pt + f * dt, x: px + f * (x - px), vz, speed: Math.hypot(vx, vz) };
      push(ev.landing.t, ev.landing.x, 0, vx, vz, extra);
      break;
    }
  }

  const burnIdx = out.t.findIndex((tt) => tt > burn);
  const poweredEnd = burnIdx < 0 ? out.t.length : burnIdx;
  const maxOf = (arr, n = arr.length) => { let m = -Infinity; for (let i = 0; i < n; i++) if (arr[i] > m) m = arr[i]; return m; };
  const stats = {
    liftoffMass: m0,
    apogee: ev.apogee ? ev.apogee.z : 0,
    tApogee: ev.apogee ? ev.apogee.t : 0,
    maxSpeed: maxOf(out.speed),
    maxMach: maxOf(out.mach),
    maxAccelG: maxOf(out.accG, poweredEnd),
    railExitSpeed: ev.railExit ? ev.railExit.speed : null,
    twrAvg: motor.avgThrust / (m0 * G0),
    twrPeak: motor.maxThrust / (m0 * G0),
    flightTime: ev.landing ? ev.landing.t : null,
    landingDistance: ev.landing ? ev.landing.x : null,
    descentRate: ev.landing ? -ev.landing.vz : null,
  };
  return { ...out, events: ev, stats, flags, dt };
}

/** Delay (s after burnout) that would put the parachute out exactly at apogee. */
export function idealDelay(rocket, motor, env) {
  const r = simulate(rocket, motor, { ...env, deployMode: 'none' }, { stopAtApogee: true });
  return Math.max(0, r.stats.tApogee - motor.burnTime);
}
