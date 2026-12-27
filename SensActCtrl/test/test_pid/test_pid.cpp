#include <unity.h>

#include <string.h>

#include "controllers/PIDController.h"
#include "../mocks/MockSensor.h"
#include "../mocks/MockActuator.h"

using SensActCtrl::PIDController;
using SensActCtrl::TuningMethod;
using SensActCtrl::SensorMeta;
using SensActCtrl::ActuatorMeta;
using SensActCtrl::ValueKind;
using SensActCtrl::Quantity;
using SensActCtrl::test::MockSensor;
using SensActCtrl::test::MockActuator;

static SensorMeta tempMeta() {
  return SensorMeta{ValueKind::Continuous, Quantity::Temperature, "\xc2\xb0""C",
                    -55.0f, 125.0f, 0.0625f};
}
static ActuatorMeta dutyMeta() {
  return ActuatorMeta{ValueKind::Continuous, Quantity::DutyCycle, "",
                      0.0f, 1.0f, 0.01f};
}

void test_manual_tuning_stored_and_readable() {
  MockSensor s("t1", tempMeta());
  MockActuator a("o1", dutyMeta());
  PIDController pid("pid", s, a, 0.0f, 1.0f);

  pid.setTunings(2.5f, 0.1f, 0.05f);
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 2.5f, pid.kp());
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.1f, pid.ki());
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.05f, pid.kd());
}

void test_step_response_positive_error_produces_positive_output() {
  MockSensor s("t1", tempMeta());
  MockActuator a("o1", dutyMeta());
  PIDController pid("pid", s, a, 0.0f, 1.0f);
  pid.setTunings(0.5f, 0.0f, 0.0f);
  pid.setSetpoint(70.0f);
  pid.begin();

  s.value = 65.0f;  // error = +5 → output ≈ 0.5*5 clamped to 1.0
  s.tick();
  pid.tick();

  TEST_ASSERT_EQUAL(1u, a.writes.size());
  TEST_ASSERT_GREATER_THAN(0.0f, a.writes.back());
}

void test_step_response_negative_error_produces_zero_or_min_output() {
  MockSensor s("t1", tempMeta());
  MockActuator a("o1", dutyMeta());
  PIDController pid("pid", s, a, 0.0f, 1.0f);
  pid.setTunings(0.5f, 0.0f, 0.0f);
  pid.setSetpoint(60.0f);
  pid.begin();

  s.value = 70.0f;  // error = -10 → P term negative, clamps to 0
  s.tick();
  pid.tick();

  TEST_ASSERT_EQUAL(1u, a.writes.size());
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.0f, a.writes.back());
}

void test_params_json_roundtrip() {
  MockSensor s("t1", tempMeta());
  MockActuator a("o1", dutyMeta());
  PIDController pid("pid", s, a, 0.0f, 1.0f);

  pid.setSetpoint(65.0f);
  pid.setTunings(3.0f, 0.2f, 0.01f);

  char buf[384];
  size_t n = pid.paramsJson(buf, sizeof(buf));
  TEST_ASSERT_GREATER_THAN(0, n);
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"Kp\":3.0000"));
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"Ki\":0.2000"));
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"Kd\":0.0100"));
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"setpoint\":65.0000"));
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"autotuneState\":\"idle\""));

  PIDController pid2("pid", s, a, 0.0f, 1.0f);
  TEST_ASSERT_TRUE(pid2.setParamsJson(buf));
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 65.0f, pid2.setpoint());
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 3.0f, pid2.kp());
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.2f, pid2.ki());
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.01f, pid2.kd());
}

// The native clock in PIDController.cpp advances 100 ms per tick(), so the
// 10 s grace period ends on the 101st invalid tick.
static void tickInvalid(MockSensor& s, PIDController& pid, int n) {
  s.valid = false;
  for (int i = 0; i < n; ++i) { s.tick(); pid.tick(); }
}

void test_short_dropout_holds_output() {
  MockSensor s("t1", tempMeta());
  MockActuator a("o1", dutyMeta());
  PIDController pid("pid", s, a, 0.2f, 1.0f);
  pid.setTunings(1.0f, 0.0f, 0.0f);
  pid.setSetpoint(50.0f);
  pid.begin();

  s.value = 40.0f;
  s.tick();
  pid.tick();
  TEST_ASSERT_EQUAL(1u, a.writes.size());

  tickInvalid(s, pid, 100);
  TEST_ASSERT_EQUAL(1u, a.writes.size());

  // A valid reading restarts the grace period.
  s.valid = true;
  s.tick();
  pid.tick();
  tickInvalid(s, pid, 100);
  TEST_ASSERT_EQUAL(2u, a.writes.size());
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 1.0f, a.writes.back());
}

