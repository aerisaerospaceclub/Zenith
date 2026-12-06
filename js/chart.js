// Minimal canvas line chart: axes, grid, several series, markers, hover read-out.
// Colours come from the CSS tokens so light and dark themes both work.

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';

function niceTicks(min, max, count = 5) {
  if (!(max > min)) max = min + 1;
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3.5 ? 2 : norm < 7.5 ? 5 : 10) * mag;
  const ticks = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return { ticks, step };
}

const fmtTick = (v, step) => (step >= 1 ? String(Math.round(v)) : v.toFixed(Math.max(0, -Math.floor(Math.log10(step)))));

function lookup(xs, ys, x) {
  const n = xs.length;
  if (!n || x < xs[0] || x > xs[n - 1]) return null;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
  const f = (x - xs[lo]) / (xs[hi] - xs[lo] || 1);
  return ys[lo] + f * (ys[hi] - ys[lo]);
}

function thin(xs, ys, max = 1500) {
  const n = xs.length;
  if (n <= max) return [xs, ys];
  const k = Math.ceil(n / max);
  const X = [], Y = [];
  for (let i = 0; i < n; i += k) { X.push(xs[i]); Y.push(ys[i]); }
  if ((n - 1) % k) { X.push(xs[n - 1]); Y.push(ys[n - 1]); }
  return [X, Y];
}

/**
 * cfg: { series:[{name,x,y,color,width,dash,dots}], markers:[{x,y,label}],
 *        xLabel, yLabel, xUnit, yUnit, xMin,xMax,yMin,yMax, decimals }
 * colors are token names: 'accent' | 'measured' | 'ink' | 'muted' | 'good'
 */
