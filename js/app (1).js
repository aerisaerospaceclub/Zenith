// AERIS Zenith: wires the physics modules to the page.
import { CHECKS } from './config.js';
import { BUILTIN_MOTORS, makeMotor, parseENG } from './motors.js';
import { barrowman, stabilityCalibers } from './barrowman.js';
import { defaultRocket, NOSE_SHAPES, massAndCg, estimateCd, validateRocket, totalLength } from './rocket.js';
import { simulate, idealDelay } from './sim.js';
import { sampleBarometer, runDetector } from './detector.js';
import { parseFlightLog, analyzeLog, calibrateCd } from './flightlog.js';
import { drawChart, redrawAll } from './chart.js';
import { drawRocket } from './diagram.js';
// The 3D viewer is optional: if its files are missing the rest of the app must still run.
let initViewer = null;
try { ({ initViewer } = await import('./viewer3d.js')); } catch (e) { console.error('3D viewer module failed to load', e); }

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fx = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '–');
const sgn = (v, d = 1) => (Number.isFinite(v) ? (v > 0 ? '+' : '') + v.toFixed(d) : '–');

// ---------------------------------------------------------------- state
const KEY = 'aeris-zenith-v1';
const OLD_KEY = 'aeris-rocketlab-v1'; // earlier name of this tool: keep saved designs

function defaultState() {
  return {
    rocket: defaultRocket(),
    motorId: 'estes-c6',
    customMotors: [],
    mount: 24,
    targetAlt: 300,
    env: {
      siteAlt: 0, dT: 0, wind: 2, railLength: 1.0, tiltDeg: 0,
      deployMode: 'delay', delay: 5, deployTime: 6, chuteDiameter: 300, chuteCd: 0.8,
    },
    detector: { fs: 25, noise: 0.3, window: 5, consecutive: 4, margin: 0.5, launchThreshold: 5, lockout: 2, latency: 0.15, seed: 1 },
  };
}
function deepMerge(base, over) {
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return over === undefined ? base : over;
  const out = { ...base };
  for (const k of Object.keys(over || {})) out[k] = k in base ? deepMerge(base[k], over[k]) : over[k];
  return out;
}
function loadState() {
  try {
    const raw = localStorage.getItem(KEY) || localStorage.getItem(OLD_KEY);
    if (raw) return deepMerge(defaultState(), JSON.parse(raw));
  } catch { /* storage may be unavailable */ }
  return defaultState();
}
let state = loadState();
function saveState() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* ignore */ } }

const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
function setPath(o, p, v) {
  const ks = p.split('.');
  const last = ks.pop();
  const t = ks.reduce((a, k) => (a[k] ??= {}), o);
  t[last] = v;
}

let customMotors = [];
function rebuildMotors() {
  customMotors = state.customMotors.map((s) => { try { return makeMotor(s); } catch { return null; } }).filter(Boolean);
}
rebuildMotors();
const allMotors = () => BUILTIN_MOTORS.concat(customMotors);
const currentMotor = () => allMotors().find((m) => m.id === state.motorId) || BUILTIN_MOTORS[2];

const envFrom = (over = {}) => {
  const e = state.env;
  return {
    siteAlt: e.siteAlt, dT: e.dT, wind: e.wind, railLength: e.railLength, tiltDeg: e.tiltDeg,
    deployMode: e.deployMode, delay: e.delay, deployTime: e.deployTime,
    chute: { diameter: e.chuteDiameter / 1000, cd: e.chuteCd }, ...over,
  };
};

// ---------------------------------------------------------------- controls
const num = (path, label, unit, attrs = '') =>
  `<label class="f"><span>${label}</span><span class="in"><input type="number" inputmode="decimal" data-path="${path}" ${attrs}><i>${unit}</i></span></label>`;
const select = (path, label, opts, numeric = false) =>
  `<label class="f"><span>${label}</span><select data-path="${path}" ${numeric ? 'data-num="1"' : ''}>${Object.entries(opts).map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('')}</select></label>`;

