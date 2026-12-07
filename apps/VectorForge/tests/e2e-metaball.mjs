// Headless check of the Metaball path effect on a group: three circles grouped, Metaball added from the Path Effects
// panel, the group drawn as one shape, a circle moved inside the group (the blob follows), and the time per redraw.
// Usage: npm run build && npm run preview, then: node tests/e2e-metaball.mjs [url]   (CHROME=/path/to/chrome)
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
const url = process.argv[2] ?? 'http://localhost:4173/';
const out = new URL('./__screens__/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.stack ?? e.message}`));
await page.goto(url, { waitUntil: 'networkidle0' });
await page.evaluate(async () => { localStorage.clear(); const r = await navigator.storage.getDirectory(); for await (const [n] of r.entries()) await r.removeEntry(n, { recursive: true }); });
await page.reload({ waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const W = (fn, ...args) => page.evaluate(fn, ...args);
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };
await wait(500);
const box = await (await page.$('canvas.vf-canvas')).boundingBox();
const S = (x, y) => [box.x + x, box.y + y];
const drag = async (a, b, steps = 10) => { await page.mouse.move(...S(...a)); await page.mouse.down(); for (let i = 1; i <= steps; i++) await page.mouse.move(...S(a[0] + (b[0] - a[0]) * i / steps, a[1] + (b[1] - a[1]) * i / steps)); await page.mouse.up(); };
await W(() => { const a = window.vectorforge; const L = Object.values(a.store.doc.nodes).find((n) => n.type === 'layer'); a.store.load({ ...a.store.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] }); });
await wait(200);
// Three circles (Ellipse tool, Ctrl for a circle), close together.
await page.keyboard.press('e');
for (const [x, y] of [[420, 300], [560, 330], [480, 450]]) { await page.keyboard.down('Control'); await drag([x, y], [x + 120, y + 120]); await page.keyboard.up('Control'); await wait(100); }
await W(() => window.vectorforge.editor.setTool('select')); await wait(100);
await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.press('g'); await page.keyboard.up('Control'); await wait(200);
const g = await W(() => { const a = window.vectorforge; const n = a.store.get(a.store.selection[0]); return n && { type: n.type, kids: n.children?.length }; });
check('grouped three circles', g?.type === 'group' && g.kids === 3, JSON.stringify(g));
await W(() => window.vectorforge.host.open('effects')); await wait(300);
await W(() => document.querySelector('.fx-add').click()); await wait(150);
const offered = await W(() => [...document.querySelectorAll('.gal-it .gal-n')].map((x) => x.textContent));
check('a group is offered Metaball only', offered.length === 1 && offered[0] === 'Metaball', JSON.stringify(offered));
await W(() => [...document.querySelectorAll('.gal-it')].find((b) => b.querySelector('.gal-n').textContent === 'Metaball').click()); await wait(300);
const r = await W(() => { const a = window.vectorforge, id = a.store.selection[0], n = a.store.get(id); return { fx: n.effects?.map((e) => e.kind), blend: n.effects?.[0]?.blend }; });
check('Metaball added to the group', r.fx?.[0] === 'metaball', JSON.stringify(r));
await page.mouse.click(...S(1100, 700)); await wait(300);
await page.screenshot({ path: `${out}metaball-1.png` });
// Clicking the bridge between two circles selects the group.
// Move a circle inside the group (Alt-click picks inside groups? use the API: enter the group, then drag).
const t = await W(async () => {
  const a = window.vectorforge, g = Object.values(a.store.doc.nodes).find((n) => n.type === 'group');
  const kid = g.children[1], tf = a.store.get(kid).transform;
  const t0 = performance.now(); let frames = 0;
  for (let i = 0; i < 40; i++) {
    a.store.update(kid, { transform: { ...tf, x: tf.x - i * 1.5 } });
    await new Promise((r) => requestAnimationFrame(() => r(0)));
    frames++;
  }
  a.store.commit('move');
  return (performance.now() - t0) / frames;
});
// The same with the effect off: what the metaball itself costs per frame.
const t0 = await W(async () => {
  const a = window.vectorforge, g = Object.values(a.store.doc.nodes).find((n) => n.type === 'group');
  a.store.update(g.id, { effects: g.effects.map((e) => ({ ...e, on: false })) });
  const kid = g.children[1], tf = a.store.get(kid).transform;
  const t0 = performance.now();
  for (let i = 0; i < 40; i++) { a.store.update(kid, { transform: { ...tf, x: tf.x + i * 1.5 } }); await new Promise((r) => requestAnimationFrame(() => r(0))); }
  a.store.undo?.();
  const t = (performance.now() - t0) / 40;
  a.store.update(g.id, { effects: g.effects.map((e) => ({ ...e, on: true })) });
  a.store.update(kid, { transform: tf });
  a.store.commit('back');
  return t;
});
check('redraw while a shape moves inside', t < 50, `${t.toFixed(1)} ms/frame with Metaball, ${t0.toFixed(1)} without`);
await page.mouse.click(...S(560, 420)); await wait(200);
const picked = await W(() => { const a = window.vectorforge; return a.store.get(a.store.selection[0])?.type; });
check('clicking the blob selects the group', picked === 'group', picked);
await wait(300);
await page.screenshot({ path: `${out}metaball-2.png` });
// Double-click enters the group; a click then picks one of its circles, which can be dragged (the blob follows).
await W(() => window.vectorforge.editor.setTool('select')); await wait(100);
// Headless redraws are slow (software canvas): give the double-click a little longer.
await W(() => { window.vectorforge.editor.doubleClickMs = 500; });
await page.mouse.click(...S(1100, 700)); await wait(200);
await page.mouse.click(...S(480, 360)); await page.mouse.click(...S(480, 360)); await wait(700);
const inside = await W(() => { const a = window.vectorforge; return { scope: a.store.get(a.store.scope)?.type, sel: a.store.get(a.store.selection[0])?.type }; });
check('double-click enters the group and picks a circle', inside.scope === 'group' && inside.sel === 'ellipse', JSON.stringify(inside));
const before = await W(() => { const a = window.vectorforge; return a.store.get(a.store.selection[0]).transform.x; });
await drag([480, 360], [420, 300]); await wait(300);
const after = await W(() => { const a = window.vectorforge; return a.store.get(a.store.selection[0]).transform.x; });
check('the circle moves inside the metaball group', after < before - 20, `${before.toFixed(1)} → ${after.toFixed(1)}`);
await page.screenshot({ path: `${out}metaball-3.png` });
await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await wait(300);
await page.screenshot({ path: `${out}metaball-4.png` });
check('no errors', !errors.length, errors.join('\n'));
await browser.close();
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
