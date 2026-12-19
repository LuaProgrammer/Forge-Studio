// Close without saving keeps nothing of the changes: a document opened (here: marked saved), changed (its Recents copy is
// written while you work), then closed without saving reopens from Recents as it was before the changes. A document
// that was never kept before leaves Recents altogether. VectorForge and MotionForge (SurfacePaint reopens projects from
// their files only; its Don't save drops the recovery copy).
// Servers: 4198 VectorForge, 4199 MotionForge (vite preview).   CHROME=/path/to/chrome node tests/e2e-discard.mjs [vf mf]
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, ok ? '' : x); };
const only = process.argv.slice(2), run = (t) => !only.length || only.includes(t);
const b = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
/** Click the dialog's button with this text. */
const press = (p, text) => p.evaluate((t) => { const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent && x.textContent.trim() === t).at(-1); b?.click(); return !!b; }, text);

if (run('vf')) {
  const p = await b.newPage(), errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.setViewport({ width: 1400, height: 900 });
  await p.goto('http://localhost:4198/'); await p.evaluate(() => localStorage.clear());
  await p.goto('http://localhost:4198/');
  for (let i = 0; i < 60 && !(await p.evaluate(() => !!window.vectorforge?.docs).catch(() => false)); i++) await wait(500);
  await wait(1500);
  await p.evaluate(() => { const v = window.vectorforge; v.docs.open(v.blankDoc()); }); await wait(600);
  const uid = await p.evaluate(async () => {
    const v = window.vectorforge, x = v.ext;
    x.create('rect', { x: 10, y: 10, width: 50, height: 50, name: 'Kept' }); x.commit('Kept');
    v.docs.markClean(); await v.noteActiveRecent(); // as when it was saved
    x.create('rect', { x: 80, y: 10, width: 50, height: 50, name: 'Thrown away' }); x.commit('Thrown away');
    await v.noteActiveRecent(); // what happens every few seconds while you work
    return v.store.doc.uid;
  });
  const names = async () => p.evaluate(async (id) => { const d = await (await window.vfDev.recents()).loadRecent(id); return d ? Object.values(d.nodes).map((n) => n.name) : null; }, uid);
  check('vf: while working, Recents keeps the changed copy', (await names())?.includes('Thrown away'));
  await p.evaluate(() => window.vectorforge.docs.close()); await wait(400);
  check('vf: closing asks first', await press(p, 'Close without saving')); await wait(800);
  const after = await names();
  check('vf: Close without saving: Recents is back to the saved version', after?.includes('Kept') && !after.includes('Thrown away'), JSON.stringify(after));
  // Save changes and exit: closes, and Recents keeps the latest changes (the file is not written)
  await p.evaluate(() => { const v = window.vectorforge; v.docs.open(v.blankDoc()); }); await wait(600);
  const uid3 = await p.evaluate(async () => { const v = window.vectorforge, x = v.ext; x.create('rect', { x: 10, y: 10, width: 50, height: 50, name: 'Kept by exit' }); x.commit('Draw'); v.docs.markClean(); x.create('rect', { x: 90, y: 10, width: 50, height: 50, name: 'Latest' }); x.commit('Draw'); await v.noteActiveRecent(); return v.store.doc.uid; });
  await p.evaluate(() => window.vectorforge.docs.close()); await wait(400);
  { const got = await p.evaluate(() => [...document.querySelectorAll('button')].filter((x) => x.offsetParent).map((x) => x.textContent.trim()).filter(Boolean).slice(-8)); console.log(got); }
  check('vf: the dialog offers Save, Save changes and exit, Close without saving and Cancel', await p.evaluate(() => ['Save', 'Save changes and exit', 'Close without saving', 'Cancel'].every((t) => [...document.querySelectorAll('button')].some((x) => x.offsetParent && x.textContent.trim() === t))));
  await press(p, 'Save changes and exit'); await wait(1000);
  const kept = await p.evaluate(async (id) => { const d = await (await window.vfDev.recents()).loadRecent(id); return d ? Object.values(d.nodes).map((n) => n.name) : null; }, uid3);
  check('vf: Save changes and exit keeps the latest changes in Recents', kept?.includes('Latest'), JSON.stringify(kept));
  // never kept before: it leaves Recents
  await p.evaluate(() => { const v = window.vectorforge; v.docs.open(v.blankDoc()); }); await wait(600);
  const uid2 = await p.evaluate(async () => { const v = window.vectorforge, x = v.ext; x.create('rect', { x: 10, y: 10, width: 50, height: 50 }); x.commit('Draw'); await v.noteActiveRecent(); return v.store.doc.uid; });
  await p.evaluate(() => window.vectorforge.docs.close()); await wait(400); await press(p, 'Close without saving'); await wait(800);
  check('vf: a never-saved document closed without saving leaves Recents', await p.evaluate(async (id) => !(await window.vfDev.recents()).listRecents().some((r) => r.id === id), uid2));
  check('vf: no page errors', !errs.length, errs.join('\n'));
  await p.close();
}

