import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  base: "./",
  root: resolve("proto3d"),
  publicDir: false,
  build: {
    target: "es2022",
    outDir: resolve("dist-proto3d"),
    emptyOutDir: true,
    sourcemap: false,
  },
  server: {
    host: true,
    port: 5174,
  },
  preview: {
    host: true,
    port: 4174,
  },
});
