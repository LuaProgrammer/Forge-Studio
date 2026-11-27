// Headless check of the Rust tracer in Trace Bitmap: pure white and pure black icons on transparency open on the
// Alpha channel mode, trace into one layer in the artwork's own color with few nodes, show up in the preview
// (white on a dark checkerboard), and Apply places paths filled #ffffff / #000000. Multiple scans (Colors) too.
// Usage: npm run build && npm run preview, then: node tests/e2e-trace-alpha.mjs [url]   (CHROME=/path/to/chrome)
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
const url = process.argv[2] ?? 'http://localhost:4173/';
const out = new URL('./__screens__/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.stack ?? e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
await page.goto(url, { waitUntil: 'networkidle0' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
await new Promise((r) => setTimeout(r, 600));
const W = (fn, ...args) => page.evaluate(fn, ...args);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };

check('Rust engine loaded', await W(() => !!document.querySelector('.wasm') || /WASM/.test(document.body.innerText)));

/** An anti-aliased icon on transparency (rounded square with a round hole, a star, a disc), placed as an image. */
const place = (color, opaque) => W(async (color, opaque) => {
  const c = document.createElement('canvas'); c.width = 256; c.height = 160;
  const x = c.getContext('2d');
  if (opaque) { x.fillStyle = '#ffffff'; x.fillRect(0, 0, 256, 160); }
  x.fillStyle = color;
  x.beginPath(); x.roundRect(16, 16, 120, 120, 26); x.arc(76, 76, 28, 0, Math.PI * 2, true); x.fill('evenodd');
  x.beginPath();
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 18 : 42; x.lineTo(196 + r * Math.cos(a), 60 + r * Math.sin(a)); }
  x.closePath(); x.fill();
  x.beginPath(); x.arc(196, 128, 22, 0, Math.PI * 2); x.fill();
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  const a = window.vectorforge;
  a.store.setSelection([]);
  await a.addImage(new File([blob], `${color}.png`, { type: 'image/png' }));
  return a.store.selection[0];
}, color, opaque);

for (const [color, name] of [['#ffffff', 'white'], ['#000000', 'black']]) {
  const id = await place(color, false);
  await W(() => window.vectorforge.keys.run('ext.traceBitmap'));
  await wait(900);
  const st = await W(() => ({
    info: document.querySelector('.trace-side .hint')?.textContent ?? '',
    mode: [...document.querySelectorAll('.trace-opts select')].find((s) => !s.closest('[hidden]') && [...s.options].some((o) => o.value === 'alpha'))?.value,
    bg: document.querySelector('.trace-preview')?.dataset.bg,
  }));
  check(`${name}: traces by the Alpha channel`, st.mode === 'alpha', JSON.stringify(st));
  const nodes = +(st.info.match(/(\d+) nodes/)?.[1] ?? 0);
  check(`${name}: one layer, 4 paths, few nodes`, /1 layer, 4 paths/.test(st.info) && nodes >= 16 && nodes <= 50, st.info);
  check(`${name}: preview background suits the color`, st.bg === (name === 'white' ? 'dark' : 'light'), st.bg);
  // The preview shows the artwork's color inside the square's body (the canvas is 340 px wide for 256 px).
  const pv = await W(() => { const c = document.querySelector('.trace-preview'); const k = c.width / 256; const d = c.getContext('2d').getImageData(Math.round(25 * k), Math.round(76 * k), 1, 1).data; return [...d.slice(0, 3)]; });
  check(`${name}: preview paints the traced color`, pv.every((v) => (name === 'white' ? v > 245 : v < 10)), JSON.stringify(pv));
  await page.screenshot({ path: `${out}trace-alpha-${name}.png` });
  await W(() => [...document.querySelectorAll('.modal-panel button')].find((b) => /^Apply/.test(b.textContent))?.click());
  await wait(900);
  const placed = await W(() => { const s = window.vectorforge.store; const g = s.get(s.selection[0]); const kids = (g?.children ?? []).map((c) => s.get(c)); return kids.map((n) => ({ fill: n.style.fill, subs: n.d?.length, nodes: n.d?.reduce((a, sp) => a + sp.nodes.length, 0) })); });
  check(`${name}: Apply places one path filled ${color}`, placed.length === 1 && placed[0].fill?.color === color && placed[0].subs === 4, JSON.stringify(placed));
  void id;
}

// Multiple scans: a 3-color opaque picture.
await W(async () => {
  const c = document.createElement('canvas'); c.width = 200; c.height = 120;
  const x = c.getContext('2d');
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, 200, 120);
  x.fillStyle = '#f28c28'; x.beginPath(); x.roundRect(10, 10, 100, 100, 20); x.fill();
  x.fillStyle = '#1e326e'; x.beginPath(); x.arc(60, 60, 30, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#d22832'; x.beginPath(); x.arc(155, 60, 35, 0, Math.PI * 2); x.fill();
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  const a = window.vectorforge; a.store.setSelection([]);
  await a.addImage(new File([blob], 'colors.png', { type: 'image/png' }));
});
await W(() => window.vectorforge.keys.run('ext.traceBitmap'));
await wait(700);
await W(() => [...document.querySelectorAll('.trace-scan .xp-tab')].find((b) => /Multiple/.test(b.textContent))?.click());
await wait(900);
const ci = await W(() => document.querySelector('.trace-side .hint')?.textContent ?? '');
const cn = +(ci.match(/(\d+) nodes/)?.[1] ?? 0);
check('colors: stacked layers in few nodes', /(3|4) layers/.test(ci) && cn > 0 && cn <= 40, ci);
await page.screenshot({ path: `${out}trace-alpha-colors.png` });
await W(() => [...document.querySelectorAll('.modal-panel button')].find((b) => /^Apply/.test(b.textContent))?.click());
await wait(800);
const fills = await W(() => { const s = window.vectorforge.store; const g = s.get(s.selection[0]); return (g?.children ?? []).map((c) => s.get(c).style.fill?.color); });
check('colors: sampled fills', ['#f28c28', '#1e326e', '#d22832'].every((c) => fills.includes(c)), JSON.stringify(fills));

check('no page errors', !errors.length, errors.join('\n'));
await browser.close();
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
