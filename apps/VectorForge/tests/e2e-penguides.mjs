// Pen undo per node, the movable mirror line, Delete on guides / the mirror line. Usage like e2e-smoke.mjs.
import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.goto(process.argv[2] ?? 'http://localhost:4173/', { waitUntil: 'networkidle0' });
await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
await page.evaluate(() => { const a = window.vectorforge; const L = Object.values(a.store.doc.nodes).find((n) => n.type === 'layer'); a.store.load({ ...a.store.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const box = await (await page.$('canvas.vf-canvas')).boundingBox();
const S = (x, y) => [box.x + x, box.y + y];
const check = (name, ok, extra = '') => console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`);
const nodes = () => page.evaluate(() => { const s = window.vectorforge.store; const p = Object.values(s.doc.nodes).filter((n) => n.type === 'path'); return p.map((n) => n.d[0].nodes.length); });
await page.evaluate(() => window.vectorforge.toolbox.pick('pen'));
await page.evaluate(() => { window.vectorforge.editor.snapper.settings.enabled = false; });
for (const [x, y] of [[300, 300], [400, 300], [450, 400], [350, 450]]) { await page.mouse.click(...S(x, y)); await sleep(50); }
check('4 nodes', (await nodes())[0] === 4, JSON.stringify(await nodes()));
await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control'); await sleep(50);
check('undo removes one node', (await nodes())[0] === 3, JSON.stringify(await nodes()));
await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control'); await sleep(50);
check('undo again', (await nodes())[0] === 2, JSON.stringify(await nodes()));
await page.keyboard.down('Control'); await page.keyboard.down('Shift'); await page.keyboard.press('z'); await page.keyboard.up('Shift'); await page.keyboard.up('Control'); await sleep(50);
check('redo puts it back', (await nodes())[0] === 3, JSON.stringify(await nodes()));
await page.mouse.click(...S(250, 420)); await sleep(50);
check('drawing goes on', (await nodes())[0] === 4, JSON.stringify(await nodes()));
await page.keyboard.press('Enter'); await sleep(50);
check('finished path', (await nodes())[0] === 4);
// symmetry: drag the line, delete with key
await page.evaluate(() => window.vectorforge.toolbox.pick('symmetry'));
await sleep(100);
const c0 = await page.evaluate(() => { const ed = window.vectorforge.editor; const c = ed.symmetry.center ?? { x: ed.store.doc.width / 2, y: ed.store.doc.height / 2 }; return ed.viewport.toScreen({ x: c.x, y: c.y + 120 }); });
await page.mouse.move(box.x + c0.x, box.y + c0.y); await page.mouse.down();
for (let i = 1; i <= 6; i++) await page.mouse.move(box.x + c0.x + i * 10, box.y + c0.y + i * 3);
await page.mouse.up();
const cen = await page.evaluate(() => window.vectorforge.editor.symmetry.center);
check('mirror line moved', !!cen && cen.x > 0, JSON.stringify(cen));
const t = await page.evaluate(() => { const ed = window.vectorforge.editor; const c = ed.symmetry.center; const a = ed.symmetry.angle * Math.PI / 180; return ed.viewport.toScreen({ x: c.x + Math.sin(a) * 72 / ed.viewport.zoom, y: c.y - Math.cos(a) * 72 / ed.viewport.zoom }); });
await page.mouse.move(box.x + t.x, box.y + t.y); await page.mouse.down();
for (let i = 1; i <= 6; i++) await page.mouse.move(box.x + t.x + i * 10, box.y + t.y);
await page.mouse.up();
check('mirror line turned', await page.evaluate(() => window.vectorforge.editor.symmetry.angle) > 10, String(await page.evaluate(() => window.vectorforge.editor.symmetry.angle)));
// hover the line & press Delete
const c1 = await page.evaluate(() => { const ed = window.vectorforge.editor; const c = ed.symmetry.center; return ed.viewport.toScreen(c); });
await page.mouse.move(box.x + c1.x, box.y + c1.y); await sleep(50);
await page.keyboard.press('Delete'); await sleep(50);
check('Delete turns symmetry off', await page.evaluate(() => window.vectorforge.editor.symmetry.mode) === 'off');
// guides: drag from top ruler, then hover + Delete
await page.evaluate(() => window.vectorforge.toolbox.pick('select'));
await page.mouse.move(box.x + 600, box.y + 8); await page.mouse.down(); for (let i = 1; i <= 6; i++) await page.mouse.move(box.x + 600, box.y + 8 + i * 30); await page.mouse.up();
const g = await page.evaluate(() => window.vectorforge.store.doc.guides.length);
await page.mouse.move(box.x + 650, box.y + 188); await sleep(50);
await page.keyboard.press('Delete'); await sleep(50);
check('guide deleted with Delete', g === 1 && await page.evaluate(() => window.vectorforge.store.doc.guides.length) === 0, `${g}`);
console.log(errors);
await browser.close();
