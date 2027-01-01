// link.cpp - ESP-NOW on a fixed channel, accepting control packets only from
// the paired remote MAC with this ROBOT_ID and a newer sequence number.
//
// The receive callback runs in the Wi-Fi task: it only copies the raw packet
// into a small ring buffer. Validation happens in link_poll() on the loop task.
#include <Arduino.h>
#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <Preferences.h>
#include "config.h"
#include "cal.h"
#include "debug.h"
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

uint8_t  s_peer[6] = {0};
bool     s_have_peer = false;
bool     s_fixed_peer = false;
uint32_t s_my_session = 0;
uint16_t s_tx_seq = 0;

uint32_t s_rx_session = 0;      // remote's session we are tracking (0 = none)
uint16_t s_rx_last_seq = 0;
uint32_t s_rejected = 0;
uint32_t s_ref_drop = 0;   // REF / OVERRIDE dropped: no pair, wrong MAC, or wrong key
uint8_t  s_robot_id = ROBOT_ID;   // runtime robot_id: ROBOT_ID, or the id a ref assigned over the pairing cable (NVS "rid")

uint32_t s_ref_session = 0;     // ref box session we are tracking (0 = none)
uint16_t s_ref_last_seq = 0;
uint8_t  s_ref_peer[6] = {0};   // paired ref box MAC (telemetry goes here; REF packets must come from it)
bool     s_have_ref = false;
bool     s_fixed_ref = false;
uint32_t s_ref_key = REF_KEY;   // NVS key (USB pairing) overrides the config value

bool     s_pairing = false;
uint32_t s_pair_until = 0;

Preferences s_prefs;

