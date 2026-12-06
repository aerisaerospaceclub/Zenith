<p align="center"><img src="img/aeris-full.png" alt="A.E.R.I.S" width="220"></p>

# AERIS Zenith

A free, open-source tool by AERIS to design a model rocket, check its stability and predict its flight.
It runs entirely in the browser: no server, no build step, no accounts.

**Status: v0.1 prototype.** The physics passes its automated tests but has *not* yet been compared with
OpenRocket or with real launches. v1 is reached when predictions match logged flights (see `docs/VALIDATION.md`).

## What it does today

- 3D model viewer (rotate, zoom, cutaway with CG, CP, avionics and parachute) built from the same numbers as the simulation.
- Rocket editor: nose shape, body tube, trapezoid fins, a mass table for every part (CG from real weights).
- Barrowman centre of pressure, stability margin in calibers at liftoff and at burnout.
- Motor library (approximate Estes curves: A8, B6, C6, D12, E9, F15-4, F15-6) plus import of any `.eng` file from ThrustCurve.org. The F15 entries use the published 49.61 N s, 3.45 s burn and 60 g propellant, but the curve shape is approximate: import the real F15 file for best accuracy.
- Flight simulation: thrust, drag, ISA atmosphere, site altitude, temperature, wind, launch rail and tilt,
  parachute (delay charge, at apogee, or at a set time). Plots of altitude, speed, acceleration, flight path.
- Motor selector: flies every motor that fits and ranks them against a target apogee, with the best delay.
- Real-flight comparison: load a CSV, see apogee error, RMS error, and calibrate the drag coefficient.
- Flight-computer test: replays a noisy barometer through the apogee-detection logic for the nose-cone board.
- Build sheet, flight data as CSV, and design save/load as JSON.

## Run it on your computer

```bash
python3 -m http.server 8080        # or: npm run serve
# open http://localhost:8080
```

Use a local server, not a double-click: the page uses ES modules, which browsers block on `file://`.

## Tests

```bash
npm test                            # 34 physics tests, needs only Node 18+
node firmware/test_parity.mjs       # C++ detector vs JavaScript detector, needs g++
```

## Project layout

| Path | What it holds |
| --- | --- |
| `index.html`, `css/style.css` | The page and its styles. Brand colours are the tokens at the top of `style.css` |
| `img/` | AERIS logo variants (full, mark and orbit, orbit, mark, seal, white versions, favicon) |
| `fonts/` | Self-hosted Orbitron (display), Exo 2 (text) and IBM Plex Mono (numbers), all SIL OFL |
| `vendor/` | three.js r128 and OrbitControls (MIT) for the 3D viewer. Copied in so the site has no external requests |
| `js/viewer3d.js` | Builds the 3D rocket from the design. Edit this to change the look of the model |
| `js/atmosphere.js` | ISA air density, pressure, speed of sound |
| `js/motors.js` | Thrust curves, `.eng` parser, built-in motors |
| `js/barrowman.js` | Centre of pressure and stability |
| `js/rocket.js` | Rocket description, mass and CG, drag estimate |
| `js/sim.js` | Flight simulator (2-D point mass, RK4) |
| `js/detector.js` | Barometer model and apogee detector |
| `js/flightlog.js` | CSV import, alignment, error report, drag calibration |
| `js/chart.js`, `js/diagram.js` | Plots and the side-view drawing |
| `js/app.js` | Wires everything to the page |
| `js/config.js` | Thresholds used by the checks (stability, rail speed, Mach, ...) |
| `firmware/apogee_detector.hpp` | The same detector in C++ for the flight computer |
| `tests/run.mjs` | Physics tests |
| `docs/VALIDATION.md` | How to prove the predictions and the flight-log format |

## Theme

The look follows the AERIS palette: `#772eb7` brand purple, `#501f7c` deep purple, `#0f0617` near-black violet and white.
It switches between a light and a dark theme with the viewer's system setting. To change a colour, edit the tokens at the top of
`css/style.css`; the charts and the side view read them from there. Measured flight data is drawn in teal (`--measured`)
so it stays distinguishable from the purple prediction.

## Known limits (read before trusting numbers)

- Built-in motor curves are approximate. Import the real `.eng` file for the motor you fly.
- Drag is a single constant coefficient. Above about Mach 0.5 results get less reliable.
- 2-D point-mass flight with simplified weathercocking. No pitch dynamics, gusts, spin or flutter yet.
- No transitions or boat-tails in the stability calculation yet.
- The checks (stability, rail speed, thrust to weight) are rules of thumb, not safety guarantees.
  Follow your club's safety code.

## Adding things

- **A motor:** use the Import button, or add a line to `SPECS` in `js/motors.js`.
- **A check:** add it in `buildChecks()` in `js/app.js` and a threshold in `js/config.js`.
- **A physics change:** change it in `js/`, add a test in `tests/run.mjs`, run `npm test`.

## Hosting (so you can change it later)

The recommended setup is a GitHub repository plus GitHub Pages. It is free, the site updates on every
push, every change is recorded, and anyone on the team can propose changes by pull request.

1. Create a GitHub organisation or account for AERIS and a **public** repository named `zenith`.
2. Push this folder to it:
   ```bash
   git init && git add . && git commit -m "AERIS Zenith v0.1"
   git branch -M main
   git remote add origin https://github.com/<your-org>/zenith.git
   git push -u origin main
   ```
3. In the repository: **Settings, Pages, Build and deployment, Source: GitHub Actions**.
4. The workflow in `.github/workflows/pages.yml` runs the tests and publishes the site. After a minute it
   is live at `https://<your-org>.github.io/zenith/`. (Private repositories need a paid GitHub plan for Pages.)
5. To change the software: edit a file, commit, push. The site updates itself. Failing tests stop the deploy.
6. Optional: under Settings, Pages, add a custom domain such as `zenith.aeris.org`.

Alternatives that also serve this folder as-is: Cloudflare Pages, Netlify, Vercel (all free tiers, with
preview links for each pull request). If you later add a server (for example a Python simulator),
Hugging Face Spaces or Streamlit Community Cloud are the easy next step.

## Licence

MIT, see `LICENSE`. Change it before the first public commit if AERIS prefers another licence.
Do not copy code from OpenRocket or RocketPy into this project without checking their licences;
use them to cross-check results instead.

## Renaming it

The name appears in `index.html` (title and header), `js/app.js` (build sheet text and storage key), `package.json` and this file. Search for `Zenith`.
