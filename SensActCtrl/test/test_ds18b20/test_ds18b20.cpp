#include <unity.h>
#include "sensors/DS18B20Sensor.h"
using namespace SensActCtrl;

// Same definition as the native shim in DS18B20Sensor.cpp, so the test can own
// a bus the way BrewControl's PeripheralRegistry does.
class OneWire { public: OneWire() {} explicit OneWire(int) {} };

namespace SensActCtrl {
void ds18b20SetMillisForTest(uint32_t ms);
void ds18b20SetTempForTest(float c);
}

// Same value as the DEVICE_DISCONNECTED_C shim: what a pulled sensor reads.
static constexpr float kPulled = -127.0f;

// Ticks every 10 ms from `from` to `to` (inclusive), like loop() would.
static void runSensor(DS18B20Sensor& s, uint32_t from, uint32_t to) {
    for (uint32_t t = from; t <= to; t += 10) {
        ds18b20SetMillisForTest(t);
        s.tick();
    }
}

// ── Caller-owned bus ─────────────────────────────────────────────────────────

void test_sensors_on_caller_bus_leave_it_alone() {
    // Heap-allocated: a sensor that wrongly owned the bus would delete it and
    // the delete below would be a double free.
    OneWire* bus = new OneWire(4);
    const uint8_t addr[8] = {0x28, 0xff, 0x19, 0xc6, 0xa1, 0x16, 0x05, 0xd3};
    {
        DS18B20Sensor first("HLT", *bus);
        DS18B20Sensor second("MLT", *bus, addr);
        first.begin();
        second.begin();
        first.tick();
        second.tick();
        TEST_ASSERT_EQUAL_STRING("HLT", first.id());
        TEST_ASSERT_EQUAL_UINT32(750, first.conversionTimeMs());
    }
    delete bus;
}

void test_caller_bus_resolution_sets_conversion_time() {
    OneWire bus(4);
    DS18B20Sensor s("HLT", bus, /*resolutionBits=*/10);
    TEST_ASSERT_EQUAL_UINT32(188, s.conversionTimeMs());
    TEST_ASSERT_EQUAL(Quantity::Temperature, s.channel(0).meta.quantity);
}

// ── Pulled sensor ────────────────────────────────────────────────────────────

void test_pulled_sensor_reports_fault_and_recovers() {
    ds18b20SetTempForTest(65.0f);
    DS18B20Sensor s("HLT", /*pin=*/4);
    ds18b20SetMillisForTest(0);
    s.begin();
    runSensor(s, 0, 2000);
    TEST_ASSERT_TRUE(s.channel(0).reading.valid);
    TEST_ASSERT_NULL(s.fault());

    // Invalid with the next read, a fault only once it has lasted.
    ds18b20SetTempForTest(kPulled);
    runSensor(s, 2010, 10000);
    TEST_ASSERT_FALSE(s.channel(0).reading.valid);
    TEST_ASSERT_NULL(s.fault());
    runSensor(s, 10010, 14000);
    TEST_ASSERT_NOT_NULL(s.fault());

    ds18b20SetTempForTest(64.0f);
    runSensor(s, 14010, 16000);
    TEST_ASSERT_TRUE(s.channel(0).reading.valid);
    TEST_ASSERT_NULL(s.fault());
}

void test_short_dropouts_are_no_fault() {
    ds18b20SetTempForTest(65.0f);
    DS18B20Sensor s("HLT", /*pin=*/4);
    ds18b20SetMillisForTest(0);
    s.begin();
    // 8 s without a reading, 2 s with one, four times over: never 10 s in a row.
    for (uint32_t start = 0; start < 40000; start += 10000) {
        ds18b20SetTempForTest(kPulled);
        runSensor(s, start, start + 7990);
        TEST_ASSERT_NULL(s.fault());
        ds18b20SetTempForTest(65.0f);
        runSensor(s, start + 8000, start + 9990);
        TEST_ASSERT_NULL(s.fault());
    }
}

void test_sensor_missing_from_start_reports_fault() {
    ds18b20SetTempForTest(kPulled);
    DS18B20Sensor s("HLT", /*pin=*/4);
    ds18b20SetMillisForTest(0);
    s.begin();
    runSensor(s, 0, 5000);
    TEST_ASSERT_NULL(s.fault());
    runSensor(s, 5010, 12000);
    TEST_ASSERT_NOT_NULL(s.fault());
}

int main(int, char**) {
    UNITY_BEGIN();
    RUN_TEST(test_sensors_on_caller_bus_leave_it_alone);
    RUN_TEST(test_caller_bus_resolution_sets_conversion_time);
    RUN_TEST(test_pulled_sensor_reports_fault_and_recovers);
    RUN_TEST(test_short_dropouts_are_no_fault);
    RUN_TEST(test_sensor_missing_from_start_reports_fault);
    return UNITY_END();
}
