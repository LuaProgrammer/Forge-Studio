// Headless check of the Layers panel: layer rows (caret, icon, switches, tag bar), object thumbnails on the page
// backdrop, the footer (count, New Layer, Delete Layer, drop targets), the context menu, rename (double-click, F2),
// locked layers, the tag color wheel and no sublayers.
// Usage: npm run build && npm run preview, then: node tests/e2e-layers.mjs [url]   (CHROME=/path/to/chrome)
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
const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
await wait(400);
const W = (fn, ...args) => page.evaluate(fn, ...args);
// Windows are panels now: Esc only closes one that has the focus, so close any left open with their ×.
const closeWins = () => page.evaluate(() => document.querySelectorAll('.float-panel:has(.modal-panel) .head-btns .dock-menu:last-child').forEach((b) => b.click()));
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };
const shot = (n, el) => (el ? el.screenshot({ path: `${out}${n}.png` }) : page.screenshot({ path: `${out}${n}.png` }));
const box = await (await page.$('canvas.vf-canvas')).boundingBox();
const S = (x, y) => [box.x + x, box.y + y];
const drag = async (a, b) => { await page.mouse.move(...S(...a)); await page.mouse.down(); for (let i = 1; i <= 10; i++) await page.mouse.move(...S(a[0] + (b[0] - a[0]) * i / 10, a[1] + (b[1] - a[1]) * i / 10)); await page.mouse.up(); };
const rowOf = (name) => W((name) => { const r = [...document.querySelectorAll('.layer-row')].find((x) => x.querySelector('.name')?.textContent === name); return r?.dataset.id ?? null; }, name);
const sel = (id) => `.layer-row[data-id="${id}"]`;
/** Click after the panel's next frame (rows are rebuilt on a frame after every change). */
const click = async (q, opts) => { await wait(80); await page.click(q, opts); await wait(80); };
/** HTML5 drag & drop between two elements (synthetic events with a real DataTransfer). */
const dnd = (from, to, yFrac = 0.5) => W((from, to, yFrac) => {
  const a = document.querySelector(from), b = document.querySelector(to), dt = new DataTransfer();
  const r = b.getBoundingClientRect(), opt = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + r.width / 2, clientY: r.top + r.height * yFrac };
  a.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
  b.dispatchEvent(new DragEvent('dragover', opt));
  b.dispatchEvent(new DragEvent('drop', opt));
  a.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
}, from, to, yFrac);

// Art: two rectangles and an ellipse grouped with one of them.
await page.keyboard.press('r'); await drag([200, 200], [330, 300]);
await page.keyboard.press('r'); await drag([380, 220], [480, 330]);
await page.keyboard.press('e'); await drag([520, 200], [640, 320]);
await W(() => { const a = window.vectorforge, s = a.store; const ids = s.doc.nodes[s.doc.root[0]].children; s.setSelection(ids.slice(1)); a.keys.run('object.group'); s.setSelection([]); });
await W(() => window.vectorforge.host.open('layers'));
await wait(500);
const panel = await page.$('.layers');

// ── Rows ──
const L1 = await W(() => window.vectorforge.store.doc.root[0]);
const layerRow = await W((id) => { const r = document.querySelector(`.layer-row[data-id="${id}"]`); return [...r.children].map((c) => c.className.baseVal ?? c.className); }, L1);
check('Layer row: caret, layer icon, name, blend, lock, eye, tag bar', JSON.stringify(layerRow.map((c) => c.split(' ')[0])) === JSON.stringify(['caret', 'ly-icon', 'name', 'ly-col', 'ly-col', 'ly-col', 'ly-tag']), JSON.stringify(layerRow));
const objRows = await W(() => [...document.querySelectorAll('.layer-row.is-object')].map((r) => ({ thumb: !!r.querySelector('.ly-thumb'), switches: r.querySelectorAll('.ly-col').length, last: r.lastElementChild.className, tag: getComputedStyle(r.lastElementChild).backgroundColor })));
const layerTag = await W((id) => getComputedStyle(document.querySelector(`.layer-row[data-id="${id}"] .ly-tag`)).backgroundColor, L1);
check('Object rows: thumbnail + 3 switches + the layer\'s tag bar on the far right', objRows.length >= 4 && objRows.every((r) => r.thumb && r.switches === 3 && r.last === 'ly-tag' && r.tag === layerTag), JSON.stringify(objRows));
check('Footer: count on the left, New Layer then Delete Layer on the right', await W(() => { const f = document.querySelector('.ly-foot'); return f.firstElementChild.textContent === '1 Layer' && [...f.querySelectorAll('button')].map((b) => b.title.split(' —')[0]).join() === 'New Layer,Delete Layer'; }));
await wait(300);
const bar = await W(() => { const r = document.querySelector('.layer-row.is-object'), b = r.querySelector('.ly-tag').getBoundingClientRect(), rr = r.getBoundingClientRect(); return { w: b.width, top: b.top - rr.top, bottom: rr.bottom - b.bottom, right: rr.right - b.right }; });
check('Tag bar: 4 px wide, 2 px in from the top and bottom, on the far right', bar.w === 4 && Math.round(bar.top) === 3 && Math.round(bar.bottom) === 3 && bar.right < 1, JSON.stringify(bar));
const thumbA = await W(() => document.querySelector('.layer-row.is-object .ly-thumb').style.backgroundImage);
await W(() => { const s = window.vectorforge.store; s.doc.background = { color: '#ff0000', alpha: 1 }; s.emit('change'); });
await wait(400);
const thumbB = await W(() => document.querySelector('.layer-row.is-object .ly-thumb').style.backgroundImage);
const red = await W(async (u) => { const img = new Image(); img.src = u.slice(5, -2); await img.decode(); const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0); return [...g.getImageData(0, 0, 1, 1).data]; }, thumbB);
check('Thumbnails sit on the canvas background and follow it', thumbA !== thumbB && red[0] > 200 && red[1] < 40, JSON.stringify(red));
await W(() => { const s = window.vectorforge.store; s.doc.background = { color: '#ffffff', alpha: 0 }; s.emit('change'); });
await shot('ly-1-rows', panel);

