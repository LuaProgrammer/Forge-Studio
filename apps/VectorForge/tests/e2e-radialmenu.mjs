// Radial Menu Generator: a live menu (equal slices, the same corners, icons / labels / badges upright by default),
// sub rings, Isolate slice (a square the size of the menu, centered), Expand. Usage like e2e-smoke.mjs.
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
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`, extra ?? ''); };
await page.evaluate(() => { const s = window.vectorforge.store; for (const L of s.childrenOf(null)) for (const c of [...s.childrenOf(L)]) s.remove(c); s.commit('clear'); s.setSelection([]); });
await page.evaluate(() => window.vectorforge.keys.run('ext.radial'));
await sleep(500);
const info = () => page.evaluate(() => {
  const s = window.vectorforge.store;
  const g = Object.values(s.doc.nodes).find((n) => n.type === 'group' && n.radialMenu);
  if (!g) return null;
  const all = []; const walk = (id) => { const n = s.get(id); all.push(n); (n.children ?? []).forEach(walk); }; g.children.forEach(walk);
  const slices = all.filter((n) => /^Slice \d+$/.test(n.name));
  const b = window.vectorforge.ext.bounds(g.id);
  return { id: g.id, slices: slices.length, ring: all.filter((n) => /^Ring \d/.test(n.name)).length, labels: all.filter((n) => n.name === 'Label').map((n) => n.transform.rotation), icons: all.filter((n) => n.name.startsWith('Icon (')).length, badges: all.filter((n) => n.name === 'Badge').length,
    corners: slices[0]?.d[0].nodes.filter((a) => a.r).map((a) => a.r), frame: all.some((n) => n.name === 'Frame (whole menu)'), b, gx: g.transform.x, gy: g.transform.y, gen: all.every((n) => n.generated === 'radial'), live: !!g.radialMenu };
});
let r = await info();
check(r && r.slices === 8 && r.icons === 8 && r.labels.length === 8 && r.labels.every((x) => x === 0) && r.badges === 8 && r.corners.length === 4 && r.gen, 'live menu: 8 equal slices with corners, icons, labels (upright) and badges', r);
await page.screenshot({ path: '/tmp/e2e/radial-dialog.png' });
// Change the count live in the dialog.
const box = await page.$('.xf-dialog .sl input');
await box.click({ clickCount: 3 }); await box.type('6'); await page.keyboard.press('Enter'); await sleep(300);
r = await info();
check(r.slices === 6, 'the slice count changes live', r.slices);
await page.evaluate(() => [...document.querySelectorAll('.modal-panel .btn')].find((b) => b.textContent === 'Make').click());
await sleep(300);
const undoLabel = await page.evaluate(() => window.vectorforge.store.history?.at?.(-1)?.label ?? '');
r = await info();
check(r && r.slices === 6 && r.live, 'Make keeps it as a live menu', undoLabel);
// Sub rings and orientation through the recipe.
const out = await page.evaluate((id) => {
  const a = window.vectorforge, s = a.store, g = s.get(id);
  // Go through the Properties path: the radial menu recipe on the group.
  const spec = { ...g.radialMenu, orient: 'follow', rings: [{ kind: 'own', side: 'outer', thickness: 40, distance: 8, count: 12, startAngle: 0, sweep: 360, slice: 0 }, { kind: 'flyout', side: 'outer', thickness: 30, distance: 60, count: 3, startAngle: 0, sweep: 360, slice: 1 }, { kind: 'aligned', side: 'inner', thickness: 20, distance: 6, count: 1, startAngle: 0, sweep: 360, slice: 0 }] };
  s.update(id, { radialMenu: spec }, true);
  return true;
}, r.id);
void out;
// Rebuild through the Properties panel's Isolate toggle (it calls updateRadialMenu).
await page.evaluate((id) => window.vectorforge.store.setSelection([id]), (await info()).id);
await sleep(300);
const toggled = await page.evaluate(() => { const l = [...document.querySelectorAll('.properties label.check, label.check')].find((x) => x.textContent.startsWith('Isolate slice')); if (!l) return false; l.querySelector('input').click(); return true; });
await sleep(300);
r = await info();
const R = r.b ? r.b.w / 2 : 0;
check(toggled && r.frame && r.slices === 1 && Math.abs(r.b.w - r.b.h) < 1 && Math.abs(r.b.x + r.b.w / 2 - r.gx) < 1 && Math.abs(r.b.y + r.b.h / 2 - r.gy) < 1, 'Isolate slice: one slice in a square centered on the menu center (sub rings count in its size)', { R, b: r.b, gx: r.gx, gy: r.gy });
await page.screenshot({ path: '/tmp/e2e/radial-isolate.png' });
const png = await page.evaluate(async (id) => { const b = await window.vectorforge.ext.png([id], 1); const bm = await createImageBitmap(b); return [bm.width, bm.height]; }, r.id ?? (await info()).id);
check(png[0] === png[1] && png[0] >= 522, 'the isolated slice exports as the whole square (not trimmed)', png);
await page.evaluate(() => { const l = [...document.querySelectorAll('label.check')].find((x) => x.textContent.startsWith('Isolate slice')); l.querySelector('input').click(); });
await sleep(300);
r = await info();
check(r.slices === 6 && r.ring === 12 + 3 + 6 && r.labels.some((x) => x !== 0), 'sub rings (own, fly-out, aligned inner) and contents turned with their slices', { ring: r.ring, rot: r.labels });
await page.evaluate(() => window.vectorforge.keys.run('view.zoomPage')); await sleep(300);
await page.screenshot({ path: '/tmp/e2e/radial-rings.png' });
// Edit… from Properties: live changes, OK keeps them.
await page.evaluate(() => [...document.querySelectorAll('.btn')].find((b) => b.textContent === 'Edit…').click());
await sleep(400);
const eb = await page.$('.xf-dialog .sl input');
await eb.click({ clickCount: 3 }); await eb.type('4'); await page.keyboard.press('Enter'); await sleep(300);
await page.evaluate(() => [...document.querySelectorAll('.modal-panel .btn')].find((b) => b.textContent === 'OK').click());
await sleep(300);
r = await info();
check(r.slices === 4 && r.ring === 12 + 3 + 4, 'Edit… changes the menu (sub rings kept)', { slices: r.slices, ring: r.ring });
await page.evaluate(() => window.vectorforge.keys.run('edit.undo')); await sleep(200);
r = await info();
check(r.slices === 6, 'one undo step takes the edit back', r.slices);
// Expand.
await page.evaluate(() => [...document.querySelectorAll('.btn')].find((b) => b.textContent === 'Expand' && b.closest('section')?.textContent.includes('Radial menu')).click());
await sleep(200);
const ex = await page.evaluate(() => { const s = window.vectorforge.store; return { live: Object.values(s.doc.nodes).some((n) => n.radialMenu), gen: Object.values(s.doc.nodes).some((n) => n.generated === 'radial'), slices: Object.values(s.doc.nodes).filter((n) => /^Slice \d+$/.test(n.name)).length }; });
check(!ex.live && !ex.gen && ex.slices === 6, 'Expand keeps the pieces as plain objects', ex);
console.log(fails ? `${fails} FAILED` : 'all passed', errors.length ? errors : '');
await browser.close();
