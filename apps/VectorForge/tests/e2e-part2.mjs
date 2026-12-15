// Headless check of the Part 2 list: emptying the panel strip, the command chooser, dock columns side by side and
// folded to icons, Layers keys while hovering, Home after closing everything, the task bar under the selection,
// node-tool path dragging, Shift on handles and Stroke to Path.
// Usage: npm run build && npm run preview, then: node tests/e2e-part2.mjs [url]   (CHROME=/path/to/chrome)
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
const L = () => W(() => JSON.parse(JSON.stringify(window.vectorforge.host.layout)));

// ── Strip: closing every panel in expanded mode doesn't break the panels; dropping onto the empty strip works
await page.click('.qs-arrow'); await wait();
for (let i = 0; i < 4; i++) { await W(() => document.querySelector('.qstrip .qs-grp .head-btns button:last-child')?.click()); await wait(); }
check('Strip emptied without errors', (await L()).strip.length === 0 && errors.length === 0, errors.join(' | '));
check('Docked panels still shown', await W(() => !!document.querySelector('.dock.right .dock-group .dock-body > *')));
{
  const tab = await page.evaluateHandle(() => [...document.querySelectorAll('.dock.right .dock-tab')].find((t) => t.textContent === 'Layers'));
  const tb = await tab.boundingBox();
  await page.mouse.move(tb.x + 10, tb.y + 5); await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(tb.x + 10 - i * 10, tb.y + 5 + i * 20);
  // The empty strip shows only once the drag comes near where it sits: against the right dock.
  const edge = await W(() => document.querySelector('.dock.right').getBoundingClientRect().left);
  await page.mouse.move(edge - 20, 300, { steps: 6 }); await wait(100);
  const sr = await W(() => { const r = document.querySelector('.qstrip').getBoundingClientRect(); return [r.x + r.width / 2, r.y + 200]; });
  await page.mouse.move(sr[0], sr[1]); await wait(100); await page.mouse.up(); await wait();
  check('A panel dropped on the empty strip lands there', (await L()).strip.includes('layers'), JSON.stringify((await L()).strip));
}
await W(() => window.vectorforge.host.resetWorkspace()); await wait();

// ── Command chooser: search on top, category filter, bold headings, every row has an icon, buttons at the bottom
await W(() => window.vectorforge.taskbar.customize()); await wait(400);
const cc = await W(() => {
  const box = document.querySelector('.cmdc'), list = box.querySelector('.cmdc-list'), foot = box.querySelector('.cmdc-foot'), top = box.querySelector('.cmdc-top');
  const rows = [...list.querySelectorAll('.cmdc-row')];
  return { order: top.getBoundingClientRect().bottom <= list.getBoundingClientRect().top && list.getBoundingClientRect().bottom <= foot.getBoundingClientRect().top, inside: foot.getBoundingClientRect().bottom <= box.getBoundingClientRect().bottom + 1,
    heads: [...list.querySelectorAll('.cmdc-head')].map((h) => h.textContent), allIcons: rows.every((r) => r.querySelector('svg')), rows: rows.length };
});
check('Chooser: search on top, list, buttons at the bottom', cc.order && cc.inside, JSON.stringify(cc));
check('Chooser: Properties and command categories as headings', cc.heads.includes('Properties') && cc.heads.includes('Tools') && cc.heads.includes('File'), cc.heads.join());
check('Chooser: every row has an icon', cc.allIcons, String(cc.rows));
await page.keyboard.press('Escape'); await wait();

