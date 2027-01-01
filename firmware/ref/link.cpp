// link.cpp - ESP-NOW on a fixed channel. REF packets go out as broadcast (no ACK, so each one is
// repeated as the 100 ms heartbeat); telemetry comes back unicast from the paired robot MACs.
// The receive callback only copies into a ring buffer; validation runs in ref_link_poll().
#include <Arduino.h>
#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <Preferences.h>
#include "config.h"
#include "serialcfg.h"
#include "link.h"

namespace {

struct RxItem {
  uint8_t mac[6];
  int8_t  rssi;
  uint8_t len;
  uint8_t data[32];
};
const uint8_t RX_SLOTS = 8;
RxItem   s_rx[RX_SLOTS];
volatile uint8_t s_head = 0, s_tail = 0;
portMUX_TYPE s_mux = portMUX_INITIALIZER_UNLOCKED;

const uint8_t BCAST[6] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};
const uint8_t IDS[REF_ROBOTS] = REF_ROBOT_IDS;
const uint8_t FIXED[REF_ROBOTS][6] = REF_ROBOT_FIXED_MACS;

RobotInfo s_robot[REF_ROBOTS];
bool      s_fixed[REF_ROBOTS];
uint32_t  s_sess[REF_ROBOTS];
uint16_t  s_last_seq[REF_ROBOTS];

uint32_t  s_my_session = 0;
uint16_t  s_tx_seq = 0;
uint32_t  s_key = REF_KEY;
uint32_t  s_rejected = 0;
Preferences s_prefs;

void on_recv(const esp_now_recv_info_t *info, const uint8_t *data, int len) {
  if (len <= 0 || len > (int)sizeof(RxItem::data) || info == nullptr) return;
  portENTER_CRITICAL(&s_mux);
  const uint8_t next = (uint8_t)((s_head + 1) % RX_SLOTS);
  if (next != s_tail) {
    RxItem &it = s_rx[s_head];
    memcpy(it.mac, info->src_addr, 6);
    it.rssi = info->rx_ctrl ? (int8_t)info->rx_ctrl->rssi : 0;
    it.len = (uint8_t)len;
    memcpy(it.data, data, len);
    s_head = next;
  }
  portEXIT_CRITICAL(&s_mux);
}

bool pop(RxItem &out) {
  bool got = false;
  portENTER_CRITICAL(&s_mux);
  if (s_tail != s_head) {
    out = s_rx[s_tail];
    s_tail = (uint8_t)((s_tail + 1) % RX_SLOTS);
    got = true;
  }
  portEXIT_CRITICAL(&s_mux);
  return got;
}

bool mac_zero(const uint8_t *m) { for (int i = 0; i < 6; i++) if (m[i]) return false; return true; }

// Register a unicast peer (needed for esp_now_send to a MAC). Idempotent.
void add_peer(const uint8_t *mac) {
  if (esp_now_is_peer_exist(mac)) return;
  esp_now_peer_info_t p = {};
  memcpy(p.peer_addr, mac, 6);
  p.channel = serialcfg_wifi_channel();
  p.ifidx = WIFI_IF_STA;
  p.encrypt = false;
  esp_now_add_peer(&p);
}

void mac_key(char *k, uint8_t slot) { snprintf(k, 4, "m%u", (unsigned)slot); }

void handle_telemetry(const RxItem &it, uint32_t now_ms) {
  if (it.len != sizeof(TelemetryPkt)) { s_rejected++; return; }
  const TelemetryPkt *t = (const TelemetryPkt *)it.data;
  if (t->hdr.magic != PROTO_MAGIC || t->hdr.version != PROTO_VERSION || t->hdr.type != PKT_TELEMETRY ||
      t->hdr.session == 0) { s_rejected++; return; }
  for (uint8_t i = 0; i < REF_ROBOTS; i++) {
    RobotInfo &r = s_robot[i];
    if (r.id == 0 || r.id != t->hdr.robot_id) continue;
    if (!r.have_mac || memcmp(it.mac, r.mac, 6) != 0) { s_rejected++; return; }   // right id, wrong board
    if (t->hdr.session != s_sess[i]) {
      s_sess[i] = t->hdr.session;                 // robot rebooted: resync
    } else if (!seq_newer(t->hdr.seq, s_last_seq[i])) {
      return;
    }
    s_last_seq[i] = t->hdr.seq;
    r.ever = true;
    r.telem_ms = now_ms;
    r.state = t->state;
    r.batt = t->batt;
    r.tflags = t->tflags;
    r.vbat_mv = t->vbat_mv;
    r.rssi = it.rssi;
    return;
  }
  s_rejected++;                                   // no such robot id in this ref's table
}

}  // namespace

