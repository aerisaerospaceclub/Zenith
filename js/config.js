// Thresholds used by the "checks" list. Change them here; nothing else needs editing.
// These are common rules of thumb, not safety guarantees. Follow your club's and
// your country's model rocketry safety rules.
export const CHECKS = {
  minStability: 1.0,   // calibers at liftoff; below this the rocket is marginal/unstable
  maxStability: 3.0,   // above this the rocket is "overstable" and weathercocks hard
  minRailExitSpeed: 12, // m/s
  minThrustToWeight: 5, // average thrust / liftoff weight
  maxMach: 0.5,        // the constant-Cd model loses accuracy above this
  maxDeploySpeed: 15,  // m/s relative airspeed when the parachute opens
  maxDescentRate: 8,   // m/s at landing
};
