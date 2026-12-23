#!/usr/bin/env node
/**
 * Inline the Vite dist/ output into one HTML file that can be opened
 * directly from disk (file://) with no local server.
 */
import { readdirSync, readFileSync, writeFileSync, existsSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(root, "dist");
const indexPath = resolve(dist, "index.html");

if (!existsSync(indexPath)) {
  console.error("dist/index.html is missing. Run npm run build first.");
  process.exit(1);
}

function assetPath(href) {
  return resolve(dist, href.replace(/^\.\//, ""));
}

function inlineSafe(text, closer) {
  return text.replaceAll(closer, `<\\/${closer.slice(2)}`);
}

let html = readFileSync(indexPath, "utf8");

html = html.replace(
  /<link rel="icon" href="\.\/favicon\.svg" type="image\/svg\+xml"\s*\/>/,
  () => {
    const svg = readFileSync(resolve(dist, "favicon.svg"));
    return `<link rel="icon" href="data:image/svg+xml;base64,${svg.toString("base64")}" type="image/svg+xml" />`;
  },
);

html = html.replace(
  /<link rel="stylesheet"[^>]*href="(\.\/assets\/[^"]+\.css)"[^>]*>/,
  (_match, href) => {
    const css = readFileSync(assetPath(href), "utf8");
    return `<style>\n${inlineSafe(css, "</style>")}\n</style>`;
  },
);

html = html.replace(
  /<script type="module"[^>]*src="(\.\/assets\/[^"]+\.js)"[^>]*><\/script>/,
  (_match, href) => {
    let js = readFileSync(assetPath(href), "utf8");
    js = js.replace(/\n?\/\/# sourceMappingURL=.*$/m, "");
    return `<script type="module">\n${inlineSafe(js, "</script>")}\n</script>`;
  },
);

const lessonsDir = resolve(root, "lessons");
const embedded = {};
if (existsSync(lessonsDir)) {
  for (const name of readdirSync(lessonsDir)) {
    const file = resolve(lessonsDir, name);
    if (statSync(file).isFile()) embedded[name] = readFileSync(file, "utf8");
  }
}
html = html.replace(
  "</body>",
  `<script>window.__POKEYBOTS_LESSONS__ = ${JSON.stringify(embedded).replace(/</g, "\\u003c")};</script>\n</body>`,
);

if (html.includes("./assets/") || html.includes("./favicon.svg")) {
  console.error("Standalone build still references external assets.");
  process.exit(1);
}

const outArg = process.argv[2];
const outPath = resolve(outArg ?? resolve(dist, "pokeybots-simulator-standalone.html"));
writeFileSync(outPath, html);
console.log(`Wrote ${outPath} (${Buffer.byteLength(html)} bytes)`);
