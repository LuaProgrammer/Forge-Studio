// SurfacePaint's decals with a real mouse: the flips turn one over where it is, symmetry asks before it mirrors a placed one, and it
// can be a sticker or embroidery. Server on 7420 as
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
const U = 'Flip horizontal (U)', V = 'Flip vertical (V)';
await press(U); v = await look(); check('Flip horizontal (U) turns it over where it is', !v.right && v.top && same(v, start), JSON.stringify(v)); await shot('flip-u');
await press(U); await press(V); v = await look(); check('Flip vertical (V) turns it upside down, where it is', v.right && !v.top && same(v, start), JSON.stringify(v));
const pressed = () => p.evaluate(() => [...document.querySelectorAll('.fliprow .flipbtn')].filter((x) => !/layer/.test(x.textContent)).map((x) => x.getAttribute('aria-pressed')).join());
check('Texture / UV shows it', await pressed() === 'false,true', await pressed());
await press(V); v = await look(); check('and back', v.right && v.top && same(v, start));
await press('Turns the picture over left'); v = await look(); check('the same from Texture / UV', !v.right && same(v, start) && await pressed() === 'true,false'); await p.mouse.move(700, 500); await press('Turns the picture over left'); v = await look(); check('and back again', v.right && v.top && same(v, start) && await pressed() === 'false,false');
// symmetry is for what comes next; a placed decal only changes when you say so
const sym = () => p.evaluate(() => ({ on: __sp.S.sym.on, x: __sp.S.sym.x, y: __sp.S.sym.y, mir: __sp.DEC.sel?.mir?.axis ?? null, flip: [!!__sp.DEC.sel?.flipX, !!__sp.DEC.sel?.flipY].join(), ask: !!document.querySelector('.symask'), pref: JSON.parse(localStorage.getItem('sp.prefs') || '{}').symDecals }));
const answer = async (t, remember) => { if (remember) await p.click('.symask input'); const r = await p.evaluate((t) => { const x = [...document.querySelectorAll('.modal-acts button')].find((q) => q.textContent === t); const c = x?.getBoundingClientRect(); return c && [c.x + c.width / 2, c.y + c.height / 2]; }, t); if (!r) return check('the answer ' + t, false); await p.mouse.click(...r); await wait(900); };
await p.evaluate(() => { const S = __sp.S.sym; S.on = S.x = S.y = S.z = false; __sp.setPrefs({ symDecals: 'ask' }); }); let q;
await press('Symmetry across Y'); q = await sym(); check('Y in the viewport is symmetry, not a flip, and it asks about the decal', q.on && q.y && q.flip === 'false,false' && q.ask && q.mir === null, JSON.stringify(q)); await shot('ask');
await answer('Leave it as it is'); q = await sym(); v = await look(); check('left as it is', q.mir === null && !q.ask && v.n === start.n, JSON.stringify(q));
await press('Symmetry across Y'); await press('Symmetry across X'); await answer('Add the copy'); q = await sym(); check('or it gets its copy, across the axis that was pressed', q.mir === 0 && q.x && !q.y, JSON.stringify(q));
await press('Symmetry across X'); q = await sym(); check('turning symmetry off leaves the copy', !q.x && q.mir === 0 && !q.ask, JSON.stringify(q)); await shot('kept');
await press('No copy on the other side'); q = await sym(); check('Mirror across 3D axis: Off takes it away', q.mir === null);
await press('Also paints a copy on the other side of the model, across Y'); q = await sym(); check('and Y adds one, without symmetry', q.mir === 1 && !q.y, JSON.stringify(q)); await shot('mirror-y');
await press('No copy on the other side');
await press('Symmetry across X'); await answer('Leave it as it is', true); q = await sym(); check('the answer can be remembered', q.pref === 'never' && q.mir === null, JSON.stringify(q));
await press('Symmetry across X'); await press('Symmetry across X'); q = await sym(); check('then it no longer asks', q.x && !q.ask && q.mir === null, JSON.stringify(q)); await press('Symmetry across X');
await p.evaluate(() => __sp.setPrefs({ symDecals: 'always' }));
await press('Symmetry across X'); q = await sym(); check('Always: it gets a copy without asking', q.x && !q.ask && q.mir === 0, JSON.stringify(q)); await press('Symmetry across X'); q = await sym(); check('and loses it with symmetry', !q.x && q.mir === null, JSON.stringify(q)); await p.evaluate(() => __sp.setPrefs({ symDecals: 'ask' }));
v = await look(); check('the decal is as it was', v.right && v.top && same(v, start), JSON.stringify(v));
// the picture turns inside its frame, the frame turns on the model; numbers move it
const place = () => p.evaluate(() => { const d = __sp.DEC.sel; return { c: d.c.toArray().map((x) => +x.toFixed(4)), t: d.t.toArray().map((x) => +x.toFixed(3)), w: +d.w.toFixed(4), uvRot: d.uvRot ?? 0 }; });
const type = async (sel, text) => { const r = await p.evaluate((sel) => { const x = [...document.querySelectorAll(sel)].find((q) => q.getClientRects().length); x?.scrollIntoView({ block: 'center' }); const c = x?.getBoundingClientRect(); return c && [c.x + c.width * .6, c.y + c.height / 2]; }, sel); if (!r) return check('the box ' + sel, false); await p.mouse.click(...r); await wait(200); await p.keyboard.down('Control'); await p.keyboard.press('a'); await p.keyboard.up('Control'); await p.keyboard.type(text); await p.keyboard.press('Enter'); await p.mouse.move(5, 500); await wait(2500); };
const at0 = await place();
await p.evaluate(() => { const L = __sp.DEC.layer, d = __sp.DEC.sel; d.uvRot = 180; __sp.Paths.schedulePaths(L); }); await wait(2500); v = await look(); let at = await place();
check('UV rotation turns the picture, the decal stays', !v.right && !v.top && same(v, start) && at.c.join() === at0.c.join() && at.t.join() === at0.t.join(), JSON.stringify(v));
await press(U); await press('Reset: no flips'); v = await look(); check('its reset puts the picture straight', v.right && v.top && same(v, start), JSON.stringify(v));
await type('.numrow .nv-x input', '10'); at = await place(); v = await look(); check('Position X moves it along X only', at.c[0] !== at0.c[0] && at.c[1] === at0.c[1] && at.c[2] === at0.c[2] && v.box[0] > start.box[0] + 20, JSON.stringify([at0.c, at.c, v.box])); await shot('moved');
await p.keyboard.down('Control'); await p.keyboard.press('z'); await p.keyboard.up('Control'); await wait(2500); v = await look(); check('one undo brings it back', same(v, start), JSON.stringify(v));
const rot = await p.evaluate(() => [...document.querySelectorAll('.numrow')].findIndex((x) => /Rotation/.test(x.textContent))); await p.evaluate((i) => document.querySelectorAll('.numrow')[i].id = 'rot3', rot);
await type('#rot3 .nv-z input', '90'); at = await place(); check('Rotation Z spins it in place', at.c.join() === at0.c.join() && Math.abs(at.t[1]) > .95, JSON.stringify(at)); await p.keyboard.down('Control'); await p.keyboard.press('z'); await p.keyboard.up('Control'); await wait(2500); v = await look(); check('and back', same(v, start), JSON.stringify(v));
const relief = () => p.evaluate(() => { const L = __sp.DEC.layer, rt = (L.prt || L.rt).height, w = rt.width, px = new Uint16Array(w * w * 4); __sp.R.readRenderTargetPixels(rt, 0, 0, w, w, px);   // half floats, in percent
  const f = (v) => (v & 0x7c00 ? 2 ** (((v >> 10) & 31) - 15) * (1 + (v & 1023) / 1024) : 0) * 100; let a = 1e9, z = 0; for (let i = 0; i < px.length; i += 4) if (f(px[i + 3]) > 90) { const q = f(px[i]); a = Math.min(a, q); z = Math.max(z, q); } return Math.round(z - a); });
