// Headless end-to-end check: every menu command, the drawing tools, sheet exports, the Rust engine, the text-field menu
// and the blocked browser features.
// Usage: npm run build && npm run preview, then: npm run smoke [url]   (CHROME=/path/to/chrome)
import puppeteer from 'puppeteer-core';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const url = process.argv[2] ?? 'http://localhost:4173/';
const out = fileURLToPath(new URL('./__screens__/', import.meta.url));
const downloads = `${out}downloads`;
rmSync(downloads, { recursive: true, force: true });
mkdirSync(downloads, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 900 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.stack ?? e.message}`));
page.on('dialog', (d) => { errors.push(`native dialog shown: ${d.type()} ${d.message()}`); void d.dismiss(); });
await (await page.createCDPSession()).send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
// Without the File System Access pickers saving falls back to a download, which headless Chrome can receive.
await page.evaluateOnNewDocument(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; delete window.showDirectoryPicker; delete window.queryLocalFonts; });
await page.goto(url, { waitUntil: 'networkidle0' });
/** Forget everything the app keeps (settings, recents, the session) and start it again. */
const fresh = async () => {
  await page.evaluate(async () => { localStorage.clear(); const root = await navigator.storage.getDirectory(); for await (const name of root.keys()) await root.removeEntry(name, { recursive: true }); });
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.MF?.CMDS);
};
await fresh();

let failed = 0;
const check = (name, ok, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` ${extra}` : ''}`); };
const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const W = (fn, ...args) => page.evaluate(fn, ...args);
const shot = (n) => page.screenshot({ path: `${out}${n}.png` });
const noNewErrors = (name, from) => check(name, errors.length === from, errors.slice(from).join('\n').slice(0, 900));
const closeAll = async () => {
  for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
  await W(() => { document.querySelectorAll('#modal .dt-x, .dlg .dt-x').forEach((b) => b.click()); document.querySelectorAll('.tx-fly, .tx-drawer, .cm').forEach((f) => f.remove()); });
  await wait(30);
};

await page.waitForFunction(() => window.MF?.CMDS, { timeout: 8000 });
noNewErrors('starts without errors', 0);
await shot('01-start');

// ───── Home ─────
check('a first start shows Home with nothing open', await W(() => window.MF.Docs.home && !window.MF.Docs.list.length));
check('Home has its pages, and opens on New composition the first time', (await W(() => [...document.querySelectorAll('.home-page .fst-navb')].map((b) => b.dataset.page + (b.classList.contains('on') ? '*' : '')))).join(',') === 'recent,new*,projects,demos');
let mark = errors.length;
await page.click('.fst-navb[data-page="demos"]'); await wait(500); await shot('01b-demos');
await page.click('.fst-card.demo-spinner'); await wait(600);
check('a demo opens from Home', await W(() => !window.MF.Docs.home && window.MF.P.name === 'Spinner'));
await W(() => window.MF.runCmd('file.close')); await wait(300);
check('closing the last tab goes back to Home', await W(() => window.MF.Docs.home && !window.MF.Docs.list.length));
await page.keyboard.down('Control'); await page.keyboard.press('s'); await page.keyboard.up('Control'); await page.keyboard.press('v'); await page.keyboard.press('Space');
await page.click('.fst-navb[data-page="new"]'); await wait(200); await page.click('.ndx-tab[data-tab="roblox"]'); await page.click('.home-page .ndx-card'); await page.click('.home-page .ndx .btn.primary'); await wait(400);
check('a preset makes a composition', await W(() => !window.MF.Docs.home && window.MF.P.w === 256 && window.MF.Docs.list.length === 1));
noNewErrors('Home works without errors', mark);

// ───── every demo, then every command with a layer selected ─────
mark = errors.length;
for (const d of await W(() => ['star', 'dial', 'spinner', 'bar', 'type'])) { await W((n) => window.MF.loadDemo(n), d); await wait(200); }
noNewErrors('demos open', mark);

const skip = ['file.open', 'file.import', 'file.seq', 'file.home', 'file.close'];
const ids = (await W(() => Object.keys(window.MF.CMDS).filter((id) => window.MF.CMDS[id].run))).filter((id) => !skip.includes(id));
await W(() => window.MF.loadDemo('star'));
const failures = [];
for (const id of ids) {
  mark = errors.length;
  await W((id) => { const M = window.MF; if (M.Docs.home) M.loadDemo('star'); if (!M.S.sel && M.P.layers.length) { M.S.sel = M.P.layers[0].id; M.UI.refreshAll(); } M.runCmd(id); }, id);
  await wait(60);
  await closeAll();
  await W(() => { const M = window.MF; if (M.S.playing) M.runCmd('anim.play'); if (M.S.mode !== 'animate') M.setMode('animate'); });
  if (errors.length > mark) failures.push(`${id}: ${errors.slice(mark).join(' | ').slice(0, 300)}`);
}
check(`all ${ids.length} commands run`, !failures.length, failures.join('\n'));

// ───── menus ─────
mark = errors.length;
for (const b of await page.$$('#menus .menu-btn')) { await b.click(); await wait(60); await page.keyboard.press('Escape'); }
const titles = await W(() => [...document.querySelectorAll('#menus .menu-btn')].map((b) => b.textContent));
check('menu bar', titles.join(',') === 'File,Edit,Composition,Layer,Animation,View,Window,Help', titles.join(','));
const subs = await W(() => [...document.querySelectorAll('#menus .menu-btn')].flatMap((b) => { b.click(); const m = b.parentElement; const bad = [...m.querySelectorAll('.menu-item.disabled')].filter((e) => /^[a-z]+\.[a-zA-Z0-9]+$/.test(e.textContent)).map((e) => e.textContent); const names = [...m.querySelectorAll('.menu-item.has-sub > span')].map((s) => s.textContent); document.body.click(); return [...bad.map((x) => 'MISSING ' + x), ...names]; }));
check('submenus and every menu entry present', ['Demos', 'Theme', 'New'].every((n) => subs.includes(n)) && !subs.some((s) => s.startsWith('MISSING')), subs.join(', '));
noNewErrors('menus open', mark);

// ───── drawing tools on an empty composition ─────
await fresh();
await W(() => window.MF.Docs.open(window.MF.normalize({ name: 'Tools', w: 256, h: 256, fps: 30, duration: 2, layers: [] })));
await wait(400);
const canvas = await (await page.$('#view')).boundingBox();
const at = (x, y) => [canvas.x + canvas.width / 2 + x, canvas.y + canvas.height / 2 + y];
const drag = async (a, b) => { await page.mouse.move(...at(...a)); await page.mouse.down(); for (let i = 1; i <= 8; i++) await page.mouse.move(...at(a[0] + (b[0] - a[0]) * i / 8, a[1] + (b[1] - a[1]) * i / 8)); await page.mouse.up(); await wait(120); };
const click = async (p) => { await page.mouse.click(...at(...p)); await wait(120); };
const layers = () => W(() => window.MF.P.layers.map((l) => `${l.type}:${l.kind ?? ''}`));
const tool = (k) => W((k) => { document.activeElement?.blur?.(); window.MF.S.tool; window.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: `Key${k.toUpperCase()}`, bubbles: true })); }, k);
const toolIs = () => W(() => window.MF.S.tool);

mark = errors.length;
await page.keyboard.press('u'); await drag([-120, -80], [-20, 20]);
check('shape tool draws', (await layers()).length === 1, `${await toolIs()} ${await layers()}`);
await page.keyboard.press('u').catch(() => {});
await W(() => window.MF.runCmd('new.ellipse'));
await wait();
check('menu adds a shape', (await layers()).length === 2);
noNewErrors('shapes', mark);

// shape builder: two overlapping shapes united by the Rust booleans
mark = errors.length;
await W(() => window.MF.runCmd('layer.selectAll'));
await W(() => window.MF.runCmd('tool.builder'));
await wait(250);
const frags = await W(() => window.MF.Builder.st?.pieces?.length ?? 0);
check('shape builder splits overlaps into regions', frags >= 2, `${frags} regions`);
await shot('02-builder');
await page.keyboard.press('Enter'); await wait(250);
await closeAll(); await page.keyboard.press('s'); await wait();
noNewErrors('shape builder', mark);

mark = errors.length;
await page.keyboard.press('b'); await click([40, -100]); await click([130, -90]); await click([90, -20]); await page.keyboard.press('Enter'); await wait();
check('pen tool', (await layers()).some((l) => l.startsWith('path')), `${await toolIs()} ${await layers()}`);
const before = (await layers()).length;
await page.keyboard.press('p'); await drag([30, 40], [150, 110]);
check('pencil tool', (await layers()).length === before + 1, `${await toolIs()}`);
await page.keyboard.press('n'); await wait();
await page.keyboard.press('s'); await wait();
noNewErrors('path tools', mark);

mark = errors.length;
await page.keyboard.press('t'); await click([-100, 90]); await page.keyboard.type('Helo wrld'); await wait(200);
check('text typed on the canvas', await W(() => window.MF.P.layers.some((l) => l.type === 'text')));
await shot('03-text');
await closeAll(); await page.keyboard.press('s'); await wait();
noNewErrors('text tool', mark);

// ───── spell check menu on a name field ─────
mark = errors.length;
await W(() => window.MF.runCmd('comp.settings')); await wait(200);
const field = await page.$('#modal input[spellcheck="true"]');
await field.click();
await field.evaluate((el) => el.select());
await page.keyboard.type('Blue elefant');
const fb = await field.boundingBox();
const wordX = await W((el) => { const c = document.createElement('canvas').getContext('2d'); c.font = getComputedStyle(el).font; return c.measureText('Blue elef').width + parseFloat(getComputedStyle(el).paddingLeft); }, field);
await page.mouse.click(fb.x + wordX, fb.y + fb.height / 2, { button: 'right' });
await page.waitForFunction(() => [...document.querySelectorAll('.ctx-menu button, .ctx button, [role="menu"] button, .cm-item')].some((b) => /elephant/i.test(b.textContent)), { timeout: 8000 }).catch(() => {});
const menuText = await W(() => [...document.querySelectorAll('body > div')].filter((d) => /Paste/.test(d.textContent) && getComputedStyle(d).position === 'fixed').map((d) => d.innerText).join('\n'));
check('spelling suggestions from the engine', /elephant/i.test(menuText), JSON.stringify(menuText.slice(0, 160)));
await shot('04-spell');
await closeAll();
noNewErrors('spell menu', mark);

