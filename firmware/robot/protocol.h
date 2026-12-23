// protocol.h - shared ESP-NOW packet format for the PokeyBots robot, remote and ref box.
//
// IDENTICAL COPIES live in robot/protocol.h, remote/protocol.h and ref/protocol.h (Arduino
// sketches can only include files from their own folder). tools/build.sh
// refuses to build if the copies differ. Edit one, then copy it over the others.
//
// PROTO_VERSION 2. Bump it whenever a struct below changes; both sides drop
// packets with a different version. CONTROL, TELEMETRY and PAIR are unchanged from the
// remote-only firmware, so remotes keep working. Only the REF packet (which no remote ever
// parses) was redefined for the ref box; the robot drops a REF packet of any other length.
// REF_OVERRIDE (type 6, 22 bytes) is new and unicast to one robot; remotes never parse it either.
#pragma once
#include <stdint.h>
#include <stddef.h>

#define PROTO_MAGIC   0xB7
#define PROTO_VERSION 2

// robot_id values: 1..254 = a robot/remote pair. 0 = unpaired (never sent).
// 255 = ref broadcast (REF packets; the target robot is in the payload).
#define PROTO_ID_REF 255

enum PktType : uint8_t {
  PKT_CONTROL   = 1,  // remote -> robot, unicast, 50 Hz
  PKT_TELEMETRY = 2,  // robot  -> remote, unicast, 10 Hz
  PKT_PAIR_REQ  = 3,  // remote -> broadcast, while the remote is pairing
  PKT_PAIR_ACK  = 4,  // robot  -> remote, unicast, answer to PAIR_REQ
  PKT_REF       = 5,  // ref box -> robots, broadcast, keyed (see REF below)
  PKT_REF_OVERRIDE = 6, // ref box -> one robot, unicast, keyed, 50 Hz while the ref drives it
                        // (see REF_OVERRIDE below). Accepted only from the robot's paired ref.
};

// Common header on every packet (10 bytes).
//   robot_id : must match ROBOT_ID on both sides (PROTO_ID_REF for REF).
//   session  : random non-zero value chosen by the sender at every boot.
//              A new session means the sender rebooted; the receiver resets
//              its sequence tracking instead of rejecting the "old" seq.
//   seq      : per-session counter, wraps 65535 -> 0. Newer-than test uses
//              serial-number arithmetic: (int16_t)(seq - last) > 0.
struct __attribute__((packed)) PktHeader {
  uint8_t  magic;
  uint8_t  version;
  uint8_t  type;
  uint8_t  robot_id;
  uint32_t session;
  uint16_t seq;
};
static_assert(sizeof(PktHeader) == 10, "PktHeader must be 10 bytes");

// ---------------------------------------------------------------- CONTROL (24 bytes)
// buttons: raw state of the remote's buttons, 1 = pressed.
enum CtrlButtons : uint8_t {
  BTN_POKE  = 0x01,
  BTN_AUX   = 0x02,
  BTN_R3    = 0x04,
  BTN_READY = 0x08,
  BTN_KILL  = 0x10,
};
// flags: decisions made on the remote.
enum CtrlFlags : uint8_t {
  CF_READY       = 0x01,  // READY latched
  CF_KILL        = 0x02,  // KILL latched
  CF_REMOTE_LOW  = 0x04,  // unused/reserved (rev 0.3 is USB-powered: the remote never sets this)
  CF_PRECISION   = 0x08,  // precision (AUX) scaling is active (already applied to left/right)
  CF_RAW_ARCADE  = 0x10,  // left = throttle, right = turn: the robot mixes (see arcade_mix)
  CF_ARM_PROPORTIONAL = 0x20,  // arm is a pot position in degrees 0..180 (else 0 / 180 from a POKE button)
  CF_DESK        = 0x40,  // spare bit: controller MODE DESK requests desk-practice (PROTO_VERSION stays 2)
};

// Units (real-life / bit-resolution, for teaching):
//   left/right, throttle/turn : int16 -255..255 (8-bit signed PWM; 255 = full)
//   arm, aux2, aux3           : degrees 0..180 (like Arduino Servo.write); the fields stay
//                               int16 so the packet layout and PROTO_VERSION 2 are unchanged.
//   left/right : tank drive, + = forward (or throttle/turn when CF_RAW_ARCADE)
//   arm        : S1 (arm), 0..180 degrees. 0 = rest/park, 180 = full poke. Button remote: 0 or 180
//                (POKE). Pot remote (flag CF_ARM_PROPORTIONAL): trigger position mapped to 0..180.
//                The robot maps 0..180 onto the S1 calibration in its config; values above 180 are clamped.
//   aux2, aux3 : S2, S3, 0..180 degrees. Reserved: the current remote sends 0.
struct __attribute__((packed)) ControlPkt {
  PktHeader hdr;
  int16_t   left;
  int16_t   right;
  int16_t   arm;
  int16_t   aux2;
  int16_t   aux3;
  uint8_t   buttons;    // CtrlButtons
  uint8_t   flags;      // CtrlFlags
  uint16_t  remote_mv;  // unused/reserved (rev 0.3 is USB-powered: the remote always sends 0)
};
static_assert(sizeof(ControlPkt) == 24, "ControlPkt must be 24 bytes");
static_assert(sizeof(ControlPkt) - sizeof(PktHeader) == 14, "ControlPkt payload must be 14 bytes");

