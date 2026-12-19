// ClipForge step 7: MotionForge animations as clips. A .mfproj (apps/ClipForge/tests/media/sliding.mfproj: a red box
// sliding from left to right over 2 s, the word HELLO, and a 0.5 s beep from 0.5 s) goes into the Bin, onto the timeline
// with its sound linked, plays in Program drawn as vectors at the frame's size, takes other words on one clip, is kept
// inside the project when it has no file on the disk, and goes into exports (picture and beep, checked with ffmpeg).
// The animated presets (Effects › Animations) go in at the playhead. Following a file on the disk and Edit in MotionForge
// need the desktop server: tests/e2e-motionlink.mjs.
// Server: `npx vite preview --port 4197` in apps/ClipForge (build first).
//   CHROME=/path/to/chrome node tests/e2e-motionclips.mjs     SHOTS=/some/folder
import { createRequire } from 'node:module';
import { mkdtempSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, ok ? '' : x); };
const p = await b.newPage(), errs = []; p.on('pageerror', (e) => errs.push((e.stack || e.message).slice(0, 300)));
await p.setViewport({ width: 1500, height: 900 });
await p.goto('http://localhost:4197/', { waitUntil: 'domcontentloaded' }); await p.evaluate(() => localStorage.clear()); await p.reload(); await wait(2000);
const shot = (n) => process.env.SHOTS && p.screenshot({ path: join(process.env.SHOTS, `motionclips-${n}.png`) });
const cf = (f, ...a) => p.evaluate(f, ...a);
const at = (sel, text) => p.evaluate((sel, text) => { const e = [...document.querySelectorAll(sel)].find((x) => x.offsetParent && (!text || x.textContent.trim().startsWith(text))); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const q = e.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; }, sel, text);
const press = async (...k) => { for (const x of k.slice(0, -1)) await p.keyboard.down(x); await p.keyboard.press(k.at(-1)); for (const x of k.slice(0, -1).reverse()) await p.keyboard.up(x); await wait(300); };
const px = (x, y) => cf(([x, y]) => { const v = window.clipforge.player.views.program, c = v.canvas; return [...v.comp.pixel(Math.round(c.width * x), Math.round(c.height * y))]; }, [x, y]);
const red = (d) => d[0] > 180 && d[1] < 70 && d[2] < 70;
const seek = async (t) => { await cf((t) => { window.clipforge.program.stop(); window.clipforge.program.seek(t); }, t); await wait(500); };

// Long form 1080p: the 400 × 200 animation fits the width (× 4.8), 60 px above and below.
await p.mouse.click(...(await at('.fst-card', 'Long form 1080p'))); await wait(800);
const MEDIA = join(root, 'apps/ClipForge/tests/media');
await (await p.$('.bin input[type=file]')).uploadFile(join(MEDIA, 'sliding.mfproj'));
for (let i = 0; i < 60 && await cf(() => window.clipforge.media.some((m) => !m.ready && !m.problem)); i++) await wait(250);
const m0 = await cf(() => { const m = window.clipforge.media[0]; return m && { kind: m.kind, w: m.w, h: m.h, fps: m.fps, d: m.duration, thumb: !!m.thumb, sound: !!m.acodec, problem: m.problem ?? null, kept: !!m.motion }; });
check('a .mfproj lands in the Bin as an animation: its size, frame rate, length, a picture, and sound (it has a sound layer)', m0?.kind === 'motion' && m0.w === 400 && m0.h === 200 && m0.fps === 30 && m0.d === 2 && m0.thumb && m0.sound && !m0.problem, JSON.stringify(m0));
check('dropped without its place on the disk, it is kept inside the project', m0?.kept);
await shot('bin');