// ── Dock columns: a second column beside the first, fold one to icons, pop a panel out of it
{
  const tab = await page.evaluateHandle(() => [...document.querySelectorAll('.dock.right .dock-tab')].find((t) => t.textContent === 'Layers'));
  const tb = await tab.boundingBox();
  await page.mouse.move(tb.x + 10, tb.y + 5); await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(tb.x + 10 - i * 10, tb.y + 5 + i * 20);
  const slot = await W(() => { const r = document.querySelector('.dock.right > .dock-newcol').getBoundingClientRect(); return [r.x + r.width / 2, r.y + 300]; });
  await page.mouse.move(...slot); await wait(100); await page.mouse.move(slot[0] + 1, slot[1]); await wait(100); await page.mouse.up(); await wait();
  const l = await L();
  check('Dropping on the new-column slot makes a second column', l.rightCols?.length === 1 && l.rightCols[0].groups[0].tabs[0] === 'layers', JSON.stringify(l.rightCols));
  await W(() => [...document.querySelectorAll('.dock.right .dock-col')].pop().querySelector('.dock-fold').click()); await wait();
  check('A column folds to icons', (await L()).right.collapsed === true && await W(() => !!document.querySelector('.dock-col.iconic .qs-btn')));
  await W(() => { const b = document.querySelector('.dock-col.iconic .qs-btn'); b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 5, clientY: 5 })); window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 5, clientY: 5 })); });
  await wait();
  check('Clicking an icon pops its panel out', (await L()).colOpen?.length === 1 && await W(() => !!document.querySelector('.pop-panel')));
  await W(() => window.vectorforge.host.resetWorkspace()); await wait();
}

// ── Canvas: empty document at 100 %
await W(() => { const a = window.vectorforge; const L = Object.values(a.store.doc.nodes).find((n) => n.type === 'layer'); a.store.load({ ...a.store.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] }); const vp = a.editor.viewport; vp.zoom = 1; vp.panX = 60; vp.panY = 40; a.editor.requestRender(); });
await wait();
const box = await (await page.$('canvas.vf-canvas')).boundingBox();
const S = (x, y) => [box.x + x + 60, box.y + y + 40];
const drag = async (a, b, n = 10) => { await page.mouse.move(...S(...a)); await page.mouse.down(); for (let i = 1; i <= n; i++) await page.mouse.move(...S(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n)); await page.mouse.up(); };
await page.keyboard.press('r'); await wait(80);
await drag([100, 100], [300, 250]); await wait();
await page.keyboard.press('s'); await wait();
// Task bar under the object
const tbPos = await W(() => { const t = document.querySelector('.taskbar').getBoundingClientRect(), a = window.vectorforge, b = a.selectionBounds(), c = a.canvas.el.getBoundingClientRect(); return { top: t.top - c.top, bottom: b.y + b.h + a.editor.viewport.panY }; });
check('Task bar sits right under the selection', tbPos.top > tbPos.bottom && tbPos.top < tbPos.bottom + 80, JSON.stringify(tbPos));
// Select tool: a press inside the box of an unfilled object (not on its outline) doesn't grab it
await W(() => { const a = window.vectorforge, id = a.store.selection[0]; a.store.update(id, { style: { ...a.store.get(id).style, fill: { type: 'none' } } }); a.store.commit('nofill'); });
const x0 = await W(() => window.vectorforge.store.worldMatrix(window.vectorforge.store.selection[0])[4]);
await drag([200, 175], [260, 200]); await wait();
const x1 = await W(() => { const a = window.vectorforge; const id = Object.values(a.store.doc.nodes).find((n) => n.type === 'rect').id; return a.store.worldMatrix(id)[4]; });
check('Empty inside of an unfilled shape is not a handle', x0 === x1, `${x0} → ${x1}`);
// Node tool: drag a segment of a path that isn't selected yet
await W(() => window.vectorforge.store.setSelection([])); await page.keyboard.press('n'); await wait();
await drag([200, 100], [200, 70]); await wait();
const bent = await W(() => { const a = window.vectorforge, id = a.store.selection[0], n = id && a.store.get(id); return n?.type === 'path' ? n.d[0].nodes.some((p) => Math.abs(p.oy - p.y) > 1 || Math.abs(p.iy - p.y) > 1) : n?.type; });
check('Node tool: dragging an unselected path’s outline bends it', bent === true, String(bent));
// Shift on a handle: both handles keep their directions, lengths change together
const hand = await W(() => {
  const a = window.vectorforge, id = a.store.selection[0], n = a.store.get(id), t = a.editor.tool;
  const i = n.d[0].nodes.findIndex((p) => Math.abs(p.ox - p.x) + Math.abs(p.oy - p.y) > 1 && Math.abs(p.ix - p.x) + Math.abs(p.iy - p.y) > 1);
  const k = i >= 0 ? i : 0, p = n.d[0].nodes[k];
  if (i < 0) { p.ix = p.x - 30; p.iy = p.y; p.ox = p.x + 20; p.oy = p.y; a.store.changed(id); }
  t.sel = new Set([`${id}|0|${k}`]); a.editor.requestRender();
  const q = a.store.get(id).d[0].nodes[k], m = a.store.worldMatrix(id), vp = a.editor.viewport;
  const s = vp.toScreen({ x: m[0] * q.ox + m[2] * q.oy + m[4], y: m[1] * q.ox + m[3] * q.oy + m[5] });
  return { k, s, lin: Math.hypot(q.ix - q.x, q.iy - q.y), lout: Math.hypot(q.ox - q.x, q.oy - q.y), din: Math.atan2(q.iy - q.y, q.ix - q.x) };
});
await wait();
{
  const cb = await (await page.$('canvas.vf-canvas')).boundingBox();
  await page.keyboard.down('Shift');
  await page.mouse.move(cb.x + hand.s.x, cb.y + hand.s.y); await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(cb.x + hand.s.x + i * 4, cb.y + hand.s.y + i * 3);
  await page.mouse.up(); await page.keyboard.up('Shift'); await wait();
}
const after = await W((k) => { const a = window.vectorforge, q = a.store.get(a.store.selection[0]).d[0].nodes[k]; return { lin: Math.hypot(q.ix - q.x, q.iy - q.y), lout: Math.hypot(q.ox - q.x, q.oy - q.y), din: Math.atan2(q.iy - q.y, q.ix - q.x) }; }, hand.k);
check('Shift+drag a handle: the other keeps its direction and grows by the same amount', Math.abs(after.din - hand.din) < 1e-6 && Math.abs((after.lin - hand.lin) - (after.lout - hand.lout)) < 0.5 && after.lout !== hand.lout, JSON.stringify([hand, after]));

