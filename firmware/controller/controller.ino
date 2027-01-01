// controller.ino - PokeyBots handheld controller rev 0.6a (XIAO ESP32-C3).
//
// Stick arcade drive, trigger pot arm, 3-position MODE slide, stick press, one WS2812B,
// J7 serial pairing. No KILL/READY/AUX buttons. Sends 50 Hz ESP-NOW CONTROL (protocol v2)
// to the robot whose MAC is stored in NVS.
//
// MODE (provisional): 1 STOP (controller kill), 2 DRIVE (teleop), 3 DESK (desk-practice).
// MODE does not decide autonomous-vs-remote priority.
#include <Arduino.h>
#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <Preferences.h>
#include "config.h"
#include "protocol.h"
#include "analog.h"
#include "buttons.h"
#include "indicator.h"
#include "usbpair.h"
#include "pairing.h"
#include "nvs.h"
#include "serialcfg.h"
#include "wdt.h"

#if !ARDUINO_USB_CDC_ON_BOOT
#error "Set Tools > USB CDC On Boot = Enabled."
#endif
static_assert(ROBOT_ID >= 1 && ROBOT_ID <= 254, "ROBOT_ID must be 1..254");
static_assert(WIFI_CHANNEL >= 1 && WIFI_CHANNEL <= 11, "WIFI_CHANNEL must be 1..11 (US)");

#if DEBUG_SERIAL
#define DBG(...) Serial.printf(__VA_ARGS__)
#else
#define DBG(...) do {} while (0)
#endif

