#pragma once

#include <stddef.h>
#include <stdint.h>

namespace SensActCtrl {

// Controller interface. A controller binds one or more Sensors to one or
// more Actuators and computes a command in tick() based on the latest
// readings. Registry::tick() invokes Controllers between Sensors and
// Actuators, so a single loop()-pass already sees fresh readings turn into
// fresh actuator commands — no one-tick latency.
//
// paramsJson / setParamsJson provide a generic, frontend-agnostic way to
// serialize tunings (Kp/Ki/Kd, hysteresis, …). Subclasses also expose
// typed setters; the JSON layer exists for web frontends and remote
// transports that don't know each controller type.
//
// paramsJson:
//   buf:    output buffer (assumed non-null, size >= bufSize)
//   bufSize: capacity of buf in bytes
//   Returns number of bytes written (excluding null terminator). Returns 0
//   on failure or if buf is too small.
//
// setParamsJson:
//   json:   null-terminated JSON document with tuning fields. Unknown keys
//           are silently ignored. Returns true on parse success.
class Controller {
 public:
  virtual ~Controller() = default;

  virtual const char* id() const = 0;

  virtual void begin() {}
  virtual void end() {}
  virtual void tick() = 0;
  virtual void setSetpoint(float setpoint) = 0;
  virtual float setpoint() const = 0;

  virtual size_t paramsJson(char* buf, size_t bufSize) const = 0;
  virtual bool setParamsJson(const char* json) = 0;

  // Master on/off switch. Coupled to the master switch of the controller's
  // actuators: disabling first drives the outputs to their safe value (see
  // applyEnabled), then disables the actuators; enabling enables them again.
  virtual void setEnabled(bool e) {
    if (e == enabled_) return;
    enabled_ = e;
    applyEnabled(e);
  }
  virtual bool enabled() const { return enabled_; }

  // Optional display range for the setpoint (e.g. a UI slider's scale).
  // Construction-time config, not enforced by the controller itself.
  // rangeMax <= rangeMin (the default 0/0) means "unset" — callers should
  // fall back to some other sensible range (e.g. the linked sensor's).
  virtual void setRange(float rangeMin, float rangeMax) {
    rangeMin_ = rangeMin;
    rangeMax_ = rangeMax;
  }
  virtual float rangeMin() const { return rangeMin_; }
  virtual float rangeMax() const { return rangeMax_; }

 protected:
  // How long PID and TwoPoint hold their last output on an invalid reading
  // before they fall back to the safe one. Rides out a few failed reads (a
  // 12-bit DS18B20 delivers one every ~750 ms) without letting a heater run
  // on for long with a dead sensor.
  static constexpr uint32_t kInvalidGraceMs = 10000;

  // Called on an actual enable-state change (never on a redundant set).
  // Subclasses write their safe output on disable — tick() stops writing
  // once disabled — and switch their actuators along. Default: nothing.
  virtual void applyEnabled(bool /*e*/) {}

 private:
  bool enabled_ = true;
  float rangeMin_ = 0.0f;
  float rangeMax_ = 0.0f;
};

}  // namespace SensActCtrl
