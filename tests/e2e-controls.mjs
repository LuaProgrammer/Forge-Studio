// The shared controls at work in SurfacePaint, with a real mouse and keyboard: dragging, typing, undo steps, X / Y pairs,
// dropdowns in windows and pop-ups. SurfacePaint's server must run on port 7420 (see e2e-exchange.mjs).
// CHROME=/path/to/chrome node tests/e2e-controls.mjs
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, protocolTimeout: 300000, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage(); await p.setViewport({ width: 1600, height: 1000 });
const errs = []; p.on('pageerror', (e) => errs.push((e.stack || e.message).slice(0, 400)));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, x); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await p.goto('http://127.0.0.1:7420/', { waitUntil: 'domcontentloaded' });
for (let i = 0; i < 60 && !await p.evaluate(() => !!window.__sp?.library?.index); i++) { await p.evaluate(() => [...document.querySelectorAll('.modal-back button')].find((x) => x.textContent.trim() === 'Discard it')?.click()); await wait(1000); }
await p.evaluate(() => __sp.MATLAB.openMatLab()); await wait(4000);

/** A slider by its name: where its parts are. */
const at = (label, part) => p.evaluate((label, part) => {
  const el = [...document.querySelectorAll('.sl.slr')].find((x) => x.querySelector('.sl-t')?.textContent === label && x.offsetParent);
  if (!el) return null; el.scrollIntoView({ block: 'center' });
  const r = el.querySelector(part).getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, w: r.width };
}, label, part);
const text = (label) => p.evaluate((label) => [...document.querySelectorAll('.sl.slr')].find((x) => x.querySelector('.sl-t')?.textContent === label && x.offsetParent)?.querySelector('.nb-in').value, label);
const undo = async () => { await p.evaluate(() => document.activeElement?.blur()); await p.keyboard.down('Control'); await p.keyboard.press('z'); await p.keyboard.up('Control'); await wait(500); };
const type = async (label, t) => { const n = await at(label, '.nb-in'); await p.mouse.click(n.x + n.w - 8, n.y); await wait(120); await p.keyboard.type(t); await p.keyboard.press('Enter'); await wait(400); };

const v0 = await text('Roughness'), tr = await at('Roughness', '.sl-track');
await p.mouse.move(tr.x + tr.w * 0.5, tr.y); await p.mouse.down(); for (let i = 1; i <= 10; i++) await p.mouse.move(tr.x + tr.w * 0.5 + i * 6, tr.y); await p.mouse.up(); await wait(500);
const v1 = await text('Roughness'); check('dragging the line changes the value', +v1 > +v0, `${v0} → ${v1}`);
await undo(); check('one undo takes the whole drag back', await text('Roughness') === v0, await text('Roughness'));
const nm = await at('Roughness', '.sl-t'); await p.mouse.move(nm.x + 10, nm.y); await p.mouse.down(); for (let i = 1; i <= 8; i++) await p.mouse.move(nm.x + 10 + i * 5, nm.y); await p.mouse.up(); await wait(400);
check('dragging the name changes it too', +await text('Roughness') > +v0, await text('Roughness')); await undo();
await type('Opacity', '50'); check('typing 50 into a percentage', await text('Opacity') === '50', await text('Opacity'));
await wait(1200);   // changes less than 0.6 s apart are one undo step in Material Lab
await type('Opacity', '120/3'); check('math in a number box', await text('Opacity') === '40', await text('Opacity'));
await undo(); check('typing is one undo step', await text('Opacity') === '50', await text('Opacity')); await undo();
check('and the one before it', await text('Opacity') === '100', await text('Opacity'));
await type('Opacity', '400'); check('a fraction keeps its end', await text('Opacity') === '100', await text('Opacity'));
await type('Normal strength', '9'); const k = await p.evaluate(() => { const el = [...document.querySelectorAll('.sl.slr')].find((x) => x.querySelector('.sl-t')?.textContent === 'Normal strength'); return [el.querySelector('.nb-in').value, el.querySelector('.sl-knob').style.left, !el.querySelector('.sl-reset').hidden]; });
check('typing past the end moves the end there, and Reset shows', +k[0] === 9 && k[1] === '100%' && k[2], k.join(' '));
const ns = await at('Normal strength', '.sl-t'); await p.mouse.click(ns.x + 10, ns.y, { button: 'right' }); await wait(400); check('right-click resets', +await text('Normal strength') === 1, await text('Normal strength'));

// dropdowns
const dd = (label) => p.evaluate((label) => { const el = [...document.querySelectorAll('.sl.select')].find((x) => x.querySelector('.sl-lab')?.textContent === label && x.offsetParent); el.scrollIntoView({ block: 'center' }); const r = el.querySelector('.dd-arrow').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, v: el.querySelector('.dd-in').value }; }, label);
let d = await dd('Blend mode'); await p.mouse.click(d.x, d.y); await wait(300);
const it = await p.evaluate(() => { const i = [...document.querySelectorAll('.dd-item')].find((x) => /Multiply/.test(x.textContent)); const r = i?.getBoundingClientRect(); return r && { x: r.x + 20, y: r.y + r.height / 2, n: document.querySelectorAll('.dd-item').length }; });
check('a dropdown opens its list', it?.n > 5, it?.n); await p.mouse.click(it.x, it.y); await wait(700); check('picking sets it', (await dd('Blend mode')).v === 'Multiply', (await dd('Blend mode')).v);
await undo(); check('one undo takes it back', (await dd('Blend mode')).v === 'Normal', (await dd('Blend mode')).v);
d = await dd('Blend mode'); await p.mouse.click(d.x - 60, d.y); await wait(150); await p.keyboard.type('scr'); await wait(200); await p.keyboard.press('Enter'); await wait(600); check('typing finds an option', (await dd('Blend mode')).v === 'Screen', (await dd('Blend mode')).v); await undo();
d = await dd('Blend mode'); await p.mouse.move(d.x - 60, d.y); await wait(500); await p.mouse.wheel({ deltaY: 100 }); await wait(700); check('the wheel over a resting pointer steps it', (await dd('Blend mode')).v !== 'Normal', (await dd('Blend mode')).v); await undo();

