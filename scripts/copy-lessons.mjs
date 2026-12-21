#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = resolve(root, "lessons");
const dest = resolve(root, "dist", "lessons");

if (!existsSync(src)) {
  console.error("lessons/ is missing.");
  process.exit(1);
}
mkdirSync(resolve(root, "dist"), { recursive: true });
cpSync(src, dest, { recursive: true });
console.log(`Copied lessons to ${dest}`);
