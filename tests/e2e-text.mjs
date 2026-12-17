// The rich text box in all three apps, with a real mouse and keyboard. Servers as for e2e-exchange.mjs (4198 VectorForge,
// 4199 MotionForge, 7420 SurfacePaint).   CHROME=/path/to/chrome node tests/e2e-text.mjs [vf mf sp]     SHOTS=/some/folder
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, protocolTimeout: 300000, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const want = process.argv.slice(2), run = (n) => !want.length || want.includes(n), wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, x); };

/** `read` gives { text, runs, bold } as the app keeps them. */
async function app(tag, url, ready, open, read) {
  if (!run(tag)) return;
  const p = await b.newPage(); await p.setViewport({ width: 1500, height: 950 });
  const errs = []; p.on('pageerror', (e) => errs.push((e.stack || e.message).slice(0, 400)));
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 90 && !await p.evaluate(ready); i++) { await p.evaluate(() => [...document.querySelectorAll('.modal-back button')].find((x) => x.textContent.trim() === 'Discard it')?.click()); await wait(1000); }
  await wait(tag === 'vf' ? 4000 : 1500); await p.evaluate(open); await wait(2500);
  const shot = async (n) => { if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `text-${tag}-${n}.png`) }); };
  const slow = tag === 'sp' ? 700 : 250, now = () => p.evaluate(read);
  const click = async (sel, i = 0) => { const r = await p.evaluate((sel, i) => { const e = [...document.querySelectorAll(sel)].filter((x) => x.getClientRects().length).at(i); e?.scrollIntoView({ block: 'nearest' }); const q = e?.getBoundingClientRect(); return q ? [q.x + Math.min(q.width / 2, 60), q.y + q.height / 2] : null; }, sel, i); if (!r) return false; await p.mouse.click(...r); await wait(slow); return true; };
  const key = async (k, ...mods) => { for (const m of mods) await p.keyboard.down(m); await p.keyboard.press(k); for (const m of mods.reverse()) await p.keyboard.up(m); await wait(60); };
  const runs = (v) => JSON.stringify((v.runs ?? []).map((r) => [r.s, r.e, r.bold, r.italic, r.under]));
  check(`${tag}: the text box and its three buttons`, await p.evaluate(() => [...document.querySelectorAll('.rt-edit')].some((x) => x.getClientRects().length)) && await p.evaluate(() => ['Bold', 'Italic', 'Underline'].every((t) => [...document.querySelectorAll(`button[title^="${t}"]`)].some((x) => x.getClientRects().length))));
  await shot('box');
  check(`${tag}: a click into it`, await click('.rt-edit'));
  await key('a', 'Control'); await p.keyboard.type('Forge on'); await key('Enter'); await p.keyboard.type('two lines'); await wait(slow);
  let v = await now(); check(`${tag}: typing, with a new line`, v.text === 'Forge on\ntwo lines', JSON.stringify(v));
  await key('Home', 'Control'); for (let i = 0; i < 5; i++) await key('ArrowRight', 'Shift'); await wait(slow);
  await key('b', 'Control'); await wait(slow); v = await now(); const bold = !v.bold;
  check(`${tag}: Ctrl+B changes only the picked letters`, runs(v) === JSON.stringify([[0, 5, bold, null, null]]), runs(v));
  await click('button[title^="Italic"]', -1); v = await now();
  check(`${tag}: the Italic button keeps them picked`, runs(v) === JSON.stringify([[0, 5, bold, true, null]]), runs(v)); await shot('styled');
  await key('End', 'Control'); await p.keyboard.type('!'); await wait(slow); v = await now();
  check(`${tag}: typing at the end leaves the styles`, v.text.endsWith('lines!') && runs(v) === JSON.stringify([[0, 5, bold, true, null]]), JSON.stringify(v));
  await click('button[title^="Underline"]', -1); v = await now(); const len = v.text.length;
  check(`${tag}: with nothing picked, Underline takes the whole text`, (v.runs ?? []).every((r) => r.under) && (v.runs ?? []).reduce((n, r) => n + r.e - r.s, 0) === len, runs(v));
  await p.evaluate(() => { const d = new DataTransfer(); d.setData('text/plain', ' <b>x</b>'); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }); await wait(slow);
  v = await now(); check(`${tag}: a paste is plain text, where the caret was`, v.text.endsWith('lines! <b>x</b>'), v.text);
  await shot('end'); check(`${tag}: no errors`, !errs.length, errs.join('\n')); await p.close();
}
const doc = JSON.parse(readFileSync(join(root, 'apps/MotionForge/tests/fixtures/sample.vforge'), 'utf8'));
await app('vf', 'http://localhost:4198/', () => !!window.vectorforge, `(() => { const a = window.vectorforge; a.docs.switchTo(a.docs.index); a.store.load(${JSON.stringify(doc)}); a.store.setSelection([Object.values(a.store.doc.nodes).find((n) => n.type === 'text' && !n.runs && !n.onPath).id]); })()`,
  () => { const a = window.vectorforge, t = a.store.get(a.store.selection[0]); return { text: t.text, runs: t.runs, bold: t.fontWeight >= 600 }; });
await app('mf', 'http://localhost:4199/', () => !!window.MF?.runCmd, () => { MF.loadDemo('type'); setTimeout(() => { const L = MF.P.layers.find((l) => l.type === 'text'); delete L.runs; MF.setMode('animate'); MF.panels.open('properties', true); MF.selectLayer(L.id); MF.UI.refreshAll(); }, 500); },
  () => { const t = MF.P.layers.find((l) => l.type === 'text'); return { text: t.text, runs: t.runs, bold: (t.weight || 700) >= 600 }; });
await app('sp', 'http://127.0.0.1:7420/', () => !!window.__sp?.library?.index, async () => {
  const f = await (await fetch('/lib/Presets/Sample%20Projects/Suzanne.sfp')).blob(); await __sp.Proj.openProjectBlob(f, null); await new Promise((r) => setTimeout(r, 4000));
  __sp.Dock.applyWorkspace('Substance default'); __sp.C.setTool('decal'); __sp.Dock.showPanel('toolprops');
  setTimeout(() => [...document.querySelectorAll('button')].find((x) => x.getClientRects().length && x.textContent.trim() === 'Text')?.click(), 900);
}, () => { const s = (__sp.DEC.sel ? __sp.DEC.sel.src : __sp.DEC.def.src).text; return { text: s.text, runs: s.runs, bold: s.bold }; });
console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); await b.close(); process.exit(bad ? 1 : 0);
