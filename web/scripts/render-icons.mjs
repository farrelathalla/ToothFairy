/**
 * Renders the PWA / favicon PNGs from the ToothFairy mark in components/brand/logoPaths.js.
 *
 *   node scripts/render-icons.mjs
 *
 * Uses Playwright's headless Chromium (already a dev dependency) as the SVG rasteriser.
 * "any" icons are the white tooth on a blue rounded tile with a transparent margin; maskable
 * and Apple icons fill the whole canvas, the tooth kept inside the maskable safe zone.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { chromium } from "@playwright/test";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const src = readFileSync(path.join(root, "components/brand/logoPaths.js"), "utf8");
const BLUE = /export const BRAND_BLUE = "([^"]+)"/.exec(src)[1];
const TOOTH = /export const TOOTH =([\s\S]*?);/
  .exec(src)[1]
  .match(/"([^"]*)"/g)
  .map((part) => part.slice(1, -1))
  .join("");

/** The tooth is drawn in the 512 × 512 icon space; a full-bleed tile gets a smaller tooth. */
function svg({ bleed }) {
  const S = 512;
  const tooth = bleed
    ? `<g transform="translate(256 256) scale(0.875) translate(-256 -256)"><path d="${TOOTH}" fill="#fff"/></g>`
    : `<path d="${TOOTH}" fill="#fff"/>`;
  const tile = bleed
    ? `<rect width="${S}" height="${S}" rx="110" fill="${BLUE}"/>`
    : `<rect x="30" y="30" width="452" height="452" rx="110" fill="${BLUE}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" width="100%" height="100%">
    ${tile}
    ${tooth}
  </svg>`;
}

const OUT = [
  ["public/icons/icon-192.png", 192, { bleed: false }],
  ["public/icons/icon-512.png", 512, { bleed: false }],
  ["public/icons/maskable-192.png", 192, { bleed: true }],
  ["public/icons/maskable-512.png", 512, { bleed: true }],
  ["public/icons/apple-touch-icon.png", 180, { bleed: true }],
  ["public/favicon-32.png", 32, { bleed: false }],
];

// PW_CHANNEL=msedge (or chrome) uses an installed browser instead of Playwright's own download.
const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
const page = await browser.newPage();
for (const [file, size, opts] of OUT) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<html><body style="margin:0;background:transparent">${svg(opts)}</body></html>`
  );
  const png = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  writeFileSync(path.join(root, file), png);
  console.log("wrote", file);
}
await browser.close();