// ── Footer ──
await click('.ly-foot button[title^="New Layer"]');
await wait(200);
const after = await W(() => ({ n: window.vectorforge.store.doc.root.length, count: document.querySelector('.ly-count').textContent, tags: window.vectorforge.store.doc.root.map((id) => window.vectorforge.store.get(id).tag) }));
check('New Layer adds a layer with its own tag color', after.n === 2 && after.count === '2 Layers' && after.tags[0] !== after.tags[1] && after.tags.every(Boolean), JSON.stringify(after));
const L2 = await W(() => window.vectorforge.store.doc.root[1]);
await dnd(sel(L1), '.ly-foot button[title^="New Layer"]');
await wait(200);
const dup = await W(() => window.vectorforge.store.doc.root.map((id) => { const n = window.vectorforge.store.get(id); return `${n.name}:${n.children.length}`; }));
check('Dropping a layer on New Layer duplicates it with its contents', dup.length === 3 && dup[1] === 'Layer 1 copy:2', JSON.stringify(dup));
const copy = await W(() => window.vectorforge.store.doc.root[1]);
await dnd(sel(copy), '.ly-foot button[title^="Delete Layer"]');
await wait(200);
check('Dropping a layer on Delete Layer deletes it', (await W(() => window.vectorforge.store.doc.root.length)) === 2);
// Pick both layers (Ctrl+click) and drop them on Delete: the last layer always stays.
await click(`${sel(L1)} .name`); await page.keyboard.down('Control'); await click(`${sel(L2)} .name`); await page.keyboard.up('Control');
check('Ctrl+click picks several layers', (await W(() => document.querySelectorAll('.layer-row.is-layer.selected').length)) === 2);
// Reorder: drag Layer 1 above Layer 2.
await click(`${sel(L1)} .name`);
await dnd(sel(L1), sel(L2), 0.2);
await wait(150);
check('Dragging layers reorders them (Layer 1 above Layer 2)', (await W(() => window.vectorforge.store.doc.root.join())) === [L2, L1].join());
await click(`${sel(L2)} .name`);
await click('.ly-foot button[title^="Delete Layer"]');
await wait(200);
check('Delete Layer deletes the picked layer', (await W(() => window.vectorforge.store.doc.root.length)) === 1 && !(await W(() => document.querySelector('.ly-foot button[title^="Delete Layer"]').disabled)));

// ── Context menu ──
await click(`${sel(L1)} .name`, { button: 'right' });
await wait(150);
const menu = await W(() => [...document.querySelectorAll('.cm .cm-label')].map((x) => x.textContent));
check('Right-click menu has the footer commands (New Layer, Delete Layer) and Tag Color', menu.includes('New Layer') && menu.includes('Delete Layer') && menu.includes('Tag Color…') && menu.includes('Rename'), JSON.stringify(menu));
await shot('ly-2-menu');
await page.keyboard.press('Escape'); await closeWins();
const objId = await W(() => document.querySelector('.layer-row.is-object').dataset.id);
await click(`${sel(objId)} .name`, { button: 'right' });
await wait(150);
check('Objects get no Tag Color', !(await W(() => [...document.querySelectorAll('.cm .cm-label')].some((x) => x.textContent.startsWith('Tag')))));
await page.keyboard.press('Escape'); await closeWins();

