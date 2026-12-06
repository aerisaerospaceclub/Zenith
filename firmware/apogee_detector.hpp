// AERIS apogee detector: header-only, no heap, no STL, no Arduino dependency.
// Same logic as js/detector.js (runDetector). Works on Arduino, Teensy, RP2040, ESP32.
//
//   aeris::ApogeeConfig cfg;            // defaults match the web tool
//   aeris::ApogeeDetector det(cfg);
//   // in your barometer loop (about 25 Hz or faster):
//   if (det.update(millis() / 1000.0f, altitudeAglMetres)) { /* apogee: fire recovery */ }
//
// altitudeAglMetres must be zeroed on the pad (average the first second of samples).
//
// SAFETY: this only DECIDES that apogee has passed. Do not connect it to an ejection
// charge until it has detected apogee correctly on several logged-only flights, and
// keep a backup (a delay charge or a timer). Follow your launch site's safety rules.
#pragma once
#include <stdint.h>

namespace aeris {

struct ApogeeConfig {
  uint8_t window = 5;           // moving-average length in samples (1..32)
  uint8_t consecutive = 4;      // samples in a row below the peak to confirm
  float margin = 0.5f;          // metres below the filtered peak that counts as "falling"
  float launchThreshold = 5.0f; // filtered altitude (m) that counts as launched
  float lockoutS = 2.0f;        // ignore apogee until this long after launch
};

class ApogeeDetector {
 public:
  explicit ApogeeDetector(const ApogeeConfig& c = ApogeeConfig()) : cfg_(c) {
    if (cfg_.window < 1) cfg_.window = 1;
    if (cfg_.window > kMaxWindow) cfg_.window = kMaxWindow;
  }

  // Feed one barometer sample. Returns true exactly once, on the sample that declares apogee.
  bool update(float tS, float altitudeM) {
    buf_[head_] = altitudeM;
    head_ = (uint8_t)((head_ + 1) % cfg_.window);
    if (count_ < cfg_.window) count_++;
    float sum = 0.0f;                       // recomputed each time so rounding never accumulates
    for (uint8_t i = 0; i < count_; i++) sum += buf_[i];
    filtered_ = sum / (float)count_;

    if (!launched_) {
      if (filtered_ > cfg_.launchThreshold) { launched_ = true; launchT_ = tS; }
      else return false;
    }
    if (filtered_ > maxAlt_) { maxAlt_ = filtered_; maxT_ = tS; }
    if (detected_ || (tS - launchT_) < cfg_.lockoutS) return false;

    run_ = (filtered_ < maxAlt_ - cfg_.margin) ? (uint8_t)(run_ + 1) : (uint8_t)0;
    if (run_ >= cfg_.consecutive) { detected_ = true; detectT_ = tS; return true; }
    return false;
  }

  bool launched() const { return launched_; }
  bool detected() const { return detected_; }
  float detectedTimeS() const { return detectT_; }
  float peakTimeS() const { return maxT_; }
  float peakAltitudeM() const { return maxAlt_; }
  float filteredM() const { return filtered_; }

 private:
  static const uint8_t kMaxWindow = 32;
  ApogeeConfig cfg_;
  float buf_[kMaxWindow] = {0};
  uint8_t head_ = 0, count_ = 0, run_ = 0;
  float filtered_ = 0, maxAlt_ = -1e9f, maxT_ = 0, launchT_ = 0, detectT_ = 0;
  bool launched_ = false, detected_ = false;
};

}  // namespace aeris
