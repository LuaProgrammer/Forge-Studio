// Headless check of Dec 1: the visual bounding box (the selection box round the stroke, scaling by it), Objects to
// Pattern and the pattern list's ⋯ menu, pattern Edit on canvas staying on through clicks on its handles, and
// double-clicking one of several picked corners.
// Usage: npm run build && npm run preview, then: node tests/e2e-dec01.mjs [url]   (CHROME=/path/to/chrome)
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
const emptyDoc = () => W(() => { const a = window.vectorforge; const L = Object.values(a.store.doc.nodes).find((n) => n.type === 'layer'); a.store.load({ ...a.store.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] }); });
const toScreen = (x, y) => W((x, y) => { const p = window.vectorforge.editor.viewport.toScreen({ x, y }); return [p.x, p.y]; }, x, y);

// ── Visual bounding box ──
await emptyDoc(); await wait();
await page.keyboard.press('r'); await drag([400, 300], [700, 500]); await wait();
await W(() => { const a = window.vectorforge, s = a.store, id = s.selection[0]; s.update(id, { style: { ...s.get(id).style, stroke: { type: 'solid', color: '#000000', alpha: 1 }, strokeWidth: 40, lineJoin: 'round' } }); s.commit('st'); });
await page.keyboard.press('Escape'); await page.keyboard.press('s'); await wait();
await W(() => { const a = window.vectorforge; a.store.setSelection([Object.values(a.store.doc.nodes).find((n) => n.type === 'rect').id]); }); await wait();
const fr = await W(() => { const t = window.vectorforge.editor.tool, f = t.frame(); return { b: f.b, g: f.g }; });
check('Selection box goes round the stroke (visual bbox)', Math.abs(fr.b.w - fr.g.w - 40) < 0.5 && Math.abs(fr.b.x - (fr.g.x - 20)) < 0.5, JSON.stringify(fr));
await page.screenshot({ path: `${out}d1-bbox.png` });
// Drag the right side handle 100 px: the painted right edge follows the pointer, the stroke keeps its width.
const zoom = await W(() => window.vectorforge.editor.viewport.zoom);
const hs = await W(() => { const t = window.vectorforge.editor.tool, f = t.frame(); const p = t.handleAt(f, 1, 0.5); return [p.x, p.y]; });
await drag(hs, [hs[0] + 100, hs[1]]); await wait();
const after = await W(() => { const a = window.vectorforge, t = a.editor.tool, f = t.frame(), n = a.store.get(a.store.selection[0]); return { b: f.b, sw: n.style.strokeWidth, scaleStroke: a.editor.options.scaleStroke }; });
const ptr = await W((x, y) => window.vectorforge.editor.viewport.toWorld({ x, y }).x, hs[0] + 100, hs[1]);
check('Scaling by the visual box: its edge follows the pointer', Math.abs(after.b.x + after.b.w - ptr) < 1.5, `${(after.b.x + after.b.w).toFixed(1)} vs ${ptr.toFixed(1)} (scale stroke ${after.scaleStroke}, sw ${after.sw})`);
check('Scaling: the left edge stays', Math.abs(after.b.x - fr.b.x) < 0.5);
// Geometric preference.
await W(() => { window.vectorforge.editor.visualBBox = false; });
const g2 = await W(() => { const f = window.vectorforge.editor.tool.frame(); return { b: f.b, g: f.g }; });
check('Geometric preference: the box is the outline', Math.abs(g2.b.w - g2.g.w) < 1e-6);
await W(() => { window.vectorforge.editor.visualBBox = true; });

