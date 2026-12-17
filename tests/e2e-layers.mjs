// The layers lists of all three apps (VectorForge's Layers, MotionForge's Timeline, SurfacePaint's Layers): renaming, switches,
// arrows, color tags and the keys over the list, with a real mouse and keyboard. Dragging rows: e2e-drag.mjs. Servers as for
// e2e-exchange.mjs (4198 VectorForge, 4199 MotionForge, 7420 SurfacePaint).
//   CHROME=/path/to/chrome node tests/e2e-layers.mjs [vf mf sp]     SHOTS=/some/folder keeps pictures
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, protocolTimeout: 300000, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const want = process.argv.slice(2), run = (n) => !want.length || want.includes(n), wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, ok ? '' : x); };

/** `o`: row and name (selectors), read(id) → { name, visible, locked, selected }, caret (a selector in a row), lock, tag. */
async function app(tag, url, ready, open, o) {
  if (!run(tag)) return;
  const p = await b.newPage(); await p.setViewport(tag === 'sp' ? { width: 1000, height: 900 } : { width: 1500, height: 950 });
  const errs = []; p.on('pageerror', (e) => errs.push((e.stack || e.message).slice(0, 400)));
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 90 && !await p.evaluate(ready); i++) { await p.evaluate(() => [...document.querySelectorAll('.modal-back button')].find((x) => x.textContent.trim() === 'Discard it')?.click()); await wait(1000); }
  await wait(tag === 'vf' ? 4000 : 1500); await p.evaluate(open); await wait(2500);
  const slow = tag === 'sp' ? 900 : 300;
  const shot = async (n) => { if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `layers-${tag}-${n}.png`) }); };
  const ids = () => p.evaluate((s) => [...document.querySelectorAll(s)].filter((r) => r.getClientRects().length).map((r) => r.dataset.id), o.row);
  const read = (id) => p.evaluate(o.read, id);
  const at = (id, sel) => p.evaluate((s, id, sel) => { const r = [...document.querySelectorAll(s)].find((r) => r.dataset.id === id); r?.scrollIntoView({ block: 'nearest' }); const q = (sel ? r?.querySelector(sel) : r)?.getBoundingClientRect(); return q ? [q.x + Math.min(q.width / 2, 30), q.y + q.height / 2] : null; }, o.row, id, sel);
  const key = async (k, ...mods) => { for (const m of mods) await p.keyboard.down(m); await p.keyboard.press(k); for (const m of mods.reverse()) await p.keyboard.up(m); await wait(slow); };
  const click = async (id, sel) => { await p.mouse.click(...await at(id, sel)); await wait(slow); };
  const typing = () => p.evaluate(() => !!document.activeElement?.matches('input.rename'));
  let list = await ids(); check(`${tag}: rows`, list.length >= 3, list.length); await shot('rows');
  const [A, B] = o.pick ? await p.evaluate(o.pick) : list;

  // double-click, type, Enter
  await p.mouse.move(...await at(A, o.name)); await Promise.all([p.mouse.down(), p.mouse.up(), wait(120).then(() => Promise.all([p.mouse.down(), p.mouse.up()]))]); await wait(slow);
  check(`${tag}: a double-click on the name opens the box`, await typing()); await shot('rename');
  await p.keyboard.type('Renamed one'); await key('Enter'); await wait(slow);
  check(`${tag}: Enter keeps the new name`, (await read(A)).name === 'Renamed one', JSON.stringify(await read(A)));
  // F2, Esc, and Tab to the next row
  await click(A, o.name); await wait(500); await key('F2'); check(`${tag}: F2 over the list`, await typing());
  await p.keyboard.type('Never'); await key('Escape'); check(`${tag}: Esc keeps the old name`, (await read(A)).name === 'Renamed one');
  await wait(500); await key('F2'); await p.keyboard.type('First'); await key('Tab'); await wait(slow);
  list = await ids(); const next = list[list.indexOf(A) + 1];
  const on = await typing(); if (on) { await p.keyboard.type('Second'); await key('Enter'); }
  check(`${tag}: Tab goes on to the next row`, on && (await read(A)).name === 'First' && (await read(next)).name === 'Second', JSON.stringify([on, await read(A), await read(next)]));

  // the keys over the list
  await wait(500); await click(A, o.name); await wait(500); await key('ArrowDown');
  list = await ids(); const below = list[list.indexOf(A) + 1];
  check(`${tag}: arrow down picks the row below`, (await read(below)).selected && !(await read(A)).selected);
  await key('ArrowUp'); check(`${tag}: arrow up goes back`, (await read(A)).selected);
  await key('ArrowDown', 'Shift'); check(`${tag}: with Shift both stay picked`, (await read(A)).selected && (await read(below)).selected);
  await wait(500); await click(A, o.name); const was = await read(A); await p.mouse.move(...await at(A, o.name)); await wait(slow); // (the list may have moved up)
  await key('h'); check(`${tag}: H hides the row under the pointer`, (await read(A)).visible === !was.visible, JSON.stringify([await at(A, o.name), was])); await shot('hidden');
  await key('h'); check(`${tag}: and shows it again`, (await read(A)).visible === was.visible);
  if (o.lock) { await key('l'); check(`${tag}: L locks it`, (await read(A)).locked); await key('l'); check(`${tag}: and unlocks it`, !(await read(A)).locked); }
  await p.evaluate(o.select, B); await wait(slow); await p.mouse.move(...await at(B, o.name)); const before = (await ids()).indexOf(B);
  await key('PageUp'); const up = (await ids()).indexOf(B); await key('PageDown'); const back = (await ids()).indexOf(B);
  check(`${tag}: Page Up and Page Down move it`, up < before && back === before, `${before} ${up} ${back}`);

  // the switches and the arrow
  await click(A, o.eye); check(`${tag}: the eye`, (await read(A)).visible === !was.visible); await click(A, o.eye);
  if (o.lock) { await click(A, o.lock); check(`${tag}: the padlock`, (await read(A)).locked); await click(A, o.lock); }
  const G = await p.evaluate(o.group), n = (await ids()).length;
  await p.evaluate(() => document.querySelectorAll('.menu').forEach((m) => m.remove()));
  await click(G, o.caret); const shut = (await ids()).length; await click(G, o.caret); const again = (await ids()).length;
  check(`${tag}: the arrow closes and opens`, shut < n && again === n, `${n} ${shut} ${again}`);
  if (o.tag) { await click(G, o.tag); check(`${tag}: the tag bar opens the colors`, await p.evaluate(() => !![...document.querySelectorAll('.cs-sv')].some((x) => x.getClientRects().length))); await shot('tag'); await key('Escape'); }
  await shot('end'); check(`${tag}: no errors`, !errs.length, errs.join('\n')); await p.close();
}
const doc = JSON.parse(readFileSync(join(root, 'apps/MotionForge/tests/fixtures/sample.vforge'), 'utf8'));
await app('vf', 'http://localhost:4198/', () => !!window.vectorforge, `(() => { const a = window.vectorforge; a.docs.switchTo(a.docs.index); a.store.load(${JSON.stringify(doc)}); a.host.open('layers', true); })()`, {
  row: '.layer-row[data-id]', name: '.name', eye: '[title="Hide"], [title="Show"], .ly-col:nth-last-child(2)', lock: '.ly-col:nth-last-child(3)', caret: '.caret', tag: '.ly-tag',
  pick: () => { const s = vectorforge.store, o = [...document.querySelectorAll('.layer-row.is-object')].map((r) => r.dataset.id).filter((id) => s.get(id).parent && s.get(s.get(id).parent).type === 'layer'); return [o[0], o[1]]; },
  group: () => document.querySelector('.layer-row.is-layer').dataset.id, select: (id) => vectorforge.store.setSelection([id]),
  read: (id) => { const s = vectorforge.store, n = s.get(id); return { name: n.name, visible: n.visible, locked: n.locked, selected: s.selection.includes(id) }; },
});
await app('mf', 'http://localhost:4199/', () => !!window.MF?.runCmd, () => {
  MF.loadDemo('type'); setTimeout(() => { MF.setMode('animate'); MF.panels.open('timeline', true); const r = ['rect', 'ellipse', 'star'].map((t) => { MF.runCmd('new.' + t); return MF.P.layers.find((l) => l.id === MF.S.sel); }); MF.S.selSet = new Set([r[0].id, r[1].id]); MF.S.sel = r[0].id; MF.runCmd('layer.group'); MF.UI.refreshAll(); }, 500);
}, {
  row: '.trow.layer', name: '.name', eye: '.eye', lock: '.lockb', caret: '.caret', tag: '.ly-tag',
  pick: () => { const t = MF.P.layers.filter((l) => !l.parent && l.type !== 'null').map((l) => l.id), g = MF.P.layers.find((l) => l.type === 'null').id; const k = MF.P.layers.filter((l) => l.parent === g).map((l) => l.id); return [t[0], k[1]]; },
  group: () => MF.P.layers.find((l) => l.type === 'null').id, select: (id) => MF.selectLayer(id),
  read: (id) => { const l = MF.P.layers.find((l) => l.id === id); return { name: l.name, visible: l.visible, locked: !!l.locked, selected: MF.S.sel === id || !!MF.S.selSet?.has(id) }; },
});
await app('sp', 'http://127.0.0.1:7420/', () => !!window.__sp?.library?.index, async () => {
  const f = await (await fetch('/lib/Presets/Sample%20Projects/Suzanne.sfp')).blob(); await __sp.Proj.openProjectBlob(f, null); await new Promise((r) => setTimeout(r, 4000));
  __sp.Dock.applyWorkspace('Substance default'); __sp.C.addPaintLayer(); __sp.C.addFolder(); const F = __sp.S.layers.find((l) => l.type === 'folder' && l.id === __sp.S.active); F.open = true;
  __sp.C.addPaintLayer(); const inner = __sp.S.active; __sp.C.addPaintLayer(); window.__t = { F: F.id, inner, n: F.children.length };
  __sp.Dock.showPanel('layers');
}, {
  row: '.lrow', name: '.lname, input.rename', eye: '.eye', caret: '.lfold',
  pick: () => { const r = [...document.querySelectorAll('.lrow:not(.folder)')].map((x) => x.dataset.id); const i = [...document.querySelectorAll('.lrow')].map((x) => x.dataset.id); return [r[0], String(__t.inner)].concat(i); },
  group: () => String(__t.F), select: (id) => { const f = (ls) => { for (const l of ls) { if (String(l.id) === id) return l; const q = l.children && f(l.children); if (q) return q; } }; __sp.C.select(f(__sp.S.layers)); },
  read: (id) => { const f = (ls) => { for (const l of ls) { if (String(l.id) === id) return l; const q = l.children && f(l.children); if (q) return q; } }; const l = f(__sp.S.layers), r = document.querySelector(`.lrow[data-id="${id}"]`); return { name: l.name, visible: l.visible, selected: r.matches('.on, .on2, .on3, .msel') }; },
});
console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); await b.close(); process.exit(bad ? 1 : 0);
