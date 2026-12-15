// Headless check: drawing tools refuse to draw on a locked layer (not-allowed cursor, a notice), pastes go elsewhere.
// Usage: npm run build && npm run preview, then: node tests/e2e-locked.mjs [url]   (CHROME=/path/to/chrome)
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
const count = () => W(() => Object.values(window.vectorforge.store.doc.nodes).filter((n) => n.type !== 'layer').length);
const lockActive = (on) => W((on) => { const s = window.vectorforge.store; s.update(s.activeLayer, { locked: on }); s.commit('lock'); s.emit('structure'); }, on);
await emptyDoc(); await wait(200);
await lockActive(true); await wait(150);
for (const [tool, keys] of [['rect'], ['ellipse'], ['polygon'], ['star'], ['shapes'], ['line'], ['spiral'], ['arc'], ['pencil'], ['calligraphy'], ['text'], ['pen'], ['curvature'], ['bucket']]) {
  await W((t) => window.vectorforge.editor.setTool(t), tool); await wait(80);
  const before = await count();
  await page.mouse.move(...S(500, 400)); await wait(60);
  const cursor = await W(() => document.querySelector('canvas.vf-canvas').style.cursor);
  await drag([500, 400], [640, 520]);
  await page.mouse.click(...S(700, 450)); await wait(120);
  const after = await count();
  check(`${tool}: nothing drawn on a locked layer, not-allowed cursor`, after === before && cursor === 'not-allowed', `${before} → ${after}, cursor ${cursor}`);
  void keys;
}
check('A notice says the layer is locked', await W(() => document.body.textContent.includes('is locked: unlock it')));
await shot('lock-refused');
await page.keyboard.press('Escape');
// Unlocked again: drawing works.
await lockActive(false); await W(() => window.vectorforge.editor.setTool('rect')); await wait(100);
const b0 = await count();
await page.mouse.move(...S(500, 400)); await drag([500, 400], [640, 520]); await wait(150);
check('Unlocked: the rectangle is drawn', (await count()) === b0 + 1);
// A paste while the active layer is locked goes into another (unlocked) layer.
await W(() => { const a = window.vectorforge, s = a.store; a.keys.run('select.all'); a.keys.run('edit.copy'); });
await W(() => { const s = window.vectorforge.store; const L = s.activeLayer; s.setSelection([]); window.__locked = L; s.update(L, { locked: true }); s.commit('lock'); });
await W(() => window.vectorforge.keys.run('edit.paste')); await wait(250);
const pasted = await W(() => { const s = window.vectorforge.store; return { sel: s.selection.length, inLocked: s.selection.some((id) => s.layerOf(id) === window.__locked), active: s.activeLayer !== window.__locked }; });
check('Paste with a locked active layer lands in another layer', pasted.sel > 0 && !pasted.inLocked && pasted.active, JSON.stringify(pasted));
check('No errors', !errors.length, errors.join('\n'));
await browser.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