function buildControls() {
  $('#controls').innerHTML = `
  <details class="group" open><summary>Airframe</summary><div class="group-body">
    <label class="f"><span>Rocket name</span><input class="text-in" type="text" data-path="rocket.name" maxlength="60"></label>
    ${select('rocket.nose.shape', 'Nose cone shape', NOSE_SHAPES)}
    <div class="pair">${num('rocket.nose.length', 'Nose length', 'mm', 'min="5" step="1"')}${num('rocket.body.diameter', 'Body diameter', 'mm', 'min="5" step="0.1"')}</div>
    ${num('rocket.body.length', 'Body tube length', 'mm', 'min="10" step="1"')}
    <p class="mini-h">Fins (trapezoid)</p>
    ${select('rocket.fins.count', 'Number of fins', { 3: '3', 4: '4' }, true)}
    <div class="pair">${num('rocket.fins.root', 'Root chord', 'mm', 'min="1" step="1"')}${num('rocket.fins.tip', 'Tip chord', 'mm', 'min="0" step="1"')}</div>
    <div class="pair">${num('rocket.fins.span', 'Span (height)', 'mm', 'min="1" step="1"')}${num('rocket.fins.sweep', 'Sweep', 'mm', 'step="1"')}</div>
    ${num('rocket.fins.offset', 'Fins forward of the aft end', 'mm', 'step="1"')}
    <p class="hint">Sweep is how far the tip chord's leading edge sits behind the root chord's leading edge.</p>
  </div></details>

  <details class="group" open><summary>Parts and mass</summary><div class="group-body">
    <div class="mass-table" id="massTable"></div>
    <div class="btn-row" style="margin:0"><button type="button" class="ghost small" id="addMass">Add a part</button></div>
    <p class="mass-total" id="massTotals"></p>
    <p class="hint">Position is the distance from the nose tip to the part's balance point. Weigh every part; guessed masses are the biggest source of stability error.</p>
    ${num('rocket.motorOverhang', 'Motor sticks out past the aft end by', 'mm', 'step="1"')}
  </div></details>

  <details class="group" open><summary>Motor</summary><div class="group-body">
    <label class="f"><span>Motor</span><select id="motorSel"></select></label>
    <p class="hint" id="motorInfo"></p>
    <label class="f"><span>Import a motor file (.eng from ThrustCurve.org)</span><input type="file" id="motorFile" accept=".eng,.txt,text/plain"></label>
    <p class="hint" id="motorMsg" aria-live="polite"></p>
  </div></details>

  <details class="group"><summary>Drag and recovery</summary><div class="group-body">
    <div class="pair">${num('rocket.cd', 'Drag coefficient', '', 'min="0.05" step="0.01"')}
      <div class="f"><span>&nbsp;</span><button type="button" class="ghost small" id="estCd" style="height:100%">Estimate from shape</button></div></div>
    <p class="hint">The estimate is a starting point. Calibrate it from a real flight in the comparison panel.</p>
    <div class="pair">${num('env.chuteDiameter', 'Parachute diameter', 'mm', 'min="0" step="10"')}${num('env.chuteCd', 'Parachute Cd', '', 'min="0.1" step="0.05"')}</div>
    ${select('env.deployMode', 'Parachute deploys', { delay: 'After the motor delay charge', apogee: 'At apogee (ideal)', time: 'At a set time after launch', none: 'Never (analysis only)' })}
    <div data-mode="delay">${num('env.delay', 'Ejection delay after burnout', 's', 'min="0" step="0.5"')}
      <div class="chips" id="delayChips" style="margin-top:6px"></div><p class="hint" id="idealNote" style="margin-top:4px"></p></div>
    <div data-mode="time">${num('env.deployTime', 'Deploy time after launch', 's', 'min="0" step="0.1"')}</div>
  </div></details>

  <details class="group"><summary>Launch conditions</summary><div class="group-body">
    <div class="pair">${num('env.siteAlt', 'Site altitude', 'm', 'step="10"')}${num('env.dT', 'Temperature vs standard', '°C', 'step="1"')}</div>
    <div class="pair">${num('env.wind', 'Wind speed', 'm/s', 'min="0" step="0.5"')}${num('env.tiltDeg', 'Rod tilt into wind', '°', 'min="0" max="30" step="1"')}</div>
    ${num('env.railLength', 'Launch rail or rod length', 'm', 'min="0" step="0.1"')}
    <p class="hint">Standard day is 15 °C at sea level. Enter how many degrees warmer or colder than that it is at the pad.</p>
  </div></details>`;

  $('#detInputs').innerHTML = [
    num('detector.fs', 'Barometer sample rate', 'Hz', 'min="5" max="200" step="5"'),
    num('detector.noise', 'Barometer noise (1 sigma)', 'm', 'min="0" step="0.05"'),
    num('detector.window', 'Averaging window', 'samples', 'min="1" max="50" step="1"'),
    num('detector.consecutive', 'Samples below peak to confirm', '', 'min="1" max="50" step="1"'),
    num('detector.margin', 'Drop below peak to count', 'm', 'min="0" step="0.1"'),
    num('detector.launchThreshold', 'Launch detected above', 'm', 'min="1" step="1"'),
    num('detector.lockout', 'Ignore apogee until after', 's', 'min="0" step="0.5"'),
    num('detector.latency', 'Deployment latency', 's', 'min="0" step="0.05"'),
  ].join('');

  const sel = $('#motorSel');
  sel.innerHTML = '';
  const g1 = document.createElement('optgroup'); g1.label = 'Built-in (approximate curves)';
  const g2 = document.createElement('optgroup'); g2.label = 'Imported';
  for (const m of allMotors()) {
    const o = document.createElement('option');
    o.value = m.id; o.textContent = `${m.name} · ${m.cls} · ${m.diameter} mm`;
    (m.approx ? g1 : g2).appendChild(o);
  }
  sel.appendChild(g1);
  if (g2.children.length) sel.appendChild(g2);
}

function syncInputs() {
  document.querySelectorAll('[data-path]').forEach((el) => {
    if (el === document.activeElement) return;
    const v = getPath(state, el.dataset.path);
    if (v !== undefined) el.value = v;
  });
  $('#motorSel').value = currentMotor().id;
  syncVisibility();
}
function syncVisibility() {
  document.querySelectorAll('[data-mode]').forEach((el) => { el.hidden = el.dataset.mode !== state.env.deployMode; });
}

function renderMassTable() {
  const t = $('#massTable');
  t.innerHTML = `<div class="mass-row head"><span>Part</span><span>Mass g</span><span>Pos. mm</span><span></span></div>` +
    state.rocket.masses.map((m, i) => `<div class="mass-row">
      <input class="lbl" type="text" value="${esc(m.label)}" data-mass="${i}.label" aria-label="Part name">
      <input type="number" value="${m.mass}" min="0" step="0.5" data-mass="${i}.mass" aria-label="Mass in grams">
      <input type="number" value="${m.pos}" step="1" data-mass="${i}.pos" aria-label="Position from nose tip in millimetres">
      <button type="button" class="ghost" data-del="${i}" aria-label="Remove ${esc(m.label)}">×</button></div>`).join('');
}

// ---------------------------------------------------------------- compute and render
let last = null;
let logRaw = null;      // parsed flight log (kept in memory only)
let logLabel = '';
let timer = null;
let chartView = 'ascent'; // 'ascent' | 'full'
const schedule = () => { clearTimeout(timer); timer = setTimeout(compute, 70); };

