// Headless check of the Nov 27 batch: the gradient tool edits the fill / stroke row picked in Appearance, Shift+drag
// picks several gradient handles and they move together, the Pathfinder panel (no "Inkscape" heading, Object to
// Path) and a 1px Outset that keeps a rectangle a rectangle.
// Usage: npm run build && npm run preview, then: node tests/e2e-nov27.mjs [url]   (CHROME=/path/to/chrome)
import puppeteer from 'puppeteer-core';
const url = process.argv[2] ?? 'http://localhost:4173/';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 860 });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.stack ?? e.message}`));
await page.goto(url, { waitUntil: 'networkidle0' });
await page.evaluate(async () => { localStorage.clear(); const r = await navigator.storage.getDirectory(); for await (const [n] of r.entries()) await r.removeEntry(n, { recursive: true }); });
await page.reload({ waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
await wait(400);
const W = (fn, ...args) => page.evaluate(fn, ...args);
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };

await W(() => { const a = window.vectorforge; const L = Object.values(a.store.doc.nodes).find((n) => n.type === 'layer'); a.store.load({ ...a.store.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] }); const vp = a.editor.viewport; vp.zoom = 1; vp.panX = 60; vp.panY = 40; a.editor.requestRender(); });
await wait();
const box = await (await page.$('canvas.vf-canvas')).boundingBox();
const S = (x, y) => [box.x + x + 60, box.y + y + 40];
const drag = async (a, b, n = 10, mods = []) => { for (const m of mods) await page.keyboard.down(m); await page.mouse.move(...S(...a)); await page.mouse.down(); for (let i = 1; i <= n; i++) await page.mouse.move(...S(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n)); await page.mouse.up(); for (const m of mods) await page.keyboard.up(m); };

// A rectangle with a second fill.
await page.keyboard.press('r'); await wait(80);
await drag([100, 100], [300, 260]); await wait(120);
await W(() => { const a = window.vectorforge, s = a.store, id = s.selection[0]; s.update(id, { style: { fills: [{ paint: { type: 'solid', color: '#00ff00', alpha: 1 } }] } }, true); s.emit('change'); s.commit('x'); a.openPanel('properties'); });
await wait(400);

// ── Picking a row in Appearance
const rows = await page.$$('.pl-row[data-which="fill"]');
check('Appearance lists both fills', rows.length === 2, `(${rows.length})`);
await rows[0].click({ offset: { x: 4, y: 8 } }); await wait(150);
check('Clicking the top row picks Fill 2', await W(() => window.vectorforge.editor.paintIndex === 0 && window.vectorforge.editor.paintTarget === 'fill'));
check('The picked row is highlighted', await W(() => document.querySelector('.pl-row[data-which="fill"]').classList.contains('picked')));

// ── The gradient tool edits Fill 2, not the main fill
await page.keyboard.press('g'); await wait(120);
await drag([120, 180], [280, 180]); await wait(150);
const st = await W(() => { const s = window.vectorforge.store; return s.get(s.selection[0]).style; });
check('Gradient went on Fill 2', st.fills?.[0]?.paint?.type === 'linear', JSON.stringify(st.fills?.[0]?.paint?.type));
check('The main fill is untouched', st.fill.type === 'solid', st.fill.type);
check('Control bar names the edited paint', await W(() => [...document.querySelectorAll('.cb-word')].some((x) => x.textContent === 'Fill 2:')));

// ── Shift+drag a rubber band round both ends and the stops, then drag one: everything moves together
const before = await W(() => { const s = window.vectorforge.store; return s.get(s.selection[0]).style.fills[0].paint; });
await drag([105, 120], [295, 240], 10, ['Shift']); await wait(150);
const picked = await W(() => [...window.vectorforge.editor.tools.get('gradient').picked].sort().join(','));
check('Rubber band picks the ends and the stops', picked === 'a,b,s0,s1', picked);
await drag([280, 180], [280, 210], 10); await wait(150);
const after = await W(() => { const s = window.vectorforge.store; return s.get(s.selection[0]).style.fills[0].paint; });
check('Dragging one end moves the whole gradient down', Math.abs(after.y1 - before.y1 - 30) < 1.5 && Math.abs(after.y2 - before.y2 - 30) < 1.5, `${before.y1}→${after.y1}`);
check('…keeping its length', Math.abs((after.x2 - after.x1) - (before.x2 - before.x1)) < 1);
await page.keyboard.press('ArrowRight'); await wait(100);
const nudged = await W(() => { const s = window.vectorforge.store; return s.get(s.selection[0]).style.fills[0].paint; });
check('Arrow key nudges all picked handles', Math.abs(nudged.x1 - after.x1 - 1) < 0.01 && Math.abs(nudged.x2 - after.x2 - 1) < 0.01);
check('Still on Fill 2 (main fill solid)', await W(() => { const s = window.vectorforge.store; return s.get(s.selection[0]).style.fill.type === 'solid'; }));

// ── Pathfinder panel
await page.keyboard.press('Escape'); await page.keyboard.press('s'); await wait(100);
await W(() => window.vectorforge.openPanel('pathfinder')); await wait(300);
const labels = await W(() => [...document.querySelectorAll('.plabel')].map((x) => x.textContent));
check('No "Inkscape" heading in Pathfinder', !labels.includes('Inkscape'), labels.join('|'));
check('Object to Path is in Pathfinder', await W(() => [...document.querySelectorAll('.pf-btn span')].some((x) => x.textContent === 'Object to Path')));
await W(() => [...document.querySelectorAll('.pf-btn')].find((b) => b.textContent.includes('Object to Path')).click()); await wait(150);
check('Object to Path turns the rectangle into a path', await W(() => { const s = window.vectorforge.store; return s.get(s.selection[0]).type === 'path'; }));

// ── Outset 1px keeps a rectangle a rectangle
await W(() => { const a = window.vectorforge, s = a.store; s.update(s.selection[0], { style: { fills: undefined } }, true); s.commit('x'); });
const span0 = await W(() => { const s = window.vectorforge.store, n = s.get(s.selection[0]), xs = n.d[0].nodes.map((a) => a.x), ys = n.d[0].nodes.map((a) => a.y); return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]; });
await W(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Outset 1px').click()); await wait(150);
const out = await W(() => { const s = window.vectorforge.store, n = s.get(s.selection[0]); return { n: n.d[0].nodes.length, xs: n.d[0].nodes.map((a) => a.x), ys: n.d[0].nodes.map((a) => a.y), curves: n.d[0].nodes.some((a) => a.ix !== a.x || a.ox !== a.x) }; });
check('Outset keeps 4 straight nodes', out.n === 4 && !out.curves, JSON.stringify(out));
check('…1px out on every side', Math.abs(Math.max(...out.xs) - Math.min(...out.xs) - span0[0] - 2) < 0.01 && Math.abs(Math.max(...out.ys) - Math.min(...out.ys) - span0[1] - 2) < 0.01, JSON.stringify(span0));

check('No page errors', errors.length === 0, errors.join('\n'));
await browser.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
