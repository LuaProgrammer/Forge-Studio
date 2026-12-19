// Dec 19 batch: grids stay out of undo; every artboard can be deleted (VectorForge); MotionForge keys (Ctrl+D, Ctrl+K, K, arrows move the
// playhead with nothing selected); a dropdown keeps focus when it rebuilds the interface.
// Servers: 4198 VectorForge, 4199 MotionForge (vite preview).   CHROME=/path/to/chrome node tests/e2e-session.mjs [vf mf]
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, ok ? '' : x); };
const only = process.argv.slice(2), run = (t) => !only.length || only.includes(t);
const b = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });

if (run('vf')) {
  const p = await b.newPage(), errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.setViewport({ width: 1400, height: 900 });
  await p.goto('http://localhost:4198/'); await p.evaluate(() => localStorage.clear()); await p.goto('http://localhost:4198/');
  for (let i = 0; i < 60 && !(await p.evaluate(() => !!window.vectorforge?.docs).catch(() => false)); i++) await wait(500);
  await wait(1500);
  await p.evaluate(() => { const v = window.vectorforge; v.docs.open(v.blankDoc()); }); await wait(600);
  const r = await p.evaluate(async () => {
    const v = window.vectorforge, A = await window.vfDev.artboards(), s = v.store, out = {};
    out.start = A.allArtboards(s.doc).length;
    A.addArtboard(s, { x: 1000, y: 0, width: 300, height: 200 }); out.two = A.allArtboards(s.doc).length;
    A.deleteArtboard(s, A.PAGE); out.afterPage = A.allArtboards(s.doc).length;
    const last = A.allArtboards(s.doc)[0]; A.deleteArtboard(s, last.id); out.none = A.allArtboards(s.doc).length; out.noPage = !!s.doc.noPage;
    A.addArtboard(s, { x: 5, y: 5, width: 100, height: 80 }); out.again = A.allArtboards(s.doc).length; out.noPageAfter = !!s.doc.noPage;
    return out;
  });
  check('vf: delete every artboard, then make one again', r.start === 1 && r.two === 2 && r.afterPage === 1 && r.none === 0 && r.noPage && r.again === 1 && !r.noPageAfter, JSON.stringify(r));
  const g = await p.evaluate(async () => {
    const v = window.vectorforge, x = v.ext, s = v.store, before = JSON.stringify(s.doc.grid ?? null);
    x.create('rect', { x: 10, y: 10, width: 50, height: 50 }); x.commit('Draw');
    s.doc.grid = { ...(s.doc.grid ?? {}), above: true };
    x.create('rect', { x: 80, y: 10, width: 50, height: 50 }); x.commit('Draw 2');
    v.history?.undo?.() ?? s.undo?.();
    return { before, above: s.doc.grid?.above };
  });
  check('vf: undo leaves the grid settings alone', g.above === true, JSON.stringify(g));
  check('vf: no page errors', !errs.length, errs.join('\n'));
  await p.close();
}

if (run('mf')) {
  const p = await b.newPage(), errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.setViewport({ width: 1400, height: 900 });
  await p.goto('http://localhost:4199/'); await p.evaluate(() => localStorage.clear()); await p.goto('http://localhost:4199/');
  for (let i = 0; i < 60 && !(await p.evaluate(() => !!window.MF?.Docs).catch(() => false)); i++) await wait(500);
  await wait(1500);
  await p.evaluate(async () => { await window.MF.loadDemo('star'); }); await wait(800);
  // keys: with nothing selected the arrows move the playhead
  await p.evaluate(() => { const MF = window.MF; MF.runCmd?.('select.none'); document.activeElement?.blur?.(); });
  const t0 = await p.evaluate(() => window.MF.S.t);
  await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowRight'); await wait(200);
  const t1 = await p.evaluate(() => window.MF.S.t);
  check('mf: arrows move the playhead with nothing selected', t1 > t0, `${t0} -> ${t1}`);
  // Ctrl+D only duplicates
  const n0 = await p.evaluate(() => { const MF = window.MF; MF.selectLayer(MF.P.layers[0].id); return MF.P.layers.length; });
  await p.keyboard.down('Control'); await p.keyboard.press('KeyD'); await p.keyboard.up('Control'); await wait(300);
  const n1 = await p.evaluate(() => window.MF.P.layers.length);
  check('mf: Ctrl+D duplicates once', n1 === n0 + 1, `${n0} -> ${n1}`);
  // grid is not part of undo
  const gr = await p.evaluate(() => { const MF = window.MF; MF.P.grid = { ...(MF.P.grid ?? {}), above: true, kind: 'dots' }; MF.Hist.commit('Something'); MF.Hist.undo(); return MF.P.grid?.above; });
  check('mf: undo leaves the grid alone', gr === true, String(gr));
  // a dropdown that rebuilds the interface keeps the keyboard focus (Canvas settings, kind of grid)
  await p.evaluate(() => window.MF.runCmd('comp.settings')); await wait(800);
  const sel = '.dd[title="The kind of grid"] input', act = () => p.evaluate(() => document.activeElement?.closest('.dd')?.title ?? null);
  await p.focus(sel); let kept = true;
  for (let k = 0; k < 3; k++) { await p.keyboard.press('ArrowDown'); await wait(150); await p.keyboard.press('Enter'); await wait(500); kept = kept && (await act()) === 'The kind of grid'; }
  check('mf: a dropdown keeps focus after it changes the settings around it', kept);
  check('mf: no page errors', !errs.length, errs.join('\n'));
  await p.close();
}
await b.close();
console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