// ───── browser features are off ─────
const blocked = await W(() => {
  const fire = (init) => { const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }); document.body.dispatchEvent(e); return e.defaultPrevented; };
  const keys = { print: { key: 'p', code: 'KeyP', ctrlKey: true }, find: { key: 'f', code: 'KeyF', ctrlKey: true }, findNext: { key: 'F3', code: 'F3' }, reload: { key: 'r', code: 'KeyR', ctrlKey: true }, f5: { key: 'F5', code: 'F5' }, caret: { key: 'F7', code: 'F7' }, savePage: { key: 's', code: 'KeyS', ctrlKey: true }, source: { key: 'u', code: 'KeyU', ctrlKey: true }, downloads: { key: 'j', code: 'KeyJ', ctrlKey: true } };
  const open = Object.entries(keys).filter(([, k]) => !fire(k)).map(([n]) => n);
  const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  document.querySelector('#status').dispatchEvent(menu);
  const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -100 });
  document.querySelector('#status').dispatchEvent(wheel);
  return { open, nativeMenu: !menu.defaultPrevented, zoom: !wheel.defaultPrevented };
});
await closeAll();
check('browser shortcuts blocked', !blocked.open.length, blocked.open.join(','));
check('no browser context menu', !blocked.nativeMenu);
check('no page zoom', !blocked.zoom);

// ───── the tool column and its editor (VectorForge's) ─────
mark = errors.length;
const key = async (...ks) => { await W(() => document.activeElement?.blur?.()); for (const k of ks.slice(0, -1)) await page.keyboard.down(k); await page.keyboard.press(ks.at(-1)); for (const k of ks.slice(0, -1).reverse()) await page.keyboard.up(k); await wait(60); };
const state = () => W(() => `${window.MF.S.tool}:${window.MF.S.shapeKind}`);
await key('s');
const shapeButton = '#toolbar .tool-btn[data-tool="rect"], #toolbar .tool-btn[data-tool="ellipse"], #toolbar .tool-btn[data-tool="star"], #toolbar .tool-btn[data-tool="shape"], #toolbar .tool-btn[data-tool="spiral"], #toolbar .tool-btn[data-tool="polygon"]';
await page.click(shapeButton, { button: 'right' }); await wait();
check('a grouped button opens its tools', (await W(() => document.querySelectorAll('.tx-fly .tx-fly-item').length)) === 6);
await page.mouse.click(...at(200, 150)); await wait();
check('and closes on a click elsewhere', !(await page.$('.tx-fly')));
for (const [k, want] of [['r', 'shape:rect'], ['e', 'shape:ellipse'], ['i', 'shape:spiral'], ['b', 'pen'], ['p', 'pencil'], ['g', 'gradient'], ['n', 'node'], ['z', 'zoom'], ['t', 'text'], ['s', 'select']]) {
  await key(k);
  check(`key ${k} picks ${want}`, (await state()).startsWith(want), await state());
}
await page.click('#toolbar .tx-all'); await wait();
check('All Tools lists every tool', (await W(() => document.querySelectorAll('.tx-drawer .tx-tool').length)) === 21);
const box = async (q) => (await page.$(q)).boundingBox();
const dragEl = async (from, to) => { const a = await box(from), b = await box(to); await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 10 }); await page.mouse.up(); await wait(); };
await dragEl('#toolbar .tool-btn[data-tool="anchor"]', '.tx-drawer-head span');
check('dragging a tool onto All Tools takes it off', !(await page.$('#toolbar [data-tool="anchor"]')));
await dragEl('.tx-drawer [data-tool="anchor"]', '#toolbar .tool-btn[data-tool="pen"]');
check('and back onto a button joins it', (await W(() => window.MF.Prefs.toolLayout.some((g) => g.includes('pen') && g.includes('anchor')))));
await shot('04b-all-tools');
await W(() => [...document.querySelectorAll('.tx-drawer button')].find((b) => b.textContent === 'Reset').click()); await wait();
check('Reset puts the column back', !!(await page.$('#toolbar .tool-btn[data-tool="anchor"]')));
await key('Escape');
check('Escape closes All Tools', !(await page.$('.tx-drawer')));
await page.click('#toolbar .tx-cols'); await wait();
check('the column widens to two', await W(() => document.querySelector('#toolbar').dataset.cols === '2' && document.querySelector('#toolbar').getBoundingClientRect().width > 60));
await shot('04c-two-columns');
await page.click('#toolbar .tx-cols'); await page.click('#toolbar .tx-cols'); await wait();
noNewErrors('tool column', mark);

// ───── VectorForge keys and mouse ─────
mark = errors.length;
await W(() => { const M = window.MF; M.Docs.open(M.normalize({ w: 640, h: 360, name: 'Keys', layers: [] }), {}); M.runCmd('new.rect'); M.runCmd('new.ellipse'); });
await wait(300);
const sel = () => W(() => { const L = window.MF.P.layers.find((l) => l.id === window.MF.S.sel); return L ? { kind: L.kind, pos: window.MF.evalProp(L, 'position', window.MF.S.t), rot: window.MF.evalProp(L, 'rotation', window.MF.S.t) } : null; });
const p0 = await sel();
await key('ArrowRight'); await key('Shift', 'ArrowDown');
const p1 = await sel();
check('arrows nudge (Shift ×10)', p1.pos[0] === p0.pos[0] + 2 && p1.pos[1] === p0.pos[1] + 20, `${p0.pos} → ${p1.pos}`);
await key('.'); await key('.'); await key(',');
check(', and . step frames', await W(() => Math.round(window.MF.S.t * window.MF.P.fps) === 1));
await key('Home');
await key('Control', 'a');
check('Ctrl+A selects every layer', await W(() => window.MF.S.selSet.size === 2));
await key('Control', 'g');
check('Ctrl+G groups', await W(() => window.MF.P.layers.length === 3));
await key('Control', 'Shift', 'G');
check('Ctrl+Shift+G ungroups', await W(() => window.MF.P.layers.length === 2), `${await W(() => window.MF.P.layers.length)}`);
await key('Escape');
check('Escape deselects', (await sel()) === null);
await key('Tab');
check('Tab selects a layer', (await sel()) !== null);
await key('Control', 'x');
check('Ctrl+X cuts', await W(() => window.MF.P.layers.length === 1));
await key('Control', 'v');
check('and Ctrl+V pastes', await W(() => window.MF.P.layers.length === 2));
const view = () => W(() => ({ z: window.MF.S.zoom, x: window.MF.S.panX, y: window.MF.S.panY }));
const v0 = await view();
await page.mouse.move(...at(0, 0)); await page.mouse.wheel({ deltaY: 100 }); await wait();
const v1 = await view();
check('the wheel scrolls', v1.z === v0.z && v1.y < v0.y, JSON.stringify([v0, v1]));
await page.keyboard.down('Control'); await page.mouse.wheel({ deltaY: -100 }); await page.keyboard.up('Control'); await wait();
check('Ctrl+wheel zooms', (await view()).z > v1.z);
noNewErrors('keys and mouse', mark);

