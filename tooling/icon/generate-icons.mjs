/**
 * Writes every app icon into apps/web/public/icons from the construction in fdash-icon.mjs.
 * Run `pnpm icons` after changing it and commit the result. PNGs are rendered by Playwright's Chromium.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { iconSvg } from "./fdash-icon.mjs";

const OUT = join(import.meta.dirname, "../../apps/web/public/icons");

const SVGS = {
  "icon.svg": iconSvg("any", "rounded"),
  "favicon.svg": iconSvg("favicon", "rounded"),
};
const PNGS = [
  ["icon-192.png", 192, iconSvg("any", "rounded")],
  ["icon-512.png", 512, iconSvg("any", "rounded")],
  ["icon-maskable-192.png", 192, iconSvg("maskable", "square")],
  ["icon-maskable-512.png", 512, iconSvg("maskable", "square")],
  ["icon-monochrome-512.png", 512, iconSvg("maskable", "mono")],
  ["apple-touch-icon.png", 180, iconSvg("apple", "square")],
  ["favicon-32.png", 32, iconSvg("favicon", "rounded")],
];

await mkdir(OUT, { recursive: true });
for (const [name, svg] of Object.entries(SVGS)) await writeFile(join(OUT, name), `${svg}\n`);
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const [name, size, svg] of PNGS) {
    await page.setViewportSize({ width: size, height: size });
    const src = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
    await page.setContent(
      `<body style="margin:0"><img src="${src}" width="${size}" height="${size}"></body>`,
    );
    await page.locator("img").screenshot({ path: join(OUT, name), omitBackground: true });
  }
} finally {
  await browser.close();
}
console.log(`icons written to ${OUT}`);
