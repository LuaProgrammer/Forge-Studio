// SurfacePaint's fill layers: Texture / UV flips each tile where it is, and older fills flipped by a tiling below zero keep their look.
// Server on 7420 as for e2e-exchange.mjs.   CHROME=/path/to/chrome node tests/e2e-fills.mjs     SHOTS=/some/folder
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
// a flat square whose UVs fill the whole texture
await p.evaluate(async () => { await __sp.MeshIO.openMeshFile(new File(['v -1 -1 0\nv 1 -1 0\nv 1 1 0\nv -1 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nf 1/1 2/2 3/3 4/4'], 'Square.obj'), { res: 512 }); });
await wait(4000);
await p.evaluate(() => {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); g.fillStyle = '#20a040'; g.fillRect(0, 0, 256, 256); g.fillStyle = '#e03020'; g.fillRect(0, 0, 90, 60); g.fillStyle = '#2040e0'; g.fillRect(160, 170, 70, 70);
  __sp.C.setTool('brush'); const L = __sp.C.addFillLayer(null); Object.assign(L.fill.ch.color, { on: true, useMap: true, img: { url: c.toDataURL(), name: 'Corners' } }); L.fillDirty = true; __sp.C.select(__sp.S.layers.find((x) => x !== L)); __sp.C.select(L); window.__L = L;
});
/** The fill's picture as it lies in the texture. */
const grab = async (change) => { await p.evaluate((change) => { Object.assign(__L.fill, change || {}); __L.fillDirty = true; __sp.C.select(__sp.S.layers.find((x) => x !== __L)); __sp.C.select(__L); __sp.C.symChanged(); __sp.Lmod?.syncLayerTextures?.(); }, change); await wait(1500); return p.evaluate(() => { const c = __L.fillRT?.color; if (!c) return null; const w = c.width, px = __sp.readRT(c), o = []; for (let y = 2; y < w; y += 4) for (let x = 2; x < w; x += 4) { const i = (y * w + x) * 4; o.push(px[i] > px[i + 1] && px[i] > px[i + 2] ? 1 : px[i + 2] > px[i + 1] ? 2 : 0); } return o; }); };
const N = 128, off = (a, c) => a.reduce((n, v, i) => n + (v !== c[i] ? 1 : 0), 0) / a.length, turned = (a, u) => a.map((_, i) => { const x = i % N, y = (i / N) | 0; return u ? a[y * N + N - 1 - x] : a[(N - 1 - y) * N + x]; });
const press = async (t) => { const r = await p.evaluate((t) => { const x = [...document.querySelectorAll('.fliprow .flipbtn')].find((q) => q.textContent.trim().startsWith(t) && q.getClientRects().length); x?.scrollIntoView({ block: 'center' }); const c = x?.getBoundingClientRect(); return c && [c.x + c.width / 2, c.y + c.height / 2]; }, t); if (!r) return check('the button ' + t, false); await p.mouse.click(...r); await p.mouse.move(700, 500); await wait(1500); };
const on = () => p.evaluate(() => [...document.querySelectorAll('.fliprow .flipbtn')].filter((x) => !/layer/.test(x.textContent)).map((x) => x.getAttribute('aria-pressed')).join());
let a = await grab(); for (let i = 0; i < 20 && !a?.some((v) => v); i++) { await wait(500); a = await grab(); }
check('the fill shows its picture', !!a?.some((v) => v === 1) && a.some((v) => v === 2));
await press('Flip horizontal'); let c = await grab(); check('Flip horizontal (U) turns it over in place', off(c, turned(a, true)) < .01 && await on() === 'true,false', String(off(c, turned(a, true))));
await press('Flip horizontal'); await press('Flip vertical'); c = await grab(); check('Flip vertical (V) too', off(c, turned(a, false)) < .01, String(off(c, turned(a, false)))); await press('Flip vertical'); c = await grab(); check('and back', off(c, a) === 0);
// older projects: a tiling below zero, with a turn and an offset
for (const [n, f] of [['both ways', { scale: -2, scaleY: null, rotation: 25, offsetU: .13, offsetV: .3 }], ['across only', { scale: -2, scaleY: 3, rotation: 25, offsetU: .13, offsetV: .3 }], ['down only', { scale: 1.5, scaleY: -2, rotation: -40, offsetU: -.2, offsetV: .3 }]]) {
  const was = await grab({ ...f, flipU: false, flipV: false }); const shown = await on(); check(`an older fill flipped ${n} shows its flip`, shown === [f.scale < 0, (f.scaleY ?? f.scale) < 0].join(), shown);
  await press('Flip vertical'); await press('Flip vertical'); const now = await grab(), st = await p.evaluate(() => [__L.fill.scale, __L.fill.scaleY ?? null]); check('its first edit writes that down and the look stays', off(was, now) < .004 && st.every((v) => v === null || v > 0), JSON.stringify([st, off(was, now)])); }
if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, 'fills.png') });
check('no errors', !errs.length, errs.join('\n')); await b.close(); console.log(bad ? bad + ' failed' : 'All passed'); process.exit(bad ? 1 : 0);
