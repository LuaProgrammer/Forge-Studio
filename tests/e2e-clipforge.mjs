// ClipForge's frame (spec step 2), with a real mouse and real keys: the start screen's starters, a project of each shape,
// the player's frame and safe zones, two players, track heights and the video / audio divider, the playhead (ruler, Space,
// J K L, arrows, I and O), the Premiere keys, quick search, Preferences › Keyboard, a starter saved under a name, and
// panels moved by the Window menu. Server: `npx vite preview --port 4197` in apps/ClipForge (build first).
//   CHROME=/path/to/chrome node tests/e2e-clipforge.mjs     SHOTS=/some/folder
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, args: ['--no-sandbox'] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, ok ? '' : x); };
const p = await b.newPage(), errs = []; p.on('pageerror', (e) => errs.push((e.stack || e.message).slice(0, 300)));
await p.setViewport({ width: 1500, height: 900 });
await p.goto('http://localhost:4197/', { waitUntil: 'domcontentloaded' }); await p.evaluate(() => localStorage.clear()); await p.reload(); await wait(2000);
const shot = (n) => process.env.SHOTS && p.screenshot({ path: join(process.env.SHOTS, `clipforge-${n}.png`) });
const at = (sel, text) => p.evaluate((sel, text) => { const e = [...document.querySelectorAll(sel)].find((x) => x.offsetParent && (!text || x.textContent.trim().startsWith(text))); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const q = e.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; }, sel, text);
const click = async (sel, text, o) => { const q = await at(sel, text); if (!q) return false; await p.mouse.click(...q, o); await wait(400); return true; };
const press = async (...k) => { for (const x of k.slice(0, -1)) await p.keyboard.down(x); await p.keyboard.press(k.at(-1)); for (const x of k.slice(0, -1).reverse()) await p.keyboard.up(x); await wait(300); };
const t = () => p.evaluate(() => window.clipforge.T.t);

