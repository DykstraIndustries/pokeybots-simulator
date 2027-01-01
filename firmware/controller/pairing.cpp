// pairing.cpp - wired serial auto-pairing over UART1. See pairing.h for the frame and handshake.
// Non-blocking: pair_uart_poll() reads at most 64 bytes per call and never waits.
#include <Arduino.h>
#include <HardwareSerial.h>
#include <esp_mac.h>
#include "pairing.h"

namespace {

const uint8_t SYNC1 = 0xA5, SYNC2 = 0x5A, FRAME_VER = 1, FRAME_LEN = 24;

HardwareSerial s_uart(1);
PairUartHooks s_hooks = {};
bool s_begun = false;
uint8_t s_my_mac[6];

// receiver
uint8_t s_buf[FRAME_LEN];
uint8_t s_n = 0;
uint32_t s_last_byte_ms = 0;

// exchange
enum State : uint8_t { ST_IDLE = 0, ST_SCAN, ST_WAIT_ACK, ST_PENDING, ST_DONE_TX };
State s_state = ST_IDLE;
uint32_t s_nonce = 0;
uint32_t s_state_ms = 0;
uint32_t s_last_tx = 0;
uint32_t s_last_hello = 0;
uint32_t s_last_attempt = 0;
bool s_attempted = false;
uint8_t s_done_left = 0;

// robot side: the initiator we are talking to
uint8_t s_peer_mac[6];
uint8_t s_peer_role = 0;
uint8_t s_assigned_id = 0;       // robot_id the ref's OFFER assigns (0 = none)
uint32_t s_peer_key = 0;
bool s_peer_has_key = false;

// ref side: ports
uint8_t s_ports = 1;
uint8_t s_scan = 0;              // port being scanned
uint32_t s_scan_ms = 0;
uint8_t s_lock = 0;              // port locked for an exchange
bool s_port_done[UARTPAIR_MAX_PORTS];   // paired, and the robot has been heard since: do not re-offer
bool s_port_idchg[UARTPAIR_MAX_PORTS];  // the robot's robot_id was changed by this port
uint32_t s_port_hello_ms[UARTPAIR_MAX_PORTS];
bool s_port_hello_seen[UARTPAIR_MAX_PORTS];
PairPortState s_port_state[UARTPAIR_MAX_PORTS];
uint32_t s_port_state_ms[UARTPAIR_MAX_PORTS];

uint8_t s_result = 0;
uint32_t s_result_ms = 0;
uint32_t s_rx_frames = 0, s_rx_bad = 0;

uint16_t crc16(const uint8_t *d, size_t n) {          // CRC-16/CCITT-FALSE
  uint16_t c = 0xFFFF;
  for (size_t i = 0; i < n; i++) {
    c ^= (uint16_t)d[i] << 8;
    for (uint8_t b = 0; b < 8; b++) c = (c & 0x8000) ? (uint16_t)((c << 1) ^ 0x1021) : (uint16_t)(c << 1);
  }
  return c;
}

void put32(uint8_t *p, uint32_t v) { p[0] = v & 0xFF; p[1] = (v >> 8) & 0xFF; p[2] = (v >> 16) & 0xFF; p[3] = (v >> 24) & 0xFF; }
uint32_t get32(const uint8_t *p) { return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24); }

uint8_t my_id() { return s_hooks.current_id ? s_hooks.current_id() : s_hooks.id; }

void send_frame(uint8_t type, uint8_t id, uint32_t nonce, uint32_t key) {
  uint8_t f[FRAME_LEN] = {0};       // bytes 20..21 stay 0; CRC is written at 22..23
  f[0] = SYNC1; f[1] = SYNC2; f[2] = FRAME_VER; f[3] = type; f[4] = s_hooks.role; f[5] = id;
  memcpy(f + 6, s_my_mac, 6);
  put32(f + 12, key);
  put32(f + 16, nonce);
  const uint16_t c = crc16(f + 2, 18);
  f[22] = c & 0xFF; f[23] = c >> 8;
  s_uart.write(f, FRAME_LEN);       // 24 bytes at 115200 is ~2 ms; the TX buffer holds it, no wait
}

void set_result(uint8_t r, uint32_t now) { s_result = r; s_result_ms = now; }

void set_port(uint8_t p, PairPortState st, uint32_t now) {
  if (p < UARTPAIR_MAX_PORTS) { s_port_state[p] = st; s_port_state_ms[p] = now; }
}

