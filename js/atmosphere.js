// International Standard Atmosphere (troposphere + lower stratosphere), SI units.
export const G0 = 9.80665;       // m/s^2
const R_AIR = 287.058;           // J/(kg K)
const GAMMA = 1.4;

/**
 * Air state at a height above mean sea level.
 * @param {number} hMSL metres above sea level
 * @param {number} dT   temperature offset from the standard day, kelvin
 * @returns {{T:number,p:number,rho:number,a:number}}
 */
export function isa(hMSL, dT = 0) {
  const h = Math.max(-500, Math.min(hMSL, 20000));
  let T, p;
  if (h <= 11000) {
    T = 288.15 - 0.0065 * h;
    p = 101325 * Math.pow(T / 288.15, 5.25588);
  } else {
    T = 216.65;
    p = 22632.06 * Math.exp((-G0 * (h - 11000)) / (R_AIR * 216.65));
  }
  const T_actual = T + dT;
  return {
    T: T_actual,
    p,
    rho: p / (R_AIR * T_actual),
    a: Math.sqrt(GAMMA * R_AIR * T_actual),
  };
}

/** Pressure (Pa) to ISA altitude (m). Troposphere only (below 11 km). */
export function pressureToAltitude(p) {
  return 44330.77 * (1 - Math.pow(p / 101325, 0.1902632));
}