// Into the sequence: Source's In to Out with . (overwrite) at 0, picture on V1 and its sound on A1, linked.
await cf(() => { const c = window.clipforge; c.player.open(c.media[0]); c.program.seek(0); c.keys.run('clip.overwrite'); });
await wait(600);
const placed = await cf(() => window.clipforge.cut.clips.map((c) => [c.kind, c.track, +c.start.toFixed(3), +(c.out - c.in).toFixed(3), !!c.link]));
check('. puts it on V1 with its sound on A1, linked, 2 s long', placed.length === 2 && placed.some((c) => c[0] === 'video' && c[1] === 'V1' && c[3] === 2 && c[4]) && placed.some((c) => c[0] === 'audio' && c[1] === 'A1' && c[4]), JSON.stringify(placed));
await seek(0.02);
const atStart = [await px(0.125, 0.633), await px(0.5, 0.633)];
await seek(1);
const atMid = [await px(0.125, 0.633), await px(0.5, 0.633)];
check('Program draws it: the red box at the left at the start, in the middle at 1 s', red(atStart[0]) && !red(atStart[1]) && red(atMid[1]) && !red(atMid[0]), JSON.stringify([atStart, atMid]));
check('outside the animation the frame shows what is under it (black here: nothing)', (await px(0.5, 0.02)).slice(0, 3).every((x) => x < 8), JSON.stringify(await px(0.5, 0.02)));
// Vectors: zoomed in 3 times, its edge is still sharp (one or two pixels of blend, not a stretched small picture).
await cf(() => { const c = window.clipforge.cut; const v = c.clips.find((k) => k.kind === 'video'); c.run('Zoom', () => { c.byId(v.id).p = { zoom: { v: 3 } }; }); }); await wait(600);
const edge = await cf(() => { const v = window.clipforge.player.views.program, c = v.canvas, y = Math.round(c.height * 0.5) + Math.round(c.height * 0.4); let soft = 0; for (let x = 0; x < c.width; x++) { const d = v.comp.pixel(x, Math.min(c.height - 1, Math.round(c.height * 0.9))); if (d[0] > 30 && d[0] < 220) soft++; } return [soft, c.width, y]; });
check('zoomed 3×, its edges stay sharp (drawn at the size it shows)', edge[0] <= 8, JSON.stringify(edge));
await press('Control', 'z');

// Other words on this clip: Properties › Animation.
await cf(() => { const c = window.clipforge; c.panels.open('properties', true); c.cut.sel = new Set(c.cut.clips.map((k) => k.id)); c.cut.tell(); }); await wait(400);
const wordsBox = await at('.anim-words');
check('Properties shows the animation’s words to change', !!wordsBox && await cf(() => document.querySelector('.anim-words').value === 'HELLO'));
await p.mouse.click(...wordsBox, { count: 3 }); await p.keyboard.type('BYE NOW'); await press('Enter'); await wait(400);
const words = await cf(() => [window.clipforge.cut.clips.find((k) => k.kind === 'video').words, window.clipforge.cut.undoLabel()]);
check('typing changes them on this clip only, one undo step', JSON.stringify(words[0]) === '{"Ltext":"BYE NOW"}' && words[1] === 'Animation words', JSON.stringify(words));
check('and the Edit in MotionForge button is there', !!(await at('.cf-btn', 'Edit in MotionForge')));
await shot('properties');

// Presets: Effects › Animations, double-click: at the playhead on a free video track above V1.
await cf(() => window.clipforge.panels.open('effects', true)); await seek(2.5);
await p.mouse.click(...(await at('.fx-item[data-fx="subscribe"]')), { count: 2 });
for (let i = 0; i < 40 && !(await cf(() => window.clipforge.cut.clips.some((c) => c.track === 'V2'))); i++) await wait(150);
const sub = await cf(() => { const c = window.clipforge, k = c.cut.clips.find((x) => x.track === 'V2'), m = k && c.bin.find(k.media); return k && [k.track, +k.start.toFixed(2), +(k.out - k.in).toFixed(2), m.kind, m.preset, !!m.motion]; });
check('Subscribe button goes in at the playhead on V2 (4 s), kept in the project', !!sub && sub[0] === 'V2' && sub[1] === 2.5 && sub[2] === 4 && sub[3] === 'motion' && sub[4] === 'subscribe' && sub[5], JSON.stringify(sub));
await seek(3.5);
check('Program shows the red button in the middle', red(await px(0.2, 0.42)), JSON.stringify(await px(0.2, 0.42)));
await shot('preset');
await p.mouse.click(...(await at('.fx-item[data-fx="subscribe"]')), { count: 2 }); await wait(600);
check('the same preset again uses the one in the Bin', await cf(() => window.clipforge.media.filter((m) => m.preset === 'subscribe').length === 1));
await press('Control', 'z');

