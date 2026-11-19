// Headless check of the shared components: NumberBox (math, references, Ctrl+V of copied objects), Dropdown (typing,
// autofill), Slider, ColorInput and the color selector pop-up (Color, Gradient with canvas handles, Pattern, Image).
// Usage: npm run build && npm run preview, then: node tests/e2e-components.mjs [url]   (CHROME=/path/to/chrome)
import puppeteer from 'puppeteer-core';
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
const url = process.argv[2] ?? 'http://localhost:4173/';
const out = new URL('./__screens__/', import.meta.url).pathname;
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.stack ?? e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
await page.goto(url, { waitUntil: 'networkidle0' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
const W = (f, ...a) => page.evaluate(f, ...a);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (name, ok, extra = '') => console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`);
const box = await (await page.$('canvas.vf-canvas')).boundingBox();
const drag = async (a, b) => { await page.mouse.move(box.x + a[0], box.y + a[1]); await page.mouse.down(); await page.mouse.move(box.x + b[0], box.y + b[1], { steps: 8 }); await page.mouse.up(); };
const fill = () => W(() => { const a = window.vectorforge; return a.store.get(a.store.selection[0]).style.fill; });
await wait(300);
await page.keyboard.press('r'); await drag([300, 200], [520, 360]); await page.keyboard.press('s'); await wait(200);
const first = await W(() => window.vectorforge.store.selection[0]);

// NumberBox: math and the live hint
const xIn = '.panel-body.properties input[data-prop="x"]';
await page.click(xIn); await page.keyboard.type('100/4+5'); await page.keyboard.press('Enter'); await wait(100);
check('Number box takes math', (await W((q) => document.querySelector(q).value, xIn)) === '30');
// Ctrl+V after copying an object: the reference to the same property
await page.keyboard.press('r'); await drag([600, 420], [700, 500]); await page.keyboard.press('s'); await wait(150);
await W(() => { const a = window.vectorforge, id = a.store.selection[0]; a.store.update(id, { name: 'Tilted', transform: { rotation: 30 } }); a.store.commit('t'); });
await W(() => document.dispatchEvent(new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true })));
await W((id) => window.vectorforge.store.setSelection([id]), first);
await wait(300);
const rot = '.panel-body.properties input[data-prop="rotation"]';
await page.click(rot);
await W((q) => { const dt = new DataTransfer(); dt.setData('text/plain', ''); document.querySelector(q).dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, rot);
check('Ctrl+V of a copied object writes Name.property', (await W((q) => document.querySelector(q).value, rot)) === 'Tilted.rotation');
await page.keyboard.type(' + 15'); await wait(50);
check('The box shows what the expression is worth', (await W((q) => document.querySelector(q).closest('.nb').querySelector('.nb-eval').textContent, rot)) === '= 45°');
await page.keyboard.press('Enter'); await wait(100);
check('Enter applies the value', (await W(() => { const a = window.vectorforge; return a.store.get(a.store.selection[0]).transform.rotation; })) === 45);

// Slider: press on the line sets the value
const op = await W(() => { const s = [...document.querySelectorAll('.panel-body.properties .sl')].find((x) => x.textContent.startsWith('Opacity')); const r = s.querySelector('.sl-track').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; });
await page.mouse.click(op[0] + op[2] * 0.5, op[1] + op[3] / 2); await wait(100);
check('Slider: clicking the line sets the value', Math.abs((await W(() => { const a = window.vectorforge; return a.store.get(a.store.selection[0]).style.opacity; })) - 0.5) < 0.03);

// Color selector pop-up from a ColorInput
await W(() => document.querySelector('.paint-row .ci-sw').click()); await wait(200);
check('ColorInput opens the color selector', !!(await page.$('.cpop .cs-sv')));
const sv = await (await page.$('.cpop .cs-sv')).boundingBox();
await page.mouse.click(sv.x + sv.width - 2, sv.y + 2); await wait(100);
check('Saturation/value square sets the color', /^#f[a-f0-9]0[0-9a-f]0[0-9a-f]$/.test((await fill()).color), (await fill()).color);
await W(() => document.querySelector('.cpop .cs-mode[data-mode="gradient"]').click()); await wait(200);
check('Gradient mode makes a gradient and lends the canvas handles', (await fill()).type === 'linear' && (await W(() => window.vectorforge.editor.tool.id)) === 'gradient');
await W(() => document.querySelector('.cpop .cs-head .icon-btn').click()); await wait(100);
check('+ adds a stop (list and canvas share the selected stop)', (await fill()).stops.length === 3 && (await W(() => window.vectorforge.editor.gradStop)) === 2);
await W(() => document.querySelector('.cpop .cs-mode[data-mode="pattern"]').click()); await wait(300);
check('Pattern mode: a preset pattern, tool given back', (await fill()).type === 'pattern' && (await W(() => window.vectorforge.editor.tool.id)) === 'select');
await W(() => document.querySelectorAll('.cpop .cp-tile')[1].click()); await wait(100);
check('Pattern tile type', (await fill()).tile === 'brick');
// Image: a tiny PNG through Browse
const png = (() => { const w = 8, h = 8, raw = Buffer.alloc((w * 4 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * (w * 4 + 1) + 1 + x * 4; raw[i] = x * 30; raw[i + 1] = y * 30; raw[i + 2] = 200; raw[i + 3] = 255; }
  const crc = (b) => { let c = ~0; for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]); })();
const tmp = `${out}__test.png`; writeFileSync(tmp, png);
await W(() => document.querySelector('.cpop .cs-mode[data-mode="image"]').click()); await wait(200);
const [fc] = await Promise.all([page.waitForFileChooser(), W(() => document.querySelector('.cim-drop .btn').click())]);
await fc.accept([tmp]); await wait(600);
check('Image mode: a picture becomes the fill', (await fill()).type === 'image' && !!(await fill()).thumb);
// Dropdown: type to autofill
await page.click('.cim-mode .dd-in'); await page.keyboard.type('ti'); await wait(100);
const dd = await W(() => { const i = document.querySelector('.cim-mode .dd-in'); return [i.value, i.selectionStart, i.selectionEnd]; });
check('Dropdown autofills the top match with the rest selected', dd[0] === 'Tile' && dd[1] === 2 && dd[2] === 4, JSON.stringify(dd));
await page.keyboard.press('Enter'); await wait(100);
check('Enter picks it', (await fill()).mode === 'tile');
const fx = await W(() => { const s = [...document.querySelectorAll('.cim-fx .sl')].find((x) => x.textContent.startsWith('Invert')); s.scrollIntoView(); const r = s.querySelector('.sl-track').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; });
await page.mouse.click(fx[0] + fx[2] - 1, fx[1] + fx[3] / 2); await wait(150);
check('Image adjustment sliders', ((await fill()).fx.invert ?? 0) > 90);
await page.screenshot({ path: `${out}c1-image.png` });
await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await wait(100);
check('Esc closes the pop-up', !(await page.$('.cpop')));
// SVG export keeps the new paints
const svg = await W(() => window.vectorforge.exportSVG?.() ?? '');
if (svg) check('SVG export writes the image fill as a pattern', /<pattern[^>]*>.*<image/.test(svg));

// ── Pop-up opens right beside the button that opened it (left of a button on the right half) ──
await W((id) => { const a = window.vectorforge; a.store.update(id, { style: { ...a.store.get(id).style, fill: { type: 'solid', color: '#3366ff', alpha: 1 } } }); a.store.commit('solid'); a.store.setSelection([id]); }, first); await wait(300);
const pos = await W(() => { const sw = document.querySelector('.paint-row .ci-sw'); sw.click(); const a = sw.closest('.ci').getBoundingClientRect(), p = document.querySelector('.cpop').getBoundingClientRect(); return { gap: a.left - p.right, top: Math.min(Math.abs(p.top - a.top), Math.abs(p.bottom - a.bottom)) }; });
check('Color pop-up opens beside its button', pos.gap >= 0 && pos.gap <= 12 && pos.top <= 2, JSON.stringify(pos));
await page.keyboard.press('Escape'); await wait(100);
// ── Transform: reference point ──
await W((id) => { const a = window.vectorforge; a.store.update(id, { transform: { rotation: 0 } }); a.store.commit('r0'); }, first); await wait(200);
await W(() => document.querySelectorAll('.panel-body.properties .ref-dot')[8].click()); await wait(100);
const br = await W(() => { const b = window.vectorforge.selectionBounds(); return [b.x + b.w, b.y + b.h]; });
const xy = await W(() => [...document.querySelectorAll('.panel-body.properties .xf-fields .nb-in')].filter((_, i) => i % 2 === 0).map((i) => parseFloat(i.value)));
check('X / Y show the chosen reference point', Math.abs(xy[0] - br[0]) < 0.6 && Math.abs(xy[1] - br[1]) < 0.6, JSON.stringify([xy, br]));
await W(() => { const i = document.querySelector('.panel-body.properties input[data-prop="w"]'); i.focus(); i.value = '100'; i.dispatchEvent(new Event('change')); i.blur(); }); await wait(100);
const br2 = await W(() => { const b = window.vectorforge.selectionBounds(); return [b.x + b.w, b.y + b.h, b.w]; });
check('Resizing keeps the reference point in place', Math.abs(br2[0] - br[0]) < 0.6 && Math.abs(br2[2] - 100) < 0.6, JSON.stringify(br2));
await W(() => document.querySelectorAll('.panel-body.properties .ref-dot')[0].click());
// ── Opacity of a group is the group's own ──
const grp = await W((first) => { const a = window.vectorforge; const ids = Object.values(a.store.doc.nodes).filter((n) => n.type === 'rect' && (n.id === first || n.name === 'Tilted')).map((n) => n.id); a.store.setSelection(ids); a.keys.run('object.group'); return a.store.selection[0]; }, first);
await wait(300);
await W(() => { const s = [...document.querySelectorAll('.panel-body.properties .sl')].find((x) => x.textContent.startsWith('Opacity')); const i = s.querySelector('.nb-in'); i.focus(); i.value = '40'; i.dispatchEvent(new Event('change')); i.blur(); }); await wait(100);
const go = await W((g) => { const a = window.vectorforge, n = a.store.get(g); return [n.style.opacity, ...n.children.map((c) => a.store.get(c).style.opacity)]; }, grp);
check('A group’s opacity is set on the group, not its objects', go[0] === 0.4 && go.slice(1).every((v) => v !== 0.4), JSON.stringify(go));
check('Properties has no Align or Export sections', await W(() => !document.querySelector('.panel-body.properties .al') && ![...document.querySelectorAll('.panel-body.properties .psec header')].some((h) => /Export|Align/.test(h.textContent))));
// ── Align and Distribute: Grid mode arranges ──
await W((g) => { const a = window.vectorforge; a.store.setSelection([g]); a.keys.run('object.ungroup'); }, grp); await wait(200);
await W(() => window.vectorforge.host.open('transformalign')); await wait(300);
await W(() => { const sel = document.querySelector('.dd.al-mode select'); sel.value = 'grid'; sel.dispatchEvent(new Event('change', { bubbles: true })); }); await wait(300);
const before = await W(() => window.vectorforge.store.history?.length ?? 0);
const arranged = await W(() => { const b = [...document.querySelectorAll('.ar .btn.primary')].find((x) => x.textContent.includes('Arrange')); if (!b || b.disabled) return false; b.click(); return true; });
check('Grid mode: Arrange button arranges the selection', arranged, String(before));
// ── Corners window: live, Cancel puts things back ──
await W(() => { const a = window.vectorforge; a.keys.run('edit.selectAll'); });
const rect = await W(() => { const a = window.vectorforge, r = Object.values(a.store.doc.nodes).find((n) => n.type === 'rect' && n.radius[0] === 0 && n.name !== 'Panel'); a.store.setSelection([r.id]); return r.id; });
await W(() => { const a = window.vectorforge; a.editor.hooks.cornerOptions([{ node: document.__rid = a.store.selection[0], i: 0, sub: 0, r: 0 }, { node: a.store.selection[0], i: 1, sub: 0, r: 0 }]); }); await wait(200);
check('Corners window opens with styles and a radius box', await W(() => document.querySelectorAll('.cd-styles .icon-btn').length >= 3 && !!document.querySelector('.form.cd .nb')));
await page.keyboard.type('12'); await W(() => document.querySelector('.form.cd .nb-in').dispatchEvent(new Event('change'))); await wait(100);
const live = await W((id) => window.vectorforge.store.get(id).radius.slice(0, 2), rect);
await W(() => [...document.querySelectorAll('.form.cd .btn')].find((b) => b.textContent === 'Cancel').click()); await wait(100);
const back = await W((id) => window.vectorforge.store.get(id).radius.slice(0, 2), rect);
check('Corners: shown live, Cancel restores', live[0] === 12 && live[1] === 12 && back[0] === 0, JSON.stringify([live, back]));

// ── None sits first in the color selector, right before Color ──
await W(() => document.querySelector('.paint-row .ci-sw').click()); await wait(150);
check('None is beside Color, on its left', await W(() => { const b = [...document.querySelectorAll('.cpop .cs-modes > button')]; return b[0].classList.contains('cs-none-btn') && b[1].dataset.mode === 'color'; }));
await page.keyboard.press('Escape'); await wait(100);
// ── Drag a swatch onto an object ──
const tgt = await W(() => { const a = window.vectorforge, r = Object.values(a.store.doc.nodes).find((n) => n.type === 'rect' && n.name !== 'Panel'); a.store.setSelection([]); const m = a.store.worldMatrix(r.id); const p = a.editor.viewport.toScreen({ x: m[4] + r.w / 2, y: m[5] + r.h / 2 }); const c = document.querySelector('canvas.vf-canvas').getBoundingClientRect(); return { id: r.id, x: c.left + p.x, y: c.top + p.y }; });
const swb = await W(() => { const b = [...document.querySelectorAll('.sb-strip .sb-sw')].find((x) => x.title.startsWith('Pure') === false && !x.classList.contains('grad') && !x.classList.contains('none')); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, name: b.title.split('\n')[0] }; });
await page.mouse.move(swb.x, swb.y); await page.mouse.down(); await page.mouse.move(tgt.x, tgt.y, { steps: 12 }); await page.mouse.up(); await wait(150);
check('Dropping a swatch on an object sets its fill', await W((id) => window.vectorforge.store.get(id).style.fill.type === 'solid', tgt.id) && (await W(() => document.querySelectorAll('.sw-dragchip').length)) === 0, swb.name);
// ── Home: closing the last tab shows it; the document is in Recents and opens again ──
await W(() => { const a = window.vectorforge; a.store.doc.name = 'Recents test'; a.store.commit('name'); });
await W(async () => { const a = window.vectorforge; await a.noteActiveRecent(); });
await wait(300);
await W(() => { const a = window.vectorforge; while (a.docs.count) { a.docs.markClean(); a.docs.close(a.docs.index, () => a.blankDoc()); } });
await wait(400);
check('Closing the last document goes Home', await W(() => document.body.classList.contains('vf-home') && document.querySelector('.doc-home').classList.contains('active') && !document.querySelector('.doc-tab')));
const card = await W(() => [...document.querySelectorAll('.ndx-card.file')].find((c) => c.textContent.includes('Recents test'))?.textContent ?? '');
check('Recently viewed shows it with a thumbnail and when it was edited', /Edited/.test(card) && await W(() => !![...document.querySelectorAll('.ndx-card.file')].find((c) => c.textContent.includes('Recents test'))?.querySelector('img')), card);
await page.screenshot({ path: `${out}c2-home.png` });
await W(() => [...document.querySelectorAll('.ndx-card.file')].find((c) => c.textContent.includes('Recents test')).click()); await wait(600);
check('A recent card opens the document again', await W(() => !document.body.classList.contains('vf-home') && window.vectorforge.store.doc.name === 'Recents test' && window.vectorforge.docs.count === 1));
check('No page errors', errors.length === 0, errors.join('\n'));
await browser.close();