namespace {

const uint8_t BCAST[6] = {0xff, 0xff, 0xff, 0xff, 0xff, 0xff};

struct RxItem { uint8_t mac[6]; uint8_t len; uint8_t data[32]; };
const uint8_t RX_SLOTS = 8;
RxItem s_rx[RX_SLOTS];
volatile uint8_t s_head = 0, s_tail = 0;
portMUX_TYPE s_mux = portMUX_INITIALIZER_UNLOCKED;
volatile uint32_t s_fail_streak = 0;
volatile bool     s_count_fails = false;

void on_recv(const esp_now_recv_info_t *info, const uint8_t *data, int len) {
  if (!info || len <= 0 || len > (int)sizeof(RxItem::data)) return;
  portENTER_CRITICAL(&s_mux);
  const uint8_t next = (uint8_t)((s_head + 1) % RX_SLOTS);
  if (next != s_tail) {
    memcpy(s_rx[s_head].mac, info->src_addr, 6);
    s_rx[s_head].len = (uint8_t)len;
    memcpy(s_rx[s_head].data, data, len);
    s_head = next;
  }
  portEXIT_CRITICAL(&s_mux);
}

void on_sent(const esp_now_send_info_t *, esp_now_send_status_t status) {
  if (!s_count_fails) return;
  if (status == ESP_NOW_SEND_SUCCESS) s_fail_streak = 0;
  else s_fail_streak = s_fail_streak + 1;
}

bool pop(RxItem &out) {
  bool got = false;
  portENTER_CRITICAL(&s_mux);
  if (s_tail != s_head) { out = s_rx[s_tail]; s_tail = (uint8_t)((s_tail + 1) % RX_SLOTS); got = true; }
  portEXIT_CRITICAL(&s_mux);
  return got;
}

Preferences prefs;
uint8_t  robot_mac[6] = {0};
bool     have_robot = false, fixed_robot = false;
uint32_t session = 0;
uint16_t seq = 0;

bool     pairing = false;
uint32_t pair_started = 0, last_pair_req = 0;

uint32_t last_send = 0;
[[maybe_unused]] uint32_t last_dbg = 0;
uint32_t send_err = 0;

uint32_t telem_ms = 0;
bool     telem_ever = false;
uint32_t telem_session = 0;
uint16_t telem_seq = 0;
TelemetryPkt telem = {};

bool mac_zero(const uint8_t *m) { for (int i = 0; i < 6; i++) if (m[i]) return false; return true; }

bool ensure_peer(const uint8_t *mac) {
  if (esp_now_is_peer_exist(mac)) return true;
  esp_now_peer_info_t p = {};
  memcpy(p.peer_addr, mac, 6);
  p.channel = nvs_wifi_channel();
  p.ifidx = WIFI_IF_STA;
  p.encrypt = false;
  return esp_now_add_peer(&p) == ESP_OK;
}

void fill_header(PktHeader &h, PktType type) {
  h.magic = PROTO_MAGIC; h.version = PROTO_VERSION; h.type = type;
  h.robot_id = nvs_robot_id(); h.session = session; h.seq = seq++;
}

bool header_ok(const RxItem &it, size_t want, PktType type) {
  if (it.len != want) return false;
  const PktHeader *h = (const PktHeader *)it.data;
  return h->magic == PROTO_MAGIC && h->version == PROTO_VERSION && h->type == type && h->session != 0;
}

void start_pairing(uint32_t now) {
  if (fixed_robot) { DBG("[pair] robot MAC is fixed in config.h; pairing disabled\n"); return; }
  pairing = true;
  s_count_fails = false;
  pair_started = now;
  last_pair_req = 0;
  DBG("[pair] pairing by MAC (wireless window)\n");
}

void finish_pairing(const uint8_t *mac) {
  if (have_robot && memcmp(mac, robot_mac, 6) != 0 && esp_now_is_peer_exist(robot_mac)) esp_now_del_peer(robot_mac);
  memcpy(robot_mac, mac, 6);
  have_robot = true;
  ensure_peer(robot_mac);
  prefs.putBytes("robot", robot_mac, 6);
  pairing = false;
  telem_ever = false;
  s_fail_streak = 0;
  s_count_fails = true;
  ind_beep(BEEP_PAIRED);
  DBG("[pair] paired with robot %02x:%02x:%02x:%02x:%02x:%02x\n",
      mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
}

const char *usb_set_peer(const char *peer_role, uint8_t, const uint8_t mac[6], bool, uint32_t) {
  if (strcmp(peer_role, "robot") != 0) return "a controller pairs with a robot";
  if (fixed_robot) return "robot MAC is fixed in config.h";
  if (mac_zero(mac)) return "bad MAC";
  finish_pairing(mac);
  return nullptr;
}
const UsbPairHooks USB_HOOKS = {"controller", ROBOT_ID, nullptr, usb_set_peer, nullptr, nvs_robot_id};

void handle_rx(uint32_t now) {
  RxItem it;
  while (pop(it)) {
    if (it.len < sizeof(PktHeader)) continue;
    const uint8_t type = ((const PktHeader *)it.data)->type;
    if (type == PKT_PAIR_ACK && header_ok(it, sizeof(PairPkt), PKT_PAIR_ACK)) {
      if (pairing) finish_pairing(it.mac);
    } else if (type == PKT_TELEMETRY && header_ok(it, sizeof(TelemetryPkt), PKT_TELEMETRY)) {
      if (!have_robot || memcmp(it.mac, robot_mac, 6) != 0) continue;
      const TelemetryPkt *t = (const TelemetryPkt *)it.data;
      if (telem_ever && t->hdr.session == telem_session && !seq_newer(t->hdr.seq, telem_seq)) continue;
      telem_session = t->hdr.session;
      telem_seq = t->hdr.seq;
      telem = *t;
      telem_ms = now;
      telem_ever = true;
    }
  }
}

bool link_up(uint32_t now) { return telem_ever && now - telem_ms <= TELEMETRY_TIMEOUT_MS; }
bool link_lost(uint32_t now) { return have_robot && !pairing && (!link_up(now) || s_fail_streak >= SEND_FAIL_LIMIT); }

const AnalogInput AX_IN[2] = {AIN_STICK_X, AIN_STICK_Y};
const bool    AX_INVERT[2] = {STICK_X_INVERT, STICK_Y_INVERT};
const int32_t AX_NOM[2]    = {STICK_X_CENTER, STICK_Y_CENTER};
int32_t ax_center[2] = {STICK_X_CENTER, STICK_Y_CENTER};
int32_t ax_lo[2] = {STICK_X_MIN, STICK_Y_MIN};
int32_t ax_hi[2] = {STICK_X_MAX, STICK_Y_MAX};
int32_t ax_val[2] = {0, 0};
bool     calibrated = false;
uint32_t cal_n[2] = {0, 0}, cal_last[2] = {0, 0};
int64_t  cal_sum[2] = {0, 0};
[[maybe_unused]] int32_t  arm_pot = 0;
[[maybe_unused]] bool     arm_pot_ok = false;

int32_t axis_norm(uint8_t ch, int32_t raw) {
  if (raw < ax_lo[ch]) ax_lo[ch] = raw;
  if (raw > ax_hi[ch]) ax_hi[ch] = raw;
  const int32_t c = ax_center[ch];
  int32_t v;
  if (raw >= c) { const int32_t span = ax_hi[ch] - c; v = span > 0 ? (raw - c) * 255 / span : 0; }
  else          { const int32_t span = c - ax_lo[ch]; v = span > 0 ? -(c - raw) * 255 / span : 0; }
  v = constrain(v, -255, 255);
  if (AX_INVERT[ch]) v = -v;
  if (abs(v) <= JOY_DEADBAND) return 0;
  const int32_t s = (abs(v) - JOY_DEADBAND) * 255 / (255 - JOY_DEADBAND);
  return v > 0 ? s : -s;
}

bool sticks_ok(uint32_t now) {
  if (!analog_ok(AIN_STICK_X, now) || !analog_ok(AIN_STICK_Y, now)) return false;
  if (now >= (uint32_t)NATIVE_DEAD_MS &&
      analog_value(AIN_STICK_X) < NATIVE_DEAD_MV &&
      analog_value(AIN_STICK_Y) < NATIVE_DEAD_MV)
    return false;
  return true;
}

void stick_process(uint32_t now) {
  if (!calibrated) {
    for (uint8_t i = 0; i < 2; i++) {
      const uint32_t q = analog_seq(AX_IN[i]);
      if (q != cal_last[i]) {
        cal_last[i] = q;
        if (now >= 250 && analog_ok(AX_IN[i], now)) { cal_sum[i] += analog_value(AX_IN[i]); cal_n[i]++; }
      }
    }
    if (cal_n[0] >= 16 && cal_n[1] >= 16) {
      for (uint8_t i = 0; i < 2; i++) {
        int32_t c = (int32_t)(cal_sum[i] / (int64_t)cal_n[i]);
        const int32_t tol = abs(ax_hi[i] - ax_lo[i]) * JOY_CENTER_TOL_PCT / 100;
        if (abs(c - AX_NOM[i]) > tol) c = AX_NOM[i];
        ax_center[i] = c;
      }
      calibrated = true;
    }
    return;
  }
  for (uint8_t i = 0; i < 2; i++) ax_val[i] = axis_norm(i, analog_value(AX_IN[i]));
}

void arm_process(uint32_t now) {
  static uint32_t last_seq = 0;
  arm_pot_ok = analog_ok(AIN_ARM, now);
  if (!arm_pot_ok) { arm_pot = 0; return; }
  const uint32_t q = analog_seq(AIN_ARM);
  if (q == last_seq) return;
  last_seq = q;
  const int32_t mn = nvs_arm_pot_min();
  const int32_t mx = nvs_arm_pot_max();
  const int32_t span = mx - mn;
  int32_t v = span != 0 ? (analog_value(AIN_ARM) - mn) * 255 / span : 0;
  v = constrain(v, 0, 255);
  if (ARM_POT_INVERT) v = 255 - v;
  v = v <= ARM_POT_DEADBAND ? 0 : (v - ARM_POT_DEADBAND) * 255 / (255 - ARM_POT_DEADBAND);
  arm_pot += (v - arm_pot) * ARM_POT_FILTER_PCT / 100;
  if (ARM_POT_FILTER_PCT < 100 && abs(v - arm_pot) <= 1) arm_pot = v;
}

bool ready_latched = false, kill_latched = false, raw_arcade = false;
bool desk_r3_pulse = false;   // one CONTROL packet with BTN_R3 after a short DESK release

void build_control(ControlPkt &p) {
  memset(&p, 0, sizeof p);
  fill_header(p.hdr, PKT_CONTROL);
  const int32_t arm = arm_pot * 180 / 255;
  int32_t thr = 0, turn = 0;
  if (calibrated && sticks_ok(millis()) && !kill_latched) {
    thr = ax_val[1];
    turn = ax_val[0] * ARCADE_TURN_PCT / 100;
  }
  thr = thr * DRIVE_SCALE_PCT / 100;
  turn = turn * DRIVE_SCALE_PCT / 100;
  uint8_t flags = 0;
  if (ready_latched) flags |= CF_READY;
  if (kill_latched)  flags |= CF_KILL;
  flags |= CF_ARM_PROPORTIONAL;
  if (mode_pos() == MODE_DESK) flags |= CF_DESK;   // robot desk-practice request
  int16_t l, r;
  arcade_mix(thr, turn, l, r);
  p.left = l;
  p.right = r;
  p.arm = (int16_t)constrain(arm, (int32_t)0, (int32_t)180);
  p.aux2 = 0;
  p.aux3 = 0;
  p.buttons = buttons_mask();
  if (desk_r3_pulse) p.buttons |= BTN_R3;
  p.flags = flags;
  p.remote_mv = 0;
}

DisplayState display_state(uint32_t now, bool sensor_fault) {
  if (sensor_fault) return DS_SENSOR_FAULT;
  if (pairing || !have_robot) return DS_PAIRING;
  if (link_lost(now)) return DS_LINK_LOST;
  if (kill_latched || telem.state == RS_KILLED) return DS_KILLED;
  switch (telem.state) {
    case RS_REF_STOP:    return DS_REF_STOP;
    case RS_AUTONOMOUS:  return DS_AUTONOMOUS;
    case RS_OVERRIDE:    return DS_OVERRIDE;
    case RS_LOWBATT_CUT: return DS_ROBOT_CUT;
    case RS_FAILSAFE:    return DS_LINK_LOST;
    case RS_LIVE:        return ready_latched ? ((telem.tflags & TF_DESK) ? DS_DESK : DS_LIVE) : DS_STANDBY;
    case RS_STANDBY:
      if (link_up(now) && (telem.tflags & TF_WAIT_ARM)) return DS_WAIT_ARM;
      return DS_STANDBY;
    default:             return DS_STANDBY;
  }
}

#if CONTROLLER_UART_PAIR_ENABLED
bool controller_pair_deliberate(uint32_t now) {
  static bool armed = true;
  const bool held = stick_down() && stick_down_ms(now) >= PAIR_HOLD_MS;
  if (!held) { armed = true; return false; }
  if (!armed) return false;
  armed = false;
  return true;
}

bool controller_pair_eligible(uint32_t now) {
  if (link_up(now) && (telem.state == RS_LIVE || telem.state == RS_AUTONOMOUS || telem.state == RS_OVERRIDE)) return false;
  return true;
}

const char *controller_pair_store(const char *peer_role, uint8_t, const uint8_t mac[6], bool, uint32_t) {
  if (strcmp(peer_role, "robot") != 0) return "a controller pairs with a robot";
  if (fixed_robot) return "robot MAC is fixed in config.h";
  if (mac_zero(mac)) return "bad MAC";
  finish_pairing(mac);
  return nullptr;
}

const PairUartHooks CONTROLLER_PAIR_HOOKS = {PROLE_REMOTE, ROBOT_ID, 1, controller_pair_eligible, controller_pair_deliberate,
                                            controller_pair_store, nullptr, nullptr, nullptr, nullptr};
#endif

void pair_usb_line(char *args) { usbpair_handle(USB_HOOKS, args); }

}  // namespace

void setup() {
  Serial.begin(115200);
  Serial.setTxTimeoutMs(0);
  nvs_begin();
  serialcfg_begin();
  ind_begin();
  buttons_begin();
#if CONTROLLER_UART_PAIR_ENABLED
  pair_uart_begin(CONTROLLER_UART_PAIR_TX_PIN, CONTROLLER_UART_PAIR_RX_PIN, CONTROLLER_PAIR_HOOKS);
#endif
  analog_begin();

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
  esp_wifi_set_channel(nvs_wifi_channel(), WIFI_SECOND_CHAN_NONE);
  if (esp_now_init() != ESP_OK) DBG("[link] esp_now_init failed\n");
  esp_now_register_recv_cb(on_recv);
  esp_now_register_send_cb(on_sent);
  ensure_peer(BCAST);

  do { session = esp_random(); } while (session == 0);

  const uint8_t fixed[6] = ROBOT_FIXED_MAC;
  prefs.begin("pokeyctrl", false);
  if (!mac_zero(fixed)) { memcpy(robot_mac, fixed, 6); have_robot = true; fixed_robot = true; }
  else if (prefs.getBytes("robot", robot_mac, 6) == 6 && !mac_zero(robot_mac)) have_robot = true;
  if (have_robot) { ensure_peer(robot_mac); s_count_fails = true; }

  DBG("[boot] PokeyBots controller 0.6a, proto v%d, MAC %s, id %d, channel %d, robot %s\n",
      PROTO_VERSION, WiFi.macAddress().c_str(), nvs_robot_id(), nvs_wifi_channel(),
      have_robot ? "stored" : "none");
  Serial.print("PokeyBots controller. Type HELP for TEST/CAL.\n");
  loop_wdt_begin();
  if (!have_robot) start_pairing(millis());
}

void loop() {
  loop_wdt_feed();
  const uint32_t now = millis();
  handle_rx(now);
  serialcfg_poll_line(now, pair_usb_line);
  buttons_update(now);
#if CONTROLLER_UART_PAIR_ENABLED
  pair_uart_poll(now);
#endif
  analog_update(now);
  stick_process(now);
  arm_process(now);

  const ModePos mode = mode_pos();
  kill_latched = (mode == MODE_STOP || mode == MODE_FAULT);
  ready_latched = (mode == MODE_DRIVE || mode == MODE_DESK) && calibrated && sticks_ok(now);
  if (kill_latched) ready_latched = false;

  if (mode == MODE_DRIVE && stick_pressed()) {
    raw_arcade = !raw_arcade;   // short press toggles raw arcade in DRIVE only
    DBG("[ctl] raw arcade %s\n", raw_arcade ? "ON" : "off");
  } else {
    stick_pressed();            // consume the edge; DESK does not toggle raw arcade
  }
  if (stick_released() && mode == MODE_DESK && stick_last_hold_ms() > 0 &&
      stick_last_hold_ms() < PAIR_HOLD_MS) {
    desk_r3_pulse = true;       // short DESK press: robot toggles local autonomous
  }
  if (!pairing && stick_down() && stick_down_ms(now) >= PAIR_HOLD_MS) {
    desk_r3_pulse = false;      // long hold is pairing, not desk autonomous
    start_pairing(now);
  }

  const bool sensor_fault = calibrated ? !sticks_ok(now) : ((now > 1500) && !sticks_ok(now));

  if (pairing) {
    if (now - pair_started > PAIR_TIMEOUT_MS) {
      pairing = false;
      s_count_fails = have_robot;
      if (!have_robot) start_pairing(now);
    } else if (now - last_pair_req >= PAIR_REQ_PERIOD_MS) {
      last_pair_req = now;
      PairPkt req;
      fill_header(req.hdr, PKT_PAIR_REQ);
      esp_now_send(BCAST, (const uint8_t *)&req, sizeof req);
    }
  } else if (have_robot && calibrated && !sensor_fault && now - last_send >= SEND_PERIOD_MS) {
    last_send = now;
    ControlPkt p;
    build_control(p);
    if (raw_arcade) {
      p.left = (int16_t)(kill_latched ? 0 : ax_val[1]);
      p.right = (int16_t)(kill_latched ? 0 : ax_val[0]);
      p.flags |= CF_RAW_ARCADE;
    }
    if (esp_now_send(robot_mac, (const uint8_t *)&p, sizeof p) != ESP_OK) send_err++;
    desk_r3_pulse = false;
  }

#if CONTROLLER_UART_PAIR_ENABLED
  {
    static uint8_t last_pair = 0;
    const uint8_t pr = pair_uart_result(now);
    if (pr != last_pair) {
      last_pair = pr;
      if (pr == 1) Serial.print("[pair] J7 ok\n");
      else if (pr == 2) Serial.print("[pair] J7 failed\n");
    }
  }
#endif
  DisplayState ds = display_state(now, sensor_fault);
  uint8_t ov = 0;
  if (link_up(now) && (telem.batt == BS_WARN || telem.batt == BS_CUT)) ov |= OV_ROBOT_LOW;
  ind_update(now, ds, ov);

#if DEBUG_SERIAL
  if (now - last_dbg >= DEBUG_PERIOD_MS) {
    last_dbg = now;
    DBG("mode=%u rdy=%d kill=%d stk X%ld Y%ld arm %ld link=%d err=%lu\n",
        (unsigned)mode, ready_latched, kill_latched, (long)ax_val[0], (long)ax_val[1],
        (long)arm_pot, link_up(now), (unsigned long)send_err);
  }
#endif
}
