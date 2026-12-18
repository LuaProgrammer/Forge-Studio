// SurfacePaint 0.16: Properties' filter tabs and folding groups, the slim decal picture field with Paste, the decal bar, quick mask,
// the quick search (Shift+/), tighter rows and the interface size.
// Server on 7420 as for e2e-exchange.mjs.   CHROME=/path/to/chrome node tests/e2e-quick.mjs     SHOTS=/some/folder
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, protocolTimeout: 300000, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-proxy-server'] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, x); };
const p = await b.newPage(), errs = []; p.on('pageerror', (e) => errs.push((e.stack || e.message).slice(0, 400))); await p.setViewport({ width: 1500, height: 1080 });
const load = async () => {
  await p.goto('http://127.0.0.1:7420/', { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 90 && !await p.evaluate(() => !!window.__sp?.library?.index); i++) { await p.evaluate(() => [...document.querySelectorAll('.modal-back button')].find((x) => /Discard/.test(x.textContent))?.click()); await wait(1000); }
};
const ctx = b.defaultBrowserContext(); await ctx.overridePermissions('http://127.0.0.1:7420', ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
await load();
await p.evaluate(async () => { await __sp.MeshIO.openMeshFile(new File(['v -1 -1 0\nv 1 -1 0\nv 1 1 0\nv -1 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nf 1/1 2/2 3/3 4/4'], 'Square.obj'), { res: 512 }); }); await wait(3500); await p.keyboard.press('F3'); await wait(500);
await p.evaluate(() => { const S = __sp.S.sym; S.on = S.x = S.y = S.z = false; __sp.C.setTool('brush'); __sp.C.select(__sp.S.layers.find((l) => l.type === 'paint')); }); await wait(800);
const shot = (n) => process.env.SHOTS && p.screenshot({ path: join(process.env.SHOTS, `quick-${n}.png`) }), str = JSON.stringify;
const at = (sel, text) => p.evaluate((sel, text) => { const e = [...document.querySelectorAll(sel)].find((x) => x.offsetParent && (!text || x.textContent.trim() === text || x.dataset.k === text || x.title.startsWith(text))); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, sel, text);
const click = async (sel, text) => { const q = await at(sel, text); if (!q) return false; await p.mouse.click(...q); await wait(500); return true; };
const shown = () => p.evaluate(() => [...document.querySelectorAll('.dock-body.props > section.sec')].filter((x) => x.offsetParent).map((x) => x.querySelector('.vsec-t').textContent));
const keys = async (...k) => { for (const x of k.slice(0, -1)) await p.keyboard.down(x); await p.keyboard.press(k.at(-1)); for (const x of k.slice(0, -1).reverse()) await p.keyboard.up(x); await wait(600); };

// ---- filter tabs
let tabs = await p.evaluate(() => [...document.querySelectorAll('.ft-tab')].map((x) => x.dataset.k).join(' '));
check('a paint layer has the tabs All, Brush, Alpha, Material, Layer', tabs === 'all brush alpha material layer', tabs);
await click('.ft-tab', 'brush'); let s = await shown(); check('the Brush tab shows only Brush', str(s) === '["Brush"]', str(s)); await shot('brushtab');
await p.evaluate(() => __sp.C.select(__sp.S.layers.find((l) => l.type === 'fill'))); await wait(700); s = await shown();
check('a fill layer keeps its own tab (All)', s.length > 2 && !s.includes('Brush'), str(s));
await p.evaluate(() => __sp.C.select(__sp.S.layers.find((l) => l.type === 'paint'))); await wait(700); check('the paint layer’s Brush tab is remembered', str(await shown()) === '["Brush"]');
await p.evaluate(() => { const i = document.querySelector('.psearch input[placeholder="Search properties"]'); i.value = 'tint'; i.dispatchEvent(new Event('input')); }); await wait(400); s = await shown();
check('searching looks behind the other tabs', s.includes('Color adjustments'), str(s)); await p.evaluate(() => { const i = document.querySelector('.psearch input[placeholder="Search properties"]'); i.value = ''; i.dispatchEvent(new Event('input')); }); await wait(300);
await click('.ft-tab', 'brush'); check('clicking the tab again shows all', (await shown()).length > 3);
// ---- folding groups inside Brush
const groups = () => p.evaluate(() => [...document.querySelectorAll('.dock-body.props .subgrp')].map((g) => g.querySelector('.sg-t').textContent + (g.classList.contains('closed') ? '−' : '+') + '[' + g.querySelector('.sg-sum').textContent + ']' + (g.querySelector('.sg-sw')?.textContent ?? '')).join(' | '));
let g = await groups(); check('Brush folds its rare settings into groups that say what is in them', /Size and flow limits−\[min size \d+ %\]/.test(g) && /Surface−\[Wrap, \d+°\]/.test(g) && /Lazy mouse−\[\]off/.test(g) && /Stroke recorder−/.test(g), g);
check('seven rows stay in view', await p.evaluate(() => [...document.querySelector('.dock-body.props section.sec .vsec-b').children].filter((x) => !x.matches('.subgrp')).length) === 7);
await click('.subgrp[data-sg="Lazy mouse"] .sg-sw'); g = await groups(); check('turning Lazy mouse on opens its group', /Lazy mouse\+\[40 px\]on/.test(g) && await p.evaluate(() => __sp.S.brush.lazy), g);
await click('.subgrp[data-sg="Lazy mouse"] .sg-sw'); check('and off folds it', /Lazy mouse−\[\]off/.test(await groups()));
await p.evaluate(() => { const i = document.querySelector('.psearch input[placeholder="Search properties"]'); i.value = 'backface'; i.dispatchEvent(new Event('input')); }); await wait(400);
check('search opens the group a setting is in', await p.evaluate(() => { const r = [...document.querySelectorAll('.dock-body.props .sl')].find((x) => /Backface/.test(x.textContent)); return !!r?.offsetParent; }));
await p.evaluate(() => { const i = document.querySelector('.psearch input[placeholder="Search properties"]'); i.value = ''; i.dispatchEvent(new Event('input')); }); await wait(300);
const q = await at('.dock-body.props section.sec .vsec-h .vsec-t', 'Material'); await p.keyboard.down('Alt'); await p.mouse.click(...q); await p.keyboard.up('Alt'); await wait(500);
check('Alt+click opens one section and folds the others', str(await p.evaluate(() => [...document.querySelectorAll('.dock-body.props > section.sec:not(.closed)')].map((x) => x.querySelector('.vsec-t').textContent))) === '["Material"]');
check('a folded section says what is in it', await p.evaluate(() => [...document.querySelectorAll('.dock-body.props > section.closed .vsec-sum')].map((x) => x.textContent).join(',')).then((t) => /size \d+, flow/.test(t) && /original/.test(t)));
await p.evaluate(() => { for (const x of document.querySelectorAll('.dock-body.props > section.sec.closed')) x.querySelector('.vsec-h').click(); }); await wait(300); await shot('groups');

// ---- the decal picture field and the decal bar
await p.evaluate(() => __sp.C.setTool('decal')); await wait(600); await click('.dock-body.props .seg button', 'Image');
await p.evaluate(() => navigator.clipboard.writeText('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 60"><rect x="5" y="5" width="90" height="50" rx="8" fill="#2a7"/></svg>'));
const slotH = await p.evaluate(() => document.querySelector('.slot.pick.compact')?.getBoundingClientRect().height); check('the picture field is one slim row', slotH > 0 && slotH < 48, String(slotH));
await click('.srcbtns .btn', 'Paste'); await wait(2000);
check('Paste takes a drawing from the clipboard', await p.evaluate(() => !!__sp.DEC.def.src.svg && /Drawing \(SVG\)/.test(document.querySelector('.slot.pick.compact .slot-sub').textContent)));
await p.evaluate(() => navigator.clipboard.writeText('Hello there')); await click('.srcbtns .btn', 'Paste'); await wait(800);
check('plain text becomes a text decal', await p.evaluate(() => __sp.DEC.def.src.kind === 'text' && __sp.DEC.def.src.text.text === 'Hello there'));
await p.mouse.click(738, 560); await wait(2500); await shot('bar');
const bar = await p.evaluate(() => { const e = document.querySelector('.decal-bar'); return e && !e.hidden ? [...e.querySelectorAll('button')].map((x) => x.title.split(':')[0].split(' (')[0]).join('|') : ''; });
check('a placed decal has its bar', bar === 'Flip horizontal|Flip vertical|Duplicate|Bake into the layer|Delete this decal', bar);
await click('.decal-bar button', 'Duplicate'); await wait(1200);
check('Duplicate makes a copy on a layer of its own', await p.evaluate(() => __sp.S.layers.filter((l) => l.decalLayer).length === 2 && / copy$/.test(__sp.DEC.sel.name)));
await click('.decal-bar button', 'Flip horizontal'); check('Flip works from the bar', await p.evaluate(() => __sp.DEC.sel.flipX === true));
await p.evaluate(() => __sp.setPrefs({ decalBar: false })); await wait(300); check('Preferences turn the bar off', await p.evaluate(() => document.querySelector('.decal-bar').hidden)); await p.evaluate(() => __sp.setPrefs({ decalBar: true }));

// ---- quick mask
await p.evaluate(() => __sp.C.setTool('brush')); await wait(300); await p.mouse.move(700, 500); await keys('Shift', 'KeyQ');
check('Shift+Q puts the red quick mask on top, its mask selected', await p.evaluate(() => __sp.S.layers.at(-1).quick && __sp.S.target === 'mask' && __sp.S.brush.maskValue === 1 && !document.querySelector('.qm-chip').hidden));
await p.mouse.move(650, 520); await p.mouse.down(); await p.mouse.move(820, 600, { steps: 8 }); await p.mouse.up(); await wait(1200); await shot('quickmask');
const saved = await p.evaluate(async () => { const z = await __sp.Proj.buildProjectZip(); return z.size; }); check('saving leaves it out', await p.evaluate(() => __sp.S.layers.some((l) => l.quick)) && saved > 0);
await keys('Shift', 'KeyQ'); check('Shift+Q again keeps the mask and takes the layer away', await p.evaluate(() => !__sp.S.layers.some((l) => l.quick) && /ready/.test(document.querySelector('.qm-chip').textContent)));
await p.evaluate(() => __sp.C.addFillLayer(null)); await wait(800);
check('the tool it left comes back', await p.evaluate(() => __sp.S.tool === 'brush'));
check('the next layer takes it as its mask', await p.evaluate(() => { const L = __sp.S.layers.find((l) => l.id === __sp.S.active); return L.type === 'fill' && L.mask?.effects.length === 1 && document.querySelector('.qm-chip').hidden; }));
for (let i = 0; i < 4; i++) await keys('Control', 'KeyZ');

// ---- quick search
await p.evaluate(() => { __sp.C.setTool('brush'); __sp.C.select(__sp.S.layers.find((l) => l.type === 'paint' && !l.decalLayer)); }); await wait(800);
await p.mouse.move(700, 500); await keys('Shift', 'Slash'); check('Shift+/ opens the quick search', await p.evaluate(() => !!document.querySelector('.cmdp')));
const hits = () => p.evaluate(() => [...document.querySelectorAll('.cmdp-it')].slice(0, 5).map((x) => x.querySelector('.cmdp-l').textContent + ' @ ' + x.querySelector('.cmdp-p').textContent));
await p.keyboard.type('spacing'); await wait(300); let hs = await hits(); check('it finds settings in Properties', hs[0]?.startsWith('Spacing @ Properties › Brush'), str(hs)); await shot('search');
await p.keyboard.press('Enter'); await wait(900); check('and shows the setting, lit', await p.evaluate(() => /Spacing/.test(document.querySelector('.qs-lit')?.textContent || '')));
await keys('Shift', 'Slash'); await p.keyboard.press('Tab'); await p.keyboard.press('Tab'); await p.keyboard.type('base'); await wait(300);
hs = await hits(); check('Tab narrows it to layers', await p.evaluate(() => document.querySelector('.cmdp-kind.on').textContent) === 'Layers' && hs[0]?.startsWith('Base material'), str(hs));
await p.keyboard.press('Enter'); await wait(600); check('Enter selects the layer', await p.evaluate(() => __sp.S.layers.find((l) => l.id === __sp.S.active)?.name) === 'Base material');
await keys('Shift', 'Slash'); await p.keyboard.type('quick mask'); await wait(300); hs = await hits(); check('it finds actions with their keys', hs.some((x) => /^Quick mask on \/ off/.test(x)), str(hs));
await p.keyboard.press('Escape'); await wait(300);
await keys('Shift', 'Slash'); await p.keyboard.type('brick wall'); await wait(300); hs = await hits(); check('it finds the Library’s materials', /^Brick Wall @ Assets › Materials/.test(hs[0] || ''), str(hs)); await p.keyboard.press('Escape');
// ---- interface size and rows
const pitch = await p.evaluate(() => { __sp.C.setTool('brush'); return 0; }); void pitch; await wait(600);
await p.evaluate(() => __sp.C.select(__sp.S.layers.find((l) => l.type === 'paint' && !l.decalLayer))); await wait(600);
const pitchOf = () => p.evaluate(() => { const s = ['Size', 'Flow'].map((n) => [...document.querySelectorAll('.dock-body.props .sl.slr')].find((x) => x.querySelector('.sl-t, .sl-lab')?.textContent.trim().startsWith(n) && x.offsetParent)?.getBoundingClientRect().top); return s[1] - s[0]; });
const rows = await pitchOf();
check('slider rows are tighter', rows > 26 && rows < 35, String(rows));
await p.evaluate(() => __sp.setPrefs({ roomy: true })); await wait(400); const roomy = await pitchOf();
check('Roomy rows brings the old spacing back', roomy > rows + 5, String(roomy)); await p.evaluate(() => __sp.setPrefs({ roomy: false, uiScale: 0.8 })); await wait(600);
check('Interface size goes down to 80 %', await p.evaluate(() => document.documentElement.style.zoom === '0.8' || getComputedStyle(document.documentElement).zoom === '0.8'));
await p.evaluate(() => __sp.setPrefs({ uiScale: 1 }));
check('no errors', !errs.length, errs.join('\n')); await b.close(); console.log(bad ? bad + ' failed' : 'All passed'); process.exit(bad ? 1 : 0);
