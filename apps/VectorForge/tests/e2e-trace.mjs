// Headless check: Trace Bitmap follows the selection (images and other art), traces several at once, presets and
// modes run; number boxes follow a drag live; the Icon Boxes window's dropdowns keep their height when it grows.
// Usage: npm run build && npm run preview, then: node tests/e2e-trace.mjs [url]   (CHROME=/path/to/chrome)
import puppeteer from 'puppeteer-core';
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
await new Promise((r) => setTimeout(r, 400));
const W = (fn, ...args) => page.evaluate(fn, ...args);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };

// Two pictures (black disc, red square) and the sample art.
const ids = await W(async () => {
  const a = window.vectorforge, s = a.store;
  const pic = (draw) => { const c = document.createElement('canvas'); c.width = c.height = 120; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 120, 120); draw(x); return c.toDataURL(); };
  const mk = (name, url, tx) => { const asset = 'a' + Math.random().toString(36).slice(2); s.doc.assets[asset] = url; const L = s.activeLayer ?? s.doc.root[0]; const n = { id: 'img' + Math.random().toString(36).slice(2), name, type: 'image', parent: null, visible: true, locked: false, transform: { x: tx, y: 600, rotation: 0, scaleX: 1, scaleY: 1, skewX: 0, pivotX: 0, pivotY: 0 }, style: JSON.parse(JSON.stringify(Object.values(s.doc.nodes).find((q) => q.type !== 'layer')?.style ?? {})), rev: 0, w: 120, h: 120, asset, smoothing: true }; s.insert(n, L); return n.id; };
  const i1 = mk('Disc', pic((x) => { x.fillStyle = '#000'; x.beginPath(); x.arc(60, 60, 40, 0, 7); x.fill(); }), 0);
  const i2 = mk('Square', pic((x) => { x.fillStyle = '#d22'; x.fillRect(30, 30, 60, 60); }), 200);
  s.commit('pics');
  s.setSelection([i1]);
  return [i1, i2];
});
await W(() => window.vectorforge.keys.run('ext.traceBitmap'));
await wait(800);
const info1 = await W(() => document.querySelector('.trace-side .hint')?.textContent);
check('traces the selected image', /1 layer, 1 paths/.test(info1), info1);
// Select the other image too: the dialog follows and will trace both.
await W((ids) => window.vectorforge.store.setSelection(ids), ids);
await wait(800);
check('follows the selection (2 objects)', /Apply to 2/.test(await W(() => [...document.querySelectorAll('.trace .btn.primary')].pop()?.textContent)), await W(() => document.querySelector('.trace-which')?.textContent));
// Any art (not an image) traces too.
await W(() => { const s = window.vectorforge.store; const art = Object.values(s.doc.nodes).find((n) => n.type !== 'layer' && n.type !== 'image' && !n.parent?.startsWith?.('img')); s.setSelection([s.doc.root.flatMap((l) => s.get(l).children).find((id) => s.get(id).type !== 'image')]); });
await wait(1200);
check('traces other art from its picture', /layer/.test(await W(() => document.querySelector('.trace-side .hint')?.textContent)), await W(() => document.querySelector('.trace-side .hint')?.textContent));
// Every mode runs.
for (const m of ['edges', 'quantize', 'steps', 'colors', 'grays', 'centerline', 'pixel', 'brightness']) {
  await W((m) => { const dd = [...document.querySelectorAll('.trace-opts .field')].find((f) => f.textContent.startsWith('Mode')); const sel = dd.querySelector('select'); sel.value = m; sel.dispatchEvent(new Event('change', { bubbles: true })); }, m);
  await wait(400);
}
check('modes switch without errors', !errors.length, errors.join('\n'));
// Picking a preset shows its name and its settings; changing a setting afterwards shows Custom. The options aren't
// rebuilt (the same elements stay).
const presetSel = () => W(() => { const f = [...document.querySelectorAll('.trace-opts .field')].find((x) => x.textContent.startsWith('Preset')); return { text: f.querySelector('.dd-in').value, mode: [...document.querySelectorAll('.trace-opts .field')].find((x) => x.textContent.startsWith('Mode')).querySelector('.dd-in').value }; });
await W(() => { window.__optsEl = document.querySelector('.trace-opts .field'); const f = [...document.querySelectorAll('.trace-opts .field')].find((x) => x.textContent.startsWith('Preset')); const sel = f.querySelector('select'); sel.value = [...sel.options].find((o) => o.textContent === 'Pixel Art').value; sel.dispatchEvent(new Event('change', { bubbles: true })); });
await wait(300);
const p1 = await presetSel();
check('preset shows its name and its mode', p1.text === 'Pixel Art' && p1.mode === 'Pixel art', JSON.stringify(p1));
check('options are kept, not rebuilt', await W(() => window.__optsEl === document.querySelector('.trace-opts .field') && window.__optsEl.isConnected));
await W(() => { const cb = [...document.querySelectorAll('.trace-opts label.check')].find((l) => l.textContent === 'Curves').querySelector('input'); cb.checked = !cb.checked; cb.dispatchEvent(new Event('change')); });
await wait(200);
check('a changed setting shows Custom', (await presetSel()).text === 'Custom');
await W(() => { const f = [...document.querySelectorAll('.trace-opts .field')].find((x) => x.textContent.startsWith('Mode')); const sel = f.querySelector('select'); sel.value = 'brightness'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
await wait(300);
// A focused dropdown inside a scrolling frame takes the wheel; the frame doesn't scroll.
await W(() => { const f = document.querySelector('.trace-opts'); f.style.maxHeight = '120px'; f.scrollTop = 0; });
const dd = await page.$('.trace-opts .field .dd-in');
const ddb = await dd.boundingBox();
await dd.focus();
const before = await W(() => ({ v: [...document.querySelectorAll('.trace-opts .field')].find((f) => f.textContent.startsWith('Mode')).querySelector('select').value, st: document.querySelector('.trace-opts').scrollTop }));
for (const x of [ddb.x + 20, ddb.x + ddb.width - 6]) { await page.mouse.move(x, ddb.y + ddb.height / 2); await page.mouse.wheel({ deltaY: 100 }); await wait(150); }
const after = await W(() => ({ st: document.querySelector('.trace-opts').scrollTop, focused: document.activeElement?.classList.contains('dd-in') }));
check('focused dropdown keeps the wheel (frame stays put) and its focus', after.st === before.st && after.focused, JSON.stringify({ before, after }));
await W(() => { const f = document.querySelector('.trace-opts'); f.style.maxHeight = ''; document.activeElement?.blur(); });
await page.screenshot({ path: `${out}t1-trace.png` });
// Apply to both images.
await W((ids) => window.vectorforge.store.setSelection(ids), ids);
await wait(800);
await W(() => [...document.querySelectorAll('.trace .btn.primary')].pop().click());
await wait(1200);
const groups = await W(() => { const s = window.vectorforge.store; return s.selection.map((id) => s.get(id)).filter((n) => n?.type === 'group' && n.name.startsWith('Trace of')).length; });
check('applied to both images', groups === 2, String(groups));

// Number boxes follow a drag live even where the setter waits for the end (Export › Padding).
await W(() => window.vectorforge.keys.run('file.export')); await wait(500);
const inp = await page.$('.xp-pad input');
const bb = await inp.boundingBox();
await page.mouse.move(bb.x + 10, bb.y + bb.height / 2); await page.mouse.down();
for (let i = 1; i <= 8; i++) await page.mouse.move(bb.x + 10 + i * 6, bb.y + bb.height / 2);
const mid = await W(() => [...document.querySelectorAll('.xp-pad input')].map((i) => parseFloat(i.value)));
await page.mouse.up();
check('padding box follows the drag (and Y with it)', mid[0] > 0 && mid[1] === mid[0], JSON.stringify(mid));
await W(() => { const i = document.querySelector('.xp-pad input'); i.focus(); i.value = '0'; i.dispatchEvent(new Event('change')); i.blur(); });
await page.keyboard.press('Escape'); await wait(200);

// Icon Boxes: the window made taller keeps its dropdowns 22-24 px high.
await W((ids) => { window.vectorforge.store.setSelection([ids[0]]); window.vectorforge.keys.run('ext.iconBoxes'); }, ids);
await wait(600);
const se = await page.$('.float-panel:has(.ib) > .fp-s');
if (se) { const b = await se.boundingBox(); await page.mouse.move(b.x + 20, b.y + 2); await page.mouse.down(); await page.mouse.move(b.x + 20, b.y + 300, { steps: 5 }); await page.mouse.up(); }
const hts = await W(() => [...document.querySelectorAll('.ib > .field')].map((f) => Math.round(f.getBoundingClientRect().height)));
check('Icon Boxes dropdowns keep their height', hts.length >= 2 && hts.every((x) => x <= 26), JSON.stringify(hts));
await page.screenshot({ path: `${out}t2-iconboxes.png` });

// Windows keep the size they were resized to (≡ › Remember size, on by default); off: their own size every time.
await page.keyboard.press('Escape'); await wait(200);
await W(() => document.querySelectorAll('.float-panel .dock-menu[title="Close"]').forEach((b) => b.click())); await wait(200);
const xpSize = () => W(() => { const r = document.querySelector('.float-panel:has(.xp2)')?.getBoundingClientRect(); return r ? [Math.round(r.width), Math.round(r.height)] : null; });
await W(() => window.vectorforge.keys.run('file.export')); await wait(500);
const s0 = await xpSize();
const se2 = await (await page.$('.float-panel:has(.xp2) > .fp-se')).boundingBox();
await page.mouse.move(se2.x + 5, se2.y + 5); await page.mouse.down(); await page.mouse.move(se2.x + 85, se2.y + 45, { steps: 5 }); await page.mouse.up();
const s1 = await xpSize();
await W(() => document.querySelector('.float-panel:has(.xp2) .dock-menu[title="Close"]').click()); await wait(200);
await W(() => window.vectorforge.keys.run('file.export')); await wait(500);
const s2 = await xpSize();
check('a resized window reopens at that size', s2[0] === s1[0] && s2[1] === s1[1] && s1[0] > s0[0], JSON.stringify({ s0, s1, s2 }));
await W(() => document.querySelector('.float-panel:has(.xp2) .dock-menu[title="Panel menu"]').click()); await wait(150);
const items = await W(() => [...document.querySelectorAll('.ctx-menu .menu-item')].map((b) => ({ t: b.textContent, on: b.classList.contains('checked') })));
check('≡ menu has Remember size (on)', items.some((i) => i.t === 'Remember size' && i.on), JSON.stringify(items));
await W(() => [...document.querySelectorAll('.ctx-menu .menu-item')].find((b) => b.textContent === 'Remember size').click()); await wait(150);
await W(() => document.querySelector('.float-panel:has(.xp2) .dock-menu[title="Close"]').click()); await wait(200);
await W(() => window.vectorforge.keys.run('file.export')); await wait(500);
const s3 = await xpSize();
check('Remember size off: its own size again', s3[0] === s0[0] && s3[1] === s0[1], JSON.stringify({ s0, s3 }));
await W(() => document.querySelector('.float-panel:has(.xp2) .dock-menu[title="Close"]').click()); await wait(200);

check('no errors', !errors.length, errors.join('\n'));
await browser.close();
process.exit(fails ? 1 : 0);
