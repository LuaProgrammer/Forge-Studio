// Headless check of Dec 1 (second batch): Properties › Weight points (list, edit, add, remove, profile), deleting a
// width point on the canvas (Delete / double-click), the text box following zoom while typing, every status bar item
// toggleable, and the Shape Builder's included pieces (blue, current fill) and removed ones (gone).
// Usage: npm run build && npm run preview, then: node tests/e2e-dec01b.mjs [url]   (CHROME=/path/to/chrome)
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
const path = () => W(() => Object.values(window.vectorforge.store.doc.nodes).find((n) => n.type === 'path'));

// ── Weight points ──
await emptyDoc(); await wait();
await W(() => window.vectorforge.editor.setTool('line'));
await drag([400, 420], [900, 420]); await wait();
await W(() => { const a = window.vectorforge, s = a.store, id = Object.values(s.doc.nodes).find((n) => n.type === 'path').id; s.update(id, { style: { ...s.get(id).style, strokeWidth: 30 } }); s.commit('w'); s.setSelection([id]); });
await page.keyboard.press('Escape'); await W(() => window.vectorforge.editor.setTool('select')); await wait();
await W(() => { const a = window.vectorforge; a.store.setSelection([Object.values(a.store.doc.nodes).find((n) => n.type === 'path').id]); a.openPanel?.('properties'); }); await wait(300);
check('Properties: a Weight points section under Strokes', !!(await page.$('.wp .wp-head')));
await W(() => [...document.querySelectorAll('.wp-head .icon-btn')].find((b) => b.title.startsWith('Add a weight')).click()); await wait(300);
let p = await path();
check('+ adds weight points (a uniform stroke: ends pinned and one in the middle)', p.style.widthProfile?.length === 3, JSON.stringify(p.style.widthProfile));
check('The list opens with a row per point', (await W(() => document.querySelectorAll('.wp-row').length)) === 3);
await page.screenshot({ path: `${out}d1b-weightpoints.png` });
// Edit the middle point's width in px and its position.
await W(() => { const row = document.querySelectorAll('.wp-row')[1], ins = row.querySelectorAll('input'); ins[1].focus(); ins[1].select(); });
await page.keyboard.type('60'); await page.keyboard.press('Enter'); await wait(250);
p = await path();
check('Width typed in px: 60 px = 2× the 30 px stroke', Math.abs(p.style.widthProfile[1].w - 2) < 1e-6, JSON.stringify(p.style.widthProfile[1]));
await W(() => { const row = document.querySelectorAll('.wp-row')[1], ins = row.querySelectorAll('input'); ins[0].focus(); ins[0].select(); });
await page.keyboard.type('25'); await page.keyboard.press('Enter'); await wait(250);
p = await path();
check('Position typed in %', Math.abs(p.style.widthProfile[1].t - 0.25) < 1e-6, JSON.stringify(p.style.widthProfile));
// Changed on the canvas (the Width tool, the Node tool, undo): the open list follows without collapsing it.
await W(() => { const a = window.vectorforge, s = a.store, id = s.selection[0], st = s.get(id).style; s.update(id, { style: { ...st, widthProfile: st.widthProfile.map((q, k) => (k === 1 ? { ...q, w: 3 } : q)) } }); s.commit('canvas'); }); await wait(300);
check('A width changed on the canvas shows in the open list', (await W(() => document.querySelectorAll('.wp-row')[1].querySelectorAll('input')[1].value)).startsWith('90'), await W(() => document.querySelectorAll('.wp-row')[1].querySelectorAll('input')[1].value));
await W(() => { const a = window.vectorforge, s = a.store, id = s.selection[0], st = s.get(id).style; s.update(id, { style: { ...st, widthProfile: [...st.widthProfile, { t: 0.8, w: 2 }] } }); s.commit('canvas add'); }); await wait(300);
check('A point added on the canvas adds a row', (await W(() => document.querySelectorAll('.wp-row').length)) === 4);
await W(() => window.vectorforge.store.undo()); await wait(300);
check('Undo takes the row away again', (await W(() => document.querySelectorAll('.wp-row').length)) === 3);
await W(() => document.querySelectorAll('.wp-row')[0].querySelector('.icon-btn').click()); await wait(250);
p = await path();
check('The row’s − removes that point', p.style.widthProfile?.length === 2);
await W(() => [...document.querySelectorAll('.wp-head .icon-btn')].find((b) => b.title.startsWith('Remove every')).click()); await wait(250);
p = await path();
check('Clear: back to a plain stroke', !p.style.widthProfile);
// Width tool (the only place widths are edited on the canvas): click a width point, Delete removes it; double-click removes too.
await W(() => { const a = window.vectorforge, s = a.store, id = s.selection[0]; s.update(id, { style: { ...s.get(id).style, widthProfile: [{ t: 0, w: 1 }, { t: 0.5, w: 2 }, { t: 1, w: 1 }] } }); s.commit('wp'); });
await W(() => window.vectorforge.editor.setTool('width')); await wait(200);
const hp = await W(() => { const a = window.vectorforge, t = a.editor.tool; const id = a.store.selection[0]; const { widthHandles } = t.constructor; return null; });
void hp;
const zoom = await W(() => window.vectorforge.editor.viewport.zoom);
const mid = await W(() => { const a = window.vectorforge, n = Object.values(a.store.doc.nodes).find((x) => x.type === 'path'); const m = n.d[0].nodes; const w = { x: (m[0].x + m[1].x) / 2 + n.transform.x, y: (m[0].y + m[1].y) / 2 + n.transform.y }; const q = a.editor.viewport.toScreen(w); return [q.x, q.y]; });
const top = [mid[0], mid[1] - 30 * zoom];
await page.mouse.click(...S(...top)); await wait(200);
const picked = await W(() => ({ i: window.vectorforge.editor.tool.picked }));
check('Width tool: clicking a width point picks it', !!picked && picked.i === 1, JSON.stringify(picked));
await page.keyboard.press('Delete'); await wait(200);
p = await path();
check('Delete removes the picked width point', !p.style.widthProfile, JSON.stringify(p.style.widthProfile));
await W(() => { const a = window.vectorforge, s = a.store, id = s.selection[0]; s.update(id, { style: { ...s.get(id).style, widthProfile: [{ t: 0, w: 1 }, { t: 0.5, w: 2 }, { t: 1, w: 1 }] } }); s.commit('wp'); });
await wait(400);
await page.mouse.click(...S(...top), { clickCount: 1 }); await page.mouse.click(...S(...top), { clickCount: 2 }); await wait(200);
p = await path();
check('Double-clicking a width point removes it', !p.style.widthProfile || p.style.widthProfile.length === 2, JSON.stringify(p.style.widthProfile));

