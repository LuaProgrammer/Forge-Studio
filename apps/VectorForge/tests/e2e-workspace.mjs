// Headless check of the workspace shell: document tabs, panels (dock / float / strip), workspaces, the contextual
// task bar, snapping options, the selection tool's rotate/skew mode and Inkscape's extra path operations.
// Usage: npm run build && npm run preview, then: node tests/e2e-workspace.mjs [url]   (CHROME=/path/to/chrome)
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
// Windows are panels now: Esc only closes one that has the focus, so close any left open with their ×.
const closeWins = () => page.evaluate(() => document.querySelectorAll('.float-panel:has(.modal-panel) .head-btns .dock-menu:last-child').forEach((b) => b.click()));
const check = (name, ok, extra = '') => console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`);
const box = await (await page.$('canvas.vf-canvas')).boundingBox();
const S = (x, y) => [box.x + x, box.y + y];
const drag = async (a, b, mods = []) => { for (const m of mods) await page.keyboard.down(m); await page.mouse.move(...S(...a)); await page.mouse.down(); for (let i = 1; i <= 10; i++) await page.mouse.move(...S(a[0] + (b[0] - a[0]) * i / 10, a[1] + (b[1] - a[1]) * i / 10)); await page.mouse.up(); for (const m of mods) await page.keyboard.up(m); };
const key = async (k, mods = []) => { for (const m of mods) await page.keyboard.down(m); await page.keyboard.press(k); for (const m of mods) await page.keyboard.up(m); };
const types = () => W(() => { const a = window.vectorforge; return a.store.selection.map((id) => a.store.get(id).type); });
const emptyDoc = () => W(() => { const a = window.vectorforge; const L = Object.values(a.store.doc.nodes).find((n) => n.type === 'layer'); a.store.load({ ...a.store.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] }); });
/** World → screen point inside the canvas element. */
const toScreen = (x, y) => W((x, y) => { const p = window.vectorforge.editor.viewport.toScreen({ x, y }); return [p.x, p.y]; }, x, y);

// ── Document tabs ──
check('One tab at start', (await W(() => document.querySelectorAll('.doc-tab').length)) === 1);
await page.click('.doc-new');
await wait();
check('+ opens New Document', !!(await page.$('.modal-panel .ndx')));
await W(() => [...document.querySelectorAll('.modal-panel .ndx-tab')].find((c) => c.textContent === 'Roblox').click());
await W(() => [...document.querySelectorAll('.modal-panel .ndx-card')].find((c) => c.textContent.includes('HUD')).click());
// Portrait / landscape swaps the size
await W(() => document.querySelector('.modal-panel .ndx-or[title="Portrait"]').click());
const swapped = await W(() => [...document.querySelectorAll('.modal-panel .ndx-num input')].slice(0, 2).map((i) => parseFloat(i.value)).join('x'));
check('Portrait button swaps width and height', swapped === '1080x1920', swapped);
await W(() => document.querySelector('.modal-panel .ndx-or[title="Landscape"]').click());
await shot('w0-newdoc');
// Seamless texture preset sets the flag; checked later via the store
await page.click('.modal-panel .ndx .btn.primary');
await wait();
const t2 = await W(() => ({ tabs: document.querySelectorAll('.doc-tab').length, w: window.vectorforge.store.doc.width, h: window.vectorforge.store.doc.height }));
check('New tab with the preset size', t2.tabs === 2 && t2.w === 1920 && t2.h === 1080, JSON.stringify(t2));
await key('r');
await drag([200, 200], [400, 330]);
const inNew = await W(() => Object.values(window.vectorforge.store.doc.nodes).filter((n) => n.type === 'rect').length);
await W(() => document.querySelectorAll('.doc-tab')[0].dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true })));
await wait();
const back = await W(() => ({ w: window.vectorforge.store.doc.width, rects: Object.values(window.vectorforge.store.doc.nodes).filter((n) => n.type === 'rect').length, canUndo: window.vectorforge.store.canUndo() }));
check('Switching tabs keeps each document', inNew === 1 && back.w === 512 && back.rects === 1, JSON.stringify(back));
await W(() => document.querySelectorAll('.doc-tab')[1].dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true })));
await wait();
await key('z', ['Control']);
check('Undo history is per tab', (await W(() => Object.values(window.vectorforge.store.doc.nodes).filter((n) => n.type === 'rect').length)) === 0);
check('Dirty tab shows *', (await W(() => document.querySelector('.doc-tab.active span').textContent)).includes('*'));
await W(() => { window.vectorforge.docs.confirmClose = (n, go) => go(); });
await key('w', ['Control']);
await wait();
check('Ctrl+W closes the tab', (await W(() => document.querySelectorAll('.doc-tab').length)) === 1);

// ── Panels ──
await key('s');
const where = (id) => W((id) => window.vectorforge.host.where(id), id);
check('Essentials: Layers docked, Color on the strip', (await where('layers')) === 'dock' && (await where('fillstroke')) === 'strip');
await W(() => { const b = document.querySelector('.qs-btn[data-panel="fillstroke"]'); b.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true })); window.dispatchEvent(new PointerEvent('pointerup', {})); });
await wait();
check('Strip icon pops the panel out', !!(await page.$('.pop-panel[data-panel="fillstroke"]')));
await page.mouse.click(...S(600, 600));
await wait();
check('Pop-out stays open after clicking the canvas', !!(await page.$('.pop-panel[data-panel="fillstroke"]')));
await W(() => window.vectorforge.host.float('transformalign'));
await wait();
check('Float a panel', (await where('transformalign')) === 'float' && !!(await page.$('.float-panel')));
// Drag the floating tab onto the right dock's tab strip
const tab = await page.$('.float-panel .dock-tab');
const tb = await tab.boundingBox();
const dockTabs = await (await page.$('.dock.right .dock-tabs')).boundingBox();
await page.mouse.move(tb.x + 10, tb.y + 8); await page.mouse.down();
for (let i = 1; i <= 12; i++) await page.mouse.move(tb.x + 10 + (dockTabs.x + 60 - tb.x - 10) * i / 12, tb.y + 8 + (dockTabs.y + 10 - tb.y - 8) * i / 12);
await page.mouse.up();
await wait();
check('Drag a tab into a dock group', (await where('transformalign')) === 'dock');
// Drag a docked tab onto the strip
const at = await (await page.evaluateHandle(() => [...document.querySelectorAll('.dock.right .dock-tab')].find((t) => /Align/.test(t.textContent)))).asElement().boundingBox();
const strip = await (await page.$('.qstrip')).boundingBox();
await page.mouse.move(at.x + 10, at.y + 8); await page.mouse.down();
for (let i = 1; i <= 12; i++) await page.mouse.move(at.x + 10 + (strip.x + 15 - at.x - 10) * i / 12, at.y + 8 + (strip.y + strip.height - 20 - at.y - 8) * i / 12);
await page.mouse.up();
await wait();
check('Drag a tab onto the strip pins it', (await where('transformalign')) === 'strip');
await shot('w1-panels');

// ── Workspaces ──
await W(() => window.vectorforge.host.switchWorkspace('Essentials Classic'));
await wait();
check('Essentials Classic docks Color', (await where('fillstroke')) === 'dock' && (await W(() => document.querySelector('.ws-switch').textContent)).includes('Classic'));
await W(() => window.vectorforge.host.switchWorkspace('Essentials'));
await wait();
check('Essentials keeps its changes', (await where('transformalign')) === 'strip' && !!(await page.$('.pop-panel[data-panel="fillstroke"]')));
await W(() => window.vectorforge.host.resetWorkspace());
await wait();
check('Reset Essentials', (await where('transformalign')) === 'strip' && !(await page.$('.pop-panel')) && (await W(() => window.vectorforge.host.layout.right.groups[0].tabs.join())) === 'properties,layers');
await W(() => { window.vectorforge.host.saveAs('Mine'); });
check('Save a custom workspace', (await W(() => window.vectorforge.host.workspaces())).includes('Mine'));

// ── Task bar ──
await emptyDoc();
await key('r'); await drag([200, 200], [360, 320]);
await key('e'); await drag([300, 260], [460, 400]);
await key('s');
await key('a', ['Control']);
await wait(300);
const tbar = await W(() => { const t = document.querySelector('.taskbar'); return { shown: !t.hidden, items: t.querySelectorAll('.tb-item').length }; });
check('Task bar shows under the selection', tbar.shown && tbar.items === 11, JSON.stringify(tbar));
await W(() => document.querySelector('.tb-item[title^="Union"]').click());
await wait();
check('Task bar Union', (await types()).join() === 'path');
await key('z', ['Control']);
await W(() => document.querySelector('.tb-more').click());
await W(() => [...document.querySelectorAll('.ctx-menu .menu-item')].find((b) => b.textContent === 'Two rows').click());
await wait();
check('Task bar two rows', (await W(() => document.querySelector('.tb-items').style.gridTemplateColumns)) === 'repeat(14, 30px)');

// ── Inkscape path operations ──
await key('a', ['Control']);
await W(() => window.vectorforge.keys.run('path.fracture'));
check('Fracture → 3 pieces', (await types()).length === 3, JSON.stringify(await types()));
await key('z', ['Control']);
await key('a', ['Control']);
await W(() => window.vectorforge.keys.run('path.flatten'));
check('Flatten → 2 pieces', (await types()).length === 2);
await key('z', ['Control']);
await key('a', ['Control']);
await W(() => window.vectorforge.keys.run('path.cutPath'));
const cut = await W(() => { const a = window.vectorforge; return a.store.selection.map((id) => { const n = a.store.get(id); return n.type === 'path' && n.style.fill.type === 'none' && !n.d[0].closed; }); });
check('Cut Path → open pieces', cut.length === 2 && cut.every(Boolean), JSON.stringify(cut));
await key('z', ['Control']);
await emptyDoc();
await key('r'); await drag([100, 100], [160, 160]);
await key('e'); await drag([300, 300], [380, 380]);
await key('s');
await key('a', ['Control']);
await key('k', ['Control']);
check('Combine → one path', (await types()).length === 1);
await W(() => window.vectorforge.keys.run('path.splitPath'));
check('Split Path → two paths', (await types()).length === 2);

// ── Snapping magnet ──
await emptyDoc();
await key('r'); await drag([100, 100], [200, 200]);
await key('s');
await W(() => window.vectorforge.keys.run('view.snapping'));
await wait();
check('Magnet off', !(await W(() => window.vectorforge.editor.snapper.settings.enabled)) && !(await page.$('.cb-magnet.on')));
const p0 = await W(() => { const a = window.vectorforge, n = Object.values(a.store.doc.nodes).find((x) => x.type === 'rect'); return [n.transform.x, n.transform.y]; });
await drag([125, 125], [125.6 + 23.3, 125.4 + 11.7]);
const p1 = await W(() => { const a = window.vectorforge, n = Object.values(a.store.doc.nodes).find((x) => x.type === 'rect'); return [n.transform.x, n.transform.y]; });
check('No pixel rounding with the magnet off', p1[0] % 1 !== 0 || p1[1] % 1 !== 0, JSON.stringify([p0, p1]));
await W(() => window.vectorforge.keys.run('view.snapping'));
await W(() => document.querySelector('.cb-snapdrop').click());
await wait();
check('Snapping options popover', (await W(() => document.querySelectorAll('.snap-pop .snap-row').length)) >= 8);
await page.keyboard.press('Escape'); await closeWins();
await page.mouse.click(...S(700, 700));

// ── Selection tool: click again for rotate / skew handles ──
await emptyDoc();
await key('r'); await drag([300, 300], [460, 400]);
await key('s');
await page.keyboard.press('Escape'); await closeWins();
const c = await toScreen(...(await W(() => { const a = window.vectorforge, n = Object.values(a.store.doc.nodes).find((x) => x.type === 'rect'); return [n.transform.x + n.w / 2, n.transform.y + n.h / 2]; })));
await page.mouse.click(box.x + c[0] + 20, box.y + c[1] + 15);
await wait(700);
await page.mouse.click(box.x + c[0] + 20, box.y + c[1] + 15);
await wait(100);
check('Click selected object again → rotate mode', (await W(() => window.vectorforge.editor.tools.get('select').mode)) === 'rotate');
await shot('w2-rotate-mode');
// Skew: drag the top side handle to the right
const top = await W(() => { const a = window.vectorforge, n = Object.values(a.store.doc.nodes).find((x) => x.type === 'rect'); const p = a.editor.viewport.toScreen({ x: n.transform.x + n.w / 2, y: n.transform.y }); return [p.x, p.y]; });
await page.mouse.move(box.x + top[0], box.y + top[1]); await page.mouse.down();
for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + top[0] + 4 * i, box.y + top[1]);
await page.mouse.up();
await wait();
const sk = await W(() => { const a = window.vectorforge, n = a.store.get(a.store.selection[0]); return { type: n?.type, pts: n?.d?.[0]?.nodes?.length }; });
check('Skew handle shears the shape', sk.type === 'path' && sk.pts === 4, JSON.stringify(sk));
// Rotate handle (corner)
await key('z', ['Control']);
const corner = await W(() => { const a = window.vectorforge, n = Object.values(a.store.doc.nodes).find((x) => x.type === 'rect'); a.store.setSelection([n.id]); a.editor.tools.get('select').mode = 'rotate'; a.editor.requestRender(); const p = a.editor.viewport.toScreen({ x: n.transform.x + n.w, y: n.transform.y + n.h }); return [p.x, p.y]; });
await page.mouse.move(box.x + corner[0], box.y + corner[1]); await page.mouse.down();
for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + corner[0] - 6 * i, box.y + corner[1] + 5 * i);
await page.mouse.up();
check('Rotate handle turns the shape', Math.abs(await W(() => window.vectorforge.store.get(window.vectorforge.store.selection[0]).transform.rotation)) > 5);

// ── Layers panel ──
await W(() => window.vectorforge.host.open('layers'));
await wait(400);
const ly = await W(() => ({ rows: document.querySelectorAll('.layer-row').length, thumbs: [...document.querySelectorAll('.ly-thumb')].filter((t) => t.style.backgroundImage.includes('data:image')).length, count: document.querySelector('.ly-count').textContent }));
check('Layers: object rows have thumbnails', ly.rows >= 2 && ly.thumbs === ly.rows - 1 && ly.count === '1 Layer', JSON.stringify(ly));
await page.type('.ly-search', 'zzz');
check('Layer search filters', (await W(() => document.querySelectorAll('.layer-row').length)) === 0);
await shot('w3-layers');

// ── Batch 3 ──
// Ellipse arc in the node tool: drag the end diamond inside → chord, outside → slice
await emptyDoc();
await W(() => document.activeElement?.blur());
await key('e'); await drag([300, 300], [500, 460]);
await key('n');
await wait(100);
const ell = await W(() => { const a = window.vectorforge, n = Object.values(a.store.doc.nodes).find((x) => x.type === 'ellipse'); a.store.setSelection([n.id]); a.editor.requestRender(); const m = a.store.worldMatrix(n.id); const p = a.editor.viewport.toScreen({ x: m[4] + n.w, y: m[5] + n.h / 2 }); const c = a.editor.viewport.toScreen({ x: m[4] + n.w / 2, y: m[5] + n.h / 2 }); return { p: [p.x, p.y], c: [c.x, c.y], id: n.id }; });
await page.mouse.move(box.x + ell.p[0], box.y + ell.p[1]); await page.mouse.down();
for (let i = 1; i <= 8; i++) await page.mouse.move(box.x + ell.p[0] - (ell.p[0] - ell.c[0]) * 0.5 * i / 8, box.y + ell.p[1] + 40 * i / 8);
await page.mouse.up();
const arc1 = await W((id) => { const n = window.vectorforge.store.get(id); return { a: n.arc, e: n.start }; }, ell.id);
check('Arc handle inside → chord', arc1.a === 'chord' && arc1.e > 0, JSON.stringify(arc1));
await page.mouse.move(box.x + ell.c[0] + 30, box.y + ell.c[1] + 45);
await shot('w4-arc');
// Context menu (Inkscape items) and Move to Layer
await key('s');
const inPt = await W((id) => { const a = window.vectorforge, n = a.store.get(id); a.store.setSelection([id]); const m = a.store.worldMatrix(id); const t = ((n.start + 360) / 2) * Math.PI / 180; const p = a.editor.viewport.toScreen({ x: m[4] + n.w / 2 + n.w / 2 * 0.93 * Math.cos(t), y: m[5] + n.h / 2 + n.h / 2 * 0.93 * Math.sin(t) }); return [p.x, p.y]; }, ell.id);
await page.mouse.click(box.x + inPt[0], box.y + inPt[1], { button: 'right' });
await wait(200);
const cm = await W(() => [...document.querySelectorAll('.cm .cm-item, .cm button')].map((b) => b.textContent));
check('Context menu has Inkscape items', ['Go to', 'Paste Style', 'Paste Special', 'Select Same', 'Panels', 'Move to Layer', 'Hide Selected Objects', 'Lock Selected Objects'].every((t) => cm.some((x) => x.includes(t))), cm.join('|'));
await page.keyboard.press('Escape'); await closeWins();
// Toolbox: drag Line onto the tools panel (out of its group) via the layout prefs API
await page.click('.tx-all'); await wait(150); // tools can only be rearranged with All Tools open
const before = await W(() => document.querySelectorAll('.tb-grid .tool-btn').length);
const tb2 = await W(() => { const b = [...document.querySelectorAll('.tb-grid .tool-btn')]; const r1 = b[0].getBoundingClientRect(), r2 = b[2].getBoundingClientRect(); return { a: [r1.x + r1.width / 2, r1.y + r1.height / 2], b: [r2.x + r2.width / 2, r2.y + r2.height / 2] }; });
await page.mouse.move(...tb2.a); await page.mouse.down();
for (let i = 1; i <= 10; i++) await page.mouse.move(tb2.a[0] + (tb2.b[0] - tb2.a[0]) * i / 10, tb2.a[1] + (tb2.b[1] - tb2.a[1]) * i / 10);
await page.mouse.up();
await wait(150);
check('Drop a tool onto another groups them', (await W(() => document.querySelectorAll('.tb-grid .tool-btn').length)) === before - 1);
await page.click('.tx-all'); await wait(100);
await W(() => window.vectorforge.toolbox.resetLayout());
check('Reset tools panel', (await W(() => document.querySelectorAll('.tb-grid .tool-btn').length)) === before);
// Export window
await W(() => window.vectorforge.keys.run('file.export'));
await wait(200);
check('Export window opens', !!(await page.$('.modal-panel .xp2')) && (await W(() => document.querySelector('.modal-panel .xp2').textContent)).includes('Batch Export'));
await shot('w5-export');
await page.keyboard.press('Escape'); await closeWins();
// 9-slice window
await W(() => { const a = window.vectorforge; a.keys.run('select.all'); });
await W((id) => { const a = window.vectorforge; a.store.setSelection([id]); a.keys.run('ext.nineSlice'); }, ell.id);
await wait(400);
check('9-slice window opens', !!(await page.$('.modal-panel .ns-src')));
await shot('w6-nineslice');
await page.keyboard.press('Escape'); await closeWins();

// Command palette
await W(() => document.activeElement?.blur());
await page.keyboard.type('?');
await wait(150);
check('? opens the command palette', !!(await page.$('.pal')));
await page.keyboard.type('flip hor');
await wait(100);
const pal = await W(() => document.querySelector('.pal-row.on .pal-l')?.textContent);
check('Palette finds Flip Horizontal', /flip horizontal/i.test(pal ?? ''), pal);
await shot('w7-palette');
await page.keyboard.press('Escape'); await closeWins();
// Snapshots: take, change, restore, undo
await W(() => window.vectorforge.keys.run('file.takeSnapshot'));
await wait(300);
const n0 = await W(() => Object.keys(window.vectorforge.store.doc.nodes).length);
await W(() => { const a = window.vectorforge; a.keys.run('select.all'); a.keys.run('edit.delete'); });
await W(() => window.vectorforge.keys.run('file.snapshots'));
await wait(150);
await shot('w8-snapshots');
await W(() => [...document.querySelectorAll('.snap .btn')].find((b) => b.textContent === 'Restore').click());
check('Snapshot restores the document', (await W(() => Object.keys(window.vectorforge.store.doc.nodes).length)) === n0);
// Preferences search
await W(() => window.vectorforge.keys.run('file.prefs'));
await wait(150);
await page.keyboard.type('scale');
await wait(100);
const ps = await W(() => [...document.querySelectorAll('.prefs-pane .prow')].filter((r) => !r.hidden).map((r) => r.textContent));
check('Preferences search finds Interface scale', ps.some((t) => t.includes('Interface scale')), ps.join('|'));
await shot('w9-prefs-search');
await page.keyboard.press('Escape'); await closeWins();
// Home tab (start page)
await W(() => window.vectorforge.keys.run('help.start'));
await wait(300);
check('Home shows the start page (New Document panel, Home button lit)', await W(() => document.body.classList.contains('vf-home') && !!document.querySelector('.home-page .home-panel .ndx-tabs') && document.querySelector('.mb-home').classList.contains('active')));
await shot('w10-start');
await W(() => { const a = window.vectorforge; a.docs.switchTo(a.docs.index); });
await wait(150);
check('Clicking a document tab leaves Home', await W(() => !document.body.classList.contains('vf-home')));

// Docks on all four sides, moving the Tools panel and the control bar
await W(() => window.vectorforge.host.dock('pathfinder', 'bottom'));
await wait(150);
check('Dock a panel at the bottom', (await W(() => !document.querySelector('.dock.bottom').classList.contains('empty') && document.querySelector('.dock.bottom .dock-tab')?.textContent)) === 'Pathfinder');
const grip = await (await page.$('.bar-grip.tools')).boundingBox();
await page.mouse.move(grip.x + grip.width / 2, grip.y + 4); await page.mouse.down();
for (let i = 1; i <= 12; i++) await page.mouse.move(grip.x + (1430 - grip.x) * i / 12, grip.y + 200 * i / 12);
await page.mouse.up();
await wait(150);
check('Tools panel docks on the right', (await W(() => document.querySelector('.bar-wrap.tools').dataset.at)) === 'right');
const cg = await (await page.$('.bar-grip.control')).boundingBox();
await page.mouse.move(cg.x + 4, cg.y + cg.height / 2); await page.mouse.down();
for (let i = 1; i <= 12; i++) await page.mouse.move(cg.x + 4 + 300 * i / 12, cg.y + (400 - cg.y) * i / 12);
await page.mouse.up();
await wait(150);
check('Control bar floats', (await W(() => document.querySelector('.bar-wrap.commands').classList.contains('floating'))));
await shot('w11-docks');
await W(() => window.vectorforge.host.resetWorkspace());
await wait(150);
check('Reset puts the bars back', (await W(() => document.querySelector('.bar-wrap.tools').dataset.at + document.querySelector('.bar-wrap.commands').dataset.at)) === 'lefttop');

// ── Clones, symbols, path effects, markers, arrange, find ──
await emptyDoc();
await W(() => document.activeElement?.blur());
await key('r'); await drag([300, 300], [380, 360]);
await key('s');
await page.keyboard.down('Alt'); await page.keyboard.press('d'); await page.keyboard.up('Alt');
check('Alt+D makes a clone', (await types()).join() === 'clone');
await W(() => window.vectorforge.host.open('symbols'));
await wait(300);
await W(() => [...document.querySelectorAll('.symbols .sym')].find((b) => b.title === 'Star').dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true })));
await W(() => window.dispatchEvent(new PointerEvent('pointerup', {})));
await wait(150);
check('Symbols panel places a Game UI symbol', (await types()).join() === 'clone' && (await W(() => (window.vectorforge.store.doc.symbols ?? []).length)) === 1);
await shot('w12-symbols');
// A line with a taper and an end arrow
await key('\\'); await drag([300, 500], [600, 520]);
await W(() => window.vectorforge.host.open('effects'));
await wait(300);
await W(() => document.querySelector('.fx-add').click());
await wait(100);
await W(() => [...document.querySelectorAll('.cm .cm-item, .cm button')].find((b) => b.textContent.includes('Taper Stroke')).click());
await wait(200);
const fx = await W(() => { const a = window.vectorforge, n = a.store.get(a.store.selection[0]); return { k: n.effects?.[0]?.kind, fill: n.style.fill.type, stroke: n.style.stroke.type }; });
check('Taper Stroke turns the stroke into a fill', fx.k === 'taper' && fx.fill === 'solid' && fx.stroke === 'none', JSON.stringify(fx));
await shot('w13-effects');
// Arrange and Find
await W(() => { const a = window.vectorforge; a.keys.run('select.all'); a.keys.run('object.arrange'); });
await wait(200);
check('Arrange window opens', !!(await page.$('.modal-panel .ar')));
await shot('w14-arrange');
await page.keyboard.press('Escape'); await closeWins();
await W(() => window.vectorforge.keys.run('edit.find'));
await wait(150);
await page.keyboard.type('Star');
await page.keyboard.press('Enter');
await wait(100);
check('Find selects matches by name', (await W(() => window.vectorforge.store.selection.length)) >= 1);
await page.keyboard.press('Escape'); await closeWins();

// ── Batch 5: commands bar, swatch bar, task-bar properties, export, triangle, align, resize, fonts ──
await W(() => window.vectorforge.host.resetWorkspace());
await wait(200);
check('Commands bar sits above the control bar', await W(() => { const c = document.querySelector('.cmdbar'), b = document.querySelector('.controlbar'); return !!c && !!b && c.getBoundingClientRect().bottom <= b.getBoundingClientRect().top + 1 && c.querySelectorAll('.cmd-btn').length > 15; }));
check('Swatch bar at the bottom', await W(() => { const sb = document.querySelector('.swatchbar'), st = document.querySelector('.statusbar'); return !!sb && sb.getBoundingClientRect().bottom <= st.getBoundingClientRect().top + 1 && sb.querySelectorAll('.sb-sw').length > 10; }));
await emptyDoc();
await W(() => document.activeElement?.blur());
await key('r'); await drag([400, 300], [520, 380]);
await key('s');
// None is always first and pinned; Full White and Pure Black start pinned. Unpin one, then pin another.
check('None + Full White + Pure Black are pinned by default', await W(() => document.querySelectorAll('.sb-pins .sb-sw.pinned').length === 3 && document.querySelector('.sb-pins .sb-sw').classList.contains('none')));
await W(() => { const sw = document.querySelectorAll('.sb-pins .sb-sw')[1]; sw.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 800 })); });
await wait(100);
check('White and black can\u2019t be unpinned (Unpin shows greyed out)', await W(() => [...document.querySelectorAll('.cm .cm-item')].some((b) => b.textContent.includes('Unpin') && b.classList.contains('disabled')) && ![...document.querySelectorAll('.cm .cm-item:not(.disabled)')].some((b) => b.textContent.includes('Unpin'))));
await page.keyboard.press('Escape'); await closeWins(); await page.mouse.click(5, 300); await wait(100);
await W(() => { const sw = document.querySelectorAll('.sb-strip .sb-sw')[3]; sw.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 800 })); });
await wait(100);
await W(() => [...document.querySelectorAll('.cm .cm-item, .cm button')].find((b) => b.textContent.includes('Pin')).click());
await wait(100);
check('A pinned swatch shows bigger, after None', await W(() => document.querySelectorAll('.sb-pins .sb-sw.pinned').length === 4));
await W(() => { const sw = document.querySelectorAll('.sb-pins .sb-sw')[3]; sw.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 800 })); });
await wait(100);
await W(() => [...document.querySelectorAll('.cm .cm-item')].find((b) => b.textContent.includes('Unpin')).click());
await wait(100);
check('Any other swatch can be unpinned', await W(() => document.querySelectorAll('.sb-pins .sb-sw.pinned').length === 3));
await W(() => document.querySelector('.sb-pins .sb-sw:not(.none)').click());
check('Swatch click sets the fill', await W(() => { const a = window.vectorforge; return a.store.get(a.store.selection[0]).style.fill.type === 'solid'; }));
// Task bar with properties
await W(() => { const a = window.vectorforge; const cur = a.prefs().taskbar ?? {}; a.setPrefs({ taskbar: { ...cur, items: ['prop:x', 'prop:w', 'path.union', 'file.export'] } }); a.taskbar.build(); a.taskbar.place(); });
await wait(150);
check('Task bar shows property fields and any command', await W(() => document.querySelectorAll('.taskbar .tb-prop').length === 2 && document.querySelectorAll('.taskbar .tb-item').length >= 3));
await W(() => { const i = document.querySelector('.taskbar .tb-prop input'); i.value = '100'; i.dispatchEvent(new Event('change')); });
check('Task bar X field moves the selection', (await W(() => Math.round(window.vectorforge.selectionBounds().x))) === 100);
await shot('w15-bars');
// Color triangle
await W(() => window.vectorforge.host.open('fillstroke'));
await wait(300);
check('Color panel is the color selector (Color, Gradient, Pattern, Image)', await W(() => document.querySelectorAll('.panel-body.color .cs-mode[data-mode]').length === 4 && !!document.querySelector('.panel-body.color .cs-sv')));
await shot('w16-triangle');
// Align section in Properties
await key('r'); await drag([600, 300], [650, 360]);
await key('s');
await W(() => window.vectorforge.keys.run('select.all'));
await W(() => window.vectorforge.host.open('properties'));
await wait(300);
check('Properties no longer has Align (its own panel does)', await W(() => !document.querySelector('.panel-body.properties .al')));
await W(() => window.vectorforge.host.open('transformalign'));
await wait(300);
check('Align and Distribute panel: mode dropdown and full Align', await W(() => !!document.querySelector('.dd.al-mode') && !!document.querySelector('.al .al-to') && document.querySelectorAll('.al .icon-btn').length >= 20));
await shot('w17-align');
// Export window and resizing a window
await W(() => window.vectorforge.keys.run('file.export'));
await wait(300);
check('Export has Single File / Batch Export', await W(() => document.querySelector('.xp2')?.textContent.includes('Single File')));
await shot('w18-export');
// Windows are panels: the Export panel resizes from any edge or corner like a Windows window.
const rz = await (await page.$('.float-panel:has(.xp2) > .fp-se')).boundingBox();
const mw0 = await W(() => document.querySelector('.float-panel:has(.xp2)').getBoundingClientRect().width);
await page.mouse.move(rz.x + 5, rz.y + 5); await page.mouse.down(); await page.mouse.move(rz.x + 105, rz.y + 65, { steps: 5 }); await page.mouse.up();
check('No resize grip left', !(await page.$('.fp-resize')));
const lw = await (await page.$('.float-panel:has(.xp2) > .fp-w')).boundingBox();
const mw1 = await W(() => document.querySelector('.float-panel:has(.xp2)').getBoundingClientRect().width);
await page.mouse.move(lw.x + 3, lw.y + 40); await page.mouse.down(); await page.mouse.move(lw.x - 57, lw.y + 40, { steps: 5 }); await page.mouse.up();
check('Windows resize from the left edge', (await W(() => document.querySelector('.float-panel:has(.xp2)').getBoundingClientRect().width)) > mw1 + 50);
check('Windows resize from the corner', (await W(() => document.querySelector('.float-panel:has(.xp2)').getBoundingClientRect().width)) > mw0 + 90);
await W(() => document.querySelectorAll('.xp-main .xp-tab')[1].click());
await wait(300);
await shot('w19-batch');
await page.keyboard.press('Escape'); await closeWins();
// Wheel on a focused number field
const gap0 = await W(() => parseFloat(document.querySelector('.al-gap input').value));
await W(() => { const i = document.querySelector('.al-gap input'); i.focus(); i.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })); });
check('Wheel steps a focused number field', (await W(() => parseFloat(document.querySelector('.al-gap input').value))) === gap0 + 1);

// Seamless texture document
await W(() => window.vectorforge.keys.run('file.new'));
await wait(200);
await W(() => [...document.querySelectorAll('.modal-panel .ndx-tab')].find((c) => c.textContent === 'Textures').click());
await W(() => [...document.querySelectorAll('.modal-panel .ndx-card')].find((c) => c.textContent.includes('Seamless 256')).click());
await W(() => document.querySelector('.modal-panel .ndx .btn.primary').click());
await wait(200);
check('Textures preset makes a seamless document', await W(() => { const d = window.vectorforge.store.doc; return d.seamless === true && d.width === 256; }));
await key('e'); await drag([300, 300], [380, 380]);
await W(() => { const a = window.vectorforge; a.keys.run('view.zoomPage'); a.keys.run('view.zoomOut'); a.keys.run('view.zoomOut'); });
await wait(150);
await shot('w20-seamless');
await W(() => window.vectorforge.keys.run('file.docProps'));
await wait(200);
check('Document Setup uses the same window', await W(() => document.querySelector('.modal-panel .ndx .btn.primary')?.textContent === 'Apply'));
await page.keyboard.press('Escape'); await closeWins();
{ // ── Batch 7: stroke alignment, number scrub, status bar, swatch size, split bars, task bar follow ──
await emptyDoc();
await W(() => window.vectorforge.keys.run('view.zoomPage'));
await key('r'); await drag([300, 300], [420, 400]);
await wait(150);
await W(() => { const a = window.vectorforge, id = a.store.selection[0]; a.store.update(id, { style: { ...a.store.get(id).style, stroke: { type: 'solid', color: '#ff0000', alpha: 1 }, strokeWidth: 16, strokeAlign: 'outside' } }); });
await wait(150);
await shot('w21-stroke-outside');
// Task bar follows under the object
await W(() => { document.activeElement?.blur?.(); window.vectorforge.host.setFlag('taskBar', true); }); await key('s'); await wait(150);
const fb1 = await W(() => document.querySelector('.taskbar:not([hidden])')?.getBoundingClientRect().top ?? -1);
await drag([360, 350], [360, 450]);
await wait(200);
const fb2 = await W(() => document.querySelector('.taskbar:not([hidden])')?.getBoundingClientRect().top ?? -1);
check('Task bar follows the object', fb1 > 0 && fb2 > fb1 + 40, `${fb1} → ${fb2}`);
// Drag-scrub a number box
const nb = await W(() => { const i = [...document.querySelectorAll('input.num[data-prop="x"]')].find((x) => x.offsetParent && x.getBoundingClientRect().width > 20); if (!i) return null; i.dataset.t = '1'; const r = i.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, v: i.value }; });
if (nb) {
  await page.mouse.move(nb.x, nb.y); await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(nb.x + i * 3, nb.y);
  await page.mouse.up(); await wait(100);
  const v2 = await W(() => document.querySelector('input.num[data-t="1"]').value);
  check('Dragging a number box changes it', v2 !== nb.v, `${nb.v} → ${v2}`);
} else check('Dragging a number box changes it', false, 'no number box');
// Status bar zoom menu
await page.click('.zoom-box .nb-drop'); await wait(150);
const zItems = await W(() => [...document.querySelectorAll('.dd-list .dd-item span')].map((m) => m.textContent).join('|'));
check('Zoom drop-down has Fit and %', /Fit/.test(zItems) && /200%/.test(zItems), JSON.stringify(zItems.slice(0, 80)));
await page.keyboard.press('Escape'); await closeWins();
// Swatch size
const sw0 = await W(() => document.querySelector('.sb-sw:not(.pinned)')?.getBoundingClientRect().width ?? 0);
const rz = await W(() => { const r = document.querySelector('.sb-rz').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
await page.mouse.move(...rz); await page.mouse.down(); await page.mouse.move(rz[0], rz[1] - 30, { steps: 5 }); await page.mouse.up(); await wait(100);
const sw1 = await W(() => document.querySelector('.sb-sw:not(.pinned)')?.getBoundingClientRect().width ?? 0);
const pin1 = await W(() => document.querySelector('.sb-sw.pinned')?.getBoundingClientRect().width ?? 0);
check('Swatches resize; pinned ones stay 25 % bigger', sw1 > sw0 && Math.abs(pin1 - sw1 * 1.25) <= 1, `${sw0} → ${sw1}, pinned ${pin1}`);
// Two separate top bars
check('Commands and tool controls are separate bars', await W(() => !!document.querySelector('.bar-wrap.commands .cmdbar') && !!document.querySelector('.bar-wrap.control:not(.commands) .controlbar')));
await shot('w22-batch7');
}
{ // ── Batch 8: per-corner styles, custom corners, None swatch pin, section reordering ──
await emptyDoc();
await W(() => window.vectorforge.keys.run('view.zoomPage'));
await key('r'); await drag([200, 220], [420, 400]);
await W(() => { document.activeElement?.blur?.(); }); await key('s'); await wait(200);
await W(() => { const a = window.vectorforge, id = a.store.selection[0]; a.store.update(id, { radius: [30, 30, 30, 30] }); a.store.commit('r'); });
await wait(200);
// Per-corner style menu: top right → Chamfer
await W(() => document.querySelectorAll('.corner-sts .icon-btn')[1].click()); await wait(100);
await W(() => [...document.querySelectorAll('.cm .cm-item')].find((b) => b.textContent.includes('Chamfer')).click()); await wait(150);
check('One corner gets its own style', await W(() => { const a = window.vectorforge, n = a.store.get(a.store.selection[0]); return n.cornerStyles?.[1] === 'chamfer' && n.cornerStyles?.[0] === 'round'; }));
// Custom corner window
await W(() => document.querySelector('.psec .field .icon-btn.small[title^="Custom corners"]').click()); await wait(200);
await W(() => { const t = document.querySelector('.cc-svg'); t.value = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M100 0V100H0V70L20 70L20 40L40 40L40 20L70 20L70 0Z"/></svg>'; t.dispatchEvent(new Event('input', { bubbles: true })); });
await wait(200);
await shot('w23-custom-corner-window');
await W(() => [...document.querySelectorAll('.cc .btn')].find((b) => b.textContent === 'Save and apply').click()); await wait(250);
check('Save and apply sets a custom corner, kept in the document', await W(() => { const a = window.vectorforge, n = a.store.get(a.store.selection[0]); const cs = n.cornerStyles ?? [n.cornerStyle]; const c = n.cornerStyle ?? cs[0]; return String(c).startsWith('custom:') && !!a.store.doc.customCorners?.[String(c).slice(7)]; }));
await shot('w24-custom-corner');
// None is always pinned, first, and can't be unpinned
await W(() => { document.querySelector('.sb-sw.none').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 30, clientY: 800 })); }); await wait(100);
check('None swatch is always pinned; its Unpin is greyed out', await W(() => !!document.querySelector('.sb-pins .sb-sw.none.pinned') && ![...document.querySelectorAll('.cm .cm-item:not(.disabled)')].some((b) => /pin/i.test(b.textContent))));
await page.keyboard.press('Escape'); await closeWins();
// Reorder sections in Properties: drag the last section's grip to the top
const g = await W(() => { const secs = [...document.querySelectorAll('.props .psec, .panel-body .psec')].filter((x) => x.offsetParent); const last = secs[secs.length - 1], first = secs[secs.length - 2]; last.scrollIntoView({ block: 'end' }); const r = last.querySelector('.sec-grip').getBoundingClientRect(), f = first.getBoundingClientRect(); return { x: r.x + 6, y: r.y + 6, ty: f.top + 4, all: secs.map((x) => x.dataset.sk).join('|'), name: last.dataset.sk, first: first.dataset.sk }; });
await page.mouse.move(g.x, g.y); await page.mouse.down(); await page.mouse.move(g.x, g.ty, { steps: 8 }); await page.mouse.up(); await wait(150);
check('Sections can be dragged into another order', await W((n) => { const secs = [...document.querySelectorAll('.panel-body .psec')].filter((x) => x.offsetParent); return secs[secs.length - 2].dataset.sk === n; }, g.name), `${g.name} above ${g.first}`);
await W(() => window.vectorforge.store.setSelection([])); await wait(100);
await W((id) => { const a = window.vectorforge; a.store.setSelection([Object.values(a.store.doc.nodes).find((n) => n.type === 'rect').id]); }); await wait(250);
check('Section order is remembered', await W((n) => { const secs = [...document.querySelectorAll('.panel-body .psec')].filter((x) => x.offsetParent); return secs[secs.length - 2].dataset.sk === n; }, g.name));
await shot('w25-sections');
}
check('No page errors', errors.length === 0, errors.join('\n'));
await browser.close();
