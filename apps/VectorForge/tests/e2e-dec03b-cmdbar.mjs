// Headless check of the Commands bar: buttons move only while arranging; while dragging, the side / block highlight
// sits right under the pointer (also at a 125% interface scale); the snapping controls stay where they are dropped
// (any block of the empty bar), go back against the right edge on its last block, and vanish completely when removed.
// Usage: npm run dev (or build + preview), then: node tests/e2e-dec03b-cmdbar.mjs [url]   (CHROME=/path/to/chrome)
import puppeteer from 'puppeteer-core';
const url = process.argv[2] ?? 'http://127.0.0.1:5173/';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); if (!ok) process.exitCode = 1; };

for (const Z of [1, 1.25]) {
  console.log(`── interface scale ${Z} ──`);
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.stack ?? e.message}`));
  await page.goto(url, { waitUntil: 'networkidle0' });
  await page.evaluate(async (z) => { localStorage.clear(); localStorage.setItem('vf.prefs', JSON.stringify({ uiScale: z })); const r = await navigator.storage.getDirectory(); for await (const [n] of r.entries()) await r.removeEntry(n, { recursive: true }); }, Z);
  await page.reload({ waitUntil: 'networkidle0' });
  await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
  await wait(500);
  const W = (fn, ...a) => page.evaluate(fn, ...a);
  // Element boxes in screen pixels (the page reports them in its own, scaled, pixels).
  const rect = (sel, i = 0) => W((s, n, z) => { const e = document.querySelectorAll(s)[n]; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x * z, y: r.y * z, w: r.width * z, h: r.height * z, r: r.right * z, b: r.bottom * z }; }, sel, i, Z);
  const shown = () => W(() => [...document.querySelectorAll('.cmd-slot,.cmd-side')].filter((e) => !e.hidden && getComputedStyle(e).display !== 'none').length);
  const order = () => W(() => [...document.querySelectorAll('.cmd-row > *')].map((e) => e.classList.contains('cmd-special') ? 'SNAP' : e.className.split(' ')[0]));
  const bar = await rect('.cmdbar');
  const press = async (x, y) => { await page.mouse.move(x, y); await page.mouse.down(); };

  // 1. not arranging: dragging a button moves nothing, and nothing lights up
  const before = await order();
  const b3 = await rect('.cmd-btn', 3);
  await press(b3.x + 10, b3.y + 10); await page.mouse.move(b3.x + 120, b3.y + 12, { steps: 6 }); await wait();
  check('no highlight when dragging outside arranging', (await shown()) === 0);
  await page.mouse.up(); await wait(200);
  check('buttons stay put outside arranging', JSON.stringify(await order()) === JSON.stringify(before));

  // 2. snapping controls start against the right edge
  const snap = await rect('.cmd-special');
  check('snapping controls at the far right', !!snap && bar.r - snap.r < 16 * Z, JSON.stringify({ r: snap?.r, bar: bar.r }));

  // enter arranging (right-click the empty bar › Arrange buttons)
  const lastBtn = await rect('.cmd-btn', (await W(() => document.querySelectorAll('.cmd-btn').length)) - 1);
  await page.mouse.click(lastBtn.r + 100 * Z, bar.y + bar.h / 2, { button: 'right' }); await wait();
  const arranged = await W(() => { const it = [...document.querySelectorAll('.cm *')].find((e) => e.children.length === 0 && /Arrange buttons/.test(e.textContent)); it?.click(); return !!it; });
  await wait();
  check('context menu offers Arrange buttons', arranged && (await W(() => document.querySelector('.cmdbar').classList.contains('arranging'))));

  // 3. the side bar sits on the edge of the button under the pointer
  await press(b3.x + 10, b3.y + 10);
  for (const k of [8, 14, 20]) {
    const t = await rect('.cmd-btn', k);
    await page.mouse.move(t.r - 4 * Z, t.y + 10, { steps: 5 }); await wait();
    const s = await rect('.cmd-side');
    check(`side bar right under the pointer (button ${k})`, (await shown()) === 1 && Math.abs(s.x - t.r) < 5 * Z, JSON.stringify({ side: s?.x, btn: t.r }));
  }
  // and the block highlight in the empty bar lands where the pointer is
  const lb = await rect('.cmd-btn', (await W(() => document.querySelectorAll('.cmd-btn').length)) - 1);
  await page.mouse.move(lb.r + 3.5 * 29 * Z, lb.y + 10, { steps: 6 }); await wait();
  const blk = await rect('.cmd-slot');
  check('empty-bar block under the pointer', !!blk && blk.x <= lb.r + 3.5 * 29 * Z && blk.r >= lb.r + 3.5 * 29 * Z, JSON.stringify({ blk, px: lb.r + 3.5 * 29 * Z }));
  await page.mouse.move(b3.x + 10, b3.y + 10, { steps: 4 }); await page.mouse.up(); await wait();
  check('highlight gone after the drop', (await shown()) === 0);

  // 4. the snapping controls dropped into the empty bar stay there
  const sn = await rect('.cmd-special');
  const last = await rect('.cmd-btn', (await W(() => document.querySelectorAll('.cmd-btn').length)) - 1);
  const dropX = last.r + 2.5 * 29 * Z;
  await press(sn.x + 10, sn.y + 10); await page.mouse.move(dropX, sn.y + 10, { steps: 10 }); await wait();
  check('block shows while dragging the snapping controls', (await shown()) === 1);
  await page.mouse.up(); await wait(300);
  const moved = await rect('.cmd-special');
  check('snapping controls stay where dropped', !!moved && Math.abs(moved.x - (last.r + 2 * 29 * Z)) < 6 * Z && bar.r - moved.r > 100, JSON.stringify({ moved: moved?.x, want: last.r + 2 * 29 * Z }));

  // 5. dropped beside a button in the middle
  const mid = await rect('.cmd-btn', 8);
  await press(moved.x + 10, moved.y + 10); await page.mouse.move(mid.x + 3 * Z, mid.y + 10, { steps: 10 }); await wait(); await page.mouse.up(); await wait(300);
  const m2 = await rect('.cmd-special');
  check('snapping controls dropped just before a middle button', !!m2 && Math.abs(m2.x - mid.x) < 4 * Z, JSON.stringify({ m2: m2?.x, mid: mid.x }));

  // 6. on the last block of the bar: back against the right edge
  await press(m2.x + 10, m2.y + 10); await page.mouse.move(bar.r - 70 * Z, m2.y + 10, { steps: 12 }); await wait(); await page.mouse.up(); await wait(300);
  const back = await rect('.cmd-special');
  check('back against the right edge', !!back && bar.r - back.r < 70 * Z, JSON.stringify({ back: back?.r, bar: bar.r }));

  // 7. Escape finishes arranging; buttons are fixed again
  await page.keyboard.press('Escape'); await wait();
  check('Escape finishes arranging', !(await W(() => document.querySelector('.cmdbar').classList.contains('arranging'))));

  // 8. remove: gone from the bar and from the control bar
  await page.mouse.click(back.x + 10, back.y + 10, { button: 'right' }); await wait();
  const clicked = await W(() => { const it = [...document.querySelectorAll('.cm *')].find((e) => e.children.length === 0 && /Remove snapping controls/.test(e.textContent)); it?.click(); return !!it; });
  check('context menu offers Remove snapping controls', clicked);
  await wait(300);
  await W(() => window.vectorforge?.control?.schedule?.()); await wait(300);
  check('snapping controls gone everywhere', (await W(() => document.querySelectorAll('.cb-snap, .cb-magnet').length)) === 0);
  console.log(errors.length ? errors.join('\n') : 'no page errors');
  if (errors.length) process.exitCode = 1;
  await page.close();
}
await browser.close();
