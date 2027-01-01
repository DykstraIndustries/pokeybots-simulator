#!/usr/bin/env python3
"""pair_usb.py - pair a robot with a remote or a ref box over USB, through this computer.

Both boards are plugged into this computer (two USB cables). The script asks each board for its
MAC (and the ref for its key), then tells each board the other's MAC; the boards store it in
NVS. No radio, no pairing window, and the robot holds its outputs off while it is being paired.

  tools/pair_usb.py ROBOT_PORT OTHER_PORT [--newkey] [--dry-run]

  ROBOT_PORT  serial port of the robot (e.g. /dev/ttyACM0 or COM5)
  OTHER_PORT  serial port of the controller (role controller or remote) or the ref box
  --newkey    ref only: make the ref generate a fresh random key, and give it to the robot
  --dry-run   read both boards and print what would be done; write nothing

Needs pyserial:  pip install pyserial
Untested on hardware. Opens the ports with DTR/RTS low so the ESP32-C3 USB-Serial-JTAG does not reset.
"""
import argparse
import re
import sys
import time

try:
    import serial
except ImportError:
    sys.exit("pyserial is needed: pip install pyserial")

INFO_RE = re.compile(r"@PAIR INFO role=(\w+) id=(\d+) mac=((?:[0-9a-f]{2}:){5}[0-9a-f]{2}) key=(\S+)")


def open_port(name):
    s = serial.Serial()
    s.port = name
    s.baudrate = 115200
    s.timeout = 0.2
    s.dtr = False      # set before open() so opening does not toggle the reset lines
    s.rts = False
    s.open()
    return s


def ask(port, line, expect, tries=3, wait=1.5):
    """Send one @PAIR line and return the first reply line starting with `expect` (an @PAIR ERR
    reply raises). Other lines (the debug log) are ignored."""
    for _ in range(tries):
        port.reset_input_buffer()
        port.write((line + "\n").encode())
        end = time.time() + wait
        while time.time() < end:
            raw = port.readline().decode(errors="replace").strip()
            if raw.startswith("@PAIR ERR"):
                raise RuntimeError("%s: %s" % (line, raw))
            if raw.startswith(expect):
                return raw
    raise RuntimeError("no answer to %r on %s (is this firmware built with USB_PAIR_ENABLED?)" % (line, port.port))


def info(port):
    m = INFO_RE.match(ask(port, "@PAIR INFO", "@PAIR INFO"))
    if not m:
        raise RuntimeError("could not parse the INFO reply from %s" % port.port)
    role, ident, mac, key = m.group(1), int(m.group(2)), m.group(3), m.group(4)
    return {"role": role, "id": ident, "mac": mac, "key": None if key == "-" else key}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("robot_port")
    ap.add_argument("other_port")
    ap.add_argument("--newkey", action="store_true", help="ref only: generate a new key")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()

    print("=" * 72)
    print("  USB PAIRING.")
    print("  On Rev 1.0c with SW1 OFF, Option A keeps the motors and servos off")
    print("  when the robot is running on USB. Older carriers can still power the")
    print("  servos and DRV8833 from laptop USB, so unplug servos on those boards.")
    print("  The firmware holds the outputs off while pairing.")
    print("=" * 72)

    ports = []
    try:
        rp = open_port(a.robot_port); ports.append(rp)
        op = open_port(a.other_port); ports.append(op)
        robot, other = info(rp), info(op)
        print("%s: %s id=%d mac=%s" % (a.robot_port, robot["role"], robot["id"], robot["mac"]))
        print("%s: %s id=%d mac=%s" % (a.other_port, other["role"], other["id"], other["mac"]))

        if robot["role"] != "robot":
            sys.exit("First port is a %s, not a robot. Order: ROBOT_PORT OTHER_PORT." % robot["role"])
        if other["role"] not in ("remote", "controller", "ref"):
            sys.exit("Second port must be a controller or a ref box, not a %s." % other["role"])
        if other["role"] in ("remote", "controller") and other["id"] != robot["id"]:
            sys.exit("ROBOT_ID mismatch: robot is %d, controller is %d. Set both ids with the flasher or @CFG." % (robot["id"], other["id"]))
        if a.newkey and other["role"] != "ref":
            sys.exit("--newkey only applies when pairing with a ref.")

        if a.dry_run:
            print("dry run: would store each board's MAC in the other. Nothing written.")
            return

        if other["role"] in ("remote", "controller"):
            ask(rp, "@PAIR SET remote %d %s" % (robot["id"], other["mac"]), "@PAIR OK")
            ask(op, "@PAIR SET robot %d %s" % (robot["id"], robot["mac"]), "@PAIR OK")
            print("Paired robot %d with the controller." % robot["id"])
        else:
            key = other["key"]
            if a.newkey:
                key = ask(op, "@PAIR NEWKEY", "@PAIR KEY").split()[-1]
                print("new ref key generated")
            if key is None:
                sys.exit("the ref did not report a key")
            ask(rp, "@PAIR SET ref 0 %s %s" % (other["mac"], key), "@PAIR OK")
            ask(op, "@PAIR SET robot %d %s" % (robot["id"], robot["mac"]), "@PAIR OK")
            print("Paired robot %d with the ref. Repeat for each robot; use --newkey only on the first." % robot["id"])
            print("A robot made with a different key needs the same key: run it WITHOUT --newkey.")
    except (RuntimeError, serial.SerialException) as e:
        sys.exit("ERROR: %s" % e)
    finally:
        for p in ports:
            p.close()


if __name__ == "__main__":
    main()
