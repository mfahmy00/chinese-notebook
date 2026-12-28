// Draws the app icons: the character 字 in a practice-book square. Run once, and again only if the design changes.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { chromium } from "playwright";

const cssPath = createRequire(import.meta.url).resolve("@fontsource/lxgw-wenkai-tc/700.css");
const css = readFileSync(cssPath, "utf8").replace(/url\(\.\/(files\/[^)]+\.woff2)\)/g, (_, file: string) =>
  `url(data:font/woff2;base64,${readFileSync(join(dirname(cssPath), file)).toString("base64")})`);

const browser = await chromium.launch();
const page = await browser.newPage();
// iPhones round the corners themselves, so the blue runs to the edges. Android may crop to a circle, so "maskable" is drawn smaller.
for (const [name, size, scale] of [["apple-touch-icon", 180, 1], ["icon-192", 192, 1], ["icon-512", 512, 1], ["maskable-512", 512, 0.78]] as const) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>${css}
    body { margin: 0; width: ${size}px; height: ${size}px; background: #1b56c4; display: grid; place-items: center; }
    div { --s: ${size * 0.76 * scale}px; width: var(--s); height: var(--s); box-sizing: border-box; background: #fff; display: grid; place-items: center;
      font: 700 calc(var(--s) * .84)/1 "LXGW WenKai TC"; color: #10203f; position: relative; border-radius: ${size * 0.03}px; }
    div::before, div::after { content: ""; position: absolute; border: 0 dashed #94b8f0; }
    div::before { left: 0; right: 0; top: 50%; border-top-width: ${Math.max(1, size / 110)}px; }
    div::after { top: 0; bottom: 0; left: 50%; border-left-width: ${Math.max(1, size / 110)}px; }
    span { position: relative; z-index: 1; }
  </style><div><span>字</span></div>`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: new URL(`../public/icons/${name}.png`, import.meta.url).pathname });
}
await browser.close();
