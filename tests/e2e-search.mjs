// Quick search, the same box in every app (packages/controls/src/quicksearch.ts), with real keys: Shift+/ opens it, typing
// finds a command, Enter runs it, Tab steps through the kinds, Esc closes, and the last pick comes first next time.
// Servers: 4198 VectorForge, 4199 MotionForge (vite preview), 7420 SurfacePaint.
//   CHROME=/path/to/chrome node tests/e2e-search.mjs [vf mf sp]     SHOTS=/some/folder
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, protocolTimeout: 300000, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const want = process.argv.slice(2), run = (n) => !want.length || want.includes(n), wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, ok ? '' : x); };

/** `ready`: started; `open`: into a document; `layer`: a layer name the document has. */
async function app(tag, url, ready, open, layer) {
  const p = await b.newPage(), errs = [];
  p.on('pageerror', (e) => errs.push((e.stack || e.message).slice(0, 300)));
  await p.setViewport({ width: 1400, height: 950 });
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 120 && !(await p.evaluate(ready).catch(() => false)); i++) await wait(500);
  await wait(1500); await p.evaluate(open); await wait(1500);
  await p.mouse.click(700, 500); await wait(300); await p.keyboard.press('Escape'); await wait(300);
  const shot = (n) => process.env.SHOTS && p.screenshot({ path: join(process.env.SHOTS, `search-${tag}-${n}.png`) });
  const press = async (...k) => { for (const x of k.slice(0, -1)) await p.keyboard.down(x); await p.keyboard.press(k.at(-1)); for (const x of k.slice(0, -1).reverse()) await p.keyboard.up(x); await wait(450); };
  const box = () => p.evaluate(() => { const q = document.querySelector('.qs'); return q ? { kind: q.querySelector('.qs-kind.on')?.dataset.k, items: [...q.querySelectorAll('.qs-it')].slice(0, 6).map((x) => x.querySelector('.qs-l').textContent + ' | ' + x.querySelector('.qs-p').textContent) } : null; });

  await press('Shift', 'Slash');
  let q = await box(); check(`${tag}: Shift+/ opens quick search`, !!q, ''); if (!q) { await shot('none'); await p.close(); return; }
  await p.keyboard.type('preferences'); await wait(400); q = await box(); await shot('typed');
  check(`${tag}: typing finds the command`, /^Preferences/i.test(q.items[0] ?? ''), JSON.stringify(q.items));
  await press('Enter');
  check(`${tag}: Enter runs it (Preferences opens) and the box closes`, await p.evaluate(() => !document.querySelector('.qs') && [...document.querySelectorAll('.prefs-nav')].some((x) => x.offsetParent)));
  await press('Escape'); await p.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.offsetParent && /^(Close|×)$/.test(x.textContent.trim()) && x.closest('.modal, .float, .win'))?.click()); await wait(500);
  await press('Shift', 'Slash'); q = await box();
  check(`${tag}: the last pick comes first`, /^Preferences/i.test(q?.items[0] ?? ''), JSON.stringify(q?.items));
  await press('Tab'); q = await box(); check(`${tag}: Tab steps to the next kind`, q?.kind && q.kind !== 'all', q?.kind);
  if (layer) {
    for (let i = 0; i < 6 && (await box())?.kind !== 'layer'; i++) await press('Tab');
    q = await box(); check(`${tag}: the Layers kind lists the document’s layers`, q?.items.some((x) => x.startsWith(layer)), JSON.stringify(q?.items)); await shot('layers');
  }
  await press('Escape'); check(`${tag}: Esc closes it`, !(await box()));
  check(`${tag}: no errors`, !errs.length, errs.join('\n'));
  await p.close();
}

if (run('vf')) await app('vf', 'http://localhost:4198/', () => !!window.vectorforge?.keys, () => window.vectorforge.docs.switchTo(0), 'Layer');
if (run('mf')) await app('mf', 'http://localhost:4199/', () => !!window.MF?.runCmd, () => window.MF.loadDemo('star'), 'Star');
if (run('sp')) await app('sp', 'http://127.0.0.1:7420/', () => !!window.__sp?.library?.index, () => [...document.querySelectorAll('.modal-back button')].find((x) => /Discard|Close|Cancel/.test(x.textContent))?.click(), null);
console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); await b.close(); process.exit(bad ? 1 : 0);
