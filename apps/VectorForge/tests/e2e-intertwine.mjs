// Headless check of Object › Intertwine: two overlapping squares are made an Intertwine group (the Intertwine tool takes
// over), a click in their overlap swaps who is on top, a second click swaps back, a loop around the overlap swaps again,
// Release gives the squares back. Screenshots go to tests/__screens__.
// Usage: npm run build && npm run preview, then: node tests/e2e-intertwine.mjs [url]   (CHROME=/path/to/chrome)
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
const url = process.argv[2] ?? 'http://localhost:4173/';
const out = new URL('./__screens__/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.stack ?? e.message}`));
await page.goto(url, { waitUntil: 'networkidle0' });
await page.evaluate(async () => { localStorage.clear(); const r = await navigator.storage.getDirectory(); for await (const [n] of r.entries()) await r.removeEntry(n, { recursive: true }); });
await page.reload({ waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const W = (fn, ...args) => page.evaluate(fn, ...args);
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };
await wait(500);
const box = await (await page.$('canvas.vf-canvas')).boundingBox();
const S = (x, y) => [box.x + x, box.y + y];
const world = (x, y) => W((x, y) => { const vp = window.vectorforge.editor.viewport; return [x * vp.zoom + vp.panX, y * vp.zoom + vp.panY]; }, x, y);
const drag = async (pts) => { await page.mouse.move(...S(...pts[0])); await page.mouse.down(); for (const p of pts.slice(1)) await page.mouse.move(...S(...p), { steps: 3 }); await page.mouse.up(); };
// Two squares, red below and blue above, overlapping.
const ids = await W(() => {
  const a = window.vectorforge, s = a.store, L = Object.values(s.doc.nodes).find((n) => n.type === 'layer');
  const mk = (x, y, color) => {
    const id = 'sq' + color.slice(1);
    s.insert({ id, name: color, type: 'rect', parent: null, visible: true, locked: false, w: 160, h: 160, radius: [0, 0, 0, 0], rev: 1,
      transform: { x, y, rotation: 0, scaleX: 1, scaleY: 1, skewX: 0, skewY: 0, pivotX: 0, pivotY: 0 },
      style: { fill: { type: 'solid', color, alpha: 1 }, stroke: { type: 'solid', color: '#111111', alpha: 1 }, strokeWidth: 8, lineCap: 'butt', lineJoin: 'miter', miterLimit: 4, dash: [], fillRule: 'nonzero', opacity: 1, blendMode: 'normal', blur: 0 } }, L.id);
    return id;
  };
  const r = mk(200, 160, '#e03c31'), b = mk(300, 240, '#2f6fe0');
  s.setSelection([r, b]);
  return [r, b];
});
await wait(200);
await W(() => window.vectorforge.keys.run('object.intertwineMake')); await wait(300);
const made = await W(() => { const a = window.vectorforge, g = a.store.get(a.store.selection[0]); return { tool: a.editor.tool.id, intertwine: g?.intertwine, kids: g?.children?.length }; });
check('Make: an Intertwine group, and the Intertwine tool', made.tool === 'intertwine' && made.intertwine === true && made.kids === 2, JSON.stringify(made));
// A click in the overlap (world 340, 280 is inside both squares).
const [cx, cy] = await world(340, 280);
const weaves = () => W((ids) => ids.map((id) => window.vectorforge.store.get(id).weave?.length ?? 0), ids);
await page.mouse.move(...S(cx, cy)); await wait(150);
await page.screenshot({ path: `${out}intertwine-0-hover.png` });
await page.mouse.click(...S(cx, cy)); await wait(300);
let w = await weaves();
check('click: the lower square is drawn over the upper one in the overlap', w[0] === 1 && w[1] === 0, JSON.stringify(w));
await page.screenshot({ path: `${out}intertwine-1-swapped.png` });
await page.mouse.click(...S(cx, cy)); await wait(300);
w = await weaves();
check('second click swaps back', w[0] === 0 && w[1] === 0, JSON.stringify(w));
// A loop around the overlap (Shift: rectangle).
const [x0, y0] = await world(290, 230), [x1, y1] = await world(370, 330);
await page.keyboard.down('Shift'); await drag([[x0, y0], [x1, y1]]); await page.keyboard.up('Shift'); await wait(300);
w = await weaves();
check('a rectangle around the overlap swaps it', w[0] === 1 && w[1] === 0, JSON.stringify(w));
await page.screenshot({ path: `${out}intertwine-1b-rect.png` });
await page.keyboard.press('Escape'); await wait(200);
const back = await W(() => window.vectorforge.editor.tool.id);
check('Esc goes back to the previous tool', back === 'select', back);
await W(() => window.vectorforge.keys.run('object.intertwineRelease')); await wait(300);
const rel = await W((ids) => { const s = window.vectorforge.store; return { gone: !Object.values(s.doc.nodes).some((n) => n.intertwine), weave: ids.map((id) => !!s.get(id).weave) }; }, ids);
check('Release: the group is gone, the squares have no areas', rel.gone && rel.weave.every((x) => !x), JSON.stringify(rel));
await page.screenshot({ path: `${out}intertwine-2-released.png` });
check('no console or page errors', errors.length === 0, errors.join(' | '));
await browser.close();
process.exit(fails ? 1 : 0);
