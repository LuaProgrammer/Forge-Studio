// ClipForge step 8, sound: waveforms on the Timeline and in Source, the volume line and fade handles, Normalize (G), the
// Audio meters, Noise removal and EQ (heard while playing and in exports: checked with ffmpeg). The sound is
// apps/ClipForge/tests/media/noisy.wav: 1 s of white noise (about −39 dB), then a 440 Hz tone over the same noise for 2 s.
// Server: `npx vite preview --port 4197` in apps/ClipForge (build first).
//   CHROME=/path/to/chrome node tests/e2e-clipsound.mjs     SHOTS=/some/folder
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
p.on('console', (m) => { if (m.type() === 'error' || /noise removal could not/.test(m.text())) errs.push(m.text().slice(0, 300)); });
await p.setViewport({ width: 1500, height: 900 });
await p.goto('http://localhost:4197/', { waitUntil: 'domcontentloaded' }); await p.evaluate(() => localStorage.clear()); await p.reload(); await wait(2000);
const shot = (n) => process.env.SHOTS && p.screenshot({ path: join(process.env.SHOTS, `clipsound-${n}.png`) });
const cf = (f, ...a) => p.evaluate(f, ...a);
const at = (sel, text) => p.evaluate((sel, text) => { const e = [...document.querySelectorAll(sel)].find((x) => x.offsetParent && (!text || x.textContent.trim().startsWith(text))); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const q = e.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2, q.width, q.height, q.left, q.top]; }, sel, text);
const press = async (...k) => { for (const x of k.slice(0, -1)) await p.keyboard.down(x); await p.keyboard.press(k.at(-1)); for (const x of k.slice(0, -1).reverse()) await p.keyboard.up(x); await wait(300); };
const clip = () => cf(() => JSON.parse(JSON.stringify(window.clipforge.cut.clips.find((c) => c.kind === 'audio'))));

await p.mouse.click(...(await at('.fst-card', 'Long form 1080p')).slice(0, 2)); await wait(800);
await (await p.$('.bin input[type=file]')).uploadFile(join(root, 'apps/ClipForge/tests/media/noisy.wav'));
for (let i = 0; i < 60 && await cf(() => window.clipforge.media.some((m) => !m.ready && !m.problem)); i++) await wait(250);
await cf(() => { const c = window.clipforge; c.player.open(c.media[0]); c.program.seek(0); }); await wait(300);
// Source: the waveform of the whole file (quiet first third, loud after).
for (let i = 0; i < 40 && !(await cf(() => { const c = document.querySelector('.pl-screen[data-screen="source"] .pl-canvas'), g = c.getContext('2d'); return [...g.getImageData(Math.round(c.width * 0.7), 0, 1, c.height).data].some((v, j) => j % 4 === 1 && v > 150); })); i++) await wait(250);
const src = await cf(() => { const c = document.querySelector('.pl-screen[data-screen="source"] .pl-canvas'), g = c.getContext('2d'), tall = (x) => { const d = g.getImageData(Math.round(c.width * x), 0, 1, c.height).data; let n = 0; for (let j = 0; j < d.length; j += 4) if (d[j + 1] > 150 && d[j] < 140) n++; return n; }; return [tall(0.15), tall(0.7)]; });
check('Source shows a sound file’s waveform (quiet noise, then the loud tone)', src[1] > 20 && src[0] * 1.4 < src[1], JSON.stringify(src));
await shot('source');
await cf(() => window.clipforge.keys.run('clip.overwrite')); await wait(600);
// The Timeline: the waveform inside the clip (wider lanes for a clear look).
await cf(() => { const c = window.clipforge; c.TL.pxPerSec = 300; c.TL.scroll = 0; c.cut.tell(); }); await wait(300);
for (let i = 0; i < 40 && !(await cf(() => !!document.querySelector('.tl-clip.audio .tl-wave'))); i++) await wait(250);
const wave = await cf(() => { const cv = document.querySelector('.tl-clip.audio .tl-wave'), g = cv.getContext('2d'), tall = (x) => { const d = g.getImageData(Math.round(cv.width * x), 0, 1, cv.height).data; let n = 0; for (let j = 3; j < d.length; j += 4) if (d[j] > 60) n++; return n; }; return [tall(0.15), tall(0.7), cv.height]; });
check('the sound clip on the Timeline shows its waveform (drawn by loudness: the tone tall, the noise lower)', wave[1] > wave[2] * 0.5 && wave[0] * 1.4 < wave[1], JSON.stringify(wave));
await shot('timeline');
// The volume line: drag it up (louder), one undo step.
const lvl = await at('.tl-clip.audio .tl-level');
await p.mouse.move(lvl[0], lvl[1]); await p.mouse.down(); await p.mouse.move(lvl[0], lvl[1] - lvl[3] * 0 - 12, { steps: 4 }); await p.mouse.up(); await wait(300);
const up = (await clip()).p?.volume?.v ?? 100;
check('dragging the volume line up makes the clip louder (one undo step)', up > 120 && await cf(() => window.clipforge.cut.undoLabel()) === 'Volume', JSON.stringify([up, await cf(() => window.clipforge.cut.undoLabel())]));
await press('Control', 'z');
// The fade-in handle: drag right.
const fh = await at('.tl-clip.audio .tl-fade.fadeIn');
await p.mouse.move(fh[0], fh[1]); await p.mouse.down(); await p.mouse.move(fh[0] + 150, fh[1], { steps: 5 }); await p.mouse.up(); await wait(300);
const fi = (await clip()).fadeIn ?? 0;
check('dragging the fade-in handle right makes a fade (about half a second here)', fi > 0.4 && fi < 0.6 && !!(await at('.tl-fadeshade')), String(fi));
await press('Control', 'z');
// Normalize (G): the loudest moment to −1 dB.
await cf(() => { const c = window.clipforge; c.cut.sel = new Set(c.cut.clips.map((k) => k.id)); c.cut.tell(); });
await p.keyboard.press('g'); await wait(1200);
const nv = (await clip()).p?.volume?.v ?? 100;
check('G normalizes: Volume set so the peak (about −11.4 dB) reaches −1 dB (about 330 %)', nv > 310 && nv < 350 && await cf(() => window.clipforge.cut.undoLabel()) === 'Normalize', String(nv));
await press('Control', 'z');
// Noise removal and EQ from the Effects library, onto the selected clip.
await cf(() => window.clipforge.panels.open('effects', true));
await p.mouse.click(...(await at('.fx-item[data-fx="denoise"]')).slice(0, 2), { count: 2 }); await wait(500);
await p.mouse.click(...(await at('.fx-item[data-fx="eq"]')).slice(0, 2), { count: 2 }); await wait(500);
const fx = (await clip()).fx?.map((e) => [e.kind, e.on]);
check('Noise removal and EQ go on the sound clip, in that order', JSON.stringify(fx) === '[["denoise",true],["eq",true]]', JSON.stringify(fx));
await cf(() => window.clipforge.panels.open('properties', true)); await wait(300);
check('Properties shows them, with Normalize under Sound', !!(await at('.kfrow[data-key="amount"]')) && !!(await at('.kfrow[data-key="lowCut"]')) && !!(await at('.cf-btn', 'Normalize')));
await shot('properties');
// The meters while the tone plays, with noise removal and EQ running on the sound card.
await cf(() => { window.clipforge.program.seek(1.2); window.clipforge.program.play(); });
let lv = []; for (let i = 0; i < 12; i++) { await wait(100); lv.push(await cf(() => document.querySelector('.mt')?.dataset.levels)); }
await cf(() => window.clipforge.program.stop());
const loudest = Math.max(...lv.filter(Boolean).map((s) => Math.max(...s.split(',').map(Number))));
check('the Audio meters move while it plays (the tone, around −15 dB)', loudest > -30 && loudest < 0, JSON.stringify(lv));
await shot('meters');

