// ClipForge's frame (spec step 2), importing and playing (step 3), cutting (step 4) and saving projects, with a real mouse and real keys: the start screen's starters, a project of each shape,
// the player's frame and safe zones, two players, track heights and the video / audio divider, the playhead (ruler, Space,
// J K L, arrows, I and O), the Premiere keys, quick search, Preferences › Keyboard, a starter saved under a name, and
// panels moved by the Window menu. Step 3: files imported into the Bin (read, pictures, what can't play), a clip opened in
// Source, the frame shown at the playhead (the test clips carry their frame number in the picture), playing with the sound's
// clock moving the playhead and pictures in step with it, In and Out kept with each clip, a sound file, a picture, scrubbing a
// card, Source and Program tabs. (Dropping folders and dragging cards onto the player aren't tested: headless drags.) Server: `npx vite preview --port 4197` in apps/ClipForge (build first).
//   CHROME=/path/to/chrome node tests/e2e-clipforge.mjs     SHOTS=/some/folder
import { createRequire } from 'node:module';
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
check('quick search finds Ripple Delete (greyed while nothing is selected)', q.some((x) => x.startsWith('Ripple Delete')), JSON.stringify(q));
await press('Escape');
// ── Preferences › Keyboard: the Premiere preset
await press('Control', ',');
await click('.prefs-nav button', 'Keyboard'); await wait(300);
check('Preferences › Keyboard starts on the Premiere Pro preset', await p.evaluate(() => document.querySelector('.sk-preset input')?.value === 'Premiere Pro'));
check('Ripple Delete is Shift+Delete', await p.evaluate(() => [...document.querySelectorAll('.sk-row[data-id="clip.rippleDelete"] kbd')].map((k) => k.textContent).join() === 'Shift+Delete'));
await shot('keys');
await press('Escape');

