// Checks that the C++ detector fires on the same sample as the JavaScript one.
// Needs g++.  Run: node firmware/test_parity.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILTIN_MOTORS } from '../js/motors.js';
import { defaultRocket } from '../js/rocket.js';
import { simulate } from '../js/sim.js';
import { sampleBarometer, runDetector } from '../js/detector.js';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'aeris-fw-'));
const exe = join(dir, 'detector_test');
execFileSync('g++', ['-O2', '-std=c++11', '-Wall', join(here, 'test_main.cpp'), '-o', exe], { stdio: 'inherit' });

const env = { siteAlt: 0, dT: 0, wind: 2, railLength: 1, tiltDeg: 0, deployMode: 'none', delay: 5, chute: { diameter: 0.3, cd: 0.8 } };
const p = { window: 5, consecutive: 4, margin: 0.5, launchThreshold: 5, lockout: 2 };
let bad = 0, n = 0;
for (const motor of BUILTIN_MOTORS.slice(0, 3)) {
  const sim = simulate(defaultRocket(), motor, env, { maxTime: 40 });
  for (let seed = 1; seed <= 25; seed++) {
    const fs = 25, smp = sampleBarometer(sim, fs, 0.3, seed);
    const js = runDetector(smp, p).detected;
    const csv = smp.t.map((t, i) => `${t.toFixed(5)},${smp.h[i].toFixed(5)}`).join('\n');
    const out = execFileSync(exe, [p.window, p.consecutive, p.margin, p.launchThreshold, p.lockout].map(String), { input: csv }).toString().trim();
    const cpp = Number(out);
    n++;
    if (!js || cpp < 0 || Math.abs(cpp - js.t) > 1 / fs + 1e-6) { bad++; console.log(`MISMATCH ${motor.name} seed ${seed}: js ${js && js.t} cpp ${cpp}`); }
  }
}
console.log(`${n - bad}/${n} runs agree (C++ within one sample of JavaScript)`);
process.exit(bad ? 1 : 0);
