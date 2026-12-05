// Headless end-to-end check: every menu command, the drawing tools, sheet exports, the Rust engine, the text-field menu
// and the blocked browser features.
// Usage: npm run build && npm run preview, then: npm run smoke [url]   (CHROME=/path/to/chrome)
import puppeteer from 'puppeteer-core';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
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
check('Home has its tabs', (await W(() => [...document.querySelectorAll('.home-page .ndx-tab')].map((b) => b.textContent))).join(',') === 'Recent,Projects,Demos,Saved,Roblox,Sprites & UI,Video');
let mark = errors.length;
await page.click('.ndx-tab[data-tab="demos"]'); await wait(500); await shot('01b-demos');
await page.click('[data-demo="spinner"]'); await wait(600);
check('a demo opens from Home', await W(() => !window.MF.Docs.home && window.MF.P.name === 'Spinner'));
await W(() => window.MF.runCmd('file.close')); await wait(300);
check('closing the last tab goes back to Home', await W(() => window.MF.Docs.home && !window.MF.Docs.list.length));
await page.keyboard.down('Control'); await page.keyboard.press('s'); await page.keyboard.up('Control'); await page.keyboard.press('v'); await page.keyboard.press('Space');
await page.click('.ndx-tab[data-tab="roblox"]'); await page.click('.home-page .ndx-card'); await page.click('.home-page .ndx .btn.primary'); await wait(400);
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
const field = await page.$('#options input[spellcheck="true"]');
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
await W(() => [...document.querySelectorAll('button')].find((b) => /^Export sheet PNG/.test(b.textContent))?.click()); await wait(1200); await closeAll();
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
check('timeline cannot dock at a side', await W(() => !document.querySelector('.dock.left #timeline')));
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

await browser.close();
console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
process.exit(failed ? 1 : 0);
