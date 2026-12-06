// Rocket description, mass/CG bookkeeping and a rough drag estimate.
// Units: lengths in mm, masses of parts in g (as typed by the user).
// Functions that return kg or m say so.
import { impulseUpTo } from './motors.js';

export const NOSE_SHAPES = {
  ogive: 'Tangent ogive',
  conical: 'Conical',
  parabolic: 'Parabolic',
  ellipsoid: 'Ellipsoid',
};

/** A generic BT-50 sized sport rocket. Replace with your own numbers. */
export function defaultRocket() {
  return {
    name: 'Sport rocket (BT-50 class)',
    nose: { shape: 'ogive', length: 80 },
    body: { diameter: 24.8, length: 250 },
    fins: { count: 3, root: 50, tip: 25, span: 40, sweep: 25, offset: 0 },
    motorOverhang: 0, // mm the motor sticks out past the aft end of the body
    masses: [
      // pos = distance from the nose tip to that part's balance point, mm
      { label: 'Nose cone', mass: 8, pos: 48 },
      { label: 'Body tube', mass: 12, pos: 205 },
      { label: 'Fin set', mass: 5, pos: 302 },
      { label: 'Parachute, wadding, shock cord', mass: 6, pos: 140 },
      { label: 'Motor mount and hook', mass: 4, pos: 310 },
      { label: 'Avionics in nose cone', mass: 0, pos: 55 },
      { label: 'Nose ballast', mass: 0, pos: 20 },
    ],
    cd: 0.56,
  };
}

export const totalLength = (r) => r.nose.length + r.body.length; // mm

export const dryMassKg = (r) => r.masses.reduce((s, m) => s + (Number(m.mass) || 0), 0) / 1000;

/** Motor balance point, mm from nose tip (motor aft end is flush with the body plus overhang). */
export const motorCgMm = (r, motor) => totalLength(r) + (r.motorOverhang || 0) - motor.length / 2;

/**
 * Total mass (kg) and centre of gravity (mm from nose tip) at time t after ignition.
 * The motor balance point is held at its geometric centre while propellant burns.
 */
export function massAndCg(r, motor, t) {
  const dry = dryMassKg(r);
  const dryMoment = r.masses.reduce((s, m) => s + (Number(m.mass) || 0) * (Number(m.pos) || 0), 0) / 1000;
  const used = (motor.propMass * impulseUpTo(motor, t)) / motor.totalImpulse;
  const mMotor = motor.totalMass - used;
  const mass = dry + mMotor;
  return { mass, cg: (dryMoment + mMotor * motorCgMm(r, motor)) / mass, dry, dryCg: dry > 0 ? dryMoment / dry : 0 };
}

/**
 * Rough whole-rocket drag coefficient: skin friction on all wetted area plus
 * base drag plus a small allowance for fin/nose pressure drag.
 * This is only a starting guess. Calibrate it from real flights.
 */
export function estimateCd(r) {
  const d = r.body.diameter / 1000;
  const A = (Math.PI * d * d) / 4;
  const wetBody = Math.PI * d * (r.body.length / 1000);
  const wetNose = 0.72 * Math.PI * d * (r.nose.length / 1000);
  const f = r.fins;
  const wetFins = 2 * f.count * 0.5 * ((f.root + f.tip) / 1000) * (f.span / 1000);
  const Cf = 0.006;
  const cd = (Cf * (wetBody + wetNose + wetFins)) / A + 0.12 + 0.03;
  return Math.round(cd * 100) / 100;
}

/** Returns a list of problems (empty if the description is usable). */
export function validateRocket(r) {
  const p = [];
  const pos = (v) => Number.isFinite(v) && v > 0;
  if (!pos(r.nose.length)) p.push('Nose length must be greater than 0.');
  if (!pos(r.body.diameter)) p.push('Body diameter must be greater than 0.');
  if (!pos(r.body.length)) p.push('Body length must be greater than 0.');
  if (!(r.fins.count >= 3)) p.push('Use 3 or 4 fins.');
  if (!pos(r.fins.root) || !pos(r.fins.span)) p.push('Fin root chord and span must be greater than 0.');
  if (!(r.fins.tip >= 0)) p.push('Fin tip chord cannot be negative.');
  if (!(dryMassKg(r) > 0)) p.push('Add at least one part with a mass.');
  if (!pos(r.cd)) p.push('Drag coefficient must be greater than 0.');
  return p;
}
