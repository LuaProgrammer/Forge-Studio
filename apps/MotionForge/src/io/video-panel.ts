// File › Export video or GIF: what to write, then where, then the progress with a way to stop it.
import { css } from '@forge/motion/core/color';
import { P } from '@forge/motion/core/model/project';
import { h, safeName } from '@forge/motion/core/util';
import { Prefs, setPrefs } from '../state/prefs';
import { pickColor } from '../ui/components/color-popup';
import { Dialog, frow } from '../ui/components/dialog';
import { dd } from '../ui/components/dropdown-field';
import { numInput } from '../ui/components/number-input';
import { checkField } from '../ui/components/check-field';
import { toast } from '../ui/components/toast';
import { pickSave, type FileKind } from './files';
import { hasSound } from '../audio/sound';
import { Cancelled, KIND, LOOPS, ableFormats, exportVideo, gifRate, maxVideoSide, videoBitrate, videoSize, type VideoFormat, type VideoOptions } from './video';

const FORMATS: Record<VideoFormat, { label: string; kind: FileKind; note: string }> = {
  mp4: { label: 'MP4 (H.264)', kind: { name: 'MP4 video', ext: ['mp4'], mime: 'video/mp4' }, note: 'Plays everywhere: Discord, X, YouTube, editors. No transparency.' },
  hevc: { label: 'MP4 (H.265 / HEVC)', kind: { name: 'MP4 video', ext: ['mp4'], mime: 'video/mp4' }, note: 'Smaller than H.264 at the same quality. Phones, Macs and newer PCs play it; some websites don’t.' },
  av1: { label: 'MP4 (AV1)', kind: { name: 'MP4 video', ext: ['mp4'], mime: 'video/mp4' }, note: 'The smallest files. Plays in current browsers, YouTube and Discord; older devices can’t. Slow without a recent graphics card.' },
  mov: { label: 'MOV (H.264)', kind: { name: 'QuickTime movie', ext: ['mov'], mime: 'video/quicktime' }, note: 'For Final Cut, Premiere, After Effects and QuickTime. No transparency.' },
  movpng: { label: 'MOV (PNG, transparent)', kind: { name: 'QuickTime movie', ext: ['mov'], mime: 'video/quicktime' }, note: 'Lossless and keeps transparency: for putting the animation over video in Premiere, After Effects or DaVinci Resolve. Big files.' },
  webm: { label: 'WebM (VP9)', kind: { name: 'WebM video', ext: ['webm'], mime: 'video/webm' }, note: 'Can keep transparency. Plays in browsers, Discord and most editors.' },
  webmav1: { label: 'WebM (AV1)', kind: { name: 'WebM video', ext: ['webm'], mime: 'video/webm' }, note: 'The smallest WebM files, for current browsers. No transparency.' },
  webmvp8: { label: 'WebM (VP8)', kind: { name: 'WebM video', ext: ['webm'], mime: 'video/webm' }, note: 'For older programs and engines that don’t take VP9. Can keep transparency.' },
  mkv: { label: 'MKV (H.264)', kind: { name: 'Matroska video', ext: ['mkv'], mime: 'video/x-matroska' }, note: 'For VLC, OBS and editors that take MKV. No transparency.' },
  gif: { label: 'GIF', kind: { name: 'GIF animation', ext: ['gif'], mime: 'image/gif' }, note: 'Loops by itself anywhere a picture works, with up to 256 colors and hard edges around transparent parts.' },
  webp: { label: 'Animated WebP', kind: { name: 'WebP animation', ext: ['webp'], mime: 'image/webp' }, note: 'Like a GIF with all the colors and soft transparency, and smaller. Plays in every current browser and in Discord.' },
  apng: { label: 'Animated PNG', kind: { name: 'Animated PNG', ext: ['png', 'apng'], mime: 'image/png' }, note: 'Lossless, with soft transparency, and loops by itself. Good for stickers; big files.' },
  png: { label: 'PNG sequence (ZIP)', kind: { name: 'ZIP archive', ext: ['zip'], mime: 'application/zip' }, note: 'Every frame as a PNG with transparency, for any editor or engine.' },
};
/** The list in the dialog, by what they are for. */
const GROUPS: VideoFormat[][] = [['mp4', 'hevc', 'av1', 'mov', 'mkv'], ['webm', 'webmav1', 'webmvp8'], ['movpng', 'png'], ['gif', 'webp', 'apng']];
const size = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const secs = (ms: number) => (ms < 10000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 1000)} s`);

export function videoDialog() {
  if (!P.layers.length) return toast('Nothing to export yet');
  const s = Prefs.video, body = h('div', { class: 'vx' });
  const set = (o: Partial<typeof s>, redraw = true) => { Object.assign(s, o); setPrefs({ video: s }); if (redraw) draw(); else info(); };
  const line = h('div', { class: 'unit', style: 'line-height:1.5;margin-top:8px' });
  const opts = (): VideoOptions => ({ format: s.format, scale: s.scale, quality: s.quality, repeat: LOOPS.has(s.format) ? 1 : s.repeat, fps: LOOPS.has(s.format) && s.format !== 'png' ? s.gifFps || P.fps : undefined, background: P.bg ? null : s.clear && KIND[s.format].alpha ? null : s.color });
  const info = () => { const o = opts(), [w, hh] = videoSize(o), len = P.duration * o.repeat; line.textContent = `${w} × ${hh} px · ${+len.toFixed(2)} s · ${!KIND[o.format].codec ? `${o.format === 'gif' ? gifRate(o.fps!) : Math.min(P.fps, o.fps || P.fps)} fps` : `${P.fps} fps · up to about ${size(videoBitrate(w, hh, P.fps, o.quality, KIND[o.format].codec) * len / 8)}`}. ${FORMATS[o.format].note}`; };
  const draw = () => {
    const sw = h('div', { class: 'cswatch', title: 'The color behind transparent parts' }, h('i', { style: `background:${css(s.color)}` })); sw.onclick = () => pickColor(s.color, (c) => { s.color = [c[0], c[1], c[2], 1]; (sw.firstChild as HTMLElement).style.background = css(s.color); }, () => set({ color: s.color }, false));
    body.replaceChildren(
      frow('Format', dd(GROUPS.flatMap((g, i) => [...(i ? [['-']] : []), ...g.map((k) => [k, FORMATS[k].label + (can && !can.has(k) ? ' — not on this computer' : '')])]), s.format, (v) => set({ format: v as VideoFormat }), { style: 'width:190px' })),
      frow('Size', dd([0.5, 1, 1.5, 2, 3, 4, 6, 8].filter((k) => Math.max(P.w, P.h) * k <= maxVideoSide(s.format) || k === 1).map((k) => [k, `${k * 100} %  ·  ${Math.round(P.w * k)} × ${Math.round(P.h * k)}`]), s.scale, (v) => set({ scale: +v }, false), { style: 'width:170px', title: 'Shapes are drawn at this size, so enlarging stays sharp' })),
      ...(KIND[s.format].still === 'image/png' ? [] : [frow('Quality', dd([[1, 'Small file'], [2, 'Good'], [3, 'Best']], s.quality, (v) => set({ quality: +v }, false), { style: 'width:170px', editable: false }))]),
      ...(s.format === 'png' ? [] : LOOPS.has(s.format) ? [frow('Frame rate', dd([[0, `Same as here (${s.format === 'gif' ? gifRate(P.fps) : P.fps})`], [50, '50 fps'], [30, '30 fps'], [25, '25 fps'], [20, '20 fps'], [15, '15 fps'], [10, '10 fps']], s.gifFps, (v) => set({ gifFps: +v }, false), { style: 'width:170px', editable: false, title: 'Fewer frames make a smaller file' }))]
        : [frow('Play it', numInput({ value: s.repeat, min: 1, max: 60, int: true, dec: 0, width: 54, title: 'A short loop is easier to watch when it repeats', live: (v) => { s.repeat = v; info(); }, onChange: (v) => set({ repeat: v }, false) }), h('span', { class: 'unit' }, 'times in a row'))]),
      ...(P.bg ? [] : [frow('Background', ...(!KIND[s.format].alpha ? [sw] : [checkField({ label: 'Transparent', value: s.clear, onChange: (v) => set({ clear: v }) }), ...(s.clear ? [] : [sw])]))]), line);
    info();
  };
  // What this computer's encoders can't make is said in the list (it takes a moment to ask).
  let can: Set<VideoFormat> | null = null; draw(); void ableFormats().then((a) => { can = a; if (a.size < Object.keys(FORMATS).length && body.isConnected && !body.contains(document.activeElement)) draw(); });
  Dialog.open({ title: 'Export video or GIF', width: 400, body, buttons: [{ label: 'Cancel' }, { label: 'Export…', primary: true, action: () => { setTimeout(() => void run(opts())); } }] });
}

async function run(o: VideoOptions) {
  const f = FORMATS[o.format], name = `${safeName(P.name)}${o.format === 'png' ? '_frames' : ''}.${f.kind.ext[0]}`, to = await pickSave(`Export ${f.label}`, name, f.kind); if (!to) return;
  // Videos go to the disk as they are made; formats made of whole pictures are put together at the end.
  const out = KIND[o.format].codec ? to.stream?.() : undefined;
  let stop = false, ended = false; const bar = h('i'), lbl = h('div', { class: 'unit' }, 'Starting…'), t0 = performance.now();
  const d = Dialog.open({ title: `Exporting ${f.label}`, width: 360, body: h('div', null, lbl, h('div', { class: 'progress' }, bar)), buttons: [{ label: 'Stop' }], onClose: () => { if (!ended) stop = true; } });
  try {
    const r = await exportVideo(o, (i, n) => { bar.style.width = `${i / n * 100}%`; const ms = performance.now() - t0; lbl.textContent = `Frame ${i} of ${n} · ${Math.round(i / ms * 1000)} a second · ${secs(ms / Math.max(1, i) * (n - i))} left`; }, () => stop, out?.file);
    lbl.textContent = 'Saving…'; const saved = r.blob ? await to.write(r.blob) : out!.name;
    ended = true; d.close(null);
    toast(`Saved ${saved} · ${size(r.size)} · ${r.frames} frames in ${secs(r.ms)}${r.sound === 'in' ? ' · with sound' : r.sound ? ` · without sound (${r.sound})` : hasSound() && !KIND[o.format].codec ? ' · this format has no sound' : ''}`, 5000);
    (window as any).__lastVideo = { ms: r.ms, frames: r.frames, hardware: r.hardware, size: r.size, sound: r.sound ?? null };
  } catch (e) {
    ended = true; d.close(null);
    if (e instanceof Cancelled) { toast('Export stopped'); return; }
    console.warn('video export failed', e); Dialog.open({ title: 'The export didn’t work', width: 380, body: h('div', { style: 'line-height:1.5' }, (e as Error).message || String(e)) });
  }
}
