// Headless check of the Libraries panel, the movable panel strip (icons / names / expanded), the movable swatch bar,
// the scrolling limit, Go to, reopening on Home, and the geometry engine badge.
// Usage: npm run build && npm run preview, then: node tests/e2e-library.mjs [url]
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
await new Promise((r) => setTimeout(r, 600));
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const W = (fn, ...args) => page.evaluate(fn, ...args);
const shot = (n) => page.screenshot({ path: `${out}${n}.png` });
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };
await wait(400);
const rects = () => W(() => Object.values(window.vectorforge.store.doc.nodes).filter((n) => n.type === 'rect').length);
let box = await (await page.$('canvas.vf-canvas')).boundingBox();

check('Geometry engine badge says WASM', (await W(() => document.querySelector('.statusbar .badge')?.textContent)) === 'WASM');

// ── Panel strip: icons, names, expanded ──
check('Strip lists its panels packed together', (await W(() => document.querySelectorAll('.qstrip .qs-btn').length === 4 && document.querySelectorAll('.qstrip .qs-grp').length === 1)));
await W(() => window.vectorforge.host.setStrip({ stripMode: 'names', stripW: 150 }));
await wait();
check('Names mode shows the panel names', (await W(() => [...document.querySelectorAll('.qstrip .qs-name')].map((e) => e.textContent).join())).includes('Libraries'));
await W(() => document.querySelector('.qs-arrow').click());
await wait();
check('The top arrow expands every panel', (await W(() => document.querySelector('.qstrip').dataset.mode === 'expanded' && document.querySelectorAll('.qstrip .qs-grp > .dock-body > *').length === 4)));
await shot('l0-strip-expanded');
await W(() => document.querySelector('.qs-arrow').click());
await wait();
check('The arrow folds back to the mode it had', (await W(() => document.querySelector('.qstrip').dataset.mode)) === 'names');
await W(() => window.vectorforge.host.setStrip({ stripMode: 'icons' }));
// Drag Pathfinder far below the last button: it goes to the end of the list, with no gap.
const pf = await (await page.$('.qs-btn[data-panel="pathfinder"]')).boundingBox();
const sb = await (await page.$('.qstrip .qs-body')).boundingBox();
await page.mouse.move(pf.x + pf.width / 2, pf.y + pf.height / 2); await page.mouse.down();
for (let i = 1; i <= 8; i++) await page.mouse.move(pf.x + pf.width / 2, pf.y + pf.height / 2 + (sb.y + sb.height - 20 - pf.y) * i / 8);
await page.mouse.up(); await wait();
const moved = await W(() => window.vectorforge.host.layout.strip);
check('Dropped far below: it goes to the end, with no gaps', moved.join() === 'fillstroke,transformalign,library,pathfinder', JSON.stringify(moved));
// Move the strip to the left window edge with its grip.
const sg = await (await page.$('.bar-wrap.strip .bar-grip')).boundingBox();
await page.mouse.move(sg.x + sg.width / 2, sg.y + 4); await page.mouse.down();
for (let i = 1; i <= 12; i++) await page.mouse.move(sg.x + (4 - sg.x) * i / 12, sg.y + 200 * i / 12);
await page.mouse.up(); await wait();
const sl = await W(() => [window.vectorforge.host.layout.stripSlot, document.querySelector('.bar-wrap.strip').getBoundingClientRect().left].join());
check('The strip docks at the left edge (beside the Tools panel)', sl === '0,' + await W(() => document.querySelector('.bar-wrap.tools').getBoundingClientRect().width), sl);
check('Its pop-outs open to the right', await W(() => { window.vectorforge.host.open('pathfinder'); return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => { const p = document.querySelector('.pop-panel[data-panel="pathfinder"]').getBoundingClientRect(), s = document.querySelector('.qstrip').getBoundingClientRect(); r(p.left >= s.right - 1); }))); }));
await W(() => window.vectorforge.host.close('pathfinder'));

