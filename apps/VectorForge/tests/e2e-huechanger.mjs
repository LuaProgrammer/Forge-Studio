// Hue Changer (a built-in extension written with the public vf API): a dark and a light red turn into a dark and a
// light green, as one undo step. Usage like e2e-smoke.mjs.
import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(process.argv[2] ?? 'http://localhost:4173/', { waitUntil: 'networkidle0' });
await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ids = await page.evaluate(() => {
  const vf = window.vectorforge.ext;
  const a = vf.create('rect', { w: 80, h: 80, x: 100, y: 100, name: 'Dark', style: { fill: { type: 'solid', color: '#801010', alpha: 1 }, stroke: { type: 'none' } } });
  const b = vf.create('rect', { w: 80, h: 80, x: 200, y: 100, name: 'Light', style: { fill: { type: 'solid', color: '#ff7070', alpha: 1 }, stroke: { type: 'none' } } });
  vf.commit('seed'); vf.select([a, b]); return [a, b];
});
await page.evaluate(() => window.vectorforge.keys.run('ext.hueChanger'));
await sleep(400);
const title = await page.evaluate(() => document.querySelector('.float-panel:has(.modal-panel) .fp-head')?.textContent);
// Type 120 into the Hue slider's number box.
const box = await page.$('.xf-hsv .sl input');
await box.click({ clickCount: 3 }); await box.type('120'); await page.keyboard.press('Enter');
await sleep(300);
await page.screenshot({ path: '/tmp/e2e/hue1.png' });
const preview = await page.evaluate((ids) => ids.map((id) => window.vectorforge.ext.node(id).style.fill.color), ids);
await page.evaluate(() => [...document.querySelectorAll('.modal-panel .btn')].find((b) => b.textContent === 'Apply').click());
await sleep(300);
const after = await page.evaluate((ids) => ids.map((id) => window.vectorforge.ext.node(id).style.fill.color), ids);
await page.evaluate(() => window.vectorforge.keys.run('edit.undo'));
const undone = await page.evaluate((ids) => ids.map((id) => window.vectorforge.ext.node(id).style.fill.color), ids);
const hsv = await page.evaluate((c) => c.map((x) => window.vectorforge.ext.colors.hsv(x)), after);
const ok = Math.round(hsv[0].h) === 120 && Math.round(hsv[1].h) === 120 && hsv[0].v < hsv[1].v && undone[0] === '#801010';
console.log(title, preview, after, undone);
console.log(`${ok ? 'PASS' : 'FAIL'} hue changer`, errors.length ? errors : '');
await browser.close();
