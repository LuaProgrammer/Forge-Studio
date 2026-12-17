// SurfacePaint's decals with a real mouse: X and Y flip one where it is, and it can be a sticker or embroidery. Server on 7420 as
// for e2e-exchange.mjs.   CHROME=/path/to/chrome node tests/e2e-decals.mjs     SHOTS=/some/folder
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, protocolTimeout: 300000, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-proxy-server'] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, x); };
const p = await b.newPage(), errs = []; p.on('pageerror', (e) => errs.push((e.stack || e.message).slice(0, 400))); await p.setViewport({ width: 1750, height: 1000 });
await p.goto('http://127.0.0.1:7420/', { waitUntil: 'domcontentloaded' });
for (let i = 0; i < 90 && !await p.evaluate(() => !!window.__sp?.library?.index); i++) { await p.evaluate(() => [...document.querySelectorAll('.modal-back button')].find((x) => /Discard/.test(x.textContent))?.click()); await wait(1000); }
// a slightly curved panel to stick things on
await p.evaluate(async () => {
  const N = 24, o = []; for (let y = 0; y <= N; y++) for (let x = 0; x <= N; x++) o.push(`v ${(x / N - .5) * 3} ${(y / N - .5) * 3} ${.35 * Math.cos((x / N - .5) * 2)}`);
  for (let y = 0; y <= N; y++) for (let x = 0; x <= N; x++) o.push(`vt ${x / N} ${y / N}`);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const a = y * (N + 1) + x + 1; o.push('f ' + [a, a + 1, a + N + 2, a + N + 1].map((i) => i + '/' + i).join(' ')); }
  await __sp.MeshIO.openMeshFile(new File([o.join('\n')], 'Panel.obj'), { res: 1024 });
});
await wait(5000); await p.mouse.move(700, 500); await p.keyboard.press('F3'); await wait(1200);
// red on the left, blue at the top right, so every way round looks different
await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 900; c.height = 600; const g = c.getContext('2d'); g.fillStyle = '#dd2222'; g.fillRect(0, 0, 900, 600); g.fillStyle = '#2244dd'; g.fillRect(450, 0, 450, 300);
  __sp.S.sym.on = true; __sp.S.sym.x = true; __sp.S.sym.on = false; __sp.C.setTool('decal'); __sp.DEC.sel && __sp.C.deselectDecal(); Object.assign(__sp.DEC.def, { src: { kind: 'image', url: c.toDataURL(), name: 'Badge' }, size: .4, proj: 'planar', fx: undefined }); });
await p.mouse.click(880, 500);
/** Where the decal's paint is (its box in the texture), where its blue part is, and how much its height varies. */
const look = () => p.evaluate(() => {
  const L = __sp.DEC.layer, rt = L.prt || L.rt, c = rt.color, w = c.width, px = __sp.readRT(c); let x0 = w, x1 = 0, y0 = w, y1 = 0, n = 0, bx = 0, by = 0, bn = 0;
  for (let y = 0; y < w; y += 2) for (let x = 0; x < w; x += 2) { const i = (y * w + x) * 4; if (px[i + 3] < 128) continue; n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); if (px[i + 2] > px[i] * 2) { bx += x; by += y; bn++; } }
  return { n, box: [x0, x1, y0, y1], right: bx / bn > (x0 + x1) / 2, top: by / bn > (y0 + y1) / 2, fx: __sp.DEC.sel?.fx?.kind ?? null };
});
let v; for (let i = 0; i < 40; i++) { await wait(500); v = await look().catch(() => null); if (v?.n > 1000) break; }
const start = v, same = (a, c) => a.box.every((q, i) => Math.abs(q - c.box[i]) <= 4);
check('a decal is placed', v?.n > 1000 && v.right && v.top, JSON.stringify(v));
const press = async (t) => { const r = await p.evaluate((t) => { const x = [...document.querySelectorAll('button')].find((q) => (q.title || '').startsWith(t) && q.getClientRects().length); x?.scrollIntoView({ block: 'center' }); const c = x?.getBoundingClientRect(); return c && [c.x + c.width / 2, c.y + c.height / 2]; }, t); if (!r) { check('the button ' + t, false); return; } await p.mouse.click(...r); await wait(300); await p.mouse.move(5, 500); await wait(2700); };   // (a button under the pointer lends its title to the tip)
const shot = async (n) => { if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `decals-${n}.png`) }); };
const X = 'Flip the selected decal left', Y = 'Flip the selected decal upside';
await press(X); v = await look(); check('X flips it left to right, where it is', !v.right && v.top && same(v, start), JSON.stringify(v)); await shot('x');
await press(X); await press(Y); v = await look(); check('Y flips it upside down, where it is', v.right && !v.top && same(v, start), JSON.stringify(v));
check('the Y button shows it', await p.evaluate(() => document.querySelector('.axis.flip.y')?.getAttribute('aria-pressed') === 'true'));
await press(Y); v = await look(); check('and back', v.right && v.top && same(v, start));
const relief = () => p.evaluate(() => { const L = __sp.DEC.layer, rt = (L.prt || L.rt).height, w = rt.width, px = new Uint16Array(w * w * 4); __sp.R.readRenderTargetPixels(rt, 0, 0, w, w, px);   // half floats, in percent
  const f = (v) => (v & 0x7c00 ? 2 ** (((v >> 10) & 31) - 15) * (1 + (v & 1023) / 1024) : 0) * 100; let a = 1e9, z = 0; for (let i = 0; i < px.length; i += 4) if (f(px[i + 3]) > 90) { const q = f(px[i]); a = Math.min(a, q); z = Math.max(z, q); } return Math.round(z - a); });
await press('A sticker with a border'); await press('A corner coming off'); v = await look(); check('a peeling sticker: a corner is gone and the height changes', v.fx === 'sticker' && v.n < start.n * .97 && await relief() > 3, JSON.stringify(v) + ' ' + await relief()); await shot('sticker');
await press('Sewn from threads'); v = await look(); check('embroidery has threads that stand out', v.fx === 'embroider' && await relief() > 8, String(await relief())); await press('On a cloth patch of its own'); await shot('patch');
const kept = await p.evaluate(() => { const L = __sp.DEC.layer; return JSON.stringify(__sp.DEC.sel.fx); });
await p.keyboard.down('Control'); for (let i = 0; i < 4; i++) await p.keyboard.press('z'); await p.keyboard.up('Control'); await wait(3000); v = await look(); check('undo brings the plain picture back', v.fx === null && Math.abs(v.n - start.n) < start.n * .01, JSON.stringify(v));
await p.keyboard.down('Control'); for (let i = 0; i < 4; i++) await p.keyboard.press('y'); await p.keyboard.up('Control'); await wait(2000); check('redo brings the patch back', await p.evaluate(() => JSON.stringify(__sp.DEC.sel?.fx)) === kept);
check('no errors', !errs.length, errs.join('\n')); await b.close(); console.log(bad ? bad + ' failed' : 'All passed'); process.exit(bad ? 1 : 0);