// in a window: Esc closes the list, then the window
await p.evaluate(() => { const m = [...document.querySelectorAll('.mb-btn')].find((x) => x.textContent === 'Edit'); m.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); m.click(); }); await wait(300);
await p.evaluate(() => [...document.querySelectorAll('.menu-it')].find((x) => x.textContent.includes('Preferences'))?.click()); await wait(800);
let opened = false;
for (let i = 0; i < 6 && !opened; i++) { await p.evaluate((i) => document.querySelectorAll('.prefs-nav button')[i]?.click(), i); await wait(200); const r = await p.evaluate(() => { const a = [...document.querySelectorAll('.modal .dd-arrow')].find((x) => x.offsetParent); if (!a) return null; a.scrollIntoView({ block: 'center' }); const q = a.getBoundingClientRect(); return { x: q.x + 8, y: q.y + 8 }; }); if (!r) continue; await p.mouse.click(r.x, r.y); await wait(300); opened = await p.evaluate(() => !!document.querySelector('.dd-list')); }
check('a dropdown opens inside a window', opened);
const top = await p.evaluate(() => { const l = document.querySelector('.dd-item'); const r = l?.getBoundingClientRect(); return !!l && l.contains(document.elementFromPoint(r.x + 12, r.y + r.height / 2)); }); check('its list is on top of the window', top);
await p.keyboard.press('Escape'); await wait(250); check('Esc closes the list only', await p.evaluate(() => !document.querySelector('.dd-list') && !!document.querySelector('.modal')));
await p.evaluate(() => document.activeElement?.blur()); await p.keyboard.press('Escape'); await wait(250); check('the next Esc closes the window', await p.evaluate(() => !document.querySelector('.modal')));

// X / Y pairs keep their lock (a material's tiling or offset, in painting)
await p.evaluate(async () => { const f = await (await fetch('/lib/Presets/Sample%20Projects/Suzanne.sfp')).blob(); await __sp.Proj.openProjectBlob(f, null); }); await wait(4000);
await p.evaluate(() => { const m = __sp.library.index.materials?.[0]; __sp.C.addMaterialLayer(m); }); await wait(3500);
const P = () => p.evaluate(() => { const w = [...document.querySelectorAll('.sl2')].find((x) => x.offsetParent); if (!w) return null; w.scrollIntoView({ block: 'center' }); const q = (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width }; }; const [A, B] = w.querySelectorAll('.sl.slr'), lk = w.querySelector('.sl2-lock'); return { name: w.querySelector('.sl2-lab').textContent, a: A.querySelector('.nb-in').value, b: B.querySelector('.nb-in').value, on: lk.classList.contains('on'), A: q(A.querySelector('.nb-in')), B: q(B.querySelector('.nb-in')), L: q(lk) }; });
let s = await P(); check('an X / Y pair shows as one row', !!s, s?.name);
if (s) {
  const put = async (box, v) => { await p.mouse.click(box.x, box.y); await wait(150); await p.keyboard.type(v); await p.keyboard.press('Enter'); await wait(700); };
  // something that finishes loading while a box is being typed in does not take the box away; the panel catches up after
  await wait(3000); s = await P(); const v0 = s.a;
  await p.evaluate(() => { const A = document.querySelectorAll('.sl2'); for (const x of A) x.dataset.old = '1'; });
  await p.mouse.click(s.A.x, s.A.y); await wait(150); await p.evaluate(() => { __sp.bus.emit('library'); __sp.bus.emit('tex-loaded'); }); await wait(300); await p.keyboard.type('4'); await p.evaluate(() => __sp.bus.emit('tex-loaded')); await wait(300);
  const box = await p.evaluate(() => [document.activeElement.className, document.activeElement.value]); check('loading leaves the box being typed in alone', /nb-in/.test(box[0]) && box[1] === '4', box.join(' '));
  await p.keyboard.press('Enter'); await wait(900); s = await P(); check('the typed value counts', parseFloat(s.a) === 4, `${v0} → ${s.a}`);
  check('the panel is redrawn once the box is left', await p.evaluate(() => [...document.querySelectorAll('.sl2')].every((x) => !x.dataset.old)));
  if (s.on) { await p.mouse.click(s.L.x, s.L.y); await wait(500); s = await P(); }
  await put(s.A, '3'); s = await P(); check('apart: only X changes', parseFloat(s.a) === 3 && parseFloat(s.b) !== 3, `${s.a} ${s.b}`);
  await p.mouse.click(s.L.x, s.L.y); await wait(600); s = await P(); check('closing the lock makes Y the same', s.on && s.a === s.b, `${s.a} ${s.b}`);
  await put(s.B, '2'); s = await P(); check('locked: both change together', parseFloat(s.a) === 2 && s.a === s.b, `${s.a} ${s.b}`);
  await p.mouse.click(s.L.x, s.L.y); await wait(300);
}
await p.evaluate(() => __sp.setPrefs({ theme: 'light' })); await wait(1000); if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
await p.evaluate(() => { __sp.setPrefs({ theme: 'default' }); __sp.S.dirty = false; });
check('no errors', !errs.length, errs.join('\n')); console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); await b.close(); process.exit(bad ? 1 : 0);
