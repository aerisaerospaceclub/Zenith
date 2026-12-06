// 3-D model viewer for AERIS Zenith. Builds the rocket from the same numbers the physics uses,
// so what you see is what is being simulated. Needs THREE and THREE.OrbitControls (see vendor/).
import { noseRadius } from './diagram.js';

const S = 0.1; // scene units per mm (1 unit = 1 cm)
const COL = {
  nose: 0xf1e9fb, body: 0x772eb7, fin: 0x501f7c, band: 0xffffff, motor: 0x2a2a33, nozzle: 0x8a8a96,
  chute: 0x4cc9e6, avionics: 0x7be3b0, cg: 0xffffff, cp: 0xff9f43,
};

let T = null;           // THREE namespace
let el = null;          // container element
let renderer, scene, camera, controls, group, grid, ro, io;
let canvas, fallback;
let ok = false, dirty = true, visible = true;
let last = null, fitLen = 0;
const opts = { cutaway: false, spin: false, wire: false, explode: 0 };
let prevExp = 0, hoverPart = null, selPart = null, onSelect = () => {}, tipEl = null;
const base = new Map(); // mesh -> base position, for the explode slider

const label = (text, color) => {
  const c = document.createElement('canvas'); c.width = 256; c.height = 96;
  const g = c.getContext('2d');
  g.font = '700 54px Orbitron, "Exo 2", system-ui, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 8; g.strokeStyle = 'rgba(15,6,23,0.9)'; g.strokeText(text, 128, 50);
  g.fillStyle = color; g.fillText(text, 128, 50);
  const tex = new T.CanvasTexture(c);
  const sp = new T.Sprite(new T.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sp.scale.set(5.3, 2, 1); sp.renderOrder = 10;
  return sp;
};

function disposeGroup(g) {
  g.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) { (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); }); }
  });
  while (g.children.length) g.remove(g.children[0]);
}

