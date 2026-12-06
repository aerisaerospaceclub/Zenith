// Side-view drawing of the rocket with CG and CP markers (SVG, styled by CSS classes).
const NS = 'http://www.w3.org/2000/svg';

export function noseRadius(shape, R, L, x) {
  const f = x / L;
  switch (shape) {
    case 'conical': return R * f;
    case 'parabolic': return R * (2 * f - f * f);
    case 'ellipsoid': return R * Math.sqrt(Math.max(0, 1 - (1 - f) ** 2));
    default: { // tangent ogive
      const rho = (R * R + L * L) / (2 * R);
      return Math.sqrt(Math.max(0, rho * rho - (L - x) ** 2)) + R - rho;
    }
  }
}

/**
 * @param {SVGElement} svg
 * @param {object} rocket
 * @param {{cp:number,cgLift:number,cgBurn:number,calLift:number}} m  positions in mm from the nose tip
 * @param {object} motor
 */
export function drawRocket(svg, rocket, m, motor) {
  const { nose, body, fins } = rocket;
  const R = body.diameter / 2;
  const L = nose.length + body.length;
  const W = 1000, padX = 40;
  let k = (W - 2 * padX) / L;
  const half = R + Math.max(fins.span, 0);
  const maxH = 300;
  k = Math.min(k, (maxH - 70) / (2 * half));
  const rocketW = L * k;
  const x0 = (W - rocketW) / 2;
  const H = Math.max(180, 2 * half * k + 90);
  const cy = H / 2 - 6;
  const X = (mm) => x0 + mm * k;
  const Y = (mm) => cy - mm * k;

  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.replaceChildren();
  const el = (tag, attrs, parent = svg) => {
    const e = document.createElementNS(NS, tag);
    for (const [a, v] of Object.entries(attrs)) e.setAttribute(a, v);
    parent.appendChild(e);
    return e;
  };

  // fins (behind the body)
  const Xb = L - (fins.offset || 0) - fins.root;
  for (const sgn of [1, -1]) {
    const pts = [
      [Xb, R], [Xb + fins.sweep, R + fins.span], [Xb + fins.sweep + fins.tip, R + fins.span], [Xb + fins.root, R],
    ].map(([a, b]) => `${X(a)},${Y(sgn * b)}`).join(' ');
    el('polygon', { points: pts, class: 'rk-fin' });
  }
  // body tube
  el('rect', { x: X(nose.length), y: Y(R), width: body.length * k, height: 2 * R * k, class: 'rk-body' });
  // motor
  const mAft = L + (rocket.motorOverhang || 0);
  el('rect', { x: X(mAft - motor.length), y: Y(motor.diameter / 2), width: motor.length * k, height: motor.diameter * k, class: 'rk-motor' });
  // nose
  const top = [], bot = [];
  for (let i = 0; i <= 40; i++) {
    const x = (nose.length * i) / 40;
    const r = noseRadius(nose.shape, R, nose.length, x);
    top.push(`${X(x)},${Y(r)}`); bot.unshift(`${X(x)},${Y(-r)}`);
  }
  el('polygon', { points: top.concat(bot).join(' '), class: 'rk-nose' });

  // CG / CP
  const cpx = X(m.cp), cgx = X(m.cgLift), cbx = X(m.cgBurn);
  const yTop = Y(half) - 16, yBot = Y(-half) + 18;
  el('line', { x1: cpx, x2: cpx, y1: yTop + 6, y2: yBot - 6, class: 'rk-guide rk-guide-cp' });
  el('line', { x1: cgx, x2: cgx, y1: yTop + 6, y2: yBot - 6, class: 'rk-guide' });
  el('circle', { cx: cbx, cy, r: 6, class: 'rk-cg-burn' });
  const cg = el('g', { class: 'rk-cg' });
  el('circle', { cx: cgx, cy, r: 8 }, cg);
  el('path', { d: `M${cgx - 8},${cy} H${cgx + 8} M${cgx},${cy - 8} V${cy + 8}` }, cg);
  el('circle', { cx: cpx, cy, r: 8, class: 'rk-cp' });
  const label = (x, y, text, cls, anchor = 'middle') => {
    const t = el('text', { x, y, class: cls, 'text-anchor': anchor });
    t.textContent = text;
  };
  label(cpx, yTop, 'CP', 'rk-label rk-label-cp');
  label(cgx, yBot, 'CG (liftoff)', 'rk-label');
  label(cbx, yTop, 'burnout CG', 'rk-label rk-label-dim', cbx < cgx ? 'end' : 'start');
  // margin dimension line
  const dy = yBot + 8;
  const a = Math.min(cpx, cgx), b = Math.max(cpx, cgx);
  el('line', { x1: a, x2: b, y1: dy, y2: dy, class: 'rk-dim' });
  label((a + b) / 2, dy + 16, `${m.calLift.toFixed(2)} cal`, 'rk-label rk-label-dim');
  // scale bar: 50 mm
  const sb = 50 * k;
  el('line', { x1: padX, x2: padX + sb, y1: H - 14, y2: H - 14, class: 'rk-dim' });
  label(padX + sb + 8, H - 10, '50 mm', 'rk-label rk-label-dim', 'start');
}
