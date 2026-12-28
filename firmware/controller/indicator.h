// indicator.h - one WS2812B using the shared status colour language.
#pragma once
#include <stdint.h>

enum DisplayState : uint8_t {
  DS_BOOT = 0,
  DS_PAIRING,
  DS_STANDBY,
  DS_WAIT_ARM,
  DS_LIVE,
  DS_KILLED,
  DS_REF_STOP,
  DS_LINK_LOST,
  DS_ROBOT_CUT,
  DS_SENSOR_FAULT,
  DS_DESK,
  DS_AUTONOMOUS,
  DS_OVERRIDE,
};
enum DisplayOverlay : uint8_t {
  OV_ROBOT_LOW  = 0x01,
};
enum BeepId : uint8_t { BEEP_NONE = 0, BEEP_PAIRED, BEEP_READY, BEEP_SHUTDOWN };

void ind_begin();
void ind_update(uint32_t now_ms, DisplayState ds, uint8_t overlay);
void ind_beep(BeepId id);
void ind_off();