void test_sensor_failure_writes_min_output_and_recovers() {
  MockSensor s("t1", tempMeta());
  MockActuator a("o1", dutyMeta());
  PIDController pid("pid", s, a, 0.2f, 1.0f);
  pid.setTunings(1.0f, 0.0f, 0.0f);
  pid.setSetpoint(50.0f);
  pid.begin();

  s.value = 40.0f;  // full power
  s.tick();
  pid.tick();
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 1.0f, a.writes.back());

  tickInvalid(s, pid, 101);
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.2f, a.writes.back());
  TEST_ASSERT_TRUE(pid.enabled());
  TEST_ASSERT_TRUE(a.enabled());

  s.valid = true;
  s.tick();
  pid.tick();
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 1.0f, a.writes.back());
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 50.0f, pid.setpoint());
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 1.0f, pid.kp());
}

void test_sensor_dead_from_start_writes_min_output() {
  MockSensor s("t1", tempMeta());
  MockActuator a("o1", dutyMeta());
  PIDController pid("pid", s, a, 0.0f, 1.0f);
  pid.setTunings(1.0f, 0.0f, 0.0f);
  pid.setSetpoint(50.0f);
  pid.begin();
  a.write(1.0f);  // left on by someone else

  tickInvalid(s, pid, 101);
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.0f, a.writes.back());
}

void test_enable_restarts_grace_period() {
  MockSensor s("t1", tempMeta());
  MockActuator a("o1", dutyMeta());
  PIDController pid("pid", s, a, 0.0f, 1.0f);
  pid.begin();

  tickInvalid(s, pid, 60);
  pid.setEnabled(false);
  pid.setEnabled(true);
  const size_t n = a.writes.size();
  tickInvalid(s, pid, 100);
  TEST_ASSERT_EQUAL(n, a.writes.size());
  tickInvalid(s, pid, 1);
  TEST_ASSERT_EQUAL(n + 1, a.writes.size());
}

void test_sensor_failure_aborts_autotune() {
  MockSensor s("t1", tempMeta());
  MockActuator a("o1", dutyMeta());
  PIDController pid("pid", s, a, 0.0f, 1.0f);
  pid.setTunings(1.0f, 0.0f, 0.0f);
  pid.setSetpoint(50.0f);
  pid.begin();
  a.write(1.0f);
  pid.autotune(TuningMethod::ZieglerNichols);

  char buf[384];
  tickInvalid(s, pid, 100);
  pid.paramsJson(buf, sizeof(buf));
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"autotuneState\":\"running\""));

  tickInvalid(s, pid, 1);
  pid.paramsJson(buf, sizeof(buf));
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"autotuneState\":\"idle\""));
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.0f, a.writes.back());
  TEST_ASSERT_TRUE(pid.enabled());

  // Back to normal control with the previous gains.
  s.valid = true;
  s.value = 49.5f;
  s.tick();
  pid.tick();
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.5f, a.writes.back());
}

void test_sensor_failure_keeps_finished_autotune() {
  MockSensor s("t1", tempMeta());
  MockActuator a("o1", dutyMeta());
  PIDController pid("pid", s, a, 0.0f, 1.0f);
  pid.autotune(TuningMethod::ZieglerNichols);
  s.tick();
  pid.tick();  // native: completes at once
  TEST_ASSERT_TRUE(pid.isAutotuneDone());

  tickInvalid(s, pid, 101);
  TEST_ASSERT_TRUE(pid.isAutotuneDone());
}

void test_autotune_start_runs_and_enables() {
  MockSensor s("t1", tempMeta());
  MockActuator a("o1", dutyMeta());
  PIDController pid("pid", s, a, 0.0f, 1.0f);
  pid.setEnabled(false);

  TEST_ASSERT_TRUE(pid.setParamsJson("{\"autotune\":\"start\"}"));
  TEST_ASSERT_TRUE(pid.enabled());  // Auto-Enable beim Start

  char buf[384];
  pid.paramsJson(buf, sizeof(buf));
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"autotuneState\":\"running\""));
}

void test_autotune_start_with_method() {
  MockSensor s("t1", tempMeta());
  MockActuator a("o1", dutyMeta());
  PIDController pid("pid", s, a, 0.0f, 1.0f);

  TEST_ASSERT_TRUE(pid.setParamsJson(
      "{\"autotune\":\"start\",\"autotuneMethod\":\"CohenCoon\"}"));
  char buf[384];
  pid.paramsJson(buf, sizeof(buf));
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"autotuneMethod\":\"CohenCoon\""));
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"autotuneState\":\"running\""));
}

void test_autotune_stop_returns_to_idle() {
  MockSensor s("t1", tempMeta());
  MockActuator a("o1", dutyMeta());
  PIDController pid("pid", s, a, 0.0f, 1.0f);

  pid.setParamsJson("{\"autotune\":\"start\"}");
  pid.setParamsJson("{\"autotune\":\"stop\"}");
  char buf[384];
  pid.paramsJson(buf, sizeof(buf));
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"autotuneState\":\"idle\""));
}