// ── Stroke to Path: a stroked, filled rectangle becomes a group of Fill and Stroke
await page.keyboard.press('s'); await wait();
await W(() => { const a = window.vectorforge; const L = Object.values(a.store.doc.nodes).find((n) => n.type === 'layer'); a.store.load({ ...a.store.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] }); });
await page.keyboard.press('r'); await wait(80);
await drag([100, 100], [300, 250]); await wait();
await W(() => { const a = window.vectorforge, id = a.store.selection[0]; a.store.update(id, { style: { ...a.store.get(id).style, stroke: { type: 'solid', color: '#ff0000', alpha: 1 }, strokeWidth: 10, lineJoin: 'miter' } }); a.store.commit('s'); a.keys.run('path.strokeToPath'); });
await wait();
const stp = await W(() => { const a = window.vectorforge, g = a.store.get(a.store.selection[0]); return { type: g.type, kids: g.children?.map((c) => [a.store.get(c).name, a.store.get(c).style.fill.type, a.store.get(c).style.stroke.type]) }; });
check('Stroke to Path makes a group of Fill and Stroke', stp.type === 'group' && stp.kids?.length === 2 && stp.kids[1][0] === 'Stroke' && stp.kids[1][1] === 'solid' && stp.kids[1][2] === 'none', JSON.stringify(stp));

// ── Home after closing everything (and it stays so after a reload)
await W(() => { const a = window.vectorforge; while (a.docs.count) { a.docs.cur && (a.docs.cur.dirty = false); a.keys.run('file.close'); } });
await wait(500);
check('Closing every document shows Home', await W(() => window.vectorforge.docs.home && window.vectorforge.docs.count === 0));
await page.reload({ waitUntil: 'networkidle0' }); await wait(800);
check('…and the next start is Home with no new document', await W(() => window.vectorforge.docs.home && window.vectorforge.docs.count === 0));

check('No page errors', errors.length === 0, errors.join('\n'));
await browser.close();
process.exit(fails ? 1 : 0);