await press('A sticker with a border'); await press('A corner coming off'); v = await look(); check('a peeling sticker: a corner is gone and the height changes', v.fx === 'sticker' && v.n < start.n * .97 && await relief() > 3, JSON.stringify(v) + ' ' + await relief()); await shot('sticker');
await press('Sewn from threads'); v = await look(); check('embroidery has threads that stand out', v.fx === 'embroider' && await relief() > 8, String(await relief())); 
const slope = () => p.evaluate(() => { const L = __sp.DEC.layer, rt = (L.prt || L.rt).normal; if (!rt) return 0; const w = rt.width, px = new Uint16Array(w * w * 4); __sp.R.readRenderTargetPixels(rt, 0, 0, w, w, px); const f = (v) => (v & 0x7c00 ? 2 ** (((v >> 10) & 31) - 15) * (1 + (v & 1023) / 1024) : 0); let s = 0, n = 0; for (let i = 0; i < px.length; i += 4) if (f(px[i + 3]) > .9) { s += Math.hypot(f(px[i]) - .5, f(px[i + 1]) - .5); n++; } return n ? +(s / n).toFixed(3) : 0; });
check('its threads have normals of their own', await slope() > .12, String(await slope()));
for (const [t, st, n] of [['Three-strand braids', 'braid', 'braid'], ['Rows of linked loops', 'chain', 'chain'], ['One X for every', 'cross', 'cross']]) { await press(t); const e = await p.evaluate(() => __sp.DEC.sel.fx.embroider.stitch); const q = await slope(); check('the stitch ' + st, e === st && q > .1, e + ' ' + q); await shot(n); }
await press('On a cloth patch of its own'); await shot('patch');
const kept = await p.evaluate(() => { const L = __sp.DEC.layer; return JSON.stringify(__sp.DEC.sel.fx); });
await p.keyboard.down('Control'); for (let i = 0; i < 7; i++) await p.keyboard.press('z'); await p.keyboard.up('Control'); await wait(3000); v = await look(); check('undo brings the plain picture back', v.fx === null && Math.abs(v.n - start.n) < start.n * .01, JSON.stringify(v));
await p.keyboard.down('Control'); for (let i = 0; i < 7; i++) await p.keyboard.press('y'); await p.keyboard.up('Control'); await wait(2000); check('redo brings the patch back', await p.evaluate(() => JSON.stringify(__sp.DEC.sel?.fx)) === kept);
check('no errors', !errs.length, errs.join('\n')); await b.close(); console.log(bad ? bad + ' failed' : 'All passed'); process.exit(bad ? 1 : 0);
