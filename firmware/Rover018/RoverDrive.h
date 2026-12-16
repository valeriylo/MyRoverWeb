#pragma once

#include <stddef.h>
#include <stdint.h>

// Output writes the motor channels and the shared headlight. The caller
// serializes BLE events and tick() so that there is no queue of motion writes.
template <typename Output>
class RoverDrive {
 public:
  explicit RoverDrive(Output& output) : output_(output) {}

  void reset() {
    stop();
    blocked_ = false;
    selected_ = kNormal;
    light(false);
  }

  void tick(uint32_t now) {
    // Unsigned subtraction also works when millis() wraps.
    if (timeout_ && now - lastMotion_ >= timeout_) {
      stop();
      // Late repeat packets cannot restart a stopped rover. Release to rearm.
      blocked_ = true;
    }
  }

  void receive(const uint8_t* bytes, size_t length, uint32_t now) {
    tick(now);
    if (length == 1) {
      switch (bytes[0]) {
        case 0x00:
          stop();
          blocked_ = false;
          return;
        case 0x03: light(true); return;
        case 0x06: light(false); return;
        case 0x10: selected_ = kNormal; return;
        case 0x11: selected_ = 300; return;
        case 0x12: selected_ = 400; return;
      }
    }

    const bool held = length == 2 && bytes[1] == 0xA5;
    const uint8_t direction = (held || length == 1) ? bytes[0] : 0;
    const uint16_t duty = held ? selected_ : kNormal;
    if (blocked_) return;
    // Preserve the original channel order. Both turns stay at stock duty.
    switch (direction) {
      case 0x01: motors(kNormal, 0, kNormal, 0); break;
      case 0x02: motors(0, kNormal, 0, kNormal); break;
      case 0x04: motors(0, duty, duty, 0); break;
      case 0x05: motors(duty, 0, 0, duty); break;
      default:
        stop();
        blocked_ = true;
        return;
    }
    lastMotion_ = now;
    timeout_ = held ? 600 : 3000;
  }

 private:
  static constexpr uint16_t kNormal = 230;
  Output& output_;
  uint16_t active_[4] = {};
  uint16_t selected_ = kNormal;
  uint32_t lastMotion_ = 0;
  uint32_t timeout_ = 0;
  bool blocked_ = false;
  bool lit_ = false;

  void stop() {
    motors(0, 0, 0, 0);
    timeout_ = 0;
  }

  void light(bool on) {
    if (lit_ != on) output_.light(on);
    lit_ = on;
  }

  void motors(uint16_t a, uint16_t b, uint16_t c, uint16_t d) {
    const uint16_t next[] = {a, b, c, d};
    // Turn off the old side of each bridge before enabling its opposite.
    for (uint8_t i = 0; i < 4; ++i) {
      if (active_[i] && !next[i]) output_.pwm(i, 0);
    }
    for (uint8_t i = 0; i < 4; ++i) {
      if (next[i] && next[i] != active_[i]) output_.pwm(i, next[i]);
      active_[i] = next[i];
    }
  }
};