export function drawChart(canvas, cfg, hoverX = null) {
  canvas.__cfg = cfg;
  if (!canvas.__wired) wire(canvas);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = canvas.clientWidth, H = canvas.clientHeight;
  if (!W || !H) return;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);

  const ink = css('--ink'), muted = css('--muted'), grid = css('--grid'), surface = css('--surface');
  const col = (n) => css('--' + (n || 'accent'));
  const pad = { l: 50, r: 14, t: 26, b: 36 };
  const pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;

  const all = cfg.series.filter((s) => s.x && s.x.length);
  const lo = (a) => a.reduce((m, v) => (v < m ? v : m), Infinity);
  const hi = (a) => a.reduce((m, v) => (v > m ? v : m), -Infinity);
  let xMin = cfg.xMin ?? lo(all.map((s) => lo(s.x)));
  let xMax = cfg.xMax ?? hi(all.map((s) => hi(s.x)));
  let yMin = cfg.yMin ?? Math.min(0, lo(all.map((s) => lo(s.y))));
  let yMax = cfg.yMax ?? hi(all.map((s) => hi(s.y)));
  if (!(yMax > yMin)) yMax = yMin + 1;
  const ty = niceTicks(yMin, yMax, 5), tx = niceTicks(xMin, xMax, 6);
  if (cfg.yMax === undefined) yMax = Math.max(yMax, ty.ticks[ty.ticks.length - 1] ?? yMax);
  const X = (v) => pad.l + ((v - xMin) / (xMax - xMin || 1)) * pw;
  const Y = (v) => pad.t + ph - ((v - yMin) / (yMax - yMin || 1)) * ph;

  g.font = '11px "IBM Plex Mono", ui-monospace, monospace';
  g.lineWidth = 1;
  g.textBaseline = 'middle';
  g.textAlign = 'right';
  for (const v of ty.ticks) {
    if (v < yMin - 1e-9 || v > yMax + 1e-9) continue;
    g.strokeStyle = grid; g.beginPath(); g.moveTo(pad.l, Y(v) + 0.5); g.lineTo(W - pad.r, Y(v) + 0.5); g.stroke();
    g.fillStyle = muted; g.fillText(fmtTick(v, ty.step), pad.l - 6, Y(v));
  }
  g.textAlign = 'center'; g.textBaseline = 'top';
  for (const v of tx.ticks) {
    if (v < xMin - 1e-9 || v > xMax + 1e-9) continue;
    g.strokeStyle = grid; g.beginPath(); g.moveTo(X(v) + 0.5, pad.t); g.lineTo(X(v) + 0.5, pad.t + ph); g.stroke();
    g.fillStyle = muted; g.fillText(fmtTick(v, tx.step), X(v), pad.t + ph + 6);
  }
  g.strokeStyle = ink; g.globalAlpha = 0.5;
  g.beginPath(); g.moveTo(pad.l, pad.t + ph + 0.5); g.lineTo(W - pad.r, pad.t + ph + 0.5); g.stroke();
  g.globalAlpha = 1;
  g.fillStyle = muted; g.textAlign = 'right'; g.textBaseline = 'bottom';
  g.fillText(cfg.xLabel || '', W - pad.r, H - 2);
  g.save(); g.translate(11, pad.t); g.rotate(-Math.PI / 2); g.textAlign = 'right'; g.textBaseline = 'top';
  g.fillText(cfg.yLabel || '', 0, 0); g.restore();

  g.save();
  g.beginPath(); g.rect(pad.l, pad.t - 2, pw, ph + 4); g.clip();
  for (const s of all) {
    const [xs, ys] = thin(s.x, s.y);
    g.strokeStyle = col(s.color); g.lineWidth = s.width || 2; g.setLineDash(s.dash || []);
    g.lineJoin = 'round';
    if (s.dots) {
      g.fillStyle = col(s.color);
      for (let i = 0; i < xs.length; i++) { g.beginPath(); g.arc(X(xs[i]), Y(ys[i]), s.dots, 0, 6.283); g.fill(); }
    } else {
      g.beginPath();
      xs.forEach((x, i) => (i ? g.lineTo(X(x), Y(ys[i])) : g.moveTo(X(x), Y(ys[i]))));
      g.stroke();
    }
  }
  g.restore(); g.setLineDash([]);

  for (const m of cfg.markers || []) {
    if (m.x < xMin || m.x > xMax) continue;
    g.fillStyle = surface; g.strokeStyle = col(m.color || 'ink'); g.lineWidth = 2;
    g.beginPath(); g.arc(X(m.x), Y(m.y), 4.5, 0, 6.283); g.fill(); g.stroke();
    if (m.label) {
      g.fillStyle = ink; g.textBaseline = m.below ? 'top' : 'bottom'; g.textAlign = X(m.x) > W - 90 ? 'right' : 'left';
      g.fillText(m.label, X(m.x) + (g.textAlign === 'left' ? 8 : -8), Y(m.y) + (m.below ? 6 : -6));
    }
  }

  if (cfg.legend) {
    g.font = '11px "IBM Plex Mono", ui-monospace, monospace'; g.textBaseline = 'middle'; g.textAlign = 'left';
    let lx = pad.l + 10;
    const ly = pad.t + 10;
    for (const sr of all) {
      g.strokeStyle = col(sr.color); g.fillStyle = col(sr.color); g.lineWidth = 2;
      if (sr.dots) { g.beginPath(); g.arc(lx + 8, ly, 2.5, 0, 6.283); g.fill(); }
      else { g.beginPath(); g.moveTo(lx, ly); g.lineTo(lx + 16, ly); g.stroke(); }
      g.fillStyle = ink; g.fillText(sr.name, lx + 22, ly);
      lx += 22 + g.measureText(sr.name).width + 16;
    }
  }

  if (hoverX !== null && hoverX >= xMin && hoverX <= xMax) {
    g.strokeStyle = ink; g.globalAlpha = 0.45; g.beginPath(); g.moveTo(X(hoverX) + 0.5, pad.t); g.lineTo(X(hoverX) + 0.5, pad.t + ph); g.stroke(); g.globalAlpha = 1;
    const rows = [`${fmtTick(hoverX, 0.01)} ${cfg.xUnit || ''}`];
    for (const s of all) {
      const v = lookup(s.x, s.y, hoverX);
      if (v !== null && !s.dots) rows.push(`${s.name}: ${v.toFixed(cfg.decimals ?? 1)} ${cfg.yUnit || ''}`);
    }
    g.font = '11px "IBM Plex Mono", ui-monospace, monospace';
    const bw = Math.max(...rows.map((r) => g.measureText(r).width)) + 14, bh = rows.length * 15 + 8;
    const bx = X(hoverX) > W / 2 ? X(hoverX) - bw - 10 : X(hoverX) + 10;
    g.fillStyle = surface; g.strokeStyle = grid; g.lineWidth = 1;
    g.fillRect(bx, pad.t + 6, bw, bh); g.strokeRect(bx + 0.5, pad.t + 6.5, bw, bh);
    g.fillStyle = ink; g.textAlign = 'left'; g.textBaseline = 'top';
    rows.forEach((r, i) => g.fillText(r, bx + 7, pad.t + 10 + i * 15));
  }
  canvas.__geom = { pad, pw, xMin, xMax };
}

function wire(canvas) {
  canvas.__wired = true;
  const at = (e) => {
    const gm = canvas.__geom; if (!gm) return null;
    const r = canvas.getBoundingClientRect();
    const px = e.clientX - r.left - gm.pad.l;
    if (px < 0 || px > gm.pw) return null;
    return gm.xMin + (px / gm.pw) * (gm.xMax - gm.xMin);
  };
  canvas.addEventListener('pointermove', (e) => drawChart(canvas, canvas.__cfg, at(e)));
  canvas.addEventListener('pointerleave', () => drawChart(canvas, canvas.__cfg, null));
  new ResizeObserver(() => canvas.__cfg && drawChart(canvas, canvas.__cfg)).observe(canvas);
}

export function redrawAll() {
  document.querySelectorAll('canvas.chart').forEach((c) => c.__cfg && drawChart(c, c.__cfg));
}