// ── Swatch bar: top or bottom, in any order with the other bars ──
await W(() => window.vectorforge.dropBar('swatch', 'top', { x: 0, y: 0 }, 0));
await wait();
const ord = () => W(() => [...document.querySelector('.bar-dock.top').children].map((w) => (w.classList.contains('commands') ? 'commands' : w.classList.contains('swatch') ? 'swatch' : 'control')).join());
const o1 = await ord();
check('Swatch bar moves to the top, first', o1 === 'swatch,commands,control', o1);
await W(() => window.vectorforge.dropBar('swatch', 'top', { x: 0, y: 0 }, 1));
await wait();
const o2 = await ord();
check('…and between the commands and the tool controls', o2 === 'commands,swatch,control', o2);
const sw = await (await page.$('.bar-wrap.swatch .bar-grip')).boundingBox();
await page.mouse.move(sw.x + 4, sw.y + sw.height / 2); await page.mouse.down();
for (let i = 1; i <= 12; i++) await page.mouse.move(sw.x + 4 + 200 * i / 12, sw.y + (880 - sw.y) * i / 12);
await page.mouse.up(); await wait();
check('Dragging its grip down docks it at the bottom', (await W(() => window.vectorforge.host.layout.swatchAt + ':' + document.querySelector('.bar-wrap.swatch').parentElement.className)) === 'bottom:bar-dock bottom');
await shot('l1-bars');

// ── Libraries: save, place, drag in and out ──
box = await (await page.$('canvas.vf-canvas')).boundingBox();
await W(() => { const a = window.vectorforge; const L = Object.values(a.store.doc.nodes).find((n) => n.type === 'layer'); a.store.load({ ...a.store.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] }); });
await W(() => document.activeElement?.blur());
await page.keyboard.press('r');
await page.mouse.move(box.x + 300, box.y + 300); await page.mouse.down(); await page.mouse.move(box.x + 360, box.y + 340, { steps: 6 }); await page.mouse.up();
await page.keyboard.press('s');
await W(() => window.vectorforge.keys.run('object.saveToLibrary'));
await wait(700);
check('Save to Library adds the selection with a thumbnail', await W(() => { const it = document.querySelector('.lib-item'); return !!it && !!it.querySelector('img'); }));
await W(() => document.querySelector('.lib-item').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
await wait();
check('Double-click places a copy', (await rects()) === 2);
// Drag the item onto the canvas.
const li = await (await page.$('.lib-item')).boundingBox();
await page.mouse.move(li.x + 20, li.y + 20); await page.mouse.down();
for (let i = 1; i <= 10; i++) await page.mouse.move(li.x + 20 + (box.x + 200 - li.x - 20) * i / 10, li.y + 20 + (box.y + 500 - li.y - 20) * i / 10);
await page.mouse.up(); await wait();
const placed = await W(() => { const a = window.vectorforge, sel = a.store.get(a.store.selection[0]), id = sel.libLink ? sel.children[0] : sel.id; const p = a.editor.viewport.toWorld({ x: 200, y: 500 }); const n = a.store.get(id), m = a.store.worldMatrix(id); const cx = m[0] * n.w / 2 + m[2] * n.h / 2 + m[4], cy = m[1] * n.w / 2 + m[3] * n.h / 2 + m[5]; return { n: Object.values(a.store.doc.nodes).filter((x) => x.type === 'rect').length, dx: Math.abs(cx - p.x) < 2, dy: Math.abs(cy - p.y) < 2, cx, cy, p }; });
check('Dragging an item onto the canvas places it under the pointer', placed.n === 3 && placed.dx && placed.dy, JSON.stringify(placed));
check('…as a plain copy (not linked)', await W(() => { const a = window.vectorforge; return !a.store.get(a.store.selection[0])?.libLink; }));
// Drag an object from the canvas onto the panel: saved there, and it stays where it was.
await W(() => { const a = window.vectorforge; a.store.setSelection([Object.values(a.store.doc.nodes).find((x) => x.type === 'rect').id]); });
const before = await W(() => { const a = window.vectorforge, n = a.store.get(a.store.selection[0]); return [n.transform.x, n.transform.y].join(); });
const o = await W(() => { const a = window.vectorforge, n = a.store.get(a.store.selection[0]); const p = a.editor.viewport.toScreen({ x: n.transform.x + 10, y: n.transform.y + 10 }); return [p.x, p.y]; });
const lp = await (await page.$('.lib-list')).boundingBox();
await page.mouse.move(box.x + o[0], box.y + o[1]); await page.mouse.down();
for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + o[0] + (lp.x + 40 - box.x - o[0]) * i / 12, box.y + o[1] + (lp.y + 40 - box.y - o[1]) * i / 12);
await page.mouse.up(); await wait(700);
check('Dragging objects onto the panel saves them', (await W(() => document.querySelectorAll('.lib-item').length)) === 2);
check('…and they stay where they were', (await W(() => { const a = window.vectorforge, n = a.store.get(a.store.selection[0]); return [n.transform.x, n.transform.y].join(); })) === before);
await shot('l2-library');
await page.reload({ waitUntil: 'networkidle0' }); await wait(800);
check('Libraries are kept across sessions', (await W(() => { window.vectorforge.host.open('library'); return new Promise((r) => setTimeout(() => r(document.querySelectorAll('.lib-item').length), 300)); })) === 2);
await W(() => { const a = window.vectorforge; if (a.docs.home) a.docs.switchTo(a.docs.index); });
await wait();

