import { defineConfig } from "vite";
import { cpSync, existsSync, readFileSync, statSync } from "node:fs";
import { extname, resolve } from "node:path";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

function serveLessons() {
  const root = resolve("lessons");
  const handler = (req: { url?: string }, res: { setHeader: (k: string, v: string) => void; end: (b: string | Buffer) => void }, next: () => void) => {
    const url = (req.url ?? "/").split("?")[0] ?? "/";
    const rel = url === "/" ? "index.html" : url.replace(/^\//, "");
    const file = resolve(root, rel);
    if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
      next();
      return;
    }
    res.setHeader("Content-Type", MIME[extname(file)] ?? "application/octet-stream");
    res.end(readFileSync(file));
  };
  return {
    name: "serve-lessons",
    configureServer(server: { middlewares: { use: (path: string, fn: typeof handler) => void } }) {
      server.middlewares.use("/lessons", handler);
    },
    configurePreviewServer(server: { middlewares: { use: (path: string, fn: typeof handler) => void } }) {
      server.middlewares.use("/lessons", handler);
    },
    closeBundle() {
      if (existsSync(root)) cpSync(root, resolve("dist/lessons"), { recursive: true });
      if (existsSync(resolve("flasher"))) cpSync(resolve("flasher"), resolve("dist/flasher"), { recursive: true });
    },
  };
}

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
  plugins: [serveLessons()],
});
