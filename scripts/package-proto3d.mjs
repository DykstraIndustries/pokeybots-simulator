#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(process.argv[2] ?? "/opt/cursor/artifacts");
const dist = resolve(root, "dist-proto3d");

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run("npm", ["run", "build:proto3d"]);
mkdirSync(outDir, { recursive: true });

const zipPath = resolve(outDir, "pokeybots-3d-prototype-web.zip");
rmSync(zipPath, { force: true });
{
  const result = spawnSync("zip", ["-r", "-q", zipPath, "."], { cwd: dist, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const htmlPath = resolve(dist, "index.html");
let html = readFileSync(htmlPath, "utf8");
const assets = resolve(dist, "assets");
for (const name of readdirSync(assets)) {
  const file = resolve(assets, name);
  const text = readFileSync(file, "utf8");
  if (name.endsWith(".css")) {
    html = html.replace(new RegExp(`<link[^>]+href="\\./assets/${name}"[^>]*>`), () => `<style>${text}</style>`);
  } else if (name.endsWith(".js")) {
    const safe = text.replaceAll("</script>", "<\\/script>");
    html = html.replace(
      new RegExp(`<script[^>]+src="\\./assets/${name}"[^>]*></script>`),
      () => `<script type="module">${safe}</script>`,
    );
    const gz = gzipSync(text);
    writeFileSync(resolve(outDir, "pokeybots-3d-prototype-js-gzip-bytes.txt"), `${gz.length}\n`);
    console.log(`Prototype JS ${text.length} bytes, gzip ${gz.length} bytes`);
  }
}
const standalone = resolve(outDir, "pokeybots-3d-prototype-standalone.html");
writeFileSync(standalone, html);
console.log(`Wrote ${standalone}`);
console.log(`Wrote ${zipPath}`);
if (!existsSync(standalone)) process.exit(1);