function compute() {
  saveState();
  const r = state.rocket;
  const problems = validateRocket(r);
  const box = $('#errors');
  if (problems.length) {
    box.hidden = false;
    box.innerHTML = problems.map((p) => `<p>${esc(p)}</p>`).join('');
    return;
  }
  box.hidden = true;
  const m = currentMotor();
  const aero = barrowman(r);
  const lift = massAndCg(r, m, 0);
  const burn = massAndCg(r, m, m.burnTime);
  const calLift = stabilityCalibers(aero.cp, lift.cg, r.body.diameter);
  const calBurn = stabilityCalibers(aero.cp, burn.cg, r.body.diameter);
  const env = envFrom();
  const sim = simulate(r, m, env);
  const ideal = idealDelay(r, m, env);
  let an = null, logError = '';
  if (logRaw) { try { an = analyzeLog(logRaw, sim); } catch (e) { logError = e.message; } }
  last = { r, m, aero, lift, burn, calLift, calBurn, env, sim, ideal, an, logError };
  const checks = buildChecks();
  renderTiles(checks);
  renderChecks(checks);
  renderDiagram();
  render3d();
  renderCharts();
  renderMotorHints();
  renderMassTotals();
  renderMotorTable();
  renderLog();
  renderDetector();
}

function buildChecks() {
  const { m, sim, calLift, calBurn, ideal, env } = last;
  const s = sim.stats, ev = sim.events;
  const out = {};
  const add = (key, level, text) => { out[key] = { level, text }; };

  if (m.diameter > last.r.body.diameter - 1) add('fit', 'bad', `This motor is ${fx(m.diameter, 0)} mm wide but the body tube is only ${fx(last.r.body.diameter, 1)} mm across, so it will not fit. Use a wider tube (a 29 mm motor needs a tube of about 31 mm or more) or a smaller motor.`);

  if (sim.flags.noLiftoff) add('lift', 'bad', 'This motor cannot lift the rocket: peak thrust is below the liftoff weight. Use a bigger motor or cut weight.');
  else if (sim.flags.noRailExit) add('lift', 'bad', 'The rocket does not reach the end of the launch rail. Use a shorter rail or a bigger motor.');

  if (calLift < CHECKS.minStability) add('stab', 'bad', `Stability margin is ${fx(calLift, 2)} cal at liftoff. Below ${CHECKS.minStability} cal the rocket may be unstable. Add nose weight or move the fins aft.`);
  else if (calLift > CHECKS.maxStability || calBurn > CHECKS.maxStability + 1) add('stab', 'warn', `Stability margin is ${fx(calLift, 2)} cal at liftoff and ${fx(calBurn, 2)} at burnout. Above about ${CHECKS.maxStability} cal the rocket turns hard into the wind.`);
  else add('stab', 'good', `Stability margin is ${fx(calLift, 2)} cal at liftoff and ${fx(calBurn, 2)} at burnout.`);

  if (s.railExitSpeed !== null) {
    if (s.railExitSpeed < CHECKS.minRailExitSpeed) add('rail', 'warn', `Leaves the rail at ${fx(s.railExitSpeed)} m/s. Under ${CHECKS.minRailExitSpeed} m/s the fins have little authority; use a shorter rail or a stronger motor.`);
    else add('rail', 'good', `Leaves the ${fx(env.railLength)} m rail at ${fx(s.railExitSpeed)} m/s.`);
  }
  if (s.twrAvg < CHECKS.minThrustToWeight) add('twr', 'warn', `Average thrust is only ${fx(s.twrAvg)} times the liftoff weight. Aim for at least ${CHECKS.minThrustToWeight}.`);
  if (s.maxMach > CHECKS.maxMach) add('mach', 'warn', `Peak speed is Mach ${fx(s.maxMach, 2)}. This model uses a constant drag coefficient and gets less accurate above Mach ${CHECKS.maxMach}.`);

  const mode = env.deployMode;
  if (mode === 'none') add('chute', 'warn', `No parachute in this run: it lands at ${fx(s.descentRate)} m/s. For analysis only.`);
  else if (!ev.deploy && !sim.flags.noLiftoff && !sim.flags.noRailExit) add('chute', 'bad', 'The parachute never deploys before landing. Shorten the delay.');
  else if (ev.deploy && ev.apogee) {
    const dt = ev.deploy.t - ev.apogee.t;
    const when = `${fx(Math.abs(dt))} s ${dt < 0 ? 'before' : 'after'} apogee`;
    if (Math.abs(dt) <= 1 && ev.deploy.speed <= CHECKS.maxDeploySpeed) add('chute', 'good', `Parachute opens ${when}, at ${fx(ev.deploy.speed)} m/s airspeed.`);
    else if (ev.deploy.speed > CHECKS.maxDeploySpeed) add('chute', 'warn', `Parachute opens ${when} at ${fx(ev.deploy.speed)} m/s, which is hard on the shock cord. ${mode === 'delay' ? `Ideal delay here is about ${fx(ideal)} s.` : ''}`);
    else add('chute', 'warn', `Parachute opens ${when}. ${mode === 'delay' ? `Ideal delay here is about ${fx(ideal)} s.` : ''}`);
  }
  if (s.descentRate !== null && mode !== 'none') {
    if (s.descentRate > CHECKS.maxDescentRate) add('desc', 'warn', `Lands at ${fx(s.descentRate)} m/s, which may damage the rocket. Use a larger parachute.`);
    else add('desc', 'good', `Lands at ${fx(s.descentRate)} m/s and drifts about ${fx(s.landingDistance, 0)} m downwind.`);
  }
  return out;
}

