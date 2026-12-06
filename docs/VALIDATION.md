# Validation plan

v1 means the predictions have been checked against real flights. Work through the layers in order.

## 1. Automated tests (done)

`npm test` covers: ISA values, thrust integration, the closed-form rocket equation in a vacuum,
Barrowman against a hand calculation, descent speed against terminal velocity, the apogee detector,
log import and drag calibration. These prove the code does what the equations say, not that the equations
match reality.

## 2. Cross-check with OpenRocket (to do)

Build 10 rockets with different shapes and masses. For each, record in OpenRocket: CP, CG, stability,
apogee, max speed, time to apogee. Enter the same rocket and motor (same `.eng` file) here. Target:
CP and CG within 0.1 caliber, apogee within 10%. Put the comparison table in this folder. A disagreement
means a bug or a modelling difference to understand, not an average to take.

## 3. Real flights (to do)

Fly an instrumented rocket at least 5 times. For every flight record:

- measured mass (with motor, before launch), motor and delay, launch rail length, tilt
- wind speed (a hand anemometer is fine), temperature, site altitude
- the flight computer log

Compare predicted and measured apogee with "Compare with a real flight". Calibrate the drag coefficient on
the first flights, then check the later flights **without** recalibrating. v1 target: apogee within 10%
on at least 5 flights. Store every log and its conditions in `docs/flights/` (one CSV and one JSON each).

## Flight log format v1

CSV with a header row. Required: a time column and an altitude or pressure column.

```
time_ms,pressure_pa,altitude_m,ax_g,ay_g,az_g
0,101325,0.00,0.00,0.00,1.00
```

The tool reads `time_s` or `time_ms`, and `altitude_m`, `alt_ft` or `pressure_pa`. Extra columns are ignored.
Log from before launch so the pad average is captured. Do not change the format without bumping a version number here.

## Flight computer checklist

1. Log only, no ejection, on at least 3 flights. Check detected apogee against the log.
2. Test the tool's "Flight computer test" with your real sensor's noise and sample rate.
3. Only then connect deployment, and keep a backup (delay charge or timer).
4. Vent the bay with 2 to 3 small holes, away from ejection gases, or pressure readings will be wrong.
