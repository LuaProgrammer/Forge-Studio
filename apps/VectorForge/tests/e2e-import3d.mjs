import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 950 });
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto('http://localhost:4173/', { waitUntil: 'networkidle0' });
await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// clear the doc
await page.evaluate(() => { const s = window.vectorforge.store; for (const L of s.childrenOf(null)) for (const c of [...s.childrenOf(L)]) s.remove(c); s.commit('clear'); });
const outs = [['shaded', 0, 0], ['shaded-edges', 1, 0], ['hidden-line', 0, 1], ['xray', 1, 1], ['silhouette', 2, 0], ['trace', 2, 1]];
for (const [out, cx, cy] of outs) {
  await page.evaluate((out) => localStorage.setItem('vf.model3d', JSON.stringify({ out, size: 180, steps: out === 'shaded-edges' ? 4 : 0 })), out);
  await page.evaluate(() => window.vectorforge.keys.run('ext.import3d')); await sleep(900);
  await page.evaluate(() => [...document.querySelectorAll('.m3 .btn')].find((b) => b.textContent === 'Sample').click()); await sleep(600);
  await page.evaluate(() => [...document.querySelectorAll('.m3 .btn')].find((b) => b.textContent === 'Place as vector').click()); await sleep(900);
  const r = await page.evaluate((cx, cy) => { const a = window.vectorforge, s = a.store; const id = s.selection[0] ?? [...s.selection][0]; const sel = a.ext.selection(); if (!sel.length) return 'none'; const b = a.ext.bounds(sel); a.ext.translate(sel[0], -b.x + 20 + cx * 200, -b.y + 20 + cy * 200); a.ext.commit('m'); return s.get(sel[0]).name + ' ' + s.get(sel[0]).children.length; }, cx, cy);
  console.log(out, r);
  await page.evaluate(() => [...document.querySelectorAll('.m3 .btn')].find((b) => b.textContent === 'Close').click()); await sleep(300);
}
await page.evaluate(() => window.vectorforge.keys.run('zoom.page')); await sleep(500);
await page.screenshot({ path: '/home/claude/work/shots/3d-vectors.png' });
console.log('errors', errors);
await browser.close();
