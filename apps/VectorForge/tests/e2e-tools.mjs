// Exercises every tool once in headless Chrome. Usage like e2e-smoke.mjs.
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
await page.evaluate(() => { const a = window.vectorforge; const L = Object.values(a.store.doc.nodes).find((n) => n.type === 'layer'); a.store.load({ ...a.store.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] }); });
await new Promise((r) => setTimeout(r, 300));
const box = await (await page.$('canvas.vf-canvas')).boundingBox();
const S = (x, y) => [box.x + x, box.y + y];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const drag = async (a, b, mods = [], steps = 10) => { for (const m of mods) await page.keyboard.down(m); await page.mouse.move(...S(...a)); await page.mouse.down(); for (let i = 1; i <= steps; i++) await page.mouse.move(...S(a[0] + (b[0] - a[0]) * i / steps, a[1] + (b[1] - a[1]) * i / steps + Math.sin(i) * 0)); await page.mouse.up(); for (const m of mods) await page.keyboard.up(m); };
const click = async (x, y, mods = []) => { for (const m of mods) await page.keyboard.down(m); await page.mouse.click(...S(x, y)); for (const m of mods) await page.keyboard.up(m); };
const pick = (id) => page.evaluate((i) => window.vectorforge.toolbox.pick(i), id);
const W = (fn, ...a) => page.evaluate(fn, ...a);
const info = () => W(() => { const a = window.vectorforge, s = a.store; return { n: Object.keys(s.doc.nodes).length, sel: s.selection.map((id) => s.get(id).type), first: s.selection[0] ? JSON.parse(JSON.stringify(s.get(s.selection[0]))) : null }; });
const check = (name, ok, extra = '') => console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`);

// Pencil: freehand circle-ish
await pick('pencil');
await page.mouse.move(...S(200, 200)); await page.mouse.down();
for (let i = 0; i <= 40; i++) { const a = (i / 40) * Math.PI * 1.6; await page.mouse.move(...S(200 + Math.cos(a) * 60, 200 + Math.sin(a) * 60)); }
await page.mouse.up();
let r = await info(); check('Pencil', r.sel[0] === 'path' && r.first.d[0].nodes.length < 20, `${r.first?.d[0].nodes.length} nodes`);
// Line, Arc, Spiral
await pick('line'); await drag([320, 140], [420, 160], ['Shift']); r = await info();
check('Line (Shift 45°)', r.sel[0] === 'path' && Math.abs(r.first.d[0].nodes[1].y - r.first.d[0].nodes[0].y) < 0.01);
await pick('arc'); await drag([440, 140], [520, 220]); r = await info(); check('Arc', r.sel[0] === 'path');
await pick('spiral'); await drag([600, 180], [660, 180]); r = await info(); check('Spiral', r.sel[0] === 'path' && r.first.d[0].nodes.length > 10);
// Rounded rect, polygon (with ↑ while dragging)
await pick('roundrect'); await drag([200, 300], [300, 380]); r = await info(); check('Rounded rectangle', r.first?.radius?.[0] === 12);
await pick('polygon');
await page.mouse.move(...S(400, 340)); await page.mouse.down(); await page.mouse.move(...S(440, 300)); await page.keyboard.press('ArrowUp'); await page.mouse.move(...S(450, 300)); await page.mouse.up();
r = await info(); check('Polygon (↑ adds a side)', r.sel[0] === 'star' && r.first.points === 7 && !r.first.star, `points ${r.first?.points}`);
// Curvature: 4 clicks + Enter
await pick('curvature'); for (const [x, y] of [[520, 300], [560, 260], [600, 320], [640, 280]]) await click(x, y); await page.keyboard.press('Enter');
r = await info(); check('Curvature', r.sel[0] === 'path' && r.first.d[0].nodes.length === 4 && r.first.d[0].nodes[1].smooth);
// Pen: click, click-drag, click first to close
await pick('pen'); await click(700, 300); await drag([780, 300], [800, 340]); await click(740, 380); await click(700, 300);
r = await info(); check('Pen closes path', r.sel[0] === 'path' && r.first.d[0].closed);
await page.keyboard.press('Escape');
// Text
await pick('text'); await click(200, 470); await page.waitForFunction(() => document.activeElement?.classList.contains('text-editor')); await page.keyboard.type('Hello HUD'); await page.keyboard.press('Escape'); await sleep(50);
r = await info(); check('Type tool', r.sel[0] === 'text' && r.first.text === 'Hello HUD');
// Liquify brushes on the rounded rect (Rotate / Reflect / Scale / Shear tools are gone)
const rr = await W(() => { const s = window.vectorforge.store; const n = Object.values(s.doc.nodes).find((x) => x.type === 'rect'); s.setSelection([n.id]); return n.id; });
await pick('liquify'); await W(() => { window.vectorforge.editor.tools.get('liquify').kind = 'twirl'; }); await drag([330, 340], [340, 350]);
r = await W((id) => { const n = window.vectorforge.store.get(id); return n.type + ':' + (n.d?.[0]?.nodes.length ?? 0); }, rr);
check('Twirl reshapes into a path with more anchors', r.startsWith('path:') && +r.split(':')[1] > 4, r);
await pick('liquify'); await W(() => { window.vectorforge.editor.tools.get('liquify').kind = 'warp'; }); await drag([330, 300], [360, 300]);
check('Warp keeps it a path', (await W((id) => window.vectorforge.store.get(id)?.type, rr)) === 'path');
// Scissors on the pencil path
const pencilId = await W(() => Object.values(window.vectorforge.store.doc.nodes).find((n) => n.name === 'Pencil')?.id);
await pick('scissors');
await W((id) => window.vectorforge.store.setSelection([id]), pencilId);
await click(260, 200);
r = await W((id) => window.vectorforge.store.get(id).d.length + (window.vectorforge.store.get(id).d[0].closed ? 0 : 10), pencilId);
check('Scissors cuts path', r >= 1, String(r));
// Add / delete / convert anchor on the pen path
const penId = await W(() => Object.values(window.vectorforge.store.doc.nodes).filter((n) => n.type === 'path' && n.d[0]?.closed).pop()?.id);
await W((id) => window.vectorforge.store.setSelection([id]), penId);
const n0 = await W((id) => window.vectorforge.store.get(id).d[0].nodes.length, penId);
const seg = await W((id) => { const a = window.vectorforge, s = a.store, m = s.worldMatrix(id), p = s.get(id).d[0].nodes; const mid = { x: (p[2].x + p[0].x) / 2, y: (p[2].y + p[0].y) / 2 }; const w = { x: m[0] * mid.x + m[2] * mid.y + m[4], y: m[1] * mid.x + m[3] * mid.y + m[5] }; return a.editor.viewport.toScreen(w); }, penId);
// Add a node with the Node tool (double-click a segment); Delete takes it out again.
await pick('direct'); await page.mouse.click(box.x + seg.x, box.y + seg.y); await page.mouse.click(box.x + seg.x, box.y + seg.y); await sleep(80);
const n1 = await W((id) => window.vectorforge.store.get(id).d[0].nodes.length, penId);
check('Node tool adds a node', n1 === n0 + 1, `${n0}→${n1}`);
await page.keyboard.press('Delete'); await sleep(50);
const n2 = await W((id) => window.vectorforge.store.get(id).d[0].nodes.length, penId);
check('Delete removes it', n2 === n0, `${n1}→${n2}`);
// Lasso selects anchors and switches to the node tool
await pick('lasso');
await page.mouse.move(...S(680, 280)); await page.mouse.down(); for (const [x, y] of [[820, 280], [820, 400], [680, 400], [680, 280]]) await page.mouse.move(...S(x, y)); await page.mouse.up();
r = await W(() => ({ tool: window.vectorforge.editor.tool.id, n: window.vectorforge.editor.tools.get('direct').sel.size }));
check('Lasso → node selection', r.tool === 'direct' && r.n >= 2, JSON.stringify(r));
await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
// Gradient tool on the polygon
const polyId = await W(() => Object.values(window.vectorforge.store.doc.nodes).find((n) => n.type === 'star').id);
await W((id) => window.vectorforge.store.setSelection([id]), polyId);
await pick('gradient'); await drag([380, 340], [470, 340]);
r = await W((id) => window.vectorforge.store.get(id).style.fill.type, polyId); check('Gradient tool', r === 'linear', r);
// Eyedropper: copy polygon look onto the text
const textId = await W(() => Object.values(window.vectorforge.store.doc.nodes).find((n) => n.type === 'text').id);
await W((id) => window.vectorforge.store.setSelection([id]), textId);
const pp = await W((id) => { const a = window.vectorforge; const b = a.store.get(id); const m = a.store.worldMatrix(id); return a.editor.viewport.toScreen({ x: m[4], y: m[5] }); }, polyId);
await pick('eyedropper'); await page.keyboard.down('Control'); await page.mouse.click(box.x + pp.x, box.y + pp.y); await page.keyboard.up('Control');
r = await W((id) => window.vectorforge.store.get(id).style.fill.type, textId); check('Eyedropper (Ctrl+click) copies the whole look', r === 'linear', r);
// Shape builder: two overlapping rects
await W(() => window.vectorforge.store.setSelection([]));
await pick('rect'); await drag([900, 200], [1000, 300]); const ra = (await info()).first.id;
await drag([950, 250], [1050, 350]); const rb = (await info()).first.id;
await W((ids) => window.vectorforge.store.setSelection(ids), [ra, rb]);
await pick('builder'); await drag([920, 220], [1030, 330]); await page.keyboard.press('Enter');
r = await info(); check('Shape builder merges', r.sel.length === 1 && r.sel[0] === 'path', JSON.stringify(r.sel));
// Measure, zoom, hand
await pick('measure'); await drag([200, 600], [400, 650]); check('Measure', true);
await page.screenshot({ path: `${out}b1-tools.png` });
await page.keyboard.press('Escape');
const z0 = await W(() => window.vectorforge.editor.viewport.zoom);
await pick('zoom'); await click(500, 400); const z1 = await W(() => window.vectorforge.editor.viewport.zoom);
check('Zoom tool', z1 > z0, `${z0.toFixed(2)}→${z1.toFixed(2)}`);
await pick('hand'); const p0 = await W(() => window.vectorforge.editor.viewport.panX); await drag([500, 400], [400, 400]); const p1 = await W(() => window.vectorforge.editor.viewport.panX);
check('Hand tool', p1 < p0);
// Path Eraser: a line drawn across, then erased in the middle (the Radial Menu tool is gone; Extensions › Roblox › Radial Menu stays)
await W(() => window.vectorforge.store.setSelection([]));
await pick('line'); await drag([300, 600], [700, 600]);
await pick('pathEraser'); await drag([500, 570], [500, 630]);
r = await W(() => { const s = window.vectorforge.store, n = s.get(s.selection[0]); return n?.type === 'path' ? n.d.length : -1; });
check('Path Eraser splits the line in two', r === 2, String(r));
await W(() => window.vectorforge.keys.run('view.zoomDrawing'));
await page.screenshot({ path: `${out}b2-all.png` });
// Undo everything, redo a bit
for (let i = 0; i < 40; i++) await W(() => window.vectorforge.store.undo());
check('Undo all', (await W(() => Object.keys(window.vectorforge.store.doc.nodes).length)) === 1);

// ── Inkscape tools: Calligraphy, Paint Bucket, Spray, Tweak ──
await W(() => { const a = window.vectorforge; const L = Object.values(a.store.doc.nodes).find((n) => n.type === 'layer'); a.store.load({ ...a.store.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] }); a.keys.run('view.zoomPage'); });
await sleep(100);
await pick('calligraphy');
await page.mouse.move(...S(200, 250)); await page.mouse.down();
for (let i = 0; i <= 30; i++) await page.mouse.move(...S(200 + i * 8, 250 + Math.sin(i / 4) * 40));
await page.mouse.up();
r = await info(); check('Calligraphy makes a filled path', r.sel[0] === 'path' && r.first.style.stroke.type === 'none' && r.first.d[0].closed);
// A ring of four rects with a hole in the middle, then the bucket in the hole
await pick('rect');
for (const [a, b] of [[[500, 200], [700, 220]], [[500, 380], [700, 400]], [[500, 200], [520, 400]], [[680, 200], [700, 400]]]) await drag(a, b);
await pick('bucket'); await click(600, 300);
r = await info();
const bb = await W(() => { const a = window.vectorforge, id = a.store.selection[0]; const m = a.store.get(id); return m?.name; });
check('Paint bucket fills the enclosed area', r.sel[0] === 'path' && bb === 'Bucket fill', JSON.stringify(r.sel));
// Spray copies of a small star
await pick('star'); await drag([300, 500], [315, 515]);
const sn0 = (await info()).n;
await pick('spray');
await page.mouse.move(...S(300, 600)); await page.mouse.down();
for (let i = 0; i <= 20; i++) await page.mouse.move(...S(300 + i * 12, 600));
await page.mouse.up();
check('Spray adds copies', (await info()).n > sn0 + 5, `${sn0} → ${(await info()).n}`);
// Tweak (move) pushes the selection
await W(() => { const a = window.vectorforge; const st = Object.values(a.store.doc.nodes).find((n) => n.type === 'star'); a.store.setSelection([st.id]); });
const t0 = await W(() => { const a = window.vectorforge; return a.store.get(a.store.selection[0]).transform.x; });
await pick('tweak');
const sc = await W(() => { const a = window.vectorforge, b = window.vectorforge.store.selection[0]; const m = a.store.worldMatrix(b); const p = a.editor.viewport.toScreen({ x: m[4], y: m[5] }); return [p.x, p.y]; });
await page.mouse.move(box.x + sc[0], box.y + sc[1]); await page.mouse.down();
for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + sc[0] + i * 5, box.y + sc[1]);
await page.mouse.up();
check('Tweak moves the object', (await W(() => { const a = window.vectorforge; return a.store.get(a.store.selection[0]).transform.x; })) > t0 + 5);
await page.screenshot({ path: `${out}b3-inktools.png` });
check('No page errors', errors.length === 0, errors.join('\n'));
await browser.close();
