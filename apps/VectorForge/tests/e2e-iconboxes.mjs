// Icon Boxes (fit each box to its object, red 0 % size box), live previews coming off while you work elsewhere,
// and the Object Wrapper & Whiten example (the Inkscape extension, ported). Usage like e2e-smoke.mjs.
import puppeteer from 'puppeteer-core';
import fs from 'fs';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (name, ok, extra = '') => console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`);
const W = (fn, ...a) => page.evaluate(fn, ...a);
await page.goto(process.argv[2] ?? 'http://localhost:4173/', { waitUntil: 'networkidle0' });
await W(() => localStorage.clear());
const wrapper = fs.readFileSync(new URL('../docs/examples/object-wrapper.vfext.js', import.meta.url), 'utf8');
await W((code) => localStorage.setItem('vf.extensions', JSON.stringify([{ id: 'xwrap', name: 'Object Wrapper & Whiten', code, enabled: true }])), wrapper);
await page.reload({ waitUntil: 'networkidle0' });
await W(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
const reset = () => W(() => {
  const a = window.vectorforge, s = a.store, L = Object.values(s.doc.nodes).find((n) => n.type === 'layer');
  s.load({ ...s.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] });
  const mk = (x, y, w, h, fill, stroke) => { const id = window.vectorforge.ext.create('ellipse', { w, h, x, y, style: { fill, stroke, strokeWidth: stroke.type === 'none' ? 0 : 2 } }); return id; };
  const F = { type: 'solid', color: '#3366ff', alpha: 1 }, N = { type: 'none' }, S = { type: 'solid', color: '#000000', alpha: 1 };
  const ids = [mk(50, 50, 40, 40, F, N), mk(150, 50, 80, 60, N, S), mk(300, 50, 60, 60, F, S)];
  s.commit('three'); s.setSelection(ids); return ids;
});
await sleep(200);
const ext = await W(() => !!window.vectorforge.ext);
if (!ext) { console.log('FAIL needs window.vectorforge.ext'); process.exit(1); }
let ids = await reset();
await W(() => window.vectorforge.keys.run('ext.iconBoxes')); await sleep(300);
const n0 = await W(() => Object.keys(window.vectorforge.store.doc.nodes).length);
// Work elsewhere: the preview comes off; back in the window: it comes back.
await page.mouse.click(700, 700); await sleep(150);
const nOff = await W(() => Object.keys(window.vectorforge.store.doc.nodes).length);
await page.click('.modal-panel .ib .plabel'); await sleep(150);
const nOn = await W(() => Object.keys(window.vectorforge.store.doc.nodes).length);
check('Live preview comes off while working elsewhere and back in the window', nOff < n0 && nOn === n0, `${n0} ${nOff} ${nOn}`);
await W(() => [...document.querySelectorAll('.modal-panel .btn')].find((b) => b.textContent === 'Apply').click()); await sleep(200);
const r = await W((ids) => { const s = window.vectorforge.store; return ids.map((id) => { const art = s.get(s.get(id).parent), icon = s.get(art.parent), box = s.get(icon.children[0]); return { icon: icon.name, box: [box.name, box.w, box.h, box.style.fill.color, box.style.fill.alpha], k: art.transform.scaleX }; }); }, ids);
check('Each box fits its object (current size, 0 padding), artwork not scaled', r[0].box[1] === 40 && r[0].box[2] === 40 && r[1].box[1] === 80 && r[1].box[2] === 60 && r.every((x) => Math.abs(x.k - 1) < 1e-6), JSON.stringify(r));
check('Default box: red at 0 % opacity, named Size Box', r.every((x) => x.box[0] === 'Size Box' && x.box[3].toLowerCase() === '#ff0000' && x.box[4] === 0));
// The Inkscape extension, ported
ids = await reset();
const cmd = await W(() => [...window.vectorforge.keys.actions.keys()].find((k) => k.includes('object-wrapper')));
await W((c) => window.vectorforge.keys.run(c), cmd); await sleep(300);
await W(() => { const cb = document.querySelector('.modal-panel input[type=checkbox]'); cb.checked = true; cb.dispatchEvent(new Event('change')); });
await W(() => [...document.querySelectorAll('.modal-panel .btn')].find((b) => b.textContent === 'OK').click()); await sleep(200);
const w = await W((ids) => { const s = window.vectorforge.store; return ids.map((id) => { const n = s.get(id), g = s.get(n.parent), box = s.get(g.children[0]); return { g: g.name, box: [box.name, box.w, box.h, +box.style.fill.alpha.toFixed(2)], fill: n.style.fill.color ?? 'none', stroke: n.style.stroke.color ?? 'none' }; }); }, ids);
check('Object Wrapper: a 100 px Size Box behind each object, grouped', w.every((x) => x.g === 'Wrapped Object' && x.box[0] === 'Size Box' && x.box[1] === 100 && x.box[3] === 0.5), JSON.stringify(w));
check('Whiten: only-fill and only-stroke go white, fill + stroke stays', w[0].fill === '#ffffff' && w[1].stroke === '#ffffff' && w[2].fill === '#3366ff', JSON.stringify(w.map((x) => [x.fill, x.stroke])));
check('No page errors', !errors.length, errors.join('\n'));
await browser.close();