// ── Objects to Pattern ──
await emptyDoc(); await wait();
await page.keyboard.press('r'); await drag([300, 300], [360, 340]); await wait();
await page.keyboard.press('e'); await drag([380, 300], [420, 340]); await wait();
await page.keyboard.press('Escape'); await page.keyboard.press('s'); await wait();
await W(() => { const a = window.vectorforge; a.store.setSelection(Object.values(a.store.doc.nodes).filter((n) => n.type === 'rect' || n.type === 'ellipse').map((n) => n.id)); }); await wait();
const menuHas = await W(() => { const a = window.vectorforge; return !!a.keys.actions.get('object.toPattern'); });
check('Object › Pattern › Objects to Pattern exists', menuHas);
await page.keyboard.down('Alt'); await page.keyboard.press('i'); await page.keyboard.up('Alt'); await wait(300);
const pat = await W(() => { const a = window.vectorforge, s = a.store, n = s.get(s.selection[0]); return { n: Object.values(s.doc.nodes).filter((x) => x.type !== 'layer').length, type: n?.type, fill: n?.style.fill.type, ref: n?.style.fill.ref, list: (s.doc.patterns ?? []).length }; });
check('Alt+I: the objects become one rectangle filled with a new document pattern', pat.n === 1 && pat.type === 'rect' && pat.fill === 'pattern' && !!pat.ref && pat.list === 1, JSON.stringify(pat));
// Right-click menu has it too.
const [cx, cy] = await W(() => { const a = window.vectorforge, b = a.editor.selectionBounds(), p = a.editor.viewport.toScreen({ x: b.x + b.w / 2, y: b.y + b.h / 2 }); return [p.x, p.y]; });
await page.mouse.click(...S(cx, cy), { button: 'right' }); await wait(200);
const ctx = await W(() => [...document.querySelectorAll('.cm .cm-item')].map((e) => e.textContent.trim()).filter((t) => /Pattern/.test(t)));
check('Right-click menu offers Pattern', ctx.length > 0, JSON.stringify(ctx));
await page.keyboard.press('Escape'); await wait(100);
// The fill pop-up's Pattern mode: no Custom Pattern button, the document pattern listed with a ⋯ menu.
await W(() => window.vectorforge.openPanel?.('properties')); await wait(200);
await W(() => document.querySelector('.paint-row .ci-sw').click()); await wait(300);
const pp = await W(() => ({ custom: !!document.querySelector('.cpop .cp-custom'), docs: document.querySelectorAll('.cpop .cp-docpat').length, on: !!document.querySelector('.cpop .cp-docpat.on'), more: !!document.querySelector('.cpop .cp-docpat .cp-more') }));
check('Pattern mode: no Custom Pattern button', !pp.custom);
check('Pattern mode: the document pattern is listed (picked) with a ⋯ button', pp.docs === 1 && pp.on && pp.more, JSON.stringify(pp));
const dp = await (await page.$('.cpop .cp-docpat')).boundingBox();
await page.mouse.move(dp.x + dp.width / 2, dp.y + dp.height / 2); await wait(100);
const moreVis = await W(() => getComputedStyle(document.querySelector('.cpop .cp-docpat .cp-more')).display !== 'none');
check('Hovering it shows the ⋯ button', moreVis);
await page.screenshot({ path: `${out}d1-docpattern.png` });
await W(() => document.querySelector('.cpop .cp-docpat .cp-more').click()); await wait(200);
const items = await W(() => [...document.querySelectorAll('.cm .cm-item')].map((e) => e.textContent.trim()));
check('⋯ menu: Update from Selection, Rename, Delete', ['Update from Selection', 'Rename…', 'Delete'].every((x) => items.some((t) => t.startsWith(x))), JSON.stringify(items));
await page.screenshot({ path: `${out}d1-docpattern-menu.png` });
await page.keyboard.press('Escape'); await wait(100);