function renderTiles(checks) {
  const { m, sim, calLift, calBurn, env } = last;
  const s = sim.stats;
  const lvl = (k) => (checks[k] ? checks[k].level : '');
  const tiles = [
    ['Apogee', fx(s.apogee, 0), 'm', `${fx(s.apogee * 3.281, 0)} ft above the pad`, 'hero'],
    ['Time to apogee', fx(s.tApogee), 's', `motor burns out at ${fx(m.burnTime, 2)} s`, ''],
    ['Max speed', fx(s.maxSpeed, 0), 'm/s', `Mach ${fx(s.maxMach, 2)}`, lvl('mach')],
    ['Max acceleration', fx(s.maxAccelG, 0), 'g', 'during the motor burn', ''],
    ['Rail exit speed', fx(s.railExitSpeed), 'm/s', `${fx(env.railLength)} m rail`, lvl('rail') || lvl('lift')],
    ['Stability', fx(calLift, 2), 'cal', `${fx(calBurn, 2)} at burnout`, lvl('stab')],
    ['Landing speed', fx(s.descentRate), 'm/s', `${fx(state.env.chuteDiameter, 0)} mm parachute`, lvl('desc')],
    ['Lands downwind', fx(s.landingDistance, 0), 'm', `flight time ${fx(s.flightTime, 0)} s`, ''],
    ['Thrust to weight', fx(s.twrAvg), ': 1', `peak thrust ${fx(s.twrPeak)} : 1`, lvl('twr')],
  ];
  $('#tiles').innerHTML = tiles.map(([k, v, u, sub, cls]) =>
    `<div class="tile ${cls}"><div class="k">${k}</div><div class="v">${v}<small>${u}</small></div><div class="s">${sub}</div></div>`).join('');
}

function renderChecks(checks) {
  const tag = { good: 'OK', warn: 'Check', bad: 'Fix' };
  const order = ['fit', 'lift', 'stab', 'rail', 'twr', 'mach', 'chute', 'desc'];
  $('#checks').innerHTML = order.filter((k) => checks[k]).map((k) =>
    `<li class="${checks[k].level}"><b>${tag[checks[k].level]}</b><span>${esc(checks[k].text)}</span></li>`).join('');
}

function renderDiagram() {
  const { r, aero, lift, burn, calLift, calBurn, m } = last;
  drawRocket($('#diagram'), r, { cp: aero.cp, cgLift: lift.cg, cgBurn: burn.cg, calLift }, m);
  $('#stabNote').textContent = `Total length ${fx(totalLength(r), 0)} mm. CP ${fx(aero.cp, 0)} mm and CG ${fx(lift.cg, 0)} mm from the nose tip. Margin ${fx(calLift, 2)} cal at liftoff, ${fx(calBurn, 2)} at burnout.`;
}

let viewer = null;
function render3d() {
  if (!viewer) return;
  const { r, aero, lift, m } = last;
  viewer.update({ rocket: r, cp: aero.cp, cg: lift.cg, motor: { ...m, diameter: m.diameter || 18 } });
}
function setupViewer() {
  const stage = document.getElementById('v3Stage');
  if (!stage) return;
  if (!initViewer) {
    const fb = stage.querySelector('.v3-fallback'); if (fb) { fb.hidden = false; fb.textContent = '3D view could not start: js/viewer3d.js did not load. Check that the js folder is complete. The side view above still works.'; }
    const cv = stage.querySelector('canvas'); if (cv) cv.hidden = true;
    return;
  }
  try { viewer = initViewer(stage, window.THREE); } catch (e) { console.error(e); return; }
  const info = document.getElementById('v3Info');
  const focusMap = { nose: 'rocket.nose.length', body: 'rocket.body.length', fins: 'rocket.fins.span', motor: '#motorSel', parachute: '#massTable', avionics: '#massTable' };
  viewer.onSelect((part, d) => {
    if (!part || !d) { info.hidden = true; return; }
    info.hidden = false;
    const fields = { nose: [['rocket.nose.length', 'Length']], body: [['rocket.body.diameter', 'Diameter', 0.1], ['rocket.body.length', 'Length']],
      fins: [['rocket.fins.root', 'Root'], ['rocket.fins.tip', 'Tip'], ['rocket.fins.span', 'Span'], ['rocket.fins.sweep', 'Sweep']], parachute: [['env.chuteDiameter', 'Chute \u00d8', 10]] }[part] || [];
    const inputs = fields.map(([p, l, st]) => `<label class="v3-f">${l}<input type="number" step="${st || 1}" min="0" value="${getPath(state, p)}" data-vfield="${p}" aria-label="${l} in millimetres"></label>`).join('');
    info.innerHTML = `<b>${esc(d.title)}</b>${esc(d.text)}${inputs ? `<div class="v3-fields">${inputs}<span class="v3-u">mm</span></div>` : ''}<button type="button" id="v3Edit">Open in settings</button>`;
    document.getElementById('v3Edit').onclick = () => {
      const k = focusMap[part];
      const t = k.startsWith('#') ? document.querySelector(k) : document.querySelector(`[data-path="${k}"]`);
      if (!t) return;
      const g = t.closest('details'); if (g) g.open = true;
      t.scrollIntoView({ block: 'center', behavior: 'smooth' });
      const f = t.matches('input,select') ? t : t.querySelector('input,select'); if (f) setTimeout(() => f.focus(), 350);
    };
  });
  info.addEventListener('input', (e) => {
    const t = e.target; if (!t.dataset || !t.dataset.vfield) return;
    const real = document.querySelector(`[data-path="${t.dataset.vfield}"]`); if (!real) return;
    real.value = t.value; real.dispatchEvent(new Event('input', { bubbles: true }));
  });
  document.getElementById('v3In').onclick = () => viewer.zoom(0.8);
  document.getElementById('v3Out').onclick = () => viewer.zoom(1.25);
  document.getElementById('v3Reset').onclick = () => viewer.view('iso');
  document.getElementById('v3Exp').addEventListener('input', (e) => viewer.setExplode(e.target.value / 100));
  document.getElementById('v3Bar').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.v3view) viewer.view(b.dataset.v3view);
    else if (b.id === 'v3Cut' || b.id === 'v3Spin' || b.id === 'v3Wire') {
      const on = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', String(on));
      if (b.id === 'v3Cut') { viewer.setCutaway(on); if (on) viewer.view('side'); } else if (b.id === 'v3Wire') viewer.setWire(on); else viewer.setSpin(on);
    }
  });
}

