// ESP32-C3, Arduino-ESP32 2.0.16.
// Wiring and original BLE protocol: github.com/MaxiEnergy/DeliveryRobotFirmware
#include <Arduino.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <atomic>
#include <mutex>
#include "RoverDrive.h"

constexpr char kName[] = "Rover Toy 018";
constexpr char kService[] = "0000170d-0018-1000-8000-00805f9b34fb";
constexpr char kControl[] = "00002a60-0018-1000-8000-00805f9b34fb";
constexpr char kVersion[] = "00002a61-0018-1000-8000-00805f9b34fb";
constexpr char kProtocol[] = "RV3:1";
constexpr uint8_t kPins[] = {7, 5, 1, 0};
constexpr uint8_t kLight = 10;

struct Outputs {
  void pwm(uint8_t channel, uint16_t duty) { ledcWrite(channel, duty); }
  void light(bool on) { digitalWrite(kLight, on ? HIGH : LOW); }
};

Outputs outputs;
RoverDrive<Outputs> drive(outputs);
std::mutex driveMutex;
bool connected = false;
uint16_t connectionId = 0;
bool advertiseAgain = false;
uint32_t disconnectedAt = 0;
std::atomic<int> advertisingResult{-1};

void onGap(esp_gap_ble_cb_event_t event, esp_ble_gap_cb_param_t* param) {
  if (event == ESP_GAP_BLE_ADV_START_COMPLETE_EVT) {
    advertisingResult.store(param->adv_start_cmpl.status);
  }
}

class Connections : public BLEServerCallbacks {
  void onConnect(BLEServer*, esp_ble_gatts_cb_param_t* event) override {
    std::lock_guard<std::mutex> lock(driveMutex);
    drive.reset();
    connectionId = event->connect.conn_id;
    connected = true;
    advertiseAgain = false;
  }

  void onDisconnect(BLEServer*, esp_ble_gatts_cb_param_t* event) override {
    std::lock_guard<std::mutex> lock(driveMutex);
    if (!connected || event->disconnect.conn_id != connectionId) return;
    drive.reset();
    connected = false;
    disconnectedAt = millis();
    advertiseAgain = true;
  }
};

class Commands : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* control, esp_ble_gatts_cb_param_t* event) override {
    const std::string packet = control->getValue();
    {
      std::lock_guard<std::mutex> lock(driveMutex);
      if (!connected || event->write.conn_id != connectionId) return;
      drive.receive(reinterpret_cast<const uint8_t*>(packet.data()), packet.size(), millis());
    }
    // Bluefy may cache only the old characteristic. STOP is a safe probe on
    // both firmware versions. Legacy remotes only write and never read it.
    if (packet.size() == 1 && packet[0] == 0) control->setValue(kProtocol);
  }
};

void setup() {
  pinMode(kLight, OUTPUT);
  outputs.light(false);
  for (uint8_t pin : kPins) {
    pinMode(pin, OUTPUT);
    digitalWrite(pin, LOW);
  }
  Serial.begin(115200);
  for (uint8_t channel = 0; channel < 4; ++channel) {
    // Do not accept commands if the timers could not be configured.
    if (!ledcSetup(channel, 20000, 10)) return;
    ledcAttachPin(kPins[channel], channel);
    outputs.pwm(channel, 0);
  }

  BLEDevice::init(kName);
  BLEDevice::setCustomGapHandler(onGap);
  BLEServer* server = BLEDevice::createServer();
  server->setCallbacks(new Connections());
  BLEService* service = server->createService(kService);
  BLECharacteristic* control = service->createCharacteristic(
      kControl, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_READ);
  control->setCallbacks(new Commands());
  control->setValue(kProtocol);
  BLECharacteristic* version = service->createCharacteristic(
      kVersion, BLECharacteristic::PROPERTY_READ);
  version->setAccessPermissions(ESP_GATT_PERM_READ);
  version->setValue(kProtocol);
  service->start();

  // Keep the full name in a separate scan response (31 bytes per packet).
  BLEAdvertising* advertising = server->getAdvertising();
  advertising->addServiceUUID(kService);
  advertising->setScanResponse(true);
  BLEAdvertisementData response;
  response.setName(kName);
  advertising->setScanResponseData(response);
  BLEDevice::startAdvertising();
}

void loop() {
  bool restart = false;
  {
    std::lock_guard<std::mutex> lock(driveMutex);
    const uint32_t now = millis();
    drive.tick(now);
    if (advertiseAgain && now - disconnectedAt >= 200) {
      advertiseAgain = false;
      restart = true;
    }
  }
  if (restart) BLEDevice::startAdvertising();
  // Report boot status over USB once, without waiting for a serial monitor.
  static bool reported = false;
  if (!reported && millis() >= 1500 && advertisingResult.load() >= 0 && Serial) {
    reported = true;
    Serial.printf("%s %s BLE_ADV=%d PWM=%u,%u,%u,%u\n", kName, kProtocol,
                  advertisingResult.load(), ledcRead(0), ledcRead(1),
                  ledcRead(2), ledcRead(3));
  }
  delay(5);
}
