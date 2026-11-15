import puppeteer from 'puppeteer-core';
const url = process.argv[2] ?? 'http://localhost:4173/';
const out = new URL('./__screens__/', import.meta.url).pathname;
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 900 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.stack ?? e.message}`));
await page.goto(url, { waitUntil: 'networkidle0' });
await new Promise((r) => setTimeout(r, 400));
const canvas = await page.$('canvas.vf-canvas');
const box = await canvas.boundingBox();
const S = (p) => [box.x + p.x, box.y + p.y];
const drag = async (a, b, mods = []) => {
  for (const m of mods) await page.keyboard.down(m);
  await page.mouse.move(...S(a)); await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(...S({ x: a.x + (b.x - a.x) * i / 10, y: a.y + (b.y - a.y) * i / 10 }));
  await page.mouse.up();
  for (const m of mods) await page.keyboard.up(m);
};
const ev = (fn, ...a) => page.evaluate(fn, ...a);
// Select the Panel rect and get its screen-space corners
const info = await ev(() => {
  const app = window.vectorforge, s = app.store, vp = app.editor.viewport;
  const panel = Object.values(s.doc.nodes).find((n) => n.name === 'Panel');
  s.setSelection([panel.id]);
  const tl = vp.toScreen({ x: 56, y: 56 }), br = vp.toScreen({ x: 456, y: 456 });
  return { id: panel.id, tl, br, zoom: vp.zoom };
});
// Scale from bottom-right handle with shift
await drag(info.br, { x: info.br.x - 60, y: info.br.y - 30 }, ['Shift']);
let t = await ev((id) => { const n = window.vectorforge.store.get(id); return { w: n.w, h: n.h, sx: n.transform.scaleX, x: n.transform.x }; }, info.id);
console.log('after scale', t);
// Rotate from just outside the top-left corner, with shift → 15° steps
const tl = info.tl;
await drag({ x: tl.x - 12, y: tl.y - 12 }, { x: tl.x + 40, y: tl.y - 60 }, ['Shift']);
t = await ev((id) => window.vectorforge.store.get(id).transform.rotation, info.id);
console.log('after rotate', t, 'multiple of 15:', Math.abs(t % 15) < 1e-6);
await page.screenshot({ path: out + '10-rotated.png' });
// Alt-drag moves the pivot
const piv0 = await ev((id) => ({ ...window.vectorforge.store.get(id).transform }), info.id);
const c = { x: (info.tl.x + info.br.x) / 2, y: (info.tl.y + info.br.y) / 2 };
await drag(c, { x: c.x + 50, y: c.y + 20 }, ['Alt']);
const piv1 = await ev((id) => ({ ...window.vectorforge.store.get(id).transform }), info.id);
console.log('pivot moved', piv0.pivotX, '→', piv1.pivotX, 'node origin stable:', Math.abs(piv0.x + piv0.pivotX - piv1.x - piv1.pivotX) > 0.1);
// 9-slice: enable + preview
await ev((id) => { const s = window.vectorforge.store; s.update(id, { slice: { enabled: true, left: 32, top: 32, right: 32, bottom: 32 } }); window.vectorforge.editor.sliceEditing = true; s.emit('selection'); }, info.id);
await new Promise((r) => setTimeout(r, 200));
await page.screenshot({ path: out + '11-slice.png' });
const previewBtn = await page.$$('xpath/.//button[contains(., "Preview")]');
if (previewBtn[0]) { await previewBtn[0].click(); await new Promise((r) => setTimeout(r, 400)); await page.screenshot({ path: out + '12-slice-preview.png' }); await page.keyboard.press('Escape'); }
// Shape builder on two overlapping circles
await ev(() => {
  const app = window.vectorforge, s = app.store;
  const L = s.doc.root[0];
  const mk = (x) => { const n = { ...JSON.parse(JSON.stringify(Object.values(s.doc.nodes).find((q) => q.type === 'rect'))) }; return n; };
  void mk;
});
await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
await page.keyboard.press('o'); await drag({ x: 980, y: 150 }, { x: 1080, y: 250 });
await page.keyboard.press('o'); await drag({ x: 1030, y: 180 }, { x: 1110, y: 300 });
await page.keyboard.down('Shift'); await page.mouse.click(...S({ x: 1000, y: 200 })); await page.keyboard.up('Shift');
const selCount = await ev(() => window.vectorforge.store.selection.length);
await page.keyboard.press('x');
await page.screenshot({ path: out + '13-builder.png' });
// click two regions to merge, alt-click third to delete
await page.mouse.click(...S({ x: 1000, y: 200 }));
await page.keyboard.down('Alt'); await page.mouse.click(...S({ x: 1090, y: 280 })); await page.keyboard.up('Alt');
await page.keyboard.press('Enter');
const afterBuilder = await ev(() => window.vectorforge.store.selection.map((id) => window.vectorforge.store.get(id).type));
console.log('builder: selected before', selCount, 'result', afterBuilder);
await page.screenshot({ path: out + '14-builder-done.png' });
// SVG import (Inkscape style) + PNG rasterize + motion payload
const res = await ev(async () => {
  const app = window.vectorforge;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="100" height="100"><g inkscape:groupmode="layer" inkscape:label="Ink"><path d="M10 10 h80 v80 h-80z M30 30 v40 h40 v-40z" fill="#ff4f5e" fill-rule="evenodd"/></g></svg>`;
  await app['importSVGText'](svg, 'ink-test');
  const png = await import(new URL('./assets/' + performance.getEntriesByType('resource').map((r) => r.name).find((n) => n.includes('png-export')).split('/assets/')[1], location.href).href);
  const r = png.renderRaster(app.editor, { scale: 2, bleed: true, background: false });
  const c = { width: r.width, height: r.height }, d = r.pixels;
  let transparentWithColor = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] === 0 && (d[i] || d[i + 1] || d[i + 2])) transparentWithColor++;
  return { w: c.width, h: c.height, bledPixels: transparentWithColor, sel: app.store.selection.length };
}).catch((e) => ({ err: String(e) }));
console.log('import+png', res);
await page.screenshot({ path: out + '15-imported.png' });
console.log('errors', errors);
await browser.close();