function cut(sim, tEnd) {
  let n = sim.t.length;
  while (n > 1 && sim.t[n - 1] > tEnd) n--;
  return (a) => a.slice(0, n);
}

function renderCharts() {
  const { sim, an } = last;
  const ev = sim.events;
  const dep = ev.deploy, ap = ev.apogee;
  const lastT = sim.t[sim.t.length - 1];
  const tEnd = chartView === 'full' ? lastT : Math.min(lastT, Math.max(ap.t, dep ? dep.t : 0) + 2);
  const c = cut(sim, tEnd);
  const altSeries = [{ name: 'Predicted', x: c(sim.t), y: c(sim.z), color: 'accent' }];
  if (an) altSeries.push({ name: 'Measured', x: an.t, y: an.h, color: 'measured', width: 1.5 });
  const markers = [{ x: ap.t, y: ap.z, label: `apogee ${fx(ap.z, 0)} m`, color: 'accent' }];
  if (dep && dep.t <= tEnd) markers.push({ x: dep.t, y: dep.z, label: 'chute', color: 'ink', below: true });
  drawChart($('#ch-alt'), { series: altSeries, markers, legend: !!an, xLabel: 'time after launch (s)', yLabel: 'altitude (m)', xUnit: 's', yUnit: 'm', xMin: 0, xMax: tEnd, decimals: 1 });
  const vmaxT = sim.t[sim.speed.indexOf(sim.stats.maxSpeed)];
  drawChart($('#ch-speed'), {
    series: [{ name: 'Speed', x: c(sim.t), y: c(sim.speed), color: 'accent' }],
    markers: [{ x: vmaxT, y: sim.stats.maxSpeed, label: `${fx(sim.stats.maxSpeed, 0)} m/s`, color: 'accent' }],
    xLabel: 'time after launch (s)', yLabel: 'speed (m/s)', xUnit: 's', yUnit: 'm/s', xMin: 0, xMax: tEnd, decimals: 1,
  });
  const tAcc = Math.min(lastT, (dep ? dep.t : ap.t) + 1.5);
  const ca = cut(sim, tAcc);
  drawChart($('#ch-acc'), {
    series: [{ name: 'Acceleration', x: ca(sim.t), y: ca(sim.accG), color: 'accent' }],
    xLabel: 'time after launch (s)', yLabel: 'g (accelerometer)', xUnit: 's', yUnit: 'g', xMin: 0, decimals: 1,
  });
  const land = ev.landing;
  drawChart($('#ch-path'), {
    series: [{ name: 'Altitude', x: sim.x, y: sim.z, color: 'accent' }],
    markers: land ? [{ x: land.x, y: 0, label: `lands ${fx(land.x, 0)} m`, color: 'ink' }] : [],
    xLabel: 'downrange distance (m, + is downwind)', yLabel: 'altitude (m)', xUnit: 'm', yUnit: 'm', decimals: 1,
  });
}

function renderMotorHints() {
  const { m, ideal, env } = last;
  $('#motorInfo').textContent = `${m.cls} class, ${fx(m.totalImpulse, 1)} N·s over ${fx(m.burnTime, 2)} s. Peak ${fx(m.maxThrust, 1)} N. Mass ${fx(m.totalMass * 1000, 0)} g with ${fx(m.propMass * 1000, 1)} g of propellant. ${m.approx ? 'Curve is approximate.' : ''}`;
  $('#idealNote').textContent = `Ideal delay for this rocket and conditions: about ${fx(ideal)} s.`;
  $('#delayChips').innerHTML = m.delays.length
    ? m.delays.map((d) => `<button type="button" class="chip" data-delay="${d}" aria-pressed="${Math.abs(d - env.delay) < 1e-6}">${d} s</button>`).join('')
    : '<span class="hint">This motor file lists no delay options.</span>';
}

function renderMassTotals() {
  const { lift, r } = last;
  const dryG = lift.dry * 1000;
  $('#massTotals').textContent = `Without motor: ${fx(dryG, 1)} g, balance point ${fx(lift.dryCg, 0)} mm. At liftoff: ${fx(lift.mass * 1000, 1)} g, ${fx(lift.cg, 0)} mm.`;
  void r;
}

