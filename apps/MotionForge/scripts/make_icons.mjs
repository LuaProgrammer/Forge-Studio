// Draws brand/logo.svg into the PNG icons (public/icons): the PWA's, the maskable one and the window / .exe icon.
// Run after changing the logo: npm run icons   (CHROME=/path/to/chrome when it isn't /usr/bin/google-chrome)
import puppeteer from 'puppeteer-core';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND } from './apply_brand.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const logo = 'data:image/svg+xml,' + encodeURIComponent(readFileSync(join(root, 'brand', BRAND.logo), 'utf8'));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();

/** `pad`: share of the icon left around the logo; `fill`: background behind it (maskable and Apple icons are opaque). */
async function png(name, size, pad = 0, fill = '') {
  const url = await page.evaluate(async (src, size, pad, fill) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: size, height: size }), x = c.getContext('2d');
    if (fill) { x.fillStyle = fill; x.fillRect(0, 0, size, size); }
    const m = size * pad;
    x.drawImage(img, m, m, size - 2 * m, size - 2 * m);
    return c.toDataURL('image/png');
  }, logo, size, pad, fill);
  writeFileSync(join(root, 'public/icons', name), Buffer.from(url.split(',')[1], 'base64'));
  console.log(`public/icons/${name}`);
}

await png('icon-192.png', 192);
await png('icon-512.png', 512);
await png('maskable-512.png', 512, 0.1, BRAND.accentColor);
await png('apple-touch-icon.png', 180, 0, BRAND.accentColor);
await browser.close();
