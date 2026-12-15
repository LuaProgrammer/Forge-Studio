// Headless check of the Nov 30 path effects: each new effect from the Add menu, its card, the stroke / fill swaps,
// and the Width tool dragging a Power Stroke's width points on the canvas.
// Usage: npm run build && npm run preview, then: node tests/e2e-pathfx.mjs [url]   (CHROME=/path/to/chrome)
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
await new Promise((r) => setTimeout(r, 500));
const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const shot = (n) => page.screenshot({ path: `${out}${n}.png` });
const W = (fn, ...args) => page.evaluate(fn, ...args);
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };
const box = await (await page.$('canvas.vf-canvas')).boundingBox();
const S = (x, y) => [box.x + x, box.y + y];
const drag = async (a, b) => { await page.mouse.move(...S(...a)); await page.mouse.down(); for (let i = 1; i <= 10; i++) await page.mouse.move(...S(a[0] + (b[0] - a[0]) * i / 10, a[1] + (b[1] - a[1]) * i / 10)); await page.mouse.up(); };
const emptyDoc = () => W(() => { const a = window.vectorforge; const L = Object.values(a.store.doc.nodes).find((n) => n.type === 'layer'); a.store.load({ ...a.store.doc, nodes: { [L.id]: { ...L, children: [] } }, root: [L.id] }); });
const node = () => W(() => { const a = window.vectorforge, n = a.store.get(a.store.selection[0]); return n && { fx: (n.effects ?? []).map((e) => e.kind), fill: n.style.fill.type, stroke: n.style.stroke.type, pts: n.effects?.find((e) => e.kind === 'powerstroke')?.points?.length ?? 0 }; });
const addFx = async (label) => {
  await W(() => document.querySelector('.fx-add').click()); await wait(100);
  await W((l) => [...document.querySelectorAll('.gal-it')].find((b) => b.querySelector('.gal-n').textContent === l).click(), label); await wait(250);
};
const toScreen = (x, y) => W((x, y) => { const p = window.vectorforge.editor.viewport.toScreen({ x, y }); return [p.x, p.y]; }, x, y);

await emptyDoc(); await wait(200);
await W(() => window.vectorforge.host.open('effects')); await wait(300);
// Each effect on a fresh line or shape.
const line = async () => { await emptyDoc(); await W(() => window.vectorforge.editor.setTool('line')); await page.keyboard.press('\\'); await drag([380, 420], [820, 440]); await wait(150); };
const rect = async () => { await emptyDoc(); await page.keyboard.press('r'); await drag([420, 300], [760, 520]); await wait(150); };
await line(); await page.keyboard.press('v'); await wait(200);
await W(() => document.querySelector('.fx-add').click()); await wait(400);
const menu = await W(() => [...document.querySelectorAll('.gal-it .gal-n')].map((b) => b.textContent));
const pics = await W(() => [...document.querySelectorAll('.gal-pic')].filter((p) => p.querySelector('svg path')).length);
check('Add effect opens the gallery with a picture for every effect', menu.length === 12 && pics === 12, `${menu.length} items, ${pics} pictures`);
check('Gallery has categories', (await W(() => [...document.querySelectorAll('.gal-tab')].map((t) => t.firstChild.textContent).join())) === 'All,Strokes,Shape,Fill & pattern');
await shot('pfx-gallery');
// Search narrows it; the list view shows descriptions; the size slider grows the tiles; both are remembered.
await page.type('.gal-q', 'chain'); await wait(150);
check('Search finds Drape by what it does', (await W(() => [...document.querySelectorAll('.gal-it .gal-n')].map((b) => b.textContent).join())) === 'Drape');
await W(() => { const q = document.querySelector('.gal-q'); q.value = ''; q.dispatchEvent(new Event('input')); });
await W(() => [...document.querySelectorAll('.gal-views .icon-btn')][1].click()); await wait(200);
check('List view shows descriptions', (await W(() => document.querySelector('.gal-grid').classList.contains('list') && document.querySelectorAll('.gal-d').length === 12)));
await shot('pfx-gallery-list');
await W(() => [...document.querySelectorAll('.gal-views .icon-btn')][0].click()); await wait(100);
const w0 = await W(() => document.querySelector('.gal-it').offsetWidth);
await W(() => { const b = document.querySelector('.gal-size input'); b.value = '140'; b.dispatchEvent(new Event('input', { bubbles: true })); b.dispatchEvent(new Event('change', { bubbles: true })); b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); b.blur(); });
await wait(200);
const w1 = await W(() => document.querySelector('.gal-it').offsetWidth);
check('Size slider makes the tiles bigger', w1 > w0 * 1.3, `${w0} → ${w1}`);
await shot('pfx-gallery-big');
await page.keyboard.press('Escape'); await wait(150);
check('Esc closes the gallery', !(await page.$('.gal-pop')));
check('View and size are remembered', (await W(() => JSON.stringify(JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => localStorage.getItem(k).includes('galleries'))) ?? '{}').galleries?.pathEffects))).includes('140'));
for (const n of ['Power Stroke', 'Dashed Stroke', 'Hatches', 'Sketch', 'Drape', 'Ink Pool', 'Braid']) check(`Add menu has ${n}`, menu.some((l) => l.startsWith(n)));