function renderMotorTable() {
  const r = state.rocket;
  const env = envFrom();
  const cp = barrowman(r).cp;
  const rows = allMotors().filter((mo) => mo.diameter <= state.mount).map((mo) => {
    const base = simulate(r, mo, { ...env, deployMode: 'none' }, { stopAtApogee: true });
    const ideal = Math.max(0, base.stats.tApogee - mo.burnTime);
    const delay = mo.delays.length ? mo.delays.reduce((a, b) => (Math.abs(b - ideal) < Math.abs(a - ideal) ? b : a)) : ideal;
    const cal = stabilityCalibers(cp, massAndCg(r, mo, 0).cg, r.body.diameter);
    const issues = [];
    if (base.flags.noLiftoff || base.flags.noRailExit) issues.push('no liftoff');
    if (cal < CHECKS.minStability) issues.push('unstable');
    else if (cal > CHECKS.maxStability) issues.push('overstable');
    if (base.stats.railExitSpeed !== null && base.stats.railExitSpeed < CHECKS.minRailExitSpeed) issues.push('slow off rail');
    if (base.stats.twrAvg < CHECKS.minThrustToWeight) issues.push('low thrust');
    if (base.stats.maxMach > CHECKS.maxMach) issues.push('Mach ' + fx(base.stats.maxMach, 1));
    return { mo, apogee: base.stats.apogee, rail: base.stats.railExitSpeed, cal, ideal, delay, issues };
  }).sort((a, b) => Math.abs(a.apogee - state.targetAlt) - Math.abs(b.apogee - state.targetAlt));
  $('#motorTable').innerHTML = `<thead><tr><th>Motor</th><th>Impulse N·s</th><th>Apogee m</th><th>vs target m</th><th>Rail exit m/s</th><th>Stability cal</th><th>Best delay s</th><th>Checks</th></tr></thead><tbody>` +
    (rows.length ? rows.map((x) => `<tr class="pick ${x.mo.id === state.motorId ? 'sel' : ''}" data-motor="${esc(x.mo.id)}" data-delay="${x.delay}" tabindex="0">
      <td>${esc(x.mo.name)} <small>${esc(x.mo.cls)}</small></td><td>${fx(x.mo.totalImpulse, 1)}</td><td>${fx(x.apogee, 0)}</td><td>${sgn(x.apogee - state.targetAlt, 0)}</td>
      <td>${fx(x.rail)}</td><td>${fx(x.cal, 2)}</td><td>${fx(x.delay, x.mo.delays.length ? 0 : 1)}${x.mo.delays.length ? '' : ' (ideal)'}</td>
      <td>${x.issues.length ? `<span class="pill warn">${esc(x.issues.join(', '))}</span>` : '<span class="pill good">OK</span>'}</td></tr>`).join('')
      : '<tr><td colspan="8">No motor in the library fits a mount this small. Import a motor file.</td></tr>') + '</tbody>';
}

function renderLog() {
  const { an, sim, logError } = last;
  const box = $('#logResult');
  if (logError) { box.innerHTML = `<p class="hint" style="color:var(--bad)">${esc(logError)}</p>`; return; }
  if (!an) { box.innerHTML = '<p class="hint">No log loaded yet.</p>'; return; }
  const pe = an.apogeeErrorPct;
  const verdict = Math.abs(pe) <= 5 ? 'within the 5% stretch target' : Math.abs(pe) <= 10 ? 'within the 10% v1 target' : 'outside the 10% v1 target';
  box.innerHTML = `<p class="hint">${esc(logLabel)}. The log is zeroed on its first few seconds and lined up so both pass 2 m at the same moment.</p>
  <div class="kv">
    <div><b>${fx(sim.stats.apogee, 0)} m</b><span>predicted apogee</span></div>
    <div><b>${fx(an.apogee, 0)} m</b><span>measured apogee</span></div>
    <div><b>${sgn(pe)}%</b><span>apogee error, ${verdict}</span></div>
    <div><b>${sgn(an.timeErrorS, 2)} s</b><span>apogee time error</span></div>
    <div><b>${fx(an.rmse, 1)} m</b><span>RMS altitude error up to apogee</span></div>
  </div>
  <div class="btn-row"><button type="button" id="calCd">Calibrate drag to match this apogee</button></div><div id="calMsg" class="hint" aria-live="polite"></div>
  <p class="hint">Positive error means the prediction is too high. Matching one flight folds every other error into the drag coefficient, so fly several times before trusting the calibrated value.</p>`;
}

function renderDetector() {
  const { r, m, env } = last;
  const d = state.detector;
  const box = $('#detResult');
  const truth = simulate(r, m, { ...env, deployMode: 'none' }, { maxTime: 40 });
  const smp = sampleBarometer(truth, d.fs, d.noise, d.seed);
  const run = runDetector(smp, d);
  const tAp = truth.stats.tApogee;
  const det = run.detected;
  last.det = det; last.detLatency = d.latency;
  let body;
  if (!det) {
    body = '<p class="hint" style="color:var(--bad)">The detector never declared apogee. Lower "Drop below peak", use fewer confirming samples, or reduce the lockout.</p>';
  } else {
    const lag = det.t - tAp;
    const alt = interpAlt(truth, det.t);
    const verdict = lag < -0.05 ? 'Fired early. Raise the drop threshold or the confirming samples.' : lag > 1.0 ? 'Late. At this lag the rocket is already falling fast.' : 'On time.';
    body = `<div class="kv">
      <div><b>${fx(tAp, 2)} s</b><span>true apogee time</span></div>
      <div><b>${fx(det.t, 2)} s</b><span>detected at</span></div>
      <div><b>${sgn(lag, 2)} s</b><span>detection lag</span></div>
      <div><b>${fx(alt, 1)} m</b><span>height at detection (apogee ${fx(truth.stats.apogee, 1)} m)</span></div>
      <div><b>${fx(det.t + d.latency, 2)} s</b><span>parachute out, with ${fx(d.latency, 2)} s latency</span></div>
    </div><p class="hint">${verdict} The noise is random: press "New noise sample" several times and make sure it never fires early.</p>`;
  }
  box.innerHTML = body;
  // chart zoomed around apogee
  const lo = tAp - 3, hi = tAp + 3;
  const idx = smp.t.map((t, i) => (t >= lo && t <= hi ? i : -1)).filter((i) => i >= 0);
  const sel = (a) => idx.map((i) => a[i]);
  const ys = sel(smp.h).concat(sel(smp.truth));
  const markers = det ? [{ x: det.t, y: run.filtered[smp.t.indexOf(det.t)], label: 'detected', color: 'ink' }] : [];
  drawChart($('#ch-baro'), {
    series: [
      { name: 'True', x: sel(smp.t), y: sel(smp.truth), color: 'accent', width: 1.5 },
      { name: 'Raw samples', x: sel(smp.t), y: sel(smp.h), color: 'muted', dots: 2 },
      { name: 'Filtered', x: sel(run.filtered.map((_, i) => smp.t[i])), y: sel(run.filtered), color: 'measured', width: 2 },
    ],
    markers, legend: true, xMin: lo, xMax: hi, yMin: Math.min(...ys) - 1, yMax: Math.max(...ys) + 1,
    xLabel: 'time after launch (s)', yLabel: 'altitude (m)', xUnit: 's', yUnit: 'm', decimals: 1,
  });
}
function interpAlt(sim, t) {
  const i = sim.t.findIndex((x) => x >= t);
  return i <= 0 ? 0 : sim.z[i];
}

