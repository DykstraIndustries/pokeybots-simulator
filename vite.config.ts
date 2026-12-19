import { defineConfig } from "vite";

export default defineConfig({
  // Relative asset URLs so the same build works on a subpath, static host, or iframe.
  base: "./",
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 4173,
  },
  build: {
    target: "es2022",
    sourcemap: true,
  },
});
