// Headless check of the Part 3 list: the contextual bar (hidden off screen, arranging greyed items, removing
// items by menu or by dragging them out), canvas scroll bars, the desk checks lining up after a pan, handle looks,
// path operations refusing groups, artboards (tool, duplicate, snapping label, export of each) and Color Halftone.
// Usage: npm run build && npm run preview, then: node tests/e2e-part3.mjs [url]   (CHROME=/path/to/chrome)
import puppeteer from 'puppeteer-core';
const url = process.argv[2] ?? 'http://localhost:4173/';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 860 });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.stack ?? e.message}`));
await page.goto(url, { waitUntil: 'networkidle0' });
await page.evaluate(async () => { localStorage.clear(); const r = await navigator.storage.getDirectory(); for await (const [n] of r.entries()) await r.removeEntry(n, { recursive: true }); });
await page.reload({ waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
await wait(400);
const W = (fn, ...args) => page.evaluate(fn, ...args);
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };

await W(() => { const a = window.vectorforge; const L = Object.values(a.store.doc.nodes).find((n) => n.type === 'layer'); a.store.load({ ...a.store.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] }); const vp = a.editor.viewport; vp.zoom = 1; vp.panX = 60; vp.panY = 40; a.editor.requestRender(); });
await wait();
const box = await (await page.$('canvas.vf-canvas')).boundingBox();
const S = (x, y) => [box.x + x + 60, box.y + y + 40];
const drag = async (a, b, n = 10, mods = []) => { for (const m of mods) await page.keyboard.down(m); await page.mouse.move(...S(...a)); await page.mouse.down(); for (let i = 1; i <= n; i++) await page.mouse.move(...S(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n)); await page.mouse.up(); for (const m of mods) await page.keyboard.up(m); };
await page.keyboard.press('r'); await wait(80);
await drag([100, 100], [200, 200]); await wait(80);
await drag([260, 100], [360, 200]); await wait(80);
await page.keyboard.press('s'); await wait();

// ── Contextual bar
check('Bar shows under the selection', await W(() => !document.querySelector('.taskbar').hidden));
await W(() => { const vp = window.vectorforge.editor.viewport; vp.panX = -5000; window.vectorforge.editor.requestRender(); }); await wait();
check('Bar hides when the selection is out of view', await W(() => document.querySelector('.taskbar').hidden));
await W(() => { const vp = window.vectorforge.editor.viewport; vp.panX = 60; window.vectorforge.editor.requestRender(); }); await wait();
await W(() => window.vectorforge.taskbar.setEditing(true)); await wait();
check('Arranging: greyed-out items can be picked up', await W(() => { const b = document.querySelector('.taskbar .tb-item.disabled'); return !b || getComputedStyle(b).pointerEvents !== 'none'; }));
{
  // A wide field lights up all the cells it would cover.
  const f = await page.$('.taskbar .tb-prop[data-id="prop:opacity"]');
  const fb = await f.boundingBox();
  await page.mouse.move(fb.x + 6, fb.y + fb.height / 2); await page.mouse.down();
  await page.mouse.move(fb.x + 6, fb.y + fb.height / 2 + 30, { steps: 4 });
  const lit = await W(() => document.querySelectorAll('.taskbar .tb-slot.hot, .taskbar .tb-slot.bad').length);
  await page.mouse.up(); await wait();
  check('A three-cell field lights up three cells', lit === 3, String(lit));
  // Dragged out of the bar: taken off.
  const g = await page.$('.taskbar .tb-prop[data-id="prop:stroke"]');
  const gb = await g.boundingBox();
  await page.mouse.move(gb.x + 6, gb.y + gb.height / 2); await page.mouse.down();
  await page.mouse.move(gb.x + 6, gb.y - 200, { steps: 6 }); await page.mouse.up(); await wait();
  check('Dragging an item out of the bar removes it', await W(() => !window.vectorforge.prefs().taskbar.items.includes('prop:stroke')));
}
await W(() => window.vectorforge.taskbar.setEditing(false)); await wait();
{
  const it = await page.$('.taskbar .tb-item[data-id="object.lock"]');
  const ib = await it.boundingBox();
  await page.mouse.click(ib.x + ib.width / 2, ib.y + ib.height / 2, { button: 'right' }); await wait();
  await W(() => [...document.querySelectorAll('.cm .cm-item, .cm button, .cm div')].find((e) => e.textContent?.trim() === 'Remove from the bar')?.click());
  await wait();
  check('Right-click › Remove from the bar', await W(() => !window.vectorforge.prefs().taskbar.items.includes('object.lock')));
}

// ── Scroll bars
check('Scroll bars on the canvas', await W(() => !!document.querySelector('.cv-sb.h > i') && !!document.querySelector('.cv-sb.v > i')));
{
  const th = await (await page.$('.cv-sb.h > i')).boundingBox();
  const p0 = await W(() => window.vectorforge.editor.viewport.panX);
  await page.mouse.move(th.x + th.width / 2, th.y + th.height / 2); await page.mouse.down(); await page.mouse.move(th.x + th.width / 2 + 60, th.y + th.height / 2, { steps: 4 }); await page.mouse.up(); await wait();
  check('Dragging the horizontal thumb scrolls the view', (await W(() => window.vectorforge.editor.viewport.panX)) < p0);
  await W(() => { const vp = window.vectorforge.editor.viewport; vp.panX = 60; vp.panY = 40; window.vectorforge.editor.requestRender(); }); await wait();
}

// ── Handle looks
await W(() => { window.vectorforge.setPrefs({ canvas: { handleSize: 1, centerSize: 1, cue: 'box', looks: { node: { mode: 'black', outline: true, outlineWidth: 1.5, size: 1.5, shadow: true } } } }); });
check('Handle looks are kept in Preferences', await W(() => window.vectorforge.prefs().canvas.looks.node.mode === 'black'));

// ── Path operations refuse groups
await W(() => { const s = window.vectorforge.store; s.setSelection(Object.values(s.doc.nodes).filter((n) => n.type === 'rect').map((n) => n.id)); window.vectorforge.keys.run('object.group'); });
await page.keyboard.press('r'); await wait(80);
await drag([420, 100], [500, 200]); await wait(80);
await page.keyboard.press('s'); await wait();
const before = await W(() => Object.keys(window.vectorforge.store.doc.nodes).length);
await W(() => { const s = window.vectorforge.store; s.setSelection(Object.values(s.doc.nodes).filter((n) => n.type === 'group' || (n.type === 'rect' && s.get(n.parent).type === 'layer')).map((n) => n.id)); window.vectorforge.keys.run('path.union'); });
await wait();
check('Union with a group selected changes nothing', (await W(() => Object.keys(window.vectorforge.store.doc.nodes).length)) === before && await W(() => Object.values(window.vectorforge.store.doc.nodes).some((n) => n.type === 'group')));

// ── Artboards
await page.keyboard.down('Shift'); await page.keyboard.press('O'); await page.keyboard.up('Shift'); await wait();
check('Artboard tool (Shift+O)', (await W(() => window.vectorforge.editor.tool.id)) === 'artboard');
await drag([620, 0], [820, 150]); await wait();
check('Dragging on empty canvas makes an artboard', (await W(() => window.vectorforge.store.doc.artboards?.length)) === 1);
await W(() => window.vectorforge.editor.tool.duplicate()); await wait();
check('Duplicate an artboard', (await W(() => window.vectorforge.store.doc.artboards?.length)) === 2);
await W(() => { window.vectorforge.editor.tool.picked = 'page'; }); await drag([256, 256], [300, 256], 10, ['Alt']); await wait();
check('Alt+drag the page copies it with its artwork', await W(() => { const s = window.vectorforge.store; return s.doc.artboards.length === 3 && Object.values(s.doc.nodes).filter((n) => n.type === 'group').length === 2; }));
await page.keyboard.press('Delete'); await wait();
check('Delete removes the picked artboard', (await W(() => window.vectorforge.store.doc.artboards?.length)) === 2);
await W(() => window.vectorforge.keys.run('edit.undo')); await wait();
check('Undo brings it back', (await W(() => window.vectorforge.store.doc.artboards?.length)) === 3);
check('The tool controls bar shows the artboard fields', await W(() => !!document.querySelector('.cb-abname') && !!document.querySelector('.cb-abpick')));
// Snapping onto an artboard says so
await page.keyboard.press('s'); await wait();
const lbl = await W(() => { const a = window.vectorforge, s = a.store; s.setSelection([Object.values(s.doc.nodes).find((n) => n.type === 'rect' && s.get(n.parent).type === 'layer').id]); s.emit('selection'); a.editor.snapper.prepare(s.selection, a.editor.viewport.visibleWorld()); const b = a.selectionBounds(); const r = a.editor.snapper.snapRect({ ...b, x: 623, y: 300 }, 1); return r.hint?.text ?? ''; });
check('Snapping to an artboard is labelled', /artboard/i.test(lbl), lbl);
// Export: an Artboard area, and every artboard in Batch
await W(() => window.vectorforge.keys.run('file.export')); await wait(500);
await W(() => [...document.querySelectorAll('.xp2 button')].find((x) => x.textContent === 'Single File')?.click()); await wait(300);
await W(() => [...document.querySelectorAll('.xp2 button')].find((x) => x.textContent === 'Artboard')?.click()); await wait(500);
check('Export › Artboard area with a picker', await W(() => document.querySelectorAll('.xp-abpick option').length === 4));
await W(() => [...document.querySelectorAll('.xp2 button')].find((x) => x.textContent === 'Batch Export')?.click()); await wait(300);
await W(() => [...document.querySelectorAll('.xp2 button')].find((x) => x.textContent === 'Artboards')?.click()); await wait(1200);
const thumbs = await W(() => [...document.querySelectorAll('.xp-item img')].map((i) => [i.naturalWidth, i.naturalHeight]));
check('Batch › Artboards lists every artboard', thumbs.length === 4, JSON.stringify(thumbs));
check('Previews keep the artboard’s proportions', thumbs.some(([w, h]) => w && h && Math.abs(w / h - 200 / 150) < 0.05), JSON.stringify(thumbs));
await page.keyboard.press('Escape'); await wait();

// ── Color Halftone
await W(() => { const s = window.vectorforge.store; s.setSelection([Object.values(s.doc.nodes).find((n) => n.type === 'rect' && s.get(n.parent).type === 'layer').id]); window.vectorforge.keys.run('effect.colorHalftone'); });
await wait(600);
// The menu opens the Halftone panel; Apply puts it on.
await W(() => [...document.querySelectorAll('.panel-body.halftone button')].find((b) => /Apply/.test(b.textContent))?.click());
await wait(600);
check('Color Halftone turns on and draws', await W(() => { const a = window.vectorforge, n = a.store.get(a.store.selection[0]); return !!n.style.halftone?.on && a.editor.renderer.halftones.size > 0; }));
check('Its settings show in Effects', await W(() => [...document.querySelectorAll('.panel-body')].some((p) => /Max\. radius/.test(p.textContent ?? ''))));

check('No page errors', errors.length === 0, errors.join('\n'));
await browser.close();
process.exit(fails ? 1 : 0);