// ── Pattern Edit on canvas stays on through handle clicks ──
await W(() => { if (!document.querySelector('.cpop')) document.querySelector('.paint-row .ci-sw').click(); }); await wait(300);
await W(() => document.querySelector('.cpop .cp-edit').click()); await wait(200);
check('Edit on canvas: pattern handles', (await W(() => window.vectorforge.editor.tool.id)) === 'pattern');
const kn = await W(() => { const t = window.vectorforge.editor.tool, f = t.frame(), k = t.knots(f); return k; });
// The size handle sits outside the object here: pressing it used to close the pop-up and end the editing.
const sc0 = await W(() => { const a = window.vectorforge; return a.store.get(a.store.selection[0]).style.fill.scale; });
await drag([kn.size.x, kn.size.y], [kn.size.x + 40, kn.size.y + 40]); await wait(200);
const st1 = await W(() => { const a = window.vectorforge; return { tool: a.editor.tool.id, scale: a.store.get(a.store.selection[0]).style.fill.scale }; });
check('Dragging a handle keeps the editing on and changes the pattern', st1.tool === 'pattern' && st1.scale !== sc0, JSON.stringify({ sc0, ...st1 }));
// A click on empty canvas (the pop-up closes): the handles stay.
await page.mouse.click(...S(1000, 750)); await wait(200);
check('A click on empty canvas leaves the pattern handles on', (await W(() => window.vectorforge.editor.tool.id)) === 'pattern');
const kn2 = await W(() => { const t = window.vectorforge.editor.tool, f = t.frame(); return t.knots(f); });
await drag([kn2.turn.x, kn2.turn.y], [kn2.turn.x, kn2.turn.y + 30]); await wait(200);
const st2 = await W(() => { const a = window.vectorforge; return { tool: a.editor.tool.id, rot: a.store.get(a.store.selection[0]).style.fill.rotation }; });
check('With the pop-up closed the handles still work', st2.tool === 'pattern' && Math.abs(st2.rot ?? 0) > 1, JSON.stringify(st2));
await page.screenshot({ path: `${out}d1-pattern-edit.png` });
// Esc closes the pop-up first (when it's open), then ends the editing.
if (await page.$('.cpop')) { await page.keyboard.press('Escape'); await wait(150); check('The first Esc closes the pop-up, the handles stay', (await W(() => window.vectorforge.editor.tool.id)) === 'pattern'); }
await page.keyboard.press('Escape'); await wait(150);
check('Esc ends it', (await W(() => window.vectorforge.editor.tool.id)) !== 'pattern');

// ── Double-click one of several picked corners ──
await emptyDoc(); await wait();
await page.keyboard.press('r'); await drag([400, 300], [700, 500]); await wait();
await page.keyboard.press('Escape'); await page.keyboard.press('s'); await wait();
await W(() => { const a = window.vectorforge; a.store.setSelection([Object.values(a.store.doc.nodes).find((n) => n.type === 'rect').id]); }); await wait();
const ws = await W(() => window.vectorforge.editor.tool.widgets().map((w) => { const p = window.vectorforge.editor.viewport.toScreen(w.world); return [p.x, p.y]; }));
await page.mouse.click(...S(...ws[0])); await wait(400);
await page.keyboard.down('Shift'); await page.mouse.click(...S(...ws[2])); await page.keyboard.up('Shift'); await wait(400);
const picked = await W(() => window.vectorforge.editor.tool.widgets().length && document.querySelectorAll('x').length === 0);
await page.mouse.click(...S(...ws[2]), { clickCount: 1 }); await page.mouse.click(...S(...ws[2]), { clickCount: 2 }); await wait(300);
const dlg = await W(() => !!document.querySelector('.form.cd'));
const title = await W(() => [...document.querySelectorAll('*')].map((e) => e.textContent.trim()).filter((t) => t.startsWith('Corners') && t.length < 20).sort((a, b) => b.length - a.length)[0] ?? '');
check('Double-clicking one of two picked corners opens the Corners window for both', dlg && /2/.test(title), title);
await page.screenshot({ path: `${out}d1-corners.png` });
await W(() => { const inp = document.querySelector('.form.cd input'); inp.focus(); inp.select(); });
await page.keyboard.type('30'); await page.keyboard.press('Enter'); await wait(300);
const radius = await W(() => { const a = window.vectorforge; return Object.values(a.store.doc.nodes).find((n) => n.type === 'rect').radius; });
check('Both picked corners are edited together', radius[0] > 0 && radius[2] > 0 && radius[1] === 0 && radius[3] === 0, JSON.stringify(radius));
void picked;

check('No page errors', errors.length === 0, errors.join('\n'));
await browser.close();
process.exit(fails ? 1 : 0);
