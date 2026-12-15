// Headless check of the Commands bar: buttons move only while the Customize window is open; padding at the right end; while dragging, the side / block highlight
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
  const wrap = await rect('.bar-wrap.commands'), grip = await rect('.bar-wrap.commands .bar-grip'), first = await rect('.cmd-btn', 0);
  // The right end mirrors the left: the handle's width plus the same inner space.
  check('snapping controls at the far right, with as much room as the left end', !!snap && Math.abs((wrap.r - snap.r) - (first.x - wrap.x)) < 1.5 * Z && wrap.r - snap.r >= grip.w + 5 * Z, JSON.stringify({ right: wrap.r - snap?.r, left: first.x - wrap.x, grip: grip.w }));

  // editing starts with the Customize window (right-click the empty bar › Customize…)
  const lastBtn = await rect('.cmd-btn', (await W(() => document.querySelectorAll('.cmd-btn').length)) - 1);
  await page.mouse.click(lastBtn.r + 100 * Z, bar.y + bar.h / 2, { button: 'right' }); await wait();
  check('no Arrange buttons item', !(await W(() => [...document.querySelectorAll('.cm *')].some((e) => /Arrange buttons/.test(e.textContent)))));
  const opened = await W(() => { const it = [...document.querySelectorAll('.cm *')].find((e) => e.children.length === 0 && /Customize/.test(e.textContent)); it?.click(); return !!it; });
  await wait(300);
  check('Customize… starts editing, no Done button on the bar', opened && (await W(() => document.querySelector('.cmdbar').classList.contains('arranging') && !document.querySelector('.cmdbar .cmd-done'))));

  // 3. room opens at the edge of the button under the pointer (the buttons after it move along)
  await press(b3.x + 10, b3.y + 10);
  for (const k of [8, 14, 20]) {
    const t = await rect('.cmd-btn', k);
    await page.mouse.move(t.r - 4 * Z, t.y + 10, { steps: 5 }); await wait(300);
    const s = await rect('.cmd-slot');
    check(`room right under the pointer (button ${k})`, (await shown()) === 1 && Math.abs(s.x - t.r) < 5 * Z, JSON.stringify({ side: s?.x, btn: t.r }));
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
  await press(m2.x + 10, m2.y + 10); await page.mouse.move(bar.r - 60 * Z, m2.y + 10, { steps: 12 }); await wait(); await page.mouse.up(); await wait(300);
  const back = await rect('.cmd-special');
  check('back against the right edge', !!back && bar.r - back.r < 70 * Z, JSON.stringify({ back: back?.r, bar: bar.r }));

  // 7. closing the Customize window ends editing; buttons are fixed again
  check('still editing after the drags', await W(() => document.querySelector('.cmdbar').classList.contains('arranging')));
  await W(() => [...document.querySelectorAll('.cmdc-foot .btn.primary')].pop()?.click()); await wait(300);
  check('closing Customize ends editing', !(await W(() => document.querySelector('.cmdbar').classList.contains('arranging'))));
  const bar2 = await rect('.bar-wrap.commands'), snap2 = await rect('.cmd-special');
  check('after closing, snapping controls sit at the right edge with its padding', bar2.r - snap2.r >= 15 * Z && bar2.r - snap2.r < 18 * Z, JSON.stringify({ snap: snap2.r, bar: bar2.r }));
  const fixed = await order(), b5 = await rect('.cmd-btn', 5);
  await press(b5.x + 10, b5.y + 10); await page.mouse.move(b5.x + 150, b5.y + 12, { steps: 6 }); await page.mouse.up(); await wait(200);
  check('buttons fixed again after closing', JSON.stringify(await order()) === JSON.stringify(fixed));

  // 8. remove: gone from the bar and from the control bar
  await page.mouse.click(snap2.x + 10, snap2.y + 10, { button: 'right' }); await wait();
  const clicked = await W(() => { const it = [...document.querySelectorAll('.cm *')].find((e) => e.children.length === 0 && /Remove snapping controls/.test(e.textContent)); it?.click(); return !!it; });
  check('context menu offers Remove snapping controls', clicked);
  await wait(300);
  await W(() => window.vectorforge?.control?.schedule?.()); await wait(300);
  check('snapping controls gone everywhere', (await W(() => document.querySelectorAll('.cb-snap, .cb-magnet').length)) === 0);
  console.log(errors.length ? errors.join('\n') : 'no page errors');
  if (errors.length) process.exitCode = 1;
  // arranged with more empty blocks than the window now holds: the blocks give way, the right end keeps its room
  await W(() => { const p = JSON.parse(localStorage.getItem('vf.prefs')); p.commandBar = ['file.new', ...Array(80).fill('_'), 'file.open', '>', 'view.snapControls']; localStorage.setItem('vf.prefs', JSON.stringify(p)); });
  await page.reload({ waitUntil: 'networkidle0' });
  await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
  await wait(500);
  const room = await W(() => { const w = document.querySelector('.bar-wrap.commands').getBoundingClientRect(), last = Math.max(...[...document.querySelectorAll('.cmd-row > *')].map((e) => e.getBoundingClientRect().right)), g = document.querySelector('.bar-wrap.commands .bar-grip').getBoundingClientRect(); return { room: w.right - last, grip: g.width }; });
  check('an overfull bar keeps the room at its right end', room.room >= room.grip + 5, JSON.stringify(room));
  await page.close();
}
await browser.close();
