// Exporting, in the background: File › Export… (Ctrl+M) opens the window (preset, the part of the sequence, captions, the
// file's name); each export joins a queue that runs one after the other while editing goes on, so a YouTube video and its
// vertical copy can go in one go. The status bar shows the one running, with Stop.
import { h } from '@forge/controls/dom';
import { Dropdown } from '@forge/controls/dropdown';
import { native } from '@forge/desktop';
import { runExport, snapshot, Stopped, type ExportJob } from '../export';
import { mbps, presetOf, PRESETS, sizeOf, type CaptionWay } from '../presets';
import { PREFS, setPrefs } from '../prefs';
import { aspect } from '../sequence';
import type { Clip } from '../edit';
import type { Media } from '../media';

export interface ExportsOptions {
  modal: (title: string, body: HTMLElement) => () => void;
  tell: (msg: string) => void;
  /** What is being edited now. */
  now: () => { seq: { w: number; h: number; fps: number; preset: string; name: string } | null; clips: Clip[]; off: Set<string>; end: number; markIn: number | null; markOut: number | null; name: string; folder: Promise<string> };
  find: (id: string) => Media | undefined;
}
const CAPTION_WAYS: [CaptionWay, string][] = [['srt', 'A separate .srt beside the video'], ['burn', 'Burned into the picture'], ['both', 'Both'], ['none', 'Left out']];
const sizeText = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(2)} GB` : `${(n / 1e6).toFixed(1)} MB`);
const secs = (ms: number) => (ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`);

