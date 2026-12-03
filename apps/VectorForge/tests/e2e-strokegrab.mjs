// Headless check of picking strokes by what they paint (Inkscape's grab sensitivity reaches past a thick stroke's
// edge, its variable width, its outside alignment) and of the Width tool's stroke-edge drag (the stroke's width there).
// Usage: npm run build && npm run preview, then: node tests/e2e-strokegrab.mjs [url]   (CHROME=/path/to/chrome)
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
await new Promise((r) => setTimeout(r, 500));
const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const W = (fn, ...args) => page.evaluate(fn, ...args);
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };
const box = await (await page.$('canvas.vf-canvas')).boundingBox();
const S = (x, y) => [box.x + x, box.y + y];
const drag = async (a, b) => { await page.mouse.move(...S(...a)); await page.mouse.down(); for (let i = 1; i <= 10; i++) await page.mouse.move(...S(a[0] + (b[0] - a[0]) * i / 10, a[1] + (b[1] - a[1]) * i / 10)); await page.mouse.up(); };
const click = async (x, y) => { await page.mouse.click(...S(x, y)); await wait(); };
const emptyDoc = () => W(() => { const a = window.vectorforge; const L = Object.values(a.store.doc.nodes).find((n) => n.type === 'layer'); a.store.load({ ...a.store.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] }); });
const setStyle = (st) => W((st) => { const a = window.vectorforge, s = a.store, id = Object.values(s.doc.nodes).find((n) => n.type === 'path').id; const next = { ...s.get(id).style, ...st }; for (const k in st) if (st[k] === null) next[k] = undefined; s.update(id, { style: next }); s.commit('style'); }, st);
const selCount = () => W(() => window.vectorforge.store.selection.length);
const half = () => W(() => { const a = window.vectorforge; return 20 * a.editor.viewport.zoom; });

await emptyDoc(); await wait();
await W(() => window.vectorforge.editor.setTool('line'));
await drag([400, 420], [900, 420]); await wait();
await setStyle({ strokeWidth: 40, widthProfile: null });
await page.keyboard.press('Escape');
await W(() => window.vectorforge.editor.setTool('select')); await wait();
const h = await half();
const pickAt = async (dy) => { await W(() => window.vectorforge.store.setSelection([])); await click(650, 420 + dy); return selCount(); };
check('Click on a thick stroke well away from its path picks it', (await pickAt(h - 3)) === 1, `half width ${h.toFixed(1)} px`);
check('Click just outside the stroke (within grab sensitivity) picks it', (await pickAt(h + 5)) === 1);
check('Click far from the stroke picks nothing', (await pickAt(h + 20)) === 0);
await setStyle({ widthProfile: [{ t: 0, w: 0.3 }, { t: 0.5, w: 2.5 }, { t: 1, w: 0.3 }] });
check('Variable width: its bulge is picked where it is painted', (await pickAt(h * 2.5 - 4)) === 1);
check('Variable width: its thin end is not picked where it is not painted', (await (async () => { await W(() => window.vectorforge.store.setSelection([])); await click(410, 420 + h * 1.5); return selCount(); })()) === 0);
await page.screenshot({ path: `${out}sg-pick.png` });

// Width tool (the stroke-edge drag moved here from the Node tool): drag the edge of the stroke to widen it there.
await setStyle({ widthProfile: null });
await W(() => { const a = window.vectorforge; a.store.setSelection([Object.values(a.store.doc.nodes).find((n) => n.type === 'path').id]); });
await W(() => window.vectorforge.editor.setTool('width')); await wait();
await page.mouse.move(...S(650, 420 + h)); await wait();
const cur = await W(() => document.querySelector('canvas.vf-canvas').style.cursor);
check('Width tool: hovering the stroke edge shows a resize cursor', /resize/.test(cur), cur);
await drag([650, 420 + h], [650, 420 + h * 2]); await wait();
const prof = await W(() => { const a = window.vectorforge; return Object.values(a.store.doc.nodes).find((n) => n.type === 'path').style.widthProfile; });
const mid = prof?.find((p) => p.t > 0.3 && p.t < 0.7);
check('Width tool: dragging the stroke edge adds a width point there', prof?.length === 3 && !!mid, JSON.stringify(prof));
check('Width tool: the stroke is twice as wide there', mid && Math.abs(mid.w - 2) < 0.15, mid && mid.w.toFixed(2));
const nodes = await W(() => { const a = window.vectorforge; return Object.values(a.store.doc.nodes).find((n) => n.type === 'path').d[0].nodes.map((n) => [n.ox, n.oy, n.x, n.y]); });
check('Width tool: the path itself is not bent', nodes.every(([ox, oy, x, y]) => ox === x && oy === y));
await page.screenshot({ path: `${out}sg-node-width.png` });
// Its width point's handle drags it back; Ctrl+Alt+click removes it.
// (the top handle: the contextual task bar sits under the selection)
await wait(400); await drag([650, 420 - h * 2], [650, 420 - h * 1.5]); await wait(400);
const w2 = await W(() => { const a = window.vectorforge; return Object.values(a.store.doc.nodes).find((n) => n.type === 'path').style.widthProfile?.find((p) => p.t > 0.3 && p.t < 0.7)?.w; });
check('Width tool: dragging a width point handle changes its width', Math.abs(w2 - 1.5) < 0.15, w2?.toFixed(2));
await page.keyboard.down('Control'); await page.keyboard.down('Alt'); await click(650, 420 - h * 1.5); await page.keyboard.up('Alt'); await page.keyboard.up('Control');
const p3 = await W(() => { const a = window.vectorforge; return Object.values(a.store.doc.nodes).find((n) => n.type === 'path').style.widthProfile; });
check('Width tool: Ctrl+Alt+click removes the width point (back to a plain stroke)', !p3, JSON.stringify(p3));
await wait(400);
// Node tool: the edge no longer changes the width, and the middle of the stroke still bends the segment.
await page.keyboard.press('n'); await wait();
await drag([650, 420], [650, 380]); await wait();
const bent = await W(() => { const a = window.vectorforge; return Object.values(a.store.doc.nodes).find((n) => n.type === 'path').d[0].nodes.some((n) => n.ox !== n.x || n.oy !== n.y); });
check('Node tool: dragging the middle of the stroke still bends the segment', bent);
await W(() => window.vectorforge.store.undo()); await wait();
const undone = await W(() => { const a = window.vectorforge; return Object.values(a.store.doc.nodes).find((n) => n.type === 'path').d[0].nodes.every((n) => n.ox === n.x && n.oy === n.y); });
check('Undo takes the bend back', undone);

check('No page errors', errors.length === 0, errors.join('\n'));
await browser.close();
process.exit(fails ? 1 : 0);
