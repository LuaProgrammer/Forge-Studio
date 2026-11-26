// How long a nudge takes with a vectorized 3D model (hundreds of objects, Layers expanded). Usage: node tests/perf-layers-3d.mjs [url] [model file]
import puppeteer from 'puppeteer-core';
const url = process.argv[2] ?? 'http://localhost:4173/';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 950 });
await page.goto(url, { waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await page.evaluate(() => { const s = window.vectorforge.store; for (const L of s.childrenOf(null)) for (const c of [...s.childrenOf(L)]) s.remove(c); s.commit('clear'); });
await page.evaluate(() => window.vectorforge.keys.run('ext.import3d')); await sleep(900);
const [fc] = await Promise.all([page.waitForFileChooser(), page.evaluate(() => [...document.querySelectorAll('.m3 .btn')].find((b) => b.textContent.startsWith('Open model')).click())]);
await fc.accept([process.argv[3] ?? 'tests/fixtures/model.fbx']); await sleep(2500);
await page.evaluate(() => [...document.querySelectorAll('.m3 .btn')].find((b) => b.textContent === 'Place as vector').click()); await sleep(3000);
await page.evaluate(() => [...document.querySelectorAll('.m3 .btn')].find((b) => b.textContent === 'Close').click()); await sleep(300);
const info = await page.evaluate(() => ({ n: Object.keys(window.vectorforge.store.doc.nodes).length, sel: window.vectorforge.store.selection.length }));
// expand the group in Layers so all rows show
await page.evaluate(() => { const s = window.vectorforge.store; for (const n of Object.values(s.doc.nodes)) if (n.type === 'group') n.expanded = true; s.emit('structure'); });
await sleep(800);
const t = await page.evaluate(async () => {
  const k = window.vectorforge.keys, frames = [];
  let last = performance.now();
  for (let i = 0; i < 15; i++) { k.run('edit.nudgeRight'); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); const now = performance.now(); frames.push(now - last); last = now; }
  return { avg: frames.reduce((a, b) => a + b, 0) / frames.length, max: Math.max(...frames) };
});
console.log(info, t);
await browser.close();
