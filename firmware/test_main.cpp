// Reads "t,h" lines on stdin, prints the detection time (or -1). Used by test_parity.mjs.
#include <cstdio>
#include <cstdlib>
#include "apogee_detector.hpp"
int main(int argc, char** argv) {
  aeris::ApogeeConfig c;
  if (argc >= 6) { c.window = atoi(argv[1]); c.consecutive = atoi(argv[2]); c.margin = atof(argv[3]); c.launchThreshold = atof(argv[4]); c.lockoutS = atof(argv[5]); }
  aeris::ApogeeDetector d(c);
  double t, h;
  while (scanf("%lf,%lf", &t, &h) == 2) if (d.update((float)t, (float)h)) { printf("%.4f\n", t); return 0; }
  printf("-1\n");
  return 0;
}
