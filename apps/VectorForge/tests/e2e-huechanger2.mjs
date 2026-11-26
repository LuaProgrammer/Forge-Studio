// Hue Changer, the advanced parts: a hue range (only the reds), variations (copies, the original kept), and a live
// preview that stays on when you click elsewhere (kept as an undo step; back in the window it is a preview again).
// Usage like e2e-smoke.mjs.
import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(process.argv[2] ?? 'http://localhost:4173/', { waitUntil: 'networkidle0' });
await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`, extra); };
const seed = () => page.evaluate(() => {
  const a = window.vectorforge, s = a.store, vf = a.ext;
  for (const L of s.childrenOf(null)) for (const c of [...s.childrenOf(L)]) s.remove(c);
  const r = vf.create('rect', { w: 80, h: 80, x: 100, y: 100, name: 'Red', style: { fill: { type: 'solid', color: '#cc2020', alpha: 1 }, stroke: { type: 'none' } } });
  const b = vf.create('rect', { w: 80, h: 80, x: 200, y: 100, name: 'Blue', style: { fill: { type: 'solid', color: '#2040cc', alpha: 1 }, stroke: { type: 'none' } } });
  vf.commit('seed'); vf.select([r, b]); window.ids = [r, b];
});
const colors = () => page.evaluate(() => window.ids.map((id) => window.vectorforge.ext.node(id)?.style.fill.color));
const hue = (c) => page.evaluate((c) => Math.round(window.vectorforge.ext.colors.hsv(c).h), c);
const set = (k, v) => page.evaluate((k, v) => window.__vfLastDialog.set(k, v), k, v);
const click = (label) => page.evaluate((l) => [...document.querySelectorAll('.modal-panel .btn')].find((b) => b.textContent === l).click(), label);

// 1 ─ only the reds turn
await seed();
await page.evaluate(() => window.vectorforge.keys.run('ext.hueChanger')); await sleep(300);
await set('shift', { h: 120, s: 0, v: 0 }); await set('range', 'reds'); await sleep(200);
let c = await colors();
check(await hue(c[0]) === 120 && c[1] === '#2040cc', 'Range › Reds: the red turns, the blue stays', c);
await page.screenshot({ path: '/tmp/e2e/hue2-range.png' });

// 2 ─ leaving the window keeps the result (an undo step); back in it, it is a preview again
const undoN = () => page.evaluate(() => window.vectorforge.store.undoCount());
const n0 = await undoN();
await page.mouse.click(700, 760); await sleep(200);
c = await colors();
const n1 = await undoN();
check(await hue(c[0]) === 120 && n1 === n0 + 1, 'clicking elsewhere keeps the effect, as an undo step', { c, n0, n1 });
await page.evaluate(() => document.querySelector('.xf-dialog .xf-tab').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))); await sleep(200);
c = await colors();
const n2 = await undoN();
check(await hue(c[0]) === 120 && n2 === n0, 'back in the window: a preview again (the step is taken back)', { c, n2 });
await click('Cancel'); await sleep(200);
c = await colors();
check(c[0] === '#cc2020', 'Cancel still takes it all back', c);

// 3 ─ kept, then other work: the result stays, the window goes on with its values (no double shift)
await seed();
await page.evaluate(() => window.vectorforge.keys.run('ext.hueChanger')); await sleep(300);
await set('shift', { h: 120, s: 0, v: 0 }); await sleep(100);
await page.mouse.click(700, 760); await sleep(100);
await page.evaluate(() => { const vf = window.vectorforge.ext; vf.translate(window.ids[1], 0, 10); vf.commit('Move'); });
await page.evaluate(() => document.querySelector('.xf-dialog .xf-tab').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))); await sleep(200);
c = await colors();
const sh = await page.evaluate(() => window.__vfLastDialog.get('shift').h);
check(await hue(c[0]) === 120 && sh === 120, 'kept under other edits: the result stays and the window goes on (a live effect runs from the original colors)', { c, sh });
await click('Cancel'); await sleep(200);

// 4 ─ variations: copies beside the original, each a step further
await seed();
await page.evaluate(() => window.vectorforge.store.setSelection([window.ids[0]]));
await page.evaluate(() => window.vectorforge.keys.run('ext.hueChanger')); await sleep(300);
await set('variations', true); await set('count', 3); await set('step', 60); await sleep(200);
await click('Apply'); await sleep(200);
const v = await page.evaluate(() => Object.values(window.vectorforge.store.doc.nodes).filter((n) => n.name === 'Red').map((n) => [n.style.fill.color, Math.round(window.vectorforge.ext.bounds(n.id).x)]));
const hs = []; for (const [col] of v) hs.push(await hue(col));
check(v.length === 4 && hs.sort((a, b) => a - b).join() === '0,60,120,180', 'variations: the original and three copies, 60° apart', { v, hs });
await page.evaluate(() => window.vectorforge.keys.run('view.zoomDrawing')); await sleep(200);
await page.screenshot({ path: '/tmp/e2e/hue2-variations.png' });
// 5 ─ gray art (a clay render): Set hue tints it, keeping light and dark
await page.evaluate(() => {
  const a = window.vectorforge, s = a.store, vf = a.ext;
  for (const L of s.childrenOf(null)) for (const c of [...s.childrenOf(L)]) s.remove(c);
  const ids = ['#e2e2e2', '#9d9d9d', '#5a5a5a'].map((c, i) => vf.create('rect', { w: 40, h: 40, x: 40 + i * 50, y: 40, style: { fill: { type: 'solid', color: c, alpha: 1 }, stroke: { type: 'none' } } }));
  const g = vf.group(ids, 'Model'); vf.commit('seed'); vf.select([g]); window.ids = ids;
});
await page.evaluate(() => window.vectorforge.keys.run('ext.hueChanger')); await sleep(300);
const mode = await page.evaluate(() => window.__vfLastDialog.get('mode'));
await click('Apply'); await sleep(200);
c = await colors();
const hsvs = await page.evaluate((c) => c.map((x) => window.vectorforge.ext.colors.hsl(x)), c);
check(mode === 'set' && hsvs.every((x) => Math.round(x.h) === 120 && x.s > 20) && hsvs[0].l > hsvs[1].l && hsvs[1].l > hsvs[2].l, 'gray art starts in Set hue and turns green, light and dark kept', { mode, c });
// 6 ─ a live effect: run it again on the result and it edits the same effect (from the original colors), or turns off
await seed();
await page.evaluate(() => window.vectorforge.store.setSelection([window.ids[0]]));
await page.evaluate(() => window.vectorforge.keys.run('ext.hueChanger')); await sleep(300);
await set('shift', { h: 120, s: 0, v: 0 }); await sleep(100); await click('Apply'); await sleep(200);
await page.evaluate(() => window.vectorforge.keys.run('ext.hueChanger')); await sleep(300);
const again = await page.evaluate(() => window.__vfLastDialog.get('shift').h);
await set('shift', { h: 60, s: 0, v: 0 }); await sleep(100); await click('Apply'); await sleep(200);
c = await colors();
const h60 = await hue(c[0]);
await page.evaluate(() => window.vectorforge.keys.run('ext.hueChanger')); await sleep(300);
await set('on', false); await sleep(100); await click('Apply'); await sleep(200);
c = await colors();
const data = await page.evaluate(() => window.vectorforge.ext.data(window.ids[0], 'hueChanger'));
check(again === 120 && h60 === 60 && c[0] === '#cc2020' && data === undefined, 'live effect: reopening edits it (60° from the original, not 180°), Effect off restores the colors', { again, h60, c, data });
console.log(fails ? `${fails} FAILED` : 'all passed', errors.length ? errors : '');
await browser.close();