function build(d) {
  disposeGroup(group); base.clear();
  const tag_ = (m, part) => { m.userData.part = part; base.set(m, m.position.clone()); return m; };
  const { rocket: r, cp, cg, motor } = d;
  const R = r.body.diameter / 2, Ln = r.nose.length, Lb = r.body.length, L = Ln + Lb;
  const Y = (x) => (L / 2 - x) * S;            // axis position (mm from nose tip) -> scene y
  const clip = opts.cutaway ? [new T.Plane(new T.Vector3(0, 0, -1), 0)] : [];
  const std = (color, extra = {}) => new T.MeshStandardMaterial({
    color, roughness: 0.42, metalness: 0.12, side: T.DoubleSide, clippingPlanes: clip, wireframe: opts.wire, emissive: 0x000000, ...extra,
  });

  // nose
  const pts = [];
  for (let i = 0; i <= 48; i++) {
    const x = (Ln * i) / 48;
    pts.push(new T.Vector2(Math.max(0, noseRadius(r.nose.shape, R, Ln, x)) * S, Y(x)));
  }
  group.add(tag_(new T.Mesh(new T.LatheGeometry(pts, 72), std(COL.nose)), 'nose'));

  // body tube
  const body = new T.Mesh(new T.CylinderGeometry(R * S, R * S, Lb * S, 72, 1, true), std(COL.body));
  body.position.y = Y(Ln + Lb / 2); group.add(tag_(body, 'body'));
  // trim band at the nose/body joint
  const band = new T.Mesh(new T.CylinderGeometry(R * S * 1.012, R * S * 1.012, 3 * S, 72, 1, true), std(COL.band));
  band.position.y = Y(Ln + 2); group.add(tag_(band, 'body'));

  // fins
  const f = r.fins, n = Math.max(0, Math.round(f.count));
  const Xb = L - (f.offset || 0) - f.root;
  const sh = new T.Shape();
  const P = (x, rad) => [(rad - 0.6) * S, Y(x)];
  const poly = [[Xb, R], [Xb + f.sweep, R + f.span], [Xb + f.sweep + f.tip, R + f.span], [Xb + f.root, R]];
  poly.forEach(([x, rad], i) => { const [a, b] = P(x, rad); if (i === 0) sh.moveTo(a, b); else sh.lineTo(a, b); });
  sh.closePath();
  const thick = Math.max(1.2, Math.min(3, R / 8));
  const fg = new T.ExtrudeGeometry(sh, { depth: thick * S, bevelEnabled: false });
  fg.translate(0, 0, -thick * S / 2);
  for (let i = 0; i < n; i++) {
    const m = new T.Mesh(fg, std(COL.fin)); m.rotation.y = (i * 2 * Math.PI) / n + Math.PI / 2;
    group.add(tag_(m, 'fins'));
  }

  // motor + nozzle
  const mAft = L + (r.motorOverhang || 0), mR = motor.diameter / 2;
  const mot = new T.Mesh(new T.CylinderGeometry(mR * S, mR * S, motor.length * S, 48), std(COL.motor, { side: T.FrontSide, roughness: 0.6, clippingPlanes: [] }));
  mot.position.y = Y(mAft - motor.length / 2); group.add(tag_(mot, 'motor'));
  const noz = new T.Mesh(new T.CylinderGeometry(mR * 0.62 * S, mR * 0.8 * S, 5 * S, 32), std(COL.nozzle, { metalness: 0.7, roughness: 0.3, side: T.FrontSide }));
  noz.position.y = Y(mAft + 2.5); group.add(tag_(noz, 'motor'));

  // internals (find them by name in the mass list)
  const at = (re) => (r.masses.find((m) => re.test(m.label)) || {}).pos;
  const chutePos = at(/parachute|recovery/i);
  if (Number.isFinite(Number(chutePos))) {
    const c = new T.Mesh(new T.CylinderGeometry(R * 0.7 * S, R * 0.7 * S, 45 * S, 32), std(COL.chute, { side: T.FrontSide, clippingPlanes: [] }));
    c.position.y = Y(Number(chutePos)); group.add(tag_(c, 'parachute'));
  }
  const avPos = at(/avionics|flight computer/i);
  if (Number.isFinite(Number(avPos))) {
    const a = new T.Mesh(new T.BoxGeometry(R * 1.0 * S, 24 * S, R * 0.7 * S), std(COL.avionics, { side: T.FrontSide, clippingPlanes: [] }));
    a.position.y = Y(Number(avPos)); group.add(tag_(a, 'avionics'));
  }

  // CG and CP markers (always on top)
  const ring = (x, color) => {
    const m = new T.Mesh(new T.TorusGeometry((R + 3) * S, 0.5 * S * 1.2, 12, 72),
      new T.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 }));
    m.rotation.x = Math.PI / 2; m.position.y = Y(x); m.renderOrder = 9; return m;
  };
  const tag = (x, text, color, side) => {
    const s = label(text, color); s.position.set(side * (R + f.span + 9) * S, Y(x), 0); return s;
  };
  if (Number.isFinite(cp)) { group.add(ring(cp, COL.cp)); group.add(tag(cp, 'CP', '#ff9f43', 1)); }
  if (Number.isFinite(cg)) { group.add(ring(cg, COL.cg)); group.add(tag(cg, 'CG', '#ffffff', -1)); }

  // ground grid under the model
  const gy = -(L / 2 + 12) * S;
  grid.position.y = gy;
  group.userData = { L, R, span: f.span };
  applyExplode(); paintHighlight();
  return L;
}

function fit(preset = 'iso') {
  const { L = 330, R = 12, span = 40 } = group.userData;
  const fov = camera.fov * Math.PI / 180;
  const half = Math.max(L * S / 2, (R + span) * S);
  const d = (half * 0.98) / Math.tan(fov / 2) * (preset === 'nose' ? 0.8 : 1) + 8;
  const dirs = { iso: [0.62, 0.22, 0.75], side: [0, 0, 1], nose: [0.0001, 1, 0.0001] };
  const v = new T.Vector3(...(dirs[preset] || dirs.iso)).normalize().multiplyScalar(d);
  camera.position.copy(v); controls.target.set(0, 0, 0); camera.lookAt(0, 0, 0);
  controls.update(); dirty = true; fitLen = L;
}


