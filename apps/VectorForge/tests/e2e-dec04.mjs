// Alt picks inside groups; keyboard preferences (shortcuts, modifier keys, Reset); new objects keep colors only;
// drop targets only when near; the pinned strip rearranges like the Commands bar; whole-number sliders.
// Usage: npm run build && npx vite preview, then: node tests/e2e-dec04.mjs [url]   (CHROME=/path/to/chrome)
import { mkdirSync } from 'node:fs';
import puppeteer from 'puppeteer-core';
const url = process.argv[2] ?? 'http://localhost:4173/';
const out = new URL('./__screens__/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.stack ?? e.message}`));
const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${ok ? '' : extra}`); if (!ok) process.exitCode = 1; };
const W = (fn, ...a) => page.evaluate(fn, ...a);
const shot = (n) => page.screenshot({ path: `${out}dec04-${n}.png` });
const fresh = async () => {
  await page.goto(url, { waitUntil: 'networkidle0' });
  await W(async () => { localStorage.clear(); const r = await navigator.storage.getDirectory(); for await (const [n] of r.entries()) await r.removeEntry(n, { recursive: true }); });
  await page.reload({ waitUntil: 'networkidle0' });
  await W(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
  await wait(400);
  await W(() => { const s = window.vectorforge.store; const L = Object.values(s.doc.nodes).find((n) => n.type === 'layer'); s.load({ ...s.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] }); });
  await wait(300);
};
await fresh();
const box = await (await page.$('canvas.vf-canvas')).boundingBox();
const S = (x, y) => [box.x + x, box.y + y];
const drag = async (a, b, steps = 8) => { await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move(...b, { steps }); await page.mouse.up(); await wait(120); };
const pick = async (id) => { await W((i) => window.vectorforge.toolbox.pick(i), id); await wait(80); };
const run = async (id) => { await W((i) => window.vectorforge.keys.run(i), id); await wait(250); };
const sel = () => W(() => { const s = window.vectorforge.store; return s.selection.map((id) => ({ id, type: s.get(id).type })); });
const text = (q) => W((s) => [...document.querySelectorAll(s)].map((e) => e.textContent.trim()), q);
// The middle of the first element under `q` whose text is `t`.
const at = (q, t) => W((s, v) => { const e = [...document.querySelectorAll(s)].find((x) => x.offsetParent !== null && (v === null || x.textContent.trim() === v)); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, q, t ?? null);

// ── Alt picks an item inside a group ──
await pick('rect');
await drag(S(200, 200), S(280, 280)); await drag(S(340, 200), S(420, 280));
await W(() => { const s = window.vectorforge.store; s.setSelection(Object.values(s.doc.nodes).filter((n) => n.type === 'rect').map((n) => n.id)); });
await run('object.group');
check('Two rectangles grouped', await W(() => Object.values(window.vectorforge.store.doc.nodes).some((n) => n.type === 'group' && n.children.length === 2)));
await pick('select');
await page.mouse.click(...S(700, 500)); await wait();
await page.mouse.click(...S(240, 240)); await wait(600);
check('A click picks the group', (await sel())[0]?.type === 'group', JSON.stringify(await sel()));
await page.mouse.click(...S(700, 500)); await wait(600);
await page.keyboard.down('Alt'); await page.mouse.click(...S(240, 240)); await page.keyboard.up('Alt'); await wait(600);
check('Alt+click picks the item inside the group', (await sel())[0]?.type === 'rect', JSON.stringify(await sel()));
await page.mouse.click(...S(700, 500)); await wait(600);
await page.keyboard.down('Control'); await page.mouse.click(...S(240, 240)); await page.keyboard.up('Control'); await wait(600);
check('Ctrl+click no longer picks inside the group', (await sel())[0]?.type === 'group', JSON.stringify(await sel()));

// ── New objects keep only the colors ──
await page.keyboard.press('Escape');
await pick('rect'); await drag(S(200, 380), S(300, 460));
const made = (await sel())[0].id;
await W((id) => { const a = window.vectorforge; const st = a.store.get(id).style; a.editor.currentStyle = { ...st, blur: 6, opacity: 0.3, strokeWidth: 7, strokeFx: [{ id: 'x', kind: 'blur', on: true, radius: 5 }] }; a.store.setSelection([]); }, made);
await drag(S(360, 380), S(460, 460));
const st = await W(() => { const s = window.vectorforge.store; return s.get(s.selection[0]).style; });
check('A new object has no blur, effects or opacity from before', !st.blur && st.opacity === 1 && !(st.strokeFx?.length) && st.strokeWidth === 1, JSON.stringify(st));

// ── Keyboard preferences ──
await run('file.prefs');
const kb = await at('.prefs-nav button, .prefs-nav .prefs-tab', null);
const tab = await W(() => { const b = [...document.querySelectorAll('.prefs-nav button')].find((x) => /^Keyboard/.test(x.textContent.trim())); b?.click(); return !!b; });
await wait(300);
check('Preferences has a Keyboard page', !!kb && tab);
const heads = await text('.prefs .key-head');
check('Two lists: shortcuts and modifier keys', heads.join() === 'Shortcuts,Modifier keys', heads.join());
const rows = await W(() => ({ keys: document.querySelectorAll('.key-list:not(.mod-list) .key-row').length, mods: document.querySelectorAll('.mod-list .key-row').length, selects: [...document.querySelectorAll('.prefs-pane .prow label')].map((l) => l.textContent) }));
check('The lists are full', rows.keys > 120 && rows.mods > 30, JSON.stringify(rows));
check('Only the scheme and behaviour dropdowns are left', rows.selects.join() === 'Key scheme,Skew,Wheel selecting', rows.selects.join());
const heights = await W(() => [...document.querySelectorAll('.prefs .key-list')].map((e) => e.clientHeight));
check('Neither list is squeezed into a few rows', heights.length === 2 && heights.every((x) => x >= 250), heights.join());
await W(() => document.querySelector('.prefs .key-head').scrollIntoView());
await shot('keyboard');
const modBtn = (id) => W((i) => { const b = document.querySelector(`.mod-list .key-row[data-id="${i}"] button`); b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, id);
const modKbd = (id) => W((i) => document.querySelector(`.mod-list .key-row[data-id="${i}"] kbd`)?.textContent ?? '', id);
await page.mouse.click(...(await modBtn('sel.deep'))); await wait(80);
await page.keyboard.down('Control'); await page.keyboard.up('Control'); await wait(150);
check('A modifier can be rebound by holding the new key', (await modKbd('sel.deep')) === 'Ctrl', await modKbd('sel.deep'));
await W(() => document.querySelectorAll('.prefs .key-head')[1].scrollIntoView());
await shot('modifiers');
await page.mouse.click(...(await modBtn('sel.deep'))); await wait(80);
await page.keyboard.press('Escape'); await wait(250);
check('Esc while recording keeps Preferences open', !!(await page.$('.prefs')) && (await modKbd('sel.deep')) === 'Ctrl');
const keyBtn = await W(() => { const b = document.querySelector('.key-list:not(.mod-list) .key-row[data-id="object.group"] button'); b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
await page.mouse.click(...keyBtn); await wait(80);
await page.keyboard.press('Escape'); await wait(250);
check('Esc while recording a shortcut keeps Preferences open', !!(await page.$('.prefs')));
const prefs = () => W(() => JSON.parse(localStorage.getItem('vf.prefs') ?? '{}'));
const reset = async () => { await W(() => document.querySelector('.key-reset').scrollIntoView({ block: 'center' })); await page.mouse.click(...(await at('.key-reset', null))); await wait(300); };
await reset();
check('Reset asks first', (await text('.ask-btns button')).join() === 'Cancel,Reset' && (await prefs()).modKeys?.['sel.deep'] === 'Ctrl', JSON.stringify(await text('.ask-btns button')));
await shot('reset-ask');
await page.mouse.click(...(await at('.ask-btns button', 'Cancel'))); await wait(250);
check('Cancel keeps the changes', (await prefs()).modKeys?.['sel.deep'] === 'Ctrl' && !!(await page.$('.prefs')));
await reset();
await page.mouse.click(...(await at('.ask-btns button', 'Reset'))); await wait(300);
check('Reset puts the defaults back, in the list too', !(await prefs()).modKeys?.['sel.deep'] && (await modKbd('sel.deep')) === 'Alt', JSON.stringify(await prefs()));

// ── Whole-number slider ──
await fresh();
await run('ext.radial'); await wait(300);
const slices = await W(() => { const el = [...document.querySelectorAll('.sl')].find((e) => e.offsetParent !== null && e.querySelector('.sl-t')?.textContent === 'Slices'); if (!el) return false; el.setAttribute('data-t', 'slices'); el.scrollIntoView({ block: 'center' }); return true; });
check('Radial Menu has the Slices slider', slices);
if (slices) {
  const val = () => W(() => document.querySelector('[data-t="slices"] input').value);
  const tr = await (await page.$('[data-t="slices"] .sl-track')).boundingBox();
  const seen = [];
  await page.mouse.move(tr.x + 2, tr.y + tr.height / 2); await page.mouse.down();
  for (let i = 1; i <= 9; i++) { await page.mouse.move(tr.x + (tr.width * i) / 10 + 3, tr.y + tr.height / 2); seen.push(await val()); }
  await page.mouse.up(); await wait(200);
  check('Dragging the slider only gives whole numbers', seen.every((v) => /^\d+$/.test(v)), seen.join());
  await W(() => { const i = document.querySelector('[data-t="slices"] input'); i.focus(); i.value = '3.22'; i.dispatchEvent(new Event('change', { bubbles: true })); i.blur(); });
  await wait(200);
  check('A typed fraction rounds', (await val()) === '3', await val());
  await shot('slices');
}

// ── Drop targets only when near; the pinned strip ──
await fresh();
const strip = () => W(() => window.vectorforge.host.layout.strip.slice());
await shot('layout');
const tabAt = await W(() => { const t = [...document.querySelectorAll('.dock.right .dock-tab')].find((b) => /^Layers/.test(b.textContent.trim())) ?? document.querySelector('.dock.right .dock-tab'); const r = t.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
const targets = () => W(() => ({ compass: [...document.querySelectorAll('.dcompass')].filter((e) => getComputedStyle(e).display !== 'none').length, newcol: [...document.querySelectorAll('.dock-newcol')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).opacity !== '0'; }).length, near: document.querySelectorAll('.dock.near').length }));
await page.mouse.move(...tabAt); await page.mouse.down();
await page.mouse.move(1100, 320, { steps: 8 }); await wait();
const far = await targets();
check('Away from everything: no compass, no new-column targets', far.compass === 0 && far.newcol === 0, JSON.stringify(far));
await shot('drag-far');
await page.mouse.move(750, 460, { steps: 8 }); await wait();
check('Near the middle: the compass', (await targets()).compass === 1, JSON.stringify(await targets()));
await shot('drag-compass');
await page.mouse.up(); await wait(300);
await fresh();
const btn = (id) => W((i) => { const e = document.querySelector(`.qstrip .qs-btn[data-panel="${i}"]`); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height, top: r.y, bottom: r.bottom }; }, id);
const shape = () => W(() => window.vectorforge.host.layout.strip.join(' '));
const floating = (id) => W((i) => window.vectorforge.host.layout.floats.some((f) => JSON.stringify(f).includes(i)), id);
const card = () => W(() => [...document.querySelectorAll('body > *')].filter((e) => /Detach|Attach|Move on/.test(e.textContent) && e.textContent.length < 90).map((e) => e.textContent.trim()).join('|'));
const stripLit = () => W(() => [...document.querySelectorAll('.qstrip, .qstrip .dock-groups, .qstrip .qs-group')].filter((e) => /\b(drop|over|hot|target|active)\b/.test(e.className)).length);
const lib = await btn('library'), fs = await btn('fillstroke');
// into the empty space below the last button: it stays pinned and moves to the end, leaving no gap
await page.mouse.move(fs.x, fs.y); await page.mouse.down();
await page.mouse.move(fs.x, lib.bottom + 80, { steps: 8 }); await wait();
check('The whole strip is not highlighted', (await stripLit()) === 0 && (await page.$$('.qstrip .drop-slot')).length === 1);
check('No new-column boxes while rearranging on the strip', (await targets()).newcol === 0, JSON.stringify(await targets()));
await shot('strip-drag');
await page.mouse.up(); await wait(300);
const gaps = () => W(() => { const r = [...document.querySelectorAll('.qstrip .qs-btn')].map((e) => e.getBoundingClientRect()); return r.slice(1).map((x, i) => Math.round(x.top - r[i].bottom)); });
check('Dropped below the last button: it moves to the end', (await shape()) === 'transformalign pathfinder library fillstroke', await shape());
check('The buttons stay packed: no gaps', new Set(await gaps()).size === 1 && (await gaps())[0] <= 4, (await gaps()).join());
check('No separators or empty blocks are drawn', await W(() => document.querySelectorAll('.qstrip .qs-gap').length === 0 && document.querySelectorAll('.qstrip .qs-grp').length === 1));
await shot('strip-moved');
// onto the side of another button
let a = await btn('fillstroke'); const pf = await btn('pathfinder');
await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(pf.x, pf.top + 3, { steps: 8 }); await wait();
await page.mouse.up(); await wait(300);
check('Dropped on a button edge: it goes beside it', /fillstroke pathfinder/.test(await shape()), await shape());
// right-click: no separators or empty blocks to add
a = await btn('pathfinder');
await page.mouse.click(a.x, a.y, { button: 'right' }); await wait();
const menu = await W(() => [...document.querySelectorAll('.ctx-menu .menu-item')].map((e) => e.textContent.trim()).filter(Boolean));
check('The button menu has no separators or empty blocks', menu.length > 0 && !menu.some((m) => /separator|empty block/i.test(m)), menu.join(', '));
await page.mouse.click(600, 600); await wait();
// let go outside: detached, floating
a = await btn('pathfinder');
await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(800, 300, { steps: 10 }); await wait();
check('Outside the strip the card says it will detach', /Detach/.test(await card()), JSON.stringify(await card()));
await shot('strip-detach');
await page.mouse.up(); await wait(400);
check('Let go outside: off the strip and floating', !(await shape()).includes('pathfinder') && (await floating('pathfinder')), await shape());
await shot('strip-floating');
// drag the floating window back to the strip: it asks first
const head = await W(() => { const w = [...document.querySelectorAll('.float-panel')].find((e) => /Pathfinder/.test(e.textContent)); const t = w && [...w.querySelectorAll('.dock-tab, .dock-head, .dock-tabs')][0]; if (!t) return null; const r = t.getBoundingClientRect(); return [r.x + Math.min(30, r.width / 2), r.y + r.height / 2]; });
check('Found the floating window', !!head);
if (head) {
  const l2 = await btn('library');
  await page.mouse.move(...head); await page.mouse.down(); await page.mouse.move(l2.x, l2.bottom + 60, { steps: 12 }); await wait();
  check('Over the strip it asks to attach', /Attach to the panel strip\?/.test(await card()), await card());
  check('No new-column boxes while attaching to the strip', (await targets()).newcol === 0, JSON.stringify(await targets()));
  await shot('strip-attach');
  await page.mouse.up(); await wait(400);
  check('Let go: attached again', (await shape()).includes('pathfinder') && !(await floating('pathfinder')), await shape());
}
// ── Keep the stroke width ──
await fresh();
const width = () => W(() => { const s = window.vectorforge.store; return s.get(s.selection[0]).style.strokeWidth; });
const setWeight = (v) => W((n) => { const i = [...document.querySelectorAll('.psec[data-sk="New objects"] .row')].find((r) => /Width/.test(r.textContent))?.querySelector('input'); if (!i) return false; i.focus(); i.value = n; i.dispatchEvent(new Event('change', { bubbles: true })); i.blur(); return true; }, v);
await run('file.prefs');
await W(() => [...document.querySelectorAll('.prefs-nav button')].find((x) => /^Editing|^Behaviou?r/.test(x.textContent.trim()))?.click()); await wait(300);
const keepBox = () => W(() => { const l = [...document.querySelectorAll('.prefs label.check')].find((x) => /Keep the stroke width/.test(x.textContent)); if (!l) return null; l.scrollIntoView({ block: 'center' }); const c = l.querySelector('input'); const r = c.getBoundingClientRect(); return { on: c.checked, x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
const k = await keepBox();
check('Preferences offers keeping the stroke width, off by default', !!k && !k.on, JSON.stringify(k));
if (k) {
  await shot('keep-width-pref');
  await page.mouse.click(k.x, k.y); await wait(200);
  await page.keyboard.press('Escape'); await wait(300);
  check('With nothing selected there is a Width box', await setWeight('6'));
  await wait(200);
  await shot('keep-width-box');
  await pick('rect'); await drag(S(200, 200), S(300, 300));
  check('A new object takes that width', (await width()) === 6, String(await width()));
  // A width given to a selected object in the Stroke panel is the one the next object takes.
  const picked = await W(() => window.vectorforge.store.selection.slice());
  await W(() => window.vectorforge.openPanel('stroke')); await wait(400);
  await W((ids) => window.vectorforge.store.setSelection(ids), picked); await wait(300);
  const weight = (v) => W((n) => { const i = [...document.querySelectorAll('input[aria-label="Weight"]')].find((e) => e.offsetParent !== null); if (!i) return false; if (n !== null) { i.focus(); i.value = n; i.dispatchEvent(new Event('change', { bubbles: true })); i.blur(); } return true; }, v);
  check('The Stroke panel sets the weight of a selected object', await weight('9'));
  await wait(200);
  await W(() => window.vectorforge.store.setSelection([])); await wait(300);
  check('With nothing selected the Stroke panel still has Weight', await weight(null));
  await shot('keep-width-stroke-panel');
  await W(() => window.vectorforge.host.close('fillstroke'));
  await pick('rect'); await drag(S(200, 360), S(300, 440));
  check('The next object takes the width last set', (await width()) === 9, String(await width()));
  await W(() => window.vectorforge.keys.run('file.prefs')); await wait(300);
  await W(() => [...document.querySelectorAll('.prefs-nav button')].find((x) => /^Editing|^Behaviou?r/.test(x.textContent.trim()))?.click()); await wait(300);
  const k2 = await keepBox();
  await page.mouse.click(k2.x, k2.y); await wait(200);
  await page.keyboard.press('Escape'); await wait(300);
  await W(() => window.vectorforge.store.setSelection([])); await pick('rect'); await drag(S(360, 200), S(460, 300));
  check('Turned off again: 1 px', (await width()) === 1, String(await width()));
}

check('No page errors', errors.length === 0, errors.join('\n'));
await browser.close();
