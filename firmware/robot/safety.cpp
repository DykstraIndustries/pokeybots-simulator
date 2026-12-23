// safety.cpp - robot state machine. Evaluated top to bottom, first match wins:
//
//   1. ref KILL latched (or E-STOP)            -> RS_REF_STOP     outputs off (beats everything below)
//        (latched on the robot until a ref START; a silent ref does not clear it)
//   2. pairing window or USB pairing open      -> RS_PAIRING      outputs off
//   3. battery cut-off                         -> RS_LOWBATT_CUT  outputs off
//   4. ref override active                     -> RS_OVERRIDE     the ref's stick / pot drive the robot
//        player KILL during override           -> RS_KILLED       (the player's KILL still wins)
//   5. ref says RUN + AUTONOMOUS, ref heard    -> RS_AUTONOMOUS   auto_loop() decides (placeholder: stand still)
//        player KILL during auto -> RS_KILLED. Ref silent for REF_TIMEOUT_MS, or a fresh AUTO ON
//        still pending -> RS_STANDBY, outputs off.
//   6. no valid control packet since boot      -> RS_STANDBY      outputs off
//   7. last valid packet older than FAILSAFE_MS-> RS_FAILSAFE     outputs off
//   8. remote KILL latched                     -> RS_KILLED       outputs off
//        (clears only when KILL is released AND READY is latched AND the drive sticks are neutral)
//        "Neutral" = drive sticks centred, and with a proportional arm the arm pot at rest too.
//   9. ref ALL_OFF (ref has this robot not RUN)-> RS_REF_STOP     outputs off (not latched)
//  10. after an override: READY must be pressed again -> RS_STANDBY (the driver's hand-back)
//  11. READY not latched                       -> RS_STANDBY      outputs off
//  12. READY, no KILL, ref allows              -> RS_LIVE once the drive sticks are neutral
//        (until then RS_STANDBY). Any "outputs off" state forgets LIVE, so every return to
//        LIVE (after failsafe, ref stop, autonomous, override, battery cut, kill) needs neutral
//        sticks again.
//
// Priority: E-STOP / ref KILL > player KILL > ref override > autonomous > remote. Battery cut and
// pairing are above override and autonomous, so neither can bypass the low-battery logic. A
// SILENT ref does not stop normal play (rule 9 only acts on what the ref last said); only
// autonomous needs the ref to be heard. Override and autonomous output goes through the same drive
// slew and servo mapping as the remote's. Without a ref (REF_ENABLED false, or none heard and none
// paired) rules 1, 4, 5, 9 and 10 never fire and this is the plain remote-only machine.
// "Outputs off" = motors stop at once (no ramp) and servos go to their park positions.
// Timing uses millis() only; nothing here blocks.
#include <Arduino.h>
#include "config.h"
#include "drive.h"
#include "battery.h"
#include "autonomous.h"
#include "safety.h"

static_assert(FAILSAFE_MS >= 300 && FAILSAFE_MS <= 500, "FAILSAFE_MS should be 300..500 ms");

static bool s_live = false;           // LIVE entered and not yet left
static bool s_killed = false;         // remote KILL latch as seen by the robot
// Ref-driven modes
static bool s_auto_armed = false;     // a fresh AUTO ON is allowed: the ref has said AUTO off since boot / the last drop
static bool s_auto_running = false;
static uint32_t s_auto_start = 0;
static bool s_ovr_active = false;
static uint16_t s_ovr_seen = 0;       // last in.ovr_count processed
static bool s_need_ack = false;       // an override ended: the driver must press READY to take the robot back
static bool s_ack_pressed = false;
static bool s_ready_btn_prev = false;
static bool s_desk_auto = false;      // local autonomous in desk-practice (no Ref beacon)
static bool s_r3_prev = false;

void safety_begin() {
  s_live = false; s_killed = false;
  s_auto_armed = false; s_auto_running = false; s_auto_start = 0;
  s_ovr_active = false; s_ovr_seen = 0;
  s_need_ack = false; s_ack_pressed = false; s_ready_btn_prev = false;
  s_desk_auto = false; s_r3_prev = false;
}

static void blocked(OutputCommand &out) {
  out.left = out.right = 0;
  out.servo[0] = out.servo[1] = out.servo[2] = 0;
  out.motors_enabled = false;
  out.parking = true;
  s_live = false;
}

// A ref has spoken: its standing state applies.
static bool ref_active(const ControlState &in) { return REF_ENABLED && in.ref_heard; }

// Heard within REF_TIMEOUT_MS. Only autonomous cares.
static bool ref_fresh(const ControlState &in, uint32_t now_ms) {
  return ref_active(in) && (uint32_t)(now_ms - in.ref_ms) <= (uint32_t)REF_TIMEOUT_MS;
}

// An override ended (release, timeout, hold, KILL): the driver gets the robot back only after
// pressing READY once.
static void end_override() {
  if (!s_ovr_active) return;
  s_ovr_active = false;
  s_need_ack = true;
  s_ack_pressed = false;
}