// ── Scrolling limit and Go to ──
const lim = await W(() => { const a = window.vectorforge, vp = a.editor.viewport; vp.panX = -1e7; vp.panY = 1e7; vp.zoom = 0.0001; a.editor.renderer && a.canvas.render(); const c = vp.toWorld({ x: vp.width / 2, y: vp.height / 2 }); return { x: c.x - a.store.doc.width / 2, z: vp.zoom, mz: Math.max(vp.width, vp.height) / 60000 }; });
check('The view stays within 30,000 of the page and zooms out no further', Math.abs(lim.x - 30000) < 1 && Math.abs(lim.z - lim.mz) < 1e-9, JSON.stringify(lim));
const go = await W(async () => {
  const a = window.vectorforge, s = a.store;
  const id = Object.values(s.doc.nodes).find((x) => x.type === 'rect').id;
  a.editor.viewport.panX += 5000; a.canvas.render();
  const row = document.querySelector(`.layer-row[data-id="${id}"]`) ?? (a.host.open('layers'), await new Promise((r) => setTimeout(r, 200)), document.querySelector(`.layer-row[data-id="${id}"]`));
  row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 600, clientY: 300 }));
  await new Promise((r) => setTimeout(r, 100));
  const item = [...document.querySelectorAll('.cm .cm-item')].find((b) => b.textContent.trim().startsWith('Go to'));
  if (!item) return 'no item';
  item.click();
  const n = s.get(id), vp = a.editor.viewport, c = vp.toWorld({ x: vp.width / 2, y: vp.height / 2 });
  const m = s.worldMatrix(id), cx = m[0] * n.w / 2 + m[2] * n.h / 2 + m[4], cy = m[1] * n.w / 2 + m[3] * n.h / 2 + m[5];
  return Math.abs(c.x - cx) < 1 && Math.abs(c.y - cy) < 1 ? true : JSON.stringify({ c, cx, cy });
});
check('Layers › Go to centers the view on the object', go === true, String(go));

// ── Reopening after closing everything: Home, nothing opened ──
await W(() => { const a = window.vectorforge; for (let i = a.docs.count - 1; i >= 0; i--) { a.docs.markClean?.(); a.docs.close(i, () => a.blankDoc()); } });
await wait(400);
await W(() => window.vectorforge.autosave());
await wait(400);
await page.reload({ waitUntil: 'networkidle0' }); await wait(900);
check('An app left empty reopens on Home with no document', await W(() => document.body.classList.contains('vf-home') && !document.querySelector('.doc-tab')));

check('No page errors', errors.length === 0, errors.join('\n'));
await browser.close();
process.exit(fails ? 1 : 0);