// ---------------------------------------------------------------- build sheet
function buildSheet() {
  const { r, m, aero, lift, burn, calLift, calBurn, sim, env } = last;
  const s = sim.stats;
  const L = [];
  L.push(`BUILD SHEET: ${r.name}`, `Made with AERIS Zenith v0.1 (prediction not yet validated against flights)`, '');
  L.push('AIRFRAME');
  L.push(`  Nose cone: ${NOSE_SHAPES[r.nose.shape]}, ${r.nose.length} mm long`);
  L.push(`  Body tube: ${r.body.diameter} mm diameter, ${r.body.length} mm long (total length ${totalLength(r)} mm)`);
  L.push(`  Fins: ${r.fins.count}, root ${r.fins.root} mm, tip ${r.fins.tip} mm, span ${r.fins.span} mm, sweep ${r.fins.sweep} mm, ${r.fins.offset} mm forward of the aft end`, '');
  L.push('PARTS (mass g, balance point mm from nose tip)');
  r.masses.forEach((p) => L.push(`  ${p.label}: ${p.mass} g at ${p.pos} mm`));
  L.push(`  Without motor: ${fx(lift.dry * 1000, 1)} g`, '');
  L.push(`MOTOR: ${m.name} (${m.cls}, ${fx(m.totalImpulse, 1)} N s), ${env.deployMode === 'delay' ? `delay ${env.delay} s` : 'electronic deployment'}`, '');
  L.push('STABILITY');
  L.push(`  Centre of pressure: ${fx(aero.cp, 1)} mm`);
  L.push(`  Centre of gravity at liftoff: ${fx(lift.cg, 1)} mm (margin ${fx(calLift, 2)} cal)`);
  L.push(`  Centre of gravity at burnout: ${fx(burn.cg, 1)} mm (margin ${fx(calBurn, 2)} cal)`, '');
  L.push(`PREDICTED FLIGHT (site ${env.siteAlt} m, wind ${env.wind} m/s, Cd ${r.cd})`);
  L.push(`  Apogee ${fx(s.apogee, 0)} m at ${fx(s.tApogee)} s; max speed ${fx(s.maxSpeed, 0)} m/s (Mach ${fx(s.maxMach, 2)}); rail exit ${fx(s.railExitSpeed)} m/s`);
  L.push(`  Landing speed ${fx(s.descentRate)} m/s, ${fx(s.landingDistance, 0)} m downwind, flight time ${fx(s.flightTime, 0)} s`);
  return L.join('\n');
}
function buildCsv() {
  const { sim } = last;
  const step = Math.max(1, Math.round(0.02 / sim.dt));
  const rows = ['time_s,altitude_m,downrange_m,speed_ms,accel_g,mass_kg'];
  for (let i = 0; i < sim.t.length; i += step) rows.push([sim.t[i], sim.z[i], sim.x[i], sim.speed[i], sim.accG[i], sim.mass[i]].map((v) => +v.toFixed(4)).join(','));
  return rows.join('\n');
}

async function copyOut(text, msg) {
  const io = $('#io');
  io.value = text;
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch { /* not allowed here */ }
  if (!ok) { io.focus(); io.select(); }
  $('#ioMsg').textContent = ok ? `${msg} copied to the clipboard and shown above.` : `${msg} shown above. Select it and copy it (clipboard access was blocked).`;
}

