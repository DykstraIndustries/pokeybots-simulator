// usbpair.h - pairing over USB-CDC serial. IDENTICAL COPIES live in robot/, remote/ and ref/
// (tools/build.sh checks they match). Header-only, non-blocking, no heap.
//
// A host script (tools/pair_usb.py) opens both boards' serial ports and relays between them.
// Text protocol, one line per message, 115200 baud. Anything not starting with "@PAIR" is
// ignored (the debug log shares the same port).
//
//   host -> board  @PAIR INFO
//   board -> host  @PAIR INFO role=<robot|remote|ref> id=<n> mac=<aa:bb:..> key=<8 hex | ->
//   host -> board  @PAIR SET <peer_role> <id> <mac> [<key 8 hex>]
//   board -> host  @PAIR OK              or   @PAIR ERR <reason>
//   host -> board  @PAIR NEWKEY          (ref only) generate + store a new ref key
//   board -> host  @PAIR KEY <8 hex>
//
// The board's own hook decides what to store (in NVS) and whether to refuse (id mismatch,
// MAC fixed in config.h, ...). An all-zero MAC in SET means "forget this peer" where the board
// supports it (robot: the ref).
#pragma once
#include <Arduino.h>
#include <esp_mac.h>

struct UsbPairHooks {
  const char *role;      // "robot", "remote" or "ref"
  uint8_t     id;        // ROBOT_ID for robot/remote, 0 for the ref
  bool        (*get_key)(uint32_t &key);                       // ref only (else nullptr): current key
  const char *(*set_peer)(const char *peer_role, uint8_t id, const uint8_t mac[6], bool has_key, uint32_t key);
  const char *(*new_key)(uint32_t &key);                       // ref only (else nullptr)
  uint8_t     (*get_id)();                                    // runtime id; nullptr = use id
};

static inline bool usbpair_parse_mac(const char *s, uint8_t out[6]) {
  unsigned v[6];
  char tail = 0;
  if (sscanf(s, "%2x:%2x:%2x:%2x:%2x:%2x%c", &v[0], &v[1], &v[2], &v[3], &v[4], &v[5], &tail) != 6) return false;
  for (int i = 0; i < 6; i++) out[i] = (uint8_t)v[i];
  return true;
}

static inline bool usbpair_parse_key(const char *s, uint32_t &key) {
  if (strlen(s) != 8) return false;
  char *end = nullptr;
  key = (uint32_t)strtoul(s, &end, 16);
  return end != s && *end == 0;
}

static inline void usbpair_handle(const UsbPairHooks &h, char *args) {
  char *save = nullptr;
  const char *cmd = strtok_r(args, " ", &save);
  if (cmd == nullptr) { Serial.print("@PAIR ERR empty command\n"); return; }
  if (strcmp(cmd, "INFO") == 0) {
    uint8_t mac[6];
    esp_read_mac(mac, ESP_MAC_WIFI_STA);
    uint32_t key = 0;
    const bool has_key = h.get_key != nullptr && h.get_key(key);
    char kbuf[12];
    if (has_key) snprintf(kbuf, sizeof kbuf, "%08lx", (unsigned long)key); else snprintf(kbuf, sizeof kbuf, "-");
    const uint8_t id = h.get_id ? h.get_id() : h.id;
    Serial.printf("@PAIR INFO role=%s id=%u mac=%02x:%02x:%02x:%02x:%02x:%02x key=%s\n", h.role, (unsigned)id,
                  mac[0], mac[1], mac[2], mac[3], mac[4], mac[5], kbuf);
  } else if (strcmp(cmd, "SET") == 0) {
    const char *peer_role = strtok_r(nullptr, " ", &save);
    const char *ids = strtok_r(nullptr, " ", &save);
    const char *ms = strtok_r(nullptr, " ", &save);
    const char *ks = strtok_r(nullptr, " ", &save);
    uint8_t mac[6];
    uint32_t key = 0;
    const int id = ids ? atoi(ids) : -1;
    if (!peer_role || !ids || !ms || id < 0 || id > 254 || !usbpair_parse_mac(ms, mac)) {
      Serial.print("@PAIR ERR usage: SET <role> <id> <mac> [<key>]\n");
      return;
    }
    const bool has_key = ks != nullptr;
    if (has_key && !usbpair_parse_key(ks, key)) { Serial.print("@PAIR ERR bad key\n"); return; }
    const char *err = h.set_peer ? h.set_peer(peer_role, (uint8_t)id, mac, has_key, key) : "unsupported";
    if (err) Serial.printf("@PAIR ERR %s\n", err); else Serial.print("@PAIR OK\n");
  } else if (strcmp(cmd, "NEWKEY") == 0) {
    uint32_t key = 0;
    const char *err = h.new_key ? h.new_key(key) : "this board has no key";
    if (err) Serial.printf("@PAIR ERR %s\n", err); else Serial.printf("@PAIR KEY %08lx\n", (unsigned long)key);
  } else {
    Serial.print("@PAIR ERR unknown command\n");
  }
}

// Call every loop(). Returns true if a complete @PAIR line was handled this call (the robot uses
// that to hold its outputs off while a host is pairing it).
static inline bool usbpair_poll(const UsbPairHooks &h) {
  static char buf[96];
  static uint8_t n = 0;
  static bool overflow = false;
  bool did = false;
  while (Serial.available() > 0) {
    const int c = Serial.read();
    if (c < 0) break;
    if (c == '\r') continue;
    if (c != '\n') {
      if (n < sizeof buf - 1) buf[n++] = (char)c; else overflow = true;
      continue;
    }
    buf[n] = 0;
    const bool bad = overflow;
    n = 0;
    overflow = false;
    if (bad || strncmp(buf, "@PAIR", 5) != 0) continue;
    did = true;
    usbpair_handle(h, buf + 5);
  }
  return did;
}
