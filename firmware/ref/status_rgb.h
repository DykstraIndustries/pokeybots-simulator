// status_rgb.h - one WS2812B colour language for Robot, Controller and Ref.
// IDENTICAL COPIES live in robot/, controller/ and ref/. tools/build.sh checks they match.
//
// Colours (GRB pixels, 0..255 before brightness scaling):
//   pairing     blue double-blink
//   standby     amber slow blink
//   wait arm    amber solid, short red wink
//   LIVE/DRIVE  green solid
//   autonomous  cyan solid
//   override    violet solid
//   desk        teal solid (controller MODE 3, no Ref heard)
//   KILL/STOP   red solid
//   ref stop    blue slow blink
//   E-STOP      red fast blink
//   failsafe    red fast blink
//   battery cut red triple flash
//   fault       magenta blink
//   unpaired    white slow blink
#pragma once
#include <stdint.h>

struct StatusRgb { uint8_t r, g, b; };

static const StatusRgb RGB_OFF     = {0, 0, 0};
static const StatusRgb RGB_WHITE   = {255, 255, 255};
static const StatusRgb RGB_DIM     = {40, 40, 40};
static const StatusRgb RGB_AMBER   = {255, 160, 0};
static const StatusRgb RGB_GREEN   = {0, 255, 0};
static const StatusRgb RGB_BLUE    = {0, 0, 255};
static const StatusRgb RGB_RED     = {255, 0, 0};
static const StatusRgb RGB_MAGENTA = {255, 0, 255};
static const StatusRgb RGB_CYAN    = {0, 255, 255};
static const StatusRgb RGB_VIOLET  = {150, 0, 255};
static const StatusRgb RGB_TEAL    = {0, 180, 140};

enum StatusLook : uint8_t {
  LOOK_OFF = 0,
  LOOK_PAIRING,
  LOOK_STANDBY,
  LOOK_WAIT_ARM,
  LOOK_LIVE,
  LOOK_AUTONOMOUS,
  LOOK_OVERRIDE,
  LOOK_DESK,
  LOOK_KILLED,
  LOOK_REF_STOP,
  LOOK_ESTOP,
  LOOK_FAILSAFE,
  LOOK_BATT_CUT,
  LOOK_FAULT,
  LOOK_UNPAIRED
};

static inline StatusRgb status_rgb(StatusLook look, uint32_t now_ms) {
  const uint32_t t1 = now_ms % 1000;
  switch (look) {
    case LOOK_PAIRING: {
      const bool on = (t1 < 80) || (t1 >= 200 && t1 < 280);
      return on ? RGB_BLUE : RGB_OFF;
    }
    case LOOK_STANDBY:   return (t1 < 500) ? RGB_AMBER : RGB_OFF;
    case LOOK_WAIT_ARM:  return ((now_ms % 600) < 80) ? RGB_RED : RGB_AMBER;
    case LOOK_LIVE:      return RGB_GREEN;
    case LOOK_AUTONOMOUS:return RGB_CYAN;
    case LOOK_OVERRIDE:  return RGB_VIOLET;
    case LOOK_DESK:      return RGB_TEAL;
    case LOOK_KILLED:    return RGB_RED;
    case LOOK_REF_STOP:  return (t1 < 500) ? RGB_BLUE : RGB_OFF;
    case LOOK_ESTOP:     return ((now_ms / 100) % 2) ? RGB_RED : RGB_OFF;
    case LOOK_FAILSAFE:  return ((now_ms / 100) % 2) ? RGB_RED : RGB_OFF;
    case LOOK_BATT_CUT: {
      const uint32_t t = now_ms % 1500;
      const bool on = (t < 80) || (t >= 200 && t < 280) || (t >= 400 && t < 480);
      return on ? RGB_RED : RGB_OFF;
    }
    case LOOK_FAULT:     return (t1 < 500) ? RGB_MAGENTA : RGB_OFF;
    case LOOK_UNPAIRED:  return (t1 < 500) ? RGB_WHITE : RGB_OFF;
    default:             return RGB_OFF;
  }
}