// ---------------------------------------------------------------- events
function wireEvents() {
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset && t.dataset.path) {
      let v;
      if (t.type === 'number') { v = t.valueAsNumber; if (!Number.isFinite(v)) return; }
      else if (t.dataset.num) v = Number(t.value);
      else v = t.value;
      setPath(state, t.dataset.path, v);
      if (t.dataset.path === 'env.deployMode') syncVisibility();
      schedule();
    } else if (t.dataset && t.dataset.mass) {
      const [i, field] = t.dataset.mass.split('.');
      const p = state.rocket.masses[+i];
      if (!p) return;
      if (field === 'label') p.label = t.value;
      else { const v = t.valueAsNumber; if (!Number.isFinite(v)) return; p[field] = v; }
      schedule();
    }
  });

  document.addEventListener('click', (e) => {
    const b = e.target.closest('button, tr.pick');
    if (!b) return;
    if (b.dataset.del !== undefined) { state.rocket.masses.splice(+b.dataset.del, 1); renderMassTable(); schedule(); }
    else if (b.id === 'addMass') { state.rocket.masses.push({ label: 'New part', mass: 1, pos: 100 }); renderMassTable(); schedule(); }
    else if (b.id === 'estCd') { state.rocket.cd = estimateCd(state.rocket); syncInputs(); schedule(); }
    else if (b.classList.contains('chip') && b.dataset.delay) { state.env.delay = Number(b.dataset.delay); state.env.deployMode = 'delay'; syncInputs(); schedule(); }
    else if (b.matches('tr.pick')) { state.motorId = b.dataset.motor; state.env.delay = Number(b.dataset.delay); state.env.deployMode = 'delay'; syncInputs(); compute(); }
    else if (b.dataset.view) {
      chartView = b.dataset.view;
      document.querySelectorAll('#viewChips .chip').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.view === chartView)));
      renderCharts();
    }
    else if (b.id === 'copySheet') copyOut(buildSheet(), 'Build sheet');
    else if (b.id === 'copyDesign') copyOut(JSON.stringify(state, null, 2), 'Design');
    else if (b.id === 'copyCsv') copyOut(buildCsv(), 'Flight data');
    else if (b.id === 'dlDesign') download('aeris-rocket-design.json', JSON.stringify(state, null, 2));
    else if (b.id === 'loadDesign') loadDesignFromBox();
    else if (b.id === 'resetAll') { state = defaultState(); rebuildMotors(); logRaw = null; buildControls(); renderMassTable(); syncInputs(); compute(); $('#ioMsg').textContent = 'Reset to the example rocket.'; }
    else if (b.id === 'reroll') { state.detector.seed = (state.detector.seed + 1) % 1000000; compute(); }
    else if (b.id === 'flyDetected') {
      if (!last.det) return;
      state.env.deployMode = 'time';
      state.env.deployTime = +(last.det.t + last.detLatency).toFixed(2);
      syncInputs(); compute();
    } else if (b.id === 'demoLog') loadDemoLog();
    else if (b.id === 'clearLog') { logRaw = null; $('#logFile').value = ''; compute(); }
    else if (b.id === 'calCd') calibrate();
    else if (b.id === 'applyCd') { state.rocket.cd = +b.dataset.cd; syncInputs(); compute(); }
  });

  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('tr.pick')) e.target.click(); });

  $('#motorSel').addEventListener('change', (e) => {
    state.motorId = e.target.value;
    const m = currentMotor();
    if (m.delays.length && state.env.deployMode === 'delay') {
      const ideal = idealDelay(state.rocket, m, envFrom());
      state.env.delay = m.delays.reduce((a, b) => (Math.abs(b - ideal) < Math.abs(a - ideal) ? b : a));
    }
    syncInputs(); compute();
  });

  $('#motorFile').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const msg = $('#motorMsg');
    try {
      const motors = parseENG(await f.text());
      motors.forEach((m, i) => {
        const id = `custom-${Date.now()}-${i}`;
        state.customMotors.push({ id, name: m.name, mfr: m.mfr, diameter: m.diameter, length: m.length, delays: m.delays, propMass: m.propMass, totalMass: m.totalMass, curve: m.curve, source: 'imported .eng' });
        state.motorId = id;
      });
      rebuildMotors(); buildControls(); renderMassTable(); syncInputs();
      $('#motorMsg').textContent = `Imported ${motors.map((m) => m.name).join(', ')}.`;
      compute();
    } catch (err) { msg.textContent = 'Could not read that file: ' + err.message; msg.style.color = 'var(--bad)'; }
  });

  $('#logFile').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      logRaw = parseFlightLog(await f.text(), { time: $('#logTime').value, alt: $('#logAlt').value });
      logLabel = `Log "${f.name}" (${logRaw.t.length} samples, ${logRaw.kind})`;
      compute();
    } catch (err) { logRaw = null; $('#logResult').innerHTML = `<p class="hint" style="color:var(--bad)">${esc(err.message)}</p>`; }
  });

  // light / dark switch: starts from the system setting, remembers the choice when storage is available
  const themeNow = () => document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const themeBtn = $('#themeBtn');
  const paintTheme = () => {
    if (!themeBtn) return; // an older index.html has no button: skip rather than stop the app
    const dark = themeNow() === 'dark';
    themeBtn.setAttribute('aria-pressed', String(dark)); const lbl = $('#themeLbl'); if (lbl) lbl.textContent = dark ? 'Light' : 'Dark';
    themeBtn.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
  };
  if (themeBtn) themeBtn.addEventListener('click', () => {
    const next = themeNow() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('aeris-zenith-theme', next); } catch (e) { /* storage blocked: choice lasts for this visit */ }
    paintTheme();
  });
  paintTheme();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { paintTheme(); redrawAll(); });
  new MutationObserver(redrawAll).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  if (window.self === window.top) $('#dlDesign').hidden = false; // downloads only work outside an embedding frame
}

function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function loadDesignFromBox() {
  const msg = $('#ioMsg');
  try {
    const parsed = JSON.parse($('#io').value);
    if (!parsed || !parsed.rocket) throw new Error('This does not look like an AERIS design (no "rocket" section).');
    state = deepMerge(defaultState(), parsed);
    rebuildMotors(); buildControls(); renderMassTable(); syncInputs(); compute();
    msg.textContent = 'Design loaded.';
  } catch (e) { msg.textContent = 'Could not load: ' + e.message; }
}

function loadDemoLog() {
  const { r, m, env } = last;
  const truth = simulate(r, m, env, { cd: r.cd * 1.12 });
  const rows = ['time_s,altitude_m'];
  let seed = 7;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let t = -1.3; t < truth.stats.tApogee + 8; t += 0.05) {
    const z = t < 0 ? 0 : truth.z[Math.min(truth.z.length - 1, Math.round(t / truth.dt))];
    rows.push(`${(t + 1.3).toFixed(3)},${(z + 52 + (rnd() - 0.5) * 1.2).toFixed(2)}`);
  }
  logRaw = parseFlightLog(rows.join('\n'));
  logLabel = 'Synthetic demo log: simulated with 12% more drag than the model assumes, plus noise. Not a real flight';
  compute();
}

function calibrate() {
  const { r, m, env, an } = last;
  const cd = calibrateCd((c) => simulate(r, m, env, { cd: c, stopAtApogee: true }).stats.apogee, an.apogee);
  const msg = $('#calMsg');
  msg.innerHTML = cd === null
    ? 'No drag coefficient between 0.05 and 3 matches that apogee. Check the masses, motor and the log units.'
    : `Drag coefficient that matches this apogee: <b>${cd.toFixed(3)}</b> (now ${r.cd}). <button type="button" class="small" id="applyCd" data-cd="${cd.toFixed(3)}">Use ${cd.toFixed(2)}</button>`;
}

// ---------------------------------------------------------------- start
buildControls();
renderMassTable();
syncInputs();
wireEvents();
setupViewer();
compute();