void test_stop_autotune_idempotent_when_idle() {
  MockSensor s("t1", tempMeta());
  MockActuator a("o1", dutyMeta());
  PIDController pid("pid", s, a, 0.0f, 1.0f);
  pid.stopAutotune();  // kein laufender Tune → sicherer No-Op
  char buf[384];
  pid.paramsJson(buf, sizeof(buf));
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"autotuneState\":\"idle\""));
}

void test_autotune_progress_starts_at_zero_cycles() {
  MockSensor s("t1", tempMeta());
  MockActuator a("o1", dutyMeta());
  PIDController pid("pid", s, a, 0.0f, 1.0f);

  TEST_ASSERT_TRUE(pid.setParamsJson("{\"autotune\":\"start\"}"));
  char buf[384];
  pid.paramsJson(buf, sizeof(buf));
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"autotuneCyclesObserved\":0"));
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"autotuneCyclesTotal\":10"));
}

void test_autotune_progress_reaches_full_when_done() {
  MockSensor s("t1", tempMeta());
  MockActuator a("o1", dutyMeta());
  PIDController pid("pid", s, a, 0.0f, 1.0f);

  pid.setParamsJson("{\"autotune\":\"start\"}");
  s.value = 65.0f;
  s.tick();
  pid.tick();  // nativ: isTuneMode() liefert sofort false -> completes

  char buf[384];
  pid.paramsJson(buf, sizeof(buf));
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"autotuneState\":\"done\""));
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"autotuneCyclesObserved\":10"));
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"autotuneCyclesTotal\":10"));
}

void test_range_defaults_unset_then_settable() {
  MockSensor s("t1", tempMeta());
  MockActuator a("o1", dutyMeta());
  PIDController pid("pid", s, a, 0.0f, 1.0f);

  char buf[384];
  pid.paramsJson(buf, sizeof(buf));
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"rangeMin\":0.0000"));
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"rangeMax\":0.0000"));

  pid.setRange(60.0f, 80.0f);
  pid.paramsJson(buf, sizeof(buf));
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"rangeMin\":60.0000"));
  TEST_ASSERT_NOT_NULL(strstr(buf, "\"rangeMax\":80.0000"));
}

void test_disable_writes_min_output_and_disables_actuator() {
  MockSensor s("t1", tempMeta());
  MockActuator a("o1", dutyMeta());
  PIDController pid("pid", s, a, 0.2f, 1.0f);
  pid.setTunings(0.5f, 0.0f, 0.0f);
  pid.setSetpoint(70.0f);
  pid.begin();

  s.value = 65.0f;  // error +5 -> output well above min
  s.tick();
  pid.tick();
  TEST_ASSERT_TRUE(a.writes.back() > 0.2f);

  pid.setEnabled(false);  // no tick() needed
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.2f, a.writes.back());
  TEST_ASSERT_FALSE(a.enabled());

  const size_t n = a.writes.size();
  pid.setEnabled(false);  // redundant -> no further write
  TEST_ASSERT_EQUAL(n, a.writes.size());
}

void test_enable_enables_actuator() {
  MockSensor s("t1", tempMeta());
  MockActuator a("o1", dutyMeta());
  PIDController pid("pid", s, a, 0.0f, 1.0f);
  TEST_ASSERT_TRUE(a.enabled());  // construction leaves the actuator alone

  pid.setEnabled(false);
  TEST_ASSERT_FALSE(a.enabled());
  pid.setEnabled(true);
  TEST_ASSERT_TRUE(a.enabled());
}

void setUp() {}
void tearDown() {}

int main(int, char**) {
  UNITY_BEGIN();
  RUN_TEST(test_manual_tuning_stored_and_readable);
  RUN_TEST(test_step_response_positive_error_produces_positive_output);
  RUN_TEST(test_step_response_negative_error_produces_zero_or_min_output);
  RUN_TEST(test_params_json_roundtrip);
  RUN_TEST(test_short_dropout_holds_output);
  RUN_TEST(test_sensor_failure_writes_min_output_and_recovers);
  RUN_TEST(test_sensor_dead_from_start_writes_min_output);
  RUN_TEST(test_enable_restarts_grace_period);
  RUN_TEST(test_sensor_failure_aborts_autotune);
  RUN_TEST(test_sensor_failure_keeps_finished_autotune);
  RUN_TEST(test_autotune_start_runs_and_enables);
  RUN_TEST(test_autotune_start_with_method);
  RUN_TEST(test_autotune_stop_returns_to_idle);
  RUN_TEST(test_stop_autotune_idempotent_when_idle);
  RUN_TEST(test_autotune_progress_starts_at_zero_cycles);
  RUN_TEST(test_autotune_progress_reaches_full_when_done);
  RUN_TEST(test_range_defaults_unset_then_settable);
  RUN_TEST(test_disable_writes_min_output_and_disables_actuator);
  RUN_TEST(test_enable_enables_actuator);
  return UNITY_END();
}
