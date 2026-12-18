// Sound layers in headless Chrome: a sound file imported at the playhead, its green bar with the waveform, Volume and Pan
// keyframes heard in the mix, moving it in time, playing on the sound's clock, saving and opening it again, Properties,
// and a video export carrying the sound. The sounds: ClipForge's test tone (3 s, apps/ClipForge/tests/media/tone.wav) and
// tests/fixtures/pops.wav (three decaying pops, made with Python's wave module).
// Usage: npm run build && npx vite preview --port 4199, then: CHROME=/path/to/chrome node tests/e2e-sound.mjs [url]   SHOTS=/folder keeps pictures
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const url = process.argv[2] ?? 'http://localhost:4199/';
const pops = readFileSync(fileURLToPath(new URL('./fixtures/pops.wav', import.meta.url))).toString('base64');
const tone = readFileSync(fileURLToPath(new URL('../../ClipForge/tests/media/tone.wav', import.meta.url))).toString('base64');
const b = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage(), errs = [];
p.on('pageerror', (e) => errs.push((e.stack || e.message).slice(0, 400)));
p.on('console', (m) => { if (m.type() === 'error') errs.push(`console: ${m.text()}`); });
await p.setViewport({ width: 1500, height: 900 });
await p.evaluateOnNewDocument(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
await p.goto(url, { waitUntil: 'networkidle0' });
await p.evaluate(async () => { localStorage.clear(); const root = await navigator.storage.getDirectory(); for await (const n of root.keys()) await root.removeEntry(n, { recursive: true }); });
await p.reload({ waitUntil: 'networkidle0' }); await p.waitForFunction(() => window.MF?.CMDS);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n, ok ? '' : x); };
const shot = (n) => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/motionforge-${n}.png` });
const M = (f, ...a) => p.evaluate(f, ...a);

await M(() => { const F = window.MF; F.Docs.open(F.normalize({ name: 'Subscribe', w: 640, h: 360, fps: 30, duration: 4, layers: [] })); F.runCmd('new.rect'); F.S.t = 0.5; F.UI.refreshAll(); });
await M(async (b64) => { const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); await window.MF.Importer.files([new File([bytes], 'pop.wav', { type: 'audio/wav' })]); }, tone);
await wait(500);
const L = await M(() => { const F = window.MF, L = F.P.layers.find((l) => l.type === 'sound'), a = L && F.Assets[L.asset]; return L && { in: L.in, out: L.out, shift: L.shift, dur: a.dur, peaks: a.peaks?.length, props: Object.keys(L.props) }; });
check('a sound file becomes a sound layer at the playhead, as long as the sound', !!L && L.in === 0.5 && L.shift === 0.5 && Math.abs(L.out - 3.5) < 1e-6 && Math.abs(L.dur - 3) < 0.01 && L.peaks > 500, JSON.stringify(L));
check('it has only Volume and Pan (no transform)', JSON.stringify(L?.props) === '["volume","pan"]', JSON.stringify(L?.props));
check('Properties shows its Sound section with Volume and Pan', await M(() => { const t = document.querySelector('#pane-props')?.textContent || ''; return t.includes('Sound') && t.includes('Volume') && t.includes('Pan') && !t.includes('Transform'); }));
await M(() => window.MF.Timeline.draw()); await wait(200);
const green = await M(() => {
  // Across the sound's row: green where its bar is (the bar from 0.5 s to 3.5 s).
  const T = window.MF.Timeline, i = T.rows.findIndex((r) => r.kind === 'layer' && r.L.type === 'sound'), c = T.c, k = c.width / T.W;
  const y = Math.round((T.RULER + i * 24 - T.scrollY + 12) * k), g = c.getContext('2d'), out = [];
  for (const t of [0.25, 1.3, 2.6, 3.75]) /* not on whole seconds: their lines cross the bar */ { const d = g.getImageData(Math.round(T.tx(t) * k), y, 1, 1).data; out.push(d[1] > d[0] + 30 && d[1] > d[2]); }
  return [i, out];
});
check('its bar in the timeline is green, where the sound is', green[0] >= 0 && JSON.stringify(green[1]) === '[false,true,true,false]', JSON.stringify(green));
await shot('sound-bar');
if (process.env.SHOTS) { const u = await M(() => window.MF.Timeline.c.toDataURL()); (await import('node:fs')).writeFileSync(`${process.env.SHOTS}/motionforge-timeline.png`, Buffer.from(u.split(',')[1], 'base64')); }
// Keyframes: Volume 0 at 0.5 s → 100 % at 1.5 s; heard in the mix.
await M(() => { const F = window.MF, L = F.P.layers.find((l) => l.type === 'sound'); F.selectLayer(L.id); F.S.rec = true; F.S.t = 0.5; F.setValue(L, 'volume', 0); F.S.t = 1.5; F.setValue(L, 'volume', 100); F.S.rec = false; F.Hist.commit('Fade in'); F.UI.refreshAll(); });
const rms = await M(async () => {
  const buf = await window.MF.mixSounds(0, 4), d = buf.getChannelData(0), r = buf.sampleRate;
  const at = (t) => { let s = 0; const a = Math.round(t * r), n = Math.round(0.05 * r); for (let i = a; i < a + n; i++) s += d[i] * d[i]; return Math.sqrt(s / n); };
  return [0.2, 0.6, 1.0, 2.0, 3.7].map((t) => +at(t).toFixed(4));
});
check('the mix is silent before the sound, fades in with the Volume keys, and stops at its end', rms[0] === 0 && rms[1] < rms[2] && rms[2] < rms[3] && rms[3] > 0.05 && rms[4] === 0, JSON.stringify(rms));
await M(() => { const F = window.MF, L = F.P.layers.find((l) => l.type === 'sound'); L.props.pan = { v: 100 }; });
const lr = await M(async () => { const buf = await window.MF.mixSounds(2, 2.2), m = (c) => Math.max(...buf.getChannelData(c).map(Math.abs)); return [m(0), m(1)].map((v) => +v.toFixed(3)); });
check('Pan 100 % puts it in the right speaker only', lr[0] < 0.01 && lr[1] > 0.05, JSON.stringify(lr));
await M(() => { const F = window.MF, L = F.P.layers.find((l) => l.type === 'sound'); L.props.pan = { v: 0 }; });
// Moving it: Start at playhead.
await M(() => { const F = window.MF; F.S.t = 1; F.runCmd('layer.startHere'); });
const moved = await M(() => { const L = window.MF.P.layers.find((l) => l.type === 'sound'); return [L.in, L.out, L.shift, L.props.volume.k.map((k) => k.t)]; });
check('Start at playhead moves the sound, its bar and its keyframes', Math.abs(moved[0] - 1) < 1e-6 && Math.abs((moved[1] ?? 4) - 4) < 1e-6 && Math.abs(moved[2] - 1) < 1e-6 && Math.abs(moved[3][0] - 1) < 1e-6, JSON.stringify(moved));
// Playing: the sound's clock moves the playhead.
const pl = await M(() => new Promise((ok) => { const F = window.MF; F.S.t = 1.2; F.Play.start(); setTimeout(() => { const c = !!F.Sounds.clock, t = F.S.t; F.Play.stop(); ok([c, t, F.Sounds.nodes.length]); }, 600); }));
check('playing starts the sound and its clock moves the playhead', pl[0] && pl[1] > 1.5 && pl[1] < 2.1 && pl[2] === 0, JSON.stringify(pl));
// Hidden = muted
await M(() => { const L = window.MF.P.layers.find((l) => l.type === 'sound'); L.visible = false; });
check('hiding the layer mutes it', await M(async () => (await window.MF.mixSounds(0, 4)) === null));
await M(() => { const L = window.MF.P.layers.find((l) => l.type === 'sound'); L.visible = true; });
// Saving and opening again
const again = await M(async () => {
  const F = window.MF, j = JSON.parse(JSON.stringify(F.projectJSON(F.P, 'other', true))), id = Object.keys(j.assets).find((k) => j.assets[k].kind === 'sound');
  j.uid = 'copy-of-it'; j.project.name = 'Reopened';
  await F.openProjectObj(j, { name: 'Reopened.mfproj' });
  const L = F.P.layers.find((l) => l.type === 'sound');
  return [!!id, j.assets[id]?.data?.startsWith('data:audio'), F.P.name, !!F.Assets[L.asset].buffer, L.props.volume.k.length];
});
check('it is saved inside the project and plays again when opened', again[0] && again[1] && again[2] === 'Reopened' && again[3] && again[4] === 2, JSON.stringify(again));
// Selecting everything and drawing a frame with a sound layer in it.
// A second sound with three pops (tests/fixtures/pops.wav) shows its shape in its bar.
await M(async (b64) => { const F = window.MF; F.S.t = 0; const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); await F.Importer.files([new File([bytes], 'pops.wav', { type: 'audio/wav' })]); F.Timeline.draw(); }, pops);
await wait(300);
check('a second sound layer gets its own bar', await M(() => window.MF.P.layers.filter((l) => l.type === 'sound').length === 2));
if (process.env.SHOTS) { const u = await M(() => window.MF.Timeline.c.toDataURL()); (await import('node:fs')).writeFileSync(`${process.env.SHOTS}/motionforge-timeline2.png`, Buffer.from(u.split(',')[1], 'base64')); }
await M(() => { const F = window.MF; F.runCmd('edit.selectAll'); F.View.request(); F.renderFrameCanvas(1); });
await wait(300);
// A video carrying the sound (WebM: Opus works in headless Chrome; MP4 needs AAC, which it may not have).
const vid = await M(async () => { const F = window.MF; try { const r = await F.exportVideo({ format: 'webm', scale: 0.5, quality: 1, repeat: 1, background: [0, 0, 0, 1] }, () => {}, () => false); return [r.sound, r.blob?.size ?? 0]; } catch (e) { return [String(e)] } });
check('a WebM export carries the sound', vid[0] === 'in' && vid[1] > 1000, JSON.stringify(vid));
const mp4 = await M(async () => { const F = window.MF; const r = await F.exportVideo({ format: 'mp4', scale: 0.5, quality: 1, repeat: 1, background: [0, 0, 0, 1] }, () => {}, () => false); return r.sound ?? null; });
console.log(`     (MP4 here: ${mp4 === 'in' ? 'with sound' : `without sound: ${mp4}`})`);
await shot('sound-props');
check('no errors', !errs.length, errs.join('\n'));
await b.close(); console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); process.exit(bad ? 1 : 0);
