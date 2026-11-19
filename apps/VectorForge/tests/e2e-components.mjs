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
await page.evaluate(() => document.querySelector('.start')?.remove());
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
await W(() => { const a = window.vectorforge, id = a.store.selection[0]; a.store.update(id, { name: 'Tilted', transform: { rotation: -30 } }); a.store.commit('t'); });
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
check('Enter applies the value', (await W(() => { const a = window.vectorforge; return a.store.get(a.store.selection[0]).transform.rotation; })) === -45);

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
check('No page errors', errors.length === 0, errors.join('\n'));
await browser.close();
