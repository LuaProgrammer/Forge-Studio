// SurfacePaint: 3D fills turned (every 3D mode) and moved (Cylindrical, Spherical), by numbers and with the gizmo; nothing changes at the defaults.
// Server on 7420 as for e2e-exchange.mjs.   CHROME=/path/to/chrome node tests/e2e-fill3d.mjs     SHOTS=/some/folder
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, protocolTimeout: 300000, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-proxy-server'] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, x); };
const p = await b.newPage(), errs = []; p.on('pageerror', (e) => errs.push((e.stack || e.message).slice(0, 400))); await p.setViewport({ width: 1500, height: 1080 });
const load = async () => {
  await p.goto('http://127.0.0.1:7420/', { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 90 && !await p.evaluate(() => !!window.__sp?.library?.index); i++) { await p.evaluate(() => [...document.querySelectorAll('.modal-back button')].find((x) => /Discard/.test(x.textContent))?.click()); await wait(1000); }
};
await load();
// a cube, each face with UVs of its own
await p.evaluate(async () => { const v = [], t = [], f = []; const F = [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]]; const P = [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1], [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1]];
  for (const q of P) v.push('v ' + q.join(' ')); F.forEach((q, k) => { const x = (k % 3) / 3, y = Math.floor(k / 3) / 2; [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([a, c]) => t.push(`vt ${x + (a / 3) * 0.98} ${y + (c / 2) * 0.98}`)); f.push('f ' + q.map((vi, j) => `${vi + 1}/${k * 4 + j + 1}`).join(' ')); });
  await __sp.MeshIO.openMeshFile(new File([[...v, ...t, ...f].join('\n')], 'Cube.obj'), { res: 256 }); });
await wait(3500); await p.keyboard.press('F3'); await wait(400);
await p.evaluate(async () => { __sp.C.addFillLayer(null); await new Promise((r) => setTimeout(r, 800)); const L = __sp.S.layers.find((l) => l.id === __sp.S.active); L.name = 'T3D';
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { g.fillStyle = `hsl(${x * 40 + y * 9},70%,${30 + ((x + y) % 2) * 35}%)`; g.fillRect(x * 32, y * 32, 32, 32); }
  L.fill.ch.color.img = { url: c.toDataURL(), name: 'Checks' }; L.fill.ch.color.useMap = true; L.fill.projection = 'planar'; __sp.C.select(L); __sp.bus.emit('layers'); __sp.bus.emit('layer-props'); });
await wait(2500);
const hash = (rot, pos, mode) => p.evaluate(async ({ rot, pos, mode }) => { const L = __sp.S.layers.find((l) => l.name === 'T3D'); L.fill.projection = mode; if (rot) L.fill.projRot = rot; else delete L.fill.projRot; if (pos) L.fill.projPos = pos; else delete L.fill.projPos;
  L.fillDirty = true; __sp.markAll?.(); __sp.bus.emit('layers'); await new Promise((r) => setTimeout(r, 1500)); const a = __sp.readRT(L.fillRT.color); let h = 0; for (let i = 0; i < a.length; i++) h = (h * 31 + a[i]) >>> 0; return h; }, { rot, pos, mode });