// Exported as a WAV: the noise is turned down, the tone kept, and nothing moved in time.
const dl = mkdtempSync(join(tmpdir(), 'cf-sound-'));
await (await p.createCDPSession()).send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl });
await press('Control', 'M'); await wait(400);
await cf(() => { const s = [...document.querySelectorAll('.cf-exp select')]; s[0].value = 'audio'; s[0].dispatchEvent(new Event('change')); });
await p.mouse.click(...(await at('.cf-exp .cf-btn', 'Export')).slice(0, 2)); await wait(300);
for (let i = 0; i < 160 && (await cf(() => window.clipforge.exporter.busy()) || !readdirSync(dl).some((f) => f.endsWith('.wav'))); i++) await wait(250);
const f = join(dl, readdirSync(dl).find((x) => x.endsWith('.wav')) ?? 'none');
const rms = (a, d) => { const o = execFileSync('sh', ['-c', `ffmpeg -v info -ss ${a} -t ${d} -i "${f}" -af astats=measure_perchannel=none -f null - 2>&1`]).toString(); const m = /RMS level dB:\s*(-?[\d.]+|-inf)/.exec(o); return m ? (m[1] === '-inf' ? -200 : +m[1]) : NaN; };
const noise = rms(0.3, 0.6), tone = rms(1.3, 1.2);
check('Noise removal turns the noise down (from about −39 dB to below −50 dB) and keeps the tone', noise < -50 && tone > -19, JSON.stringify([noise, tone]));
// Where the tone starts: the first sample over a quarter of its height after 0.9 s, which is 1 s in the file.
const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-ac', '1', '-f', 'f32le', '-']), x = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4);
let on = -1; for (let i = Math.round(0.9 * 48000); i < x.length; i++) if (Math.abs(x[i]) > 0.06) { on = i / 48000; break; }
check('and the sound stays in time (the tone still starts at 1.000 s, within 3 ms)', Math.abs(on - 1) < 0.003, String(on));

check('no errors', !errs.length, errs.join('\n'));
await b.close();
console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
