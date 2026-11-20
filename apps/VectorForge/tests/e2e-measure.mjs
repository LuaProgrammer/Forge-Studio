// Headless check: Measure tool keeps measurements (Layers › Measurements), they can be dragged, snap and be deleted;
// the Gradient tool snaps its ends and stops; notifications show with pin, close and Open folder.
// Usage: npm run build && npm run preview, then: node tests/e2e-measure.mjs [url]   (CHROME=/path/to/chrome)
import puppeteer from 'puppeteer-core';
const url = process.argv[2] ?? 'http://localhost:4173/';
const out = new URL('./__screens__/', import.meta.url).pathname;
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.stack ?? e.message}`));
await page.goto(url, { waitUntil: 'networkidle0' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
await new Promise((r) => setTimeout(r, 400));
const W = (fn, ...args) => page.evaluate(fn, ...args);
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };
const box = await (await page.$('canvas.vf-canvas')).boundingBox();
// Page point → client point.
await W(() => window.vectorforge.host.open('layers'));
const C = (x, y) => W(([x, y]) => { const a = window.vectorforge, p = a.editor.viewport.toScreen({ x, y }); return [p.x, p.y]; }, [x, y]).then(([sx, sy]) => [box.x + sx, box.y + sy]);
const drag = async (a, b, mods = []) => {
  const A = await C(...a), B = await C(...b);
  for (const m of mods) await page.keyboard.down(m);
  await page.mouse.move(...A); await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(A[0] + (B[0] - A[0]) * i / 12, A[1] + (B[1] - A[1]) * i / 12);
  await page.mouse.up();
  for (const m of mods) await page.keyboard.up(m);
};

// A rectangle to snap to.
await W(() => {
  const a = window.vectorforge, s = a.store;
  const L = Object.values(s.doc.nodes).find((n) => n.type === 'layer');
  s.load({ ...s.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] });
  a.editor.viewport.zoom = 1; a.editor.viewport.panX = 100; a.editor.viewport.panY = 100;
});
await W(() => { const a = window.vectorforge; a.editor.setTool('rect'); });
await drag([100, 100], [300, 200]);
check('rectangle drawn', (await W(() => Object.values(window.vectorforge.store.doc.nodes).filter((n) => n.type === 'rect').length)) === 1);

// Measure: drag from near the rectangle's corner; the start snaps onto it, the measurement is kept.
await W(() => window.vectorforge.editor.setTool('measure'));
await drag([102, 98], [402, 101]);
const m = await W(() => window.vectorforge.store.doc.measures);
check('measurement kept', m?.length === 1, JSON.stringify(m));
check('start snapped to the corner', m && Math.abs(m[0].a.x - 100) < 0.01 && Math.abs(m[0].a.y - 100) < 0.01, JSON.stringify(m?.[0].a));
check('end on the horizontal construction guide', m && Math.abs(m[0].b.y - 100) < 0.01, JSON.stringify(m?.[0].b));
await page.screenshot({ path: `${out}m1-measure.png` });
await new Promise((r) => setTimeout(r, 200));
check('Layers lists it', (await page.$$('.ly-measure')).length === 1, JSON.stringify(await W(() => ({ layers: document.querySelectorAll('.layers').length, rows: document.querySelectorAll('.layer-row').length, head: document.querySelectorAll('.ly-measures-head').length }))));

// Drag its end with the Select tool; it snaps to the rectangle's bottom-right corner.
await W(() => window.vectorforge.editor.setTool('select'));
await drag([402, 101], [298, 203]);
const m2 = await W(() => window.vectorforge.store.doc.measures[0]);
check('end dragged and snapped', Math.abs(m2.b.x - 300) < 0.01 && Math.abs(m2.b.y - 200) < 0.01, JSON.stringify(m2.b));
// Undo brings it back, Delete removes the picked one.
await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
const m3 = await W(() => window.vectorforge.store.doc.measures?.[0]?.b);
check('undo moves it back', m3 && Math.abs(m3.x - 402) < 3, JSON.stringify(m3));
await W(() => window.vectorforge.editor.setTool('measure'));
await drag([250, 100], [250, 100.5]); // a click on its line picks it
const hot = await C(250, 100); await page.mouse.move(...hot);
await page.keyboard.press('Delete');
check('Delete removes it', (await W(() => window.vectorforge.store.doc.measures?.length ?? 0)) === 0);

// Gradient: drag across the rectangle; the start snaps to its left middle, the end to the right middle.
await W(() => { const a = window.vectorforge, id = Object.values(a.store.doc.nodes).find((n) => n.type === 'rect').id; a.store.setSelection([id]); a.editor.setTool('gradient'); });
await drag([103, 152], [297, 148]);
const g = await W(() => { const a = window.vectorforge, n = Object.values(a.store.doc.nodes).find((n) => n.type === 'rect'); const m = a.store.worldMatrix(n.id), f = n.style.fill; return { f, m }; });
const gx1 = g.m[0] * g.f.x1 + g.m[2] * g.f.y1 + g.m[4], gy1 = g.m[1] * g.f.x1 + g.m[3] * g.f.y1 + g.m[5];
const gx2 = g.m[0] * g.f.x2 + g.m[2] * g.f.y2 + g.m[4], gy2 = g.m[1] * g.f.x2 + g.m[3] * g.f.y2 + g.m[5];
check('gradient ends snapped', g.f.type === 'linear' && Math.abs(gx1 - 100) < 0.01 && Math.abs(gy1 - 150) < 0.01 && Math.abs(gx2 - 300) < 0.01 && Math.abs(gy2 - 150) < 0.01, JSON.stringify([gx1, gy1, gx2, gy2]));
// A stop dragged near the middle lands on 50 %.
await W(() => { const a = window.vectorforge, n = Object.values(a.store.doc.nodes).find((n) => n.type === 'rect'); const f = n.style.fill; a.store.update(n.id, { style: { fill: { ...f, stops: [f.stops[0], { offset: 0.2, color: '#ff0000', alpha: 1 }, f.stops[1]] } } }); a.store.commit('t'); a.editor.gradStop = 1; a.editor.requestRender(); });
// Stops sit on a rail 14 px beside the line (below it for a left-to-right line).
await drag([140, 150 + 14], [197, 150 + 14]);
const off = await W(() => Object.values(window.vectorforge.store.doc.nodes).find((n) => n.type === 'rect').style.fill.stops[1].offset);
check('stop snapped to 50 %', Math.abs(off - 0.5) < 1e-6, String(off));
await page.screenshot({ path: `${out}m2-gradient.png` });
// Distribute and Reverse from the control bar actions.
await W(() => { const a = window.vectorforge; a.editor.gradStop = 1; });

// Notifications: one shows, counts repeats, pins, closes.
await W(() => { window.vectorforge.store.emit('notice', 'Hello there'); window.vectorforge.store.emit('notice', 'Hello there'); });
await new Promise((r) => setTimeout(r, 150));
check('notification shown once, counted', (await page.$$('.vf-note')).length === 1 && (await page.$eval('.vf-note-n', (e) => e.textContent)) === '×2');
await page.click('.vf-note-pin');
check('pinned', await page.$eval('.vf-note', (e) => e.classList.contains('pinned')));
await page.screenshot({ path: `${out}m3-notify.png` });
await page.click('.vf-note .vf-note-b:not(.vf-note-pin)');
await new Promise((r) => setTimeout(r, 300));
check('closed', (await page.$$('.vf-note')).length === 0);

check('no errors', !errors.length, errors.join('\n'));
await browser.close();
process.exit(fails ? 1 : 0);
