// link.h - ref box ESP-NOW: keyed REF packets out (broadcast), robot telemetry in (unicast).
#pragma once
#include <stdint.h>
#include "config.h"
#include "protocol.h"

struct RobotInfo {
  uint8_t  id;          // robot_id of this slot, 0 = slot unused
  bool     have_mac;    // robot MAC stored (USB pairing, NVS) or fixed in config.h
  uint8_t  mac[6];
  bool     ever;        // telemetry received at least once since boot
  uint32_t telem_ms;
  uint8_t  state;       // RobotState
  uint8_t  batt;        // BattState
  uint8_t  tflags;      // TelemFlags
  uint16_t vbat_mv;
  int8_t   rssi;
};

bool ref_link_begin();
void ref_link_poll(uint32_t now_ms);                          // drain received telemetry into the slots
bool ref_send(uint8_t target_id, uint8_t cmd, uint8_t state); // one keyed REF packet; 0 = all robots
// One keyed REF_OVERRIDE packet, unicast to that robot's stored MAC. False if there is no MAC.
bool ref_send_override(uint8_t target_id, uint8_t flags, int16_t left, int16_t right, int16_t arm);
const RobotInfo &ref_robot(uint8_t slot);
bool ref_robot_fresh(uint8_t slot, uint32_t now_ms);          // telemetry within REF_TELEM_TIMEOUT_MS
uint32_t ref_rx_rejected();
// USB pairing hooks (usbpair.h)
bool ref_get_key(uint32_t &key);
const char *ref_new_key(uint32_t &key);
const char *ref_usb_set_peer(const char *peer_role, uint8_t id, const uint8_t mac[6], bool has_key, uint32_t key);
