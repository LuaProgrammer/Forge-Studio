// Headless check of hover snapping with the drawing tools and the Shapes tool (picker gallery, drawing, settings).
// Usage: npm run build && npm run preview, then: node tests/e2e-shapes.mjs [url]   (CHROME=/path/to/chrome)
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
await page.evaluate(async () => { localStorage.clear(); const r = await navigator.storage.getDirectory(); for await (const [n] of r.entries()) await r.removeEntry(n, { recursive: true }); });
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForSelector('.home-page', { timeout: 3000 }).catch(() => {});
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
await new Promise((r) => setTimeout(r, 500));
const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const shot = (n) => page.screenshot({ path: `${out}${n}.png` });
const W = (fn, ...args) => page.evaluate(fn, ...args);
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };
const box = await (await page.$('canvas.vf-canvas')).boundingBox();
const S = (x, y) => [box.x + x, box.y + y];
const drag = async (a, b) => { await page.mouse.move(...S(...a)); await page.mouse.down(); for (let i = 1; i <= 10; i++) await page.mouse.move(...S(a[0] + (b[0] - a[0]) * i / 10, a[1] + (b[1] - a[1]) * i / 10)); await page.mouse.up(); };
const emptyDoc = () => W(() => { const a = window.vectorforge; const L = Object.values(a.store.doc.nodes).find((n) => n.type === 'layer'); a.store.load({ ...a.store.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] }); });
const node = () => W(() => { const a = window.vectorforge, n = a.store.get(a.store.selection[0]); return n && { fx: (n.effects ?? []).map((e) => e.kind), fill: n.style.fill.type, stroke: n.style.stroke.type, pts: n.effects?.find((e) => e.kind === 'powerstroke')?.points?.length ?? 0 }; });
const addFx = async (label) => {
  await W(() => document.querySelector('.fx-add').click()); await wait(100);
  await W((l) => [...document.querySelectorAll('.gal-it')].find((b) => b.querySelector('.gal-n').textContent === l).click(), label); await wait(250);
};
const toScreen = (x, y) => W((x, y) => { const p = window.vectorforge.editor.viewport.toScreen({ x, y }); return [p.x, p.y]; }, x, y);
const hover = async (x, y) => { const [sx, sy] = await toScreen(x, y); await page.mouse.move(box.x + sx + 3, box.y + sy + 2); await page.mouse.move(box.x + sx + 2, box.y + sy + 1); await wait(120); };
const hint = () => W(() => window.vectorforge.editor.snapper.hint?.text ?? null);

await emptyDoc(); await wait(200);
// A star to snap to.
await W(() => { const a = window.vectorforge, s = a.store; const L = s.insertionParent(); const id = 'snapstar'; s.insert({ id, type: 'star', name: 'Star', parent: null, visible: true, locked: false, points: 5, outer: 60, inner: 25, star: true, corner: 0, rev: 1, style: a.editor.newStyle(), transform: { x: 300, y: 300, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0, pivotY: 0 } }, L); s.commit('star'); s.setSelection([]); });
await wait(200);
for (const tool of ['rect', 'ellipse', 'line', 'polygon', 'shapes', 'curvature', 'text']) {
  await W((t) => window.vectorforge.editor.setTool(t), tool); await wait(120);
  await hover(301.2, 301.5);
  const h = await hint();
  check(`${tool} tool shows the snap before pressing`, !!h && /center/i.test(h), String(h));
}
await W(() => window.vectorforge.editor.setTool('rect')); await hover(301.2, 301.5);
await shot('shp-hover-snap');
// Snap option in the popover.
await W(() => document.querySelector('.cb-snapdrop').click()); await wait(200);
check('Snapping options list Shape & rotation centers', await W(() => [...document.querySelectorAll('.snap-pop .snap-row span')].some((s) => s.textContent.startsWith('Shape & rotation centers'))));
await W(() => document.querySelector('.cb-snapdrop').click()); await wait(100);

// Shapes tool: pick Gear from the gallery, draw, change teeth.
await emptyDoc(); await wait(150);
await W(() => window.vectorforge.editor.setTool('shapes')); await wait(250);
check('Shapes tool shows a shape picker', !!(await page.$('.controlbar .shp-pick')));
await W(() => document.querySelector('.controlbar .shp-pick').click()); await wait(300);
check('Picker opens the shape gallery with 11 shapes and pictures', (await W(() => document.querySelectorAll('.gal-it').length)) === 11 && (await W(() => [...document.querySelectorAll('.gal-pic')].filter((p) => p.querySelector('svg')).length)) === 11);
await shot('shp-gallery');
await W(() => [...document.querySelectorAll('.gal-it')].find((b) => b.querySelector('.gal-n').textContent === 'Gear').click()); await wait(250);
check('Picking Gear sets the tool', (await W(() => window.vectorforge.editor.options.shapeKind)) === 'gear');
const [ax, ay] = await toScreen(100, 100), [bx, by] = await toScreen(260, 260);
await page.mouse.move(box.x + ax, box.y + ay); await page.mouse.down();
for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + ax + (bx - ax) * i / 10, box.y + ay + (by - ay) * i / 10);
await page.mouse.up(); await wait(250);
const g = await W(() => { const a = window.vectorforge, n = a.store.get(a.store.selection[0]); return n && { type: n.type, kind: n.shape?.kind, w: n.shape?.w, teeth: n.shape?.p.teeth }; });
check('Dragging draws a live gear', g?.type === 'path' && g.kind === 'gear' && Math.abs(g.w - 160) < 8, JSON.stringify(g));
// Change Teeth in the control bar.
await W(() => { const f = [...document.querySelectorAll('.controlbar input')].find((i) => (i.closest('[title]')?.title ?? '').startsWith('Teeth') || i.getAttribute('aria-label') === 'Teeth'); f.focus(); f.value = '20'; f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); f.blur(); });
await wait(250);
check('Control bar edits the selected shape', (await W(() => { const a = window.vectorforge; return a.store.get(a.store.selection[0]).shape.p.teeth; })) === 20);
// Properties shows the shape section.
await W(() => window.vectorforge.editor.setTool('select')); await wait(250);
check('Properties has the Shape section', await W(() => [...document.querySelectorAll('.properties .sub-title, .properties h3, .properties .sub-head')].some((x) => x.textContent.includes('Shape · Gear')) || document.body.textContent.includes('Shape · Gear')));
await shot('shp-properties');
check('No errors', !errors.length, errors.join('\n'));
await browser.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
