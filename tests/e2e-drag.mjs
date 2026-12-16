// Dragging things into place in all three apps, with a real mouse: panels, tabs, tools, bars, sections, layers, effects, assets.
// Servers as for e2e-exchange.mjs (4198 VectorForge, 4199 MotionForge, 7420 SurfacePaint).
// CHROME=/path/to/chrome node tests/e2e-drag.mjs [vf mf sp]     SHOTS=/some/folder keeps a picture of every stop
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, protocolTimeout: 300000, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const want = process.argv.slice(2), run = (n) => !want.length || want.includes(n);
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, x); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(url, tag) {
  const p = await b.newPage(); await p.setViewport({ width: 1500, height: 1200 });
  const errs = []; p.on('pageerror', (e) => errs.push((e.stack || e.message).slice(0, 400)));
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  /** A point in the i-th visible match that isn't being dragged. */
  const at = (sel, i = 0, fx = 0.5, fy = 0.5, text = '') => p.evaluate((sel, i, fx, fy, text) => { const e = [...document.querySelectorAll(sel)].filter((x) => x.offsetParent && !x.classList.contains('drag-away') && (!text || x.textContent.includes(text)))[i]; if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width * fx, r.y + r.height * fy]; }, sel, i, fx, fy, text);
  /** Until a move has been taken in and everything has slid into place: counted in frames (software 3D draws slowly). */
  const settle = async () => { await p.evaluate(() => new Promise((r) => { let n = 4; const go = () => (n-- ? requestAnimationFrame(go) : r()); go(); })); await wait(260); await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); };
  let n = 0;
  /** Drag from a point over some stops (looked up as the drag goes); `mid` sees the page at the last one. */
  const drag = async (from, stops, mid, last) => {
    if (!from) { check(`${tag}: something to drag`, false); return null; }
    await p.mouse.move(...from); await p.mouse.down(); let seen = null;
    for (const s of stops) { const t = typeof s === 'function' ? await s() : s; if (!t) { check(`${tag}: a place to go`, false, String(s)); break; } await p.mouse.move(...t, { steps: 8 }); await settle();
      // things have slid aside: follow the target, as a hand would
      if (typeof s === 'function') { const u = await s(); if (u && Math.hypot(u[0] - t[0], u[1] - t[1]) > 2) { await p.mouse.move(...u, { steps: 5 }); await settle(); } }
      if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `${tag}-${String(n++).padStart(2, '0')}.png`) }); }
    if (mid) seen = await p.evaluate(mid);
    if (last) await last();
    await p.mouse.up(); await wait(450);
    return seen;
  };
  const clean = async () => { check(`${tag}: nothing left behind`, await p.evaluate(() => !document.querySelector('.drop-slot, .drag-ghost, .drag-away, .flow-dragging, .drop-in'))); check(`${tag}: no errors`, !errs.length, errs.join('\n')); };
  return { p, at, drag, clean, ev: (f, ...a) => p.evaluate(f, ...a) };
}
const lit = () => { const s = document.querySelector('.drop-slot:not(.slot-going)'), r = s?.getBoundingClientRect(), g = document.querySelector('.drag-ghost'); return { slot: !!r && r.width > 4 && r.height > 4, quiet: !!s?.classList.contains('slot-quiet'), h: r?.height ?? 0, card: g?.textContent ?? '', overlap: !!r && [...(s.parentElement?.children ?? [])].some((x) => { if (x === s || x.classList.contains('drag-away')) return false; const q = x.getBoundingClientRect(); return q.width && q.height > 1 && Math.min(q.right, r.right) - Math.max(q.left, r.left) > 2 && Math.min(q.bottom, r.bottom) - Math.max(q.top, r.top) > 2; }) }; };

/** Crawl up from inside an open room, a pixel at a time: it must never close on the way out of it. */
const crawl = async (p, name) => {
  const r = await p.evaluate(() => { const s = document.querySelector('.slot-grow:not(.slot-going)')?.getBoundingClientRect(); return s && [s.x + s.width / 2, s.y]; });
  if (!r) { check(name, false, 'no room'); return; }
  await p.evaluate(() => { window.__shut = 0; new MutationObserver((m) => { for (const x of m) for (const n of x.removedNodes) if (n.classList?.contains('slot-grow') && !n.classList.contains('slot-going')) window.__shut++; }).observe(document.body, { childList: true, subtree: true }); });
  for (let d = 12; d > -16; d--) { await p.mouse.move(r[0], r[1] + d); await wait(40); }
  await wait(300); check(name, await p.evaluate(() => window.__shut === 0 && !!document.querySelector('.slot-grow:not(.slot-going)')));
};

