// Recording in ClipForge, through the real desktop server (apps/ClipForge/desktop, run without a window) with its test
// sound devices (FORGE_FAKE_AUDIO=1: a 440 Hz microphone and 8-channel speakers that go quiet from 0.3 to 0.6 s, as
// Windows' loopback does when nothing plays). The Record panel lists them, Record and Stop with the mouse, the meters move,
// two WAV files land in Videos › ClipForge Recordings (the microphone mono, the desktop folded down to stereo, the same
// length, the silence filled in), into the Bin and onto A1 and A2 where the playhead was; a second recording adds tracks.
// Needs:  (cd apps/ClipForge && npx vite build) && cargo build --release --manifest-path apps/ClipForge/desktop/Cargo.toml -p clipforge --no-default-features
//   CHROME=/path/to/chrome node tests/e2e-record.mjs     SHOTS=/some/folder
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const puppeteer = (await import(createRequire(join(root, 'apps/MotionForge/package.json')).resolve('puppeteer-core'))).default;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, ok ? '' : x); };
const home = mkdtempSync(join(tmpdir(), 'clipforge-rec-')), videos = join(home, 'Videos');
mkdirSync(videos); mkdirSync(join(home, '.config'), { recursive: true });
writeFileSync(join(home, '.config/user-dirs.dirs'), 'XDG_VIDEOS_DIR="$HOME/Videos"\n');   // where Linux keeps Windows' Videos folder
const exe = join(root, 'apps/ClipForge/desktop/target/release/ClipForge');
const srv = spawn(exe, ['--serve'], { env: { ...process.env, FORGE_FAKE_AUDIO: '1', FORGE_DATA: join(home, 'data'), HOME: home, XDG_VIDEOS_DIR: videos, XDG_CONFIG_HOME: join(home, '.config') }, stdio: ['pipe', 'pipe', 'pipe'] });
let url = '';
const look = (d) => { const m = String(d).match(/http:\/\/127\.0\.0\.1:\d+\/?\S*/); if (m && !url) url = m[0]; };
srv.stdout.on('data', look); srv.stderr.on('data', look);
for (let i = 0; i < 40 && !url; i++) await wait(250);
if (!url) url = 'http://127.0.0.1:37441/';
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage(), errs = []; p.on('pageerror', (e) => errs.push((e.stack || e.message).slice(0, 300)));
await p.setViewport({ width: 1500, height: 900 });
await p.goto(url, { waitUntil: 'domcontentloaded' });
for (let i = 0; i < 80 && !(await p.evaluate(() => !!window.clipforge?.keys).catch(() => false)); i++) await wait(250);
const shot = (n) => process.env.SHOTS && p.screenshot({ path: join(process.env.SHOTS, `clipforge-${n}.png`) });
const at = (sel, text) => p.evaluate((sel, text) => { const e = [...document.querySelectorAll(sel)].find((x) => x.offsetParent && (!text || x.textContent.trim().startsWith(text))); if (!e) return null; const q = e.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; }, sel, text);
const click = async (sel, text) => { const q = await at(sel, text); if (!q) return false; await p.mouse.click(...q); await wait(300); return true; };
const cf = (f, ...a) => p.evaluate(f, ...a);

