// Barrowman (1967) subsonic centre of pressure for nose cone + body tube + fins.
// Lengths are in millimetres, measured from the nose tip. Transitions and
// boat-tails are not modelled yet (see the roadmap).

// Centre-of-pressure position as a fraction of nose length (CN = 2 for all shapes).
export const NOSE_K = { conical: 2 / 3, ogive: 0.466, parabolic: 0.5, ellipsoid: 1 / 3 };

export function barrowman(r) {
  const d = r.body.diameter;
  const Ln = r.nose.length;
  const Lb = r.body.length;
  const parts = [];

  parts.push({ name: 'Nose cone', cn: 2, x: (NOSE_K[r.nose.shape] ?? NOSE_K.ogive) * Ln });

  const { count: N, root: Cr, tip: Ct, span: s, sweep: Xr } = r.fins;
  const offset = r.fins.offset || 0;
  if (N > 0 && s > 0 && Cr > 0) {
    const Xb = Ln + Lb - offset - Cr;                 // nose tip to fin root leading edge
    const R = d / 2;
    const Lm = Math.hypot(s, Xr + Ct / 2 - Cr / 2);   // length of the mid-chord line
    const cn = ((1 + R / (s + R)) * (4 * N * (s / d) ** 2)) / (1 + Math.sqrt(1 + ((2 * Lm) / (Cr + Ct)) ** 2));
    const x = Xb + (Xr / 3) * ((Cr + 2 * Ct) / (Cr + Ct)) + (1 / 6) * (Cr + Ct - (Cr * Ct) / (Cr + Ct));
    parts.push({ name: `Fins (${N})`, cn, x });
  }

  const cn = parts.reduce((a, p) => a + p.cn, 0);
  const cp = parts.reduce((a, p) => a + p.cn * p.x, 0) / cn;
  return { cn, cp, parts };
}

/** Stability margin in calibers (body diameters). Positive = CP behind CG = stable. */
export function stabilityCalibers(cp, cg, diameter) {
  return (cp - cg) / diameter;
}