/** Every panel docks on all four sides: dropped on the compass in the middle of the window. */
const sides = async (tag, title, id, host, { p, at, drag }) => {
  for (const [d, side] of [['t', 'top'], ['b', 'bottom'], ['l', 'left'], ['r', 'right']]) {
    const mid = await p.evaluate(() => { const r = document.querySelector('.main').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    await drag(await at('.dock-tab', 0, 0.4, 0.5, title), [mid, () => at(`.dc-b[data-dir="${d}"]`)]);
    const on = await p.evaluate(`['left', 'right', 'top', 'bottom'].filter((s) => ${host}.layout[s]?.groups.some((g) => g.tabs.includes('${id}'))).join()`);
    const r = await p.evaluate((id) => { const e = [...document.querySelectorAll('.dock .dock-group')].find((g) => g.dataset.panel === id || [...g.querySelectorAll('.dock-tab.on, .dock-tab.active')].some((t) => t.textContent.includes(id))); const q = e?.getBoundingClientRect(); return q ? [Math.round(q.width), Math.round(q.height)] : null; }, title);
    check(`${tag}: ${title} docks ${side}`, on === side, `${on} ${r}`);
    if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `${tag}-side-${id}-${side}.png`) });
  }
  await p.evaluate(`${host}.resetWorkspace()`); await wait(600);
};