export function exportsQueue(o: ExportsOptions) {
  const queue: ExportJob[] = [];
  let running: ExportJob | null = null, stop = false, note = '';
  const box = h('span', { class: 'cf-export', hidden: true });
  const stopBtn = h('button', { type: 'button', class: 'cf-x', title: 'Stop this export (the ones waiting go on)', onclick: () => { stop = true; } }, '■');
  const draw = () => { box.hidden = !running; box.replaceChildren(h('span', { class: 'cf-export-t' }, note), stopBtn); };

  async function next() {
    if (running || !queue.length) return;
    running = queue.shift()!; stop = false; note = `Exporting ${running.name}…`; draw();
    const j = running, more = () => (queue.length ? ` (${queue.length} waiting)` : '');
    try {
      const r = await runExport(j, (d, t, what) => { note = what === 'finishing' ? `Finishing ${j.name}…` : `Exporting ${j.name}: ${Math.floor((d / t) * 100)} %${more()}`; draw(); }, () => stop);
      const fs = native()?.filesystem;
      if (r.srt) { if (j.path && fs) await fs.writeBinaryFile(j.path.replace(/\.[^.\\/]+$/, '.srt'), new TextEncoder().encode(r.srt)); else download(new Blob([r.srt], { type: 'text/plain' }), j.name.replace(/\.[^.]+$/, '.srt')); }
      if (r.blob) download(r.blob, j.name);
      o.tell(`Exported ${j.name} · ${sizeText(r.size)} in ${secs(r.ms)}${r.video ? ` · ${r.video}${r.hardware ? ' on the graphics card' : ' on the processor'}` : ''}${r.audio ? ` · ${r.audio} sound` : ''}${r.srt ? ' · captions in an .srt beside it' : ''}`);
      (window as unknown as { __lastExport: unknown }).__lastExport = { ...r, blob: null, name: j.name, path: j.path };
      if (j.path) lastPath = j.path;
    } catch (e) {
      if (e instanceof Stopped) o.tell(`Stopped exporting ${j.name}`);
      else { console.warn('export failed', e); o.modal('The export didn’t work', h('p', { class: 'cf-msg' }, (e as Error).message || String(e))); }
      if (j.path) await native()?.filesystem.remove(j.path).catch(() => {});
    }
    running = null; draw(); void next();
  }
  let lastPath: string | null = null;
  const download = (b: Blob, name: string) => { const a = h('a', { href: URL.createObjectURL(b), download: name }) as HTMLAnchorElement; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); };

  /** The Export window. */
  function open() {
    const n = o.now(); if (!n.seq) return;
    const s = n.seq, caps = n.clips.some((c) => c.kind === 'caption' && c.text?.trim());
    const preset = new Dropdown({ editable: false, title: 'What the file is made for (sizes and bitrates follow the platforms’ own recommendations)', options: PRESETS.map((p) => ({ value: p.id, label: p.name })), value: presetOf(PREFS.exportPreset ?? s.preset).id });
    const io = n.markIn !== null && n.markOut !== null && n.markOut > n.markIn;
    const range = new Dropdown({ editable: false, title: 'Which part of the sequence', options: [{ value: 'all', label: 'The whole sequence' }, ...(io ? [{ value: 'io', label: 'Between In and Out' }] : [])], value: io ? 'io' : 'all' });
    const capWay = new Dropdown({ editable: false, title: 'What happens to the captions', options: CAPTION_WAYS.map(([v, l]) => ({ value: v, label: l })), value: presetOf(preset.value).captions });
    const name = h('input', { type: 'text', class: 'cf-text', title: 'The file’s name', 'data-own-keys': '' }) as HTMLInputElement;
    name.addEventListener('keydown', (e) => e.stopPropagation());
    const desc = h('p', { class: 'hint' }), warn = h('p', { class: 'hint cf-warn' });
    const show = () => {
      const p = presetOf(preset.value), z = sizeOf(p, s);
      desc.textContent = p.video ? `${p.desc}. This sequence: ${z.w} × ${z.h} at ${s.fps} fps → ${mbps(p.bitrate(z.w, z.h, s.fps))}.` : p.desc;
      warn.textContent = p.video && aspect(z) !== aspect(s) ? `The sequence is ${aspect(s)} and this preset ${aspect(z)}: the picture gets black bars. (Make vertical copy comes later.)` : '';
      name.value = `${n.name}${p.id === s.preset ? '' : ` - ${p.name.split(' (')[0].replace(/[^\p{L}\p{N} _.-]+/gu, ' ').replace(/\s+/g, ' ').trim()}`}.${p.ext}`;
    };
    preset.select.addEventListener('change', () => { capWay.value = presetOf(preset.value).captions; show(); });
    const go = async () => {
      const p = presetOf(preset.value), nn = o.now(); setPrefs({ exportPreset: p.id === s.preset ? undefined : p.id });
      const from = range.value === 'io' ? nn.markIn! : 0, to = range.value === 'io' ? nn.markOut! : nn.end;
      if (!(to > from)) { o.tell('There is nothing on the timeline to export'); return; }
      let file = name.value.trim() || `${nn.name}.${p.ext}`; if (!file.toLowerCase().endsWith(`.${p.ext}`)) file += `.${p.ext}`;
      let path: string | null = null;
      const nat = native();
      if (nat) {
        path = await nat.os.showSaveDialog('Export', { defaultPath: `${await nn.folder}\\${file}`, filters: [{ name: p.ext === 'wav' ? 'WAV sound' : 'MP4 video', extensions: [p.ext] }] });
        if (!path) return;
        file = path.split(/[\\/]/).pop()!;
      }
      close();
      queue.push({ preset: p, from, to, captions: (caps ? capWay.value : 'none') as CaptionWay, path, name: file, seq: { w: s.w, h: s.h, fps: s.fps }, ...snapshot(nn.clips, nn.off), find: o.find });
      if (running) o.tell(`${file} waits for the export running now`);
      void next();
    };
    const row = (label: string, el: HTMLElement) => h('div', { class: 'prow' }, h('label', {}, label), el);
    const body = h('div', { class: 'cf-exp' }, row('Preset', preset.el), desc, warn, row('Part', range.el), caps ? row('Captions', capWay.el) : null, row('Name', name),
      h('p', { class: 'hint' }, native() ? 'Export picks the folder next. It runs in the background: keep editing, or export another one (they queue).' : 'In a browser the file is downloaded when it is done.'),
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'cf-btn', title: 'Close without exporting', onclick: () => close() }, 'Cancel'), h('button', { type: 'button', class: 'cf-btn primary', title: 'Make the file', onclick: () => void go() }, 'Export')));
    const close = o.modal('Export', body);
    show();
  }
  return { open, box, busy: () => !!running || queue.length > 0, reveal: () => { if (lastPath) void native()?.os.reveal(lastPath); } };
}
