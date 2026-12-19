// Extensions in every app (packages/controls/src/extensions.ts + codeeditor.ts), with a real mouse and keys: the menus open
// Manage Extensions; a syntax error shows its line in the new editor as you type; an error while a command runs names its
// line (message, the row in Manage Extensions, a mark in the code); a 4000-line file stays quick (only the lines in view
// are drawn); Write with AI copies the prompt (the app's own API and the request) and takes an answer back; and each
// app's starter extension does its job as one undo step.
// Servers: 4198 VectorForge, 4199 MotionForge (vite preview), 7420 SurfacePaint.
//   CHROME=/path/to/chrome node tests/e2e-extensions.mjs [vf mf sp]     SHOTS=/some/folder
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, protocolTimeout: 300000, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-proxy-server', '--autoplay-policy=no-user-gesture-required'] });
const want = process.argv.slice(2), run = (n) => !want.length || want.includes(n), wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, ok ? '' : x); };

async function app(o) {
  const { tag, url, g, name } = o;
  const ctx = b.defaultBrowserContext(); await ctx.overridePermissions(new URL(url).origin, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
  const p = await b.newPage(), errs = [];
  p.on('pageerror', (e) => errs.push((e.stack || e.message).slice(0, 300)));
  await p.setViewport({ width: 1500, height: 950 });
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  await p.evaluate(() => { try { for (const k of Object.keys(localStorage)) if (/\.extensions$/.test(k)) localStorage.removeItem(k); } catch { /* */ } });
  await p.reload({ waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 120 && !(await p.evaluate(o.ready).catch(() => false)); i++) { await p.evaluate(() => [...document.querySelectorAll('.modal-back button')].find((x) => /Discard/.test(x.textContent))?.click()).catch(() => {}); await wait(500); }
  await wait(1200); await o.open(p); await wait(1200);
  const shot = (n) => process.env.SHOTS && p.screenshot({ path: join(process.env.SHOTS, `ext-${tag}-${n}.png`) });
  /** The middle of the visible element whose own text is `text` (inside `within`). */
  const at = (text, within = 'body') => p.evaluate((text, within) => {
    const els = [...document.querySelectorAll(within.split(",").map((s) => s.trim() + " *").join(","))].filter((e) => e.getClientRects().length && e.textContent.trim() === text && ![...e.children].some((c) => c.textContent.trim() === text));
    // In a menu, the menu's own row (a panel may show the same word).
    const inMenu = els.filter((x) => x.closest('[class*="menu"], [class*="ctx"]'));
    const e = (inMenu.length ? inMenu : els).at(-1); if (!e) return null; const q = e.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2];
  }, text, within);
  const click = async (text, within) => { const xy = await at(text, within); if (!xy) { check(`${tag}: finds “${text}”`, false); return false; } await p.mouse.click(...xy); await wait(450); return true; };
  const hover = async (text) => { const xy = await at(text, '[class*="menu"], [class*="ctx"]'); if (xy) { await p.mouse.move(xy[0] - 20, xy[1]); await p.mouse.move(...xy, { steps: 3 }); await wait(450); } return !!xy; };
  /** Open a menu path with the mouse: the menu bar's title, submenus by hovering, the last item clicked. */
  const menu = async (...path) => { await click(path[0], o.menubar); for (const s of path.slice(1, -1)) await hover(s); return click(path.at(-1)); };
  const win = () => p.evaluate(() => [...document.querySelectorAll('.xw .xw-head b')].map((x) => x.textContent));
  const closeAll = async () => { for (let i = 0; i < 4 && (await win()).length; i++) { await p.keyboard.press('Escape'); await wait(250); } };
  const ed = () => p.evaluate(() => { const c = [...document.querySelectorAll('.xw .ce')].at(-1); if (!c) return null; return { problems: [...c.querySelectorAll('.ce-problem')].map((x) => x.textContent), marks: [...c.querySelectorAll('.ce-lno.error')].map((x) => +x.dataset.line), drawn: c.querySelectorAll('.ce-ln').length, status: c.querySelector('.ce-status')?.textContent ?? '', squiggles: c.querySelectorAll('.ce-squiggle').length }; });
  /** Put text in the open editor and type one more character with the keyboard (a real edit). */
  const setCode = async (text) => { await p.evaluate((t) => { const ta = [...document.querySelectorAll('.xw .ce-input')].at(-1); ta.value = t.slice(0, -1); ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, text); await p.keyboard.type(text.slice(-1)); await wait(700); };

  // ── Manage Extensions from the menu, a new extension with a syntax error
  await menu(...o.manage); check(`${tag}: the menu opens Manage Extensions`, (await win()).includes('Manage Extensions'), JSON.stringify(await win()));
  await click('New…', '.xw'); check(`${tag}: New… opens the code editor`, !!(await ed()));
  await setCode(`// @name Boom\n${g}.register({ id: 'boom', name: 'Boom Test',\n  run() { const a = ; } });\n`);
  let e = await ed(); await shot('syntax');
  check(`${tag}: a syntax error shows with its line while typing (list, gutter mark, squiggle)`, e.problems.some((x) => /^Line 3:/.test(x)) && e.marks.includes(3) && e.squiggles > 0, JSON.stringify(e));
  // every mistake is listed, its words can be selected, and the list copies as text
  await setCode(`// @name Boom\n${g}.register({ id: 'boom', name: 'Boom Test', run() {} });\nconst a = ;\nconst ok = 1;\nlet b = = 2;\n`);
  e = await ed();
  check(`${tag}: every syntax error is listed, not only the first (lines 3 and 5)`, e.problems.some((x) => /^Line 3:/.test(x)) && e.problems.some((x) => /^Line 5:/.test(x)) && e.marks.includes(3) && e.marks.includes(5), JSON.stringify(e.problems));
  const sel = await p.evaluate(() => { const m = [...document.querySelectorAll('.xw .ce-problem .ce-msg')].at(-1); const r = document.createRange(); r.selectNodeContents(m); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return { style: getComputedStyle(m).userSelect, text: s.toString(), head: document.querySelector('.xw .ce-problems-head')?.textContent ?? '' }; });
  check(`${tag}: an error's words can be selected, and the list says how many there are`, sel.style === 'text' && sel.text.length > 5 && /2 errors/.test(sel.head), JSON.stringify(sel));
  await p.evaluate(() => getSelection().removeAllRanges());
  // the tooltip of a button inside the window shows above it
  const tipAt = await p.evaluate(() => { const b = [...document.querySelectorAll('.xw button')].find((x) => x.textContent === 'Copy prompt for AI'); const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
  await p.mouse.move(tipAt[0] - 40, tipAt[1] - 40); await p.mouse.move(...tipAt, { steps: 4 }); await wait(900);
  const tip = await p.evaluate(() => { const t = document.querySelector('.forge-tip'); if (!t || t.hidden) return { shown: false }; t.style.pointerEvents = 'auto'; const r = t.getBoundingClientRect(), top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); t.style.pointerEvents = ''; return { shown: true, open: t.matches(':popover-open'), onTop: t.contains(top), text: t.textContent.slice(0, 200) }; });
  check(`${tag}: a tooltip over a window shows on top of everything`, tip.shown && tip.open && tip.onTop && /has no AI of its own/.test(tip.text), JSON.stringify(tip));
  await shot('tooltip');
  await p.mouse.move(5, 5); await wait(200);
  await p.evaluate(() => { const b = [...document.querySelectorAll('.xw button')].find((x) => x.textContent === 'Copy prompt for AI'); b.click(); }); await wait(500);
  const copied = await p.evaluate(() => ({ status: document.querySelector('.xw-status')?.textContent ?? '', button: [...document.querySelectorAll('.xw button')].some((x) => x.textContent === 'Copied ✓') }));
  check(`${tag}: Copy prompt for AI says it was copied and what to do next`, copied.button && /Prompt copied\. Paste it into an AI assistant/.test(copied.status), JSON.stringify(copied));
  await setCode(`// @name Boom\n${g}.register({ id: 'boom', name: 'Boom Test',\n  run() {\n    console.log('about to fail', 42);\n    null.boom;\n  } });\n`);
  e = await ed(); check(`${tag}: fixed code has no problems`, !e.problems.length, JSON.stringify(e));
  await click('Add and run', '.xw'); await wait(500);
  check(`${tag}: Add and run says what it registered`, await p.evaluate(() => /Saved and loaded: 1 command \(Boom Test\)/.test(document.querySelector('.xw-status')?.textContent ?? '')));
  await closeAll();
  // ── the command fails: its line everywhere
  await menu(...o.boomPath); await wait(800);
  const said = await p.evaluate(() => document.body.innerText);
  check(`${tag}: the error message names the command and line 5`, /Boom Test[^\n]*line 5/.test(said), said.match(/Boom[^\n]*/g)?.join(' | '));
  await menu(...o.manage);
  const row = await p.evaluate(() => document.querySelector('.xm-err')?.textContent ?? '');
  check(`${tag}: Manage Extensions shows the error with its line`, /^Line 5: /.test(row), row);
  await click('Log', '.xw'); const log = await p.evaluate(() => [...document.querySelectorAll('.xw-log.tall .xw-logline')].map((x) => x.textContent));
  check(`${tag}: the Log has console.log with its line, and the error`, log.some((x) => /Boom:4about to fail 42/.test(x)) && log.some((x) => /Boom:5/.test(x)), JSON.stringify(log));
  await p.mouse.click(...(await p.evaluate(() => { const q = document.querySelector('.xm-err').getBoundingClientRect(); return [q.x + 20, q.y + q.height / 2]; }))); await wait(700);
  e = await ed(); await shot('runtime');
  check(`${tag}: clicking it opens the code with line 5 marked`, e?.marks.includes(5) && e.problems.some((x) => /^Line 5.*While running “Boom Test”/.test(x)), JSON.stringify(e));
  // ── a long file stays quick
  const big = Array.from({ length: 4000 }, (_, i) => `const v${i} = { n: ${i}, s: "text ${i}" }; // line ${i + 1}`).join('\n') + `\n${g}.register({ id: 'big', name: 'Big', run() {} });\n`;
  await setCode(big);
  const t0 = Date.now(); await p.keyboard.type('// typed at the end'); const per = (Date.now() - t0) / 19; await wait(700);
  e = await ed();
  check(`${tag}: 4000 lines: only the lines in view are drawn, typing stays quick (${per.toFixed(0)} ms a key)`, e.drawn < 120 && per < 80 && /4002 lines/.test(e.status), JSON.stringify({ drawn: e.drawn, per, status: e.status }));
  await p.evaluate(() => { const ta = [...document.querySelectorAll('.xw .ce-input')].at(-1); ta.scrollTop = ta.scrollHeight; ta.dispatchEvent(new Event('scroll')); }); await wait(300);
  const nums = await p.evaluate(() => [...[...document.querySelectorAll('.xw .ce')].at(-1).querySelectorAll('.ce-lno')].map((x) => +x.textContent));
  check(`${tag}: scrolled to the end, the gutter numbers follow`, nums.includes(4001), String(nums.slice(-3)));
  await p.keyboard.down('Control'); await p.keyboard.press('KeyF'); await p.keyboard.up('Control'); await wait(300);
  await p.keyboard.type('line 3999'); await wait(400);
  check(`${tag}: Ctrl+F finds text`, await p.evaluate(() => /^1 found$|1 of 1/.test([...document.querySelectorAll('.xw .ce-count')].at(-1)?.textContent ?? '')), await p.evaluate(() => [...document.querySelectorAll('.xw .ce-count')].at(-1)?.textContent));
  await shot('big');
  await closeAll();
  // ── Write with AI: the prompt and the answer
  await menu(...o.ai); check(`${tag}: Write with AI opens`, (await win()).includes('Write an extension with AI'));
  await p.click('.xw textarea'); await p.keyboard.type('Make every selected thing blink');
  await click('Copy prompt', '.xw'); await wait(300);
  const prompt = await p.evaluate(() => navigator.clipboard.readText());
  check(`${tag}: Copy prompt holds the app's API and the request`, prompt.includes(`# Writing a ${name} extension`) && prompt.includes(`## About ${name}`) && prompt.includes(`## The \`${g}\` API`) && /## What to make\n\nMake every selected thing blink/.test(prompt), prompt.slice(0, 200));
  await p.evaluate((g) => navigator.clipboard.writeText(`Sure! Here it is:\n\n\`\`\`javascript\n// @name Blink\n${g}.register({ id: 'blink', name: 'Blink', run() {} });\n\`\`\`\n\nRun it from Extensions.`), g);
  await click('Paste answer', '.xw'); await wait(600);
  const pasted = await p.evaluate(() => [...document.querySelectorAll('.xw .ce-input')].at(-1)?.value ?? '');
  check(`${tag}: Paste answer opens just the code in the editor`, pasted.startsWith('// @name Blink') && !pasted.includes('Sure!'), pasted.slice(0, 80));
  await closeAll();
  // ── the starter
  await o.starter(p, { menu, click, at, wait, shot, win, check: (n, ok, x) => check(`${tag}: ${n}`, ok, x) });
  check(`${tag}: no page errors`, !errs.length, errs.join('\n'));
  await p.close();
}

if (run('mf')) await app({
  tag: 'mf', name: 'MotionForge', g: 'mf', url: 'http://localhost:4199/', menubar: '#menus',
  ready: () => !!window.MF?.extHost?.(), manage: ['Extensions', 'Manage Extensions…'], ai: ['Extensions', 'Write an Extension with AI…'], boomPath: ['Extensions', 'Boom Test'],
  open: (p) => p.evaluate(async () => { await window.MF.loadDemo('star'); }),
  async starter(p, t) {
    await p.evaluate(() => { const MF = window.MF, L = MF.P.layers.find((x) => x.props.position); MF.selectLayer(L.id); MF.UI.refreshAll(); window.__L = L.id; });
    const keys = () => p.evaluate(() => window.MF.P.layers.find((x) => x.id === window.__L).props.position.k?.length ?? 0);
    const before = await keys(), steps = await p.evaluate(() => window.MF.Hist.stack.length);
    await t.menu('Extensions', 'Animate', 'Wiggle / Shake…');
    for (let i = 0; i < 40 && !(await t.win()).includes('Wiggle / Shake'); i++) await wait(250);
    await wait(600); await t.shot('wiggle');
    t.check('the preview puts keyframes on Position', (await keys()) >= 8, String(await keys()));
    await t.click('Add Keyframes', '.xw'); await wait(500);
    const after = await keys();
    t.check('OK keeps them: about 8 a second for 1 s, one undo step', after >= 8 && after <= 12 && await p.evaluate(() => window.MF.Hist.stack.at(-1).label) === 'Wiggle / Shake', String(after));
    const pos = await p.evaluate(() => { const L = window.MF.P.layers.find((x) => x.id === window.__L); return L.props.position.k.map((k) => k.v); });
    t.check('the first and last keyframes are where the layer was, the others jitter', JSON.stringify(pos[0]) === JSON.stringify(pos.at(-1)) && pos.slice(1, -1).some((v) => Math.abs(v[0] - pos[0][0]) > 1), JSON.stringify(pos.slice(0, 3)));
    await p.evaluate(() => window.MF.Hist.undo()); await wait(300);
    t.check('Undo takes them away', (await keys()) === before && await p.evaluate(() => window.MF.Hist.idx) === steps - 1, String(await keys()));
  },
});

if (run('vf')) await app({
  tag: 'vf', name: 'VectorForge', g: 'vf', url: 'http://localhost:4198/', menubar: '.menubar',
  ready: () => !!window.vectorforge?.keys, manage: ['Extensions', 'Custom', 'Manage Extensions…'], ai: ['Extensions', 'Custom', 'Write an Extension with AI…'], boomPath: ['Extensions', 'Custom', 'Boom Test'],
  open: (p) => p.evaluate(() => {
    window.vectorforge.docs.switchTo(0); const vf = window.vectorforge.ext;
    const ids = ['#e63946', '#2a9d8f', '#e9c46a', '#e63947'].map((c, i) => vf.create('rect', { w: 80, h: 80, x: 100 + i * 90, y: 100, style: { fill: { type: 'solid', color: c, alpha: 1 }, stroke: { type: 'none' } } }));
    vf.commit('Test art'); vf.select(ids); window.__ids = ids;
  }),
  async starter(p, t) {
    await t.menu('Extensions', 'Color', 'Color Palette from Art…');
    for (let i = 0; i < 40 && !(await p.evaluate(() => !!document.querySelector('.xf-dialog'))); i++) await wait(250);
    await wait(600); await t.shot('palette');
    await t.click('Make Palette'); await wait(600);
    const r = await p.evaluate(() => { const vf = window.vectorforge.ext; const g = vf.all().map(vf.node).find((n) => n.name === 'Palette'); return g ? vf.children(g.id).map((id) => vf.node(id)).filter((n) => n.type === 'rect').map((n) => n.style.fill.color) : null; });
    t.check('OK makes a Palette group: three chips (two near-same reds merged), sorted by hue', JSON.stringify(r) === JSON.stringify(['#e63946', '#e9c46a', '#2a9d8f']), JSON.stringify(r));
  },
});

if (run('sp')) await app({
  tag: 'sp', name: 'SurfacePaint', g: 'sp', url: 'http://127.0.0.1:7420/', menubar: '.menubar, #menubar, .mb',
  ready: () => !!window.__sp?.library?.index && !!window.__sp.ExtMod.extHost(), manage: ['Extensions', 'Manage Extensions…'], ai: ['Extensions', 'Write an Extension with AI…'], boomPath: ['Extensions', 'Boom Test'],
  open: async (p) => {
    await p.evaluate(async () => { await __sp.MeshIO.openMeshFile(new File(['v -1 -1 0\nv 1 -1 0\nv 1 1 0\nv -1 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nf 1/1 2/2 3/3 4/4'], 'Square.obj'), { res: 256 }); });
    await wait(3000);
    await p.evaluate(() => { __sp.C.setTool('brush'); const L = __sp.C.addFillLayer(null); L.fill.ch.color.v = '#c03020'; L.fillDirty = true; __sp.C.select(L); window.__L = L; });
  },
  async starter(p, t) {
    await t.menu('Extensions', 'Variants', 'Material Variations…');
    for (let i = 0; i < 40 && !(await t.win()).includes('Material Variations'); i++) await wait(250);
    await wait(800); await t.shot('variations');
    await t.click('Make Variants', '.xw'); await wait(800);
    const r = await p.evaluate(() => ({ list: __sp.ExtMod.extApi().variants.list(), hue: __sp.ExtMod.extApi().tone(window.__L.id).hue }));
    t.check('OK saves six variants and shows the second (hue +60°)', JSON.stringify(r.list) === JSON.stringify(['Variant 1', 'Variant 2', 'Variant 3', 'Variant 4', 'Variant 5', 'Variant 6']) && r.hue === 60, JSON.stringify(r));
    await p.evaluate(() => __sp.C.undo()); await wait(500);
    const u = await p.evaluate(() => ({ list: __sp.ExtMod.extApi().variants.list(), hue: __sp.ExtMod.extApi().tone(window.__L.id).hue }));
    t.check('Undo takes the variants and the hue back', !u.list.length && u.hue === 0, JSON.stringify(u));
  },
});

console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); await b.close(); process.exit(bad ? 1 : 0);