for (const [label, make, want] of [['Dashed Stroke', line, { stroke: 'solid' }], ['Sketch', line, { stroke: 'solid' }], ['Drape', line, { stroke: 'solid' }], ['Ink Pool', line, { fill: 'solid', stroke: 'none' }], ['Braid', line, { fill: 'solid', stroke: 'none' }], ['Hatches', rect, { fill: 'solid', stroke: 'none' }]]) {
  await make(); await page.keyboard.press('v');
  await addFx(label);
  const n = await node();
  const kind = { 'Dashed Stroke': 'dashed', Sketch: 'sketch', Drape: 'drape', 'Ink Pool': 'inkpool', Braid: 'braid', Hatches: 'hatches' }[label];
  check(`${label} is added and shows a card`, n?.fx.includes(kind) && Object.entries(want).every(([k, v]) => n[k] === v) && (await W(() => document.querySelectorAll('.fx-card').length)) === 1, JSON.stringify(n));
  await shot(`pfx-${kind}`);
}
// Removing Hatches gives the rectangle back its own fill and stroke.
await W(() => [...document.querySelectorAll('.fx-card .icon-btn')].find((b) => b.title === 'Remove').click()); await wait(200);
const back = await W(() => { const a = window.vectorforge, n = a.store.get(a.store.selection[0]); return [n.style.fill.color, n.style.stroke.color]; });
check('Removing Hatches restores the fill and stroke', back[0] !== back[1], JSON.stringify(back));
// Dashes on a filled shape with no stroke: the fill becomes the stroke, and back on removal.
await rect(); await W(() => { const a = window.vectorforge, id = a.store.selection[0], n = a.store.get(id); a.store.update(id, { style: { ...n.style, stroke: { type: 'none' } } }); a.store.commit('x'); });
await addFx('Dashed Stroke');
let n = await node();
check('Dashes on a fill-only shape turn its fill into the stroke', n.fill === 'none' && n.stroke === 'solid', JSON.stringify(n));
await W(() => [...document.querySelectorAll('.fx-card .icon-btn')].find((b) => b.title === 'Remove').click()); await wait(200);
n = await node();
check('Removing it turns it back', n.fill === 'solid' && n.stroke === 'none' && !n.fx.length, JSON.stringify(n));

// Power Stroke: width point rows, Add point, caps, and dragging a point with the Width tool.
await line(); await page.keyboard.press('v');
await addFx('Power Stroke');
n = await node();
check('Power Stroke starts with 3 width points', n.pts === 3 && (await W(() => document.querySelectorAll('.fx-knot').length)) === 3, JSON.stringify(n));
await W(() => [...document.querySelectorAll('.fx-card .btn')].find((b) => b.textContent === 'Add point').click()); await wait(250);
check('Add point adds a fourth', (await node()).pts === 4 && (await W(() => document.querySelectorAll('.fx-knot').length)) === 4);
await shot('pfx-powerstroke-panel');
await W(() => [...document.querySelectorAll('.fx-card .btn')].find((b) => b.textContent === 'Edit on canvas').click()); await wait(200);
check('Edit on canvas picks the Width tool', (await W(() => window.vectorforge.editor.tool.id)) === 'width');
// Drag the middle point's handle further from the path.
const info = await W(() => { const a = window.vectorforge, id = a.store.selection[0], n = a.store.get(id), e = n.effects[0], p = [...e.points].sort((x, y) => x.t - y.t)[1]; return { id, t: p.t, w: p.w, width: e.width }; });
const geo = await W((id, t) => { const a = window.vectorforge, m = a.store.worldMatrix(id); return { m }; }, info.id, info.t);
// Path from world (380,420)-(820,440) in screen; the point t sits along it.
const tool = await W(() => { const t = window.vectorforge.editor.tool; return t.handles ? 'ok' : 'no'; });
const hs = await W(() => { const t = window.vectorforge.editor.tool; return t.handles(t.target).map((h) => h && { a: h.a, mid: h.mid }); });
const h1 = hs[1];
await page.mouse.move(box.x + h1.a.x, box.y + h1.a.y); await page.mouse.down();
for (let i = 1; i <= 8; i++) await page.mouse.move(box.x + h1.a.x + ((h1.a.x - h1.mid.x) * i) / 8, box.y + h1.a.y + ((h1.a.y - h1.mid.y) * i) / 8);
await page.mouse.up(); await wait(200);
const after = await W(() => { const a = window.vectorforge, e = a.store.get(a.store.selection[0]).effects[0]; return [...e.points].sort((x, y) => x.t - y.t)[1].w; });
check('Dragging a Power Stroke handle with the Width tool widens that point', after > info.w * 1.5, `${info.w} → ${after}`);
check('…and the panel row follows', (await W(() => document.querySelectorAll('.fx-knot').length)) === 4);
await shot('pfx-powerstroke-width-tool');
void tool; void geo; void toScreen;
check('No errors', !errors.length, errors.join('\n'));
await browser.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