// KILL, pairing or battery cut ends every ref-driven mode. Autonomous will not restart until the
// ref has shown AUTO off and on again; an override must be taken again.
static void drop_modes() {
  s_auto_armed = false;
  s_desk_auto = false;
  end_override();
}

static void kill_latch_update(bool link_good, bool kill_now, bool ready, bool neutral) {
  if (!link_good) return;
  if (kill_now) s_killed = true;
  if (s_killed && !kill_now && ready && neutral) s_killed = false;   // released, READY, sticks centred
}

uint8_t safety_telem_flags(const ControlState &in, const OutputCommand &out, uint32_t now_ms) {
  uint8_t f = 0;
  if (ref_active(in)) f |= TF_REF_SEEN;
  if (ref_active(in) && in.ref_on) f |= TF_REF_LIVE;
  if (ref_active(in) && in.ref_killed) f |= TF_REF_KILL;
  if (REF_ENABLED && in.ref_paired && (uint32_t)(now_ms - in.ref_ms) > (uint32_t)REF_TIMEOUT_MS) f |= TF_REF_LOST;
  if (s_auto_running) f |= TF_AUTO;
  if ((in.flags & CF_DESK) && !in.ref_heard) f |= TF_DESK;
  if (!out.motors_enabled) f |= TF_INHIBIT;
  // Tell the remote when READY is on but a proportional arm is not at rest, so it can
  // show a distinct "release the trigger" pattern instead of ordinary STANDBY.
  if ((in.flags & CF_READY) && (in.flags & CF_ARM_PROPORTIONAL) && in.servo[0] > ARM_NEUTRAL_MAX)
    f |= TF_WAIT_ARM;
  return f;
}

