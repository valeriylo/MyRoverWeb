// Run on a computer, without BLE or a board, from the firmware directory:
// c++ -std=c++11 -Wall -Wextra -pedantic tests/drive.cpp -o /tmp/rover-test && /tmp/rover-test
#include <array>
#include <cassert>
#include <initializer_list>
#include "../Rover018/RoverDrive.h"

struct FakeOutputs {
  std::array<uint16_t, 4> channels = {};
  uint16_t level = 0;
  unsigned writes = 0;

  void pwm(uint8_t i, uint16_t duty) {
    assert(i < 4);
    assert(duty == 0 || duty == 230 || duty == 300 || duty == 400 || duty == 500);
    assert(channels[i] != duty);
    assert(!duty || channels[i ^ 1] == 0);
    channels[i] = duty;
    ++writes;
  }

  void light(uint16_t brightness) {
    assert(brightness <= 1023 && brightness != level);
    level = brightness;
  }

  void expect(uint16_t a = 0, uint16_t b = 0, uint16_t c = 0, uint16_t d = 0) {
    const std::array<uint16_t, 4> wanted = {{a, b, c, d}};
    assert(channels == wanted);
  }
};

int main() {
  FakeOutputs out;
  RoverDrive<FakeOutputs> drive(out);
  auto send = [&](uint32_t now, std::initializer_list<uint8_t> bytes) {
    drive.receive(bytes.begin(), bytes.size(), now);
  };

  const uint16_t speeds[] = {230, 400, 500};
  const uint16_t turns[] = {230, 230, 300};
  for (uint8_t i = 0; i < 3; ++i) {
    const uint16_t duty = speeds[i];
    send(0, {static_cast<uint8_t>(0x10 + i)});
    out.expect();
    send(10, {4, 0xA5});
    out.expect(0, duty, duty, 0);
    const unsigned writes = out.writes;
    for (unsigned ms = 170; ms < 2000; ms += 160) send(ms, {4, 0xA5});
    assert(out.writes == writes);
    send(2000, {5, 0xA5});
    out.expect(duty, 0, 0, duty);
    send(2050, {1, 0xA5});
    out.expect(turns[i], 0, turns[i], 0);
    send(2100, {2, 0xA5});
    out.expect(0, turns[i], 0, turns[i]);
    send(2150, {0});
    out.expect();
  }

  // Light and speed commands neither start the motors nor extend the lease.
  send(2500, {4, 0xA5});
  send(3000, {3});
  send(3099, {0x11});
  out.expect(0, 500, 500, 0);
  assert(out.level == 1023);
  drive.tick(3100);
  out.expect();
  send(3200, {4, 0xA5});  // late repeat
  send(3250, {6});
  assert(!out.level);
  out.expect();
  send(3300, {0});
  send(3310, {4, 0xA5});
  out.expect(0, 400, 400, 0);

  // A delayed packet can precede the loop tick. It must still time out.
  send(3910, {4, 0xA5});
  out.expect();
  send(4000, {0});
  send(4001, {4});
  drive.tick(7000);
  out.expect(0, 230, 230, 0);
  drive.tick(7001);
  out.expect();
  send(7100, {0});
  send(7101, {5});
  out.expect(230, 0, 0, 230);

  // A disconnect resets the speed, light, timer and motion.
  send(7200, {3});
  drive.reset();
  out.expect();
  assert(!out.level);
  send(UINT32_MAX - 99, {4, 0xA5});
  drive.tick(499);
  out.expect(0, 230, 230, 0);
  drive.tick(500);
  out.expect();
  drive.reset();

  // Flash, fade and pause continue after STOP, with either initial lamp state.
  for (uint8_t initial : {3, 6}) {
    send(0, {initial});
    send(1, {0x20});
    assert(out.level == 1023);
    send(80, {0});
    drive.tick(181);
    assert(out.level == 1023);
    for (uint32_t t = 186; t <= 521; t += 5) {
      auto previous = out.level;
      drive.tick(t);
      assert(out.level <= previous);
      if (t == 351) assert(out.level == 255);
      out.expect();
    }
    assert(!out.level);
    drive.tick(800);
    assert(!out.level);
    drive.tick(801);
    assert(out.level == 1023);
    send(1200, {0x21});
    drive.tick(1550);
    assert(out.level == (initial == 3 ? 1023 : 0));
  }

  // Light changes do not keep motors running. A direct light command cancels the flash.
  send(1600, {0x12});
  send(1610, {1, 0xA5});
  send(2150, {0x20});
  out.expect(300, 0, 300, 0);
  drive.tick(2210);
  out.expect();
  send(2230, {0x03});
  drive.tick(2730);
  assert(out.level == 1023);
  send(2740, {0});
  send(2750, {1}); // legacy turn remains at stock speed
  out.expect(230, 0, 230, 0);
  send(2760, {0});
  send(UINT32_MAX - 99, {0x20});
  drive.tick(250);
  assert(out.level == 255);
  drive.reset();
  drive.tick(700);
  assert(!out.level);

  // Switching effects keeps the original steady lighting preference.
  send(0, {3});
  send(1, {0x20});
  send(1000, {0x22});
  assert(out.level == 10);
  drive.tick(1080);
  assert(out.level == 1023);
  drive.tick(1320);
  assert(out.level < 20);
  drive.tick(1460);
  assert(out.level > 700 && out.level < 800);
  drive.tick(1760);
  assert(out.level == 10);
  for (uint32_t ms = 1765; ms <= 2650; ms += 5) {
    const auto prev = out.level;
    drive.tick(ms);
    assert(out.level >= prev);
    out.expect();
  }
  assert(out.level == 1023);
  drive.tick(4200);
  assert(out.level == 10);
  send(4201, {0x21});
  assert(out.level == 1023);
  send(4400, {0x22});
  send(4500, {6});
  drive.tick(6000);
  assert(!out.level);
  send(6100, {0x22});
  drive.reset();
  drive.tick(7800);
  assert(!out.level);

  // Invalid packets never turn an idle rover on or leave it moving.
  for (const auto& invalid : {std::initializer_list<uint8_t>{}, {4, 1}, {4, 0xA5, 0},
                              {3, 0xA5}, {0x12, 0xA5}, {0xff}}) {
    send(8000, {0});
    send(8010, {4, 0xA5});
    out.expect(0, 230, 230, 0);
    send(8020, invalid);
    out.expect();
  }
}