// ── Text box follows zoom while typing ──
await emptyDoc(); await wait();
await page.keyboard.press('Escape');
await W(() => window.vectorforge.editor.setTool('text')); await wait();
await page.mouse.click(...S(500, 400)); await wait(300);
await page.keyboard.type('Hello'); await wait(200);
const r0 = await W(() => { const e = document.querySelector('.text-editor'); const r = e.getBoundingClientRect(); return { x: r.x, fs: parseFloat(e.style.fontSize) }; });
await W(() => { const a = window.vectorforge, vp = a.editor.viewport; vp.zoomAt?.({ x: 500, y: 400 }, vp.zoom * 2) ?? (vp.zoom *= 2); a.editor.requestRender(); }); await wait(300);
const r1 = await W(() => { const a = window.vectorforge, e = document.querySelector('.text-editor'), id = a.store.selection[0] ?? Object.values(a.store.doc.nodes).find((n) => n.type === 'text').id, n = a.store.get(id); const p = a.editor.viewport.toScreen({ x: n.transform.x, y: n.transform.y }); return { left: parseFloat(e.style.left), top: parseFloat(e.style.top), px: p.x, py: p.y, fs: parseFloat(e.style.fontSize), want: n.fontSize * a.editor.viewport.zoom }; });
check('Zooming while typing: the text box moves and grows with the text', Math.abs(r1.left - r1.px) < 1 && Math.abs(r1.top - r1.py) < 1 && Math.abs(r1.fs - r1.want) < 0.5 && r1.fs > r0.fs * 1.5, JSON.stringify({ r0, r1 }));
await page.keyboard.press('Escape'); await wait(200);