static RobotState evaluate(const ControlState &in, bool pairing, bool batt_cut,
                           uint32_t now_ms, OutputCommand &out) {
  const bool link_good = in.ever_valid && (uint32_t)(now_ms - in.last_valid_ms) <= FAILSAFE_MS;
  const bool kill_now = link_good && ((in.flags & CF_KILL) || (in.buttons & BTN_KILL));
  const bool ready = (in.flags & CF_READY) != 0;
  const bool arm_prop = (in.flags & CF_ARM_PROPORTIONAL) != 0;
  const bool neutral = drive_is_neutral(in.left, in.right) && (!arm_prop || in.servo[0] <= ARM_NEUTRAL_MAX);

  // The driver's READY button (raw, held) pressed again: acknowledges a hand-back after an override.
  const bool ready_btn = link_good && (in.buttons & BTN_READY) != 0;
  if (ready_btn && !s_ready_btn_prev && s_need_ack) s_ack_pressed = true;
  s_ready_btn_prev = ready_btn;

  if (REF_ENABLED) kill_latch_update(link_good, kill_now, ready, neutral);   // so KILL is seen by rules 4 and 5

  if (in.ref_heard) s_desk_auto = false;   // Ref beacon: desk-practice yields immediately
  if (ref_active(in) && in.ref_killed) { drop_modes(); blocked(out); return RS_REF_STOP; }
  if (pairing)                 { drop_modes(); blocked(out); return RS_PAIRING; }
  if (batt_cut)                { drop_modes(); blocked(out); return RS_LOWBATT_CUT; }

  // ---- ref override: the ref's stick / pot drive this robot
  if (REF_ENABLED && OVERRIDE_ENABLED) {
    if (in.ovr_count != s_ovr_seen) {
      s_ovr_seen = in.ovr_count;
      if ((in.ovr_flags & (OVR_DRIVE | OVR_ARM)) == 0) {
        end_override();                                           // RELEASE
      } else if (!s_ovr_active && (in.ovr_flags & OVR_START) && ref_active(in) && in.ref_on &&
                 !s_killed && !kill_now && drive_is_neutral(in.ovr_left, in.ovr_right)) {
        s_ovr_active = true;                                      // handover: first packets after TAKE, stick centred
        s_auto_armed = false;                                     // an override never falls back to autonomous
        s_live = false;
      }
    }
    if (s_ovr_active && (uint32_t)(now_ms - in.ovr_ms) > (uint32_t)OVR_TIMEOUT_MS) end_override();   // link dropped: stop
    if (s_ovr_active && !(ref_active(in) && in.ref_on)) end_override();                             // ALL OFF
    if (s_ovr_active) {
      if (kill_now || s_killed) { end_override(); blocked(out); return RS_KILLED; }                 // player KILL wins
      out.left  = (in.ovr_flags & OVR_DRIVE) ? in.ovr_left : 0;
      out.right = (in.ovr_flags & OVR_DRIVE) ? in.ovr_right : 0;
      out.servo[0] = (in.ovr_flags & OVR_ARM) ? in.ovr_arm : 0;
      out.servo[1] = out.servo[2] = 0;
      out.motors_enabled = true;                                // drive_update applies the usual slew
      out.parking = !(in.ovr_flags & OVR_ARM);
      s_live = false;
      return RS_OVERRIDE;
    }
  }

  // Desk-practice: CF_DESK and no Ref beacon yet. Local teleop uses the usual READY path.
  // Short stick press (BTN_R3) toggles local autonomous. A Ref beacon ends desk-practice at once.
  const bool desk_local = (in.flags & CF_DESK) && !in.ref_heard;
  const bool r3 = link_good && (in.buttons & BTN_R3) != 0;
  if (desk_local && r3 && !s_r3_prev && ready && neutral && !kill_now && !s_killed) {
    s_desk_auto = !s_desk_auto;
    if (s_desk_auto) { s_auto_running = false; }
  }
  s_r3_prev = r3;
  if (!desk_local) s_desk_auto = false;

  if (desk_local && s_desk_auto && AUTONOMOUS_ENABLED) {
    if (!in.ever_valid) { s_desk_auto = false; blocked(out); return RS_STANDBY; }
    if (!link_good)     { s_desk_auto = false; blocked(out); return RS_FAILSAFE; }
    if (kill_now || s_killed) { s_desk_auto = false; blocked(out); return RS_KILLED; }
    if (!s_auto_running) { auto_begin(); s_auto_running = true; s_auto_start = now_ms; }
    AutoState st;
    st.now_ms = now_ms;
    st.since_ms = (uint32_t)(now_ms - s_auto_start);
    st.vbat_mv = battery_mv();
    st.batt = battery_state();
    const AutoCommand c = auto_loop(st);
    out.left  = (int16_t)constrain((int32_t)c.left, -255, 255);
    out.right = (int16_t)constrain((int32_t)c.right, -255, 255);
    out.servo[0] = (uint8_t)constrain((int32_t)c.arm, 0, 180);
    out.servo[1] = out.servo[2] = 0;
    out.motors_enabled = true;
    out.parking = c.park_arm;
    s_live = false;
    return RS_AUTONOMOUS;
  }

  // ---- autonomous: only while the ref says RUN + AUTO and is heard
  // When a Ref is present this path is unchanged: autonomous still outranks remote.
  if (REF_ENABLED && AUTONOMOUS_ENABLED) {
    const bool fresh = ref_fresh(in, now_ms);
    if (fresh && !in.ref_auto) s_auto_armed = true;               // AUTO seen off: the next ON is "fresh"
    if (ref_active(in) && in.ref_on && in.ref_auto) {
      if (!s_auto_armed)                { blocked(out); return RS_STANDBY; }                        // waiting for a fresh AUTO ON
      if (!fresh)                       { s_auto_armed = false; blocked(out); return RS_STANDBY; }   // ref silent: leave AUTO
      if (kill_now || s_killed)         { s_auto_armed = false; blocked(out); return RS_KILLED; }    // player KILL wins
      if (!s_auto_running) { auto_begin(); s_auto_running = true; s_auto_start = now_ms; }
      AutoState st;
      st.now_ms = now_ms;
      st.since_ms = (uint32_t)(now_ms - s_auto_start);
      st.vbat_mv = battery_mv();
      st.batt = battery_state();
      const AutoCommand c = auto_loop(st);
      out.left  = (int16_t)constrain((int32_t)c.left, -255, 255);
      out.right = (int16_t)constrain((int32_t)c.right, -255, 255);
      out.servo[0] = (uint8_t)constrain((int32_t)c.arm, 0, 180);   // degrees
      out.servo[1] = out.servo[2] = 0;
      out.motors_enabled = true;                                // drive_update applies the usual slew
      out.parking = c.park_arm;
      s_live = false;                                           // handing back to the driver needs READY + neutral again
      return RS_AUTONOMOUS;
    }
  }

  if (!in.ever_valid)          { blocked(out); return RS_STANDBY; }
  if (!link_good)              { blocked(out); return RS_FAILSAFE; }

  // Link is good from here on.
  kill_latch_update(link_good, kill_now, ready, neutral);
  if (s_killed)                { blocked(out); return RS_KILLED; }
  if (ref_active(in) && !in.ref_on) { blocked(out); return RS_REF_STOP; }
  if (s_need_ack) {
    if (s_ack_pressed && ready) s_need_ack = false;             // the driver has taken the robot back
    else                        { blocked(out); return RS_STANDBY; }
  }
  if (!ready)                  { blocked(out); return RS_STANDBY; }

  if (!s_live) {
    if (!neutral) {                     // READY but sticks not centred: wait, stay off
      blocked(out);
      return RS_STANDBY;
    }
    s_live = true;
  }

  out.left = in.left;
  out.right = in.right;
  out.servo[0] = in.servo[0];
  out.servo[1] = in.servo[1];
  out.servo[2] = in.servo[2];
  out.motors_enabled = true;
  out.parking = false;
  return RS_LIVE;
}

RobotState safety_update(const ControlState &in, bool pairing, bool batt_cut,
                         uint32_t now_ms, OutputCommand &out) {
  const RobotState st = evaluate(in, pairing, batt_cut, now_ms, out);
  if (st != RS_AUTONOMOUS && s_auto_running) { auto_end(); s_auto_running = false; }   // however it ended
  return st;
}
