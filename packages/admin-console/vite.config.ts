// SYS-platform-beta/console-react-port (owner s416): the admin console's page, React + TS + Vite like the web client.
// `vite build` writes dist/, which the console server (packages/engine/src/admin/console.ts) serves under its strict CSP
// (script-src 'self', style-src 'self': no inline script or <style>; React's style props go through the CSSOM, which the
// CSP allows). A release carries dist/ (scripts/export-release.sh), so a sysop's machine never builds it.
//
// `pnpm --filter @lazarus/admin-console dev` (port 3550) proxies everything but the page to a running console on 3600
// (ADMIN_CONSOLE_URL to change it). Sign in on the console first (its /login link): the cookie is per host, not per port,
// so this page sends it too. The proxy sets Origin to the console's own, which its cross-site check requires.
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const target = process.env.ADMIN_CONSOLE_URL ?? "http://127.0.0.1:3600";
const proxied = ["/api", "/guide", "/pwa", "/login", "/sw.js", "/manifest.webmanifest", "/pair"];

export default defineConfig({
  plugins: [react()],
  base: "/",
  build: { outDir: "dist", emptyOutDir: true, assetsDir: "assets", sourcemap: false },
  server: {
    host: "127.0.0.1",
    proxy: Object.fromEntries(proxied.map((p) => [p, {
      target,
      changeOrigin: true,
      configure: (proxy) => {
        proxy.on("proxyReq", (req) => { if (req.getHeader("origin")) req.setHeader("origin", target); });
      },
    }])),
  },
  // css.include: the ironbound theme tokens (@lazarus/themes ironbound.css) are read as text (?raw) for the preview effect's colours; vitest blanks CSS otherwise
  test: { reporters: ["default", ...(process.env.VERIFY_TIMES_DIR ? ["../../scripts/verify-times-vitest.mjs"] : [])], include: ["src/**/*.test.ts", "src/**/*.test.tsx"], css: { include: [/ironbound\.css/] } },
});
