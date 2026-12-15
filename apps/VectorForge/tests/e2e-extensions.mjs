// Custom extensions: the AI prompt's example loads, shows in Extensions › Custom and runs. Usage like e2e-smoke.mjs.
import puppeteer from 'puppeteer-core';
import fs from 'fs';
// The complete example from the AI prompt (docs/EXTENSIONS.md) must load and work.
const doc = fs.readFileSync(new URL('../docs/EXTENSIONS.md', import.meta.url), 'utf8');
const badge = doc.split('## A complete example')[1].split('```js')[1].split('```')[0];
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(process.argv[2] ?? 'http://localhost:4173/', { waitUntil: 'networkidle0' });
await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// install via localStorage + reload (as a stored extension)
await page.evaluate((code) => localStorage.setItem('vf.extensions', JSON.stringify([{ id: 'xbadge', name: 'Badge Maker', code, enabled: true }])), badge);
await page.reload({ waitUntil: 'networkidle0' });
await page.evaluate(() => { const a = window.vectorforge; if (a?.docs?.home) a.docs.switchTo(a.docs.index); });
await sleep(300);
const cmds = await page.evaluate(() => [...window.vectorforge.keys.actions.keys()].filter((k) => k.startsWith('ext.user')));
console.log('commands', cmds);
// open the Extensions menu > Custom
await page.evaluate(() => [...document.querySelectorAll('.menu-btn')].find((b) => b.textContent === 'Extensions').click());
await sleep(200);
console.log('custom menu', await page.evaluate(() => { const c = [...document.querySelectorAll('.menu.open .menu-item.has-sub')].find((e) => e.textContent.startsWith('Custom')); return c?.textContent; }));
await page.keyboard.press('Escape'); await page.mouse.click(700, 500);
// select the starter panel (seed doc has a rect)
await page.evaluate(() => { const s = window.vectorforge.store; let r = Object.values(s.doc.nodes).find((n) => n.type === 'rect'); if (!r) { const vf = window.vectorforge.ext; const id = vf.create('rect', { w: 100, h: 100, x: 50, y: 50 }); vf.commit('seed'); r = s.get(id); } s.setSelection([r.id]); });
await page.evaluate((id) => window.vectorforge.keys.run(id), cmds[0]);
await sleep(300);
console.log('dialog', await page.evaluate(() => document.querySelector('.float-panel:has(.modal-panel) .fp-head')?.textContent));
await page.screenshot({ path: '/tmp/ux1.png' });
await page.evaluate(() => [...document.querySelectorAll('.modal-panel .btn')].find((b) => b.textContent === 'OK').click());
await sleep(300);
const after = await page.evaluate(() => { const s = window.vectorforge.store; return Object.values(s.doc.nodes).filter((n) => n.name.startsWith('Badge')).map((n) => n.type).sort().join(); });
console.log(`${cmds.length === 1 && after === 'ellipse,group' ? 'PASS' : 'FAIL'} example extension runs ${after}`);
// manager
await page.evaluate(() => window.vectorforge.keys.run('ext.manage'));
await sleep(300);
await page.screenshot({ path: '/tmp/ux2.png' });
const win = await page.evaluate(() => !document.querySelector('.modal-back') && !!document.querySelector('.float-panel .modal-panel .ux'));
console.log(`${win ? 'PASS' : 'FAIL'} Windows are panels (no backdrop)`);
await page.mouse.click(700, 500); await sleep(150);
console.log(`${await page.evaluate(() => !!document.querySelector('.modal-panel .ux')) ? 'PASS' : 'FAIL'} A window stays open when you click elsewhere`);
await page.evaluate(() => document.querySelector('.float-panel:has(.ux) .head-btns .dock-menu:last-child').click()); await sleep(150);
console.log(`${await page.evaluate(() => !document.querySelector('.modal-panel .ux')) ? 'PASS' : 'FAIL'} Its × closes it`);
for (const id of ['select.sameDialog', 'edit.find', 'file.snapshots']) await page.evaluate((i) => window.vectorforge.keys.run(i), id);
await sleep(300);
const open = await page.evaluate(() => ['selectsame', 'find', 'snapshots'].every((id) => window.vectorforge.host.isOpen(id)));
console.log(`${open ? 'PASS' : 'FAIL'} Select Same, Find / Replace and Snapshots open as dockable panels`);
console.log(`${errors.length ? 'FAIL' : 'PASS'} No page errors`, errors.join('\n'));
await browser.close();