// ---- explode, highlight, picking ------------------------------------------
function applyExplode() {
  const k = opts.explode, { span = 40 } = group.userData || {};
  base.forEach((p0, m) => {
    const part = m.userData.part; m.position.copy(p0);
    if (!k) return;
    if (part === 'nose') m.position.y += k * 9;
    else if (part === 'motor') m.position.y -= k * 11;
    else if (part === 'avionics') m.position.y += k * 9;
    else if (part === 'parachute') m.position.y += k * 3;
    else if (part === 'fins') { const a = m.rotation.y; m.position.x += Math.cos(a) * k * span * S * 0.6; m.position.z -= Math.sin(a) * k * span * S * 0.6; }
  });
  dirty = true;
}
function paintHighlight() {
  group.traverse((o) => {
    if (!o.material || !o.userData.part || !o.material.emissive) return;
    const p = o.userData.part;
    o.material.emissive.setHex(p === selPart ? 0x5a2a99 : p === hoverPart ? 0x35186a : 0x000000);
  });
  dirty = true;
}
function describe(part) {
  const r = last && last.rocket; if (!r) return null;
  const f = r.fins, D = r.body.diameter, m = last.motor;
  const mass = (re) => { const x = r.masses.find((q) => re.test(q.label)); return x ? `${Number(x.mass) || 0} g` : null; };
  const T_ = {
    nose: ['Nose cone', `${r.nose.shape} shape, ${r.nose.length} mm long, ${D} mm across${mass(/nose cone/i) ? ', ' + mass(/nose cone/i) : ''}`],
    body: ['Body tube', `${D} mm across, ${r.body.length} mm long${mass(/body tube/i) ? ', ' + mass(/body tube/i) : ''}`],
    fins: ['Fins', `${f.count} fins: root ${f.root}, tip ${f.tip}, span ${f.span}, sweep ${f.sweep} mm${mass(/fin/i) ? ', ' + mass(/fin/i) : ''}`],
    motor: ['Motor', `${m.name || 'Motor'}: ${m.diameter} mm wide, ${m.length} mm long`],
    parachute: ['Parachute bay', `${mass(/parachute|recovery/i) || ''} wadding, chute and shock cord`],
    avionics: ['Avionics bay', 'Flight computer in the nose cone. Sits ahead of the centre of gravity, which helps stability.'],
  };
  return T_[part] ? { title: T_[part][0], text: T_[part][1] } : null;
}
function pick(ev) {
  const rc = canvas.getBoundingClientRect();
  const v = new T.Vector2(((ev.clientX - rc.left) / rc.width) * 2 - 1, -((ev.clientY - rc.top) / rc.height) * 2 + 1);
  const ray = new T.Raycaster(); ray.setFromCamera(v, camera);
  const hit = ray.intersectObjects(group.children.filter((o) => o.userData.part), false)[0];
  return hit ? hit.object.userData.part : null;
}
function wirePointer() {
  let down = null, raf = 0, lastEv = null;
  canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; opts.spinWas = opts.spin; });
  canvas.addEventListener('pointermove', (e) => {
    if (down) { if (tipEl) tipEl.hidden = true; return; }
    lastEv = e;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0; const p = pick(lastEv);
      if (p !== hoverPart) { hoverPart = p; paintHighlight(); }
      canvas.style.cursor = p ? 'pointer' : 'grab';
      if (tipEl) {
        const d = p && describe(p);
        tipEl.hidden = !d;
        if (d) { tipEl.textContent = d.title; const rc = el.getBoundingClientRect(); tipEl.style.left = (lastEv.clientX - rc.left + 14) + 'px'; tipEl.style.top = (lastEv.clientY - rc.top + 14) + 'px'; }
      }
    });
  });
  canvas.addEventListener('pointerleave', () => { hoverPart = null; if (tipEl) tipEl.hidden = true; paintHighlight(); });
  canvas.addEventListener('pointerup', (e) => {
    const moved = down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5; down = null;
    if (moved) return;
    const p = pick(e);
    selPart = p === selPart ? null : p; paintHighlight(); onSelect(selPart, selPart && describe(selPart));
  });
  canvas.addEventListener('dblclick', () => { api.view('iso'); });
  canvas.tabIndex = 0;
  canvas.addEventListener('keydown', (e) => {
    const k = { '+': 0.8, '=': 0.8, '-': 1.25, _: 1.25 }[e.key]; if (k) { api.zoom(k); e.preventDefault(); }
    if (e.key === 'Escape') { selPart = null; paintHighlight(); onSelect(null, null); }
  });
}

