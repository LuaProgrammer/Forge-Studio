// The start screen and the common dark gray of all three apps, with a real mouse and keyboard. Servers as for e2e-exchange.mjs
// (4198 VectorForge, 4199 MotionForge, 7420 SurfacePaint).   CHROME=/path/to/chrome node tests/e2e-start.mjs [vf mf sp]     SHOTS=/some/folder
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, protocolTimeout: 300000, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const want = process.argv.slice(2), run = (n) => !want.length || want.includes(n), wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, ok ? '' : x); };
const looks = {};

/** `o`: pages (ids), form (the page or tab with the new-file form), seed (recent files), opened() after making or opening one. */
async function app(tag, url, ready, o) {
  if (!run(tag)) return;
  const p = await b.newPage(); await p.setViewport({ width: 1400, height: 860 });
  const errs = []; p.on('pageerror', (e) => errs.push((e.stack || e.message).slice(0, 400)));
  if (o.seed) await p.evaluateOnNewDocument(o.seed);
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 90 && !await p.evaluate(ready).catch(() => false); i++) await wait(1000);
  await wait(tag === 'vf' ? 4000 : 2500); await p.evaluate(o.home); await wait(1200);
  const shot = async (n) => { if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `start-${tag}-${n}.png`) }); };
  const ev = (f, ...a) => p.evaluate(f, ...a), slow = tag === 'sp' ? 900 : 350;
  const click = async (sel, opt) => { const r = await ev((sel) => { const e = [...document.querySelectorAll(sel)].find((x) => x.getClientRects().length); e?.scrollIntoView({ block: 'nearest' }); const q = e?.getBoundingClientRect(); return q ? [q.x + q.width / 2, q.y + q.height / 2] : null; }, sel); if (!r) return false; await p.mouse.click(...r, opt); await wait(slow); return true; };
  const key = async (k) => { await p.keyboard.press(k); await wait(slow); };
  const cards = () => ev(() => [...document.querySelectorAll('.fst-card')].filter((c) => c.offsetParent).map((c) => c.querySelector('.fst-n').textContent));
  check(`${tag}: the pages`, JSON.stringify(await ev(() => [...document.querySelectorAll('.fst-navb')].map((x) => x.dataset.page))) === JSON.stringify(o.pages), JSON.stringify(await ev(() => document.querySelector('.fst')?.outerHTML.slice(0, 300))));
  await click('.fst-navb'); await shot('first');
  const box = await ev(() => { const a = document.querySelector('.fst').getBoundingClientRect(); return [a.left, a.top, innerWidth - a.right, innerHeight - a.bottom].map(Math.round); });
  check(`${tag}: it fits in the window`, box.every((v) => v >= 0), box.join()); check(`${tag}: in the middle`, Math.abs(box[0] - box[2]) < 3, box.join());
  if (o.recents) {
    const all = (await cards()).length; // (the file already open is one of them)
    check(`${tag}: recent files in groups`, all >= o.recents.length && await ev(() => document.querySelectorAll('.fst-sec').length >= 2) && await ev(() => !!document.querySelector('.fst-banner')), JSON.stringify(await cards()));
    await click('.fst-find input'); await p.keyboard.type(o.recents[1].slice(0, 5)); await wait(200);
    check(`${tag}: the search finds one`, JSON.stringify(await cards()) === JSON.stringify([o.recents[1]]), JSON.stringify(await cards())); await key('Escape');
    check(`${tag}: Esc brings them back`, (await cards()).length === all);
    await ev(() => document.activeElement?.blur()); await key('ArrowDown'); await key('ArrowDown'); await key('ArrowRight');
    check(`${tag}: the arrows go from card to card`, await ev(() => document.activeElement?.matches('.fst-card')));
    const gone = await ev(() => document.activeElement.querySelector('.fst-n')?.textContent); await key('Delete');
    check(`${tag}: Delete takes it off the list`, (await cards()).length === all - 1 && !(await cards()).includes(gone), gone);
    await click('.fst-card', { button: 'right' }); await shot('menu');
    const pin = await ev(() => { const e = [...document.querySelectorAll('.cm-item, .cm button, .menu button, .mi, [role=menuitem]')].find((x) => x.textContent.includes('Pin to')); const q = e?.getBoundingClientRect(); return q ? [q.x + 20, q.y + q.height / 2] : null; });
    if (pin) { await p.mouse.click(...pin); await wait(slow); } check(`${tag}: pinning one puts it on top`, await ev(() => document.querySelector('.fst-sec')?.textContent.startsWith('Pinned')), String(pin));
  }
  // pictures or a list, kept
  await click('.fst-ib[title="Show as a list"]'); check(`${tag}: as a list`, await ev(() => [...document.querySelectorAll('.fst-grid')].every((g) => g.classList.contains('list')))); await shot('list');
  await click('.fst-ib[title="Show as pictures"]');
  for (const [i, id] of o.pages.entries()) { await ev(() => document.activeElement?.blur()); await key(String(i + 1)); check(`${tag}: key ${i + 1} opens ${id}`, await ev((id) => document.querySelector('.fst-navb.on')?.dataset.page === id, id)); await wait(800); await shot(`page-${id}`); }
  looks[tag] = await ev(() => { const s = getComputedStyle(document.querySelector('.fst')); return [s.backgroundColor, getComputedStyle(document.querySelector('.fst-side')).backgroundColor, getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()]; });
  // the form on its page makes a file
  await click(`.fst-navb[data-page="${o.form[0]}"]`); if (o.form[1]) await click(`.fst-tab[data-tab="${o.form[1]}"]`); await wait(800); await shot('form');
  const room = await ev(() => { const f = document.querySelector('.fst-body.full > *').getBoundingClientRect(), m = document.querySelector('.fst-main').getBoundingClientRect(); return f.bottom <= m.bottom + 1 && f.height > 250; });
  check(`${tag}: the form fills the page`, room);
  if (o.make) { await click(o.make); await wait(1500); check(`${tag}: it makes one`, await ev(o.opened)); await shot('made'); }
  check(`${tag}: no errors`, !errs.length, errs.join('\n')); await p.close();
}
const day = 864e5, pic = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90"><circle cx="60" cy="45" r="36" fill="#e8a"/></svg>');
const files = [['Badge', 0], ['Radial menu', 1e6], ['Button set', 3 * day], ['Old logo', 40 * day]];
const seed = (k) => `if (!sessionStorage.seeded) { sessionStorage.seeded = 1; localStorage.setItem('${k}', JSON.stringify(${JSON.stringify(files)}.map(([name, ago], i) => ({ id: 'r' + i, name, edited: Date.now() - ago, w: 512, h: 384, fps: 30, duration: 2, thumb: ${JSON.stringify(pic)} })))); }`;
await app('vf', 'http://localhost:4198/', () => !!window.vectorforge, { pages: ['recent', 'new', 'projects'], form: ['new'], seed: seed('vf.recents'), recents: files.map((f) => f[0]), home: () => window.vectorforge.docs.showHome(), make: '.fst .ndx-btns .primary', opened: () => !document.body.classList.contains('vf-home') && window.vectorforge.store.doc.width > 0 });
await app('mf', 'http://localhost:4199/', () => !!window.MF?.runCmd, { pages: ['recent', 'new', 'projects', 'demos'], form: ['new'], seed: seed('mf.recents'), recents: files.map((f) => f[0]), home: () => MF.runCmd('file.home'), make: '.fst .ndx-btns .primary', opened: () => !document.body.classList.contains('mf-home') });
await app('sp', 'http://127.0.0.1:7420/', () => !!window.__sp?.library?.index, { pages: ['paint', 'material', 'graph'], form: ['paint', 'new'], home: () => [...document.querySelectorAll('.modal-back button')].find((x) => x.textContent.trim() === 'Discard it')?.click() });
const seen = Object.values(looks);
if (seen.length > 1) { check('one gray in every app', seen.every((l) => l[0] === seen[0][0] && l[1] === seen[0][1]), JSON.stringify(looks)); check('an accent of its own in each', new Set(seen.map((l) => l[2])).size === seen.length, JSON.stringify(looks)); }
console.log(JSON.stringify(looks)); console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); await b.close(); process.exit(bad ? 1 : 0);
