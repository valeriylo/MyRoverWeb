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
    if (effect_ == Effect::Hazard) {
      // One flash every 800 ms. Square the ramp so the end fades gently.
      const uint32_t phase = (now - flashStart_) % 800;
      const uint32_t remaining = phase < 180 ? 340 : (phase < 520 ? 520 - phase : 0);
      brightness(kFull * remaining * remaining / (340UL * 340UL));
    } else if (effect_ == Effect::Holiday) {
      brightness(holiday(now - flashStart_));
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
        case 0x11: selected_ = kFast; return;
        case 0x12: selected_ = kSport; return;
        case 0x20: beginEffect(Effect::Hazard, now); return;
        case 0x21: light(lit_); return;
        case 0x22: beginEffect(Effect::Holiday, now); return;
      }
    }

    const bool held = length == 2 && bytes[1] == 0xA5;
    const uint8_t direction = (held || length == 1) ? bytes[0] : 0;
    const uint16_t duty = held ? selected_ : kNormal;
    if (blocked_) return;
    const uint16_t turn = duty == kSport ? kSportTurn : kNormal;
    switch (direction) {
      case 0x01: motors(turn, 0, turn, 0); break;
      case 0x02: motors(0, turn, 0, turn); break;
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
  static constexpr uint16_t kFast = 400;
  static constexpr uint16_t kSport = 500;
  static constexpr uint16_t kSportTurn = 300;
  static constexpr uint16_t kFull = 1023;
  Output& output_;
  uint16_t active_[4] = {};
  uint16_t selected_ = kNormal;
  uint32_t lastMotion_ = 0;
  uint32_t timeout_ = 0;
  bool blocked_ = false;
  bool lit_ = false;
  enum class Effect { None, Hazard, Holiday };
  Effect effect_ = Effect::None;
  uint32_t flashStart_ = 0;
  uint16_t brightness_ = 0;

  void stop() {
    motors(0, 0, 0, 0);
    timeout_ = 0;
  }

  void light(bool on) {
    effect_ = Effect::None;
    lit_ = on;
    brightness(on ? kFull : 0);
  }

  void beginEffect(Effect next, uint32_t now) {
    if (effect_ == next) return;
    effect_ = next;
    flashStart_ = now;
    brightness(next == Effect::Holiday ? holiday(0) : kFull);
  }

  static uint16_t holiday(uint32_t elapsed) {
    // Two glints followed by a long swell. Interpolate perceived brightness,
    // then square it for PWM. The first and last values meet at the loop seam.
    struct Key { uint16_t ms, level; };
    static constexpr Key frames[] = {
      {0, 100}, {80, 1000}, {320, 130}, {460, 850}, {760, 100},
      {1650, 1000}, {1850, 1000}, {2900, 100}, {3200, 100}
    };
    const uint32_t t = elapsed % 3200;
    Key prev = frames[0];
    for (const auto& next : frames) {
      if (t < next.ms) {
        const uint32_t level = (prev.level * (next.ms - t) + next.level * (t - prev.ms))
                                / (next.ms - prev.ms);
        return kFull * level * level / 1000000UL;
      }
      prev = next;
    }
    return 0;
  }

  void brightness(uint16_t value) {
    if (value != brightness_) output_.light(value);
    brightness_ = value;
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
