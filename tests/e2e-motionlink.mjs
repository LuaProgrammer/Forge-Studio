// ClipForge step 7 with the real desktop server (apps/ClipForge/desktop, run without a window): a .mfproj imported by its
// place on the disk is followed. Saved again (here: the test writes it with the box turned green), Program shows the new
// version on its own. Edit in MotionForge asks the Forge Studio launcher to open it (forgestudio://edit/MotionForge/<hex>.edit);
// a preset kept in the project is saved as a .mfproj first (where the save dialog says: FORGE_DIALOG) and followed from then.
// Needs:  (cd apps/ClipForge && npx vite build) && cargo build --release --manifest-path apps/ClipForge/desktop/Cargo.toml -p clipforge --no-default-features
//   CHROME=/path/to/chrome node tests/e2e-motionlink.mjs     SHOTS=/some/folder
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, ok ? '' : x); };
const home = mkdtempSync(join(tmpdir(), 'clipforge-motion-')), anim = join(home, 'sliding.mfproj'), saveAs = join(home, 'My subscribe button.mfproj');
copyFileSync(join(root, 'apps/ClipForge/tests/media/sliding.mfproj'), anim);
const answers = join(home, 'dialogs.txt'); writeFileSync(answers, `${saveAs}\n`);
const exe = join(root, 'apps/ClipForge/desktop/target/release/ClipForge');
const srv = spawn(exe, ['--serve'], { env: { ...process.env, FORGE_DIALOG: answers, FORGE_DATA: join(home, 'data'), HOME: home }, stdio: ['pipe', 'pipe', 'pipe'] });
let url = '';
const look = (d) => { const m = String(d).match(/http:\/\/127\.0\.0\.1:\d+\/?\S*/); if (m && !url) url = m[0]; };
srv.stdout.on('data', look); srv.stderr.on('data', look);
for (let i = 0; i < 40 && !url; i++) await wait(250);
if (!url) url = 'http://127.0.0.1:37441/';
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, args: ['--no-sandbox'] });
const p = await b.newPage(), errs = [], opened = []; p.on('pageerror', (e) => errs.push((e.stack || e.message).slice(0, 300)));
// What the page asks the server to open (the launcher link), caught here instead of handed to the system.
await p.setRequestInterception(true);
p.on('request', (r) => { const u = decodeURIComponent(r.url() + ' ' + (r.postData() ?? '')); if (/forgestudio:\/\//.test(u)) { opened.push(/forgestudio:\/\/[^\s"&]+/.exec(u)[0]); void r.respond({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); } else void r.continue(); });
await p.setViewport({ width: 1500, height: 900 });
await p.goto(url, { waitUntil: 'domcontentloaded' });
for (let i = 0; i < 80 && !(await p.evaluate(() => !!window.clipforge?.keys).catch(() => false)); i++) await wait(250);
const shot = (n) => process.env.SHOTS && p.screenshot({ path: join(process.env.SHOTS, `motionlink-${n}.png`) });
const cf = (f, ...a) => p.evaluate(f, ...a);
const at = (sel, text) => p.evaluate((sel, text) => { const e = [...document.querySelectorAll(sel)].find((x) => x.offsetParent && (!text || x.textContent.trim().startsWith(text))); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const q = e.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; }, sel, text);
const px = (x, y) => cf(([x, y]) => { const v = window.clipforge.player.views.program, c = v.canvas; return [...v.comp.pixel(Math.round(c.width * x), Math.round(c.height * y))]; }, [x, y]);
const seek = async (t) => { await cf((t) => { window.clipforge.program.stop(); window.clipforge.program.seek(t); }, t); await wait(500); };
const hex = (s) => Buffer.from(s, 'utf8').toString('hex');

await p.mouse.click(...(await at('.fst-card', 'Long form 1080p'))); await wait(600);
await cf((f) => window.clipforge.bin.addPaths([f]), anim);
for (let i = 0; i < 40 && await cf(() => !window.clipforge.media[0]?.ready); i++) await wait(250);
check('imported by its place on the disk, it is linked (not kept inside the project)', await cf((f) => { const m = window.clipforge.media[0]; return m.kind === 'motion' && m.path === f && !m.motion && m.ready; }, anim));
await cf(() => { const c = window.clipforge; c.player.open(c.media[0]); c.program.seek(0); c.keys.run('clip.overwrite'); }); await wait(600);
await seek(1);
const before = await px(0.5, 0.633);
check('Program shows its red box', before[0] > 180 && before[1] < 70, JSON.stringify(before));
// Saved again elsewhere (as MotionForge would): the box turns green.
const o = JSON.parse(readFileSync(anim, 'utf8')); o.project.layers.find((L) => L.id === 'Lbox').props.fill.v.color = [0, 200, 0, 1];
await wait(1100); writeFileSync(anim, JSON.stringify(o));
let after = before;
for (let i = 0; i < 40 && !(after[1] > 150 && after[0] < 60); i++) { await wait(250); await cf(() => window.dispatchEvent(new Event('focus'))); after = await px(0.5, 0.633); }
check('saved again, Program shows the new version by itself (the box is green now)', after[1] > 150 && after[0] < 60, JSON.stringify(after));
check('and says so', await cf(() => [...document.querySelectorAll('.cf-toast')].some((t) => t.textContent.includes('changed'))));
// Edit in MotionForge: through the launcher.
await cf(() => { const c = window.clipforge; c.cut.sel = new Set(c.cut.clips.map((k) => k.id)); c.cut.tell(); c.keys.run('clip.editMotion'); }); await wait(600);
check('Edit in MotionForge asks Forge Studio to open the file in MotionForge', opened.at(-1) === `forgestudio://edit/MotionForge/${hex(anim)}.edit`, JSON.stringify(opened));
// A preset: saved as a .mfproj first, then linked and followed.
await seek(4);
await cf(() => window.clipforge.panels.open('effects', true));
await p.mouse.click(...(await at('.fx-item[data-fx="subscribe"]')), { count: 2 });
for (let i = 0; i < 40 && !(await cf(() => window.clipforge.cut.clips.some((c) => c.track === 'V2'))); i++) await wait(150);
await cf(() => { const c = window.clipforge; c.cut.sel = new Set(c.cut.clips.filter((k) => k.track === 'V2').map((k) => k.id)); c.cut.tell(); c.keys.run('clip.editMotion'); });
for (let i = 0; i < 20 && !existsSync(saveAs); i++) await wait(250); await wait(500);
const linked = await cf((f) => { const m = window.clipforge.media.find((x) => x.path === f); return m && [m.name, !!m.motion, m.preset ?? null]; }, saveAs);
check('a preset is saved as a .mfproj where you say, and from then on linked to it', existsSync(saveAs) && JSON.parse(readFileSync(saveAs, 'utf8')).format === 'motionforge' && !!linked && linked[0] === 'My subscribe button.mfproj' && !linked[1] && linked[2] === null, JSON.stringify(linked));
check('and opened in MotionForge', opened.at(-1) === `forgestudio://edit/MotionForge/${hex(saveAs)}.edit`, JSON.stringify(opened));
const saved = await cf(() => window.clipforge.project.current());
check('the project now links to that file instead of keeping a copy', saved.media.every((m) => !m.motion) && saved.media.some((m) => m.path === saveAs), JSON.stringify(saved.media.map((m) => [m.name, m.path, !!m.motion])));
await shot('linked');

check('no errors', !errs.length, errs.join('\n'));
await b.close(); srv.kill();
console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
