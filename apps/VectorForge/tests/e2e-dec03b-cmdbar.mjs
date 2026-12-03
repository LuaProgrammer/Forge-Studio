// Headless check of the Commands bar: no highlight unless a button is being dragged, the snapping controls are an item
// that sits at the far right, can be dragged anywhere and vanish completely when removed.
// Usage: npm run dev (or build + preview), then: node tests/e2e-dec03b-cmdbar.mjs [url]   (CHROME=/path/to/chrome)
import puppeteer from 'puppeteer-core';
const url = process.argv[2] ?? 'http://127.0.0.1:5173/';
const out = new URL('./__screens__/', import.meta.url).pathname;
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.stack ?? e.message}`));
await page.goto(url, { waitUntil: 'networkidle0' });
await page.evaluate(async () => { localStorage.clear(); const r = await navigator.storage.getDirectory(); for await (const [n] of r.entries()) await r.removeEntry(n, { recursive: true }); });
await page.reload({ waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const W = (fn, ...a) => page.evaluate(fn, ...a);
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); if (!ok) process.exitCode = 1; };
await wait(500);
const rect = (sel, i = 0) => W((s, n) => { const e = document.querySelectorAll(s)[n]; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; }, sel, i);
const items = () => W(() => JSON.parse(localStorage.getItem('vectorforge.prefs') ?? localStorage.getItem('vf.prefs') ?? 'null')?.commandBar ?? null);
const shown = () => W(() => [...document.querySelectorAll('.cmd-slot,.cmd-side')].filter((e) => !e.hidden && getComputedStyle(e).display !== 'none').length);

// 1. hovering the bar highlights nothing
const bar = await rect('.cmdbar');
for (const x of [bar.x + 60, bar.x + bar.w / 2, bar.r - 200]) { await page.mouse.move(x, bar.y + bar.h / 2); await wait(); }
check('no highlight while just hovering', (await shown()) === 0);

// 2. the snapping controls are the last item, against the right edge
const snap = await rect('.cmd-special.pinned');
check('snapping controls pinned at the far right', !!snap && bar.r - snap.r < 14, JSON.stringify({ r: snap?.r, bar: bar.r }));
const b0 = await rect('.cmd-btn', 0);
check('magnet is a button size', (await rect('.cmdbar .cb-magnet'))?.h === b0.h && (await rect('.cmdbar .cb-magnet'))?.w === b0.w);

// 3. dragging a button shows a side bar or block only while dragging
const first = await rect('.cmd-btn', 3);
await page.mouse.move(first.x + 10, first.y + 10); await page.mouse.down();
await page.mouse.move(first.x + 60, first.y + 12, { steps: 4 }); await wait();
const during = await shown();
const sideBar = await rect('.cmd-side');
check('side bar appears while dragging', during === 1 && sideBar && sideBar.w <= 4, JSON.stringify(sideBar));
const over = await W(() => { const s = document.querySelector('.cmd-side'); const bar = document.querySelector('.cmdbar').getBoundingClientRect(); const r = s.getBoundingClientRect(); return { top: r.top - bar.top, h: r.height, barH: bar.height }; });
check('side bar sits on the button row', over.h >= 26 && over.h <= over.barH, JSON.stringify(over));
await page.mouse.up(); await wait();
check('highlight gone after the drop', (await shown()) === 0);

// 4. drag the snapping controls to the middle of the bar
const target = await rect('.cmd-btn', 8);
const sn = await rect('.cmd-special');
await page.mouse.move(sn.x + 10, sn.y + 10); await page.mouse.down();
await page.mouse.move(target.x + 4, target.y + 10, { steps: 8 }); await wait();
await page.mouse.up(); await wait(300);
const moved = await rect('.cmd-special');
check('snapping controls moved off the far right', moved && !(await W(() => document.querySelector('.cmd-special').classList.contains('pinned'))) && moved.x < target.x + 40 && moved.x > 100, JSON.stringify(moved));
await page.screenshot({ path: `${out}cmdbar-moved.png`, clip: { x: 0, y: bar.y - 4, width: 1440, height: bar.h + 8 } });

// 5. drag it back past the last item: it is pinned right again
const last = await W(() => { const k = [...document.querySelectorAll('.cmd-row > *')].filter((e) => !e.classList.contains('cmd-special')); const r = k[k.length - 1].getBoundingClientRect(); return { r: r.right }; });
const sn2 = await rect('.cmd-special');
await page.mouse.move(sn2.x + 10, sn2.y + 10); await page.mouse.down();
await page.mouse.move(last.r + 150, sn2.y + 10, { steps: 10 }); await wait();
check('end-of-bar block shows while dragging there', (await shown()) === 1);
await page.mouse.up(); await wait(300);
const back = await rect('.cmd-special');
check('back at the far right', !!back && bar.r - back.r < 14 && (await W(() => !!document.querySelector('.cmd-special.pinned'))), JSON.stringify(back));

// 6. remove: gone from the bar, and nothing on the control bar either
await page.mouse.click(back.x + 10, back.y + 10, { button: 'right' }); await wait();
const clicked = await W(() => { const it = [...document.querySelectorAll('.cm *')].find((e) => e.children.length === 0 && /Remove snapping controls/.test(e.textContent)); it?.click(); return !!it; });
check('context menu offers Remove snapping controls', clicked);
await wait(300);
check('snapping controls gone from the bar', (await W(() => document.querySelectorAll('.cmdbar .cb-snap').length)) === 0);
await W(() => document.querySelector('.controlbar')?.dispatchEvent(new Event('x')));
check('not on the control bar either', (await W(() => document.querySelectorAll('.cb-snap').length)) === 0);
await W(() => window.vectorforge?.control?.schedule?.());
await wait(300);
check('still not anywhere after a control bar refresh', (await W(() => document.querySelectorAll('.cb-snap, .cb-magnet').length)) === 0);
console.log(errors.length ? errors.join('\n') : 'no page errors');
if (errors.length) process.exitCode = 1;
await browser.close();