// ---------------------------------------------------------------- TELEMETRY (18 bytes)
// Order per PINMAP_PACKET.md section 8 (draft 0.2).
enum RobotState : uint8_t {
  RS_STANDBY     = 0,  // not live: no packet yet, not READY, or waiting for neutral sticks
  RS_LIVE        = 1,  // driving
  RS_KILLED      = 2,  // remote KILL latched
  RS_FAILSAFE    = 3,  // link timed out: motors stopped, servos parked
  RS_REF_STOP    = 4,  // held by the ref (ref STANDBY or ref KILL, see TF_REF_KILL)
  RS_LOWBATT_CUT = 5,  // battery cut-off: motors stopped, servos parked
  RS_PAIRING     = 6,  // pairing window open (or a USB pairing session): outputs stopped
  RS_AUTONOMOUS  = 7,  // ref switched autonomous mode on for this robot; autonomous.cpp drives it.
                       // A remote that does not know this value shows STANDBY.
  RS_OVERRIDE    = 8,  // the ref's joystick / pot is driving this robot (REF_OVERRIDE packets).
};

enum BattState : uint8_t {
  BS_UNKNOWN = 0,  // no reading yet, or no cell (USB bench: reading below VBAT_PRESENT_MIN_MV)
  BS_OK      = 1,
  BS_WARN    = 2,
  BS_CUT     = 3,
  BS_SLEEP   = 4,  // about to deep-sleep
};

enum TelemFlags : uint8_t {
  TF_REF_SEEN = 0x01,  // ref packets are being honoured on this robot
  TF_REF_LIVE = 0x02,  // last ref command was LIVE
  TF_REF_KILL = 0x04,  // last ref command was KILL (with RS_REF_STOP)
  TF_INHIBIT  = 0x08,  // motors are currently inhibited
  // Previously unused bit of tflags (the last byte of the 18-byte TELEMETRY packet).
  // Packet size, field order and PROTO_VERSION stay at v2. The remote uses this to show
  // "release the trigger to go LIVE" instead of ordinary STANDBY.
  TF_WAIT_ARM = 0x10,  // READY is on, but the proportional arm pot is past ARM_NEUTRAL_MAX
  // Ref-box additions (bits 0x20 and 0x40 were unused):
  TF_REF_LOST = 0x20,  // paired ref silent for REF_TIMEOUT_MS (information; only autonomous reacts)
  TF_AUTO     = 0x40,  // ref autonomous mode is running on this robot (with RS_AUTONOMOUS)
  TF_DESK     = 0x80,  // spare bit: desk-practice is active (no Ref beacon heard)
};

struct __attribute__((packed)) TelemetryPkt {
  PktHeader hdr;
  uint16_t  vbat_mv;    // filtered robot battery voltage (0 = unknown)
  uint8_t   state;      // RobotState
  uint8_t   batt;       // BattState
  uint16_t  last_seq;   // last accepted control seq
  int8_t    rssi;       // RSSI of the last accepted control packet, dBm
  uint8_t   tflags;     // TelemFlags
};
static_assert(sizeof(TelemetryPkt) == 18, "TelemetryPkt must be 18 bytes");

// ---------------------------------------------------------------- PAIR (10 bytes)
struct __attribute__((packed)) PairPkt {  // PAIR_REQ and PAIR_ACK
  PktHeader hdr;
};
static_assert(sizeof(PairPkt) == 10, "PairPkt must be 10 bytes");

// ---------------------------------------------------------------- REF (18 bytes)
// Ref box -> robots, ESP-NOW broadcast, keyed. Header: robot_id = PROTO_ID_REF, the ref box's own
// random session and seq (one seq counter for everything the ref sends).
//
// The ref sends each robot its own packet (target_id = that robot) about every 100 ms: the
// heartbeat. Every packet carries that robot's full standing state in `state`, so a lost packet
// heals itself in 100 ms. `cmd` names the event that caused the packet. target_id 0 = broadcast to
// every robot.
//
//   cmd              robot action
//   REF_HEARTBEAT    none (keep-alive and state refresh; also the "ref alive" signal)
//   REF_START        release: clears a latched ref KILL. The only way to clear one. The ref also
//                    uses it for ALL ON on a killed robot (and as a broadcast, twice).
//   REF_KILL         latch ref KILL (also latched from state & RST_KILL). Beats everything.
//   REF_ALL_ON       (state RST_ON = 1)   hold lifted (driver still needs READY + neutral)
//   REF_ALL_OFF      (state RST_ON = 0)   robots held in RS_REF_STOP (not latched)
//   REF_AUTO_ON      (state RST_AUTO = 1) autonomous mode for the robot (stub: outputs stopped)
//   REF_AUTO_OFF     (state RST_AUTO = 0)
// ALL_ON/ALL_OFF/AUTO_* are carried by the state bits: the robot takes `on` and `auto` from the
// state of every accepted packet, so these cmd values are for logging and the ref's own display.
enum RefCmd : uint8_t {
  REF_NONE      = 0,  // (robot internal: no ref packet seen)
  REF_HEARTBEAT = 1,
  REF_START     = 2,
  REF_KILL      = 3,
  REF_ALL_ON    = 4,
  REF_ALL_OFF   = 5,
  REF_AUTO_ON   = 6,
  REF_AUTO_OFF  = 7,
};
enum RefStateBits : uint8_t {
  RST_ON   = 0x01,  // this robot is enabled (RUN). 0 = held by the ref (RS_REF_STOP)
  RST_AUTO = 0x02,  // autonomous mode requested (acts only with RST_ON and no KILL)
  RST_KILL = 0x04,  // this robot is KILLED on the ref. The robot latches it; only REF_START clears it
};

