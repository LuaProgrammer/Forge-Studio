// The gradient editor in all three apps, with a real mouse. Servers as for e2e-exchange.mjs (4198 VectorForge, 4199
// MotionForge, 7420 SurfacePaint).   CHROME=/path/to/chrome node tests/e2e-gradient.mjs [vf mf sp]     SHOTS=/some/folder
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, protocolTimeout: 300000, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const want = process.argv.slice(2), run = (n) => !want.length || want.includes(n), wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, x); };

/** `read` gives { stops: [[position, '#rrggbb'], …], smooth } of the gradient as the app keeps it. */
async function app(tag, url, ready, open, read, undo) {
  if (!run(tag)) return;
  const p = await b.newPage(); await p.setViewport({ width: 1500, height: 950 });
  const errs = []; p.on('pageerror', (e) => errs.push((e.stack || e.message).slice(0, 400)));
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 90 && !await p.evaluate(ready); i++) { await p.evaluate(() => [...document.querySelectorAll('.modal-back button')].find((x) => x.textContent.trim() === 'Discard it')?.click()); await wait(1000); }
  await wait(tag === 'vf' ? 4000 : 1500); await p.evaluate(open); await wait(2500);
  const slow = tag === 'sp' ? 900 : 300;
  const shot = async (n) => { if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `gradient-${tag}-${n}.png`) }); };
  const box = (sel, i = 0) => p.evaluate((sel, i) => { const e = [...document.querySelectorAll(sel)].filter((x) => x.getClientRects().length)[i]; e?.scrollIntoView({ block: 'nearest' }); const r = e?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; }, sel, i);
  const count = (sel) => p.evaluate((s) => [...document.querySelectorAll(s)].filter((x) => x.getClientRects().length).length, sel);
  const click = async (sel, i = 0, fx = 0.5, fy = 0.5) => { const r = await box(sel, i); if (!r) return false; await p.mouse.click(r.x + r.w * fx, r.y + r.h * fy); await wait(slow); return true; };
  const tool = async (within, title) => { const r = await p.evaluate((w, t) => { const e = [...document.querySelectorAll(`${w} button`)].find((x) => x.getClientRects().length && x.title.startsWith(t)); e?.scrollIntoView({ block: 'nearest' }); const q = e?.getBoundingClientRect(); return q ? [q.x + q.width / 2, q.y + q.height / 2] : null; }, within, title); if (!r) return false; await p.mouse.click(...r); await wait(slow); return true; };
  const drag = async (sel, i, dx, dy) => { const r = await box(sel, i); await p.mouse.move(r.x + r.w / 2, r.y + r.h / 2); await p.mouse.down(); await p.mouse.move(r.x + r.w / 2 + dx, r.y + r.h / 2 + dy, { steps: 8 }); await wait(120); await p.mouse.up(); await wait(slow); };
  const now = () => p.evaluate(read), n = async () => (await now()).stops.length, IN = '.cg-stops', W = '.cg-win';
  await shot('panel');
  check(`${tag}: the editor shows a bar, marks and a row per stop`, await count(`${IN} .cg-bar`) === 1 && await count(`${IN} .cg-mark`) === await n() && await count(`${IN} .cg-row`) === await n(), JSON.stringify(await now()));
  const n0 = await n();
  await click(`${IN} .cg-bar`, 0, 0.3); let g = await now();
  check(`${tag}: a click on the bar adds a stop there`, g.stops.length === n0 + 1 && g.stops.some((s) => Math.abs(s[0] - 0.3) < 0.03), JSON.stringify(g.stops));
  const bar = await box(`${IN} .cg-bar`);
  await drag(`${IN} .cg-mark.picked`, 0, bar.w * 0.3, 2); g = await now();
  check(`${tag}: dragging its mark moves it`, g.stops.some((s) => Math.abs(s[0] - 0.6) < 0.04), JSON.stringify(g.stops));
  await undo(p); await wait(slow * 2); g = await now();
  check(`${tag}: one undo takes the whole drag back`, g.stops.length === n0 + 1 && g.stops.some((s) => Math.abs(s[0] - 0.3) < 0.03), JSON.stringify(g.stops));
  await drag(`${IN} .cg-mark`, await p.evaluate(() => [...document.querySelectorAll('.cg-stops .cg-mark')].filter((x) => x.getClientRects().length).findIndex((m) => Math.abs(parseFloat(m.style.left) - 30) < 4)), 5, 70);
  check(`${tag}: dragging it off the bar removes it`, await n() === n0, JSON.stringify((await now()).stops));
  const before = (await now()).stops.slice().sort((a, c) => a[0] - c[0]);
  if (await tool(IN, 'Reverse')) check(`${tag}: reverse`, (await now()).stops.slice().sort((a, c) => a[0] - c[0])[0][1] === before[before.length - 1][1]);
  if (await count(`${IN} .sl`)) {
    const r = await box(`${IN} .sl .sl-track`); await p.mouse.click(r.x + r.w - 2, r.y + r.h / 2); await wait(slow);
    check(`${tag}: smoothness`, (await now()).smooth > 0.9, String((await now()).smooth)); await shot('smooth');
  }
  await tool(IN, 'Open the gradient');
  check(`${tag}: the large window opens with the color picker`, await count(`${W} .cg-strip.big .cg-mark`) === n0 && (await count(`${W} .cs-sv`) === 1 || await count(`${W} .cs-shape`) === 1)); await shot('window');
  await click(`${W} .cg-mark`, 0); const i0 = (await now()).stops[0][1];
  await click(`${W} .cs-hue`, 0, 1 / 3); await click(`${W} .cs-sv`, 0, 0.99, 0.02); g = await now();
  check(`${tag}: its picker colors the picked stop`, /^#[01].f.[01].$/i.test(g.stops[0][1]) && g.stops[0][1] !== i0, g.stops[0][1]);
  await undo(p); await wait(slow * 2);
  check(`${tag}: the window stays and follows undo`, await count(W) === 1 && await p.evaluate(() => { const m = document.querySelector('.cg-win .cg-mark.picked i').style.background.match(/rgba?\((\d+), (\d+), (\d+)/); return m ? '#' + m.slice(1, 4).map((v) => (+v).toString(16).padStart(2, '0')).join('') : ''; }) === (await now()).stops[0][1]);
  await click(`${W} .cg-bar`, 0, 0.5); await p.keyboard.press('Delete'); await wait(slow);
  check(`${tag}: Delete in the window removes the stop, nothing else`, await n() === n0 && await count(W) === 1, JSON.stringify((await now()).stops));
  await click(`${W} .cg-chip`, 5); check(`${tag}: a preset`, (await now()).stops.length >= 2 && (await now()).stops[0][1] !== before[0][1]);
  const h = await box(`${W} .cg-win-h`); await p.mouse.move(h.x + 60, h.y + 10); await p.mouse.down(); await p.mouse.move(h.x + 10, h.y + 60, { steps: 5 }); await p.mouse.up(); await wait(150);
  check(`${tag}: it moves by its title`, Math.abs((await box(`${W} .cg-win-h`)).x - h.x + 50) < 3); await shot('end');
  await click(`${W} .cg-bar`, 0, 0.02); await p.keyboard.press('Escape'); await wait(200); check(`${tag}: Esc closes it`, await count(W) === 0);
  check(`${tag}: no errors`, !errs.length, errs.join('\n')); await p.close();
}
const ctrlZ = async (p) => { await p.keyboard.down('Control'); await p.keyboard.press('z'); await p.keyboard.up('Control'); };
const doc = JSON.parse(readFileSync(join(root, 'apps/MotionForge/tests/fixtures/sample.vforge'), 'utf8'));
const G = { type: 'linear', x1: 0, y1: 0, x2: 100, y2: 0, stops: [{ offset: 0, color: '#203060', alpha: 1 }, { offset: 1, color: '#f0c040', alpha: 1 }] };
await app('vf', 'http://localhost:4198/', () => !!window.vectorforge, `(() => { const a = window.vectorforge; a.docs.switchTo(a.docs.index); a.store.load(${JSON.stringify(doc)}); const n = Object.values(a.store.doc.nodes).find((n) => n.name === 'Blob'); a.store.setSelection([n.id]); a.store.update(n.id, { style: { ...n.style, fill: ${JSON.stringify(G)} } }); a.store.commit('Fill');
  setTimeout(() => [...document.querySelectorAll('.dock.right .ci-sw')].find((x) => x.offsetParent && /Fill/.test(x.title)).click(), 700); })()`,
() => { const a = window.vectorforge, f = a.store.get(a.store.selection[0]).style.fill; return { stops: f.stops.map((s) => [s.offset, s.color]), smooth: f.smooth ?? 0 }; }, ctrlZ);
await app('mf', 'http://localhost:4199/', () => !!window.MF?.runCmd, () => { MF.loadDemo('dial'); setTimeout(() => { const L = MF.P.layers.find((l) => l.type === 'shape'); MF.selectLayer(L.id); MF.setValue(L, 'fill', { type: 'linear', color: [32, 48, 96, 1], angle: 90, stops: [[0, [32, 48, 96, 1]], [1, [240, 192, 64, 1]]] }); MF.Hist.push?.('Fill'); MF.UI.live?.(); }, 500); },
  () => { const L = MF.P.layers.find((l) => l.id === [...MF.S.sel][0]) ?? MF.P.layers.find((l) => l.type === 'shape'), f = MF.evalProp(L, 'fill', MF.S.t), x = (c) => '#' + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join(''); return { stops: f.stops.map((s) => [s[0], x(s[1])]), smooth: f.smooth ?? 0 }; }, ctrlZ);
await app('sp', 'http://127.0.0.1:7420/', () => !!window.__sp?.library?.index, async () => { const T = window.__sp.MATLAB.mlTest, L = T.newLayer('colorize', {}); L.p.stops = [[0, '#203060'], [1, '#f0c040']]; await window.__sp.MATLAB.openMatLab({ v: 1, kind: 'material-stack', name: 'Gradient', size: 512, seed: 0, relief: 1, aoStr: 1, layers: [T.newLayer('fill'), L] }, null, null, true); },
  () => { const L = window.__sp.MATLAB.mlTest.state().doc.layers[1]; return { stops: L.p.stops, smooth: L.p.stopsSmooth ?? 0 }; }, ctrlZ);
console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); await b.close(); process.exit(bad ? 1 : 0);
