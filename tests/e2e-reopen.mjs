// SurfacePaint: a project opened again shows every decal of every texture set, and vector (SVG) and text decals are as sharp as the texture can be.
// Server on 7420 as for e2e-exchange.mjs.   CHROME=/path/to/chrome node tests/e2e-reopen.mjs     SHOTS=/some/folder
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
// three texture sets, each a square with UVs of its own
await p.evaluate(async () => {
  const o = []; let n = 0;
  ['Left', 'Middle', 'Right'].forEach((m, k) => { const x = (k - 1) * 2.2; o.push('usemtl ' + m, `v ${x - 1} -1 0`, `v ${x + 1} -1 0`, `v ${x + 1} 1 0`, `v ${x - 1} 1 0`, 'vt 0 0', 'vt 1 0', 'vt 1 1', 'vt 0 1', 'f ' + [1, 2, 3, 4].map((i) => `${n + i}/${n + i}`).join(' ')); n += 4; });
  await __sp.MeshIO.openMeshFile(new File([o.join('\n')], 'Three.obj'), { res: 512 });
});
await wait(4000); await p.keyboard.press('F3'); await wait(500);
const ART = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1600"><g transform="translate(700 700)"><circle cx="100" cy="100" r="96" fill="#f2b01e"/><circle cx="100" cy="100" r="84" fill="none" stroke="#7a1010" stroke-width="3"/><path d="M30 140 L170 140 M40 146 L160 146 M50 152 L150 152 M50 60 L70 110 L90 60 M100 60 V110 H130 M140 110 V60 H165 M140 85 H160" fill="none" stroke="#7a1010" stroke-width="5"/></g></svg>`;
const sets = await p.evaluate(() => __sp.TS.sets.length); check('three texture sets', sets === 3, String(sets));
// a first decal from the clipboard's drawing: the empty page around it is left out
await p.evaluate(async (art) => { const S = __sp.S.sym; S.on = S.x = S.y = S.z = false; __sp.C.setTool('decal'); __sp.DEC.def.proj = 'planar'; await __sp.C.pasteAny(art); }, ART); await wait(1500);
const view = await p.evaluate(() => /viewBox="([^"]+)"/.exec(__sp.DEC.def.src.svg?.text || '')?.[1]); check('a pasted drawing loses its empty page', !!view && Math.abs(+view.split(' ')[2] - 194) < 8, view);
for (const [x, y] of [[736, 560], [736, 530], [736, 500], [736, 600]]) { if (await p.evaluate(() => !!__sp.DEC.sel)) break; await p.mouse.move(x, y); await wait(200); await p.mouse.click(x, y); await wait(1500); }
check('and is placed', await p.evaluate(() => !!__sp.DEC.sel));
// the same in every set, with a picture and a text beside it
await p.evaluate(async () => {
  const c = document.createElement('canvas'); c.width = c.height = 900; const g = c.getContext('2d'), im = g.createImageData(900, 900); for (let i = 0; i < im.data.length; i++) im.data[i] = i % 4 === 3 ? 255 : (Math.sin(i) * 1e4) & 255; g.putImageData(im, 0, 0); const url = c.toDataURL();
  const d0 = __sp.DEC.sel, kinds = [{ ...d0.src }, { kind: 'image', url, name: 'Noise' }, { kind: 'text', text: undefined }];
  __sp.DEC.sel = null; const was = __sp.S.layers.find((l) => l.decals?.includes(d0)); __sp.C.deleteLayer(was); let id = 90000;
  for (let i = 0; i < 3; i++) {
    __sp.Sets.switchSet(i);
    for (let k = 0; k < 3; k++) { __sp.C.addPaintLayer(); const L = __sp.S.layers.find((l) => l.id === __sp.S.active); L.name = 'D' + k; L.decalLayer = true;
      L.decals = [{ ...d0, id: ++id, name: L.name, src: { ...kinds[k] }, c: d0.c.clone().set((i - 1) * 2.2, (k - 1) * 0.62, 0), n: d0.n.clone().set(0, 0, 1), t: d0.t.clone().set(1, 0, 0), w: 0.5, h: 0.5, _wrap: undefined }]; }
  }
  __sp.Sets.switchSet(0);
});
const z = await p.evaluate(async () => { const a = new Uint8Array(await (await __sp.Proj.buildProjectZip()).arrayBuffer()); let s = ''; for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode(...a.subarray(i, i + 32768)); __sp.S.dirty = false; return btoa(s); });
const count = () => p.evaluate(() => __sp.TS.sets.map((t, i) => (i === __sp.TS.cur ? __sp.S.layers : t.layers).filter((L) => L.decals?.length).map((L) => { const c = L.prt?.color; if (!c) return 0; const px = __sp.readRT(c); let n = 0; for (let k = 3; k < px.length; k += 4) if (px[k] > 128) n++; return n; })));
for (let t = 0; t < 2; t++) {
  await load(); await p.evaluate(async (z) => { const a = Uint8Array.from(atob(z), (c) => c.charCodeAt(0)); await __sp.Proj.openProjectBlob(new Blob([a]), 'Again'); }, z); await wait(2500);
  const n = await count(); check(`opened again (${t + 1}): every decal of every set is there`, n.length === 3 && n.every((s) => s.length === 3 && s.every((v) => v > 300)), JSON.stringify(n));
}
if (process.env.SHOTS) { await p.keyboard.press('F3'); await wait(500); await p.screenshot({ path: join(process.env.SHOTS, 'reopen.png') }); }
// sharpness: the texels against the same drawing made at exactly that size (1 = just as sharp)
const sharp = (w) => p.evaluate(async (w) => {
  const L = __sp.S.layers.find((l) => l.decals?.[0]?.src.svg), d = L.decals[0]; d.c.set(-2.2, 0, 0); d.w = w; __sp.Paths.schedulePaths(L); await new Promise((r) => setTimeout(r, 4000));
  const rt = L.prt.color, R = rt.width, px = __sp.readRT(rt), n = Math.round(R * w / 2), x0 = (R - n) >> 1;
  const e = document.createElement('canvas'); e.width = e.height = n; const g = e.getContext('2d'), img = new Image(); img.src = 'data:image/svg+xml,' + encodeURIComponent(d.src.svg.text.replace('<svg', `<svg width="${n}" height="${n}"`)); await img.decode(); g.drawImage(img, 0, 0, n, n);
  const I = g.getImageData(0, 0, n, n).data; let a = 0, b = 0;
  for (let y = 0; y < n; y++) for (let x = 1; x < n; x++) { const i = (y * n + x) * 4, j = ((R - 1 - (y + x0)) * R + x + x0) * 4; if (I[i + 3] < 250 || I[i - 1] < 250) continue; a += (px[j + 1] - px[j - 3]) ** 2; b += (I[i + 1] - I[i - 3]) ** 2; }
  return +(a / b).toFixed(3);
}, w);
await p.evaluate(() => __sp.Sets.switchSet(0)); await wait(500);
for (const w of [0.3, 1.8]) { const s = await sharp(w); check(`a drawing ${w === 0.3 ? 'small' : 'scaled up'} is as sharp as its texels`, s > 0.8 && s < 1.15, String(s)); }
check('no errors', !errs.length, errs.join('\n')); await b.close(); console.log(bad ? bad + ' failed' : 'All passed'); process.exit(bad ? 1 : 0);
