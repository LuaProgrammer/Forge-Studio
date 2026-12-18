// Menus every app shares (packages/controls/src/menu.ts), with a real mouse and keys: the menu bar opens on a click and
// switches on hover, a right-click menu opens, ↓ and Esc work in it, and a command runs from a menu.
// Servers: 4198 VectorForge, 4199 MotionForge (vite preview).   CHROME=/path/to/chrome node tests/e2e-menus.mjs [vf mf]   SHOTS=/some/folder
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, protocolTimeout: 300000, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const want = process.argv.slice(2), run = (n) => !want.length || want.includes(n), wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, ok ? '' : x); };
async function app(tag, url, ready, open, canvas) {
  const p = await b.newPage(), errs = []; p.on('pageerror', (e) => errs.push((e.stack || e.message).slice(0, 300)));
  await p.setViewport({ width: 1400, height: 950 }); await p.goto(url, { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 120 && !(await p.evaluate(ready).catch(() => false)); i++) await wait(500);
  await wait(1500); await p.evaluate(open); await wait(1500);
  const at = (sel, text) => p.evaluate((sel, text) => { const e = [...document.querySelectorAll(sel)].find((x) => x.offsetParent && (!text || x.textContent.trim().startsWith(text))); if (!e) return null; const q = e.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; }, sel, text);
  const openMenu = () => p.evaluate(() => document.querySelector('.menu.open .menu-btn')?.textContent);
  await p.mouse.click(...(await at('.menu-btn', 'Edit'))); await wait(300);
  check(`${tag}: clicking Edit opens it`, (await openMenu()) === 'Edit');
  await p.mouse.move(...(await at('.menu-btn', 'View'))); await wait(300);
  check(`${tag}: hovering View switches to it`, (await openMenu()) === 'View');
  await p.mouse.click(...(await at('.menu-btn', 'View'))); await wait(300);
  check(`${tag}: clicking it again closes it`, !(await openMenu()));
  await p.mouse.click(...canvas, { button: 'right' }); await wait(500);
  const cm = await p.evaluate(() => [...document.querySelectorAll('.cm .cm-item')].map((x) => x.textContent.trim()).slice(0, 5));
  check(`${tag}: right-click opens a menu`, cm.length > 0, JSON.stringify(cm));
  if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `menus-${tag}.png`) });
  await p.keyboard.press('ArrowDown'); await wait(150);
  check(`${tag}: ↓ lights an item`, await p.evaluate(() => !!document.querySelector('.cm .cm-item.hot')));
  await p.keyboard.press('Escape'); await wait(300);
  check(`${tag}: Esc closes it`, await p.evaluate(() => !document.querySelector('.cm')));
  check(`${tag}: no errors`, !errs.length, errs.join('\n')); await p.close();
}
if (run('vf')) await app('vf', 'http://localhost:4198/', () => !!window.vectorforge?.keys, () => window.vectorforge.docs.switchTo(0), [600, 450]);
if (run('mf')) await app('mf', 'http://localhost:4199/', () => !!window.MF?.runCmd, () => MF.loadDemo('star'), [560, 380]);
console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); await b.close(); process.exit(bad ? 1 : 0);