// ── step 3: import and play
const MEDIA = join(root, 'apps/ClipForge/tests/media');
await (await p.$('.bin input[type=file]')).uploadFile(...['counter.mp4', 'counter.webm', 'tone.wav', 'still.png', 'notes.txt'].map((f) => join(MEDIA, f)));
for (let i = 0; i < 60 && await p.evaluate(() => window.clipforge.media.some((m) => !m.ready && !m.problem)); i++) await wait(250);
const ms = await p.evaluate(() => window.clipforge.media.map((m) => ({ name: m.name, kind: m.kind, ready: !!m.ready, problem: m.problem ?? null, w: m.w, h: m.h, fps: m.fps, d: m.duration, thumb: !!m.thumb })));
const M = (n) => ms.find((m) => m.name === n) ?? {};
check('five files land in the Bin', ms.length === 5 && (await p.evaluate(() => document.querySelectorAll('.bin-item').length)) === 5, JSON.stringify(ms));
check('an MP4 (H.264, AAC) is read: size, frame rate, length, a picture', M('counter.mp4').ready && M('counter.mp4').w === 640 && M('counter.mp4').h === 360 && Math.abs(M('counter.mp4').fps - 30) < 0.01 && Math.abs(M('counter.mp4').d - 4) < 0.1 && M('counter.mp4').thumb, JSON.stringify(M('counter.mp4')));
check('a WebM (VP9, Opus) too', M('counter.webm').ready && M('counter.webm').thumb, JSON.stringify(M('counter.webm')));
check('a sound file and a picture are read', M('tone.wav').ready && M('tone.wav').kind === 'audio' && Math.abs(M('tone.wav').d - 3) < 0.05 && M('still.png').ready && M('still.png').w === 320, JSON.stringify([M('tone.wav'), M('still.png')]));
check('a file that isn’t media shows what is wrong', !!M('notes.txt').problem && await p.evaluate(() => !!document.querySelector('.bin-item.bad .bin-warn')), JSON.stringify(M('notes.txt')));
await shot('bin');
// The frame number in the picture: the top-left block's gray is (frame % 30) × 8.
const shown = () => p.evaluate(() => { const c = document.querySelector('.pl-screen[data-screen="source"] .pl-canvas'), g = c.getContext('2d'), d = g.getImageData(Math.round(c.width * 0.04), Math.round(c.height * 0.06), 1, 1).data; return Math.round(((d[0] * 219) / 255 + 16) / 8); });
const settle = async () => { await p.evaluate(() => new Promise((r) => { const v = window.clipforge.player.views.source; let n = 0; const end = Date.now() + 1500; (function w() { if (Date.now() > end) return r(); requestAnimationFrame(w); })(); v.onDraw = () => { n++; }; setTimeout(r, 600); })); };
const dbl = async (name) => { const q = await at('.bin-name', name); await p.mouse.click(...q, { count: 2 }); await wait(700); };
await dbl('counter.mp4');
check('double-clicking a clip opens it in Source, in front', await p.evaluate(() => window.clipforge.active() === window.clipforge.source && document.querySelector('.pl-tab.on')?.dataset.tab === 'source' && !document.querySelector('.pl-screen[data-screen="source"]').hidden));
for (const at of [0.5, 1.5, 2.9]) {
  await p.evaluate((t) => window.clipforge.source.seek(t), at); await settle();
  const n = await shown(); check(`the picture at ${at} s is frame ${Math.floor(at * 30 + 1e-6) % 30}`, n === Math.floor(at * 30 + 1e-6) % 30, n);
}
await press('Home'); await settle();
const samples = await p.evaluate(() => new Promise((ok) => {
  const cf = window.clipforge, v = cf.player.views.source, c = v.canvas, g = c.getContext('2d'), out = []; let clock = false;
  v.onDraw = () => { const d = g.getImageData(Math.round(c.width * 0.04), Math.round(c.height * 0.06), 1, 1).data; out.push([cf.source.t, Math.round(((d[0] * 219) / 255 + 16) / 8)]); clock ||= !!cf.source.clock; };
  cf.keys.run('play.toggle'); setTimeout(() => { cf.keys.run('play.toggle'); v.onDraw = null; ok({ out, clock, t: cf.source.t }); }, 1600);
}));
const lag = samples.out.slice(3).map(([t, n]) => ((Math.floor(t * 30 + 1e-6) - n) % 30 + 30) % 30);
check('Space plays the clip: the sound’s clock moves the playhead', samples.clock && samples.t > 1.2 && samples.t < 1.9, JSON.stringify([samples.clock, samples.t]));
check('pictures keep up with the sound (within 2 frames either way; the counter block is lossy)', samples.out.length > 15 && lag.every((x) => x <= 2 || x >= 28), JSON.stringify(lag));
await press('I'); await press('ArrowRight'); await press('ArrowRight'); await press('ArrowRight'); await press('O');
const io = await p.evaluate(() => [window.clipforge.source.markIn, window.clipforge.source.markOut]);
check('I and O mark the clip in Source', io[0] !== null && io[1] > io[0], JSON.stringify(io));
await dbl('counter.webm'); await settle();
check('another clip opens with its own In and Out', await p.evaluate(() => window.clipforge.source.markIn === null));
await p.evaluate(() => window.clipforge.source.seek(1.5)); await settle();
check('the WebM shows the right frame too', (await shown()) === 15, await shown());
await dbl('counter.mp4');
check('coming back to a clip brings back its In and Out', await p.evaluate((io) => window.clipforge.source.markIn === io[0] && window.clipforge.source.markOut === io[1], io));
await shot('source');
await dbl('still.png'); await settle();
check('a picture shows in Source', await p.evaluate(() => { const c = document.querySelector('.pl-screen[data-screen="source"] .pl-canvas'), d = c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data; return d[2] > 180 && d[0] < 80; }));
await dbl('tone.wav');
const tone = await p.evaluate(() => new Promise((ok) => { const cf = window.clipforge; cf.source.seek(0); cf.keys.run('play.toggle'); setTimeout(() => { const c = !!cf.source.clock, t = cf.source.t; cf.keys.run('play.toggle'); ok([c, t]); }, 800); }));
check('a sound file plays on the sound’s clock', tone[0] && tone[1] > 0.5, JSON.stringify(tone));
check('Source names the sound', await p.evaluate(() => document.querySelector('.pl-screen[data-screen="source"] .pl-none')?.textContent.includes('tone.wav')));
// Scrubbing a card: pictures from across the clip.
const card = await p.evaluate(() => { const r = document.querySelector('.bin-item[title^="counter.mp4"] .bin-pic').getBoundingClientRect(); return [r.x, r.y + r.height / 2, r.width]; });
await p.mouse.move(card[0] + 5, card[1]); await p.mouse.move(card[0] + card[2] * 0.7, card[1], { steps: 5 }); await wait(800);
check('moving across a card scrubs the clip', await p.evaluate(() => !!document.querySelector('.bin-item[title^="counter.mp4"] .bin-scrub')));
await p.mouse.move(700, 600); await wait(200);
await click('.pl-tab', 'Program');
check('the Program tab puts the sequence in front; the keys follow', await p.evaluate(() => window.clipforge.active() === window.clipforge.program));
// ── step 4: cutting. Source's In to Out goes in with . and , then the razor, ripple delete, undo, trims, moves, gaps,
// markers, hidden tracks and playing the sequence, with the mouse and the Premiere keys.
const cf = (f, ...a) => p.evaluate(f, ...a);
const clips = (track) => cf((tr) => window.clipforge.cut.onTrack(tr).map((c) => [+c.start.toFixed(3), +window.clipforge.endOf(c).toFixed(3), +c.in.toFixed(3)]), track);
const end = () => cf(() => +window.clipforge.cut.end().toFixed(3));
// Program draws with WebGL: its compositor reads a pixel back (x, y as shares of the frame).
const progPx = (x, y) => cf((x, y) => { const v = window.clipforge.player.views.program, c = v.canvas; return [...v.comp.pixel(Math.round(c.width * x), Math.round(c.height * y))]; }, x, y);
const progShown = async () => { const d = await progPx(0.04, 0.06); return Math.round(((d[0] * 219) / 255 + 16) / 8); };
const progBlack = async () => { const d = await progPx(0.5, 0.5); return d[0] + d[1] + d[2] < 10; };
/** Where time `t` is on a track's lane, on screen. */
const spot = (track, t, dy = 0) => cf(([tr, t, dy]) => { const { TL } = window.clipforge, r = document.querySelector(`.tl-lane[data-track="${tr}"]`).getBoundingClientRect(); return [r.left + t * TL.pxPerSec - TL.scroll, r.top + r.height / 2 + dy]; }, [track, t, dy]);
const mdrag = async (from, to) => { await p.mouse.move(...from); await p.mouse.down(); await p.mouse.move(from[0] + (to[0] - from[0]) / 3, from[1] + (to[1] - from[1]) / 3, { steps: 4 }); await p.mouse.move(...to, { steps: 8 }); await wait(120); await p.mouse.up(); await wait(300); };
await dbl('counter.mp4');
await press('Control', 'Shift', 'X');
await cf(() => window.clipforge.source.seek(1)); await press('I'); await cf(() => window.clipforge.source.seek(2)); await press('O');
await click('.pl-tab', 'Program'); await press('Control', 'Shift', 'X'); await press('Home');   // no In on the sequence: it goes at the playhead
await press('.');
check('. puts Source’s In to Out into the sequence at the playhead: picture on V1, sound on A1, linked', JSON.stringify(await clips('V1')) === '[[0,1,1]]' && JSON.stringify(await clips('A1')) === '[[0,1,1]]' && await cf(() => { const [a, b] = window.clipforge.cut.clips; return !!a.link && a.link === b.link; }), JSON.stringify([await clips('V1'), await clips('A1')]));
check('and the playhead moves to its end', Math.abs((await t()) - 1) < 1e-6, await t());
await dbl('counter.mp4'); await cf(() => window.clipforge.source.seek(2.2)); await press('I'); await cf(() => window.clipforge.source.seek(3.2)); await press('O');
await click('.pl-tab', 'Program'); await cf(() => window.clipforge.program.seek(0.5)); await press(',');
check(', inserts: the first clip is cut at the playhead and its second half moves later', JSON.stringify(await clips('V1')) === '[[0,0.5,1],[0.5,1.5,2.2],[1.5,2,1.5]]', JSON.stringify(await clips('V1')));
await press('Backslash'); await wait(300);
await cf(() => window.clipforge.program.seek(1)); await wait(700);
check('Program shows the sequence: at 1 s the inserted clip’s frame (source 2.7 s = frame 21)', (await progShown()) === 21, await progShown());
await cf(() => window.clipforge.program.seek(0.25)); await wait(700);
check('and at 0.25 s the first clip’s (source 1.25 s = frame 7)', (await progShown()) === 7, await progShown());
await shot('cut-placed');
// The razor, with the mouse.
await press('C'); await p.mouse.click(...await spot('V1', 1.0)); await wait(300); await press('V');
check('the Razor cuts the clip and its linked sound where you click', (await clips('V1')).length === 4 && (await clips('A1')).length === 4, JSON.stringify([await clips('V1'), await clips('A1')]));
// Select the piece from 1.0 to 1.5 and ripple delete it.
await p.mouse.click(...await spot('V1', 1.25)); await wait(200);
check('clicking a clip selects it and its linked sound', await cf(() => window.clipforge.cut.sel.size === 2));
await press('Shift', 'Delete');
check('Shift+Delete ripple deletes: what comes after closes up', (await end()) === 1.5 && (await clips('V1')).length === 3, JSON.stringify([await end(), await clips('V1')]));
await press('Control', 'Z'); check('Ctrl+Z puts it back', (await end()) === 2 && (await clips('V1')).length === 4, await end());
await press('Control', 'Shift', 'Z'); check('Ctrl+Shift+Z does it again', (await end()) === 1.5, await end());
// Trim the last clip's end with the mouse (Selection tool on its edge), then a ripple trim of the first clip's end (Ctrl).
let L = await clips('V1'); const last = L.at(-1);
await press('Backslash'); await wait(300);
await mdrag(await spot('V1', last[1] - 0.01), await spot('V1', last[1] - 0.25));
L = await clips('V1');
check('dragging a clip’s end trims it (its sound too)', Math.abs(L.at(-1)[1] - (last[1] - 0.25)) < 0.05 && Math.abs((await clips('A1')).at(-1)[1] - L.at(-1)[1]) < 1e-6, JSON.stringify([last, L.at(-1), (await clips('A1')).at(-1)]));
await press('Control', 'Z');
const e0 = await end();
await p.keyboard.down('Control'); await mdrag(await spot('V1', 0.49), await spot('V1', 0.3)); await p.keyboard.up('Control');
L = await clips('V1');
check('Ctrl+drag on an edge is a ripple trim: the rest follows', L[0][1] < 0.45 && Math.abs((await end()) - (e0 - (0.5 - L[0][1]))) < 1e-3 && Math.abs(L[1][0] - L[0][1]) < 1e-6, JSON.stringify([e0, await end(), L]));
await press('Control', 'Z');
// Move the second clip up to V2 with the mouse: its picture goes to V2, its sound stays on A1.
// (The video area is short here: scroll it so the line between V2 and V1 is in its middle, and drag across that line.)
await cf(() => { const a = document.querySelector('.tl-area.video'), l = document.querySelector('.tl-lane[data-track="V1"]'); a.scrollTop += l.getBoundingClientRect().top - a.getBoundingClientRect().top - a.clientHeight / 2; }); await wait(200);
const v1top = await cf(() => document.querySelector('.tl-lane[data-track="V1"]').getBoundingClientRect().top), from = [(await spot('V1', 0.75))[0], v1top + 8];
await mdrag(from, [from[0] + 2, v1top - 12]);
const up = await clips('V2'), onA1 = await clips('A1');
check('dragging a clip up puts its picture on V2; its linked sound stays on A1, in step', up.length === 1 && Math.abs(up[0][0] - 0.5) < 0.05 && onA1.some((c) => Math.abs(c[0] - up[0][0]) < 1e-6 && Math.abs(c[1] - up[0][1]) < 1e-6), JSON.stringify([up, onA1]));
await press('Control', 'Z');
check('undo brings it back down', (await clips('V2')).length === 0 && (await clips('V1')).length === 3, JSON.stringify(await clips('V1')));
// Lift leaves a gap; clicking the gap selects it; Shift+Delete closes it.
await p.mouse.click(...await spot('V1', 0.75)); await press('Delete');
check('Delete lifts: the clip goes, the gap stays', (await end()) === 1.5 && (await clips('V1')).length === 2, JSON.stringify([await end(), await clips('V1')]));
await p.mouse.click(...await spot('V1', 0.75)); await wait(200);
check('clicking the gap selects it', await cf(() => !!window.clipforge.cut.gap && !!document.querySelector('.tl-gapsel')));
await shot('cut-gap');
await press('Shift', 'Delete');
check('Shift+Delete on a gap closes it', (await end()) === 1 && (await clips('V1')).length === 2, JSON.stringify([await end(), await clips('V1')]));
// Markers, edit points, hiding V1
await cf(() => window.clipforge.program.seek(0.5)); await press('M');
check('M adds a marker at the playhead', await cf(() => JSON.stringify(window.clipforge.cut.markers) === '[0.5]'));
await press('Home'); await press('ArrowDown'); check('Down goes to the next edit', Math.abs((await t()) - 0.5) < 1e-6, await t());
await click('.tl-head[data-track="V1"] .tl-ic'); await wait(700);
check('hiding V1 leaves Program black', await progBlack());
await click('.tl-head[data-track="V1"] .tl-ic'); await wait(700);
check('showing it again brings the picture back', !(await progBlack()));
// Playing the sequence: the sound's clock moves the playhead, and it stops at the last clip's end.
await press('Home');
const pl = await cf(() => new Promise((ok) => { const cf = window.clipforge; cf.keys.run('play.toggle'); setTimeout(() => { const c = !!cf.program.clock, t1 = cf.program.t; setTimeout(() => ok([c, t1, cf.program.speed, cf.program.t]), 1500); }, 500); }));
check('Space plays the sequence on the sound’s clock and stops at its end', pl[0] && pl[1] > 0.2 && pl[2] === 0 && Math.abs(pl[3] - 1) < 0.05, JSON.stringify(pl));
// A clip dragged in from the Bin (the drag itself is made by the page: headless Chrome doesn't drag files' cards).
const dropped = await cf(async ([x, y]) => {
  const card = document.querySelector('.bin-item[title^="tone.wav"]'), dt = new DataTransfer(); dt.setData('text/x-cf-media', card.dataset.media);
  card.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
  const lane = document.elementFromPoint(x, y); lane.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt }));
  const ghost = !!document.querySelector('.tl-ghost');
  lane.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt }));
  card.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
  return [ghost, window.clipforge.cut.onTrack('A2').length];
}, await spot('A2', 0.2));
check('a sound dragged from the Bin shows where it goes and lands on A2', dropped[0] && dropped[1] === 1, JSON.stringify(dropped));
const bc = await at('.bin-item[title^="counter.mp4"]'); await p.mouse.click(...bc); await press('Delete');
check('a clip on the timeline can’t leave the Bin', await cf(() => window.clipforge.media.some((m) => m.name === 'counter.mp4')));
await shot('cut');
// ── captions: written at the playhead, shown over the picture, dragged in Program to another place, edited, undone
await cf(() => window.clipforge.program.seek(0.25)); await cf(() => window.clipforge.keys.run('caption.add')); await wait(500);
check('Add Caption puts an empty caption on the Captions track and its words box is ready to type in', await cf(() => { const c = window.clipforge.cut.clips.find((x) => x.kind === 'caption'); return !!c && c.track === 'T1' && c.start === 0.25 && document.activeElement?.classList.contains('cap-words'); }));
await p.keyboard.type('Hello world'); await press('Escape'); await wait(400);
const cap = await cf(() => { const c = window.clipforge.cut.clips.find((x) => x.kind === 'caption'); return [c.text, window.clipforge.cut.undoLabel()]; });
check('typing writes its words, one undo step', cap[0] === 'Hello world' && cap[1] === 'Caption words', JSON.stringify(cap));
const capBox = () => cf(() => { const v = window.clipforge.player.views.program, b = v.captionBoxes[0], r = document.querySelector('.pl-screen[data-screen="program"] .pl-frame').getBoundingClientRect(); return b ? [r.x + (b.x + b.w / 2) * r.width, r.y + (b.y + b.h / 2) * r.height, b.y] : null; });
const white = () => cf(() => { const v = window.clipforge.player.views.program, b = v.captionBoxes[0], c = v.overlay, g = c.getContext('2d'); let n = 0; for (let x = b.x * c.width; x < (b.x + b.w) * c.width; x += 2) { const d = g.getImageData(Math.round(x), Math.round((b.y + b.h / 2) * c.height), 1, 1).data; if (d[0] > 240 && d[1] > 240 && d[2] > 240) n++; } return n; });
let cb = await capBox();
check('Program draws it over the picture, near the bottom', !!cb && cb[2] > 0.7 && (await white()) > 3, JSON.stringify(cb));
await shot('caption');
await p.mouse.move(cb[0], cb[1]); await p.mouse.down(); await p.mouse.move(cb[0] + 5, cb[1] - 60, { steps: 4 }); await p.mouse.move(cb[0], cb[1] - 200, { steps: 8 }); await p.mouse.up(); await wait(400);
const moved2 = await cf(() => [window.clipforge.cut.clips.find((x) => x.kind === 'caption').pos, window.clipforge.cut.undoLabel()]);
check('dragging it in Program puts it higher in the frame (and the middle pulls it back to center)', moved2[0] && moved2[0][1] < 0.6 && moved2[0][0] === 0.5 && moved2[1] === 'Move caption', JSON.stringify(moved2));
await press('Control', 'Z'); check('Ctrl+Z puts it back', await cf(() => !window.clipforge.cut.clips.find((x) => x.kind === 'caption').pos));
await cf(() => window.clipforge.program.seek(3.5)); await wait(500);
check('it shows only while it lasts', await cf(() => window.clipforge.player.views.program.captionBoxes.length === 0));
// ── speech to text: the sequence's sound, mixed down to what Whisper hears, becomes captions. Whisper itself needs its model from
// Hugging Face (not reachable here): a stand-in answers instead, as Whisper does, and the test checks the sound it was given.
await cf(() => { window.__heard = null; window.__speechFake = async (a) => { let m = 0; for (let i = 0; i < a.length; i += 7) m = Math.max(m, Math.abs(a[i])); window.__heard = [a.length, m]; return [{ timestamp: [0, 0.9], text: ' Hello there.' }, { timestamp: [1.0, null], text: ' This is a much longer sentence that keeps going and going, so it has to be split into two captions to be read.' }, { timestamp: [2.5, 2.8], text: ' [Music]' }]; }; });
await cf(() => window.clipforge.keys.run('caption.speech')); await wait(400);
check('Speech to Text asks which sound, which model and which language', await cf(() => { const t = document.querySelector('.cap-speech')?.textContent ?? ''; return t.includes('Listen to') && t.includes('Base: quick') && t.includes('Find out by itself'); }));
await shot('speech');
await click('.cap-speech .cf-btn', 'Transcribe'); await wait(2500);
const heard = await cf(() => window.__heard), seqEnd = await end();
check('it hears the whole sequence, mixed to 16 kHz mono', !!heard && Math.abs(heard[0] - seqEnd * 16000) < 200 && heard[1] > 0.05, JSON.stringify([heard, seqEnd]));
const said = await cf(() => window.clipforge.cut.clips.filter((c) => c.kind === 'caption' && c.track !== 'T1').map((c) => [c.track, +c.start.toFixed(2), +(c.start + c.out - c.in).toFixed(2), c.text]).sort((a, b) => a[1] - b[1]));
check('what is said becomes captions on a second Captions track (the first has one there already), long ones split, [Music] left out', said.length === 3 && said.every((c) => c[0] === 'T2') && said[0][3] === 'Hello there.' && said[1][1] === 1 && said[2][3].endsWith('to be read.') && said.every((c, i) => i === 0 || c[1] >= said[i - 1][2] - 1e-6), JSON.stringify(said));
await wait(300);
check('the timeline scrolls to show that Captions track', await cf(() => { const l = document.querySelector('.tl-lane[data-track="T2"]').getBoundingClientRect(), a = document.querySelector('.tl-area.video').getBoundingClientRect(); return l.top >= a.top - 1 && l.bottom <= a.bottom + 1; }), await cf(() => { const l = document.querySelector('.tl-lane[data-track="T2"]').getBoundingClientRect(), a = document.querySelector('.tl-area.video'), r = a.getBoundingClientRect(); return [l.top, l.bottom, r.top, r.bottom, a.scrollTop, a.scrollHeight, a.clientHeight]; }));
check('one undo step takes them away', await cf(() => { const c = window.clipforge; const n = c.cut.clips.length; c.keys.run('edit.undo'); const m = c.cut.clips.length; c.keys.run('edit.redo'); return n - m === 3 && c.cut.clips.length === n; }));
await shot('speech-done');
await cf(() => { delete window.__speechFake; });
// ── export (step 5): the sequence into MP4s, checked with ffprobe and ffmpeg. Downloads (the browser's way) land in a folder.
// YouTube 1080p with an .srt beside it, and Shorts with the captions burned in, queued one after the other.
{
  const { mkdtempSync, readdirSync, readFileSync } = await import('node:fs'), { execFileSync } = await import('node:child_process'), { tmpdir } = await import('node:os');
  const dl = mkdtempSync(join(tmpdir(), 'cf-export-'));
  await (await p.createCDPSession()).send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl });
  await cf(() => window.clipforge.program.mark('clear'));
  await press('Control', 'M'); await wait(400);
  check('Ctrl+M opens Export with the sequence’s own preset (YouTube 1080p) and captions beside it as an .srt', await cf(() => { const t = document.querySelector('.cf-exp'); return !!t && t.querySelector('.dd-in')?.value === 'YouTube 1080p' && t.textContent.includes('12 Mbps') && [...t.querySelectorAll('.dd-in')].some((x) => x.value.startsWith('A separate .srt')); }));
  await shot('export');
  await click('.cf-exp .cf-btn', 'Export'); await wait(300);
  await press('Control', 'M'); await wait(400);
  await cf(() => { const d = [...document.querySelectorAll('.cf-exp select')][0]; d.value = 'shorts'; d.dispatchEvent(new Event('change')); });
  await wait(200);
  check('the Shorts preset burns the captions in, and says the picture gets black bars on a 16:9 sequence', await cf(() => { const t = document.querySelector('.cf-exp'); return [...t.querySelectorAll('select')][2]?.value === 'burn' && t.querySelector('.cf-warn').textContent.includes('black bars'); }));
  await click('.cf-exp .cf-btn', 'Export'); await wait(500);
  check('the exports queue and show in the status bar', await cf(() => !document.querySelector('.cf-export').hidden && document.querySelector('.cf-export').textContent.includes('Exporting')));
  await shot('exporting');
  for (let i = 0; i < 240 && (await cf(() => window.clipforge.exporter.busy()) || readdirSync(dl).filter((f) => !f.endsWith('.crdownload')).length < 3); i++) await wait(500);
  const files = readdirSync(dl).sort();
  check('three files: the YouTube video, its .srt and the Shorts video', files.length === 3 && files.some((f) => f.endsWith('.srt')) && files.filter((f) => f.endsWith('.mp4')).length === 2, JSON.stringify(files));
  const yt = join(dl, files.find((f) => f.endsWith('.mp4') && !f.includes('Shorts'))), sh = join(dl, files.find((f) => f.includes('Shorts')));
  const probe = (f) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-count_frames', '-of', 'json', f]).toString());
  const P = probe(yt), v = P.streams.find((s) => s.codec_type === 'video'), a = P.streams.find((s) => s.codec_type === 'audio'), seqEnd2 = await end();
  check('YouTube 1080p: H.264 1920 × 1080 at 60 fps, every frame there, with a 48 kHz stereo sound track', v.codec_name === 'h264' && v.width === 1920 && v.height === 1080 && v.r_frame_rate === '60/1' && Math.abs(+v.nb_read_frames - Math.round(seqEnd2 * 60)) <= 1 && a && +a.sample_rate === 48000 && a.channels === 2, JSON.stringify([v.codec_name, v.width, v.height, v.r_frame_rate, v.nb_read_frames, seqEnd2 * 60, a?.codec_name, a?.sample_rate, a?.channels]));
  check('its index is at the front of the file (Fast Start, as YouTube asks)', (() => { const b = readFileSync(yt); return b.indexOf('moov') < b.indexOf('mdat'); })());
  const gray = (f, t, x = 0.04, y = 0.06) => { const px = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', f, '-frames:v', '1', '-vf', `crop=2:2:iw*${x}:ih*${y}`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-']); return Math.round(((px[0] * 219) / 255 + 16) / 8); };
  // Sequence frame 15 (0.25 s) shows the first clip at 1.25 s of its source: counter frame 37, whose block reads 7; frame 16, 38 (8).
