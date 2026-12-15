// Headless end-to-end check of the Illustrator-style UI with Inkscape keys.
// Usage: npm run build && npm run preview, then: node tests/e2e-smoke.mjs [url]   (CHROME=/path/to/chrome)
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
await page.waitForSelector('.home-page', { timeout: 3000 }).catch(() => {});
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
await new Promise((r) => setTimeout(r, 400));
const shot = (n) => page.screenshot({ path: `${out}${n}.png` });
await shot('a1-start');
const box = await (await page.$('canvas.vf-canvas')).boundingBox();
const S = (x, y) => [box.x + x, box.y + y];
const drag = async (a, b, mods = []) => { for (const m of mods) await page.keyboard.down(m); await page.mouse.move(...S(...a)); await page.mouse.down(); for (let i = 1; i <= 10; i++) await page.mouse.move(...S(a[0] + (b[0] - a[0]) * i / 10, a[1] + (b[1] - a[1]) * i / 10)); await page.mouse.up(); for (const m of mods) await page.keyboard.up(m); };
const key = async (k, mods = []) => { for (const m of mods) await page.keyboard.down(m); await page.keyboard.press(k); for (const m of mods) await page.keyboard.up(m); };
const st = () => page.evaluate(() => { const a = window.vectorforge; return { tool: a.editor.tool.id, sel: a.store.selection.map((id) => a.store.get(id).type), n: Object.keys(a.store.doc.nodes).length }; });
const W = (fn, ...args) => page.evaluate(fn, ...args);
const check = (name, ok, extra = '') => console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`);

// Empty document
await W(() => { const a = window.vectorforge; const L = Object.values(a.store.doc.nodes).find((n) => n.type === 'layer'); a.store.load({ ...a.store.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] }); });
await new Promise((r) => setTimeout(r, 200));
// Inkscape keys: R rectangle, E ellipse
await key('r'); check('R = rectangle tool', (await st()).tool === 'rect');
await drag([300, 200], [520, 380]);
await key('e'); check('E = ellipse tool', (await st()).tool === 'ellipse');
await drag([450, 300], [650, 500]);
await key('s'); check('S = selection tool', (await st()).tool === 'select');
await key('a', ['Control']);
await key('+', ['Control']);
check('Ctrl++ = union (one path)', (await st()).sel[0] === 'path');
await shot('a2-union');
// Undo union, then pathfinder divide
await key('z', ['Control']);
await W(() => { const a = window.vectorforge; a.keys.run('select.all'); a.keys.run('path.pf.divide'); });
const div = await st(); check('Pathfinder divide', div.sel.length === 3 && div.sel.every((t) => t === 'path'), JSON.stringify(div.sel));
await key('z', ['Control']);
// Rect live corners: select rect, drag its corner widget
const rc = await W(() => { const a = window.vectorforge, s = a.store; const r = Object.values(s.doc.nodes).find((n) => n.type === 'rect'); s.setSelection([r.id]); const vp = a.editor.viewport; const m = s.worldMatrix(r.id); const p = { x: m[4] + 0, y: m[5] + 0 }; const sp = vp.toScreen(p); return { id: r.id, x: sp.x, y: sp.y, z: vp.zoom }; });
await new Promise((r) => setTimeout(r, 100));
// widget sits 16px inside along the bisector (≈ 11.3, 11.3)
await drag([rc.x + 11.3, rc.y + 11.3], [rc.x + 45, rc.y + 45]);
const radius = await W((id) => window.vectorforge.store.get(id).radius, rc.id);
check('Corner widget rounds all 4 corners', radius.every((r) => r > 10 && r === radius[0]), JSON.stringify(radius));
await shot('a3-corners');
// Node tool: N, shows anchors; Shift+drag single corner in node tool
await key('n'); check('N = node tool', (await st()).tool === 'direct');
await shot('a4-node');
await key('Escape'); await key('s');
await W((id) => window.vectorforge.store.setSelection([id]), rc.id);
await new Promise((r) => setTimeout(r, 100));
// Rotation by hovering just outside the top-right corner and dragging (Ctrl, the constrain key = 15°)
const fr = await W(() => { const a = window.vectorforge; const st = a.editor.tools.get('select'); const f = st.frame(); const vp = a.editor.viewport; const tr = vp.toScreen({ x: f.m[0] * (f.b.x + f.b.w) + f.m[2] * f.b.y + f.m[4], y: f.m[1] * (f.b.x + f.b.w) + f.m[3] * f.b.y + f.m[5] }); return tr; });
await drag([fr.x + 18, fr.y - 18], [fr.x + 70, fr.y + 60], ['Control']);
const rot = await W((id) => window.vectorforge.store.get(id).transform.rotation, rc.id);
check('Hover-corner rotation snaps to 15°', Math.abs(rot) > 1 && Math.abs(rot % 15) < 1e-6, String(rot));
// Star tool via *
await key('*');
check('* = star tool', (await st()).tool === 'star');
await drag([800, 250], [860, 190]);
check('Star drawn as live shape', (await st()).sel[0] === 'star');
// Knife across the ellipse (nothing selected → cuts what's under)
await W(() => window.vectorforge.store.setSelection([]));
await W(() => window.vectorforge.toolbox.pick('knife'));
const before = (await st()).n;
await drag([420, 520], [700, 330]);
const afterKnife = await st();
check('Knife splits shapes', afterKnife.n > before, `${before} → ${afterKnife.n}`);
// Eraser
await W(() => { const a = window.vectorforge; a.editor.options.eraserSize = 30; a.toolbox.pick('eraser'); });
await drag([320, 300], [500, 300]);
check('Eraser cuts', (await st()).sel.length >= 1);
await shot('a5-knife-eraser');
// Flyout opens on right-click
const shapes = await page.$('.tool-btn[data-tool="rect"], .tool-btn[data-tool="ellipse"], .tool-btn[data-tool="star"]');
await shapes.click({ button: 'right' });
await new Promise((r) => setTimeout(r, 150));
check('Tool flyout opens', !!(await page.$('.flyout')));
await shot('a6-flyout');
await page.keyboard.press('Escape'); await page.mouse.click(700, 13); // an empty spot of the menu bar (the Home button sits at its left end)
// Theme: Light + Illustrator keys through prefs
await W(() => { window.vectorforge.keys.run('file.prefs'); });
await new Promise((r) => setTimeout(r, 200));
await shot('a7-prefs');
await page.evaluate(() => { [...document.querySelectorAll('.theme-sw')].find((b) => b.textContent.includes('Light') && !b.textContent.includes('Medium'))?.click(); });
await new Promise((r) => setTimeout(r, 200));
const bg = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--panel').trim());
check('Light theme applies', parseInt(bg.slice(1, 3), 16) > 200, bg);
await page.keyboard.press('Escape');
await shot('a8-light');
// Switch the key scheme to Illustrator in Preferences and test V/M keys
await W(() => { const a = window.vectorforge; a.keys.run('file.prefs'); });
await new Promise((r) => setTimeout(r, 150));
await page.evaluate(() => { [...document.querySelectorAll('.prefs-nav button')].find((b) => b.textContent === 'Keyboard').click(); });
await page.select('.prefs-pane select', 'illustrator');
await page.keyboard.press('Escape');
await key('m'); const tm = (await st()).tool; await key('v'); const tv = (await st()).tool;
check('Illustrator scheme: M = rect, V = selection', tm === 'rect' && tv === 'select', `${tm}/${tv}`);
// back to dark
await W(() => { const a = window.vectorforge; a.keys.run('file.prefs'); });
await new Promise((r) => setTimeout(r, 150));
await page.evaluate(() => document.querySelector('.prefs-nav button[data-id="interface"]').click());
await page.evaluate(() => { [...document.querySelectorAll('.theme-sw')].find((b) => b.textContent.includes('Medium Dark')).click(); });
await page.keyboard.press('Escape');
// Docked panels: open Pathfinder, Gradient
for (const id of ['pathfinder', 'gradient', 'stroke', 'transform', 'align', 'swatches', 'transparency', 'layers', 'color']) await W((i) => window.vectorforge['host'].open(i), id);
await W(() => { const a = window.vectorforge; a.keys.run('select.all'); });
await new Promise((r) => setTimeout(r, 200));
await shot('a9-panels');
check('No page errors', errors.length === 0, errors.join('\n'));
await browser.close();
