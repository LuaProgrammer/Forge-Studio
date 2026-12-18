// The keyboard shortcuts editor every app shares (packages/controls/src/shortcuts.ts), with a real mouse and real keys:
// change a key, add one, save the keys as a preset with a name, switch presets, find by key, reset a row and everything.
// Servers: 4198 VectorForge, 4199 MotionForge (vite preview), 7420 SurfacePaint.
//   CHROME=/path/to/chrome node tests/e2e-keys.mjs [vf mf sp]     SHOTS=/some/folder
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, protocolTimeout: 300000, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const want = process.argv.slice(2), run = (n) => !want.length || want.includes(n), wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, ok ? '' : x); };

/** `ready`: the app has started; `prefs`: opens Preferences; `id`: a command to change. */
async function app(tag, url, ready, prefs, id) {
  const p = await b.newPage(), errs = [];
  p.on('pageerror', (e) => errs.push((e.stack || e.message).slice(0, 300)));
  p.on('dialog', (d) => d.accept());
  await p.setViewport({ width: 1400, height: 950 });
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 120 && !(await p.evaluate(ready).catch(() => false)); i++) await wait(500);
  await p.evaluate(() => localStorage.clear()); await p.reload({ waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 120 && !(await p.evaluate(ready).catch(() => false)); i++) await wait(500);
  await wait(1500);
  const shot = (n) => process.env.SHOTS && p.screenshot({ path: join(process.env.SHOTS, `keys-${tag}-${n}.png`) });
  await p.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.offsetParent && x.textContent.trim() === 'Continue')?.click()); await wait(900);
  await p.evaluate(prefs); await wait(900);
  const tab = await p.evaluate(() => { const t = [...document.querySelectorAll('.prefs-nav button, .prefs-tab')].find((x) => /Keyboard|Shortcuts/.test(x.textContent)); if (!t) return null; const q = t.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; });
  check(`${tag}: Preferences has a Keyboard page`, !!tab); if (!tab) { await p.close(); return; }
  await p.mouse.click(...tab); await wait(700); await shot('tab');
  const at = (sel, text) => p.evaluate((sel, text) => { const e = [...document.querySelectorAll(sel)].find((x) => x.offsetParent && (!text || x.textContent.trim() === text)); if (!e) return null; e.scrollIntoView({ block: 'center' }); const q = e.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; }, sel, text);
  const click = async (sel, text) => { const q = await at(sel, text); if (!q) return false; await p.mouse.click(...q); await wait(450); return true; };
  const row = () => p.evaluate((id) => { const r = document.querySelector(`.sk-row[data-id="${id}"]`); return r ? { keys: [...r.querySelectorAll('kbd')].map((k) => k.textContent), changed: r.classList.contains('changed') } : null; }, id);
  const press = async (...k) => { for (const x of k.slice(0, -1)) await p.keyboard.down(x); await p.keyboard.press(k.at(-1)); for (const x of k.slice(0, -1).reverse()) await p.keyboard.up(x); await wait(500); };
  const preset = () => p.evaluate(() => document.querySelector('.sk-preset input')?.value);
  const choose = async (name) => { await click('.sk-preset .dd-arrow'); return click('.dd-item', name); };

  const was = await row(); check(`${tag}: the command has a row`, !!was, id); if (!was) { await p.close(); return; }
  const builtIn = await preset();
  await click(`.sk-row[data-id="${id}"] .sk-btns .sk-b`, 'Change'); await press('Alt', 'Shift', 'F11');
  let r = await row(); check(`${tag}: Change takes the keys pressed`, r.keys.join() === 'Alt+Shift+F11' && r.changed, JSON.stringify(r));
  await click(`.sk-row[data-id="${id}"] .sk-add`); await press('Alt', 'Shift', 'F10');
  r = await row(); check(`${tag}: + adds another key`, r.keys.join() === 'Alt+Shift+F11,Alt+Shift+F10', JSON.stringify(r));
  await shot('changed');
  await click('.sk-b', 'Save as…'); await shot('naming'); await p.keyboard.type('My keys'); await press('Enter'); await shot('saved');
  check(`${tag}: Save as… keeps them as a preset with a name`, (await preset()) === 'My keys', await preset());
  await choose(builtIn); r = await row();
  check(`${tag}: the built-in preset brings its own keys back`, r.keys.join() === was.keys.join() && !r.changed, JSON.stringify(r));
  await choose('My keys'); r = await row();
  check(`${tag}: the saved preset brings its keys back`, r.keys.join() === 'Alt+Shift+F11,Alt+Shift+F10' && !r.changed, JSON.stringify(r));
  await click('.sk-b', 'Find by key'); await press('Alt', 'Shift', 'F11');
  const found = await p.evaluate(() => [...document.querySelectorAll('.sk > .sk-list .sk-row')].map((x) => x.dataset.id));
  check(`${tag}: Find by key shows the command those keys run`, found.length === 1 && found[0] === id, JSON.stringify(found));
  await shot('found');
  await p.evaluate(() => { const s = document.querySelector('.sk-find'); s.value = ''; s.dispatchEvent(new Event('input')); }); await wait(300);
  await click(`.sk-row[data-id="${id}"] .sk-btns .sk-b`, 'Change'); await press('Alt', 'Shift', 'F9');
  r = await row(); check(`${tag}: a change on top of the saved preset is marked`, r.keys.join() === 'Alt+Shift+F9' && r.changed, JSON.stringify(r));
  await click(`.sk-row[data-id="${id}"] .sk-reset`); r = await row();
  check(`${tag}: ↺ goes back to the preset’s keys`, r.keys.join() === 'Alt+Shift+F11,Alt+Shift+F10' && !r.changed, JSON.stringify(r));
  await click('.sk-b', 'Reset all'); await wait(300);
  const yes = await p.evaluate(() => { const e = [...document.querySelectorAll('button')].filter((x) => x.offsetParent && x.textContent.trim() === 'Reset').pop(); if (!e) return null; const q = e.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; });
  if (yes) await p.mouse.click(...yes); await wait(600);
  r = await row(); const now = await preset(); const names = await (async () => { await click('.sk-preset .dd-arrow'); return p.evaluate(() => [...document.querySelectorAll('.dd-item')].map((x) => x.textContent.trim())); })();
  check(`${tag}: Reset all puts every key back and keeps saved presets`, r.keys.join() === was.keys.join() && now === builtIn && names.includes('My keys'), JSON.stringify([r, now, names]));
  await shot('reset');
  await p.evaluate(() => document.querySelector('.dd-list') && document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
  check(`${tag}: no errors`, !errs.length, errs.join('\n'));
  await p.close();
}

if (run('vf')) await app('vf', 'http://localhost:4198/', () => !!window.vectorforge?.keys, () => { window.vectorforge.docs.switchTo(0); window.vectorforge.keys.run('file.prefs'); }, 'edit.duplicate');
if (run('mf')) await app('mf', 'http://localhost:4199/', () => !!window.MF?.runCmd, () => { window.MF.runCmd('file.home'); window.MF.runCmd('edit.prefs'); }, 'layer.dup');
if (run('sp')) await app('sp', 'http://127.0.0.1:7420/', () => !!window.__sp?.library?.index, () => { [...document.querySelectorAll('.modal-back button')].find((x) => /Discard|Close|Cancel/.test(x.textContent))?.click(); document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', ctrlKey: true, bubbles: true })); }, 'edit.prefs');
console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); await b.close(); process.exit(bad ? 1 : 0);
