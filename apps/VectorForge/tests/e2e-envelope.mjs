// Envelope Warp as a live, re-editable effect (shapes and text). Usage like e2e-smoke.mjs.
import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.stack ?? e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(process.argv[2] ?? 'http://localhost:4173/', { waitUntil: 'networkidle0' });
await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
await page.evaluate(() => { const a = window.vectorforge; const L = Object.values(a.store.doc.nodes).find((n) => n.type === 'layer'); a.store.load({ ...a.store.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] }); });
await new Promise((r) => setTimeout(r, 300));
const box = await (await page.$('canvas.vf-canvas')).boundingBox();
const S = (x, y) => [box.x + x, box.y + y];
const W = (fn, ...a) => page.evaluate(fn, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (name, ok, extra = '') => console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`);
// A rectangle, then a text
await W(() => window.vectorforge.toolbox.pick('rect'));
await page.mouse.move(...S(250, 200)); await page.mouse.down(); for (let i = 1; i <= 8; i++) await page.mouse.move(...S(250 + i * 25, 200 + i * 12)); await page.mouse.up();
const rid = await W(() => window.vectorforge.store.selection[0]);
await W(() => window.vectorforge.toolbox.pick('envelope'));
await sleep(100);
const bar = await W(() => [...document.querySelectorAll('.cb-btn')].map((b) => b.textContent + (b.disabled ? '(off)' : '')).join(','));
check('control bar', bar.includes('Release(off)') && bar.includes('Expand(off)'), bar);
// Pick Arc style via tool
await W(() => window.vectorforge.editor.tools.get('envelope').setStyle('arc', 60));
let r = await W((id) => { const n = window.vectorforge.store.get(id); return { type: n.type, fx: n.effects?.map((e) => e.kind), w: n.w, undo: window.vectorforge.store.history?.length }; }, rid);
check('arc adds a live envelope, rect stays a rect', r.type === 'rect' && r.fx?.includes('envelope') && r.w > 100, JSON.stringify(r));
// drag the top-middle handle
const g = await W(() => window.vectorforge.editor.tools.get('envelope').grid.map((p) => window.vectorforge.editor.viewport.toScreen(p)));
const q = { x: g[1].x + box.x, y: g[1].y + box.y };
await page.mouse.move(q.x, q.y); await page.mouse.down(); for (let i = 1; i <= 6; i++) await page.mouse.move(q.x, q.y - i * 8); await page.mouse.up();
// reopen: select nothing, then the rect
await W(() => window.vectorforge.store.setSelection([]));
await W((id) => window.vectorforge.store.setSelection([id]), rid);
const g2 = await W(() => window.vectorforge.editor.tools.get('envelope').grid?.map((p) => window.vectorforge.editor.viewport.toScreen(p)));
check('reopens the warped grid', g2 && Math.abs(g2[1].y + box.y - (q.y - 48)) < 2, `${g2?.[1].y + box.y} vs ${q.y - 48}`);
// text
await W(() => window.vectorforge.toolbox.pick('text'));
await page.mouse.click(...S(300, 520)); await page.keyboard.type('WARP me'); await page.keyboard.press('Escape');
await sleep(200);
const tid = await W(() => window.vectorforge.store.selection.find((id) => window.vectorforge.store.get(id).type === 'text'));
await W(() => window.vectorforge.toolbox.pick('envelope'));
await W((id) => window.vectorforge.store.setSelection([id]), tid);
await W(() => window.vectorforge.editor.tools.get('envelope').setStyle('flag', 50));
await sleep(300);
r = await W((id) => { const a = window.vectorforge, n = a.store.get(id); return { type: n.type, text: n.text, fx: n.effects?.map((e) => e.kind) }; }, tid);
check('text keeps being text with an envelope', r.type === 'text' && r.fx?.includes('envelope'), JSON.stringify(r));
await page.screenshot({ path: '/tmp/env1.png' });
// release
await W(() => window.vectorforge.editor.tools.get('envelope').release());
r = await W((id) => window.vectorforge.store.get(id).effects?.length ?? 0, tid);
check('release', r === 0);
await W(() => window.vectorforge.editor.undo?.() ?? window.vectorforge.store.undo());
r = await W((id) => window.vectorforge.store.get(id).effects?.length ?? 0, tid);
check('undo brings it back', r === 1);
await W(() => window.vectorforge.editor.tools.get('envelope').expand());
r = await W(() => { const s = window.vectorforge.store; return s.selection.map((id) => s.get(id).type); });
check('expand makes a path', r[0] === 'path', JSON.stringify(r));
// svg export of a text with envelope: undo again
console.log('errors', errors.slice(0, 5));
await browser.close();
