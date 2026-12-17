// SurfacePaint's one Properties panel: its sections follow what was picked last, decals that share a layer are rows in Layers,
// and a window arrangement from when there were two panels opens with one.
// Server on 7420 as for e2e-exchange.mjs.   CHROME=/path/to/chrome node tests/e2e-properties.mjs     SHOTS=/some/folder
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
// an arrangement of 0.14 and before: both panels in the right column, one of them floating in a second one, and only as icons in a third
const g = (tabs, height) => ({ tabs, active: tabs[0], height }), old = (o) => ({ left: { width: 300, groups: [g(['shelf'], 50)] }, right: { width: 340, groups: [] }, strip: [], open: [], floats: [], ...o });
await p.evaluateOnNewDocument((f) => { if (!localStorage.getItem('e2e.props')) { localStorage.setItem('e2e.props', '1'); localStorage.setItem('sp.frame', f); } }, JSON.stringify({ main: { current: 'Both', custom: ['Both', 'Apart', 'Icons'], layouts: {
  Both: old({ right: { width: 340, groups: [g(['layers', 'texset'], 30), g(['layerprops'], 25), g(['properties'], 45)] } }),
  Apart: old({ right: { width: 340, groups: [g(['layers', 'layerprops'], 60)] }, floats: [{ tabs: ['properties'], active: 'properties', x: 500, y: 300, w: 320, h: 400 }] }),
  Icons: old({ right: { width: 340, groups: [g(['layers'], 60), g(['layerprops'], 40)] }, strip: ['properties', 'history'] }) } } }));
await load();
await p.evaluate(async () => { await __sp.MeshIO.openMeshFile(new File(['v -1 -1 0\nv 1 -1 0\nv 1 1 0\nv -1 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nf 1/1 2/2 3/3 4/4'], 'Square.obj'), { res: 512 }); }); await wait(3500); await p.keyboard.press('F3'); await wait(500);
const frame = () => p.evaluate(() => { const l = __sp.Dock.host.layout, all = [l.left, ...(l.leftCols || []), l.right, ...(l.rightCols || []), l.bottom].filter(Boolean).flatMap((c) => c.groups.map((q) => q.tabs.join('+') + ':' + q.height)); return { docks: all.join(' / '), floats: l.floats.map((f) => f.tabs.join('+')).join(), strip: l.strip.join(), shown: [...document.querySelectorAll('.dock-tab')].filter((x) => /^Properties/.test(x.textContent.trim())).length }; });
let f = await frame(); check('an old arrangement with both panels has one, with the room of two', f.docks.endsWith('layers+texset:30 / properties:70') && f.shown === 1, JSON.stringify(f));
await p.evaluate(() => __sp.Dock.applyWorkspace('Apart')); await wait(500); f = await frame(); check('a floating one stays where it floats', f.docks.endsWith('layers:60') && f.floats === 'properties', JSON.stringify(f));
await p.evaluate(() => __sp.Dock.applyWorkspace('Icons')); await wait(500); f = await frame(); check('a docked one is kept rather than an icon', f.docks.endsWith('layers:60 / properties:40') && f.strip === 'history', JSON.stringify(f));
for (const n of ['Substance default', 'Substance classic', 'Properties on the left', 'Compact', 'Big viewport']) { await p.evaluate((n) => __sp.Dock.applyWorkspace(n), n); await wait(300); const s = JSON.stringify(await frame()); check(`${n} has one`, (s.match(/properties/g) || []).length === 1 && !s.includes('layerprops')); }
await p.evaluate(() => __sp.Dock.applyWorkspace('Substance default')); await wait(500);

