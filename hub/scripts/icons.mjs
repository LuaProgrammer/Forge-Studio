// Draws hub/brand/logo.svg into app.ico and a PNG: CHROME=/path/to/chrome npm run icons
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';


const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const art = (file) => 'data:image/svg+xml,' + encodeURIComponent(readFileSync(join(root, 'brand', file), 'utf8'));
const logo = art('logo.svg'), puppeteer = createRequire(join(root, '../apps/MotionForge/package.json'))('puppeteer-core');
const browser = await (puppeteer.default ?? puppeteer).launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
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

save('brand/icon-512.png', await draw(logo, 512));
save('brand/app.ico', await ico(logo));
await browser.close();