const char *role_name(uint8_t r) { return r == PROLE_ROBOT ? "robot" : r == PROLE_REMOTE ? "remote" : "ref"; }

bool store_peer(uint8_t peer_role, uint8_t id, const uint8_t mac[6], bool has_key, uint32_t key) {
  if (!s_hooks.store) return false;
  return s_hooks.store(role_name(peer_role), id, mac, has_key, key) == nullptr;
}

bool eligible(uint32_t now) { return s_hooks.eligible && s_hooks.eligible(now); }

void select_port(uint8_t n) { if (s_hooks.select_port) s_hooks.select_port(n); }

// ------------------------------------------------------------------ robot
void robot_on_frame(const uint8_t *f, uint32_t now) {
  const uint8_t type = f[3], role = f[4];
  const uint32_t n1 = get32(f + 16);
  if (role != PROLE_REMOTE && role != PROLE_REF) return;
  if (!eligible(now)) return;                                  // not STANDBY / disarmed: ignore entirely
  if (type == PFT_OFFER) {
    if (s_state == ST_PENDING && n1 == s_nonce) { send_frame(PFT_ACK, my_id(), n1, 0); return; }   // repeated OFFER
    if (s_state != ST_IDLE) return;
    if (s_attempted && now - s_last_attempt < UARTPAIR_RATE_MS) return;                           // rate limit
    // Bind by MAC stored in NVS. Slot / ROBOT_ID is not required to match on J7 pairing.
    s_attempted = true;
    s_last_attempt = now;
    s_nonce = n1;
    memcpy(s_peer_mac, f + 6, 6);
    s_peer_role = role;
    s_assigned_id = (role == PROLE_REF) ? f[5] : 0;      // the ref's port decides the robot_id
    s_peer_key = get32(f + 12);
    s_peer_has_key = (role == PROLE_REF);
    s_state = ST_PENDING;
    s_state_ms = now;
    send_frame(PFT_ACK, my_id(), n1, 0);
  } else if (type == PFT_DONE && s_state == ST_PENDING && n1 == s_nonce) {
    bool ok = store_peer(s_peer_role, my_id(), s_peer_mac, s_peer_has_key, s_peer_key);
    bool changed = false;
    if (ok && s_assigned_id != 0 && s_assigned_id != my_id() && s_hooks.assign_id) {
      s_hooks.assign_id(s_assigned_id);
      changed = true;
    }
    set_result(ok ? (changed ? 3 : 1) : 2, now);
    s_state = ST_IDLE;
  }
}

// ------------------------------------------------------------------ initiator (remote / ref)
void start_offer(uint32_t now) {
  do { s_nonce = esp_random(); } while (s_nonce == 0);
  s_state = ST_WAIT_ACK;
  s_state_ms = now;
  s_last_tx = now - UARTPAIR_OFFER_MS;
}

void initiator_on_frame(const uint8_t *f, uint32_t now) {
  const uint8_t type = f[3], role = f[4];
  const uint32_t n1 = get32(f + 16);
  if (role != PROLE_ROBOT) return;
  if (s_hooks.role == PROLE_REF) {
    if (type == PFT_HELLO && s_state == ST_SCAN) {        // a robot is on this port: lock it and offer
      s_port_hello_ms[s_scan] = now;
      s_port_hello_seen[s_scan] = true;
      if (s_port_done[s_scan]) return;                     // already paired on this port, still plugged in
      s_lock = s_scan;
      start_offer(now);
      set_port(s_lock, PPS_BUSY, now);
      return;
    }
    if (type == PFT_ACK && s_state == ST_WAIT_ACK && n1 == s_nonce) {
      const uint8_t assigned = (uint8_t)(s_lock + 1);      // port index sets the robot_id (1..4)
      const bool ok = store_peer(PROLE_ROBOT, assigned, f + 6, false, 0);
      s_port_done[s_lock] = ok;
      s_port_idchg[s_lock] = ok && f[5] != assigned && f[5] != 0;   // ACK id = robot_id before the exchange
      set_port(s_lock, ok ? (s_port_idchg[s_lock] ? PPS_OK_IDCHG : PPS_OK) : PPS_FAIL, now);
      if (!ok) { set_result(2, now); s_state = ST_SCAN; return; }
      s_done_left = UARTPAIR_DONE_REPEAT;
      s_state = ST_DONE_TX;
      s_last_tx = now - 100;
    }
    return;
  }
  // remote: one port, starts on the deliberate step
  if (type == PFT_ACK && s_state == ST_WAIT_ACK && n1 == s_nonce) {
    const bool ok = store_peer(PROLE_ROBOT, f[5], f + 6, false, 0);   // bind by MAC
    if (!ok) { set_result(2, now); s_state = ST_IDLE; return; }
    s_done_left = UARTPAIR_DONE_REPEAT;
    s_state = ST_DONE_TX;
    s_last_tx = now - 100;
  }
}