// ───── keyframe look ─────
mark = errors.length;
await W(() => { const M = window.MF; M.loadDemo('spinner'); M.S.sel = M.P.layers[0].id; for (const L of M.P.layers) L.open = true; M.UI.refreshAll(); });
await wait(500);
const whites = () => W(() => { const c = document.querySelector('#tlcanvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0, red = 0; for (let i = 0; i < d.length; i += 4) { if (d[i] > 250 && d[i + 1] > 250 && d[i + 2] > 250) n++; if (d[i] > 250 && d[i + 1] < 5 && d[i + 2] < 5) red++; } return { n, red }; });
check('keyframes are white by default', (await whites()).n > 40, JSON.stringify(await whites()));
await shot('04d-keyframes');
await W(() => { window.MF.Prefs.keyLook = { fill: '#ff0000', size: 1.8 }; window.MF.Timeline.draw(); });
check('and follow the preference', (await whites()).red > 100, JSON.stringify(await whites()));
await W(() => { window.MF.Prefs.keyLook = null; window.MF.Timeline.draw(); window.MF.runCmd('edit.prefs'); });
await wait(300);
await W(() => [...document.querySelectorAll('.prefs-nav button')].find((b) => b.textContent === 'Editing').click()); await wait(200);
await W(() => document.querySelector('.kf-preview').scrollIntoView()); await wait(200);
check('Preferences has the keyframe settings', await W(() => /Keyframe size/.test(document.querySelector('.prefs-pane').textContent) && !!document.querySelector('.kf-preview')));
await shot('04e-keyframe-prefs');
await closeAll();
noNewErrors('keyframe look', mark);

// ───── sprite sheet and exports (ZIP comes from the engine) ─────
mark = errors.length;
await W(() => window.MF.loadDemo('spinner'));
await W(() => window.MF.setMode('sheet')); await wait(500);
check('sheet panel shows', await W(() => !!document.querySelector('#sheetpanel')?.getClientRects().length));
check('timeline hidden in sheet mode', await W(() => !document.querySelector('#timeline')?.getClientRects().length));
await shot('05-sheet');
await W(() => window.MF.runCmd('file.sheet')); await wait(1200);
await W(() => document.querySelector('.xp-open')?.click()); await wait(900);
check('the Export window shows the sheet to be exported', await W(() => !!document.querySelector('.xp-canvas')?.getClientRects().length && /\d+ × \d+ px/.test(document.querySelector('.xp-info')?.textContent ?? '')), await W(() => document.querySelector('.xp-info')?.textContent));
await shot('05b-export-window');
await W(() => document.querySelector('.dlg.xp-dlg .df .btn.primary')?.click()); await wait(1200); await closeAll();
await W(() => window.MF.setMode('animate')); await wait(300);
check('timeline back in animate mode', await W(() => !!document.querySelector('#timeline')?.getClientRects().length));
await W(() => window.MF.runCmd('file.frame')); await wait(600); await closeAll();
await W(() => window.MF.runCmd('file.save')); await wait(600); await closeAll();
const got = readdirSync(downloads);
check('sheet, frame and project saved', got.some((f) => f.endsWith('.png')) && got.some((f) => f.endsWith('.mfproj')), got.join(', '));
noNewErrors('exports', mark);

// ───── docking ─────
mark = errors.length;
await W(() => window.MF.runCmd('window.timeline')); await wait();
check('Window menu hides the timeline', await W(() => !document.querySelector('#timeline')?.getClientRects().length));
await W(() => window.MF.runCmd('window.timeline')); await wait();
check('and shows it again', await W(() => !!document.querySelector('#timeline')?.getClientRects().length));
await W(() => window.MF.panels.dock('timeline', 'top')); await wait();
check('timeline docks on top', await W(() => !!document.querySelector('.dock.top #timeline')));
await W(() => window.MF.panels.dock('timeline', 'left')); await wait();
check('timeline docks at a side, with room for its keys', await W(() => document.querySelector('.dock.left #timeline #tlright')?.getBoundingClientRect().width > 150));
await W(() => window.MF.panels.dock('properties', 'left')); await wait();
check('properties docks on the left', await W(() => !!document.querySelector('.dock.left #pane-props')));
await W(() => document.querySelector('.dock.left .dock-fold')?.click()); await wait();
check('side column collapses to icons', await W(() => !!document.querySelector('.dock.left .dock-col.iconic .qs-btn')));
check('left dock sits between the tools and the canvas', await W(() => { const x = (q) => document.querySelector(q).getBoundingClientRect().x; return x('#toolbar') < x('.dock.left') && x('.dock.left') < x('.center'); }));
await shot('06-docked');
await W(() => window.MF.runCmd('window.reset')); await wait();
noNewErrors('docking', mark);
await shot('07-end');

// ───── autosave, opening a project, text → shapes from a font file ─────
mark = errors.length;
await W(() => window.MF.loadDemo('dial')); await wait(1500);
await page.reload({ waitUntil: 'networkidle0' }); await page.waitForFunction(() => window.MF?.CMDS); await wait(800);
check('work is still there after a restart', await W(() => window.MF.P.layers.length) === 19, `${await W(() => window.MF.P.name)} ${await W(() => window.MF.P.layers.length)} layers`);
const spinner = `${downloads}/Spinner.mfproj`;
let [chooser] = await Promise.all([page.waitForFileChooser(), W(() => window.MF.runCmd('file.open'))]);
await chooser.accept([spinner]); await wait(800);
check('a project file opens', await W(() => window.MF.P.name === 'Spinner' && window.MF.P.layers.length === 2));
const font = ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf', 'C:\\Windows\\Fonts\\arial.ttf'].find((f) => existsSync(f));
if (font) {
  await W(() => { window.MF.loadDemo('type'); const M = window.MF; M.S.sel = M.P.layers.find((l) => l.type === 'text').id; M.UI.refreshAll(); M.runCmd('text.outline'); });
  await wait(200);
  const before = await W(() => window.MF.P.layers.length);
  const press = (label) => W((label) => [...document.querySelectorAll('button')].find((b) => b.textContent === label)?.click(), label);
  await press('One layer per letter');
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Choose font file…'), { timeout: 8000 });
  [chooser] = await Promise.all([page.waitForFileChooser(), press('Choose font file…')]);
  await chooser.accept([font]); await wait(1200);
  check('text turns into shapes', await W(() => window.MF.P.layers.length) > before, `${before} → ${await W(() => window.MF.P.layers.length)}`);
}
noNewErrors('files', mark);

// ───── vector editing and VectorForge drawings ─────
mark = errors.length;
const drawing = fileURLToPath(new URL('./fixtures/sample.vforge', import.meta.url));
await closeAll();
await W(() => { const M = window.MF; M.Docs.open(M.normalize({ w: 640, h: 360, name: 'Vectors', layers: [] }), {}); M.S.shapeKind = 'rect'; M.runCmd('new.rect'); });
await wait(300);
const pressButton = (label) => W((label) => [...document.querySelectorAll('button')].find((b) => b.textContent === label)?.click(), label);
await pressButton('+ Fill'); await wait(); await pressButton('+ Stroke'); await wait();
check('a layer takes several fills and strokes', await W(() => { const L = window.MF.P.layers[0]; return L.fills?.length === 1 && L.strokes?.length === 1 && !!L.props.stroke2; }));
[chooser] = await Promise.all([page.waitForFileChooser(), W(() => window.MF.runCmd('file.import'))]);
await chooser.accept([drawing]); await wait(1200);
check('a VectorForge drawing drops in as one group', await W(() => { const P = window.MF.P; const top = P.layers.filter((l) => !l.parent); return top.length === 2 && top[0].name === 'sample' && top[0].type === 'null' && P.layers.length === 18; }), `${await W(() => window.MF.P.layers.length)} layers`);
await shot('08-vforge-import');
await W(() => window.MF.runCmd('edit.undo')); await wait(300);
check('and undoes in one step', await W(() => window.MF.P.layers.length === 1));
[chooser] = await Promise.all([page.waitForFileChooser(), W(() => window.MF.runCmd('file.open'))]);
await chooser.accept([drawing]); await wait(1200);
check('File › Open makes a composition of its size', await W(() => { const P = window.MF.P; return P.name === 'sample' && P.w === 800 && P.h === 600 && P.guides.length === 2; }));
await shot('09-vforge-open');
noNewErrors('VectorForge drawings', mark);

// ───── the control bar, the switch, the speed box and the scroll bars ─────
await fresh();
await W(() => { window.MF.loadDemo('star'); }); await wait(500);
mark = errors.length;
const cbText = () => W(() => document.querySelector('#cb')?.innerText.replace(/\s+/g, ' ').trim());
await W(() => { const M = window.MF; M.activateTool('select'); M.S.sel = null; M.S.selKeys.clear(); M.UI.refreshAll(); document.querySelectorAll('.cm').forEach((m) => m.remove()); }); await wait();
check('no floating tool bars', !(await page.$('#viewport .floatbar, #nodebar, #gradbar, #warpbar, #envbar, #pencilbar, #builderbar')));
check('nothing selected: composition settings and preferences in the bar', /No Selection/.test(await cbText()) && /Composition settings/.test(await cbText()) && /Preferences/.test(await cbText()), await cbText());
await shot('20-bar-none');
await W(() => { const M = window.MF; M.runCmd('new.rect'); M.activateTool('select'); M.UI.refreshAll(); }); await wait(250);
check('a selected layer: its name and X / Y / W / H', /Rectangle/.test(await cbText()) && (await W(() => document.querySelectorAll('#cb .nb').length)) >= 5, await cbText());
const typeIn = async (title, v) => { await page.click(`#cb .nb[title="${title}"] input`); await page.keyboard.type(String(v)); await page.keyboard.press('Enter'); await wait(120); };
await typeIn('Width', 240);
check('typing W resizes the layer', await W(() => { const b = window.MF.View.groupBox(); return Math.abs(b.w - 240) < 0.5; }));
await page.click('#cb [title^="Rotate 90° clockwise"]'); await wait(150);
check('Rotate 90°', await W(() => Math.abs(window.MF.P.layers.find((l) => l.id === window.MF.S.sel).props.rotation.v - 90) < 0.01));
await shot('21-bar-select');
for (const [tool, want] of [['gradient', /Rectangle/], ['warp', /Done/], ['envelope', /Bend/], ['pencil', /Smoothness/], ['builder', /Apply|Rectangle/], ['rect', /Rectangle/], ['node', /Nodes/]]) {
  await W((t) => window.MF.activateTool(t), tool); await wait(200);
  check(`the bar shows the ${tool} tool's controls`, want.test(await cbText()), await cbText());
  await shot(`22-bar-${tool}`);
}
await W(() => window.MF.activateTool('select')); await wait(150);
const seg = await W(() => { const r = document.querySelector('#options .modeseg').getBoundingClientRect(), o = document.querySelector('#options').getBoundingClientRect(), b = document.querySelector('.modeseg .mtab').getBoundingClientRect(); return { right: o.right - r.right, inRow: r.top >= o.top && r.bottom <= o.bottom, h: b.height, radius: getComputedStyle(document.querySelector('.modeseg .mtab')).borderRadius }; });
check('Animate / Sheet sits at the right of the top bar, taller, with the app’s corners', seg.inRow && seg.right < 12 && seg.h >= 26 && seg.radius === '3px', JSON.stringify(seg));
await page.click('.modeseg [data-mode="sheet"]'); await wait(300);
check('the switch changes workspace', await W(() => window.MF.S.mode === 'sheet'));
await page.click('.modeseg [data-mode="animate"]'); await wait(300);
check('canvas and timeline have X and Y scroll bars', (await W(() => ['#viewport > .cv-sb.h', '#viewport > .cv-sb.v', '#tlright > .cv-sb.h', '#tlright > .cv-sb.v'].every((q) => { const r = document.querySelector(q)?.getBoundingClientRect(); return r && r.width > 10 && r.height > 10; }))));
const center = async (q) => { const b = await (await page.$(q)).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const dragBar = async (q, dx, dy) => { const [x, y] = await center(q); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y + dy, { steps: 5 }); await page.mouse.up(); await wait(120); };
let pan = await W(() => [window.MF.S.panX, window.MF.S.panY]);
await dragBar('#viewport > .cv-sb.h .sb-track > i', 60, 0);
await dragBar('#viewport > .cv-sb.v .sb-track > i', 0, 40);
let pan2 = await W(() => [window.MF.S.panX, window.MF.S.panY]);
check('dragging the canvas thumbs pans', pan2[0] < pan[0] - 20 && pan2[1] < pan[1] - 20, `${pan} → ${pan2}`);
await page.click('#viewport > .cv-sb.h .sb-inc'); await wait(100);
check('the canvas arrow steps', (await W(() => window.MF.S.panX)) < pan2[0] - 30);
await page.click('#viewport > .cv-corner'); await wait(150);
await page.click('#tlbar [title="Zoom timeline in"]'); await page.click('#tlbar [title="Zoom timeline in"]'); await page.click('#tlbar [title="Zoom timeline in"]'); await wait(150);
await dragBar('#tlright > .cv-sb.h .sb-track > i', 80, 0);
check('dragging the timeline thumb scrolls time', (await W(() => window.MF.S.tlScroll)) > 20, String(await W(() => window.MF.S.tlScroll)));
await shot('23-scrollbars');
await page.click('#tlright > .cv-corner'); await wait(100);
await page.click('#tl-speed input'); await page.keyboard.type('2'); await page.keyboard.press('Enter'); await wait(100);
check('the speed box sets playback speed', (await W(() => window.MF.S.speed)) === 2);
const played = async () => { await W(() => { window.MF.S.t = 0; window.MF.S.loop = true; window.MF.P.duration = 20; document.querySelector('#tlbar [title^="Play / pause"]').click(); }); await wait(900); const t = await W(() => window.MF.S.t); await W(() => document.querySelector('#tlbar [title^="Play / pause"]').click()); await wait(80); return t; };
const fast = await played();
await shot('24-speed');
await page.click('#tl-speed .nb-reset'); await wait(100);
check('its reset arrow goes back to ×1', (await W(() => window.MF.S.speed)) === 1);
const normal = await played();
check('×2 plays about twice as fast', fast > normal * 1.5 && fast < normal * 2.6, `${fast} vs ${normal}`);
noNewErrors('control bar, scroll bars and speed without errors', mark);

// ───── VectorForge's live corners and ellipse knots ─────
await fresh();
await W(() => { window.MF.loadDemo('star'); }); await wait(500);
mark = errors.length;
await W(() => { const M = window.MF; M.runCmd('new.rect'); M.activateTool('select'); M.UI.refreshAll(); }); await wait(250);
const canvasAt = await W(() => { const r = window.MF.View.c.getBoundingClientRect(); return [r.left, r.top]; });
const widgetAt = async (n) => { const p = await W((i) => { const V = window.MF.View, w = V.widgets()[i]; return V.c2s(w.world[0], w.world[1]); }, n); return [canvasAt[0] + p[0], canvasAt[1] + p[1]]; };
const dragFrom = async ([x, y], dx, dy) => { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y + dy, { steps: 6 }); await page.mouse.up(); await wait(150); };
const lay = () => W(() => { const M = window.MF, L = M.P.layers.find((l) => l.id === M.S.sel), ev = M.evalLayer(L, M.S.t); return { type: L.type, kind: L.kind, radius: ev.radius, cornerR: ev.cornerR, style: L.cornerStyle, styles: L.cornerStyles, size: ev.size, start: ev.arcStart, end: ev.arcEnd, arc: L.arcType }; });
check('a rectangle shows four corner widgets', (await W(() => window.MF.View.widgets().length)) === 4);
await dragFrom(await widgetAt(0), 22, 22);
let st = await lay();
check('dragging a corner widget rounds every corner', st.radius > 5 && !st.cornerR.length, JSON.stringify(st));
await wait(500);
await page.mouse.click(...(await widgetAt(1))); await wait(550);
const rad0 = st.radius;
await dragFrom(await widgetAt(1), -12, 12);
st = await lay();
check('a picked corner changes alone', st.cornerR.length === 4 && st.cornerR[1] > before + 3 && Math.abs(st.cornerR[0] - rad0) < 0.2, JSON.stringify(st));
await shot('25-corners');
await wait(500);
await page.keyboard.press('Escape'); await wait(100);
await page.keyboard.down('Control'); await page.mouse.click(...(await widgetAt(2))); await page.keyboard.up('Control'); await wait(200);
st = await lay();
check('Ctrl+click goes to the next corner style on every corner', st.style === 'inverted', JSON.stringify(st));
await wait(500);
const w0 = await widgetAt(0);
await page.mouse.click(...w0); await wait(60); await page.mouse.click(...w0); await wait(250);
check('a double-click opens the Corners window', /Corners/.test((await W(() => document.querySelector('#modal .dt')?.textContent)) ?? ''));
await shot('26-corners-window');
await page.click('#modal .cd [title="Chamfer"]');
await page.click('#modal .cd .nb input'); await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control'); await page.keyboard.type('14'); await page.keyboard.press('Tab');
await page.click('#modal .df .btn.primary'); await wait(250);
st = await lay();
check('the Corners window sets style and radius', (st.styles?.includes('chamfer') || st.style === 'chamfer') && (st.cornerR.includes(14) || st.radius === 14), JSON.stringify(st));
await W(() => window.MF.activateTool('node')); await wait(200);
st = await lay();
check('the Node tool keeps a live shape live', st.type === 'shape' && (await W(() => window.MF.View.widgets().length)) === 4, JSON.stringify(st));
await W(() => { const M = window.MF; M.activateTool('select'); M.runCmd('new.ellipse'); M.activateTool('node'); M.UI.refreshAll(); }); await wait(250);
const knot = async (which) => { const p = await W((w) => { const M = window.MF, L = M.P.layers.find((l) => l.id === M.S.sel), ev = M.evalLayer(L, M.S.t), rx = ev.size[0] / 2, ry = ev.size[1] / 2, a = ((w === 'start' ? ev.arcStart : ev.arcEnd) || 0) * Math.PI / 180, local = w === 'rx' ? [rx, 0] : [rx * Math.cos(a), ry * Math.sin(a)]; const q = M.layerWorld(L, M.S.t, ev).transformPoint(new DOMPoint(local[0], local[1])), c = M.View.c2s(q.x, q.y), o = M.View.c2s(...(() => { const z = M.layerWorld(L, M.S.t, ev).transformPoint(new DOMPoint(0, 0)); return [z.x, z.y]; })()); return { c, o }; }, which); return { at: [canvasAt[0] + p.c[0], canvasAt[1] + p.c[1]], center: [canvasAt[0] + p.o[0], canvasAt[1] + p.o[1]] }; };
let k = await knot('start');
// Down and well outside the ellipse: a slice from about 90° round to 0°.
const R = Math.hypot(k.at[0] - k.center[0], k.at[1] - k.center[1]);
await page.mouse.move(...k.at); await page.mouse.down(); await page.mouse.move(k.center[0], k.center[1] + R * 1.6, { steps: 8 }); await page.mouse.up(); await wait(200);
st = await lay();
check('an arc knot makes a pie (the start knot is on top, as in VectorForge)', st.kind === 'ellipse' && Math.abs(st.start - 90) < 3 && st.end === 0 && st.arc === 'slice', JSON.stringify(st));
await shot('27-arc');
k = await knot('start');
await page.mouse.move(...k.at); await page.mouse.down(); await page.mouse.move(k.center[0] - 4, k.center[1] + 4, { steps: 8 }); await page.mouse.up(); await wait(200);
st = await lay();
check('dragged inside it becomes an open arc', st.arc === 'arc', JSON.stringify(st));
check('the bar shows the arc settings', /Arc start/.test(await cbText()) && /Whole/.test(await cbText()), await cbText());
await W(() => [...document.querySelectorAll('#cb button')].find((b) => b.textContent === 'Whole').click()); await wait(150);
st = await lay();
check('Whole makes it a full ellipse again', st.start === 0 && st.end === 0, JSON.stringify(st));
noNewErrors('corners and arcs without errors', mark);

// ───── the Type tool, as in VectorForge ─────
await fresh();
await W(() => { window.MF.loadDemo('star'); }); await wait(500);
mark = errors.length;
await W(() => { const M = window.MF; M.P.layers.length = 0; M.P.w = 400; M.P.h = 400; M.UI.refreshAll(); M.View.fit(); M.activateTool('text'); }); await wait(200);
const compAt = async (cx, cy) => { const o = await W(() => { const r = window.MF.View.c.getBoundingClientRect(); return [r.left, r.top]; }); const p = await W((a, b) => window.MF.View.c2s(a, b), cx, cy); return [o[0] + p[0], o[1] + p[1]]; };
const tt_textLayers = () => W(() => window.MF.P.layers.filter((l) => l.type === 'text').map((l) => ({ text: l.text, box: l.boxWidth || 0, align: l.align, x: window.MF.evalProp(l, 'position', 0)[0], lines: window.MF.layerBounds(l, window.MF.evalLayer(l, 0)).h })));
await page.mouse.click(...(await compAt(40, 80))); await wait(250);
check('a click makes point text with “Sample Text” selected', await W(() => { const ta = document.querySelector('#canvastext'); return !!ta && ta.textContent === 'Sample Text' && getSelection().toString() === 'Sample Text'; }));
await page.keyboard.type('Point'); await page.keyboard.press('Escape'); await wait(250);
let tt_tx = await tt_textLayers();
check('typing replaces it; point text starts at the click', tt_tx.length === 1 && tt_tx[0].text === 'Point' && !tt_tx[0].box && tt_tx[0].align === 'left' && Math.abs(tt_tx[0].x - 40) <= 6, JSON.stringify(tt_tx));
await W(() => window.MF.activateTool('text')); await wait(100);
const p0t = await compAt(60, 160), p1t = await compAt(260, 300);
await page.mouse.move(...p0t); await page.mouse.down(); await page.mouse.move(...p1t, { steps: 6 }); await page.mouse.up(); await wait(250);
await page.keyboard.type('the quick brown fox jumps over the lazy dog'); await wait(200);
tt_tx = await tt_textLayers();
const tt_box = tt_tx.find((t) => t.box);
check('a drag makes a text box and the words wrap inside it', !!tt_box && Math.abs(tt_box.box - 200) <= 6 && tt_box.lines > 120, JSON.stringify(tt_tx));
await shot('28-textbox');
const tt_handle = await W(() => { const M = window.MF, L = M.P.layers.find((l) => l.boxWidth), ev = M.evalLayer(L, 0), bb = M.layerBounds(L, ev), m = M.layerWorld(L, 0, ev), q = m.transformPoint(new DOMPoint(bb.x + bb.w, bb.y + bb.h / 2)), r = M.View.c.getBoundingClientRect(), s = M.View.c2s(q.x, q.y), l = m.transformPoint(new DOMPoint(bb.x, 0)); return { at: [r.left + s[0] + 7, r.top + s[1]], left: l.x, w: L.boxWidth }; });
await page.mouse.move(...tt_handle.at); await page.mouse.down(); await page.mouse.move(tt_handle.at[0] + 120, tt_handle.at[1], { steps: 6 }); await page.mouse.up(); await wait(200);
const tt_after = await W(() => { const M = window.MF, L = M.P.layers.find((l) => l.boxWidth), ev = M.evalLayer(L, 0), bb = M.layerBounds(L, ev), m = M.layerWorld(L, 0, ev); return { w: L.boxWidth, left: m.transformPoint(new DOMPoint(bb.x, 0)).x, typing: !!document.querySelector('#canvastext') }; });
check('the width handle widens the box from its left edge, while typing', tt_after.w > tt_handle.w + 40 && Math.abs(tt_after.left - tt_handle.left) < 1 && tt_after.typing, JSON.stringify([tt_handle, tt_after]));
await page.keyboard.press('Escape'); await wait(200);
noNewErrors('the Type tool without errors', mark);

// ───── the Select tool's rotate handles, as in VectorForge ─────
await fresh();
await W(() => { window.MF.loadDemo('star'); }); await wait(500);
mark = errors.length;
await W(() => { const M = window.MF; M.P.layers.length = 0; M.runCmd('new.rect'); M.activateTool('select'); M.UI.refreshAll(); M.View.fit(); }); await wait(250);
const layerBox = () => W(() => { const M = window.MF, L = M.P.layers[0], ev = M.evalLayer(L, M.S.t), q = M.View.layerScreenQuad(L, ev), r = M.View.c.getBoundingClientRect(); return { quad: q.map((p) => [r.left + p[0], r.top + p[1]]), rot: ev.rotation, anchor: ev.anchor, rotating: M.Box.rotating, widgets: M.View.widgets().length }; });
let rb = await layerBox();
const mid = [(rb.quad[0][0] + rb.quad[2][0]) / 2 + 20, (rb.quad[0][1] + rb.quad[2][1]) / 2 + 20];
await page.mouse.click(...mid); await wait(500);
rb = await layerBox();
check('clicking a selected layer shows the rotate handles (no corner widgets there)', rb.rotating && rb.widgets === 0, JSON.stringify(rb));
await shot('29-rotate');
await page.mouse.move(rb.quad[1][0] + 6, rb.quad[1][1] - 6); await page.mouse.down(); await page.mouse.move(rb.quad[2][0] + 6, rb.quad[2][1] + 6, { steps: 8 }); await page.mouse.up(); await wait(200);
rb = await layerBox();
check('dragging a corner arrow rotates', Math.abs(rb.rot - 90) < 3, String(rb.rot));
const ctr = [(rb.quad[0][0] + rb.quad[2][0]) / 2, (rb.quad[0][1] + rb.quad[2][1]) / 2];
await page.mouse.move(...ctr); await page.mouse.down(); await page.mouse.move(ctr[0] + 40, ctr[1] + 10, { steps: 6 }); await page.mouse.up(); await wait(200);
rb = await layerBox();
check('the rotation center can be dragged', Math.hypot(...rb.anchor) > 5, JSON.stringify(rb.anchor));
await page.mouse.click(ctr[0] - 25, ctr[1] - 25); await wait(300);
rb = await layerBox();
check('clicking again goes back to the scale handles', !rb.rotating, JSON.stringify(rb));
noNewErrors('rotate handles without errors', mark);

// ───── fonts ─────
await fresh();
await W(() => { window.MF.loadDemo('star'); }); await wait(500);
mark = errors.length;
await W(() => { const M = window.MF; M.P.layers.length = 0; M.runCmd('new.text'); }); await wait(250);
await page.keyboard.press('Escape'); await wait(150);
await W(() => { const M = window.MF; M.activateTool('text'); M.UI.refreshAll(); }); await wait(250);
check('new text is System UI Bold', await W(() => { const l = window.MF.P.layers[0]; return l.font === 'system-ui, sans-serif' && l.weight === 700 && document.querySelector('#cb .font-field input').value === 'System UI'; }));
check('the Type tool’s bar has the text settings', /Size/.test(await cbText()) && (await W(() => !!document.querySelector('#cb [title="Align center"]') && !!document.querySelector('#cb .font-reload'))), await cbText());
await page.click('#cb .font-field input'); await page.keyboard.type('Geor'); await page.keyboard.press('Enter'); await wait(250);
check('typing in the font box picks a font', await W(() => window.MF.P.layers[0].font === 'Georgia'));
await page.click('#cb [title^="Italic"]'); await wait(150);
check('italic from the bar', await W(() => window.MF.P.layers[0].italic === true));
await page.click('#cb .font-reload'); await wait(300);
await shot('30-fonts');
await page.click('#cb .font-field .dd-arrow'); await wait(200);
check('the list has System UI first and can reread the installed fonts', await W(() => { const t = [...document.querySelectorAll('.dd-list .dd-item')].map((b) => b.textContent); return t[0].startsWith('System UI') && t.some((x) => /Read installed fonts again/.test(x)); }));
await shot('31-font-list');
await page.keyboard.press('Escape');
noNewErrors('fonts without errors', mark);

// ───── VectorForge's effects ─────
await fresh();
mark = errors.length;
const [fx_chooser] = await Promise.all([page.waitForFileChooser(), W(() => window.MF.runCmd('file.open'))]);
await fx_chooser.accept([fileURLToPath(new URL('./fixtures/effects.vforge', import.meta.url))]); await wait(800);
const fx_layer = () => W(() => { const L = window.MF.P.layers.find((l) => l.name === 'Target'); return { fx: L?.strokes?.[0]?.fx ?? [], fillFx: L?.fillFx ?? [], pathFx: L?.pathFx ?? [] }; });
check('a .vforge brings each stroke’s effects', (await fx_layer()).fx[0]?.kind === 'offset' && (await fx_layer()).fx[0]?.distance === 60, JSON.stringify(await fx_layer()));
// The offset stroke is a ring 60 px outside the circle (radius 200): green there, nothing between it and the black outline.
const fx_pixel = (r) => W((radius) => { const M = window.MF, c = M.renderFrameCanvas(0), k = c.width / M.P.w; return [...c.getContext('2d').getImageData(Math.round(500 * k), Math.round((500 - radius) * k), 1, 1).data]; }, r);
const fx_ring = await fx_pixel(280), fx_gap = await fx_pixel(240);
check('the effect is drawn: the extra stroke lies on its offset outline', fx_ring[1] > 200 && fx_ring[0] < 60 && fx_gap[3] === 0, JSON.stringify([fx_ring, fx_gap]));
await W(() => { const M = window.MF, L = M.P.layers.find((l) => l.name === 'Target'); M.S.sel = L.id; M.S.selSet = new Set([L.id]); M.UI.refreshAll(); }); await wait(300);
const fx_pick = async (title, label) => {
  await W((t) => { const box = document.querySelector(`#pane-props .dd[title^="${t}"], #pane-props [title^="${t}"]`); box.scrollIntoView({ block: 'center' }); (box.querySelector('.dd-arrow') ?? box).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); }, title); await wait(200);
  await W((l) => [...document.querySelectorAll('.dd-list .dd-item')].find((b) => b.textContent === l).click(), label); await wait(300);
};
await fx_pick('An effect on this fill only', 'Roughen');
check('an effect can be added to the fill', (await fx_layer()).fillFx[0]?.kind === 'roughen', JSON.stringify(await fx_layer()));
await fx_pick('Add a path effect', 'Dashed Stroke');
check('a path effect can be added', (await fx_layer()).pathFx.length === 1, JSON.stringify(await fx_layer()));
await shot('32-effects');
await W(() => window.MF.runCmd('edit.undo')); await W(() => window.MF.runCmd('edit.undo')); await wait(300);
check('undo takes the added effects away', (await fx_layer()).fillFx.length === 0 && (await fx_layer()).pathFx.length === 0, JSON.stringify(await fx_layer()));
noNewErrors('effects without errors', mark);

// ───── the timeline: keys before bars, and nothing leaves the composition ─────
await fresh();
mark = errors.length;
await W(() => { const M = window.MF; M.loadDemo('star'); }); await wait(500);
await W(() => { const M = window.MF; M.P.layers.length = 0; M.runCmd('new.rect'); const L = M.P.layers[0], D = M.P.duration; L.props.position.k = [{ id: 'ka', t: 0, v: [0.2, 0.5], e: [0, 0, 1, 1] }, { id: 'kb', t: D / 2, v: [0.8, 0.5], e: [0, 0, 1, 1] }]; L.open = false; M.UI.refreshAll(); }); await wait(300);
/** Screen position on the timeline of a time, on row `row`. */
const tl_at = (t, row = 0) => W((time, i) => { const T = window.MF.Timeline, r = T.c.getBoundingClientRect(); return [r.left + T.tx(time), r.top + 24 + i * 24 + 11]; }, t, row);
const tl_state = () => W(() => { const M = window.MF, L = M.P.layers[0]; return { D: M.P.duration, in: L.in ?? 0, out: L.out ?? M.P.duration, keys: L.props.position.k.map((k) => k.t), cursor: M.Timeline.c.style.cursor, tip: document.querySelector('#dragtip')?.textContent ?? '' }; });
const tl_drag = async (from, dx) => { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(from[0] + dx, from[1], { steps: 8 }); await page.mouse.up(); await wait(200); };
let tl_p = await tl_at((await tl_state()).D / 2);
await page.mouse.move(tl_p[0] + 8, tl_p[1] + 6); await wait(150);
let tl_s = await tl_state();
check('near a key on a layer’s bar the pointer takes the key and says which', tl_s.cursor === 'pointer' && /^Frame \d+ · Position/.test(tl_s.tip), JSON.stringify(tl_s));
await shot('33-key-hover');
await tl_drag([tl_p[0] + 8, tl_p[1] + 6], 60);
tl_s = await tl_state();
check('dragging there moves the key, not the layer', tl_s.keys[1] > tl_s.D / 2 && tl_s.in === 0 && tl_s.out === tl_s.D, JSON.stringify(tl_s));
await tl_drag(await tl_at(tl_s.keys[1]), 3000);
tl_s = await tl_state();
check('a key stops at the end of the timeline', Math.abs(tl_s.keys[1] - tl_s.D) < 1e-6, JSON.stringify(tl_s));
await tl_drag(await tl_at(tl_s.keys[1]), -3000);
tl_s = await tl_state();
check('and at its start', tl_s.keys.every((k) => k >= 0), JSON.stringify(tl_s));
await W(() => { const M = window.MF, L = M.P.layers[0], D = M.P.duration; L.props.position.k = [{ id: 'kc', t: D * 0.3, v: [0.2, 0.5], e: [0, 0, 1, 1] }]; M.UI.refreshAll(); }); await wait(200);
await tl_drag(await tl_at((await tl_state()).D * 0.7), 200);
tl_s = await tl_state();
check('a bar as long as the timeline can’t be dragged out of it', tl_s.in === 0 && tl_s.out === tl_s.D && Math.abs(tl_s.keys[0] - tl_s.D * 0.3) < 1e-6, JSON.stringify(tl_s));
const tl_end = await tl_at(tl_s.D);
await tl_drag([tl_end[0] - 2, tl_end[1]], -200);
tl_s = await tl_state();
check('its end can be trimmed', tl_s.out < tl_s.D, JSON.stringify(tl_s));
const tl_len = tl_s.out - tl_s.in;
await tl_drag(await tl_at(tl_s.out * 0.8), 3000);
tl_s = await tl_state();
check('a trimmed bar moves, and stops at the end with its length kept', Math.abs(tl_s.out - tl_s.D) < 1e-6 && Math.abs(tl_s.out - tl_s.in - tl_len) < 1e-6 && tl_s.keys[0] <= tl_s.D, JSON.stringify(tl_s));
await tl_drag(await tl_at(tl_s.in + tl_len * 0.8), -3000);
tl_s = await tl_state();
check('and at the start', tl_s.in === 0 && Math.abs(tl_s.out - tl_len) < 1e-6 && tl_s.keys[0] >= 0, JSON.stringify(tl_s));
noNewErrors('the timeline limits without errors', mark);

// ───── dragging the pink box over the sprite sheet ─────
await fresh();
mark = errors.length;
await W(() => { window.MF.loadDemo('spinner'); }); await wait(500);
await W(() => window.MF.setMode('sheet')); await wait(900);
const sh_cell = (i) => W((n) => { const S = window.MF.Sheet, p = S.plan, g = S.geo, r = document.querySelector('#sheetview').getBoundingClientRect(); return [r.left + g.ox + ((n % p.cols) + 0.5) * p.cellW * g.z, r.top + g.oy + (Math.floor(n / p.cols) + 0.5) * p.cellH * g.z]; }, i);
const sh_now = () => W(() => ({ cell: window.MF.Sheet.pvCell, frame: Math.round(window.MF.S.t * window.MF.P.fps), playing: window.MF.Sheet.pv.playing }));
await page.mouse.move(...(await sh_cell(2))); await page.mouse.down();
await page.mouse.move(...(await sh_cell(9)), { steps: 12 }); await wait(150);
const sh_mid = await sh_now();
await page.mouse.move(5, 890, { steps: 4 }); await wait(150);
const sh_out = await sh_now();
await page.mouse.up(); await wait(150);
check('the frame box follows a drag across the sheet', sh_mid.cell === 9 && sh_mid.frame === 9 && !sh_mid.playing, JSON.stringify(sh_mid));
check('past the sheet’s edge it keeps to the nearest cell', sh_out.cell === (await W(() => (window.MF.Sheet.plan.rows - 1) * window.MF.Sheet.plan.cols)), JSON.stringify(sh_out));
await shot('34-sheet-drag');
noNewErrors('the sheet drag without errors', mark);

// ───── styled letters, kerning, line spacing, real weights and fonts inside the project ─────
await fresh();
await W(() => { window.MF.loadDemo('star'); }); await wait(500);
mark = errors.length;
await W(() => { const M = window.MF; M.P.layers.length = 0; M.P.w = 640; M.P.h = 360; M.UI.refreshAll(); M.View.fit(); M.activateTool('text'); }); await wait(200);
await page.mouse.click(...(await compAt(60, 120))); await wait(300);
await page.keyboard.type('AVATAR wave'); await wait(150);
const ty_select = (a, b) => W((from, to) => {
  const el = document.querySelector('#canvastext'); el.focus();
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), r = document.createRange(); let n, at = 0, started = false;
  while ((n = walk.nextNode())) { const len = n.nodeValue.length; if (!started && from <= at + len) { r.setStart(n, from - at); started = true; } if (started && to <= at + len) { r.setEnd(n, to - at); break; } at += len; }
  getSelection().removeAllRanges(); getSelection().addRange(r);
}, a, b);
const ty_layer = () => W(() => { const M = window.MF, L = M.P.layers[0]; return { text: L.text, runs: L.runs ?? [], kerns: L.kerns ?? {}, weight: L.weight, font: L.font, w: M.layerBounds(L, M.evalLayer(L, 0)).w }; });
const ty_chord = async (mod, key) => { await page.keyboard.down(mod); await page.keyboard.press(key); await page.keyboard.up(mod); await wait(120); };
await ty_select(7, 11); await wait(120);
await ty_chord('Control', 'KeyU'); await ty_chord('Control', 'KeyI');
let ty = await ty_layer();
check('Ctrl+U and Ctrl+I style only the selected letters', ty.runs.length === 1 && ty.runs[0].s === 7 && ty.runs[0].e === 11 && ty.runs[0].under && ty.runs[0].italic && ty.weight === 700, JSON.stringify(ty));
await page.click('#cb [aria-label="Letter color"]'); await wait(250);
await W(() => { const hex = [...document.querySelectorAll('.cpop input')].at(-1); hex.value = '#ffcc00'; hex.dispatchEvent(new Event('change')); }); await wait(100);
await page.click('.cpop .btn.primary'); await wait(250);
ty = await ty_layer();
check('the letter color goes to the selected letters, and typing goes on', ty.runs[0]?.color === '#ffcc00' && (await W(() => document.activeElement?.id === 'canvastext')), JSON.stringify(ty));
await ty_select(1, 1); await wait(100);
const ty_wide = ty.w;
for (let i = 0; i < 3; i++) await ty_chord('Alt', 'ArrowLeft');
ty = await ty_layer();
check('Alt+← tightens the two letters at the caret', ty.kerns[1] === -60 && ty.w < ty_wide, JSON.stringify([ty.kerns, ty_wide, ty.w]));
await ty_select(0, 0); await page.keyboard.type('X'); await wait(150);
ty = await ty_layer();
check('styles and kerning stay on their letters when text is typed before them', ty.text === 'XAVATAR wave' && ty.kerns[2] === -60 && ty.runs[0].s === 8, JSON.stringify(ty));
await shot('35-styled');
await page.keyboard.press('Escape'); await wait(250);
// The yellow letters are on the canvas.
check('the colored letters are drawn in their color', await W(() => { const c = window.MF.renderFrameCanvas(0), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 240 && d[i + 1] > 180 && d[i + 1] < 230 && d[i + 2] < 40 && d[i + 3] > 240) n++; return n > 50; }));
await W(() => { const M = window.MF; M.activateTool('select'); M.S.sel = M.P.layers[0].id; M.UI.refreshAll(); }); await wait(300);
const ty_box = (await ty_layer());
const ty_spacing = await W(() => { const row = [...document.querySelectorAll('#pane-props .prow')].find((r) => r.querySelector('.pl')?.textContent === 'Line spacing'); return !!row && row.querySelector('input').value; });
check('Properties has the text box and line spacing', parseFloat(ty_spacing) === 120 && (await W(() => document.querySelector('#textedit')?.textContent === 'XAVATAR wave')), JSON.stringify([ty_spacing, ty_box.text]));
// A font that comes inside a project file and isn't installed here.
const ty_font = readFileSync('/usr/share/fonts/truetype/adf/GilliusADF-Bold.otf').toString('base64');
await W(async (data) => {
  const M = window.MF, project = JSON.parse(JSON.stringify(M.P));
  project.layers[0].font = 'MF Test Face'; project.layers[0].weight = 700; delete project.layers[0].runs; delete project.layers[0].kerns;
  await M.openProjectObj({ format: 'motionforge', version: 1, project, assets: {}, fonts: [{ family: 'MF Test Face', style: 'Bold', data }] });
}, ty_font); await wait(500);
const ty_emb = await W(() => {
  const M = window.MF, faces = [...document.fonts].filter((f) => f.family.replace(/"/g, '') === 'MF Test Face');
  return { loaded: faces.length === 1 && faces[0].status === 'loaded', listed: M.FontList.all().includes('MF Test Face'), weights: M.FontList.weightsOf('MF Test Face'), saved: M.projectJSON(M.P, 'x', true).fonts?.map((f) => `${f.family} ${f.style}`) };
});
check('a font saved in the project loads, is listed with its own weight only, and is saved again', ty_emb.loaded && ty_emb.listed && ty_emb.weights?.join() === '700' && ty_emb.saved?.join() === 'MF Test Face Bold', JSON.stringify(ty_emb));
await W(() => { const M = window.MF; M.S.sel = M.P.layers[0].id; M.UI.refreshAll(); }); await wait(300);
check('the weight list offers what the font has', await W(() => { const row = [...document.querySelectorAll('#pane-props .prow')].find((r) => r.querySelector('.pl')?.textContent === 'Weight'); const box = row.querySelector('.dd'); box.scrollIntoView({ block: 'center' }); (box.querySelector('.dd-arrow') ?? box).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); return new Promise((res) => setTimeout(() => res([...document.querySelectorAll('.dd-list .dd-item')].map((b) => b.textContent).join()), 200)); }).then((t) => t === 'Bold'));
await page.keyboard.press('Escape');
await shot('36-embedded-font');
noNewErrors('typography without errors', mark);

// ───── the graph editor, markers, solo, the library, links and video (0.10) ─────
mark = errors.length;
const az_tab = async (n) => { const el = await page.evaluateHandle((n) => [...document.querySelectorAll('.dock *')].find((e) => !e.childElementCount && e.textContent.trim() === n), n); await el.click(); await wait(200); };
await closeAll();
await W(() => { const M = window.MF; M.setMode('animate'); M.loadDemo('star'); }); await wait(300);
const az_vis = () => W(() => window.MF.P.layers.map((l) => +l.visible).join(''));
const az_before = await az_vis();
await page.keyboard.down('Alt'); await (await page.$('.trow.layer .eye')).click(); const az_solo = await az_vis(); await (await page.$('.trow.layer .eye')).click(); await page.keyboard.up('Alt');
check('Alt+click on an eye shows only that layer, and again brings the others back', az_solo === '1000' && (await az_vis()) === az_before, `${az_before} ${az_solo} ${await az_vis()}`);

// Markers: add with the key, drag, sheet clips.
await W(() => { const M = window.MF; M.S.t = 0.5; M.UI.time(); document.activeElement?.blur(); });
await page.keyboard.press('m'); await wait(200); await page.keyboard.type('Impact'); await page.keyboard.press('Enter'); await wait(150);
check('M adds a named marker', await W(() => window.MF.P.markers?.length === 1 && window.MF.P.markers[0].name === 'Impact' && window.MF.P.markers[0].t === 0.5));
const az_tl = await W(() => { const r = document.querySelector('#tlcanvas').getBoundingClientRect(), T = window.MF.Timeline; return { x: r.left, y: r.top, scale: r.width / T.W, X: T.tx(0.5), ppf: T.ppf() }; });
check('the timeline canvas is not stretched', Math.abs(az_tl.scale - 1) < 1e-6, String(az_tl.scale));
await page.mouse.move(az_tl.x + az_tl.X + 8, az_tl.y + 17); await page.mouse.down(); await page.mouse.move(az_tl.x + az_tl.X + 8 + az_tl.ppf * 10, az_tl.y + 17, { steps: 4 }); await page.mouse.up(); await wait(100);
check('a marker can be dragged', await W(() => Math.round(window.MF.P.markers[0].t * 30) === 25), String(await W(() => window.MF.P.markers[0].t)));
await W(() => window.MF.runCmd('marker.clips'));
check('markers make sheet clips', await W(() => { const c = window.MF.P.sheet.clips; return c.length === 1 && c[0].name === 'Impact' && c[0].start === 25; }));

// The graph editor: drag a keyframe up, then a handle.
await W(() => { const M = window.MF, L = M.P.layers[0]; L.props.rotation = { v: 0, k: [{ id: 'g1', t: 0.5, v: 0, e: [0.33, 0, 0.67, 1] }, { id: 'g2', t: 2, v: 90, e: [0.33, 0, 0.67, 1] }] }; M.selectLayer(L.id); M.S.selKeys = new Set([`${L.id}|rotation|g2`]); M.Prefs.graphSpeed = false; M.runCmd('anim.graph'); M.UI.refreshAll(); }); await wait(250);
const az_g = () => W(() => { const G = window.MF.Graph, T = window.MF.Timeline, l = G.lines()[0], r = T.c.getBoundingClientRect(); return { x: r.left + T.tx(2), y: r.top + G.Y(G.val(l, l.keys[1].v)), hx: r.left + T.tx(0.5 + 0.67 * 1.5), n: G.lines().length }; });
let az_p = await az_g();
await page.mouse.move(az_p.x, az_p.y); await page.mouse.down(); await page.mouse.move(az_p.x, az_p.y + 30, { steps: 5 }); await page.mouse.up(); await wait(150);
const az_v = await W(() => { const k = window.MF.P.layers[0].props.rotation.k[1]; return [k.t, k.v]; });
check('the graph editor drags a keyframe’s value', az_p.n === 1 && az_v[0] === 2 && az_v[1] < 80 && az_v[1] > 20, JSON.stringify(az_v));
az_p = await az_g(); await page.mouse.move(az_p.hx, az_p.y); await page.mouse.down(); await page.mouse.move(az_p.hx - 60, az_p.y, { steps: 5 }); await page.mouse.up(); await wait(150);
check('and its handle', await W(() => { const e = window.MF.P.layers[0].props.rotation.k[0].e; return e[2] < 0.6 && Math.abs(e[3] - 1) < 0.1; }), JSON.stringify(await W(() => window.MF.P.layers[0].props.rotation.k[0].e)));
await shot('40-graph');
await W(() => window.MF.Graph.setSpeed(true)); await wait(150); await shot('41-speed-graph');
await W(() => { window.MF.Graph.setSpeed(false); window.MF.runCmd('anim.graph'); });

// An easing graph: double-click adds a point, dragging it bends the motion, double-click removes it.
await W(() => { const M = window.MF, L = M.P.layers[0]; M.S.selKeys = new Set([`${L.id}|rotation|g1`]); L.props.rotation.k[0].e = [0.33, 0, 0.67, 1]; M.UI.refreshAll(); });
await az_tab('Easing');
const az_c = await W(() => { const r = document.querySelector('#pane-ease .curvebox').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
const az_e = () => W(() => JSON.parse(JSON.stringify(window.MF.P.layers[0].props.rotation.k[0].e)));
await page.mouse.click(az_c.x + az_c.w * 0.5, az_c.y + az_c.h * 0.5, { count: 2 }); await wait(150);
const az_e1 = await az_e();
await page.mouse.move(az_c.x + az_c.w * 0.5, az_c.y + az_c.h * 0.5); await page.mouse.down(); await page.mouse.move(az_c.x + az_c.w * 0.5, az_c.y + az_c.h * 0.25, { steps: 5 }); await page.mouse.up(); await wait(150);
const az_e2 = await az_e();
check('double-click adds a point to the easing curve and it can be dragged', az_e1.p?.length === 3 && Math.abs(az_e1.p[1][1] - 0.5) < 0.05 && az_e2.p[1][1] > 0.7, JSON.stringify([az_e1, az_e2.p?.[1]]));
await page.mouse.click(az_c.x + az_c.w * 0.5, az_c.y + az_c.h * 0.25, { count: 2 }); await wait(150);
check('and double-click on the point takes it away', Array.isArray(await az_e()), JSON.stringify(await az_e()));
await W(() => [...document.querySelectorAll('#pane-ease .pset')].find((b) => b.textContent === 'Bounce').click());
check('bounce is one of the presets', await W(() => window.MF.P.layers[0].props.rotation.k[0].e.g[0] === 'bounce'));

// The library.
await az_tab('Library');
await W(() => { window.MF.Prefs.library = 'starter'; window.MF.LibraryPanel.drawPick(); window.MF.LibraryPanel.fill(); }); await wait(3500);
await shot('42-library');
check('the Starter library is there, with pictures', await W(() => { const t = window.MF.LibraryPanel.tiles, c = t.get('st-graphic-portal')?.c; return t.size > 70 && !!c && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v) => v); }));
const az_item = await page.$('.lib-item[data-id="st-graphic-impact"]'); await az_item.hover(); await wait(150);
check('an item plays while the pointer is on it', await W(() => window.MF.LibraryPanel.playing.has('st-graphic-impact')));
const az_play = await page.$('.lib-item[data-id="st-graphic-portal"] .lib-play'); await az_play.click(); await page.mouse.move(600, 300); await wait(150);
check('the play button keeps it playing', await W(() => window.MF.LibraryPanel.playing.has('st-graphic-portal') && !window.MF.LibraryPanel.playing.has('st-graphic-impact')));
await az_play.click(); await page.mouse.move(600, 300);
const az_n = await W(() => window.MF.P.layers.length); await az_item.click(); await wait(300);
check('a click places it at the playhead as a group', await W((n) => { const M = window.MF, G = M.P.layers[0]; return M.P.layers.length === n + 4 && G.type === 'null' && G.name === 'Impact' && G.in === M.S.t; }, az_n));
await W(() => window.MF.runCmd('edit.undo'));
check('one undo takes it away', (await W(() => window.MF.P.layers.length)) === az_n);
await W(() => { const M = window.MF; M.S.t = 0; M.loadDemo('spinner'); M.selectLayer(M.P.layers[0].id); M.runCmd('lib.graphic'); }); await wait(200);
const az_links = await W(async () => {
  const M = window.MF, LP = M.LibraryPanel, it = [...LP.tiles.values()][0].it;
  await LP.use(it, { linked: true }); await LP.use(it, { linked: true });
  const G = M.P.layers.find((l) => l.lib); M.P.layers.find((l) => l.parent === G.id).props.opacity.v = 41; M.selectLayer(G.id);
  await LP.update('my', LP.tiles.get(it.id).it);
  return M.P.layers.filter((l) => l.lib).map((g) => M.P.layers.find((l) => l.parent === g.id).props.opacity.v);
});
check('updating a library item updates its linked copies', az_links.join() === '41,41', az_links.join());
await page.reload({ waitUntil: 'networkidle0' }); await page.waitForFunction(() => window.MF?.CMDS); await wait(500);
check('the library is still there after a restart', await W(async () => { window.MF.Prefs.library = 'my'; window.MF.LibraryPanel.fill(); return window.MF.LibraryPanel.tiles.size === 1; }));

// Links, motion blur, graphics effects.
check('a linked property follows, and a circle of links is safe', await W(() => { const M = window.MF; M.loadDemo('star'); const [a, c] = M.P.layers; a.props.rotation = { v: 30 }; c.links = { rotation: { layer: a.id, prop: 'rotation', mul: -2, add: 5 } }; a.links = { opacity: { layer: c.id, prop: 'opacity' } }; c.links.opacity = { layer: a.id, prop: 'opacity' }; return M.evalProp(c, 'rotation', 0) === -55 && M.evalProp(c, 'opacity', 0) === 100; }));
const az_px = () => W(() => { const d = window.MF.renderFrameCanvas(0.5).getContext('2d').getImageData(0, 0, 256, 256).data; let soft = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 8 && d[i] < 247) soft++; return soft; });
await W(() => { const M = window.MF; M.loadDemo('star'); for (const L of M.P.layers) L.mods = { rotation: [{ type: 'spin', rate: 900 }] }; });
const az_sharp = await az_px(); await W(() => { for (const L of window.MF.P.layers) L.mblur = true; }); const az_soft = await az_px();
check('motion blur smears what turns', az_soft > az_sharp * 3, `${az_sharp} → ${az_soft}`);

