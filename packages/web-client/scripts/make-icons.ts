/**
 * Renders public/icon.svg to the PNGs the web app manifest and iOS need (Playwright's Chromium:
 * no image tooling is assumed on the machine). Run from packages/web-client: `npx tsx scripts/make-icons.ts`.
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const pub = path.resolve(import.meta.dirname, "../public");
const svg = fs.readFileSync(path.join(pub, "icon.svg"), "utf8");
const SIZES: [string, number][] = [["icon-192.png", 192], ["icon-512.png", 512], ["apple-touch-icon.png", 180]];

const browser = await chromium.launch();
for (const [file, size] of SIZES) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  await page.screenshot({ path: path.join(pub, file) });
  await page.close();
}
await browser.close();