void on_frame(const uint8_t *f, uint32_t now) {
  s_rx_frames++;
  if (s_hooks.role == PROLE_ROBOT) robot_on_frame(f, now);
  else initiator_on_frame(f, now);
}

// Feed one received byte into the frame parser. Resyncs on a bad sync, version or CRC.
void feed(uint8_t b, uint32_t now) {
  if (s_n == 0) { if (b == SYNC1) s_buf[s_n++] = b; return; }
  if (s_n == 1) {
    if (b == SYNC2) { s_buf[s_n++] = b; return; }
    s_n = (b == SYNC1) ? 1 : 0;
    return;
  }
  s_buf[s_n++] = b;
  if (s_n < FRAME_LEN) return;
  s_n = 0;
  const uint16_t want = (uint16_t)(s_buf[22] | (s_buf[23] << 8));
  if (s_buf[2] != FRAME_VER || crc16(s_buf + 2, 18) != want || s_buf[3] < PFT_HELLO || s_buf[3] > PFT_DONE) {
    s_rx_bad++;
    return;
  }
  on_frame(s_buf, now);
}

void flush_rx() {
  while (s_uart.available() > 0) s_uart.read();
  s_n = 0;
}

}  // namespace

void pair_uart_begin(int8_t tx_pin, int8_t rx_pin, const PairUartHooks &hooks) {
  s_hooks = hooks;
  s_ports = hooks.ports == 0 ? 1 : (hooks.ports > UARTPAIR_MAX_PORTS ? UARTPAIR_MAX_PORTS : hooks.ports);
  if (tx_pin < 0 || rx_pin < 0) return;                   // pins not agreed: stay off
  esp_read_mac(s_my_mac, ESP_MAC_WIFI_STA);
  s_uart.setRxBufferSize(256);
  s_uart.begin(115200, SERIAL_8N1, rx_pin, tx_pin);
  s_begun = true;
  s_scan = 0;
  select_port(0);
}