// Kept in the project: saved and opened again (no files to find), it still plays.
const saved = await cf(() => JSON.stringify(window.clipforge.project.current()));
check('the project keeps both animations inside it', JSON.parse(saved).media.filter((m) => m.motion?.format === 'motionforge').length === 2);
const opening = cf((t) => window.clipforge.project.openText(t, 'Again.cfproj'), saved); await wait(500);
await p.mouse.click(...(await at('.cf-modal .cf-btn', 'Don’t save'))); await opening; await wait(1200);
for (let i = 0; i < 40 && await cf(() => window.clipforge.media.some((m) => !m.ready && !m.problem)); i++) await wait(250);
await seek(1);
check('opened again, the animations are there and play (nothing offline)', await cf(() => window.clipforge.media.every((m) => m.ready && !m.offline)) && red(await px(0.5, 0.633)), JSON.stringify(await cf(() => window.clipforge.media.map((m) => [m.name, m.ready, m.offline, m.problem]))));
check('the clip kept its words', await cf(() => window.clipforge.cut.clips.find((k) => k.kind === 'video' && k.track === 'V1').words?.Ltext === 'BYE NOW'));

// Exported: the picture and the beep.
const dl = mkdtempSync(join(tmpdir(), 'cf-motion-'));
await (await p.createCDPSession()).send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl });
await cf(() => { window.clipforge.program.mark('clear'); window.clipforge.program.markIn = 0; window.clipforge.program.markOut = 2; });
await press('Control', 'M'); await wait(400);
await cf(() => { const s = [...document.querySelectorAll('.cf-exp select')]; s[0].value = 'youtube1080'; s[0].dispatchEvent(new Event('change')); });
await p.mouse.click(...(await at('.cf-exp .cf-btn', 'Export'))); await wait(300);
for (let i = 0; i < 240 && (await cf(() => window.clipforge.exporter.busy()) || !readdirSync(dl).some((f) => f.endsWith('.mp4'))); i++) await wait(250);
const f = join(dl, readdirSync(dl).find((x) => x.endsWith('.mp4')) ?? 'none');
const rgb = (t, x, y) => [...execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', f, '-frames:v', '1', '-vf', `crop=2:2:iw*${x}:ih*${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])].slice(0, 3);
const loud = (a, d) => { const o = execFileSync('sh', ['-c', `ffmpeg -v info -ss ${a} -t ${d} -i "${f}" -vn -af astats=measure_perchannel=none -f null - 2>&1`]).toString(); const m = /RMS level dB:\s*(-?[\d.]+|-inf)/.exec(o); return m ? (m[1] === '-inf' ? -200 : +m[1]) : -200; };
const e0 = rgb(0.03, 0.12, 0.63), e1 = rgb(1, 0.5, 0.63);
check('the export draws it: red at the left at the start, in the middle at 1 s', red(e0) && red(e1), JSON.stringify([e0, e1]));
const quiet = loud(0.1, 0.3), beep = loud(0.6, 0.3);
check('and its beep is heard from 0.5 s, silent before', beep > -30 && quiet < -60, JSON.stringify([quiet, beep]));

check('no errors', !errs.length, errs.join('\n'));
await b.close();
console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