// Video and GIF files.
for (const fmt of ['mp4', 'webm', 'gif']) {
  await W((f) => { delete window.__lastVideo; Object.assign(window.MF.Prefs.video, { format: f, scale: 1, repeat: 1 }); window.MF.runCmd('file.video'); }, fmt); await wait(150);
  if (fmt === 'mp4') await shot('43-video');
  await W(() => [...document.querySelectorAll('#modal .btn')].find((b) => /^Export/.test(b.textContent)).click());
  await page.waitForFunction(() => window.__lastVideo || /didn/.test(document.querySelector('#modal').textContent), { timeout: 60000 }).catch(() => {}); await wait(500);
  const f = readdirSync(downloads).find((n) => n.endsWith(`.${fmt}`)), head = f ? readFileSync(`${downloads}/${f}`) : Buffer.alloc(0);
  const magic = { mp4: head.toString('latin1', 4, 8) === 'ftyp', webm: head.readUInt32BE?.(0) === 0x1a45dfa3, gif: head.toString('latin1', 0, 6) === 'GIF89a' && head[head.length - 1] === 0x3b };
  check(`exports a ${fmt}`, head.length > 2000 && magic[fmt], `${head.length} bytes ${JSON.stringify(await W(() => window.__lastVideo ?? document.querySelector('#modal').textContent))}`);
  await closeAll();
}
noNewErrors('0.10 features without errors', mark);

