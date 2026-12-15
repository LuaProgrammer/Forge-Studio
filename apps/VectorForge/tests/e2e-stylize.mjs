// Extensions › Stylize (built-in, written with the vf API): Sticker Outline and Long Shadow / Extrude, and the
// vf.path shape operations they use. Usage like e2e-smoke.mjs.
import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(process.argv[2] ?? 'http://localhost:4173/', { waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`, extra); };
const seed = () => page.evaluate(() => {
  const a = window.vectorforge, s = a.store, vf = a.ext;
  for (const L of s.childrenOf(null)) for (const c of [...s.childrenOf(L)]) s.remove(c);
  const r = vf.create('star', { name: 'Star', points: 5, outer: 50, inner: 22, star: true, x: 200, y: 200, style: { fill: { type: 'solid', color: '#ffcc22', alpha: 1 }, stroke: { type: 'none' } } });
  vf.commit('seed'); vf.select([r]); return r;
});
const click = (label) => page.evaluate((l) => [...document.querySelectorAll('.modal-panel .btn')].find((b) => b.textContent === l).click(), label);

// vf.path operations
let r = await page.evaluate(() => {
  const vf = window.vectorforge.ext, s = window.vectorforge.store;
  for (const L of s.childrenOf(null)) for (const c of [...s.childrenOf(L)]) s.remove(c);
  const a = vf.create('rect', { w: 100, h: 100, x: 0, y: 0 }), b = vf.create('rect', { w: 100, h: 100, x: 50, y: 0 });
  const u = vf.path.boolean('union', [a, b]), sub = vf.path.boolean('subtract', [a, b]), off = vf.path.offset(a, 10), sw = vf.path.sweep(a, 50, 0);
  const res = { u: vf.bounds(u), sub: vf.bounds(sub), off: vf.bounds(off), sw: vf.bounds(sw) };
  vf.revert(); return res;
});
const near = (b, x, y, w, h) => Math.abs(b.x - x) < 1.5 && Math.abs(b.y - y) < 1.5 && Math.abs(b.w - w) < 1.5 && Math.abs(b.h - h) < 1.5;
check(near(r.u, 0, 0, 150, 100) && near(r.sub, 0, 0, 50, 100) && near(r.off, -10, -10, 120, 120) && near(r.sw, 0, 0, 150, 100), 'vf.path.boolean / offset / sweep', r);

// Sticker Outline
await seed();
await page.evaluate(() => window.vectorforge.keys.run('ext.stickerOutline')); await sleep(400);
await click('Make'); await sleep(300);
r = await page.evaluate(() => { const s = window.vectorforge.store, g = Object.values(s.doc.nodes).find((n) => n.name === 'Sticker'); return g ? g.children.map((c) => s.get(c).name) : null; });
check(r && r.join() === 'Sticker shadow,Sticker outline 2,Sticker outline 1,Star', 'Sticker Outline: shadow, black, white, artwork — biggest behind', r);
const piv = await page.evaluate(() => { const s = window.vectorforge.store, g = Object.values(s.doc.nodes).find((n) => n.name === 'Sticker'), b = window.vectorforge.ext.bounds(g.id); return { px: g.transform.x + g.transform.pivotX, py: g.transform.y + g.transform.pivotY, cx: b.x + b.w / 2, cy: b.y + b.h / 2 }; });
check(Math.abs(piv.px - piv.cx) < 3 && Math.abs(piv.py - piv.cy) < 3, 'the sticker group turns around its middle', piv);
await page.evaluate(() => window.vectorforge.keys.run('view.zoomDrawing')); await sleep(200);
await page.screenshot({ path: '/tmp/e2e/sticker.png' });

// Long Shadow (fading) and Extrude
await seed();
await page.evaluate(() => window.vectorforge.keys.run('ext.longShadow')); await sleep(400);
await click('Make'); await sleep(300);
r = await page.evaluate(() => { const s = window.vectorforge.store, n = Object.values(s.doc.nodes).find((x) => x.name === 'Long shadow' && x.type === 'path'); const b = window.vectorforge.ext.bounds(n.id); return { fill: n.style.fill.type, stops: n.style.fill.stops?.map((x) => x.alpha), b }; });
check(r.fill === 'linear' && r.stops[1] === 0 && r.b.w > 170, 'Long Shadow: a fading shadow running off at 45°', r);
await page.evaluate(() => window.vectorforge.keys.run('view.zoomDrawing')); await sleep(200);
await page.screenshot({ path: '/tmp/e2e/longshadow.png' });
await seed();
await page.evaluate(() => window.vectorforge.keys.run('ext.longShadow')); await sleep(400);
await page.evaluate(() => window.__vfLastDialog.set('mode', 'extrude')); await sleep(200);
await click('Make'); await sleep(300);
r = await page.evaluate(() => { const s = window.vectorforge.store, n = Object.values(s.doc.nodes).find((x) => x.name === 'Extrusion'); return { c: n.style.fill.color, v: window.vectorforge.ext.colors.hsv(n.style.fill.color).v }; });
check(r.v < 80, 'Extrude: sides in a darker version of the art’s color', r);
await page.evaluate(() => window.vectorforge.keys.run('view.zoomDrawing')); await sleep(200);
await page.screenshot({ path: '/tmp/e2e/extrude.png' });
console.log(fails ? `${fails} FAILED` : 'all passed', errors.length ? errors : '');
await browser.close();