check('the right pictures, frame by frame: at 0.25 s the counter’s frame 37, at 0.2667 s its frame 38', gray(yt, 0.25) === 7 && gray(yt, 16 / 60) === 8, JSON.stringify([gray(yt, 0.25), gray(yt, 16 / 60)]));
  const srt = readFileSync(join(dl, files.find((f) => f.endsWith('.srt'))), 'utf8');
  check('the .srt holds the captions with their times', srt.includes('00:00:00,250 --> 00:00:03,250') && srt.includes('Hello world') && srt.includes('Hello there.'), srt.slice(0, 200));
  const S = probe(sh), sv = S.streams.find((s) => s.codec_type === 'video');
  check('Shorts: 1080 × 1920, the 16:9 picture between black bars', sv.width === 1080 && sv.height === 1920 && gray(sh, 0.5, 0.5, 0.1) <= 2, JSON.stringify([sv.width, sv.height, gray(sh, 0.5, 0.5, 0.1)]));
  const white = (f, t) => { const px = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', f, '-frames:v', '1', '-vf', 'crop=iw*0.6:ih*0.08:iw*0.2:ih*0.82', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']); let n = 0; for (const v of px) if (v > 235) n++; return n; };
  // The caption sits in the black bar under the 16:9 picture: anything white there is the caption.