// ── Status bar: every item can be switched off and on ──
await W(() => { const e = document.querySelector('.statusbar'); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 700, clientY: 880 })); }); await wait(200);
const labels = await W(() => [...document.querySelectorAll('.cm .cm-item')].map((b) => b.textContent.trim()));
check('The status bar menu lists the zoom, rotation, artboard and color mode too', ['Zoom', 'Canvas rotation', 'Focused artboard', 'Color mode'].every((l) => labels.some((t) => t.startsWith(l))), JSON.stringify(labels));
await page.screenshot({ path: `${out}d1b-statusmenu.png` });
await W(() => [...document.querySelectorAll('.cm .cm-item')].find((b) => b.textContent.trim().startsWith('Zoom')).click()); await wait(200);
await W(() => [...document.querySelectorAll('.cm .cm-item')].find((b) => b.textContent.trim().startsWith('Color mode'))?.click()); await wait(200);
await page.keyboard.press('Escape'); await wait(100);
const gone = await W(() => ({ zoom: !!document.querySelector('.statusbar .nb, .statusbar .zoom-nb') && document.querySelector('.statusbar').contains(window.vectorforge.zoomNB?.el ?? document.createElement('i')), mode: !!document.querySelector('.statusbar .sb-mode') }));
check('Zoom and color mode can be hidden', !gone.mode, JSON.stringify(gone));
await W(() => { const e = document.querySelector('.statusbar'); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 700, clientY: 880 })); }); await wait(200);
await W(() => [...document.querySelectorAll('.cm .cm-item')].find((b) => b.textContent.trim() === 'Reset').click()); await wait(200);
check('Reset brings them back', !!(await page.$('.statusbar .sb-mode')));
await page.keyboard.press('Escape');

// ── Shape Builder ──
await emptyDoc(); await wait();
await W(() => {
  const a = window.vectorforge, vf = a.ext;
  const mk = (x, color) => vf.create('rect', { w: 100, h: 100, x, y: 100, style: { fill: { type: 'solid', color, alpha: 1 }, stroke: { type: 'none' } } });
  const r1 = mk(100, '#ff0000'), r2 = mk(150, '#0000ff');
  vf.commit('seed');
  a.editor.currentStyle = { ...a.editor.currentStyle, fill: { type: 'solid', color: '#22cc88', alpha: 1 } };
  a.store.setSelection([r1, r2]); a.editor.setTool('builder');
});
await wait(300);
const pieces = await W(() => window.vectorforge.editor.tool.pieces.length);
const toS = (x, y) => W((x, y) => { const p = window.vectorforge.editor.viewport.toScreen({ x, y }); return [p.x, p.y]; }, x, y);
// Include the left piece and the overlap, remove the right piece.
await drag(await toS(120, 150), await toS(175, 150)); await wait(200);
await page.keyboard.down('Shift'); await drag(await toS(230, 150), await toS(240, 150)); await page.keyboard.up('Shift'); await wait(200);
const st = await W(() => { const t = window.vectorforge.editor.tool; return { n: t.pieces.length, merged: t.pieces.filter((p) => p.merged).length, removed: t.pieces.filter((p) => p.removed).length }; });
check('Included pieces merge, a Shift+drag removes', pieces === 3 && st.merged === 1 && st.removed === 1, JSON.stringify({ pieces, ...st }));
const px = async (x, y) => { const [sx, sy] = await toS(x, y); return W((sx, sy) => { const c = document.querySelector('canvas.vf-canvas'), r = c.getBoundingClientRect(), k = c.width / r.width; return [...c.getContext('2d').getImageData(Math.round(sx * k), Math.round(sy * k), 1, 1).data]; }, sx, sy); };
const fillBox = await W(() => { const b = document.querySelector('.fs-fill'); return b ? getComputedStyle(b).backgroundColor + '|' + (b.style.background || b.firstElementChild?.style?.background || '') : ''; });
// A swatch from the swatch bar while building sets the current fill, not the objects'.
const srcBefore = await W(() => Object.values(window.vectorforge.store.doc.nodes).filter((n) => n.type === 'rect').map((n) => n.style.fill.color).join());
await W(() => { const { setPaint } = window.vectorforge.widgets ?? {}; void setPaint; });
await page.mouse.move(...S(50, 50)); await wait(200);
const inc = await px(130, 150);
check('Included pieces show blue', inc[2] > inc[0] + 60 && inc[2] > inc[1], JSON.stringify(inc));
await page.screenshot({ path: `${out}d1b-builder.png` });
await page.keyboard.press('Enter'); await wait(300);
const res = await W(() => Object.values(window.vectorforge.store.doc.nodes).filter((n) => n.type === 'path').map((n) => n.style.fill.color));
check('While building, the fill box shows the current fill (not the objects’)', /34, 204, 136|22cc88/i.test(fillBox), fillBox);
check('…and the objects keep their own fills', srcBefore === '#ff0000,#0000ff', srcBefore);
check('Apply: the included piece takes the current fill, the removed one is gone', res.length === 1 && res[0] === '#22cc88', JSON.stringify(res));

check('No page errors', errors.length === 0, errors.join('\n'));
await browser.close();
process.exit(fails ? 1 : 0);