void on_recv(const esp_now_recv_info_t *info, const uint8_t *data, int len) {
  if (len <= 0 || len > (int)sizeof(RxItem::data) || info == nullptr) return;
  portENTER_CRITICAL(&s_mux);
  const uint8_t next = (uint8_t)((s_head + 1) % RX_SLOTS);
  if (next != s_tail) {             // drop the newest if full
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

bool mac_zero(const uint8_t *m) {
  for (int i = 0; i < 6; i++) if (m[i]) return false;
  return true;
}

bool ensure_peer(const uint8_t *mac) {
  if (esp_now_is_peer_exist(mac)) return true;
  esp_now_peer_info_t p = {};
  memcpy(p.peer_addr, mac, 6);
  p.channel = cal_wifi_channel();
  p.ifidx = WIFI_IF_STA;
  p.encrypt = false;
  return esp_now_add_peer(&p) == ESP_OK;
}

void fill_header(PktHeader &h, PktType type) {
  h.magic = PROTO_MAGIC;
  h.version = PROTO_VERSION;
  h.type = type;
  h.robot_id = s_robot_id;
  h.session = s_my_session;
  h.seq = s_tx_seq++;
}

bool header_ok(const RxItem &it, size_t want_len, PktType type, bool check_id) {
  if (it.len != want_len) return false;
  const PktHeader *h = (const PktHeader *)it.data;
  if (h->magic != PROTO_MAGIC || h->version != PROTO_VERSION || h->type != type || h->session == 0) return false;
  if (check_id && h->robot_id != s_robot_id) return false;
  return true;
}

void handle_pair_req(const RxItem &it, uint32_t now_ms) {
  const bool from_peer = s_have_peer && memcmp(it.mac, s_peer, 6) == 0;
  // Answer the already-paired remote any time (its earlier ACK may have been lost);
  // accept a new remote only while the pairing window is open.
  if (!from_peer) {
    if (!s_pairing || (int32_t)(s_pair_until - now_ms) <= 0 || s_fixed_peer) return;
    if (s_have_peer && esp_now_is_peer_exist(s_peer)) esp_now_del_peer(s_peer);
    memcpy(s_peer, it.mac, 6);
    s_have_peer = true;
    s_prefs.putBytes("peer", s_peer, 6);
    s_rx_session = 0;  // start fresh with this remote
    s_pairing = false;
    char b[18];
    link_format_peer(b, sizeof b);
    DBG("[link] paired with remote %s (ROBOT_ID %d)\n", b, ROBOT_ID);
  }
  if (!ensure_peer(s_peer)) return;
  PairPkt ack;
  fill_header(ack.hdr, PKT_PAIR_ACK);
  esp_now_send(s_peer, (const uint8_t *)&ack, sizeof ack);
}

void handle_control(const RxItem &it, ControlState &cs, uint32_t now_ms) {
  if (!s_have_peer || memcmp(it.mac, s_peer, 6) != 0) { s_rejected++; return; }
  const ControlPkt *p = (const ControlPkt *)it.data;
  const uint32_t sess = p->hdr.session;
  const uint16_t seq = p->hdr.seq;
  if (sess != s_rx_session) {
    // First packet, or the remote rebooted (new random session): resync.
    if (s_rx_session != 0) DBG("[link] remote session changed (remote rebooted)\n");
    s_rx_session = sess;
  } else if (!seq_newer(seq, s_rx_last_seq)) {
    s_rejected++;  // duplicate or stale (out-of-order) packet
    return;
  }
  s_rx_last_seq = seq;
  const uint8_t fl = p->flags;
  if (fl & CF_RAW_ARCADE) {
    // left = throttle, right = turn: mix here so the rest of the firmware only sees tank values.
    arcade_mix(constrain((int32_t)p->left, -255, 255), constrain((int32_t)p->right, -255, 255), cs.left, cs.right);
  } else {
    cs.left  = (int16_t)constrain((int32_t)p->left, -255, 255);
    cs.right = (int16_t)constrain((int32_t)p->right, -255, 255);
  }
  cs.servo[0] = (uint8_t)constrain((int32_t)p->arm, 0, 180);   // degrees
  cs.servo[1] = (uint8_t)constrain((int32_t)p->aux2, 0, 180);
  cs.servo[2] = (uint8_t)constrain((int32_t)p->aux3, 0, 180);
  cs.buttons = p->buttons;
  cs.flags = fl;
  cs.remote_mv = p->remote_mv;
  cs.ever_valid = true;
  cs.last_valid_ms = now_ms;
  cs.seq = seq;
  cs.rssi = it.rssi;
}


// Keyed referee packet (broadcast or not). Accepted only from this robot's own paired ref:
// the sender MAC must equal the stored ref MAC (NVS, or REF_FIXED_MAC) AND the key must match.
// No pair stored => every REF packet is ignored, including a broadcast START / ALL ON.
// Failures of either check are counted (s_ref_drop, printed as refdrop=).
void handle_ref(const RxItem &it, ControlState &cs, uint32_t now_ms) {
  if (!REF_ENABLED) return;
  const RefPkt *r = (const RefPkt *)it.data;
  if (!s_have_ref || memcmp(it.mac, s_ref_peer, 6) != 0) { s_rejected++; s_ref_drop++; return; }
  if (r->tag != ref_pkt_tag(s_ref_key, *r)) { s_rejected++; s_ref_drop++; return; }
  if (r->target_id != 0 && r->target_id != s_robot_id) return;   // for another robot
  if (r->cmd < REF_HEARTBEAT || r->cmd > REF_AUTO_OFF) { s_rejected++; return; }
  if (r->hdr.session != s_ref_session) {
    s_ref_session = r->hdr.session;                            // ref box (re)started
  } else if (!seq_newer(r->hdr.seq, s_ref_last_seq)) {
    return;                                                    // duplicate or out of order
  }
  s_ref_last_seq = r->hdr.seq;
  // Standing state first, then the explicit events. KILL latches (from the state bit or the
  // command); only START clears it, so a heartbeat from a rebooted ref cannot un-kill a robot.
  const bool was_killed = cs.ref_killed;
  cs.ref_on = (r->state & RST_ON) != 0;
  cs.ref_auto = (r->state & RST_AUTO) != 0;
  if (r->state & RST_KILL) cs.ref_killed = true;
  if (r->cmd == REF_KILL) cs.ref_killed = true;
  if (r->cmd == REF_START) cs.ref_killed = false;
  if (cs.ref_killed != was_killed) DBG("[link] ref %s\n", cs.ref_killed ? "KILL latched" : "START: kill released");
  if (!cs.ref_heard) DBG("[link] ref heard (cmd %u state %02x)\n", (unsigned)r->cmd, (unsigned)r->state);
  cs.ref_heard = true;
  cs.ref_ms = now_ms;
}

// Override packet (ref joystick drives this robot). Unicast and keyed. Accepted ONLY from the
// paired ref MAC (a fixed or NVS-stored one), for this ROBOT_ID. Shares the ref's session/seq
// tracking with REF packets (the ref has one counter for everything it sends).
void handle_override(const RxItem &it, ControlState &cs, uint32_t now_ms) {
  if (!REF_ENABLED || !OVERRIDE_ENABLED) return;
  if (!s_have_ref || memcmp(it.mac, s_ref_peer, 6) != 0) { s_rejected++; s_ref_drop++; return; }
  const OverridePkt *o = (const OverridePkt *)it.data;
  if (o->tag != ovr_pkt_tag(s_ref_key, *o)) { s_rejected++; s_ref_drop++; return; }
  if (o->target_id != s_robot_id) { s_rejected++; return; }
  if (o->hdr.session != s_ref_session) {
    s_ref_session = o->hdr.session;
  } else if (!seq_newer(o->hdr.seq, s_ref_last_seq)) {
    return;
  }
  s_ref_last_seq = o->hdr.seq;
  cs.ovr_flags = o->flags;
  cs.ovr_left = (int16_t)constrain((int32_t)o->left, -255, 255);
  cs.ovr_right = (int16_t)constrain((int32_t)o->right, -255, 255);
  cs.ovr_arm = (uint8_t)constrain((int32_t)o->arm, 0, 180);
  cs.ovr_ms = now_ms;
  cs.ovr_count++;
}

}  // namespace

bool link_begin() {
  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  esp_wifi_set_ps(WIFI_PS_NONE);  // modem sleep drops ESP-NOW packets
  {
    wifi_country_t country = {};
    country.cc[0] = 'U'; country.cc[1] = 'S'; country.cc[2] = '\0';
    country.schan = 1;
    country.nchan = 11;
    country.policy = WIFI_COUNTRY_POLICY_MANUAL;  // 802.11d off; do not raise TX power
    esp_wifi_set_country(&country);
  }
  esp_wifi_set_channel(cal_wifi_channel(), WIFI_SECOND_CHAN_NONE);
  if (esp_now_init() != ESP_OK) {
    DBG("[link] esp_now_init failed\n");
    return false;
  }
  esp_now_register_recv_cb(on_recv);

  do { s_my_session = esp_random(); } while (s_my_session == 0);

  const uint8_t fixed[6] = REMOTE_FIXED_MAC;
  s_prefs.begin("pokeybot", false);
  s_robot_id = cal_robot_id();
  if (!mac_zero(fixed)) {
    memcpy(s_peer, fixed, 6);
    s_have_peer = true;
    s_fixed_peer = true;
  } else if (s_prefs.getBytes("peer", s_peer, 6) == 6 && !mac_zero(s_peer)) {
    s_have_peer = true;
  }
  if (s_have_peer) ensure_peer(s_peer);
  if (REF_ENABLED) {
    const uint8_t rfixed[6] = REF_FIXED_MAC;
    if (!mac_zero(rfixed)) {
      memcpy(s_ref_peer, rfixed, 6);
      s_have_ref = true;
      s_fixed_ref = true;
    } else if (s_prefs.getBytes("ref", s_ref_peer, 6) == 6 && !mac_zero(s_ref_peer)) {
      s_have_ref = true;
    }
    if (s_prefs.isKey("refkey")) s_ref_key = s_prefs.getUInt("refkey", REF_KEY);
    if (s_have_ref) ensure_peer(s_ref_peer);
    DBG("[link] ref %s (%02x:%02x:%02x:%02x:%02x:%02x)%s, autonomous ref timeout %lu ms\n", s_have_ref ? "paired" : "not paired",
        s_ref_peer[0], s_ref_peer[1], s_ref_peer[2], s_ref_peer[3], s_ref_peer[4], s_ref_peer[5],
        s_fixed_ref ? " (fixed in config)" : "", (unsigned long)REF_TIMEOUT_MS);
  }
  char b[18];
  link_format_peer(b, sizeof b);
  DBG("[link] robot MAC %s, ROBOT_ID %d, channel %d, remote %s%s\n", WiFi.macAddress().c_str(),
      s_robot_id, cal_wifi_channel(), b, s_fixed_peer ? " (fixed in config)" : "");
  return true;
}

void link_poll(ControlState &cs, uint32_t now_ms) {
  cs.ref_paired = REF_ENABLED && s_have_ref;
  if (s_pairing && (int32_t)(s_pair_until - now_ms) <= 0) {
    s_pairing = false;
    DBG("[link] pairing window closed\n");
  }
  if (!s_have_peer && !s_fixed_peer && !s_pairing) link_open_pairing(now_ms);  // unpaired: keep listening

  RxItem it;
  while (pop(it)) {
    if (it.len < sizeof(PktHeader)) { s_rejected++; continue; }
    const uint8_t type = ((const PktHeader *)it.data)->type;
    // CONTROL binds by paired controller MAC, not by slot id.
    if (type == PKT_CONTROL && header_ok(it, sizeof(ControlPkt), PKT_CONTROL, false)) {
      handle_control(it, cs, now_ms);
    } else if (type == PKT_PAIR_REQ && header_ok(it, sizeof(PairPkt), PKT_PAIR_REQ, true)) {
      handle_pair_req(it, now_ms);
    } else if (type == PKT_REF && it.len == sizeof(RefPkt) && ((const PktHeader *)it.data)->magic == PROTO_MAGIC &&
               ((const PktHeader *)it.data)->version == PROTO_VERSION &&
               ((const PktHeader *)it.data)->robot_id == PROTO_ID_REF && ((const PktHeader *)it.data)->session != 0) {
      handle_ref(it, cs, now_ms);
    } else if (type == PKT_REF_OVERRIDE && it.len == sizeof(OverridePkt) && ((const PktHeader *)it.data)->magic == PROTO_MAGIC &&
               ((const PktHeader *)it.data)->version == PROTO_VERSION &&
               ((const PktHeader *)it.data)->robot_id == PROTO_ID_REF && ((const PktHeader *)it.data)->session != 0) {
      handle_override(it, cs, now_ms);
    } else {
      s_rejected++;
    }
  }
}

void link_send_telemetry(RobotState st, BattState bs, uint16_t vbat_mv, const ControlState &cs, uint8_t tflags) {
  const bool to_ref = REF_ENABLED && s_have_ref;
  if (!s_have_peer && !to_ref) return;
  TelemetryPkt t;
  fill_header(t.hdr, PKT_TELEMETRY);
  t.vbat_mv = vbat_mv;
  t.state = st;
  t.batt = bs;
  t.last_seq = cs.seq;
  t.rssi = cs.rssi;
  t.tflags = tflags;
  if (s_have_peer) esp_now_send(s_peer, (const uint8_t *)&t, sizeof t);
  if (to_ref) esp_now_send(s_ref_peer, (const uint8_t *)&t, sizeof t);   // the ref shows per-robot state
}

void link_open_pairing(uint32_t now_ms) {
  if (s_fixed_peer) return;
  s_pairing = true;
  s_pair_until = now_ms + PAIR_WINDOW_MS;
  DBG("[link] pairing window open for %lu ms (ROBOT_ID %d)\n", (unsigned long)PAIR_WINDOW_MS, ROBOT_ID);
}

bool link_pairing_active(uint32_t now_ms) {
  return s_pairing && (int32_t)(s_pair_until - now_ms) > 0;
}

bool link_has_peer() { return s_have_peer; }

void link_format_peer(char *buf, uint8_t len) {
  if (!s_have_peer) { snprintf(buf, len, "none"); return; }
  snprintf(buf, len, "%02x:%02x:%02x:%02x:%02x:%02x", s_peer[0], s_peer[1], s_peer[2], s_peer[3], s_peer[4], s_peer[5]);
}

uint32_t link_rejected_count() { return s_rejected; }
uint32_t link_ref_dropped_count() { return s_ref_drop; }

const char *link_usb_set_peer(const char *peer_role, uint8_t id, const uint8_t mac[6], bool has_key, uint32_t key) {
  if (strcmp(peer_role, "remote") == 0) {
    (void)id;   // bind by MAC stored in NVS, not by slot id
    if (s_fixed_peer) return "remote MAC is fixed in config.h";
    if (mac_zero(mac)) return "bad MAC";
    if (s_have_peer && esp_now_is_peer_exist(s_peer)) esp_now_del_peer(s_peer);
    memcpy(s_peer, mac, 6);
    s_have_peer = true;
    s_prefs.putBytes("peer", s_peer, 6);
    s_rx_session = 0;
    s_pairing = false;
    ensure_peer(s_peer);
    DBG("[link] USB pairing: remote %02x:%02x:%02x:%02x:%02x:%02x stored\n", mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
    return nullptr;
  }
  if (strcmp(peer_role, "ref") == 0) {
    if (!REF_ENABLED) return "REF_ENABLED is false in config.h";
    if (s_fixed_ref) return "ref MAC is fixed in config.h";
    if (s_have_ref && esp_now_is_peer_exist(s_ref_peer)) esp_now_del_peer(s_ref_peer);
    s_ref_session = 0;
    if (mac_zero(mac)) {                         // all zeros: forget the ref
      s_have_ref = false;
      memset(s_ref_peer, 0, 6);
      s_prefs.remove("ref");
      DBG("[link] USB pairing: ref forgotten\n");
      return nullptr;
    }
    memcpy(s_ref_peer, mac, 6);
    s_have_ref = true;
    s_prefs.putBytes("ref", s_ref_peer, 6);
    if (has_key) {
      s_ref_key = key;
      s_prefs.putUInt("refkey", key);
    }
    ensure_peer(s_ref_peer);
    DBG("[link] USB pairing: ref %02x:%02x:%02x:%02x:%02x:%02x stored%s\n", mac[0], mac[1], mac[2], mac[3], mac[4], mac[5],
        has_key ? " with key" : "");
    return nullptr;
  }
  return "unknown peer role";
}

uint8_t link_robot_id() { return s_robot_id; }

// A ref assigned this robot_id over the serial-pairing cable (its port index + 1). Stored in NVS.
void link_set_robot_id(uint8_t id) {
  if (id < 1 || id > 254 || id == s_robot_id) return;
  DBG("[link] robot_id %u -> %u (assigned by the ref)\n", s_robot_id, id);
  s_robot_id = id;
  cal_set_robot_id(id);
}