// ───── 0.11: sections, number boxes, canvas transforms, motion path, flow, melting groups ─────
await fresh();
await W(() => { window.MF.loadDemo('star'); }); await wait(500);
mark = errors.length;
check('a composition starts with the timeline open and no graphs', await W(() => { const M = window.MF; M.Graph.toggle(); M.panels.close('timeline'); M.loadDemo('dial'); return M.panels.isShown('timeline') && !M.Graph.on; }));
await W(() => { const M = window.MF; M.P.layers.length = 0; M.P.w = 800; M.P.h = 600; M.P.duration = 2; M.S.sel = null; M.S.selSet = new Set(); M.runCmd('new.rect'); const L = M.P.layers[0]; L.name = 'Mover'; L.props.size = { v: [120, 80] };
  L.props.position = { v: [100, 450], k: [[0, 100, 450], [0.5, 250, 150], [1, 400, 450], [1.5, 550, 150], [2, 700, 450]].map(([t, x, y], i) => ({ id: 'p' + i, t, v: [x, y], e: [0.33, 0, 0.67, 1] })) };
  L.open = true; M.Hist.commit('setup'); M.View.fit(); M.UI.refreshAll(); }); await wait(300);
const az_ease = () => W(() => { const b = window.MF.Timeline.easeBox; return [b.value, b.disabled]; });
check('the easing box is gray with no keyframe selected', JSON.stringify(await az_ease()) === '["",true]', JSON.stringify(await az_ease()));
await W(() => document.querySelectorAll('.vsec[data-sk=transform] .vsec-h')[0].click()); await wait(100);
await page.click('.trow.prop .nm'); await wait(900);
check('the easing box shows the first selected keyframe’s easing', (await az_ease())[0] === 'smooth' && !(await az_ease())[1], JSON.stringify(await az_ease()));
check('clicking a property lights it up and opens its section', await W(() => !!document.querySelector('.trow.prop.cur') && !!document.querySelector('.vsec[data-sk=transform]:not(.closed) .prop-cur')));
const az_at = async (x, y) => { const r = await W((a, c) => { const M = window.MF, b = M.View.c.getBoundingClientRect(), s = M.View.c2s(a, c); return [b.left + s[0], b.top + s[1]]; }, x, y); return r; };
await W(() => { window.MF.activateTool('motion'); window.MF.S.t = 0.25; window.MF.UI.live(); window.MF.runCmd('layer.selectAll'); }); await wait(200);
await page.keyboard.down('Control'); await page.mouse.click(...await az_at(400, 450)); await page.keyboard.up('Control'); await wait(200);
check('Ctrl+click on one of the selected keyframes makes them all smooth', await W(() => window.MF.P.layers[0].props.position.k.slice(1, 4).every((k) => k.to && k.ti)));
await W(() => window.MF.runCmd('anim.flow')); await wait(100);
check('flowing keyframes are passed without stopping', await W(() => { const M = window.MF, L = M.P.layers[0], v = (a, b) => { const p = M.evalProp(L, 'position', a), q = M.evalProp(L, 'position', b); return Math.hypot(q[0] - p[0], q[1] - p[1]) / (b - a); }; const a = v(0.99, 1), b = v(1, 1.01); return a > 100 && Math.abs(a - b) / a < 0.1; }));
await shot('44-motion-path');
await W(() => { const M = window.MF; delete M.P.layers[0].props.position.k; M.P.layers[0].props.position.v = [400, 300]; M.S.selKeys.clear(); M.activateTool('select'); M.UI.refreshAll(); }); await wait(200);
let mp_p = await az_at(460, 300); await page.keyboard.down('Alt'); await page.mouse.move(mp_p[0] + 9, mp_p[1]); await page.mouse.down(); await page.mouse.move(mp_p[0] + 60, mp_p[1], { steps: 5 }); await page.mouse.up(); await page.keyboard.up('Alt'); await wait(150);
check('a side arrow changes the size and the other side stays', await W(() => { const M = window.MF, b = M.View.groupBox(), L = M.P.layers[0]; return L.props.size.v[0] > 150 && L.props.scale.v[0] === 100 && Math.abs(b.x - 340) < 0.1; }), JSON.stringify(await W(() => window.MF.View.groupBox())));
await page.mouse.click(...await az_at(380, 300)); await wait(200);
const az_b = await W(() => window.MF.View.groupBox()); mp_p = await az_at(az_b.x + az_b.w / 2, az_b.y); await page.mouse.move(mp_p[0], mp_p[1] - 9); await page.mouse.down(); await page.mouse.move(mp_p[0] + 30, mp_p[1] - 9, { steps: 5 }); await page.mouse.up(); await wait(150);
check('the top arrow of the rotate set skews', await W(() => window.MF.P.layers[0].props.skew.v < -5), String(await W(() => window.MF.P.layers[0].props.skew.v)));
await shot('45-skew');
const az_melt = await W(() => { const M = window.MF; M.P.layers.length = 0; for (const x of [300, 420]) { M.runCmd('new.ellipse'); const L = M.P.layers[0]; L.props.size = { v: [110, 110] }; L.props.position = { v: [x, 300] }; L.props.fill.v.color = [255, 255, 255, 1]; } M.S.selSet = new Set(M.P.layers.map((l) => l.id)); M.S.sel = M.P.layers[0].id; M.runCmd('layer.group');
  const px = () => M.renderFrameCanvas(0).getContext('2d').getImageData(360, 300, 1, 1).data[3], a = px(); M.P.layers[0].pathFx = [{ id: 'm', kind: 'metaball', on: true, blend: 60 }]; return [a, px()]; });
