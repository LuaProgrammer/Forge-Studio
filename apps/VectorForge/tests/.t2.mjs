import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://localhost:5199/', { waitUntil: 'networkidle0', timeout: 120000 });
const W = (fn, ...a) => page.evaluate(fn, ...a); const wait = (ms = 300) => new Promise((r) => setTimeout(r, ms));
await W(() => { const a = window.vectorforge; if (a.docs.home) a.docs.switchTo(a.docs.index); }); await wait(500);
// stroke-only rects stacked: Alt+wheel should step through all
const c = await (await page.$('canvas.vf-canvas')).boundingBox();
await W(() => { const a = window.vectorforge, s = a.store; for (const id of [...s.childrenOf(s.insertionParent())]) s.remove(id); s.commit('clear'); });
for (const [x0, y0, x1, y1] of [[100, 100, 400, 400], [150, 150, 450, 450], [200, 200, 500, 500]]) { await page.keyboard.press('r'); await page.mouse.move(c.x + x0, c.y + y0); await page.mouse.down(); await page.mouse.move(c.x + x1, c.y + y1, { steps: 4 }); await page.mouse.up(); await wait(150); }
await W(() => { const s = window.vectorforge.store; for (const n of Object.values(s.doc.nodes)) if (n.type === 'rect') s.update(n.id, { style: { ...n.style, fill: { type: 'none' } } }, true); s.emit('change'); s.commit('unfill'); s.setSelection([]); });
await page.keyboard.press('Escape');
const picks = [];
await page.keyboard.down('Alt');
for (const d of [100, 100, 100, 100, -100, -100, -100]) { await page.mouse.move(c.x + 300, c.y + 300); await page.mouse.wheel({ deltaY: d }); await wait(150); picks.push(await W(() => document.querySelector('.under-badge')?.textContent)); }
await page.keyboard.up('Alt');
console.log('unfilled stack:', JSON.stringify(picks));
// Home panel
await W(() => window.vectorforge.docs.showHome()); await wait(500);
console.log('+ hidden on home:', await W(() => getComputedStyle(document.querySelector('.doc-new')).display));
const hb = await W(() => { const r = document.querySelector('.home-panel > .fp-head').getBoundingClientRect(); return { x: r.x + 200, y: r.y + 15 }; });
const before = await W(() => document.querySelector('.home-panel').getBoundingClientRect().x);
await page.mouse.move(hb.x, hb.y); await page.mouse.down(); await page.mouse.move(hb.x - 150, hb.y + 60, { steps: 8 }); await page.mouse.up(); await wait(200);
const after = await W(() => document.querySelector('.home-panel').getBoundingClientRect().x);
console.log('home panel moved:', before, '→', after);
await page.screenshot({ path: '/tmp/vfcheck/home.png' });
// close-doc question not dockable + pill
await W(() => { const a = window.vectorforge; a.docs.switchTo(0); }); await wait(300);
await W(() => window.vectorforge.keys.run('file.close')); await wait(400);
console.log('ask dialog solo/pill:', await W(() => ({ solo: !!document.querySelector('.float-panel.solo'), pills: document.querySelectorAll('.ask-btns .btn.pill').length })));
await page.screenshot({ path: '/tmp/vfcheck/ask.png' });
console.log('errors', errors);
await browser.close();
