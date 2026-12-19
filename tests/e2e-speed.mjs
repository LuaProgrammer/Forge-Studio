// ClipForge step 9, speed: smart rendering (plain cuts of matching files copied into the export without encoding again,
// checked with ffprobe/ffmpeg; and why not, when not), the vertical copy (Program and a vertical export cut a 9:16 frame
// out where its keyframes say), the frame cache around the playhead, and proxies (made in the background, shown while
// editing, never exported). The clip: apps/ClipForge/tests/media/smart.mp4, 1920 × 1080 at 60 fps, H.264 with B-frames, a
// key frame every half second; its top-left block's gray is the frame number (mod 30), its top-right block red.
// Server: `npx vite preview --port 4197` in apps/ClipForge (build first).
//   CHROME=/path/to/chrome node tests/e2e-speed.mjs     SHOTS=/some/folder
import { createRequire } from 'node:module';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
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
p.on('console', (m) => { if (/proxy|program/.test(m.text())) console.log('  page:', m.text().slice(0, 300)); });
await p.setViewport({ width: 1500, height: 900 });
await p.goto('http://localhost:4197/', { waitUntil: 'domcontentloaded' }); await p.evaluate(() => localStorage.clear()); await p.reload(); await wait(2000);
const shot = (n) => process.env.SHOTS && p.screenshot({ path: join(process.env.SHOTS, `speed-${n}.png`) });
const cf = (f, ...a) => p.evaluate(f, ...a);
const at = (sel, text) => p.evaluate((sel, text) => { const e = [...document.querySelectorAll(sel)].find((x) => x.offsetParent && (!text || x.textContent.trim().startsWith(text))); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const q = e.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; }, sel, text);
const press = async (...k) => { for (const x of k.slice(0, -1)) await p.keyboard.down(x); await p.keyboard.press(k.at(-1)); for (const x of k.slice(0, -1).reverse()) await p.keyboard.up(x); await wait(300); };
const px = (x, y) => cf(([x, y]) => { const v = window.clipforge.player.views.program, c = v.canvas; return [...v.comp.pixel(Math.round(c.width * x), Math.round(c.height * y))]; }, [x, y]);
const frameOf = (d) => Math.round((d[0] * 219) / 255 / 8);      // the block's gray → frame number (mod 30)
const seek = async (t) => { await cf((t) => { window.clipforge.program.stop(); window.clipforge.program.seek(t); }, t); await wait(500); };
const dl = mkdtempSync(join(tmpdir(), 'cf-speed-'));
await (await p.createCDPSession()).send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl });
/** Export with a preset; the file's path and the result. */
const exportAs = async (preset) => {
  for (const f of readdirSync(dl)) rmSync(join(dl, f));
  await press('Control', 'M');
  await cf((id) => { const s = [...document.querySelectorAll('.cf-exp select')]; s[0].value = id; s[0].dispatchEvent(new Event('change')); const c = s[2]; if (c) { c.value = 'none'; c.dispatchEvent(new Event('change')); } }, preset);
  await p.mouse.click(...(await at('.cf-exp .cf-btn', 'Export'))); await wait(300);
  for (let i = 0; i < 400 && (await cf(() => window.clipforge.exporter.busy()) || !readdirSync(dl).some((f) => f.endsWith('.mp4'))); i++) await wait(250);
  const f = readdirSync(dl).find((x) => x.endsWith('.mp4'));
  return { f: f ? join(dl, f) : null, r: await cf(() => { const r = window.clipforge.exporter.last(); return r && { smart: r.smart, frames: r.frames, video: r.video, ms: r.ms }; }) };
};
const rgb = (f, t, x, y) => [...execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', f, '-frames:v', '1', '-vf', `crop=2:2:iw*${x}:ih*${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])].slice(0, 3);
const probe = (f) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-count_packets', '-of', 'json', f]).toString()).streams;

await p.mouse.click(...(await at('.fst-card', 'Long form 1080p'))); await wait(800);
await (await p.$('.bin input[type=file]')).uploadFile(join(root, 'apps/ClipForge/tests/media/smart.mp4'));
for (let i = 0; i < 60 && await cf(() => window.clipforge.media.some((m) => !m.ready && !m.problem)); i++) await wait(250);
await cf(() => { const c = window.clipforge; c.player.open(c.media[0]); c.program.seek(0); c.keys.run('clip.overwrite'); }); await wait(600);

// ── smart rendering
let { f, r } = await exportAs('youtube1080');
let st = f ? probe(f) : [];
const v = st.find((s) => s.codec_type === 'video');
check('a plain cut of a matching file is smart rendered: copied, not encoded again', r?.smart === true && /copied/.test(r.video ?? ''), JSON.stringify(r));
check('the file has all 180 frames, H.264 1920 × 1080, and its sound', v?.codec_name === 'h264' && v.width === 1920 && v.height === 1080 && +v.nb_read_packets === 180 && st.some((s) => s.codec_type === 'audio'), JSON.stringify(st.map((s) => [s.codec_name, s.width, s.height, s.nb_read_packets])));
check('the pictures are the clip’s own (frame 60 at 1 s, the block reads 0; frame 75 at 1.25 s reads 15)', frameOf(rgb(f, 1.0, 0.02, 0.04)) === 0 && frameOf(rgb(f, 1.25, 0.02, 0.04)) === 15, JSON.stringify([rgb(f, 1.0, 0.02, 0.04), rgb(f, 1.25, 0.02, 0.04)]));
console.log(`  (smart rendered 3 s of 1080p60 in ${Math.round(r?.ms ?? 0)} ms)`);
// Cut on a key frame (1.5 s) and take the first half away: still copied. Cut between key frames: encoded, and why.
await cf(() => { const c = window.clipforge; c.cut.run('Cut', () => c.cut.razor(1.5)); const k = c.cut.clips.filter((x) => x.start < 1.4); c.cut.run('Ripple delete', () => c.cut.rippleDelete(k.map((x) => x.id))); }); await wait(300);
({ f, r } = await exportAs('youtube1080'));
check('cut on a key frame (1.5 s): still smart rendered, 90 frames from frame 90', r?.smart === true && +probe(f).find((s) => s.codec_type === 'video').nb_read_packets === 90 && frameOf(rgb(f, 0, 0.02, 0.04)) === 0 && frameOf(rgb(f, 0.25, 0.02, 0.04)) === 15, JSON.stringify(r));
await press('Control', 'z'); await press('Control', 'z');
await cf(() => { const c = window.clipforge; c.cut.run('Cut', () => c.cut.razor(1.2)); const k = c.cut.clips.filter((x) => x.start < 1.1); c.cut.run('Ripple delete', () => c.cut.rippleDelete(k.map((x) => x.id))); }); await wait(300);
({ f, r } = await exportAs('youtube1080'));
check('cut between key frames (1.2 s): encoded, and the reason says so', typeof r?.smart === 'string' && /key frame/.test(r.smart) && frameOf(rgb(f, 0.0, 0.02, 0.04)) === 12, JSON.stringify(r));
await press('Control', 'z'); await press('Control', 'z');
await cf(() => { const c = window.clipforge, v = c.cut.clips.find((x) => x.kind === 'video'); c.cut.run('Zoom', () => { c.cut.byId(v.id).p = { zoom: { v: 1.2 } }; }); }); await wait(300);
({ r } = await exportAs('youtube1080'));
check('a clip with Motion changed is encoded (and the reason says so)', typeof r?.smart === 'string' && /change/.test(r.smart), JSON.stringify(r));
await press('Control', 'z');

// ── the frame cache: paused, the frames around the playhead are drawn ahead; going there shows them at once.
await seek(1);
for (let i = 0; i < 80 && (await cf(() => window.clipforge.player.views.program.cache.size)) < 85; i++) await wait(250);
const before = await cf(() => window.clipforge.player.views.program.hits);
await seek(1.2); await seek(0.9);
const after = await cf(() => [window.clipforge.player.views.program.hits, window.clipforge.player.views.program.cache.size]);
check('the frame cache fills around the playhead (¾ s each way) and shows those frames from it', after[0] >= before + 2 && after[1] >= 85, JSON.stringify([before, after]));
check('a frame from the cache is the right one (1.2 s → frame 72, the block reads 12)', (await seek(1.2), frameOf(await px(0.03, 0.05))) === 12, JSON.stringify(await px(0.03, 0.05)));
await cf(() => { const c = window.clipforge, v = c.cut.clips.find((x) => x.kind === 'video'); c.cut.run('Opacity', () => { c.cut.byId(v.id).p = { opacity: { v: 50 } }; }); }); await wait(500);
check('an edit throws the cached frames away (Opacity 50 % shows at once: the block half as bright)', (await px(0.03, 0.05))[0] > 40 && (await px(0.03, 0.05))[0] < 70 && (await px(0.5, 0.5))[2] < 120, JSON.stringify([await px(0.03, 0.05), await px(0.5, 0.5)]));
await press('Control', 'z');

// ── the vertical copy
await cf(() => window.clipforge.keys.run('seq.makeVertical')); await wait(800);
const asp = await cf(() => { const c = window.clipforge.player.views.program.canvas; return c.width / c.height; });
check('Make vertical copy: Program shows a 9:16 frame', Math.abs(asp - 9 / 16) < 0.02 && await cf(() => !!window.clipforge.cut.vertical), String(asp));
await shot('vertical');
// Drag across Program to the left edge (frame 0): the gray block shows top-left, the red one doesn't.
const fr = await at('.pl-screen[data-screen="program"] .pl-frame');
await p.mouse.move(fr[0], fr[1]); await p.mouse.down(); await p.mouse.move(fr[0] + 2000, fr[1], { steps: 6 }); await p.mouse.up(); await wait(600);
const x0 = await cf(() => window.clipforge.cut.vertical.x.v);
check('dragging the picture right moves the frame to the left edge (one undo step)', x0 === 0 && await cf(() => window.clipforge.cut.undoLabel()) === 'Move vertical frame' && frameOf(await px(0.03, 0.02)) === 12, JSON.stringify([x0, await px(0.03, 0.02)]));
// Keyframes: 0 at 0 s, 1 at 2 s.
await cf(() => { const c = window.clipforge; c.cut.run('Vertical frame', () => { c.cut.vertical = { x: { v: 0, k: [{ t: 0, v: 0, e: 'linear' }, { t: 2, v: 1, e: 'linear' }] } }; }); }); await seek(2);
const red = await px(0.95, 0.02);
check('keyframed, the frame follows them (at 2 s it is at the right edge: the red block)', red[0] > 150 && red[1] < 60, JSON.stringify(red));
await cf(() => window.clipforge.keys.run('view.vertical')); await wait(500);
check('View › Show Vertical Copy switches Program back to the wide sequence', Math.abs((await cf(() => { const c = window.clipforge.player.views.program.canvas; return c.width / c.height; })) - 16 / 9) < 0.02);
({ f, r } = await exportAs('shorts'));
st = probe(f);
const vv = st.find((s) => s.codec_type === 'video');
const e0 = rgb(f, 0.02, 0.03, 0.02), e2 = rgb(f, 1.98, 0.95, 0.02);
check('a vertical export uses the vertical copy: 1080 × 1920, the frame where its keyframes put it', vv.width === 1080 && vv.height === 1920 && frameOf(e0) === 1 && e2[0] > 150 && e2[1] < 60, JSON.stringify([vv.width, vv.height, e0, e2]));
check('the project keeps the vertical copy', !!(await cf(() => window.clipforge.project.current().vertical?.x?.k?.length)));

// ── proxies
await cf(() => { const c = window.clipforge; c.cut.sel = new Set(c.cut.clips.map((k) => k.id)); c.cut.tell(); c.keys.run('clip.makeProxy'); });
for (let i = 0; i < 120 && !(await cf(() => !!document.querySelector('.bin-proxy'))); i++) await wait(250);
check('Clip › Make Proxy makes one in the background; the Bin marks the clip P', !!(await cf(() => document.querySelector('.bin-proxy'))));
await seek(1.25);
check('Program shows the proxy’s pictures, the right frame (1.25 s: the block reads 15)', frameOf(await px(0.03, 0.05)) === 15, JSON.stringify(await px(0.03, 0.05)));
({ r } = await exportAs('youtube1080'));
check('exports still read the original (smart rendered from it)', r?.smart === true, JSON.stringify(r));
await cf(() => window.clipforge.keys.run('view.proxies')); await wait(300);
check('View › Use Proxies switches them off', await cf(() => window.clipforge.PREFS.proxies === 'off'));

check('no errors', !errs.length, errs.join('\n'));
await b.close();
console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