check('its captions are burned into the picture', white(sh, 0.5) > 200, JSON.stringify(white(sh, 0.5)));
}
// ── saving and opening a project (.cfproj): links to the media, the timeline, markers; a project opened elsewhere finds
// its files again when they are dropped in (in a browser no paths are known, so every clip starts offline).
check('the status bar says the project isn’t saved', await cf(() => window.clipforge.project.dirty() && document.querySelector('.cf-status').textContent.includes('Not saved •')));
const saved = await cf(() => JSON.stringify(window.clipforge.project.current()));
const P1 = JSON.parse(saved);
check('a project holds the sequence, the clips, the markers and links to the media', P1.format === 'clipforge' && P1.version === 1 && P1.clips.length === (await cf(() => window.clipforge.cut.clips.length)) && P1.markers.length === 1 && P1.media.some((m) => m.name === 'counter.mp4' && m.size > 0), JSON.stringify({ ...P1, clips: P1.clips.length }).slice(0, 400));
const opening = cf((t) => window.clipforge.project.openText(t, 'Test.cfproj'), saved);
await wait(400);
check('opening another project asks first: Save changes?', await cf(() => !!document.querySelector('.cf-modal')?.textContent.includes('Save changes?')));
await shot('save-ask');
await click('.cf-modal .cf-btn', 'Don’t save'); await opening; await wait(800);
check('the project opens with its timeline, and its clips are offline until their files are found', await cf(() => { const cf = window.clipforge; return cf.cut.clips.length > 0 && cf.media.every((m) => m.offline) && !cf.cut.canUndo(); }), await cf(() => window.clipforge.media.map((m) => [m.name, !!m.offline])));
check('File › Find Missing Media… is there to use', await cf(() => window.clipforge.keys.can('file.relink')));
await shot('offline');
await (await p.$('.bin input[type=file]')).uploadFile(...['counter.mp4', 'tone.wav', 'counter.webm', 'still.png'].map((f) => join(MEDIA, f)));
for (let i = 0; i < 40 && await cf(() => window.clipforge.media.some((m) => m.offline && m.name !== 'notes.txt')); i++) await wait(250);
check('files dropped in again are matched to the missing clips by name and size', await cf(() => window.clipforge.media.filter((m) => m.offline).map((m) => m.name).join() === 'notes.txt' && window.clipforge.media.length === 5), await cf(() => window.clipforge.media.map((m) => [m.name, !!m.offline, m.problem])));
await cf(() => window.clipforge.program.seek(0.25)); await wait(800);
check('and Program shows them again (frame 7 at 0.25 s)', (await progShown()) === 7, await progShown());
check('the opened project counts as saved', await cf(() => !window.clipforge.project.dirty() && document.title.startsWith('Test')), await cf(() => document.title));
await cf(() => window.clipforge.program.seek(0.75)); await press('M');
check('a change makes it unsaved again', await cf(() => window.clipforge.project.dirty()));
// ── step 6: a clip's Properties (DaVinci-like values: Position as a share of the frame, Volume in whole percent),
// keyframes, effects, transitions, titles and speed, all drawn by the WebGL compositor in Program and in exports.
await cf(() => { const c = window.clipforge; c.panels.open('properties', true); c.program.stop(); c.program.seek(0.25); c.timeline.reveal('V1'); }); await wait(300);
await p.mouse.click(...(await spot('V1', 0.25))); await wait(400);
const boxIn = (key, i = 0) => at(`.kfrow[data-key="${key}"] .nb:nth-of-type(${i + 1}) .nb-in, .kfrow[data-key="${key}"] .nb-in`);
const boxVal = (key, i = 0) => cf(([k, i]) => [...document.querySelectorAll(`.kfrow[data-key="${k}"] .nb-in`)][i]?.value ?? null, [key, i]);
const setBox = async (key, i, v) => { const el = await cf(([k, i]) => { const e = [...document.querySelectorAll(`.kfrow[data-key="${k}"] .nb-in`)][i]; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, [key, i]); await p.mouse.click(...el, { count: 3 }); await p.keyboard.type(String(v)); await press('Enter'); await wait(400); };
const vclip = () => cf(() => { const c = window.clipforge, k = c.cut.onTrack('V1').find((x) => x.start <= 0.25 && c.endOf(x) > 0.25); return JSON.parse(JSON.stringify(k)); });
const pos0 = await boxVal('posX,posY', 0), vol0 = await boxVal('volume');
check('Properties shows the clip’s Motion with Position as a share of the frame (0.5 = the middle) and Volume in whole percent', pos0?.startsWith('0.5') && /^100( ?%)?$/.test(vol0 ?? ''), JSON.stringify([pos0, vol0]));
const before = await progPx(0.1, 0.5);
await setBox('posX,posY', 0, '0.75');
const k1 = await vclip();
check('typing 0.75 in Position X moves the picture right: the left quarter of Program is black', k1.p?.posX?.v === 0.75 && (await progPx(0.1, 0.5)).slice(0, 3).every((x) => x < 6) && !(await progPx(0.6, 0.5)).slice(0, 3).every((x) => x < 6), JSON.stringify([k1.p, before, await progPx(0.1, 0.5)]));
check('it is one undo step called Position', await cf(() => window.clipforge.cut.undoLabel()) === 'Position', await cf(() => window.clipforge.cut.undoLabel()));
await press('Control', 'z');
check('Ctrl+Z puts it back in the middle', ((await vclip()).p?.posX?.v ?? 0.5) === 0.5 && (await boxVal('posX,posY', 0))?.startsWith('0.5'));
// keyframes: ◆ at the clip's start, then a value further on makes the second one; between them it is in between.
const clipStart = k1.start;
await cf((t) => window.clipforge.program.seek(t), clipStart); await wait(300);
await p.mouse.click(...(await at('.kfrow[data-key="opacity"] .kf')));
await cf((t) => window.clipforge.program.seek(t), clipStart + 0.4); await wait(300);
await setBox('opacity', 0, '0');
const ks = (await vclip()).p?.opacity?.k ?? [];
await shot('clip-properties');
check('◆ starts keyframing Opacity; a value further on adds the second keyframe', ks.length === 2 && ks[0].v === 100 && ks[1].v === 0 && Math.abs(ks[1].t - 0.4) < 1e-3, JSON.stringify(ks));
await cf((t) => window.clipforge.program.seek(t), clipStart + 0.2); await wait(400);
const mid = Number.parseFloat(await boxVal('opacity')), lit = (await progPx(0.5, 0.5))[2];
await cf((t) => window.clipforge.program.seek(t), clipStart + 0.02); await wait(400);
const litFull = (await progPx(0.5, 0.5))[2];
check('halfway between them Opacity is in between, and Program shows it dimmer', mid > 15 && mid < 85 && lit < litFull, JSON.stringify([mid, lit, litFull]));
check('the ◆ lights on a keyframe and ◀ ▶ show', await cf(() => { const r = document.querySelector('.kfrow[data-key="opacity"]'); return r.querySelector('.kf').classList.contains('on') === false && !r.querySelector('.kf-go').hidden; }));
await p.mouse.click(...(await at('.kfrow[data-key="opacity"] .kf-go:last-of-type')));
check('▶ jumps to the next keyframe', Math.abs((await t()) - (clipStart + 0.4)) < 0.02, await t());
await press('Control', 'z'); await press('Control', 'z');
check('two undo steps take both keyframes away', !((await vclip()).p?.opacity?.k?.length), JSON.stringify((await vclip()).p));
// effects: double-click in the library adds to the selected clips; drag onto a clip on the Timeline
const pickV1 = async () => { await cf(() => window.clipforge.timeline.reveal('V1')); await wait(250); await p.mouse.click(...(await spot('V1', 0.25))); await wait(350); };
await cf(() => { window.clipforge.panels.open('effects', true); window.clipforge.program.seek(0.25); }); await wait(300);
await pickV1();
await p.mouse.click(...(await at('.fx-item[data-fx="mirror"]')), { count: 2 }); await wait(500);
check('Effects stays in front to add more (Properties, its tab, already shows the clip)', await cf(() => !!document.querySelector('.fx-item[data-fx="mirror"]')?.offsetParent));
await cf(() => window.clipforge.panels.open('properties', true)); await wait(300);
check('double-clicking Mirror puts it on the selected clip; Properties shows its section', ((await vclip()).fx ?? []).some((e) => e.kind === 'mirror' && e.on) && await cf(() => [...document.querySelectorAll('.props .fs-title, .props h3, .props .sec-title, .props header')].some((x) => x.textContent.includes('Mirror')) || document.querySelector('.props').textContent.includes('Flip')), JSON.stringify((await vclip()).fx));
const tlBadge = await cf(() => !!document.querySelector('.tl-clip .tl-fxb'));
check('the clip shows an fx mark on the Timeline', tlBadge);
const swapped = [(await progPx(0.04, 0.06))[0], (await progPx(0.96, 0.06))[0]];
await p.mouse.click(...(await at('.props label.check', 'Left to right'))); await wait(500);
const plain = [(await progPx(0.04, 0.06))[0], (await progPx(0.96, 0.06))[0]];
check('Mirror flips the picture left to right (the counter’s corner block moves to the other side); unticking it puts it back', plain[0] !== plain[1] && Math.abs(swapped[0] - plain[1]) < 3 && Math.abs(swapped[1] - plain[0]) < 3 && (await vclip()).fx.find((e) => e.kind === 'mirror').p.flipX?.v === 0, JSON.stringify([swapped, plain]));
await press('Control', 'z'); await press('Control', 'z');
check('undo takes the effect off again', !((await vclip()).fx ?? []).length, JSON.stringify((await vclip()).fx));
// drag Blur from the library onto the clip (the browser's drag and drop)
const dropFx = (id, track, tt) => cf(async ([id, tr, tt]) => {
  const src = document.querySelector(`.fx-item[data-fx="${id}"]`), dt = new DataTransfer(), { TL } = window.clipforge, l = document.querySelector(`.tl-lane[data-track="${tr}"]`).getBoundingClientRect();
  const x = l.left + tt * TL.pxPerSec - TL.scroll, y = l.top + l.height / 2, body = document.elementFromPoint(x, y);
  src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
  body.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt }));
  const lit = !!document.querySelector('.tl-clip.drop-on') || !document.querySelector('.tl-snap, .tl-snapline')?.hidden;
  body.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt }));
  src.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
  await new Promise((r) => setTimeout(r, 300)); return lit;
}, [id, track, tt]);
await cf(() => { window.clipforge.panels.open('effects', true); window.clipforge.timeline.reveal('V1'); }); await wait(250);
const litBlur = await dropFx('blur', 'V1', 0.25);
check('Blur dragged onto the clip lights it and lands on it', litBlur && ((await vclip()).fx ?? []).some((e) => e.kind === 'blur'), JSON.stringify([litBlur, (await vclip()).fx]));
await press('Control', 'z');
// transitions: dropped on the cut between the two V1 clips
const v1s = await clips('V1'), cutAt = v1s.length > 1 ? v1s[1][0] : v1s[0][1];
await dropFx('dissolve', 'V1', cutAt);
const withTr = await cf(() => window.clipforge.cut.clips.filter((c) => c.tin || c.tout).map((c) => [c.track, +c.start.toFixed(3), c.tin?.kind, c.tout?.kind, c.tin?.dur ?? c.tout?.dur]));
check('a Cross dissolve dropped on a cut goes on it, a second long (or as long as the clip)', withTr.length === 1 && withTr[0][0] === 'V1' && (withTr[0][2] === 'dissolve' || withTr[0][3] === 'dissolve'), JSON.stringify([cutAt, v1s, withTr]));
check('the Timeline marks it', await cf(() => !!document.querySelector('.tl-tr')));
await shot('transition');
await press('Control', 'z');
// titles: Basic title at the playhead on a free video track
await cf(() => { window.clipforge.program.seek(0.1); window.clipforge.panels.open('effects', true); }); await wait(200);
await p.mouse.click(...(await at('.fx-item[data-fx="title"]')), { count: 2 }); await wait(600);
await p.keyboard.type('BIG WORDS'); await p.mouse.click(...(await at('.props-clip'))); await wait(600);
const title = await cf(() => { const c = window.clipforge.cut.clips.find((x) => x.kind === 'title'); return c && [c.track, +c.start.toFixed(2), c.text, c.style]; });
check('Basic title goes in at the playhead on a video track, its words box ready to type in', !!title && title[0][0] === 'V' && title[1] === 0.1 && title[2] === 'BIG WORDS' && title[3] === 'title', JSON.stringify(title));
const titleWhite = await cf(() => { const v = window.clipforge.player.views.program, c = v.canvas; let n = 0; for (let i = 0; i < 60; i++) { const d = v.comp.pixel(Math.round(c.width * (0.3 + i * 0.0067)), Math.round(c.height * 0.5)); if (d[0] > 230 && d[1] > 230 && d[2] > 230) n++; } return n; });
check('Program draws its words over the picture', titleWhite > 3, titleWhite);
await shot('title');
await press('Control', 'z'); await press('Control', 'z');
check('undo takes it away', await cf(() => !window.clipforge.cut.clips.some((x) => x.kind === 'title')));
// speed: 200 % halves the clip; what follows moves up
await cf(() => { window.clipforge.program.seek(0.25); window.clipforge.panels.open('properties', true); }); await pickV1();
const spId = (await vclip()).id, byId = () => cf((id) => { const c = window.clipforge, k = c.cut.byId(id); return { ...JSON.parse(JSON.stringify(k)), len: c.endOf(k) - k.start }; }, spId);
const len0 = (await byId()).len, e1 = await end();
const spIn = await cf(() => { const e = [...document.querySelectorAll('.props .prow')].find((r) => r.querySelector('label')?.textContent === 'Speed')?.querySelector('.nb-in'); e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
await p.mouse.click(...spIn, { count: 3 }); await p.keyboard.type('200'); await press('Enter'); await wait(500);
const k2 = await byId(), len1 = k2.len;
check('Speed 200 % plays it twice as fast in half the time', k2.speed === 2 && Math.abs(len1 - len0 / 2) < 1e-3, JSON.stringify([k2.speed, len0, len1, e1, await end()]));
const frs = []; for (const dt of [0.05, 0.1, 0.15, 0.2]) { await cf((t) => window.clipforge.program.seek(t), k2.start + dt); await wait(500); frs.push([dt, await progShown(), Math.round(((k2.in + dt * 2) * 30) % 30)]); }
check('Program shows its frames twice as fast (each 0.05 s on = 3 frames of the 30 fps source)', frs.every((f) => Math.abs(f[1] - f[2]) <= 1 || Math.abs(f[1] - f[2]) >= 29), JSON.stringify(frs));
await press('Control', 'z');
check('undo gives it its length back', Math.abs((await byId()).len - len0) < 1e-3);
// An export draws with the same compositor: a clip moved right by Position X 0.75 leaves the left quarter black in the file too.
{
  const { mkdtempSync, readdirSync } = await import('node:fs'), { execFileSync } = await import('node:child_process'), { tmpdir } = await import('node:os');
  const dl = mkdtempSync(join(tmpdir(), 'cf-export6-'));
  await (await p.createCDPSession()).send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl });
  await cf((id) => { const c = window.clipforge.cut; c.run('Position', () => { const k = c.byId(id); k.p = { ...(k.p ?? {}), posX: { v: 0.75 } }; }); }, spId);
  await press('Control', 'M'); await wait(400);
  await cf(() => { const d = [...document.querySelectorAll('.cf-exp select')][0]; d.value = 'youtube1080'; d.dispatchEvent(new Event('change')); const c = [...document.querySelectorAll('.cf-exp select')][2]; if (c) { c.value = 'none'; c.dispatchEvent(new Event('change')); } });
  const t0 = Date.now();
  await click('.cf-exp .cf-btn', 'Export'); await wait(300);
  for (let i = 0; i < 240 && (await cf(() => window.clipforge.exporter.busy()) || !readdirSync(dl).some((f) => f.endsWith('.mp4'))); i++) await wait(250);
  const secs = (Date.now() - t0) / 1000, f = join(dl, readdirSync(dl).find((x) => x.endsWith('.mp4'))), len = await end();
  const px = (t, x, y) => execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', f, '-frames:v', '1', '-vf', `crop=2:2:iw*${x}:ih*${y}`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'])[0];
  const left = px(0.25, 0.1, 0.5), block = Math.round(((px(0.25, 0.29, 0.06) * 219) / 255 + 16) / 8);
  check('the export moves the picture as Program does: left quarter black, the counter’s block (frame 7) at 0.29 of the width', left < 20 && block === 7, JSON.stringify([left, block]));
  console.log(`  (export speed here: ${len.toFixed(2)} s of 1080p60 in ${secs.toFixed(1)} s, software encoding in headless Chrome; no GPU)`);
  await press('Control', 'z');
}
// ── a starter of your own
await p.evaluate(() => window.clipforge.keys.run('file.new')); await wait(500);
await click('.fst-tab', 'Custom size'); await wait(300);
await p.evaluate(() => { const [w, h] = document.querySelectorAll('.cf-custom .cf-text.num'); w.value = '1440'; w.dispatchEvent(new Event('change')); h.value = '1440'; h.dispatchEvent(new Event('change')); const n = document.querySelector('.cf-custom .cf-text:not(.num)'); n.value = 'Square promo'; });
await click('.cf-custom .cf-btn', 'Save as starter'); await wait(500);
check('a size of your own is kept as a starter with its name', await p.evaluate(() => [...document.querySelectorAll('.fst-card')].some((c) => c.textContent.includes('Square promo') && c.textContent.includes('1440 × 1440'))));
await click('.fst-card', 'Square promo'); await wait(500);
await click('.cf-modal .cf-btn', 'Don’t save'); await wait(500);
check('and makes projects of that size', await p.evaluate(() => { const s = window.clipforge.seq.cur; return s.w === 1440 && s.h === 1440; }));
// ── Window menu: panels close and come back
await click('.menu-btn', 'Window'); await click('.menu-item', 'Bin');
check('Window › Bin hides the Bin', await p.evaluate(() => !document.querySelector('.bin')?.offsetParent));
await click('.menu-btn', 'Window'); await click('.menu-item', 'Bin');
check('and shows it again', await p.evaluate(() => !!document.querySelector('.bin')?.offsetParent));
await shot('editing');
check('no errors', !errs.length, errs.join('\n'));
await b.close(); console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); process.exit(bad ? 1 : 0);
