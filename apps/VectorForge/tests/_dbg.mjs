import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto('http://localhost:4173/', { waitUntil: 'networkidle0' });
await page.evaluate(async () => { localStorage.clear(); });
await page.reload({ waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
const w = (ms) => new Promise((r) => setTimeout(r, ms));
await w(400);
const out = '/home/claude/vectorforge/tests/__screens__/';
for (const n of [1, 2, 3]) {
  await page.evaluate((n) => window.vectorforge.host.setTools({ toolsColumns: n }), n); await w(200);
  const el = await page.$('.bar-wrap.tools'); await el.screenshot({ path: `${out}tx-cols${n}.png` });
  console.log(n, await page.evaluate(() => { const t = document.querySelector('.toolbox'), g = t.querySelector('.tb-grid').getBoundingClientRect(), r = t.getBoundingClientRect(); return [r.width, g.left - r.left, r.right - g.right]; }));
}
await browser.close();