struct __attribute__((packed)) RefPkt {
  PktHeader hdr;
  uint8_t   cmd;        // RefCmd
  uint8_t   target_id;  // 0 = all robots, else one robot_id
  uint8_t   state;      // RefStateBits: standing state for the target
  uint8_t   spare;      // 0
  uint32_t  tag;        // ref_tag(key, packet bytes before this field)
};
static_assert(sizeof(RefPkt) == 18, "RefPkt must be 18 bytes");

// ---------------------------------------------------------------- REF_OVERRIDE (22 bytes)
// The ref's joystick / pot drives one robot. Unicast from the ref to that robot, 50 Hz while
// active, keyed like REF (tag over the bytes before it). The robot accepts it ONLY from its paired
// ref MAC, for its own ROBOT_ID in target_id, and only when REF_ENABLED. Values:
//   left, right : tank drive -255..255, same units and sign as CONTROL (the ref mixes the stick)
//   arm         : 0..180 degrees, same as CONTROL's arm (proportional)
// flags: OVR_DRIVE / OVR_ARM say which channels are valid (a channel not flagged is zero / parked).
// OVR_START is set on the first packets after a TAKE (handover): the robot only ENTERS override on
// a packet with OVR_START and a centred stick; later packets without it keep it alive. A packet
// with neither OVR_DRIVE nor OVR_ARM is RELEASE: the robot leaves override for STANDBY. No packet
// for OVR_TIMEOUT_MS: the robot stops, leaves override, and ignores further packets until a new
// OVR_START (the ref must TAKE again).
enum OverrideFlags : uint8_t {
  OVR_DRIVE = 0x01,  // left/right are valid (tank, -255..255)
  OVR_ARM   = 0x02,  // arm is valid (0..180 degrees)
  OVR_START = 0x04,  // handover: sent for the first ~150 ms after TAKE
};
struct __attribute__((packed)) OverridePkt {
  PktHeader hdr;        // robot_id = PROTO_ID_REF
  uint8_t   target_id;  // the overridden robot
  uint8_t   flags;      // OverrideFlags
  int16_t   left;
  int16_t   right;
  int16_t   arm;
  uint32_t  tag;        // ref_tag(key, packet bytes before this field)
};
static_assert(sizeof(OverridePkt) == 22, "OverridePkt must be 22 bytes");

// "HMAC-lite" keyed check: a 32-bit key shared by the ref box and the robots (REF_KEY in
// config.h). This stops accidental or casual packets, NOT a determined attacker.
static inline uint32_t ref_tag(uint32_t key, const uint8_t *p, size_t n) {
  uint32_t h = 2166136261u ^ key;          // FNV-1a seeded with the key
  for (size_t i = 0; i < n; i++) { h ^= p[i]; h *= 16777619u; }
  h ^= key;                                // fold the key in again, then avalanche
  h ^= h >> 15; h *= 0x2c1b3c6du;
  h ^= h >> 12; h *= 0x297a2d39u;
  h ^= h >> 15;
  return h;
}
static inline uint32_t ref_pkt_tag(uint32_t key, const RefPkt &r) {
  return ref_tag(key, (const uint8_t *)&r, offsetof(RefPkt, tag));
}
static inline uint32_t ovr_pkt_tag(uint32_t key, const OverridePkt &o) {
  return ref_tag(key, (const uint8_t *)&o, offsetof(OverridePkt, tag));
}

// ---------------------------------------------------------------- helpers
// Serial-number "a is newer than b" for 16-bit wrapping counters.
static inline bool seq_newer(uint16_t a, uint16_t b) {
  return (int16_t)(uint16_t)(a - b) > 0;
}

// Arcade mix (throttle y, turn x, both -255..255) -> tank left/right. + turn = turn right
// (left side faster). Scales both down together if either would exceed 255.
static inline void arcade_mix(int32_t y, int32_t x, int16_t &left, int16_t &right) {
  int32_t l = y + x, r = y - x;
  const int32_t m = (l < 0 ? -l : l) > (r < 0 ? -r : r) ? (l < 0 ? -l : l) : (r < 0 ? -r : r);
  if (m > 255) { l = l * 255 / m; r = r * 255 / m; }
  left = (int16_t)l;
  right = (int16_t)r;
}