bool ref_link_begin() {
  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  esp_wifi_set_ps(WIFI_PS_NONE);
  {
    wifi_country_t country = {};
    country.cc[0] = 'U'; country.cc[1] = 'S'; country.cc[2] = '\0';
    country.schan = 1;
    country.nchan = 11;
    country.policy = WIFI_COUNTRY_POLICY_MANUAL;
    esp_wifi_set_country(&country);
  }
  esp_wifi_set_channel(serialcfg_wifi_channel(), WIFI_SECOND_CHAN_NONE);
  if (esp_now_init() != ESP_OK) return false;
  esp_now_register_recv_cb(on_recv);
  esp_now_peer_info_t p = {};
  memcpy(p.peer_addr, BCAST, 6);
  p.channel = serialcfg_wifi_channel();
  p.ifidx = WIFI_IF_STA;
  p.encrypt = false;
  if (esp_now_add_peer(&p) != ESP_OK) return false;

  do { s_my_session = esp_random(); } while (s_my_session == 0);
  s_prefs.begin("pokeyref", false);
  if (s_prefs.isKey("key")) s_key = s_prefs.getUInt("key", REF_KEY);
  for (uint8_t i = 0; i < REF_ROBOTS; i++) {
    s_robot[i] = RobotInfo{};
    s_robot[i].id = IDS[i];
    if (IDS[i] == 0) continue;
    if (!mac_zero(FIXED[i])) {
      memcpy(s_robot[i].mac, FIXED[i], 6);
      s_robot[i].have_mac = true;
      s_fixed[i] = true;
    } else {
      char k[4];
      mac_key(k, i);
      if (s_prefs.getBytes(k, s_robot[i].mac, 6) == 6 && !mac_zero(s_robot[i].mac)) s_robot[i].have_mac = true;
    }
    if (s_robot[i].have_mac) add_peer(s_robot[i].mac);
  }
  return true;
}

void ref_link_poll(uint32_t now_ms) {
  RxItem it;
  while (pop(it)) {
    if (it.len >= sizeof(PktHeader) && ((const PktHeader *)it.data)->type == PKT_TELEMETRY) handle_telemetry(it, now_ms);
    else s_rejected++;
  }
}

bool ref_send(uint8_t target_id, uint8_t cmd, uint8_t state) {
  RefPkt r = {};
  r.hdr.magic = PROTO_MAGIC;
  r.hdr.version = PROTO_VERSION;
  r.hdr.type = PKT_REF;
  r.hdr.robot_id = PROTO_ID_REF;
  r.hdr.session = s_my_session;
  r.hdr.seq = s_tx_seq++;
  r.cmd = cmd;
  r.target_id = target_id;
  r.state = state;
  r.spare = 0;
  r.tag = ref_pkt_tag(s_key, r);
  return esp_now_send(BCAST, (const uint8_t *)&r, sizeof r) == ESP_OK;
}

bool ref_send_override(uint8_t target_id, uint8_t flags, int16_t left, int16_t right, int16_t arm) {
  for (uint8_t i = 0; i < REF_ROBOTS; i++) {
    if (s_robot[i].id == 0 || s_robot[i].id != target_id || !s_robot[i].have_mac) continue;
    OverridePkt o = {};
    o.hdr.magic = PROTO_MAGIC;
    o.hdr.version = PROTO_VERSION;
    o.hdr.type = PKT_REF_OVERRIDE;
    o.hdr.robot_id = PROTO_ID_REF;
    o.hdr.session = s_my_session;
    o.hdr.seq = s_tx_seq++;
    o.target_id = target_id;
    o.flags = flags;
    o.left = left;
    o.right = right;
    o.arm = arm;
    o.tag = ovr_pkt_tag(s_key, o);
    return esp_now_send(s_robot[i].mac, (const uint8_t *)&o, sizeof o) == ESP_OK;
  }
  return false;
}

const RobotInfo &ref_robot(uint8_t slot) { return s_robot[slot % REF_ROBOTS]; }

bool ref_robot_fresh(uint8_t slot, uint32_t now_ms) {
  const RobotInfo &r = ref_robot(slot);
  return r.ever && (uint32_t)(now_ms - r.telem_ms) <= (uint32_t)REF_TELEM_TIMEOUT_MS;
}

uint32_t ref_rx_rejected() { return s_rejected; }

bool ref_get_key(uint32_t &key) { key = s_key; return true; }

const char *ref_new_key(uint32_t &key) {
  uint32_t k;
  do { k = esp_random(); } while (k == 0);
  s_key = k;
  s_prefs.putUInt("key", k);
  key = k;
  return nullptr;
}

const char *ref_usb_set_peer(const char *peer_role, uint8_t id, const uint8_t mac[6], bool, uint32_t) {
  if (strcmp(peer_role, "robot") != 0) return "the ref pairs with robots";
  for (uint8_t i = 0; i < REF_ROBOTS; i++) {
    if (IDS[i] == 0 || IDS[i] != id) continue;
    if (s_fixed[i]) return "that robot's MAC is fixed in config.h";
    char k[4];
    mac_key(k, i);
    if (mac_zero(mac)) {                           // all zeros: forget
      s_robot[i].have_mac = false;
      memset(s_robot[i].mac, 0, 6);
      s_robot[i].ever = false;
      s_prefs.remove(k);
    } else {
      memcpy(s_robot[i].mac, mac, 6);
      s_robot[i].have_mac = true;
      s_robot[i].ever = false;
      s_sess[i] = 0;
      s_prefs.putBytes(k, mac, 6);
      add_peer(mac);
    }
    return nullptr;
  }
  return "robot id is not in REF_ROBOT_IDS";
}
