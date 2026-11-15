// Headless smoke test: node tests/smoke.mjs [url]  (needs a Chrome/Chromium binary; CHROME=/path)
import puppeteer from 'puppeteer-core';
const url = process.argv[2] ?? 'http://localhost:4173/';
const out = new URL('./__screens__/', import.meta.url).pathname;
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--window-size=1400,900'] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 900, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
await page.goto(url, { waitUntil: 'networkidle0' });
await new Promise((r) => setTimeout(r, 500));
await page.screenshot({ path: out + '01-start.png' });

const canvas = await page.$('canvas.vf-canvas');
const box = await canvas.boundingBox();
const at = (x, y) => [box.x + x, box.y + y];
const drag = async (x0, y0, x1, y1, mods = []) => {
  for (const m of mods) await page.keyboard.down(m);
  await page.mouse.move(...at(x0, y0)); await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(...at(x0 + ((x1 - x0) * i) / 8, y0 + ((y1 - y0) * i) / 8));
  await page.mouse.up();
  for (const m of mods) await page.keyboard.up(m);
};
const key = async (k, mods = []) => { for (const m of mods) await page.keyboard.down(m); await page.keyboard.press(k); for (const m of mods) await page.keyboard.up(m); };
const state = () => page.evaluate(() => { const a = window.vectorforge; return { sel: a.store.selection.map((id) => a.store.get(id).type), tool: a.editor.tool.id, count: Object.keys(a.store.doc.nodes).length }; });

// New empty doc so we test from scratch
await page.evaluate(() => { const a = window.vectorforge; a.store.load({ ...a.store.doc, nodes: { L: { ...Object.values(a.store.doc.nodes).find((n) => n.type === 'layer'), id: 'L', children: [] } }, root: ['L'] }); });
await new Promise((r) => setTimeout(r, 300));
await key('r'); await drag(300, 250, 500, 420);
await key('o'); await drag(420, 330, 620, 520);
console.log('after shapes', await state());
await key('a', ['Control']);
await key('Equal', ['Control']); // union
console.log('after union', await state());
await page.screenshot({ path: out + '02-union.png' });
// Rotate via corner zone with shift
await key('x'); console.log('builder', await state());
await key('Escape');
await key('b', ['Control', 'Shift']); console.log('after bake', await state());
await key('a'); // direct tool
await page.screenshot({ path: out + '03-direct.png' });
await key('Escape');
// Pen
await key('p');
await page.mouse.click(...at(800, 200)); await drag(900, 150, 960, 220); await page.mouse.click(...at(850, 320)); await page.mouse.click(...at(800, 200));
console.log('after pen', await state());
// Radial
await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
await key('g'); console.log('after radial', await state());
await page.screenshot({ path: out + '04-radial.png' });
// Text
await key('t'); await page.mouse.click(...at(250, 650)); await page.keyboard.type('HUD Label'); await page.keyboard.press('Escape');
console.log('after text', await state());
// Move with snapping
await key('v');
await drag(400, 330, 430, 340);
// Rotate using rotation zone of selection (approx): select pen path and rotate
await page.evaluate(() => { const a = window.vectorforge; const p = Object.values(a.store.doc.nodes).find((n) => n.type === 'path' && n.name === 'Path'); if (p) a.store.setSelection([p.id]); });
await page.screenshot({ path: out + '05-select.png' });
// Undo / redo
await key('z', ['Control']); await key('z', ['Control', 'Shift']);
// Export functions exist
const svgLen = await page.evaluate(async () => { const m = await import('/assets/' + [...document.scripts].map(s => s.src).find(s => s.includes('index')).split('/assets/')[1]).catch(() => null); return !!m; });
// Inspector visible sections
const sections = await page.$$eval('.insp-section > header span:first-child', (els) => els.map((e) => e.textContent));
console.log('inspector sections', sections);
const layers = await page.$$eval('.layer-row .name', (els) => els.map((e) => e.textContent));
console.log('layers', layers);
await page.screenshot({ path: out + '06-final.png' });
const sw = await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.scriptURL ?? 'none');
console.log('service worker', sw, 'svgLen', svgLen);
console.log('errors', errors);
await browser.close();
