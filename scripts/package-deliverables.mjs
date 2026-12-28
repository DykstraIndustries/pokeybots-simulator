#!/usr/bin/env node
/**
 * Build the static site and write the Drive / Odoo deliverables.
 * Usage: node scripts/package-deliverables.mjs [outputDir]
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(process.argv[2] ?? "/cursor/stores/self");
const dist = resolve(root, "dist");

function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run("npm", ["run", "build"]);
if (existsSync(resolve(root, "flasher"))) {
  cpSync(resolve(root, "flasher"), resolve(dist, "flasher"), { recursive: true });
}
mkdirSync(outDir, { recursive: true });

const zipPath = resolve(outDir, "pokeybots-simulator-web.zip");
rmSync(zipPath, { force: true });
// Zip the contents of dist/ so index.html sits at the archive root.
run("zip", ["-r", "-q", zipPath, "."], dist);

const standalonePath = resolve(outDir, "pokeybots-simulator-standalone.html");
run("node", ["./scripts/build-standalone.mjs", standalonePath]);

const lessonsSrc = resolve(root, "lessons");
const lessonsOut = resolve(outDir, "lessons");
if (existsSync(lessonsSrc)) {
  cpSync(lessonsSrc, lessonsOut, { recursive: true });
}

const readmeSrc = resolve(root, "EMBED_README.md");
if (existsSync(readmeSrc)) {
  cpSync(readmeSrc, resolve(outDir, "EMBED_README.md"));
}

console.log(`Packaged deliverables in ${outDir}`);
