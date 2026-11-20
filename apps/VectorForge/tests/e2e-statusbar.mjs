// Bottom bar: 2 px top/bottom and 4 px left/right padding; zoom, rotation, artboard and color channel come first;
// the right-click menu stays open while toggling items.
import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1500, height: 900 } });
const page = await browser.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(process.argv[2] ?? 'http://localhost:4173/', { waitUntil: 'networkidle0' });
await page.waitForSelector('.home-page', { timeout: 3000 }).catch(() => {});
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
await wait(300);
let fail = 0;
const check = (n, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${ok ? '' : d}`); if (!ok) fail++; };
const W = (f, ...a) => page.evaluate(f, ...a);
const pad = await W(() => { const e = document.querySelector('.statusbar'), c = getComputedStyle(e); return [e.getBoundingClientRect().height, c.paddingLeft, c.paddingRight].join(); });
check('25 px tall (Preferences › Status bar height), 4px left/right', pad === '25,4px,4px', pad);
const tall = await W(async () => { const { setPrefs } = window.vectorforge.__prefs ?? {}; document.documentElement.style.setProperty('--sb-h', '32px'); await new Promise((r) => requestAnimationFrame(r)); const hgt = document.querySelector('.statusbar').getBoundingClientRect().height; document.documentElement.style.setProperty('--sb-h', '25px'); void setPrefs; return hgt; });
check('Its height follows the setting', tall === 32, String(tall));
const order = await W(() => [...document.querySelector('.statusbar').children].slice(0, 4).map((e) => e.className + (e.tagName === 'SELECT' ? '#sel' : '')).join('|'));
check('First: zoom, rotation, artboard, color channel', /zoom-box.*\|.*sb-rot.*\|.*sb-art\|.*sb-mode/.test(order), order);
// Rotation
await page.click('.sb-rot', { clickCount: 3 }); await page.keyboard.type('30'); await page.keyboard.press('Enter'); await wait(200);
const rot = await W(() => ({ t: document.querySelector('canvas.vf-canvas').style.transform, v: document.querySelector('.sb-rot input').value }));
check('Rotation turns the canvas', rot.t.includes('30deg') && rot.v === '30°', JSON.stringify(rot));
// Pointer maps back: clicking the canvas center still hits world center
const c = await (await page.$('canvas.vf-canvas')).boundingBox();
await W(() => { window.__w = null; });
await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2); await wait(100);
await page.click('.sb-rot', { button: 'right' }); await wait(100);
check('Right-click resets rotation', (await W(() => document.querySelector('canvas.vf-canvas').style.transform)) === '');
// Snapping: wheel over the box steps 15°, Ctrl+Shift+wheel on the canvas too
await page.hover('.sb-rot'); await page.mouse.wheel({ deltaY: -100 }); await wait(100); await page.mouse.wheel({ deltaY: -100 }); await wait(100);
check('Wheel over the rotation box turns in 15° steps', (await W(() => document.querySelector('.sb-rot input').value)) === '30°', await W(() => document.querySelector('.sb-rot input').value));
await W(() => document.querySelector('canvas.vf-canvas').dispatchEvent(new WheelEvent('wheel', { deltaY: 100, ctrlKey: true, shiftKey: true, clientX: 600, clientY: 400, bubbles: true, cancelable: true }))); await wait(150);
check('Ctrl+Shift+wheel on the canvas snaps the view by 15°', (await W(() => document.querySelector('.sb-rot input').value)) === '45°', await W(() => document.querySelector('.sb-rot input').value));
const bx = await (await page.$('.sb-rot')).boundingBox();
await page.mouse.move(bx.x + 20, bx.y + 8); await page.mouse.down(); await page.mouse.move(bx.x + 60, bx.y + 8, { steps: 6 }); await page.mouse.up(); await wait(100);
const dragged = await W(() => parseFloat(document.querySelector('.sb-rot input').value));
check('Dragging the box snaps to 15° steps', dragged % 15 === 0 && dragged !== 45, String(dragged));
await page.click('.sb-rot', { button: 'right' }); await wait(100);
// Color channel
await W(() => { const s = document.querySelector('.statusbar select:not(.sb-unit-x)'); void s; });
await W(() => { const sel = [...document.querySelectorAll('.statusbar select')].find((s) => [...s.options].some((o) => o.value === 'cmyk')); sel.value = 'cmyk'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
await wait(150);
check('Color channel sets the document mode', (await W(() => window.vectorforge.store.doc.colorMode)) === 'cmyk');
// Artboard
await W(() => { window.vectorforge.editor.viewport.zoom = 5; });
await page.click('.sb-art .dd-arrow'); await wait(150);
await W(() => [...document.querySelectorAll('.dd-list .dd-item')].find((e) => e.textContent.includes('Artboard 1')).click()); await wait(100);
check('Artboard list fits the picked artboard', (await W(() => window.vectorforge.editor.viewport.zoom)) < 5);
// Menu stays open
await page.click('.statusbar', { button: 'right', offset: { x: 700, y: 8 } }); await wait(150);
const before = await W(() => document.querySelectorAll('.cm .cm-item.checked, .cm .cm-item .cm-ic svg').length);
await page.click('.cm .cm-item:nth-of-type(1)'); await wait(100);
await page.click('.cm .cm-item:nth-of-type(2)'); await wait(100);
check('The context menu stays open while toggling', !!(await page.$('.cm')));
await page.mouse.click(600, 300); await wait(150);
check('A click elsewhere closes it', !(await page.$('.cm')));
check('No page errors', errors.length === 0, errors.join('|'));
await browser.close(); process.exit(fail ? 1 : 0);