for (const mode of ['tri', 'planar']) { const a = await hash(null, null, mode), b = await hash([0, 0, 360], null, mode), c = await hash([0, 0, 30], null, mode); check(`${mode}: a full turn is the same as none, and 30° is not`, a === b && a !== c, `${a} ${b} ${c}`); }
for (const mode of ['spherical', 'cylindrical']) { const a = await hash(null, null, mode), z = await hash([0, 0, 0], [0, 0, 0], mode), m = await hash(null, [0.2, 0, 0], mode), r = await hash([0, 0, 30], null, mode); check(`${mode}: zeros look like none; moving and turning both change it`, a === z && a !== m && a !== r && m !== r, `${a} ${z} ${m} ${r}`); }
await p.evaluate(() => __sp.bus.emit('layer-props')); await wait(600);
// the rows: Position only for Cylindrical and Spherical
const rows = () => p.evaluate(() => [...document.querySelectorAll('.dock-body.props .numrow .sl-t')].map((x) => x.textContent).join(','));
await hash(null, null, 'planar'); await p.evaluate(() => __sp.bus.emit('layer-props')); await wait(500); check('Planar has Rotation, not Position', await rows() === 'Rotation', await rows());
await hash(null, null, 'cylindrical'); await p.evaluate(() => __sp.bus.emit('layer-props')); await wait(500); check('Cylindrical has Position and Rotation', await rows() === 'Position,Rotation', await rows());
// typing a number
const box = await p.evaluate(() => { const r = [...document.querySelectorAll('.dock-body.props .numrow')].find((x) => x.querySelector('.sl-t').textContent === 'Rotation'); r.scrollIntoView({ block: 'center' }); const i = r.querySelectorAll('input')[1]; const q = i.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; });
await p.mouse.click(...box, { clickCount: 3 }); await p.keyboard.type('45'); await p.keyboard.press('Enter'); await wait(800);
check('typing Rotation Y turns it', await p.evaluate(() => JSON.stringify(__sp.S.layers.find((l) => l.name === 'T3D').fill.projRot)) === '[0,45,0]');
await p.keyboard.down('Control'); await p.keyboard.press('KeyZ'); await p.keyboard.up('Control'); await wait(600);
check('Ctrl+Z takes the typed turn back', await p.evaluate(() => !(__sp.S.layers.find((l) => l.name === 'T3D').fill.projRot || []).some((v) => v)));
// the gizmo: a ring found by the mouse, dragged
let at = null; for (let rr = 60; rr < 320 && !at; rr += 6) for (let a = 0; a < 6.28 && !at; a += 0.2) { const x = 750 + Math.cos(a) * rr, y = 520 + Math.sin(a) * rr; await p.mouse.move(x, y); if (await p.evaluate(() => document.querySelector('canvas').style.cursor === 'pointer')) at = [x, y]; }
check('the gizmo is on the model', !!at);
if (at) { await p.mouse.down(); await p.mouse.move(at[0] + 60, at[1] + 50, { steps: 10 }); await p.mouse.up(); await wait(1200); }
const rot = await p.evaluate(() => __sp.S.layers.find((l) => l.name === 'T3D').fill.projRot); check('dragging a ring turns the projection', !!rot && rot.some((v) => Math.abs(v) > 5), JSON.stringify(rot));
if (process.env.SHOTS) { await p.screenshot({ path: join(process.env.SHOTS, 'fill3d-gizmo.png') }); }
await p.keyboard.down('Control'); await p.keyboard.press('KeyZ'); await p.keyboard.up('Control'); await wait(800);
check('one Ctrl+Z takes the whole drag back', await p.evaluate(() => !(__sp.S.layers.find((l) => l.name === 'T3D').fill.projRot || []).some((v) => v)));
const sw = await p.evaluate(() => { const r = [...document.querySelectorAll('.dock-body.props label.tg')].find((x) => /Gizmo in the 3D view/.test(x.textContent)); if (!r) return null; r.scrollIntoView({ block: 'center' }); const q = r.getBoundingClientRect(); return [q.x + 12, q.y + q.height / 2]; });
if (sw) { await p.mouse.click(...sw); await wait(500); }
if (at) { await p.mouse.move(at[0] + 3, at[1] + 3); await p.mouse.move(at[0], at[1]); }
const hid = await p.evaluate(() => [document.querySelector('canvas').style.cursor, [...document.querySelectorAll('.dock-body.props label.tg')].find((x) => /Gizmo in/.test(x.textContent))?.querySelector('input').checked]);
check('the gizmo can be hidden by its switch', !!sw && hid[0] !== 'pointer' && hid[1] === false, JSON.stringify(hid));
// saved and opened again
await hash([10, 20, 30], [0.1, 0.2, 0], 'spherical'); const before = await hash([10, 20, 30], [0.1, 0.2, 0], 'spherical');
const z = await p.evaluate(async () => { const a = new Uint8Array(await (await __sp.Proj.buildProjectZip()).arrayBuffer()); let s = ''; for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode(...a.subarray(i, i + 32768)); __sp.S.dirty = false; return btoa(s); });
await load(); await p.evaluate(async (z) => { const a = Uint8Array.from(atob(z), (c) => c.charCodeAt(0)); await __sp.Proj.openProjectBlob(new Blob([a]), 'Again'); }, z); await wait(3000);
const after = await p.evaluate(async () => { const L = __sp.S.layers.find((l) => l.name === 'T3D'); await new Promise((r) => setTimeout(r, 1500)); const a = __sp.readRT(L.fillRT.color); let h = 0; for (let i = 0; i < a.length; i++) h = (h * 31 + a[i]) >>> 0; return [JSON.stringify([L.fill.projRot, L.fill.projPos]), h]; });
check('saved and opened again, it is turned and moved the same', after[0] === '[[10,20,30],[0.1,0.2,0]]' && after[1] === before, `${after} ${before}`);
check('no errors', !errs.length, errs.join('\n')); await b.close(); console.log(bad ? bad + ' failed' : 'All passed'); process.exit(bad ? 1 : 0);
