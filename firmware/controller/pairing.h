// pairing.h - wired serial auto-pairing (UART), shared by the robot, the remote and the ref box.
// IDENTICAL COPIES live in robot/, remote/ and ref/ (tools/build.sh checks they match).
//
// Three pairing transports exist. All of them end in the same per-board store function (the
// board's UsbPairHooks.set_peer, which writes the peer MAC, and for a ref the key, to NVS):
//   wireless       ESP-NOW pairing window (existing, unchanged)
//   USB host relay tools/pair_usb.py over the USB serial port (existing, unchanged)
//   UART           this module: a 3-wire crossover cable on the J7 serial header (new)
//
// UART: UART1 through the GPIO matrix, 115200 8N1. UART0 / the USB console are not touched.
// Frame (24 bytes, little-endian):
//   0  0xA5  sync 1
//   1  0x5A  sync 2
//   2  ver   = 1
//   3  type  1 HELLO, 2 OFFER, 3 ACK, 4 DONE
//   4  role  sender: 1 robot, 2 remote, 3 ref
//   5  id    sender's robot_id. In the ref's OFFER: the robot_id the ref assigns (its port + 1).
//            In the robot's ACK: the robot_id it had BEFORE the exchange (the ref compares).
//   6  mac   sender's Wi-Fi STA MAC (6 bytes)
//   12 key   ref key, in the ref's OFFER (4 bytes), else 0
//   16 n1    exchange nonce of the initiator (4 bytes)
//   20-21 reserved, sent as 0
//   22 crc   CRC-16/CCITT-FALSE over bytes 2..19 (2 bytes, little-endian)
//
// Handshake. The initiator (remote, or the ref on one mux port) starts it; the robot answers.
//   initiator  OFFER  (its MAC, nonce n1; the ref adds its key and the assigned robot_id)
//   robot      ACK    (its MAC, its current robot_id, n1)     robot is pending, nothing stored yet
//   initiator  DONE   (n1)                                   initiator stores the robot now
//   robot      stores the initiator (and a ref-assigned robot_id) when it gets DONE
// The robot stores only after DONE, so a lost frame never leaves the robot paired alone. The
// initiator repeats DONE; if every repeat is lost the initiator is paired and the robot is not
// (harmless: run it again).
// The ref has REF_PAIR_PORTS ports on one UART1 behind a mux. It scans them round robin, about
// 1 s each, sending HELLO only. A robot's HELLO on a port starts the handshake on that port.
// Frames received in the first UARTPAIR_BOOT_IGNORE_MS after boot are discarded (the ROM boot
// log comes out of GPIO21). A line held low or idle (unpowered peer) only produces bytes that
// fail the sync/CRC test; the parser drops them and never waits.
#pragma once
#include <stdint.h>

enum PairRole : uint8_t { PROLE_ROBOT = 1, PROLE_REMOTE = 2, PROLE_REF = 3 };
enum PairFrameType : uint8_t { PFT_HELLO = 1, PFT_OFFER = 2, PFT_ACK = 3, PFT_DONE = 4 };

#define UARTPAIR_BOOT_IGNORE_MS 500
#define UARTPAIR_HELLO_MS       200     // HELLO beacon period
#define UARTPAIR_OFFER_MS       200     // OFFER repeat
#define UARTPAIR_EXCHANGE_MS    1500    // give up an exchange that does not finish
#define UARTPAIR_DONE_REPEAT    3
#define UARTPAIR_RATE_MS        5000    // robot: at least this long between two exchanges
#define UARTPAIR_PARTIAL_MS     100     // a half-received frame older than this is dropped
#define UARTPAIR_PORT_DWELL_MS  1000    // ref: time on one mux port while scanning
#define UARTPAIR_MAX_PORTS      4
#define UARTPAIR_PORT_GONE_MS   2000    // ref: a paired port with no robot HELLO this long is free again

// Progress of one ref port (for the ref pixels).
enum PairPortState : uint8_t { PPS_IDLE = 0, PPS_SCANNING, PPS_BUSY, PPS_OK, PPS_FAIL, PPS_OK_IDCHG };

struct PairUartHooks {
  uint8_t role;        // this board: PairRole
  uint8_t id;          // this board's robot_id (ref: 0)
  uint8_t ports;       // initiator: number of mux ports (1 = no mux). Robot: ignored
  // May this board take part right now?
  bool (*eligible)(uint32_t now_ms);
  // Initiator only: the deliberate step (remote: KILL + READY held). nullptr = none needed.
  bool (*deliberate)(uint32_t now_ms);
  // Store the peer. peer_role "robot" / "remote" / "ref". Return nullptr on success.
  const char *(*store)(const char *peer_role, uint8_t id, const uint8_t mac[6], bool has_key, uint32_t key);
  // Ref only: its current key. nullptr elsewhere.
  bool (*get_key)(uint32_t &key);
  // Ref only: route the UART to mux port n (0..ports-1). nullptr = no mux.
  void (*select_port)(uint8_t n);
  // Robot only: the ref assigned robot_id `id` (store it in NVS). nullptr elsewhere.
  void (*assign_id)(uint8_t id);
  // Robot only: its current robot_id (may differ from the compiled ROBOT_ID). nullptr = use id.
  uint8_t (*current_id)();
};

void pair_uart_begin(int8_t tx_pin, int8_t rx_pin, const PairUartHooks &hooks);
void pair_uart_poll(uint32_t now_ms);
bool pair_uart_busy();               // an exchange is running: the robot holds its outputs off
// Result of the last exchange, for 3 s: 0 none, 1 ok, 2 failed, 3 ok but the robot_id changed.
uint8_t pair_uart_result(uint32_t now_ms);
PairPortState pair_uart_port_state(uint8_t port, uint32_t now_ms);   // ref: per-port progress
uint8_t pair_uart_scan_port();       // ref: the port the mux is on now
uint32_t pair_uart_rx_frames();
uint32_t pair_uart_rx_bad();         // bad CRC / version / type frames dropped
