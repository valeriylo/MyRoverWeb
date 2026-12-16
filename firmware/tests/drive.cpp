// Run on a computer, without BLE or a board, from the firmware directory:
// c++ -std=c++11 -Wall -Wextra -pedantic tests/drive.cpp -o /tmp/rover-test && /tmp/rover-test
#include <array>
#include <cassert>
#include <initializer_list>
#include "../Rover018/RoverDrive.h"

struct FakeOutputs {
  std::array<uint16_t, 4> channels = {};
  bool lit = false;
  unsigned writes = 0;

  void pwm(uint8_t i, uint16_t duty) {
    assert(i < 4);
    assert(duty == 0 || duty == 230 || duty == 300 || duty == 400);
    assert(channels[i] != duty);
    assert(!duty || channels[i ^ 1] == 0);
    channels[i] = duty;
    ++writes;
  }

  void light(bool on) {
    assert(lit != on);
    lit = on;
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

  const uint16_t speeds[] = {230, 300, 400};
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
    out.expect(230, 0, 230, 0);
    send(2100, {2, 0xA5});
    out.expect(0, 230, 0, 230);
    send(2150, {0});
    out.expect();
  }

  // Light and speed commands neither start the motors nor extend the lease.
  send(2500, {4, 0xA5});
  send(3000, {3});
  send(3099, {0x11});
  out.expect(0, 400, 400, 0);
  assert(out.lit);
  drive.tick(3100);
  out.expect();
  send(3200, {4, 0xA5});  // late repeat
  send(3250, {6});
  assert(!out.lit);
  out.expect();
  send(3300, {0});
  send(3310, {4, 0xA5});
  out.expect(0, 300, 300, 0);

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
  assert(!out.lit);
  send(UINT32_MAX - 99, {4, 0xA5});
  drive.tick(499);
  out.expect(0, 230, 230, 0);
  drive.tick(500);
  out.expect();
  drive.reset();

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
