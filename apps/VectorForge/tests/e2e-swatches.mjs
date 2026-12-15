// Swatches: the bar (None first and pinned, white + black pinned by default, up to ten pins, round +), the remade
// panel (50 colors + 10 gradients) and right-click "Make a swatch" > Fill / Stroke / Gradient.
import puppeteer from 'puppeteer-core';
const url = process.argv[2] ?? 'http://localhost:4173/';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(url, { waitUntil: 'networkidle0' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForSelector('.home-page', { timeout: 3000 }).catch(() => {});
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
await wait(300);
let fail = 0;
const check = (n, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${ok ? '' : d}`); if (!ok) fail++; };
const W = (f, ...a) => page.evaluate(f, ...a);

const pins = await W(() => [...document.querySelectorAll('.sb-pins .sb-sw')].map((b) => (b.classList.contains('none') ? 'none' : b.title.split('\n')[0])));
check('Bar: None first, then Full White and Pure Black pinned', pins.join() === 'none,Full White,Pure Black', pins.join());
const counts = await W(() => ({ strip: document.querySelectorAll('.sb-strip .sb-sw').length, grads: document.querySelectorAll('.sb-strip .sb-sw.grad').length, plus: !!document.querySelector('.sb-plus') }));
check('Bar lists the other 48 colors and 10 gradients, no + button', counts.strip === 58 && counts.grads === 10 && !counts.plus, JSON.stringify(counts));
check('Bar has a rainbow gradient', await W(() => [...document.querySelectorAll('.sb-strip .sb-sw.grad')].some((b) => b.title.startsWith('Rainbow'))));
const sizes = await W(() => ({ un: [...new Set([...document.querySelectorAll('.sb-strip .sb-sw')].map((b) => Math.round(b.getBoundingClientRect().width)))], pin: [...new Set([...document.querySelectorAll('.sb-pins .sb-sw')].map((b) => Math.round(b.getBoundingClientRect().width)))], gap: getComputedStyle(document.querySelector('.sb-strip')).columnGap }));
check('Swatches one size; pinned 25 % bigger; 1 px padding by default', sizes.un.length === 1 && sizes.pin.length === 1 && Math.abs(sizes.pin[0] - sizes.un[0] * 1.25) <= 1 && sizes.gap === '1px', JSON.stringify(sizes));
await W(() => window.vectorforge.setPrefs({ swatchGap: 4, swatchPinScale: 150 })); await wait(150);
const sizes2 = await W(() => ({ un: document.querySelector('.sb-strip .sb-sw').getBoundingClientRect().width, pin: document.querySelector('.sb-pins .sb-sw').getBoundingClientRect().width, gap: getComputedStyle(document.querySelector('.sb-strip')).columnGap }));
check('Both are preferences', Math.abs(sizes2.pin - sizes2.un * 1.5) <= 1 && sizes2.gap === '4px', JSON.stringify(sizes2));
await W(() => window.vectorforge.setPrefs({ swatchGap: undefined, swatchPinScale: undefined })); await wait(100);
check('None is a white tile with a red top-left to bottom-right line', await W(() => { const n = document.querySelector('.sb-sw.none'); return getComputedStyle(n).backgroundColor === 'rgb(255, 255, 255)' && getComputedStyle(n, '::after').backgroundImage.includes('to right top') && !n.querySelector('svg'); }));
await page.screenshot({ path: new URL('./__screens__/sw-bar.png', import.meta.url).pathname, clip: { x: 0, y: 820, width: 1500, height: 80 } });

// Apply: click = fill, Shift+click = stroke, from the same swatch.
await page.keyboard.press('r');
await page.mouse.move(300, 300); await page.mouse.down(); await page.mouse.move(380, 350, { steps: 6 }); await page.mouse.move(430, 390, { steps: 6 }); await page.mouse.up();
await wait(200);
const rect = await W(() => window.vectorforge.store.selection[0]);
check('An object was drawn (works with or without layers)', !!rect);
const sw = await W(() => { const b = [...document.querySelectorAll('.sb-pins .sb-sw')].find((x) => x.title.startsWith('Pure Black')).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; });
await page.mouse.click(...sw);
await wait(100);
check('Click applies a swatch to the fill', (await W((id) => window.vectorforge.store.get(id).style.fill.color, rect)) === '#000000');
const wh = await W(() => { const b = [...document.querySelectorAll('.sb-pins .sb-sw')].find((x) => x.title.startsWith('Full White')).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; });
await page.keyboard.down('Shift'); await page.mouse.click(...wh); await page.keyboard.up('Shift');
await wait(100);
check('Shift+click applies the same kind of swatch to the stroke', (await W((id) => window.vectorforge.store.get(id).style.stroke.color, rect)) === '#ffffff');

// Make a swatch from the right-click menu.
await W((id) => window.vectorforge.store.update(id, { style: { fill: { type: 'linear', x1: 0, y1: 0, x2: 100, y2: 0, stops: [{ offset: 0, color: '#ff0000', alpha: 1 }, { offset: 1, color: '#0000ff', alpha: 1 }] } } }), rect);
await W(() => window.vectorforge.store.emit('change'));
const pt = await W((id) => { const a = window.vectorforge, m = a.store.worldMatrix(id); const p = a.editor.viewport.toScreen({ x: m[4] + 60, y: m[5] + 40 }); const r = document.querySelector('canvas').getBoundingClientRect(); return [r.x + p.x, r.y + p.y]; }, rect);
await page.mouse.click(...pt, { button: 'right' });
await wait(200);
const hover = async (label) => { const el = await page.evaluateHandle((l) => [...document.querySelectorAll('.cm .cm-item')].find((x) => x.textContent.trim().startsWith(l)), label); const b = await el.boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); return b; };
await hover('Make a swatch');
await wait(250);
const sub = await W(() => [...document.querySelectorAll('.cm')].pop() && [...[...document.querySelectorAll('.cm')].pop().querySelectorAll('.cm-item')].map((x) => x.textContent.trim() + (x.classList.contains('disabled') ? '(off)' : '')));
check('Right-click offers Make a swatch > Fill, Stroke, Gradient', sub?.length === 3 && sub[0].startsWith('Fill') && sub[1].startsWith('Stroke') && sub[2].startsWith('Gradient') && !sub[2].includes('(off)'), JSON.stringify(sub));
const gi = await page.evaluateHandle(() => [...[...document.querySelectorAll('.cm')].pop().querySelectorAll('.cm-item')].find((x) => x.textContent.trim().startsWith('Gradient')));
await gi.click();
await wait(250);
const after = await W(() => ({ n: document.querySelectorAll('.sb-pins .sb-sw').length, last: [...document.querySelectorAll('.sb-pins .sb-sw')].pop().title.split('\n')[0] }));
check('The gradient becomes a pinned swatch', after.n === 4 && /gradient/i.test(after.last), JSON.stringify(after));
// Apply that gradient swatch to the stroke.
const gp = await W(() => { const b = [...document.querySelectorAll('.sb-pins .sb-sw')].pop().getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; });
await page.keyboard.down('Shift'); await page.mouse.click(...gp); await page.keyboard.up('Shift');
await wait(150);
check('A gradient swatch can go on the stroke', (await W((id) => window.vectorforge.store.get(id).style.stroke.type, rect)) === 'linear');

// The panel.
await W(() => window.vectorforge.keys.run('panel.swatches'));
await wait(300);
const panel = await W(() => ({ sw: document.querySelectorAll('.swatch-grid .sw').length, heads: [...document.querySelectorAll('.sw-section .vsec-t')].map((x) => x.textContent) }));
check('Panel shows None + colors and gradients in two sections', panel.heads.length === 2 && /Colors \(50\)/.test(panel.heads[0]) && /Gradients \(11\)/.test(panel.heads[1]), JSON.stringify(panel));
await page.screenshot({ path: new URL('./__screens__/sw-panel.png', import.meta.url).pathname });
check('No page errors', errors.length === 0, errors.join('|'));
await browser.close();
process.exit(fail ? 1 : 0);
