// Properties in every app (packages/controls: sections.ts, filterbar.ts), with a real mouse: filter tabs show only their
// sections, a section's ? shows what it is for, its ⋯ menu resets it and opens only it, and a wide panel puts sections
// side by side. Servers: 4198 VectorForge, 4199 MotionForge (vite preview), 7420 SurfacePaint.
//   CHROME=/path/to/chrome node tests/e2e-sections.mjs [vf mf sp]     SHOTS=/some/folder
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, protocolTimeout: 300000, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const want = process.argv.slice(2), run = (n) => !want.length || want.includes(n), wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, ok ? '' : x); };

/** `box`: the Properties sections' parent; `reset`: [section title, how to change one of its values, read it back, the default]. */
async function app(tag, url, ready, setup, box, reset) {
  const p = await b.newPage(), errs = [];
  p.on('pageerror', (e) => errs.push((e.stack || e.message).slice(0, 300)));
  await p.setViewport({ width: 1500, height: 950 });
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 120 && !(await p.evaluate(ready).catch(() => false)); i++) await wait(500);
  await wait(1500); await p.evaluate(setup); await wait(2000);
  const shot = (n) => process.env.SHOTS && p.screenshot({ path: join(process.env.SHOTS, `sections-${tag}-${n}.png`) });
  const at = (sel, text) => p.evaluate((sel, text) => { const e = [...document.querySelectorAll(sel)].find((x) => x.offsetParent && (!text || x.textContent.trim() === text || x.dataset.k === text)); if (!e) return null; e.scrollIntoView({ block: 'center' }); const q = e.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; }, sel, text);
  const click = async (sel, text) => { const q = await at(sel, text); if (!q) return false; await p.mouse.click(...q); await wait(500); return true; };
  const shown = () => p.evaluate((box) => [...document.querySelector(box).querySelectorAll(':scope > .vsec')].filter((x) => x.offsetParent).map((x) => x.querySelector('.vsec-t').textContent), box);
  const head = (title) => `${box} > .vsec:has(> .vsec-h .vsec-t)`;

  const all = await shown(); const tabs = await p.evaluate(() => [...document.querySelectorAll('.ft-tab')].filter((x) => x.offsetParent).map((x) => x.dataset.k));
  check(`${tag}: Properties has filter tabs`, tabs.length >= 3 && tabs[0] === 'all', JSON.stringify(tabs));
  await click('.ft-tab', tabs[1]); const one = await shown();
  check(`${tag}: a tab shows only its sections`, one.length > 0 && one.length < all.length, JSON.stringify([one, all]));
  await click('.ft-tab', tabs[1]); check(`${tag}: clicking it again shows them all`, (await shown()).length === all.length);
  await shot('tabs');
  // ? and ⋯
  const title = reset?.[0] ?? all[0];
  const sec = (t) => p.evaluate((box, t) => { const s = [...document.querySelector(box).querySelectorAll(':scope > .vsec')].find((x) => x.querySelector('.vsec-t').textContent === t); return s ? { closed: s.classList.contains('closed'), help: !!s.querySelector('.vsec-help:not([hidden])') } : null; }, box, t);
  const inSec = async (t, sel) => { const q = await p.evaluate((box, t, sel) => { const s = [...document.querySelector(box).querySelectorAll(':scope > .vsec')].find((x) => x.querySelector('.vsec-t').textContent === t); const e = s?.querySelector(sel); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, box, t, sel); if (q) { await p.mouse.move(q[0] - 60, q[1]); await wait(150); await p.mouse.click(...q); await wait(450); } return !!q; };
  const hasHelp = await inSec(title, '.vsec-q');
  check(`${tag}: ${title}’s ? shows what it is for`, hasHelp && (await sec(title))?.help, JSON.stringify(await sec(title)));
  await shot('help');
  if (reset) {
    const [, change, read, def] = reset;
    await p.evaluate(change); await wait(700);
    const was = await p.evaluate(read);
    await inSec(title, '.vsec-more'); await shot('menu'); await click('.dd-item', 'Reset to defaults'); await wait(500);
    const now = await p.evaluate(read);
    check(`${tag}: ⋯ › Reset to defaults puts ${title} back`, String(was) !== String(def) && String(now) === String(def), JSON.stringify([was, now, def]));
  }
  await inSec(title, '.vsec-more'); await click('.dd-item', 'Open only this one');
  const states = await p.evaluate((box) => [...document.querySelector(box).querySelectorAll(':scope > .vsec')].filter((x) => x.offsetParent).map((x) => x.classList.contains('closed')), box);
  check(`${tag}: ⋯ › Open only this one folds the others`, states.filter((c) => !c).length === 1, JSON.stringify(states));
  await inSec(title, '.vsec-more'); await click('.dd-item', 'Open all');
  // wide: side by side
  await p.evaluate((box) => { let x = document.querySelector(box).parentElement; for (let i = 0; i < 5 && x; i++, x = x.parentElement) { x.style.width = '780px'; x.style.maxWidth = '780px'; } }, box); await wait(700);
  const lefts = await p.evaluate((box) => [...new Set([...document.querySelector(box).querySelectorAll(':scope > .vsec')].filter((x) => x.offsetParent).map((x) => Math.round(x.getBoundingClientRect().left)))], box);
  check(`${tag}: a wide panel puts sections side by side`, lefts.length >= 2, JSON.stringify(lefts));
  await shot('wide');
  check(`${tag}: no errors`, !errs.length, errs.join('\n'));
  await p.close();
}

if (run('vf')) await app('vf', 'http://localhost:4198/', () => !!window.vectorforge?.keys, () => window.vectorforge.docs.switchTo(0), '.panel-body.properties', null);
if (run('mf')) await app('mf', 'http://localhost:4199/', () => !!window.MF?.runCmd, () => { MF.loadDemo('star'); setTimeout(() => MF.selectLayer(MF.P.layers[0].id), 700); }, '#pane-props',
  ['Transform', () => { MF.P.layers[0].props.opacity = { v: 40 }; MF.UI.refreshAll(); }, () => MF.evalProp(MF.P.layers[0], 'opacity', 0), 100]);
if (run('sp')) await app('sp', 'http://127.0.0.1:7420/', () => !!window.__sp?.library?.index, async () => {
  [...document.querySelectorAll('.modal-back button')].find((x) => /Discard|Close|Cancel/.test(x.textContent))?.click();
  await __sp.MeshIO.openMeshFile(new File(['v -1 -1 0\nv 1 -1 0\nv 1 1 0\nv -1 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nf 1/1 2/2 3/3 4/4'], 'Square.obj'), { res: 256 });
  await new Promise((r) => setTimeout(r, 2500)); __sp.C.setTool('brush'); __sp.C.select(__sp.S.layers.find((l) => l.type === 'paint'));
}, '.dock-body.props', ['Brush', () => { __sp.S.brush.size = 77; __sp.bus.emit('brush'); __sp.bus.emit('layer-props'); }, () => __sp.S.brush.size, 40]);
console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); await b.close(); process.exit(bad ? 1 : 0);