if (run('mf')) {
  const p = await b.newPage(), errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.setViewport({ width: 1400, height: 900 });
  await p.goto('http://localhost:4199/'); await p.evaluate(() => localStorage.clear());
  await p.goto('http://localhost:4199/');
  for (let i = 0; i < 60 && !(await p.evaluate(() => !!window.MF?.Docs).catch(() => false)); i++) await wait(500);
  await wait(1500);
  const uid = await p.evaluate(async () => {
    const MF = window.MF; await MF.loadDemo('star');
    MF.Docs.markSaved('/demo/star.mfproj', 'star.mfproj'); await MF.noteActive();
    const L = MF.P.layers[0];
    MF.ext.edit('Rename', () => MF.ext.rename(L.id, 'Thrown away'));
    await MF.noteActive();
    return MF.Docs.cur().uid;
  });
  const layers = () => p.evaluate(async (id) => { const t = await (await window.MF.recents()).loadRecentCopy(id); return t ? JSON.parse(t).project.layers.map((l) => l.name) : null; }, uid);
  check('mf: while working, Recents keeps the changed copy', (await layers())?.includes('Thrown away'));
  const closing = p.evaluate(() => window.MF.Docs.close(window.MF.Docs.active)); await wait(400);
  check('mf: closing asks first', await press(p, 'Close without saving')); await closing; await wait(800);
  const after = await layers();
  check('mf: Close without saving: Recents is back to the saved version', after && !after.includes('Thrown away'), JSON.stringify(after));
  // Save changes and exit keeps the latest state in Recents
  const uid4 = await p.evaluate(async () => { const MF = window.MF; await MF.loadDemo('star'); MF.Docs.markSaved('/demo/star2.mfproj', 'star2.mfproj'); const L = MF.P.layers[0]; MF.ext.edit('Rename', () => MF.ext.rename(L.id, 'Latest')); await MF.noteActive(); return MF.Docs.cur().uid; });
  const closing2 = p.evaluate(() => window.MF.Docs.close(window.MF.Docs.active)); await wait(400);
  check('mf: the dialog offers all four choices', await p.evaluate(() => ['Save', 'Save changes and exit', 'Close without saving', 'Cancel'].every((t) => [...document.querySelectorAll('button')].some((x) => x.offsetParent && x.textContent.trim() === t))));
  await press(p, 'Save changes and exit'); await closing2; await wait(800);
  const kept2 = await p.evaluate(async (id) => { const t = await (await window.MF.recents()).loadRecentCopy(id); return t ? JSON.parse(t).project.layers.map((l) => l.name) : null; }, uid4);
  check('mf: Save changes and exit keeps the latest changes in Recents', kept2?.includes('Latest'), JSON.stringify(kept2));
  check('mf: no page errors', !errs.length, errs.join('\n'));
  await p.close();
}
await b.close();
console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