const now = () => p.evaluate(() => ({ head: [...document.querySelectorAll('.prop-head b, .prop-head button')].map((x) => x.textContent).join(' > '), kind: document.querySelector('.ph-kind')?.textContent ?? '', secs: [...document.querySelectorAll('.dock-body.props > .vsec')].map((x) => x.querySelector('.vsec-t').textContent), preview: !document.querySelector('.pv').hidden, target: __sp.S.target, hint: [...document.querySelectorAll('.toolprops .tp-hint')].map((x) => x.textContent).join() }));
const go = async (fn) => { if (fn) await p.evaluate(fn); await wait(700); return now(); }, shot = (n) => process.env.SHOTS && p.screenshot({ path: join(process.env.SHOTS, `props-${n}.png`) });
const BRUSH = ['Brush', 'Alpha', 'Screen stencil', 'Stroke recorder'], none = (s) => !s.secs.some((x) => BRUSH.includes(x)) && !s.preview, all = (s, ...n) => n.every((x) => s.secs.includes(x)), str = JSON.stringify;
let s = await go(() => { const S = __sp.S.sym; S.on = S.x = S.y = S.z = false; __sp.C.setTool('brush'); __sp.C.select(__sp.S.layers.find((l) => l.type === 'paint')); });
check('a paint layer: brush, material and the layer in one column', all(s, 'Brush', 'Alpha', 'Screen stencil', 'Material', 'Color adjustments', 'Layer effects', 'Layer UV transform') && s.preview && s.kind === 'Paint layer', str(s)); await shot('paint');
s = await go(() => __sp.C.setTool('path')); check('the path tool adds its options on top', s.secs[0] === 'Path' && all(s, 'Brush', 'Material'), str(s.secs));
s = await go(() => { __sp.C.setTool('brush'); __sp.C.select(__sp.S.layers.find((l) => l.type === 'fill')); });
check('a fill layer: no brush, alpha or stencil', none(s) && all(s, 'Texture / UV', 'Material', 'Color adjustments') && s.kind === 'Fill layer', str(s)); check('the tool bar says where paint goes', /goes into the mask/.test(s.hint), s.hint); await shot('fill');
const find = async (q) => { await p.evaluate((q) => { const i = document.querySelector('.psearch input[placeholder="Search properties"]'); i.value = q; i.dispatchEvent(new Event('input')); }, q); await wait(300); return p.evaluate(() => [...document.querySelectorAll('.dock-body.props > .vsec')].filter((x) => x.offsetParent).map((x) => x.querySelector('.vsec-t').textContent).join()); };
let r = [await find('brush'), await find('alpha'), await find('hardness'), await find('spacing')]; check('searching a fill for brush settings finds none', !r.some((x) => /Alpha|Brush|Stencil/.test(x)), str(r)); r = await find('layer offset'); check('its Layer UV transform is found by searching', r === 'Layer UV transform', r); await find('');
// the first stroke on a fill goes into its mask, and so does the selection
await p.mouse.move(700, 540); await p.mouse.down(); await p.mouse.move(760, 590, { steps: 5 }); await p.mouse.up(); s = await go();
check('painting on a fill turns to its mask', s.target === 'mask' && /Base material > Mask > Paint/.test(s.head) && all(s, 'Mask', 'Brush', 'Alpha') && s.preview && !s.hint, str(s)); await shot('mask');
check('the mask’s effect buttons are only in Layers', await p.evaluate(() => !document.querySelector('.props .fxgrid')));
s = await go(() => __sp.C.addEffect('generator', undefined, __sp.S.layers.find((l) => l.type === 'fill'))); check('a generator: its settings and no brush', none(s) && all(s, 'Generator', 'Effect'), str(s));
s = await go(() => [...document.querySelectorAll('.prop-head button')].find((x) => x.textContent === 'Base material').click()); check('a step of the path selects it', s.kind === 'Fill layer', str(s.head));
// a tool with settings of its own, and back
s = await go(() => __sp.C.setTool('sun')); check('Sun light shows its settings', s.secs.join() === 'Sun light', str(s)); s = await go(() => __sp.C.select(__sp.S.layers.find((l) => l.type === 'paint')));
check('a layer picked after it shows the layer', all(s, 'Color adjustments') && !all(s, 'Sun light') && none(s), str(s.secs)); s = await go(() => document.querySelector('.tool-link').click()); check('and its link goes back', s.secs.join() === 'Sun light');
s = await go(() => __sp.C.setTool('hide')); check('Hide parts too', none(s) && /Hide parts/.test(s.head), str(s));
// decals
s = await go(() => { __sp.C.setTool('decal'); Object.assign(__sp.DEC.def, { proj: 'planar', fx: undefined, src: { kind: 'text', text: undefined } }); __sp.bus.emit('decal-sel'); }); check('the decal tool: the next decal', s.head === 'Next decal' && all(s, 'Texture / UV', '3D Projection / Transform', 'Material', 'Finish') && none(s), str(s)); await shot('next');
await p.mouse.click(738, 560); await wait(2000); s = await go(); check('a placed decal: its sections, then its layer’s', s.kind === 'Decal layer' && ['Texture / UV', '3D Projection / Transform', 'Material', 'Finish', 'Color adjustments', 'Layer effects'].every((x, i) => s.secs[i] === x), str(s)); await shot('decal');
s = await go(() => __sp.C.setTool('brush')); check('with the brush in hand there is still no brush section', none(s) && s.kind === 'Decal layer' && /paint layer on the decal/.test(s.hint), str(s));
const rows = () => p.evaluate(() => [...document.querySelectorAll('.drow')].map((x) => x.querySelector('.ename').textContent + (x.classList.contains('on') ? '*' : '')).join()); check('a decal’s own layer needs no row for it', await rows() === '', await rows());
// two of them on one paint layer
s = await go(() => { const P = __sp.S.layers.find((l) => l.type === 'paint' && !l.decalLayer), D = __sp.S.layers.find((l) => l.decalLayer); __sp.C.duplicateLayer(D); for (const l of __sp.S.layers.filter((l) => l.decalLayer)) { l.decals[0].name = l === D ? 'One' : 'Two'; __sp.DecDbg.move(l.decals[0], P); } __sp.C.select(P); __sp.bus.emit('layers'); });
const two = await p.evaluate(() => __sp.S.layers.filter((l) => l.decals?.length).map((l) => [!!l.decalLayer, l.decals.length])), many = two.reduce((n, [own, k]) => n + (own && k === 1 ? 0 : k), 0);
check('decals that share a layer each have a row', (await rows()).split(',').filter(Boolean).length === many && many > 0, `${await rows()} ${str(two)}`);
const spot = () => p.evaluate(() => { const e = document.querySelector('.drow'); e.scrollIntoView({ block: 'center' }); const q = e.querySelector('.ename').getBoundingClientRect(); return [q.x + 10, q.y + q.height / 2]; }); await p.mouse.click(...await spot()); s = await go();
check('a click on one selects it', /\*/.test(await rows()) && s.kind === 'Decal' && await p.evaluate(() => __sp.S.tool === 'decal' && !!__sp.DEC.sel), `${await rows()} ${str(s)}`); await shot('rows');
await p.mouse.click(...await spot(), { button: 'right' }); await wait(300); const menu = await p.evaluate(() => [...document.querySelectorAll('.menu button')].map((x) => x.textContent).join('|')); check('its menu has what the list had', ['Hide', 'Move to layer', 'Bake into the layer', 'Copy for VectorForge', 'Delete'].every((x) => menu.includes(x)), menu); await p.keyboard.press('Escape');
// a narrow column and a low row: nothing sticks out sideways
for (const [name, side, size] of [['narrow', 'right', 220], ['low', 'bottom', 170]]) {
  await p.evaluate((side, size) => { const l = JSON.parse(JSON.stringify(__sp.Dock.host.layout)); for (const c of [l.left, l.right, l.bottom]) if (c) c.groups = c.groups.filter((q) => !q.tabs.includes('properties')); const c = { width: size, groups: [{ tabs: ['properties'], active: 'properties', height: 50 }] }; if (side === 'right') l.right = c; else l.bottom = c; __sp.Dock.host.set(l); }, side, size); await wait(500);
  const out = {}; for (const [k, fn] of Object.entries({ paint: () => { __sp.C.setTool('brush'); __sp.C.select(__sp.S.layers.find((l) => l.type === 'paint' && !l.decalLayer)); }, fill: () => __sp.C.select(__sp.S.layers.find((l) => l.type === 'fill')), mask: () => { const L = __sp.S.layers.find((l) => l.type === 'fill'); __sp.C.select(L, 'mask', L.mask.effects[0].id); }, next: () => { __sp.C.setTool('decal'); __sp.DEC.sel = null; __sp.bus.emit('decal-sel'); } })) { await go(fn); out[k] = await p.evaluate(() => { const b = document.querySelector('.dock-body.props'), w = b.getBoundingClientRect(); return w.height < 20 || b.scrollWidth > b.clientWidth + 1 ? `${b.scrollWidth} in ${b.clientWidth}, ${Math.round(w.height)} high` : ''; }); await shot(`${name}-${k}`); }
  check(`every section fits a ${name} place`, Object.values(out).every((x) => !x), str(out)); await p.evaluate(() => __sp.Dock.resetWorkspace()); await wait(300);
}
check('no errors', !errs.length, errs.join('\n')); await b.close(); console.log(bad ? bad + ' failed' : 'All passed'); process.exit(bad ? 1 : 0);
