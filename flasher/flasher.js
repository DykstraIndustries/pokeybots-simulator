import { ESPLoader, Transport } from "./vendor/esptool-bundle.js";

const logEl = document.getElementById("log");
const targetEl = document.getElementById("target");
const robotCal = document.getElementById("robot-cal");
const ctrlCal = document.getElementById("ctrl-cal");

function log(line) {
  logEl.textContent += line + "\n";
  logEl.scrollTop = logEl.scrollHeight;
}

function targetKind() {
  const t = targetEl.value;
  if (t.startsWith("robot")) return "robot";
  if (t.startsWith("controller")) return "controller";
  return "ref";
}

function refreshCalUi() {
  const kind = targetKind();
  robotCal.classList.toggle("hidden", kind !== "robot");
  ctrlCal.classList.toggle("hidden", kind !== "controller");
}
targetEl.addEventListener("change", refreshCalUi);
refreshCalUi();

function toBinString(buf) {
  const u8 = new Uint8Array(buf);
  let s = "";
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    s += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  }
  return s;
}

async function loadBin(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error("missing " + path);
  return toBinString(await res.arrayBuffer());
}

document.getElementById("flash").addEventListener("click", async () => {
  if (!navigator.serial) {
    log("WebSerial needs Chrome or Edge.");
    return;
  }
  // Folder names match flasher/firmware/: robot-r2, robot-r1, robot-rev-e2, robot-rev-e, ...
  const folder = targetEl.value;
  const erase = document.getElementById("erase").checked;
  let transport;
  try {
    log("Loading " + folder + " ...");
    const fileArray = [
      { data: await loadBin("./firmware/" + folder + "/bootloader.bin"), address: 0x0 },
      { data: await loadBin("./firmware/" + folder + "/partitions.bin"), address: 0x8000 },
      { data: await loadBin("./firmware/" + folder + "/boot_app0.bin"), address: 0xe000 },
      { data: await loadBin("./firmware/" + folder + "/app.bin"), address: 0x10000 },
    ];
    const port = await navigator.serial.requestPort();
    transport = new Transport(port, true);
    const esploader = new ESPLoader({
      transport,
      baudrate: 115200,
      terminal: {
        clean() { logEl.textContent = ""; },
        writeLine(data) { log(data); },
        write(data) { logEl.textContent += data; },
      },
    });
    log("Connecting...");
    await esploader.main();
    log(erase ? "Erasing flash, including NVS..." : "Writing firmware; NVS is kept.");
    await esploader.writeFlash({
      fileArray,
      flashSize: "keep",
      flashMode: "keep",
      flashFreq: "keep",
      eraseAll: erase,
      compress: true,
      reportProgress(fileIndex, written, total) {
        if (written === total) log("Wrote part " + (fileIndex + 1) + " / " + fileArray.length);
      },
    });
    await esploader.after("hard_reset");
    log("Flash complete. Unplug servos if they were connected. Then use Configure.");
  } catch (err) {
    log("Flash error: " + (err && err.message ? err.message : err));
  } finally {
    try { if (transport) await transport.disconnect(); } catch (_) {}
  }
});

let cfgPort = null;
let cfgReader = null;
let cfgBuf = "";

async function cfgConnect() {
  if (cfgPort) return;
  cfgPort = await navigator.serial.requestPort();
  await cfgPort.open({ baudRate: 115200 });
  cfgReader = cfgPort.readable.getReader();
  readLoop();
  log("Serial connected for configure.");
}

async function readLoop() {
  const dec = new TextDecoder();
  try {
    while (cfgPort && cfgReader) {
      const { value, done } = await cfgReader.read();
      if (done) break;
      cfgBuf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = cfgBuf.indexOf("\n")) >= 0) {
        const line = cfgBuf.slice(0, idx).replace(/\r$/, "");
        cfgBuf = cfgBuf.slice(idx + 1);
        if (line) log(line);
        parseCfg(line);
      }
    }
  } catch (_) {}
}

function parseCfg(line) {
  if (line.startsWith("@CFG INFO")) {
    const id = /id=(\d+)/.exec(line);
    const ch = /ch=(\d+)/.exec(line);
    if (id) document.getElementById("rid").value = id[1];
    if (ch) document.getElementById("ch").value = ch[1];
  }
  if (line.startsWith("@CFG CAL")) {
    const grab = (k) => {
      const m = new RegExp(k + "=(-?\\d+)").exec(line);
      return m ? m[1] : null;
    };
    const set = (id, k) => { const v = grab(k); if (v !== null && document.getElementById(id)) document.getElementById(id).value = v; };
    const chk = (id, k) => { const v = grab(k); if (v !== null && document.getElementById(id)) document.getElementById(id).checked = v !== "0"; };
    chk("ainv", "ainv"); chk("binv", "binv");
    ["afmn","armn","bfmn","brmn","s1z","s1f","s1p","s2z","s2f","s2p","s3z","s3f","s3p","vdiv","potmin","potmax"].forEach((k) => set(k, k));
  }
}

async function cfgSend(line) {
  if (!cfgPort) await cfgConnect();
  const writer = cfgPort.writable.getWriter();
  await writer.write(new TextEncoder().encode(line + "\n"));
  writer.releaseLock();
  log("> " + line);
}

document.getElementById("connect-cfg").addEventListener("click", () => cfgConnect().catch((e) => log(String(e))));

document.getElementById("read-cfg").addEventListener("click", async () => {
  try {
    await cfgSend("@CFG INFO");
    await cfgSend("@CFG CAL GET");
  } catch (e) { log(String(e)); }
});

document.getElementById("write-cfg").addEventListener("click", async () => {
  try {
    const kind = targetKind();
    if (kind !== "ref") {
      await cfgSend("@CFG SET id " + document.getElementById("rid").value);
    }
    await cfgSend("@CFG SET ch " + document.getElementById("ch").value);
    if (kind === "robot") {
      const keys = ["ainv","binv","afmn","armn","bfmn","brmn","s1z","s1f","s1p","s2z","s2f","s2p","s3z","s3f","s3p","vdiv"];
      for (const k of keys) {
        const el = document.getElementById(k);
        const v = el.type === "checkbox" ? (el.checked ? 1 : 0) : el.value;
        await cfgSend("@CFG CAL SET " + k + " " + v);
      }
      await cfgSend("@CFG CAL SAVE");
    } else if (kind === "controller") {
      await cfgSend("@CFG CAL SET potmin " + document.getElementById("potmin").value);
      await cfgSend("@CFG CAL SET potmax " + document.getElementById("potmax").value);
      await cfgSend("@CFG CAL SAVE");
    }
    log("Saved. Reset the board if you changed the Wi-Fi channel.");
  } catch (e) { log(String(e)); }
});