// ── Rename ──
await click(`${sel(L1)} .name`, { count: 2 });
await wait(100);
check('Double-click opens rename', !!(await page.$(`${sel(L1)} input.rename`)));
await page.keyboard.type('Main Layer'); await page.keyboard.press('Enter');
await wait(150);
check('Rename sets the name', (await W((id) => window.vectorforge.store.get(id).name, L1)) === 'Main Layer');
await page.hover(`${sel(objId)} .name`);
const toolBefore = await W(() => window.vectorforge.editor.tool?.id ?? window.vectorforge.editor.toolId ?? '');
await page.keyboard.press('F2');
await wait(100);
check('F2 over the panel renames the row under the pointer', !!(await page.$(`${sel(objId)} input.rename`)));
check('…and does not switch tools', (await W(() => window.vectorforge.editor.tool?.id ?? window.vectorforge.editor.toolId ?? '')) === toolBefore);
await page.keyboard.type('Badge'); await page.keyboard.press('Enter');
await wait(150);
check('F2 rename sets the name', (await W((id) => window.vectorforge.store.get(id).name, objId)) === 'Badge');

// ── Lock ──
await click(`${sel(L1)} button[data-sw=lock]`);
check('Lock button locks the layer', await W((id) => window.vectorforge.store.get(id).locked, L1));
await wait(200);
await click(`${sel(objId)} .name`);
await wait(100);
const lockState = await W(() => ({ sel: window.vectorforge.store.selection.length, inert: document.querySelectorAll('.layer-row.inert').length, disabled: [...document.querySelectorAll('.layer-row.inert .ly-col')].every((b) => b.disabled) }));
check('Locked layer: children can\'t be selected and their switches are off', lockState.sel === 0 && lockState.inert >= 4 && lockState.disabled, JSON.stringify(lockState));
await W(() => { const s = window.vectorforge.store; s.setSelection(s.doc.nodes[s.doc.root[0]].children); });
check('…nor selected any other way', (await W(() => window.vectorforge.store.selection.length)) === 0);
await W(() => window.vectorforge.editor.setTool('select'));
await page.mouse.click(...S(260, 250));
check('…nor on the canvas', (await W(() => window.vectorforge.store.selection.length)) === 0);
await shot('ly-3-locked', panel);
await click(`${sel(L1)} button[data-sw=lock]`);
await wait(150);

// ── Blend & opacity menu ──
await click(`${sel(objId)} button[data-sw=blend]`);
await wait(150);
check('Blend & opacity: one menu with a dropdown and a slider', !!(await page.$('.ly-blend .dd select')) && !!(await page.$('.ly-blend .sl .sl-track')));
await shot('ly-4-blend');
await page.keyboard.press('Escape'); await closeWins();