check('the page talks to the desktop server', await cf(() => !!window.__FORGE__));
await click('.fst-card', 'Long form 1080p'); await wait(600);
await cf(() => { const c = window.clipforge; c.PREFS.recDesktop = 'default'; c.PREFS.recMic = 'default'; c.keys.run('window.record'); });
await wait(500); await click('.rec .cf-btn', 'Refresh'); await wait(800);
const devs = await cf(() => [...document.querySelectorAll('.rec select')].map((s) => [...s.options].map((o) => o.textContent).join(' | ')));
check('the Record panel lists the microphones and the devices whose sound can be recorded', devs.length === 2 && devs[0].includes('Test microphone') && devs[1].includes('8 channels'), JSON.stringify(devs));
check('it says where the recordings go', await cf(() => document.querySelector('.rec-where')?.textContent.includes('ClipForge Recordings')), await cf(() => document.querySelector('.rec-where')?.textContent));
await shot('record-panel');
await click('.rec-btn'); await wait(1300);
const mid = await cf(() => [document.querySelector('.rec-time').textContent, parseFloat(document.querySelector('.rec-meter i').style.width), window.clipforge.program.speed, window.clipforge.program.quiet]);
check('Record starts: the time runs, the meters move, the sequence plays silently', /^0:01/.test(mid[0]) && mid[1] > 10 && mid[2] === 1 && mid[3] === true, JSON.stringify(mid));
await shot('recording');
await click('.rec-btn'); await wait(1500);
const dir = join(videos, 'ClipForge Recordings'), files = readdirSync(dir).sort();
check('Stop leaves two WAV files: the microphone and the desktop sound', files.length === 2 && files.some((f) => f.endsWith(' mic.wav')) && files.some((f) => f.endsWith(' desktop.wav')), JSON.stringify(files));
const wav = (f) => { const d = readFileSync(join(dir, f)); return { fmt: d.readUInt16LE(20), ch: d.readUInt16LE(22), rate: d.readUInt32LE(24), frames: d.readUInt32LE(40) / (4 * d.readUInt16LE(22)), at: (t, c = 0) => d.readFloatLE(44 + (Math.round(t * d.readUInt32LE(24)) * d.readUInt16LE(22) + c) * 4) }; };
const mic = wav(files.find((f) => f.endsWith(' mic.wav'))), desk = wav(files.find((f) => f.endsWith(' desktop.wav')));
check('the microphone is mono, the desktop folded down from 8 channels to stereo, both 32-bit float at 48 kHz', mic.fmt === 3 && mic.ch === 1 && desk.ch === 2 && desk.rate === 48000, JSON.stringify([mic.fmt, mic.ch, desk.ch, desk.rate]));
check('both are as long as the recording, within a tenth of a second of each other', Math.abs(mic.frames - desk.frames) < 4800 && mic.frames > 48000 * 1.2, JSON.stringify([mic.frames, desk.frames]));
const loud = (w, a, b) => { let m = 0; for (let t = a; t < b; t += 0.001) m = Math.max(m, Math.abs(w.at(t))); return m; };
check('the desktop’s silence (nothing sent by Windows) is filled in, the sound on either side of it kept', loud(desk, 0.35, 0.55) === 0 && loud(desk, 0.05, 0.25) > 0.3 && loud(desk, 0.75, 1.0) > 0.3, JSON.stringify([loud(desk, 0.35, 0.55), loud(desk, 0.05, 0.25), loud(desk, 0.75, 1.0)]));
for (let i = 0; i < 40 && await cf(() => window.clipforge.cut.clips.length < 2); i++) await wait(250);
const placed = await cf(() => window.clipforge.cut.clips.map((c) => [c.track, +c.start.toFixed(2), window.clipforge.media.find((m) => m.id === c.media)?.name.split(' ').pop()]).sort());
check('they land in the Bin and on A1 and A2 where the playhead was', JSON.stringify(placed) === '[["A1",0,"mic.wav"],["A2",0,"desktop.wav"]]', JSON.stringify(placed));
await shot('recorded');
await cf(() => window.clipforge.program.seek(0)); await click('.rec-btn'); await wait(700); await click('.rec-btn'); await wait(1500);
for (let i = 0; i < 40 && await cf(() => window.clipforge.cut.clips.length < 4); i++) await wait(250);
const tracks = await cf(() => [window.clipforge.TRACKS.map((t) => t.id), window.clipforge.cut.clips.map((c) => c.track).sort()]);
check('recording again over them adds A3 and A4', JSON.stringify(tracks) === '[["T1","V2","V1","A1","A2","A3","A4"],["A1","A2","A3","A4"]]', JSON.stringify(tracks));
check('Ctrl+Z takes the recording off the timeline (one step)', await cf(() => { const c = window.clipforge; c.keys.run('edit.undo'); return c.cut.clips.length === 2; }));
await shot('recorded-twice');
// Proxies on the disk (step 9): a video file's proxy goes to Videos › ClipForge Proxies (the project isn't saved), and the
// project keeps where it is.
await cf((f) => window.clipforge.bin.addPaths([f]), join(root, 'apps/ClipForge/tests/media/smart.mp4'));
for (let i = 0; i < 40 && await cf(() => !window.clipforge.media.find((m) => m.name === 'smart.mp4')?.ready); i++) await wait(250);
await cf(() => { const c = window.clipforge, m = c.media.find((x) => x.name === 'smart.mp4'); c.player.open(m); c.program.seek(5); c.keys.run('clip.overwrite'); const v = c.cut.clips.find((k) => k.media === m.id && k.kind === 'video'); c.cut.sel = new Set([v.id]); c.cut.tell(); c.keys.run('clip.makeProxy'); });
for (let i = 0; i < 120 && !(await cf(() => !!window.clipforge.media.find((m) => m.name === 'smart.mp4')?.proxy)); i++) await wait(250);
const proxy = await cf(() => window.clipforge.media.find((m) => m.name === 'smart.mp4')?.proxy ?? null);
const pdir = join(videos, 'ClipForge Proxies');
check('a proxy is written to Videos › ClipForge Proxies, and the project keeps its path', !!proxy && proxy.startsWith(pdir) && existsSync(proxy) && statSync(proxy).size > 1000 && await cf((p) => window.clipforge.project.current().media.some((m) => m.proxy === p), proxy), JSON.stringify([proxy, existsSync(pdir) && readdirSync(pdir)]));
check('no errors', !errs.length, errs.join('\n'));
await b.close(); srv.kill(); console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); process.exit(bad ? 1 : 0);