// ── start screen
const cards = await p.evaluate(() => [...document.querySelectorAll('.fst-card')].map((c) => c.textContent.trim()));
check('the start screen offers the four starters', ['Long form 1080p', 'Long form 1440p', 'Long form 4K', 'Short form (vertical)'].every((n) => cards.some((c) => c.startsWith(n))), JSON.stringify(cards));
await shot('home');
await click('.fst-card', 'Short form'); await wait(800);
let s = await p.evaluate(() => window.clipforge.seq.cur);
check('a starter makes a project of its size', s?.w === 1080 && s?.h === 1920 && s?.fps === 30, JSON.stringify(s));
const frame = () => p.evaluate(() => { const r = document.querySelector('.pl-screen:not([hidden]) .pl-frame').getBoundingClientRect(); return r.width / r.height; });
check('the player is tall for a vertical video', Math.abs((await frame()) - 1080 / 1920) < 0.02, await frame());
await click('.pl-btn[title^="Safe zones"]'); check('safe zones show the platforms’ button areas', await p.evaluate(() => document.querySelector('.pl-frame.safe.vert') !== null)); await shot('vertical');
// ── back home, a wide one
await p.evaluate(() => window.clipforge.keys.run('file.home')); await wait(600);
await click('.fst-card', 'Long form 1080p'); await wait(800);
check('a long-form project is 16:9', Math.abs((await frame()) - 16 / 9) < 0.02, await frame());
await click('.pl-btn[title^="One player"]'); check('the split button shows Source beside Program', await p.evaluate(() => document.querySelectorAll('.pl-screen:not([hidden])').length === 2));
await click('.pl-btn[title^="One player"]'); check('and back to one player', await p.evaluate(() => document.querySelectorAll('.pl-screen:not([hidden])').length === 1));
// ── tracks: a lower edge, Shift+wheel, the divider
const h = (id) => p.evaluate((id) => document.querySelector(`.tl-head[data-track="${id}"]`).getBoundingClientRect().height, id);
const v1 = await h('V1'), grip = await p.evaluate(() => { const r = document.querySelector('.tl-head[data-track="V1"] .tl-grip').getBoundingClientRect(); return [r.x + 30, r.y + r.height / 2]; });
await p.mouse.move(...grip); await p.mouse.down(); await p.mouse.move(grip[0], grip[1] + 30, { steps: 6 }); await p.mouse.up(); await wait(200);
check('dragging a track’s lower edge makes it taller', (await h('V1')) - v1 >= 25, `${v1} → ${await h('V1')}`);
const a1 = await h('A1'), heads = await p.evaluate(() => { const r = document.querySelector('.tl-heads.audio').getBoundingClientRect(); return [r.x + 20, r.y + 10]; });
await p.mouse.move(...heads); await p.keyboard.down('Shift'); await p.mouse.wheel({ deltaY: -100 }); await p.keyboard.up('Shift'); await wait(200);
check('Shift+wheel over the names resizes the audio tracks', (await h('A1')) > a1 && (await h('A2')) > a1, `${a1} → ${await h('A1')}`);
const vArea = () => p.evaluate(() => document.querySelector('.tl-area.video').getBoundingClientRect().height);
const va = await vArea(), sp = await p.evaluate(() => { const r = document.querySelector('.tl-split').getBoundingClientRect(); return [r.x + 200, r.y + 2]; });
await p.mouse.move(...sp); await p.mouse.down(); await p.mouse.move(sp[0], sp[1] - 40, { steps: 6 }); await p.mouse.up(); await wait(200);
check('the divider shares the height between video and audio', (await vArea()) < va - 25, `${va} → ${await vArea()}`);
await shot('tracks');
// ── the playhead: ruler, Space, J K L, arrows, In and Out
const ruler = await p.evaluate(() => { const r = document.querySelector('.tl-ruler').getBoundingClientRect(); return [r.x, r.y + 12, r.width]; });
await p.mouse.click(ruler[0] + ruler[2] / 2, ruler[1]); await wait(200);
check('clicking the ruler moves the playhead', (await t()) > 5, await t());
await p.mouse.click(700, 300); await press('Home'); check('Home goes to the start', (await t()) === 0, await t());
await press('Space'); await wait(700); await press('Space');
const played = await t(); check('Space plays and stops', played > 0.3 && played < 2, played);
await press('ArrowRight'); check('→ steps one frame', Math.abs((await t()) - played - 1 / 60) < 1e-6 || Math.abs((await t()) - (Math.round(played * 60) + 1) / 60) < 1e-6, [played, await t()]);
await press('L'); await press('L'); const sp2 = await p.evaluate(() => window.clipforge.T.speed); await press('K');
check('L twice plays at double speed, K stops', sp2 === 2 && (await p.evaluate(() => window.clipforge.T.speed)) === 0, sp2);
await press('I'); await press('ArrowRight'); await press('ArrowRight'); await press('O');
check('I and O mark In and Out', await p.evaluate(() => { const T = window.clipforge.T; return T.markIn !== null && T.markOut > T.markIn; }));
// ── Premiere keys and tools
await press('C'); check('C picks the Razor (Premiere’s key)', await p.evaluate(() => document.querySelector('.tl-tool.on')?.textContent === 'C'));
await press('V');
// ── quick search
await press('Shift', 'Slash'); await p.keyboard.type('ripple'); await wait(300);
const q = await p.evaluate(() => [...document.querySelectorAll('.qs-it')].map((x) => x.querySelector('.qs-l').textContent + (x.classList.contains('dis') ? ' (not yet)' : '')));
check('quick search finds Ripple Delete, greyed until cutting arrives', q.some((x) => x.startsWith('Ripple Delete (not yet)')), JSON.stringify(q));
await press('Escape');
// ── Preferences › Keyboard: the Premiere preset
await press('Control', ',');
await click('.prefs-nav button', 'Keyboard'); await wait(300);
check('Preferences › Keyboard starts on the Premiere Pro preset', await p.evaluate(() => document.querySelector('.sk-preset input')?.value === 'Premiere Pro'));
check('Ripple Delete is Shift+Delete', await p.evaluate(() => [...document.querySelectorAll('.sk-row[data-id="clip.rippleDelete"] kbd')].map((k) => k.textContent).join() === 'Shift+Delete'));
await shot('keys');
await press('Escape');
// ── a starter of your own
await p.evaluate(() => window.clipforge.keys.run('file.new')); await wait(500);
await click('.fst-tab', 'Custom size'); await wait(300);
await p.evaluate(() => { const [w, h] = document.querySelectorAll('.cf-custom .cf-text.num'); w.value = '1440'; w.dispatchEvent(new Event('change')); h.value = '1440'; h.dispatchEvent(new Event('change')); const n = document.querySelector('.cf-custom .cf-text:not(.num)'); n.value = 'Square promo'; });
await click('.cf-btn', 'Save as starter'); await wait(500);
check('a size of your own is kept as a starter with its name', await p.evaluate(() => [...document.querySelectorAll('.fst-card')].some((c) => c.textContent.includes('Square promo') && c.textContent.includes('1440 × 1440'))));
await click('.fst-card', 'Square promo'); await wait(500);
check('and makes projects of that size', await p.evaluate(() => { const s = window.clipforge.seq.cur; return s.w === 1440 && s.h === 1440; }));
// ── Window menu: panels close and come back
await click('.menu-btn', 'Window'); await click('.menu-item', 'Bin');
check('Window › Bin hides the Bin', await p.evaluate(() => !document.querySelector('.bin')?.offsetParent));
await click('.menu-btn', 'Window'); await click('.menu-item', 'Bin');
check('and shows it again', await p.evaluate(() => !!document.querySelector('.bin')?.offsetParent));
await shot('editing');
check('no errors', !errs.length, errs.join('\n'));
await b.close(); console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); process.exit(bad ? 1 : 0);
