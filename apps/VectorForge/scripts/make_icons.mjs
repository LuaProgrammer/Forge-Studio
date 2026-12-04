// Draws the brand's SVG icons into every raster size the app ships: the PWA icons, the maskable and Apple ones
// (full bleed: the platform cuts the shape), the project-file icon, and Windows .ico files of the app and file icons.
// Run after changing the artwork in brand/: npm run icons   (CHROME=/path/to/chrome when it isn't /usr/bin/google-chrome)
import puppeteer from 'puppeteer-core';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND } from './apply_brand.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const art = (file) => 'data:image/svg+xml,' + encodeURIComponent(readFileSync(join(root, 'brand', file), 'utf8'));
const logo = art(BRAND.logo), maskable = art(BRAND.maskable), fileIcon = art(BRAND.fileIcon);
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();

async function draw(src, size) {
  const url = await page.evaluate(async (src, size) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: size, height: size }), x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, size, size);
    return c.toDataURL('image/png');
  }, src, size);
  return Buffer.from(url.split(',')[1], 'base64');
}
function save(path, data) { writeFileSync(join(root, path), data); console.log(path); }

/** A .ico holding one PNG per size (Windows Vista and later read these). */
async function ico(src, sizes = [16, 24, 32, 48, 64, 128, 256]) {
  const pngs = [];
  for (const s of sizes) pngs.push(await draw(src, s));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let at = head.length;
  sizes.forEach((s, i) => {
    const o = 6 + 16 * i;
    head.writeUInt8(s % 256, o); head.writeUInt8(s % 256, o + 1);
    head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(pngs[i].length, o + 8); head.writeUInt32LE(at, o + 12);
    at += pngs[i].length;
  });
  return Buffer.concat([head, ...pngs]);
}

for (const s of [192, 512]) save(`public/icons/icon-${s}.png`, await draw(logo, s));
save('public/icons/maskable-512.png', await draw(maskable, 512));
save('public/icons/apple-touch-icon.png', await draw(maskable, 180));
save('public/icons/file-256.png', await draw(fileIcon, 256));
save('public/icons/favicon-32.png', await draw(logo, 32));
save('brand/app.ico', await ico(logo));
const fileIco = await ico(fileIcon);
save('brand/file.ico', fileIco);
save('public/icons/file.ico', fileIco);
await browser.close();