if (run('vf')) {
  const { p, at, drag, clean, ev } = await open('http://localhost:4198/', 'vf');
  await p.waitForFunction(() => window.vectorforge); await wait(1500);
  const doc = JSON.parse(readFileSync(join(root, 'apps/MotionForge/tests/fixtures/sample.vforge'), 'utf8'));
  await ev((d) => { const a = window.vectorforge; a.docs.switchTo(a.docs.index); a.store.load(d); const r = Object.values(a.store.doc.nodes).find((n) => n.name === 'Chamfer rect'); a.store.setSelection([r.id]); document.activeElement?.blur(); }, doc); await wait(600);
  await p.waitForFunction(() => document.querySelector('.qstrip .qs-btn')?.offsetParent, { timeout: 20000 }); await wait(400);
  await sides('vf', 'Layers', 'layers', 'window.vectorforge.host', { p, at, drag });
  const L = () => ev(() => { const l = window.vectorforge.host.layout; return { right: l.right.groups.map((g) => g.tabs.join('+')).join(' / '), strip: l.strip.join(), floats: l.floats.map((f) => f.tabs.join('+')).join(), bars: (l.barsOrder ?? []).join(), tools: l.toolsSlot }; });
  const s0 = (await L()).strip.split(',');
  let m = await drag(await at('.qstrip .qs-btn', 0), [() => at('.qstrip .qs-btn', 1, 0.5, 0.9)], lit);
  check('vf strip: room opens, nothing covered', m.slot && !m.overlap, JSON.stringify(m)); check('vf strip: reordered', (await L()).strip.split(',').indexOf(s0[0]) > 0, (await L()).strip);
  const id = (await L()).strip.split(',')[0];
  m = await drag(await at('.qstrip .qs-btn', 0), [() => at('.dock.right .dock-tab', 1, 0.2)], lit); check('vf tabs: room among the tabs', m.slot && !m.overlap, m.card); check('vf tabs: lands there', (await L()).right.split('+')[1] === id, (await L()).right);
  m = await drag(await at('.dock.right .dock-tab', 0), [() => at('.dock.right .dock-group', 0, 0.5, 0.88)], lit, () => crawl(p, 'vf dock: the room holds still at its edge')); check('vf dock: panels part', m.slot && m.h > 50 && m.h < 200, JSON.stringify(m)); check('vf dock: a group of its own below', / \/ properties$/.test((await L()).right), (await L()).right);
  await drag(await at('.dock.right .dock-tab', 0, 0.5, 0.5, 'Properties'), [() => at('.dock.right .dock-group', 0, 0.5, 0.5)]); check('vf dock: the middle joins it', !/\//.test((await L()).right), (await L()).right);
  await wait(700);   // (the tabs glide until the active one shows)
  await drag(await at('.dock.right .dock-tab', 0, 0.5, 0.5, 'Properties'), [[600, 500]]); check('vf float: dropped on the canvas it floats', (await L()).floats === 'properties');
  await drag(await at('.float-panel .dock-tab', 0), [() => at('.dock.right .dock-tab', 0, 0.1)]); check('vf float: and goes back to the front', (await L()).right.startsWith('properties+') && !(await L()).floats, (await L()).right);
  const before = JSON.stringify(await L()); await p.mouse.move(...await at('.qstrip .qs-btn', 0)); await p.mouse.down(); await p.mouse.move(700, 500, { steps: 6 }); await wait(200); await p.keyboard.press('Escape'); await wait(300); await p.mouse.up(); await wait(200); check('vf Esc calls it off', JSON.stringify(await L()) === before);
  // tools (arranged with All Tools open)
  await ev(() => document.querySelector('.tx-all')?.click()); await wait(300);
  const tools = () => ev(() => [...document.querySelectorAll('.toolbox .tool-btn')].map((x) => x.dataset.icon).join());
  const t0 = (await tools()).split(',');
  m = await drag(await at('.toolbox .tool-btn', 6), [() => at('.toolbox .tool-btn', 2, 0.5, 0.1)], lit); const t1 = (await tools()).split(','); check('vf tools: room, then it lands', m.slot && !m.overlap && t1[2] === t0[6], t1.slice(0, 8).join());
  m = await drag(await at('.toolbox .tool-btn', 2), [() => at('.toolbox .tool-btn', 5)], lit); check('vf tools: onto a button shares it', m.quiet && /Share a button/.test(m.card) && (await tools()).split(',').length === t1.length - 1, m.card);
  await ev(() => document.querySelector('.tx-all')?.click());
  // bars
  m = await drag(await at('.bar-wrap.commands .bar-grip'), [[700, 400], [700, 62]], lit); check('vf bars: room between the bars', m.slot, JSON.stringify(m)); check('vf bars: docked again', await ev(() => !document.querySelector('.bar-wrap.commands').classList.contains('floating')));
  await drag(await at('.bar-wrap.tools .bar-grip'), [[700, 400], () => at('.center', 0, 0.995, 0.5)], lit); check('vf tools panel: to the other side', (await L()).tools === 2, (await L()).tools);
  // sections, fills
  const secs = () => ev(() => [...document.querySelectorAll('.dock.right .vsec-t')].filter((x) => x.offsetParent).map((x) => x.textContent.split(' ')[0]).join());
  const c0 = (await secs()).split(','); m = await drag(await at('.dock.right .sec-grip', 1), [() => at('.dock.right .vsec', 0, 0.5, 0.05)], lit); check('vf sections', m.slot && (await secs()).split(',')[0] === c0[1], await secs()); await drag(await at('.dock.right .sec-grip', 0), [() => at('.dock.right .vsec', 0, 0.5, 0.9)]);
  const strokes = () => ev(() => { const a = window.vectorforge, s = a.store.get(a.store.selection[0]).style; return [s.stroke, ...(s.strokes ?? []).map((x) => x.paint)].map((x) => x?.color).join(); });
  const k0 = await strokes(); m = await drag(await at('.pl-row[data-which="stroke"] .pl-grip', 0), [() => at('.pl-row[data-which="stroke"]', 0, 0.3, 0.9)], lit); check('vf strokes: swapped', m.slot && (await strokes()) === k0.split(',').reverse().join(), `${k0} → ${await strokes()}`);
  await p.mouse.move(...await at('.pl-row[data-which="stroke"] .pl-grip', 0)); await p.mouse.down(); await p.mouse.move(...await at('.pl-row[data-which="stroke"]', 1, 0.3, 0.9), { steps: 6 }); await p.keyboard.down('Alt'); await wait(250); const kept = await ev(() => !document.querySelector('.drag-away')); await p.mouse.up(); await p.keyboard.up('Alt'); await wait(400); check('vf strokes: Alt drops a copy', kept && (await strokes()).split(',').length === 3, await strokes());
  // layers
  await ev(() => window.vectorforge.host.open('layers')); await wait(500);
  const rows = () => ev(() => [...document.querySelectorAll('.layer-row[data-id] .name')].map((x) => x.textContent).join('|'));
  const r0 = (await rows()).split('|'); m = await drag(await at('.layer-row.is-object .name', 0), [() => at('.layer-row.is-object', 1, 0.4, 0.9)], lit); check('vf layers: room, then it lands', m.slot && !m.overlap && (await rows()).split('|')[3] === r0[1], await rows());
  m = await drag(await at('.layer-row .name', 0, 0.5, 0.5, r0[1]), [() => at('.layer-row.type-group', 0, 0.4, 0.5)], lit); check('vf layers: into a group', /^.*Into/.test(m.card) && await ev((n) => { const s = window.vectorforge.store, o = Object.values(s.doc.nodes).find((x) => x.name === n); return s.get(o.parent).type === 'group'; }, r0[1]), m.card);
  const cnt = (await rows()).split('|').length; m = await drag(await at('.layer-row .name', 0, 0.5, 0.5, r0[1]), [() => at('.ly-foot-btn', 1)], lit); check('vf layers: onto the bin', /Delete/.test(m.card) && (await rows()).split('|').length === cnt - 1, m.card);
  await clean(); await p.close();
}

if (run('mf')) {
  const { p, at, drag, clean, ev } = await open('http://localhost:4199/', 'mf');
  await wait(1500); await p.waitForFunction(() => window.MF?.CMDS);
  await ev(() => { MF.loadDemo('dial'); MF.selectLayer(MF.P.layers.find((l) => l.type === 'shape').id); MF.UI.refreshAll(); }); await wait(800);
  const L = () => ev(() => { const l = MF.panels.layout; return l.right.groups.map((g) => g.tabs.join('+')).join(' / ') + ' | ' + (l.bottom?.groups ?? []).map((g) => g.tabs.join('+')).join(' / '); });
  let m = await drag(await at('.dock.right .dock-tab', 0), [() => at('.dock.right .dock-tab', 1, 0.9)], lit); check('mf tabs', m.slot && !m.overlap && (await L()).startsWith('easing+library+properties'), await L());
  m = await drag(await at('.dock.right .dock-tab', 2), [() => at('.dock.right .dock-group', 0, 0.5, 0.9)], lit); check('mf dock: panels part', m.slot && (await L()).startsWith('easing+library / properties'), await L());
  m = await drag(await at('.dock-tab', 0, 0.5, 0.5, 'Timeline'), [() => at('.dock.right .dock-group', 0, 0.5, 0.5)], lit); check('mf: the Timeline docks at the side too', /Group/.test(m.card) && /timeline/.test((await L()).split('|')[0]), `${m.card} ${await L()}`); await ev(() => MF.panels.resetWorkspace()); await wait(500);
  // The tool column and the tool bar move by their grips, as in the other apps.
  const tcol = () => ev(() => { const r = document.querySelector('.bar-wrap.tools').getBoundingClientRect(), c = document.querySelector('.center').getBoundingClientRect(); return r.left > c.right - 4 ? 'right' : r.right < c.left + 4 ? 'left' : 'float'; });
  m = await drag(await at('.bar-wrap.tools .bar-grip'), [[700, 500], async () => ev(() => [innerWidth - 8, 500])], lit); check('mf tool column: docks right', m.slot && await tcol() === 'right', await tcol());
  await drag(await at('.bar-wrap.tools .bar-grip'), [[700, 400]]); check('mf tool column: floats', await ev(() => MF.panels.layout.toolsAt) === 'float');
  m = await drag(await at('.bar-wrap.control .bar-grip'), [[700, 400], async () => ev(() => { const r = document.querySelector('.main').getBoundingClientRect(); return [700, r.bottom - 12]; })], lit); check('mf tool bar: docks below', m.slot && await ev(() => !!document.querySelector('.bar-dock.bottom #options')), JSON.stringify(m)); await ev(() => MF.panels.resetWorkspace()); await wait(500);
  check('mf: Reset puts them back', await tcol() === 'left' && await ev(() => !!document.querySelector('.bar-dock.top #options')));
  for (const [t, id] of [['Properties', 'properties'], ['Timeline', 'timeline']]) await sides('mf', t, id, 'MF.panels', { p, at, drag });
  const tl = () => ev(() => MF.P.layers.map((l) => l.name + (l.parent ? '<' + MF.P.layers.find((x) => x.id === l.parent).name : '')).join('|'));
  const row = (name, fy, fx = 0.5) => ev((name, fx, fy) => { const r = [...document.querySelectorAll('.trow.layer')].find((x) => x.offsetParent && !x.classList.contains('drag-away') && x.textContent.trim().startsWith(name))?.getBoundingClientRect(); return r && [r.x + r.width * fx, r.y + r.height * fy]; }, name, fx, fy);
  await ev(() => { for (const l of MF.P.layers) { l.collapsed = true; l.open = false; } MF.UI.refreshAll(); }); await wait(300);
  m = await drag(await row('Dial face group', 0.5), [() => row('Rays', 0.9)], lit); check('mf timeline: a closed group moves with its layers', m.slot && !m.overlap && /Rays\|Dial face group\|Spark<Dial/.test(await tl()), (await tl()).slice(0, 120));
  m = await drag(await row('Rays', 0.5), [() => row('Orbit', 0.5)], lit); check('mf timeline: into a group', /Put inside/.test(m.card) && /Rays<Orbit/.test(await tl()), m.card);
  const tools = () => ev(() => [...document.querySelectorAll('.toolbox .tool-btn')].map((x) => x.dataset.tool ?? x.getAttribute('title') ?? x.innerHTML.length).join());
  await ev(() => document.querySelector('.tx-all')?.click()); await wait(300); const t0 = (await tools()).split(',');
  m = await drag(await at('.toolbox .tool-btn', 3), [() => at('.toolbox .tool-btn', 1, 0.5, 0.1)], lit); check('mf tools', m.slot && !m.overlap && (await tools()) !== t0.join(), '');
  await ev(() => document.querySelector('.tx-all')?.click());
  await ev(() => { MF.selectLayer(MF.P.layers.find((l) => l.type === 'shape').id); MF.UI.refreshAll(); }); await wait(300);
  for (let i = 0; i < 3; i++) { await ev(() => [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '+ Fill')?.click()); await wait(250); }
  const px = () => ev(() => [...document.querySelectorAll('.paintx b')].map((x) => x.textContent).join()); await ev(() => document.querySelector('.paintx').scrollIntoView({ block: 'center' })); await wait(200);
  const f0 = await px(); m = await drag(await at('.paintx b', 1, 0.2), [() => at('.paintx', 0, 0.3, 0.1)], lit); check('mf fills: dragged by their heading', m.slot && (await px()).split(',')[0] === f0.split(',')[1], `${f0} → ${await px()}`);
  const secs = () => ev(() => [...document.querySelectorAll('.vsec-t')].filter((x) => x.offsetParent).map((x) => x.textContent).join()); await ev(() => document.querySelector('.vsec').scrollIntoView()); await wait(200);
  const c0 = (await secs()).split(','); m = await drag(await at('.sec-grip', 1), [() => at('.vsec', 0, 0.5, 0.05)], lit); check('mf sections', m.slot && (await secs()).split(',')[0] === c0[1], (await secs()).slice(0, 60));
  await clean(); await p.close();
}

if (run('sp')) {
  const { p, at, drag, clean, ev } = await open('http://127.0.0.1:7420/', 'sp');
  for (let i = 0; i < 60 && !await ev(() => !!window.__sp?.library?.index); i++) { await ev(() => [...document.querySelectorAll('.modal-back button')].find((x) => x.textContent.trim() === 'Discard it')?.click()); await wait(1000); }
  await ev(async () => { const f = await (await fetch('/lib/Presets/Sample%20Projects/Suzanne.sfp')).blob(); await __sp.Proj.openProjectBlob(f, null); }); await wait(5000);
  await ev(() => { __sp.setPrefs({ theme: 'default', toolLayout: undefined, sectionOrder: undefined }); __sp.Dock.applyWorkspace('Substance default'); __sp.Dock.resetWorkspace(); }); await wait(800);
  const tools = () => ev(() => [...document.querySelectorAll('.tb-grid .tool-btn')].map((x) => x.dataset.tool).join());
  const t0 = (await tools()).split(','), was = await ev(() => __sp.S.tool); let m = await drag(await at('.tb-grid .tool-btn', 0), [() => at('.tb-grid .tool-btn', 2, 0.5, 0.95)], lit); check('sp tools: reordered, the tool in hand unchanged', m.slot && !m.overlap && (await tools()).split(',')[3] === t0[0] && await ev(() => __sp.S.tool) === was, JSON.stringify(m) + ' ' + await tools());
  await p.mouse.click(...await at('.tb-grid .tool-btn', 0)); await wait(300); check('sp tools: a click still picks', await ev(() => __sp.S.tool) === t0[1]);
  m = await drag(await at('.tb-grid .tool-btn', 0), [() => at('.tb-grid .tool-btn', 4, 0.5, 0.5)], lit); check('sp tools: one on another shares its button', m.quiet && await ev(() => !!document.querySelector('.tool-btn.has-more')), JSON.stringify(m));
  await p.mouse.click(...await at('.tx-cols'), { button: 'right' }); await wait(300); await ev(() => [...document.querySelectorAll('.menu button')].find((x) => /Reset Tools Panel/.test(x.textContent))?.click()); await wait(200); check('sp tools: reset', await tools() === t0.join(), await tools());
  // (room for every row: near the end of a list that scrolls, it would scroll along)
  await ev(() => { __sp.Dock.applyWorkspace('Compact'); __sp.Dock.resetWorkspace(); __sp.Dock.showPanel('shelf'); }); await wait(700);
  const ly = () => ev(() => { const f = (l) => [...l].reverse().map((x) => x.name + (x.mask ? '[' + x.mask.effects.map((e) => e.type).join('+') + ']' : '') + (x.type === 'folder' && x.open ? '{' + f(x.children) + '}' : '')).join('|'); return f(__sp.S.layers); });
  const nm = (text, fy = 0.5) => at('.lrow', 0, 0.35, fy, text);
  m = await drag(await nm('Paint here'), [() => nm('Base material', 0.85)], lit); check('sp layers: to the bottom', m.slot && !m.overlap && (await ly()).endsWith('|Paint here'), await ly());
  m = await drag(await nm('Paint here'), [() => nm('Painted Metal Worn')], lit); check('sp layers: into a closed folder', m.quiet && /Into/.test(m.card) && /Worn\{Paint here/.test(await ly()), await ly());
  m = await drag(await nm('Paint here'), [() => nm('Painted Metal Worn', 0.1)], lit); check('sp layers: and out above it', (await ly()).startsWith('Paint here|'), await ly());
  const n0 = await ly(); m = await drag(await nm('Paint here'), [() => nm('Base material')], lit); check('sp layers: onto a layer asks', m.quiet && await ev(() => /Use as its mask/.test(document.querySelector('.menu')?.textContent ?? '')) && await ly() === n0); await p.keyboard.press('Escape'); await wait(200); await p.mouse.click(700, 5); await wait(200);
  await ev(() => { const f = __sp.S.layers.find((x) => x.type === 'folder'), g = f.children.find((x) => x.name === 'Grime'); __sp.C.select(g, 'mask'); __sp.C.addEffect('levels', undefined, g); }); await wait(700);
  const e0 = await ly(); m = await drag(await at('.erow[data-effect] .ename', 0), [() => at('.erow[data-effect]', 0, 0.5, 0.9)], lit); check('sp effects: reordered', m.slot && /Grime\[levels\+generator\]/.test(await ly()), `${e0} → ${await ly()}`);
  await ev(() => { const el = document.querySelector('.card[data-id^="proc"], .card'); el?.scrollIntoView({ block: 'nearest' }); }); await ev(() => { __sp.S.layers.find((x) => x.type === 'folder').open = false; __sp.bus.emit('layers'); }); await wait(500); m = await drag(await at('.card', 2), [() => nm('Base material', 0.1), () => nm('Base material', 0.05), () => nm('Base material', 0.1)], lit); check('sp assets: a material lands where the room was', (await ly()).split('|').at(-1) === 'Base material' && (await ly()).split('|').length === 4, `${JSON.stringify(m)} ${await ly()}`);
  await ev(() => { __sp.Dock.closePanel('shelf'); __sp.Dock.applyWorkspace('Substance default'); }); await wait(700);
  const tabs = () => ev(() => [...document.querySelectorAll('.dock .dock-group')].filter((x) => x.offsetParent).map((g) => [...g.querySelectorAll('.dock-tab')].map((t) => t.textContent.trim().toLowerCase()).join('+')).join(' / '));
  const g0 = await tabs(); m = await drag(await at('.dock-tab', 0, 0.3, 0.5, 'Set settings'), [() => at('.dock.right .dock-group', 1, 0.5, 0.9)], lit, () => crawl(p, 'sp dock: the room holds still at its edge')); check('sp dock: panels part', m.slot && m.h > 50 && m.h < 260 && / \/ set settings \/ /i.test(await tabs()), `${JSON.stringify(m)} ${await tabs()}`);
  m = await drag(await at('.dock-tab', 0, 0.3, 0.5, 'Set settings'), [() => at('.dock.right .dock-group', 1, 0.5, 0.5)], lit); check('sp dock: joins again', await tabs() === g0, `${m.card} ${await tabs()}`);
  await sides('sp', 'Set settings', 'texset', '__sp.Dock.host', { p, at, drag });
  const bar = () => ev(() => __sp.Dock.host.layout.strip.join()); const b0 = (await bar()).split(','); m = await drag(await at('.qstrip .qs-btn', 0), [() => at('.qstrip .qs-btn', 1, 0.5, 0.9)], lit); check('sp strip: reordered', m.slot && (await bar()).split(',')[0] === b0[1], await bar());
  m = await drag(await at('.bar-wrap.control .bar-grip'), [[700, 500], async () => ev(() => { const r = document.querySelector('.main').getBoundingClientRect(); return [700, r.bottom - 12]; })], lit); check('sp tool bar: docks below', m.slot && await ev(() => !!document.querySelector('.bar-dock.bottom .bar-wrap.control')), JSON.stringify(m));
  m = await drag(await at('.bar-wrap.tools .bar-grip'), [[700, 500], async () => ev(() => [innerWidth - 8, 500])], lit); check('sp Tools panel: docks right', m.slot && await ev(() => document.querySelector('.bar-wrap.tools').dataset.slot === '4'), JSON.stringify(m)); await ev(() => __sp.Dock.resetWorkspace()); await wait(500);
  const secs = () => ev(() => [...document.querySelectorAll('.dock.right [data-sorts] .vsec-t')].filter((x) => x.offsetParent).map((x) => x.textContent).join()); await ev(() => { __sp.S.ch; __sp.C.setTool('brush'); }); await wait(500);
  const c0 = (await secs()).split(','), k = await ev(() => [...document.querySelectorAll('.dock.right [data-sorts]')].filter((x) => x.offsetParent).map((x) => x.querySelectorAll(':scope > .vsec').length)); void k;
  await ev(() => { const s = [...document.querySelectorAll('.dock.right [data-sorts]')].pop(); s.querySelectorAll(':scope > .vsec:not(.closed) > .vsec-h').forEach((h) => h.click()); s.scrollTop = 0; }); await wait(300);
  const last = async (sel, i, fy = 0.5) => ev((sel, i, fy) => { const s = [...document.querySelectorAll('.dock.right [data-sorts]')].pop(), e = s.querySelectorAll(sel)[i]?.getBoundingClientRect(); return e && [e.x + e.width / 2, e.y + e.height * fy]; }, sel, i, fy);
  m = await drag(await last('.sec-grip', 1), [() => last(':scope > .vsec', 0, 0.1)], lit); check('sp sections', m.slot && await secs() !== c0.join(), `${c0} → ${await secs()}`);
  // Drop snapping: a tab let go a little short of the dock still docks; with the setting at 0 it floats
  for (const [v, want] of [[60, true], [0, false]]) {
    await ev((v) => { __sp.setPrefs({ dropSnap: v, sectionOrder: undefined }); __sp.Dock.resetWorkspace(); }, v); await wait(600);
    const r = await ev(() => { const d = document.querySelector('.dock.left').getBoundingClientRect(); return [d.right + 34, d.top + 400]; });
    await drag(await at('.dock-tab', 0, 0.3, 0.5, 'Set settings'), [[750, 600], r]); check(`sp snapping at ${v}`, await ev(() => __sp.Dock.host.where('texset') === 'dock') === want, await tabs());
  }
  await ev(() => { __sp.setPrefs({ dropSnap: 60 }); __sp.Dock.resetWorkspace(); }); await wait(500);
  // Material Lab
  await ev(() => { __sp.S.dirty = false; __sp.MATLAB.openMatLab(); }); await wait(4000);
  await clean(); await ev(() => { __sp.S.dirty = false; }); await p.close();
}
console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); await b.close(); process.exit(bad ? 1 : 0);