check('shapes in a group with Metaball melt together', az_melt[0] === 0 && az_melt[1] === 255, JSON.stringify(az_melt));
for (const fmt of ['mov', 'mkv', 'movpng', 'webp', 'apng', 'png']) {
  const r = await W(async (f) => { const v = await window.MF.exportVideo({ format: f, scale: 0.25, quality: 1, repeat: 1, background: ['mov', 'mkv'].includes(f) ? [0, 0, 0, 1] : null, from: 0, to: 6 }, () => {}, () => false); return [v.frames, [...new Uint8Array(await v.blob.slice(0, 12).arrayBuffer())].map((c) => String.fromCharCode(c)).join(''), v.blob.size]; }, fmt);
  check(`exports ${fmt}`, r[0] === 6 && r[2] > 300 && { mov: 'ftyp', movpng: 'ftypqt', mkv: '\x1aE\xdf\xa3', webp: 'WEBP', apng: 'PNG', png: 'PK' }[fmt] && r[1].includes({ mov: 'ftyp', movpng: 'ftypqt', mkv: '\x1aE\xdf\xa3', webp: 'WEBP', apng: 'PNG', png: 'PK' }[fmt]), JSON.stringify(r));
}
noNewErrors('0.11 features without errors', mark);

await browser.close();
console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
process.exit(failed ? 1 : 0);
