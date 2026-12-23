#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const constants = readFileSync(resolve(root, "src/sim/constants.ts"), "utf8");
const park = Number(constants.match(/park:\s*(\d+)/)?.[1] ?? 1000);
const full = Number(constants.match(/full:\s*(\d+)/)?.[1] ?? 2000);
writeFileSync(
  resolve(root, "lessons/s1-pulse.js"),
  `/** Generated from src/sim/constants.ts S1_PULSE_US. */\nwindow.S1_PULSE_US = { park: ${park}, full: ${full} };\n`,
);
for (const name of ["l4-servo-pulse.html", "l5-trigger-proportion.html"]) {
  const file = resolve(root, "lessons", name);
  const html = readFileSync(file, "utf8").replace(
    /window\.S1_PULSE_US = \{ park: \d+, full: \d+ \};/,
    `window.S1_PULSE_US = { park: ${park}, full: ${full} };`,
  );
  writeFileSync(file, html);
}
console.log(`Synced lesson S1 pulse endpoints ${park}..${full} µs`);
