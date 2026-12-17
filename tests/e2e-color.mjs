// The color picker in all three apps, with a real mouse. Servers as for e2e-exchange.mjs (4198 VectorForge, 4199 MotionForge,
// 7420 SurfacePaint).   CHROME=/path/to/chrome node tests/e2e-color.mjs [vf mf sp]     SHOTS=/some/folder keeps pictures
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, protocolTimeout: 300000, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const want = process.argv.slice(2), run = (n) => !want.length || want.includes(n), wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, x); };

async function app(tag, url, ready, open, color, inWindow) {
  if (!run(tag)) return;
  const p = await b.newPage(); await p.setViewport({ width: 1500, height: 950 });
  const errs = []; p.on('pageerror', (e) => errs.push((e.stack || e.message).slice(0, 400)));
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 90 && !await p.evaluate(ready); i++) { await p.evaluate(() => [...document.querySelectorAll('.modal-back button')].find((x) => x.textContent.trim() === 'Discard it')?.click()); await wait(1000); }
  await wait(tag === 'vf' ? 4000 : 1500); await p.evaluate(open); await wait(1200);
  const shot = async (n) => { if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `color-${tag}-${n}.png`) }); };
  // the picker that is open on top
  const box = (sel, i = 0) => p.evaluate((sel, i) => { const all = [...document.querySelectorAll('.cs-solid')].filter((x) => x.getClientRects().length), e = all[all.length - 1]?.querySelectorAll(sel)[i]; const r = e?.getBoundingClientRect(); return r?.width ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; }, sel, i);
  const press = async (sel, fx, fy, to) => { const r = await box(sel); if (!r) return false; await p.mouse.move(r.x + r.w * fx, r.y + r.h * fy); await p.mouse.down(); if (to) await p.mouse.move(r.x + r.w * to[0], r.y + r.h * to[1], { steps: 6 }); await wait(80); await p.mouse.up(); await wait(350); return true; };
  const rgb = async () => { const c = await p.evaluate(color); const n = parseInt(c.slice(1, 7), 16); return [n >> 16, n >> 8 & 255, n & 255]; };
  const near = (a, c) => a.every((v, i) => Math.abs(v - c[i]) < 14);
  await shot('square');
  check(`${tag}: the picker opens`, !!await box('.cs-sv') || !!await box('.cs-shape'));
  const choose = async (label, group) => {
    const r = await box('.cs-fmt .dd-arrow'); await p.mouse.click(r.x + r.w / 2, r.y + r.h / 2); await wait(300);
    const it = await p.evaluate((label, group) => { let g = ''; for (const x of document.querySelectorAll('.dd-list > *, .dd-list .dd-scroll > *')) { if (!x.matches('.dd-item')) { if (x.textContent.trim().length < 12 && x.textContent.trim()) g = x.textContent.trim(); continue; } if (g.toLowerCase() === group && x.textContent.trim() === label) { x.scrollIntoView({ block: 'center' }); const r = x.getBoundingClientRect(); return [r.x + 12, r.y + r.height / 2, document.elementFromPoint(r.x + 12, r.y + r.height / 2)?.closest('.dd-item') === x]; } } return null; }, label, group);
    if (!it) return false; await p.mouse.click(it[0], it[1]); await wait(450); return it[2];
  };
  check(`${tag}: the shape menu is on top and picks`, await choose('HSV', 'square'));
  await press('.cs-hue', 1 / 3, 0.5); await press('.cs-sv', 0.4, 0.5, [0.995, 0.01]);
  check(`${tag}: hue and square make a pure green`, near(await rgb(), [0, 255, 0]), (await rgb()).join());
  await press('.cs-hue', 0.1, 0.5, [2 / 3, 0.5]); check(`${tag}: dragging the hue to blue`, near(await rgb(), [0, 0, 255]), (await rgb()).join());
  await press('.cs-sv', 0.01, 0.99); await press('.cs-sv', 0.99, 0.01); check(`${tag}: black and back keeps the hue`, near(await rgb(), [0, 0, 255]), (await rgb()).join());
  check(`${tag}: ring`, await choose('HSV', 'ring') && !!await box('.cs-shape canvas')); await shot('ring');
  check(`${tag}: sliders`, await choose('RGB', 'sliders') && !!await box('.cs-slider')); await shot('sliders');
  const red = await box('.cs-chbar', 0); await p.mouse.click(red.x + red.w - 2, red.y + red.h / 2); await wait(350);
  check(`${tag}: the red slider adds red`, near(await rgb(), [255, 0, 255]), (await rgb()).join());
  check(`${tag}: back to the square`, await choose('HEX', 'square') && !!await box('.cs-sv'));
  const hex = await box('.cs-hex'); await p.mouse.click(hex.x + hex.w / 2, hex.y + hex.h / 2); await p.keyboard.type('ff8800'); await p.keyboard.press('Enter'); await wait(400);
  check(`${tag}: typing a hex value`, near(await rgb(), [255, 136, 0]), (await rgb()).join());
  await choose('HSV', 'square');
  if (inWindow) await inWindow(p, box, press, near);
  check(`${tag}: no errors`, !errs.length, errs.join('\n')); await p.close();
}

const doc = JSON.parse(readFileSync(join(root, 'apps/MotionForge/tests/fixtures/sample.vforge'), 'utf8'));
await app('vf', 'http://localhost:4198/', () => !!window.vectorforge, `(() => { const a = window.vectorforge; a.docs.switchTo(a.docs.index); a.store.load(${JSON.stringify(doc)}); a.store.setSelection([Object.values(a.store.doc.nodes).find((n) => n.name === 'Blob').id]);
  setTimeout(() => [...document.querySelectorAll('.dock.right .ci-sw')].find((x) => x.offsetParent && /Fill/.test(x.title)).click(), 700); })()`, () => { const a = window.vectorforge; return a.store.get(a.store.selection[0]).style.fill.color; });
await app('mf', 'http://localhost:4199/', () => !!window.MF?.CMDS || !!window.MF?.runCmd, () => { MF.loadDemo('dial'); setTimeout(() => { MF.runCmd('view.checkerColor'); setTimeout(() => [...document.querySelectorAll('.gset-row')].filter((x) => x.textContent.startsWith('Page')).at(-1).querySelector('.cswatch').click(), 600); }, 500); }, () => { const [, n] = getComputedStyle(document.querySelectorAll('.cpop .cpv div')[1]).backgroundColor.match(/\(([^)]*)/); return '#' + n.split(',').slice(0, 3).map((v) => (+v).toString(16).padStart(2, '0')).join(''); });
await app('sp', 'http://127.0.0.1:7420/', () => !!window.__sp?.library?.index, () => { const i = document.createElement('input'); i.type = 'color'; i.value = '#ff0000'; i.style.cssText = 'position:fixed;left:400px;top:60px;z-index:9'; window.__in = i; window.__n = 0; i.addEventListener('change', () => window.__n++); document.body.append(i); i.click(); }, () => window.__in.value);
console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); await b.close(); process.exit(bad ? 1 : 0);