void pair_uart_poll(uint32_t now) {
  if (!s_begun) return;
  // Discard everything from the first UARTPAIR_BOOT_IGNORE_MS (ROM boot log on GPIO21, line noise).
  if (now < UARTPAIR_BOOT_IGNORE_MS) { flush_rx(); return; }
  if (s_n && now - s_last_byte_ms > UARTPAIR_PARTIAL_MS) s_n = 0;    // half a frame, then silence
  for (int i = 0; i < 64 && s_uart.available() > 0; i++) {
    const int c = s_uart.read();
    if (c < 0) break;
    s_last_byte_ms = now;
    feed((uint8_t)c, now);
  }

  const bool elig = eligible(now);

  if (s_hooks.role == PROLE_ROBOT) {
    // if (!elig && s_state != ST_IDLE) { set_result(2, now); s_state = ST_IDLE; }
    if (elig && s_state == ST_IDLE && now - s_last_hello >= UARTPAIR_HELLO_MS) {
      s_last_hello = now;
      send_frame(PFT_HELLO, my_id(), 0, 0);               // presence beacon: lets the ref find this port
    }
    if (s_state == ST_PENDING && s_peer_role == PROLE_REF && now - s_last_tx >= UARTPAIR_HELLO_MS) {
      s_last_tx = now;
      send_frame(PFT_ACK, my_id(), s_nonce, 0);             // repeat the ACK to a ref until DONE
    }
    if (s_state == ST_PENDING && now - s_state_ms > UARTPAIR_EXCHANGE_MS) {
      s_state = ST_IDLE;
      set_result(2, now);
    }
    return;
  }

  // ---------------- initiator
  if (s_hooks.role == PROLE_REF) {
    if (!elig) {                                          // match live: no scanning, no handshake
      if (s_state == ST_WAIT_ACK) set_port(s_lock, PPS_FAIL, now);
      s_state = ST_IDLE;
      return;
    }
    if (s_state == ST_IDLE) { s_state = ST_SCAN; s_scan_ms = now; select_port(s_scan); flush_rx(); }
    switch (s_state) {
      case ST_SCAN:
        if (now - s_last_hello >= UARTPAIR_HELLO_MS) { s_last_hello = now; send_frame(PFT_HELLO, 0, 0, 0); }
        if (now - s_scan_ms >= UARTPAIR_PORT_DWELL_MS) {   // next port, round robin
          // A paired robot that stopped sending HELLO (cable pulled) frees its port again.
          if (s_port_done[s_scan] && (!s_port_hello_seen[s_scan] || now - s_port_hello_ms[s_scan] > UARTPAIR_PORT_GONE_MS))
            s_port_done[s_scan] = false;
          s_port_hello_seen[s_scan] = false;
          s_scan = (uint8_t)((s_scan + 1) % s_ports);
          s_scan_ms = now;
          select_port(s_scan);
          flush_rx();                                     // bytes from the previous port are stale
        }
        break;
      case ST_WAIT_ACK:
        if (now - s_state_ms > UARTPAIR_EXCHANGE_MS * 2) {
          set_port(s_lock, PPS_FAIL, now);
          s_state = ST_SCAN; s_scan_ms = now;
          break;
        }
        if (now - s_last_tx >= UARTPAIR_OFFER_MS) {
          s_last_tx = now;
          uint32_t key = 0;
          const bool has = s_hooks.get_key && s_hooks.get_key(key);
          send_frame(PFT_OFFER, (uint8_t)(s_lock + 1), s_nonce, has ? key : 0);   // id = assigned robot_id
        }
        break;
      case ST_DONE_TX:
        if (s_done_left && now - s_last_tx >= 100) {
          s_last_tx = now;
          send_frame(PFT_DONE, (uint8_t)(s_lock + 1), s_nonce, 0);
          if (--s_done_left == 0) { set_result(1, now); s_state = ST_SCAN; s_scan_ms = now; }
        }
        break;
      default: break;
    }
    return;
  }

  // remote (single port)
  if (!elig && s_state != ST_DONE_TX) {
    if (s_state != ST_IDLE) { set_result(2, now); s_state = ST_IDLE; }
  }
  switch (s_state) {
    case ST_IDLE:
      if (elig && s_hooks.deliberate && s_hooks.deliberate(now)) start_offer(now);
      break;
    case ST_WAIT_ACK:
      if (now - s_state_ms > 10000) { s_state = ST_IDLE; set_result(2, now); break; }
      if (now - s_last_tx >= UARTPAIR_OFFER_MS) {
        s_last_tx = now;
        send_frame(PFT_OFFER, s_hooks.id, s_nonce, 0);
      }
      break;
    case ST_DONE_TX:
      if (s_done_left && now - s_last_tx >= 100) {
        s_last_tx = now;
        send_frame(PFT_DONE, s_hooks.id, s_nonce, 0);
        if (--s_done_left == 0) { set_result(1, now); s_state = ST_IDLE; }
      }
      break;
    default: break;
  }
}

bool pair_uart_busy() {
  return s_begun && (s_state == ST_PENDING || s_state == ST_WAIT_ACK || s_state == ST_DONE_TX);
}

uint8_t pair_uart_result(uint32_t now) {
  if (s_result != 0 && now - s_result_ms > 3000) s_result = 0;
  return s_result;
}

PairPortState pair_uart_port_state(uint8_t port, uint32_t now) {
  if (port >= UARTPAIR_MAX_PORTS) return PPS_IDLE;
  if ((s_port_state[port] == PPS_OK || s_port_state[port] == PPS_OK_IDCHG || s_port_state[port] == PPS_FAIL) &&
      now - s_port_state_ms[port] > 5000)
    s_port_state[port] = PPS_IDLE;
  if (s_port_state[port] == PPS_IDLE && s_begun && s_hooks.role == PROLE_REF && s_state == ST_SCAN && s_scan == port)
    return PPS_SCANNING;
  return s_port_state[port];
}

uint8_t pair_uart_scan_port() { return s_scan; }
uint32_t pair_uart_rx_frames() { return s_rx_frames; }
uint32_t pair_uart_rx_bad() { return s_rx_bad; }
