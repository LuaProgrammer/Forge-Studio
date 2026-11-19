// Headless check of the Tools panel: 2 px side padding, 1 / 2 / 3 columns, combined tools (last used shown, hold
// 0.25 s for the rest), fill & stroke with swap and default, All Tools (on the panel = theme color, off = light gray,
// add and take off by dragging), and docking the panel at any gap of the main row.
// Usage: npm run build && npm run preview, then: node tests/e2e-toolbar.mjs [url]   (CHROME=/path/to/chrome)
import puppeteer from 'puppeteer-core';
const url = process.argv[2] ?? 'http://localhost:4173/';
const out = new URL('./__screens__/', import.meta.url).pathname;
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.stack ?? e.message}`));
await page.goto(url, { waitUntil: 'networkidle0' });
await page.evaluate(async () => { localStorage.clear(); const r = await navigator.storage.getDirectory(); for await (const [n] of r.entries()) await r.removeEntry(n, { recursive: true }); });
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForSelector('.home-page', { timeout: 3000 }).catch(() => {});
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
await wait(400);
const W = (fn, ...args) => page.evaluate(fn, ...args);
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };
const center = (q) => W((q) => { const r = document.querySelector(q).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, q);
const dragFromTo = async (a, b, steps = 12) => { await page.mouse.move(...a); await page.mouse.down(); for (let i = 1; i <= steps; i++) await page.mouse.move(a[0] + (b[0] - a[0]) * i / steps, a[1] + (b[1] - a[1]) * i / steps); await page.mouse.up(); await wait(150); };

// ── Padding and columns ──
const geo = () => W(() => { const t = document.querySelector('.toolbox'), r = t.getBoundingClientRect(), g = t.querySelector('.tb-grid').getBoundingClientRect(), b = [...t.querySelectorAll('.tool-btn')].map((x) => x.getBoundingClientRect()); const cols = new Set(b.map((x) => Math.round(x.left))).size; const gapX = b.length > 1 && cols > 1 ? Math.round(b[1].left - b[0].right) : null; const gapY = Math.round(b[cols].top - b[0].bottom); return { w: r.width, left: Math.round(g.left - r.left), right: Math.round(r.right - g.right), cols, gapX, gapY, square: b.every((x) => x.width === x.height) }; });
for (const n of [1, 2, 3]) {
  await W((n) => window.vectorforge.host.setTools({ toolsColumns: n }), n);
  await wait(150);
  const g = await geo();
  check(`${n} column${n > 1 ? 's' : ''}: 2 px padding both sides, square buttons, even gaps`, g.cols === n && g.left === 2 && g.right === 2 && g.square && (n === 1 || g.gapX === g.gapY), JSON.stringify(g));
}
await page.click('.tx-cols');
check('The column button cycles (3 → 1)', (await W(() => document.querySelector('.toolbox').dataset.cols)) === '1' && (await W(() => window.vectorforge.host.toolsColumns())) === 1);
await page.click('.tx-cols');
check('…and 1 → 2', (await W(() => document.querySelector('.toolbox').dataset.cols)) === '2');
await page.click('.tx-cols'); await page.click('.tx-cols');
await page.screenshot({ path: `${out}tx-1-panel.png`, clip: { x: 0, y: 80, width: 200, height: 760 } });

// ── Combined tools: hold 0.25 s, last used shown ──
const shapes = '.tool-btn[data-tool="rect"]';
const holdFor = async (q, ms) => { const [x, y] = await center(q); await page.mouse.move(x, y); await page.mouse.down(); await wait(ms); const open = !!(await page.$('.flyout')); return { open, x, y }; };
let h1 = await holdFor(shapes, 150);
check('Holding less than 0.25 s does not open the button\'s tools', !h1.open);
await wait(200);
check('Holding 0.25 s opens them', !!(await page.$('.flyout')));
await page.mouse.up();
await wait(100);
const flyItems = await W(() => [...document.querySelectorAll('.flyout .fly-item span')].map((s) => s.textContent));
check('Flyout lists the button\'s tools', flyItems.join() === 'Rectangle,Rounded Rectangle,Ellipse,Polygon,Star', flyItems.join());
await page.screenshot({ path: `${out}tx-2-flyout.png`, clip: { x: 0, y: 80, width: 360, height: 500 } });
const star = await W(() => { const b = [...document.querySelectorAll('.flyout .fly-item')].find((x) => x.textContent.includes('Star')).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; });
await page.mouse.click(...star);
await wait(150);
check('Picking a tool from the flyout makes it the one the button shows', (await W(() => window.vectorforge.editor.tool.id)) === 'star' && !!(await page.$('.tool-btn[data-tool="star"]')) && !(await page.$('.flyout')));
await W(() => window.vectorforge.editor.setTool('ellipse'));
await wait(100);
check('…also when the tool is chosen another way (shortcut)', !!(await page.$('.tool-btn[data-tool="ellipse"].active')));
check('The button has the small arrow', !!(await page.$('.tool-btn[data-tool="ellipse"] .tx-arrow')));

// Hold, slide onto a sub-tool and let go: that tool is chosen, nothing is dragged or rearranged.
{
  const [bx, by] = await center('.tool-btn[data-tool="ellipse"]');
  const before = await W(() => localStorage.getItem('vf.prefs'));
  await page.mouse.move(bx, by); await page.mouse.down(); await wait(400);
  const poly = await W(() => { const b = [...document.querySelectorAll('.flyout .fly-item')].find((x) => x.textContent.includes('Polygon')).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; });
  for (let i = 1; i <= 8; i++) await page.mouse.move(bx + (poly[0] - bx) * i / 8, by + (poly[1] - by) * i / 8);
  const hot = await W(() => document.querySelector('.fly-item.hot')?.textContent ?? '');
  check('Sliding over the flyout highlights the hovered tool and shows no drag ghost', hot.includes('Polygon') && !(await page.$('.drag-ghost')));
  await page.mouse.up(); await wait(150);
  check('Letting go over a sub-tool selects it', (await W(() => window.vectorforge.editor.tool.id)) === 'polygon' && !(await page.$('.flyout')));
  check('…and the panel was not rearranged', !!(await page.$('.tool-btn[data-tool="polygon"]')));
  // Without All Tools open, a button can't be dragged.
  const [hx, hy] = await center('.tool-btn[data-tool="hand"]');
  const order0 = await W(() => [...document.querySelectorAll('.tb-grid .tool-btn')].map((b) => b.dataset.tool).join());
  await dragFromTo([hx, hy], [hx, hy - 120]);
  check('Tools cannot be dragged while All Tools is closed', order0 === await W(() => [...document.querySelectorAll('.tb-grid .tool-btn')].map((b) => b.dataset.tool).join()) && before !== undefined);
}
for (const n of [1, 2, 3]) {
  const sq = await W(() => { const f = document.querySelector('.toolbox .fs-fill').getBoundingClientRect(), st = document.querySelector('.toolbox .fs-stroke').getBoundingClientRect(); return [f.width, f.height, st.width, st.height].map(Math.round); });
  check(`Fill and stroke are 1:1 squares (${n} column${n > 1 ? 's' : ''})`, sq[0] === sq[1] && sq[2] === sq[3], JSON.stringify(sq));
  await page.click('.tx-cols'); await wait(120);
}
check('The fill & stroke widget fills the panel width', await W(() => { const t = document.querySelector('.toolbox'), f = document.querySelector('.toolbox .fs-widget'); const tr = t.getBoundingClientRect(), fr = f.getBoundingClientRect(); return Math.abs(fr.width - (tr.width - 4)) <= 1; }));
// ── Fill & stroke ──
check('Fill & stroke under a separator; in one column swap (right) and default (left) sit on top', await W(() => {
  const sep = document.querySelector('.toolbox .tx-sep'), fs = document.querySelector('.toolbox .fs-widget');
  if (!sep || !fs || !(sep.compareDocumentPosition(fs) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
  const r = fs.getBoundingClientRect(), sw = fs.querySelector('.fs-swap').getBoundingClientRect(), df = fs.querySelector('.fs-default').getBoundingClientRect();
  return sw.left > r.left + r.width / 2 && sw.bottom < r.top + r.height / 2 && df.right < r.left + r.width / 2 && df.bottom < r.top + r.height / 2;
}));
await W(() => window.vectorforge.editor.currentStyle = { ...window.vectorforge.editor.currentStyle, fill: { type: 'solid', color: '#ff0000', alpha: 1 }, stroke: { type: 'solid', color: '#00ff00', alpha: 1 } });
await page.click('.toolbox .fs-swap');
check('Swap switches fill and stroke', (await W(() => window.vectorforge.editor.currentStyle.fill.color)) === '#00ff00');
await page.click('.toolbox .fs-default');
check('Default resets to white fill, black stroke', (await W(() => { const s = window.vectorforge.editor.currentStyle; return s.fill.color + s.stroke.color; })) === '#ffffff#000000');

// ── All Tools ──
await page.click('.tx-all');
await wait(150);
const colors = await W(() => ({ on: getComputedStyle(document.querySelector('.tx-tool.on')).color, off: [...document.querySelectorAll('.tx-tool:not(.on)')].map((t) => getComputedStyle(t).color), accent: getComputedStyle(document.documentElement).getPropertyValue('--accent-hi').trim(), n: document.querySelectorAll('.tx-tool').length }));
check('All Tools lists every tool; tools on the panel in the theme color, the Radial Menu tool (not on it by default) in light gray', colors.n === 37 && colors.off.length === 1 && colors.off[0] === 'rgb(191, 191, 191)' && colors.on === await W(() => { const d = document.createElement('i'); d.style.color = 'var(--accent-hi)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; }), JSON.stringify(colors));
await page.click('.tx-tool[data-tool="radial"]');
await wait(150);
check('Clicking a gray tool adds it to the panel', !!(await page.$('.tb-grid .tool-btn[data-tool="radial"]')) && (await W(() => document.querySelector('.tx-tool[data-tool="radial"]').classList.contains('on'))));
await page.screenshot({ path: `${out}tx-3-alltools.png` });
// Take Hand off: drag its button onto All Tools.
await W(() => window.vectorforge.editor.setTool('select'));
await wait(100);
const handBtn = await center('.tool-btn[data-tool="hand"]');
const drawerPt = await center('.tx-drawer-grid');
await dragFromTo(handBtn, drawerPt);
const off = await W(() => ({ onPanel: !!document.querySelector('.tb-grid [data-tool="hand"]'), hidden: JSON.parse(localStorage.getItem('vf.prefs')).toolHidden, color: getComputedStyle(document.querySelector('.tx-tool[data-tool="hand"]')).color }));
check('Dragging a tool onto All Tools takes it off the panel; it turns light gray (25 % less than white)', !off.onPanel && off.hidden?.includes('hand') && off.color === 'rgb(191, 191, 191)', JSON.stringify(off));
await page.screenshot({ path: `${out}tx-4-alltools-off.png` });
// All Tools can be moved; its spot is remembered, unless dropped near the Tools panel.
{
  const hd = await (await page.$('.tx-drawer-head')).boundingBox();
  await page.mouse.move(hd.x + 30, hd.y + 10); await page.mouse.down(); await page.mouse.move(hd.x + 600, hd.y + 200, { steps: 8 }); await page.mouse.up(); await wait(100);
  const pos = await W(() => JSON.parse(localStorage.getItem('vf.prefs')).allToolsPos);
  check('Moving All Tools remembers where it is', !!pos && pos.x > 500, JSON.stringify(pos));
  await page.click('.tx-all'); await wait(100); await page.click('.tx-all'); await wait(150);
  const at = await W(() => document.querySelector('.tx-drawer').getBoundingClientRect().left);
  check('…and reopens there', Math.abs(at - pos.x) < 2, String(at));
  const tb = await W(() => document.querySelector('.toolbox').getBoundingClientRect().right);
  const hd2 = await (await page.$('.tx-drawer-head')).boundingBox();
  await page.mouse.move(hd2.x + 30, hd2.y + 10); await page.mouse.down(); await page.mouse.move(tb + 40, hd2.y + 10, { steps: 8 }); await page.mouse.up(); await wait(100);
  check('Dropped near the Tools panel it goes back beside it and forgets the spot', !(await W(() => JSON.parse(localStorage.getItem('vf.prefs')).allToolsPos)));
}
// In 3 columns the All Tools drawer opens beside the whole panel, not over it.
{
  await page.click('.tx-all'); await wait(100); // close
  await page.click('.tx-cols'); await page.click('.tx-cols'); await wait(150); // 1 → 2 → 3
  await page.click('.tx-all'); await wait(150);
  const g = await W(() => { const t = document.querySelector('.toolbox').getBoundingClientRect(), d = document.querySelector('.tx-drawer').getBoundingClientRect(); return { cols: document.querySelector('.toolbox').dataset.cols, clear: d.left >= t.right - 0.5 || d.right <= t.left + 0.5 }; });
  check('With 3 columns the 3-dot menu opens beside the panel', g.cols === '3' && g.clear, JSON.stringify(g));
  await page.click('.tx-cols'); await wait(150); // back to 1
  if (!(await page.$('.tx-drawer'))) await page.click('.tx-all');
  await wait(150);
}
// Put it back by dragging it onto the panel, onto the Selection button (joins it).
const handItem = await center('.tx-tool[data-tool="hand"]');
const selBtn = await center('.tool-btn[data-tool="select"]');
await dragFromTo(handItem, selBtn);
check('Dragging from All Tools onto a button adds the tool into that button', await W(() => { const b = document.querySelector('.tool-btn[data-tool="select"]'); return b.classList.contains('has-more') && !JSON.parse(localStorage.getItem('vf.prefs')).toolHidden; }));
check('…and All Tools shows it in the theme color again', (await W(() => document.querySelector('.tx-tool[data-tool="hand"]')?.classList.contains('on'))) === true);
// Click an off-panel tool to add it.
await W(() => { const p = JSON.parse(localStorage.getItem('vf.prefs')); });
await page.keyboard.press('Escape');
await W(() => window.vectorforge.toolbox.resetLayout());

// ── Docking anywhere on the row ──
const grip = await (await page.$('.bar-grip.tools')).boundingBox();
const slotAfterDrag = async (x) => { await dragFromTo([grip.x + grip.width / 2, grip.y + 4], [x, 400], 16); return W(() => { const w = document.querySelector('.bar-wrap.tools'); return { slot: w.dataset.slot, at: w.dataset.at, float: w.classList.contains('floating') }; }); };
const gap = await W(() => ({ strip: document.querySelector('.qstrip').getBoundingClientRect().right, center: document.querySelector('.main > .center').getBoundingClientRect().right }));
let r = await slotAfterDrag(gap.strip);
check('Docks between the panel strip and the right dock', r.slot === '3' && !r.float, JSON.stringify(r));
const order = await W(() => [...document.querySelector('.main').children].filter((c) => c.offsetWidth).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map((c) => (c.classList.contains('strip') ? 'strip' : c.className.split(' ').slice(0, 2).join('.'))));
check('…and sits there in the row', order.indexOf('bar-wrap.tools') === order.indexOf('strip') + 1, order.join(' | '));
await page.screenshot({ path: `${out}tx-5-docked-between.png` });
const g2 = await (await page.$('.bar-grip.tools')).boundingBox();
await dragFromTo([g2.x + g2.width / 2, g2.y + 4], [gap.center - 2, 400], 16);
r = await W(() => document.querySelector('.bar-wrap.tools').dataset.slot);
check('Docks between the canvas and the panel strip', r === '2', r);
const g3 = await (await page.$('.bar-grip.tools')).boundingBox();
await dragFromTo([g3.x + g3.width / 2, g3.y + 4], [700, 400], 16);
check('Drops away from a gap float', await W(() => document.querySelector('.bar-wrap.tools').classList.contains('floating')));
await W(() => window.vectorforge.host.dock('layers', 'left'));
await wait(150);
const leftEdge = await W(() => document.querySelector('.dock.left').getBoundingClientRect().right);
const g4 = await (await page.$('.bar-grip.tools')).boundingBox();
await dragFromTo([g4.x + g4.width / 2, g4.y + 4], [leftEdge + 3, 400], 16);
r = await W(() => ({ slot: document.querySelector('.bar-wrap.tools').dataset.slot, cols: document.querySelector('.toolbox').dataset.cols }));
check('Docks between the left dock and the canvas, keeping its columns', r.slot === '1' && r.cols === '1', JSON.stringify(r));
await page.screenshot({ path: `${out}tx-6-docked-left-of-canvas.png` });
await W(() => window.vectorforge.host.resetWorkspace());
await wait(150);
check('Reset Workspace puts it back on the left edge', (await W(() => document.querySelector('.bar-wrap.tools').dataset.slot)) === '0');

check('No page errors', errors.length === 0, errors.join('\n'));
await browser.close();
process.exit(fails ? 1 : 0);