function size() {
  if (!ok) return;
  const w = Math.max(220, el.clientWidth), h = el.clientHeight || 360;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); dirty = true;
}

function loop() {
  requestAnimationFrame(loop);
  if (!ok || !visible) return;
  if (opts.spin) { group.rotation.y += 0.006; dirty = true; }
  const moved = controls.update();
  if (dirty || moved) { renderer.render(scene, camera); dirty = false; }
}

export function initViewer(container, THREE_) {
  T = THREE_ || window.THREE; el = container;
  fallback = el.querySelector('.v3-fallback'); tipEl = el.querySelector('.v3-tip');
  canvas = el.querySelector('canvas');
  try {
    if (!T || !T.OrbitControls) throw new Error('three.js did not load');
    renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: false });
    renderer.localClippingEnabled = true;
    renderer.outputEncoding = T.sRGBEncoding;
  } catch (e) {
    const lib = !T || !T.OrbitControls;
    if (fallback) { fallback.hidden = false; fallback.textContent = lib ? '3D view could not start: the 3D library files (vendor/three.min.js and vendor/OrbitControls.js) did not load. Check that the vendor folder is in the repository. The side view above still works.' : '3D view needs WebGL, which is not available here. The side view above still works.'; }
    canvas.hidden = true; el.classList.add('no-gl');
    return { ok: false, update() {}, setCutaway() {}, setSpin() {}, view() {}, setExplode() {}, setWire() {}, zoom() {}, onSelect() {}, select() {} };
  }
  ok = true;
  scene = new T.Scene();
  camera = new T.PerspectiveCamera(32, 1, 0.5, 600);
  scene.add(new T.HemisphereLight(0xe9dcff, 0x1a0b2b, 0.9));
  const key = new T.DirectionalLight(0xffffff, 0.95); key.position.set(6, 10, 8); scene.add(key);
  const rim = new T.DirectionalLight(0x9a5fe0, 0.9); rim.position.set(-8, 2, -6); scene.add(rim);
  group = new T.Group(); scene.add(group);
  grid = new T.GridHelper(60, 24, 0x772eb7, 0x3a1b5c);
  grid.material.transparent = true; grid.material.opacity = 0.45; scene.add(grid);
  controls = new T.OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = 0.09; controls.minDistance = 8; controls.maxDistance = 160;
  controls.addEventListener('change', () => { dirty = true; });
  controls.rotateSpeed = 0.9; controls.screenSpacePanning = true;
  wirePointer();
  ro = new ResizeObserver(size); ro.observe(el);
  io = new IntersectionObserver((e) => { visible = e[0].isIntersecting; dirty = true; }); io.observe(el);
  size(); loop();
  // text labels use Orbitron; redraw once it has loaded
  if (document.fonts && document.fonts.load) document.fonts.load('700 20px Orbitron').then(() => { if (last) api.update(last); });
  return api;
}

const api = {
  ok: true,
  update(d) {
    last = d;
    const L = build(d);
    if (!fitLen) fit('iso'); else if (Math.abs(L - fitLen) / fitLen > 0.3) fit('iso');
    canvas.setAttribute('aria-label', `3D model of ${d.rocket.name || 'the rocket'}, ${Math.round(L)} millimetres long. Drag to rotate, scroll to zoom.`);
    dirty = true;
  },
  setExplode(k) { opts.explode = Math.max(0, Math.min(1, +k || 0)); if (group) { applyExplode(); const f = (1 + 0.3 * opts.explode) / (1 + 0.3 * prevExp); prevExp = opts.explode; api.zoom(f); } },
  setWire(v) { opts.wire = !!v; if (last) { build(last); dirty = true; } },
  zoom(f) { const v = camera.position.clone().sub(controls.target).multiplyScalar(f); const d = Math.max(controls.minDistance, Math.min(controls.maxDistance, v.length())); camera.position.copy(controls.target).add(v.setLength(d)); controls.update(); dirty = true; },
  onSelect(fn) { onSelect = fn; },
  select(p) { selPart = p; if (group) paintHighlight(); },
  setCutaway(v) { opts.cutaway = !!v; if (last) { build(last); dirty = true; } },
  setSpin(v) { opts.spin = !!v; if (!v) { dirty = true; } },
  view(p) { group.rotation.y = 0; fit(p); },
};
