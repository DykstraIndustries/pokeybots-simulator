// link.h - ESP-NOW receiver locked to one paired remote.
#pragma once
#include <stdint.h>
#include "control_state.h"
#include "protocol.h"

bool link_begin();                                  // Wi-Fi STA + ESP-NOW, loads the peer
void link_poll(ControlState &cs, uint32_t now_ms);  // drain received packets into cs
void link_send_telemetry(RobotState st, BattState bs, uint16_t vbat_mv, const ControlState &cs, uint8_t tflags);
void link_open_pairing(uint32_t now_ms);            // open the pairing window
bool link_pairing_active(uint32_t now_ms);
bool link_has_peer();
void link_format_peer(char *buf, uint8_t len);      // "aa:bb:..." or "none"
uint32_t link_rejected_count();                     // dropped packets (wrong MAC/ID/seq/len)
uint32_t link_ref_dropped_count();                  // REF / OVERRIDE dropped (no pair, wrong MAC, or wrong key)
uint8_t link_robot_id();                            // runtime robot_id (ROBOT_ID unless a ref assigned one)
void link_set_robot_id(uint8_t id);                  // store a ref-assigned robot_id in NVS
// USB pairing hook (usbpair.h): peer_role "remote" (stores the remote MAC) or "ref" (stores the
// ref MAC and optionally the key; an all-zero MAC forgets the ref). Returns nullptr or an error text.
const char *link_usb_set_peer(const char *peer_role, uint8_t id, const uint8_t mac[6], bool has_key, uint32_t key);
