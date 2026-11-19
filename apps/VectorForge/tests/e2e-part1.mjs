// Headless check of the Part 1 list: New Document and Align panel fit, number boxes (caps, drag rate, spikes),
// tooltips, Inkscape-style leaving of modes (double-click on empty space), node transform handles, node commands,
// selected live corners, object-to-object snapping, the per-tool controls bar and the contextual bar's properties.
// Usage: npm run build && npm run preview, then: node tests/e2e-part1.mjs [url]   (CHROME=/path/to/chrome)
import puppeteer from 'puppeteer-core';
const url = process.argv[2] ?? 'http://localhost:4173/';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.stack ?? e.message}`));
await page.goto(url, { waitUntil: 'networkidle0' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
await wait(400);
const W = (fn, ...args) => page.evaluate(fn, ...args);
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };
const key = async (k, mods = []) => { for (const m of mods) await page.keyboard.down(m); await page.keyboard.press(k); for (const m of mods) await page.keyboard.up(m); };
const rect = (sel) => W((sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; }, sel);

// ── New Document fits its window (title bar, body and resize corner line up)
await key('n', ['Control']); await wait(300);
const modal = await rect('.modal:has(> .ndx.dialog)'), body = await rect('.ndx.dialog'), head = await rect('.modal:has(> .ndx.dialog) > header');
check('New Document body inside its window', body && modal && Math.abs(body.r - modal.r) < 2 && body.b <= modal.b + 1, JSON.stringify({ modal, body }));
check('New Document title bar as wide as the body', head && Math.abs(head.w - body.w) < 3);
const btn = await rect('.ndx-btns .btn:last-child'), rz = await rect('.modal:has(> .ndx.dialog) > .modal-rz');
check('Close button clear of the resize corner', btn && rz && (btn.r <= rz.x || btn.b <= rz.y));
await key('Escape'); await wait(200);

// ── Align and Distribute › Circular stays inside the panel
await W(() => window.vectorforge.host.open('transformalign')); await wait(300);
await page.click('.dd.al-mode .dd-arrow'); await wait(200);
await W(() => { const it = [...document.querySelectorAll('*')].filter((e) => e.children.length <= 2 && e.textContent.trim() === 'Circular' && !e.closest('.dd.al-mode')).pop(); const b = it?.closest('button,[class*=item]') ?? it; ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach((t) => b.dispatchEvent(new MouseEvent(t, { bubbles: true }))); });
await wait(300);
const ar = await W(() => { const f = document.querySelector('.ar.in-panel'); const host = f?.parentElement; const b = f?.querySelector('.row > .btn'); if (!f || !b) return null; const fr = host.getBoundingClientRect(), br = b.getBoundingClientRect(); const lab = b.querySelector('span').getBoundingClientRect(), ic = b.querySelector('svg').getBoundingClientRect(); return { inside: br.right <= fr.right + 1, sameLine: Math.abs((lab.top + lab.bottom) / 2 - (ic.top + ic.bottom) / 2) < 3 }; });
check('Circular arrange fits the panel', ar?.inside, JSON.stringify(ar));
check('Arrange button icon and label on one line', ar?.sameLine);

// ── Empty document, 100 %
await W(() => { const a = window.vectorforge; const L = Object.values(a.store.doc.nodes).find((n) => n.type === 'layer'); a.store.load({ ...a.store.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] }); const vp = a.editor.viewport; vp.zoom = 1; vp.panX = 60; vp.panY = 40; a.editor.requestRender(); });
await wait(200);
const box = await (await page.$('canvas.vf-canvas')).boundingBox();
const S = (x, y) => [box.x + x, box.y + y];
const drag = async (a, b, n = 10, hold = false) => { await page.mouse.move(...S(...a)); await page.mouse.down(); for (let i = 1; i <= n; i++) await page.mouse.move(...S(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n)); if (!hold) await page.mouse.up(); };
const click = async (x, y) => { await page.mouse.click(...S(x, y)); };
const st = () => W(() => { const a = window.vectorforge, t = a.editor.tool; return { tool: t.id, sel: a.store.selection.length, nodes: t.sel ? t.sel.size : null, xf: t.xfMode }; });
// World (doc) → canvas-local screen
const sc = (x, y) => [x + 60, y + 40];

await key('r'); await wait(80);
await drag(sc(100, 100), sc(300, 250)); await wait(200);
const rectTop = await W(() => document.querySelectorAll('.panel-body.controlbar .nb').length);
check('Rectangle tool shows W, H and each corner of the rectangle', rectTop >= 7, String(rectTop));
await key('s'); await wait(200);

// ── Number boxes: caps from the property, sane drag rate, spikes ignored
const nb = await W(() => {
  const a = window.vectorforge;
  const el = [...document.querySelectorAll('.taskbar .tb-prop')].find((e) => e.dataset.id === 'prop:opacity');
  const box = el?.querySelector('.nb'); const o = box?.__nb?.o;
  return o ? { min: o.min, max: o.max, rate: null, opacity: a.store.get(a.store.selection[0]).style.opacity } : null;
});
check('Opacity box is capped 0–100 %', nb?.min === 0 && nb?.max === 100, JSON.stringify(nb));
{
  const inp = await page.$('.taskbar .tb-prop[data-id="prop:opacity"] input');
  const ib = await inp.boundingBox();
  await page.mouse.move(ib.x + 10, ib.y + ib.height / 2); await page.mouse.down();
  for (let i = 1; i <= 40; i++) await page.mouse.move(ib.x + 10 - i * 5, ib.y + ib.height / 2);
  const mid = await W(() => { const a = window.vectorforge; return a.store.get(a.store.selection[0]).style.opacity; });
  await page.mouse.up(); await wait(100);
  const op = await W(() => { const a = window.vectorforge; return a.store.get(a.store.selection[0]).style.opacity; });
  check('Opacity drag updates live while dragging', mid < 1, String(mid));
  check('Dragging 200 px left gives about half opacity, never below 0', op >= 0 && op > 0.3 && op < 0.7, String(op));
  await key('z', ['Control']); await wait(100);
}
const spike = await W(() => {
  const el = document.querySelector('.taskbar .tb-prop[data-id="prop:opacity"] .nb-lab, .taskbar .tb-prop[data-id="prop:opacity"] label');
  if (!el) return 'no label';
  const a = window.vectorforge, id = a.store.selection[0];
  const before = a.store.get(id).style.opacity;
  el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10, pointerId: 1 }));
  document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, movementX: -30000, clientX: 10, clientY: 10, pointerId: 1 }));
  const after = a.store.get(id).style.opacity;
  document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
  return [before, after];
});
check('A movementX spike is ignored', Array.isArray(spike) && spike[0] === spike[1], JSON.stringify(spike));

// ── Tooltips: no native title anywhere up the chain while hovering
const nested = await W(() => { const lab = document.querySelector('.taskbar .tb-prop[data-id="prop:opacity"] .nb-lab, .taskbar .tb-prop[data-id="prop:opacity"] label'); return !!lab; });
if (nested) {
  const lab = await page.$('.taskbar .tb-prop[data-id="prop:opacity"] label');
  const lb = await lab.boundingBox();
  await page.mouse.move(lb.x + 3, lb.y + 3); await wait(100);
  const titles = await W(() => { const lab = document.querySelector('.taskbar .tb-prop[data-id="prop:opacity"] label'); const out = []; for (let e = lab; e; e = e.parentElement) if (e.getAttribute('title')) out.push(e.className); return out; });
  check('Hovering holds every title up the chain (no system tooltip)', titles.length === 0, JSON.stringify(titles));
  await page.mouse.move(...S(700, 500)); await wait(100);
  const back = await W(() => !!document.querySelector('.taskbar .tb-prop[data-id="prop:opacity"] label')?.getAttribute('title'));
  check('Titles come back when the pointer leaves', back);
}

// ── Contextual bar: fill, stroke, opacity, corners
const tb = await W(() => [...document.querySelectorAll('.taskbar .tb-prop')].map((e) => e.dataset.id));
check('Contextual bar has fill, stroke, opacity and corners', ['prop:fill', 'prop:strokeColor', 'prop:opacity', 'prop:corners'].every((k) => tb.includes(k)), JSON.stringify(tb));
const cornerBoxes = await W(() => document.querySelectorAll('.taskbar .tb-corners .nb').length);
check('Four corner boxes', cornerBoxes === 4);

// ── Top bar: no fill / stroke / opacity there; per-tool actions
const topHasColor = await W(() => !!document.querySelector('.panel-body.controlbar .ci'));
check('Tool controls bar has no fill/stroke boxes', !topHasColor);
const selActs = await W(() => document.querySelectorAll('.panel-body.controlbar .cb-act').length);
check('Selector shows its actions (select, rotate, flip, z-order)', selActs >= 10, String(selActs));

// ── Live corners: click selects one corner, Shift+click adds, drag moves them by the same amount
await W(() => { const a = window.vectorforge, id = a.store.selection[0]; a.store.update(id, { radius: [10, 30, 0, 0] }); a.store.commit('r'); });
await wait(150);
const widgets = await W(() => { const a = window.vectorforge, t = a.editor.tool; return t.widgets().map((w) => { const p = a.editor.viewport.toScreen(w.world); return { i: w.i, x: p.x, y: p.y }; }); });
const wTL = widgets.find((w) => w.i === 0), wTR = widgets.find((w) => w.i === 1);
await click(wTL.x, wTL.y); await wait(100);
await page.keyboard.down('Shift'); await click(wTR.x, wTR.y); await page.keyboard.up('Shift'); await wait(100);
const picked = await W(() => window.vectorforge.editor.tool.widgets().filter(() => true).length);
void picked;
await drag([wTL.x, wTL.y], [wTL.x + 8, wTL.y + 8], 8); await wait(150);
const radii = await W(() => { const a = window.vectorforge; return a.store.get(a.store.selection[0]).radius.map((r) => Math.round(r)); });
check('Selected corners move together, each from its own radius', radii[0] > 10 && radii[1] > 30 && radii[1] - radii[0] === 20 && radii[2] === 0, JSON.stringify(radii));
await key('Escape'); await wait(100);

// ── Selection tool: a single click on empty space keeps the selection, a double-click lets go
await click(800, 520); await wait(500);
check('Single click on empty space keeps the selection', (await st()).sel === 1);
await page.mouse.click(...S(800, 520), { count: 2 }); await wait(200);
check('Double-click on empty space deselects', (await st()).sel === 0);

// ── Node tool: click then rubber band does not leave the tool; double-click on empty space does
await click(...sc(200, 175)); await wait(100);
await key('n'); await wait(150);
await click(800, 520); await wait(80);
await drag(sc(80, 80), sc(320, 270)); await wait(200);
let s1 = await st();
check('Click then rubber band right away stays in the Node tool', s1.tool === 'direct' && s1.nodes >= 4, JSON.stringify(s1));
await click(800, 520); await wait(500);
s1 = await st();
check('A single click on empty space only lets go of the nodes', s1.tool === 'direct' && s1.sel === 1 && s1.nodes === 0, JSON.stringify(s1));
await drag(sc(80, 80), sc(320, 270)); await wait(200);
const hs = await W(() => window.vectorforge.editor.tool.nodeHandles().map((h) => ({ u: h.h.u, v: h.h.v, x: h.p.x, y: h.p.y })));
check('Transform handles around the selected nodes', hs.length === 8, String(hs.length));
const right = hs.find((h) => h.u === 1 && h.v === 0.5);
await drag([right.x, right.y], [right.x - 100, right.y]); await wait(200);
const xs = await W(() => { const a = window.vectorforge, n = a.store.get(a.store.selection[0]); return n.d[0].nodes.map((p) => Math.round(p.x)); });
check('Dragging a side handle inward pulls the nodes together', Math.max(...xs) - Math.min(...xs) === 100, JSON.stringify(xs));
const n0 = await W(() => { const a = window.vectorforge; return a.store.get(a.store.selection[0]).d[0].nodes.length; });
await W(() => window.vectorforge.editor.tool.nodeAction('insert')); await wait(50);
await W(() => window.vectorforge.editor.tool.nodeAction('insert')); await wait(50);
const n1 = await W(() => { const a = window.vectorforge, t = a.editor.tool; return [a.store.get(a.store.selection[0]).d[0].nodes.length, t.sel.size]; });
check('Insert twice keeps old and new selected and doubles again', n1[0] === n0 * 4 && n1[1] === n1[0], JSON.stringify([n0, n1]));
await W(() => { const t = window.vectorforge.editor.tool; const id = window.vectorforge.store.selection[0]; t.sel = new Set([`${id}|0|0`, `${id}|0|1`, `${id}|0|2`]); t.nodeAction('join'); });
const n2 = await W(() => { const a = window.vectorforge; return a.store.get(a.store.selection[0]).d[0].nodes.length; });
check('Join merges neighboring nodes into one', n2 === n1[0] - 2, String(n2));
const nodeActs = await W(() => document.querySelectorAll('.panel-body.controlbar .cb-act').length);
check('Node tool shows its actions in the tool controls bar', nodeActs >= 14, String(nodeActs));
await page.mouse.click(...S(800, 520), { count: 2 }); await wait(250);
s1 = await st();
check('Double-click on empty space goes back to the Selection tool, keeping the path', s1.tool === 'select' && s1.sel === 1, JSON.stringify(s1));

// ── Snapping: a node of the moved object lands on another object's node / segment midpoint
await W(() => { const a = window.vectorforge; const L = Object.values(a.store.doc.nodes).find((n) => n.type === 'layer'); a.store.load({ ...a.store.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] }); const vp = a.editor.viewport; vp.zoom = 1; vp.panX = 60; vp.panY = 40; a.editor.requestRender(); });
await wait(150);
await key('r'); await wait(80);
await drag(sc(100, 100), sc(300, 250)); await wait(100);
await drag(sc(450, 350), sc(520, 420)); await wait(100);
await key('s'); await wait(100);
const big = await W(() => { const a = window.vectorforge; const n = Object.values(a.store.doc.nodes).filter((n) => n.type === 'rect').sort((p, q) => q.w - p.w)[0]; const m = a.store.worldMatrix(n.id); return { x: m[4], y: m[5], w: n.w, h: n.h }; });
const mid = [big.x + big.w, big.y + big.h / 2];
// Grab the small one in the middle and bring its top-left corner 3 px off the big one's right-edge midpoint (300, 175).
await drag(sc(485, 385), sc(485 - (450 - mid[0]) + 3, 385 - (350 - mid[1]) + 2), 12, true); await wait(150);
const hint = await W(() => window.vectorforge.editor.snapper.hint);
await page.mouse.up(); await wait(150);
const pos = await W(() => { const a = window.vectorforge, m = a.store.worldMatrix(a.store.selection[0]); return [Math.round(m[4] * 100) / 100, Math.round(m[5] * 100) / 100]; });
check('Corner snaps onto the other object’s line midpoint', pos[0] === mid[0] && pos[1] === mid[1], JSON.stringify([pos, mid]));
check('Snap label names what snapped to what', /to line midpoint/.test(hint?.text ?? ''), hint?.text);

check('No page errors', errors.length === 0, errors.join('\n'));
await browser.close();
process.exit(fails ? 1 : 0);