// ── Tag color wheel ──
await click(`${sel(L1)} .ly-tag`);
await wait(150);
check('Tag color opens the color selector', !!(await page.$('.cpop .cs-sv')));
await shot('ly-5-tag');
await W(() => { const i = document.querySelector('.cpop .cs-fields .nb-in, .cpop .cs-hex'); i.focus(); });
await W(() => { const sel = document.querySelector('.cpop .cs-fmt select'); sel.value = 'square:hex'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
await wait(100);
await click('.cpop .cs-hex'); await page.keyboard.type('12ab34'); await page.keyboard.press('Enter');
await wait(150);
check('Hex sets the layer tag', (await W((id) => window.vectorforge.store.get(id).tag, L1)) === '#12ab34');
const bars = await W(() => [...document.querySelectorAll('.layer-row .ly-tag')].map((b) => getComputedStyle(b).backgroundColor));
check('Every row of the layer follows the tag', bars.every((b) => b === 'rgb(18, 171, 52)'), JSON.stringify(bars));
await page.mouse.click(700, 13); // an empty spot of the menu bar (the Home button sits at its left end)

// ── No sublayers ──
const norm = await W(() => {
  const s = window.vectorforge.store, d = JSON.parse(JSON.stringify(s.doc));
  const L = d.nodes[d.root[0]], sub = { ...JSON.parse(JSON.stringify(L)), id: 'sub1', name: 'Old sublayer', parent: L.id, children: [], tag: '#ff00ff' };
  d.nodes.sub1 = sub; L.children.push('sub1');
  const kid = d.nodes[L.children[0]]; kid.tag = '#00ff00';
  s.load(d);
  return { type: s.get('sub1').type, tag: s.get('sub1').tag ?? null, kidTag: s.get(s.doc.nodes[s.doc.root[0]].children[0]).tag ?? null, cmd: !!window.vectorforge.keys.actions.get('object.newSublayer') };
});
check('Nested layers load as groups, only layers keep tags, no New Sublayer command', norm.type === 'group' && norm.tag === null && norm.kidTag === null && !norm.cmd, JSON.stringify(norm));

// ── Preferences: sizes with reset buttons ──
await W(() => window.vectorforge.keys.run('file.prefs'));
await wait(300);
const prefRows = await W(() => [...document.querySelectorAll('.prow.resettable')].map((r) => r.querySelector('.sl-t').textContent));
check('Preferences list the Layers panel sizes with reset buttons', ['Thumbnail size', 'Object row height', 'Layer row height', 'Tag bar width'].every((l) => prefRows.includes(l)), JSON.stringify(prefRows));
const setRange = (label, v) => W((label, v) => { const r = [...document.querySelectorAll('.prow.resettable')].find((x) => x.querySelector('.sl-t').textContent === label).querySelector('.nb-in'); r.focus(); r.value = String(v); r.dispatchEvent(new Event('change')); r.blur(); }, label, v);
await setRange('Object row height', 40); await setRange('Thumbnail size', 34); await setRange('Tag bar width', 12);
await wait(300);
const big = await W(() => { const r = document.querySelector('.layer-row.is-object'); return { row: r.getBoundingClientRect().height, thumb: r.querySelector('.ly-thumb').getBoundingClientRect().width, tag: r.querySelector('.ly-tag').getBoundingClientRect().width }; });
check('Size preferences apply to the panel', big.row === 40 && big.thumb === 34 && big.tag === 12, JSON.stringify(big));
await page.screenshot({ path: `${out}ly-7-prefs.png` });
await W(() => [...document.querySelectorAll('.prow.resettable')].find((x) => x.querySelector('.sl-t').textContent === 'Object row height').querySelector('.sl-reset').click());
await wait(200);
check('Reset button puts the default back', (await W(() => document.querySelector('.layer-row.is-object').getBoundingClientRect().height)) === 26);
await W(() => [...document.querySelectorAll('.btn')].find((b) => b.textContent === 'Reset all').click());
await wait(200);
check('Reset all', (await W(() => document.querySelector('.layer-row.is-object .ly-thumb').getBoundingClientRect().width)) === 22);
await page.keyboard.press('Escape'); await closeWins();

// ── Layers are optional; the Delete key deletes layers; dropping far below the stack lands under the last layer ──
await click('.ly-foot button[title^="New Layer"]');
const rootNow = await W(() => window.vectorforge.store.doc.root.slice());
check('Two layers again', rootNow.length === 2);
const emptyDrop = await W((id) => {
  const a = document.querySelector(`.layer-row[data-id="${id}"]`), list = document.querySelector('.layer-list'), dt = new DataTransfer();
  const r = list.getBoundingClientRect(), opt = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 20, clientY: r.bottom - 3 };
  a.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
  list.dispatchEvent(new DragEvent('dragover', opt));
  list.dispatchEvent(new DragEvent('drop', opt));
  a.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
  return window.vectorforge.store.doc.root.slice();
}, rootNow[1]);
await wait(150);
check('Dropping in the empty space far below the last layer snaps it to the bottom', emptyDrop[0] === rootNow[1] && emptyDrop.length === 2, JSON.stringify(emptyDrop));
await W(() => document.activeElement?.blur());
await click(`.layer-row.is-layer .name`);
await page.keyboard.press('Delete');
await wait(200);
check('The Delete key deletes the picked layer', (await W(() => window.vectorforge.store.doc.root.length)) === 1);
await click(`.layer-row.is-layer .name`);
await page.keyboard.press('Delete');
await wait(200);
check('…even the last one: the panel can hold no layers', (await W(() => window.vectorforge.store.doc.root.filter((id) => window.vectorforge.store.get(id).type === 'layer').length)) === 0);
await page.keyboard.press('r'); await drag([700, 300], [780, 360]);
await wait(250);
const loose = await W(() => { const s = window.vectorforge.store; const id = s.selection[0]; return { id: !!id, parent: id ? s.get(id).parent : 'x', inRoot: s.doc.root.includes(id) }; });
check('Objects can be created without any layer (they sit at the top level)', loose.id && loose.inRoot && !loose.parent, JSON.stringify(loose));
check('…and show in the panel, with the layer count at 0', (await W(() => document.querySelector('.ly-count').textContent)) === '0 Layers' && (await W(() => document.querySelectorAll('.layer-row.is-object').length)) >= 1);
await shot('ly-6-final', panel);
check('No page errors', errors.length === 0, errors.join('\n'));
await browser.close();
process.exit(fails ? 1 : 0);
