// The Bin: media for this project. Import… or drop files anywhere in the window (folders too); nothing is copied, the
// files stay where they are. Move the pointer across a video's picture to scrub it; double-click (or Enter) opens it in
// Source; drag it onto the player to open it there. A file the PC can't play still shows, with what is wrong.
import { h } from '@forge/controls/dom';
import type { CanvasSink } from 'mediabunny';
import { icon } from '../icons';
import { keys } from '../keys';
import { forget, newMedia, pictures, probe, type Media } from '../media';

export const media: Media[] = [];
/** The card being dragged (the Timeline shows where it would go while it moves). */
export const binDrag: { m: Media | null } = { m: null };
const mb = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${(n / 1e6).toFixed(1)} MB`);
const dur = (s?: number) => (s === undefined || !isFinite(s) ? '' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`);
const fmtFps = (f?: number) => (f ? `${Math.round(f * 100) / 100} fps` : '');
function about(m: Media) {
  const parts = [m.name, mb(m.size)];
  if (m.duration && m.kind !== 'image') parts.push(dur(m.duration));
  if (m.w) parts.push(`${m.w} × ${m.h}${m.fps && m.kind === 'video' ? ` · ${fmtFps(m.fps)}` : ''}`);
  if (m.vcodec || m.acodec) parts.push([m.vcodec?.toUpperCase(), m.acodec ? `${m.acodec.toUpperCase()}${m.channels ? ` ${m.channels === 1 ? 'mono' : m.channels === 2 ? 'stereo' : `${m.channels} ch`}` : ''}` : ''].filter(Boolean).join(' · '));
  if (m.problem) parts.push(`⚠ ${m.problem}`);
  else if (!m.ready) parts.push('Reading…');
  else parts.push('Double-click: open in Source · Drag onto the Timeline to place it · Move across the picture: scrub');
  return parts.join('\n');
}

/** Files inside dropped folders (the browser hands folders over as entries). */
export async function filesOf(dt: DataTransfer): Promise<File[]> {
  const entries = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean) as FileSystemEntry[];
  if (!entries.some((e) => e.isDirectory)) return [...dt.files];
  const out: File[] = [];
  const walk = async (e: FileSystemEntry): Promise<void> => {
    if (e.isFile) { out.push(await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no))); return; }
    const r = (e as FileSystemDirectoryEntry).createReader();
    for (;;) { const batch = await new Promise<FileSystemEntry[]>((ok, no) => r.readEntries(ok, no)); if (!batch.length) break; for (const x of batch) await walk(x); }
  };
  for (const e of entries) await walk(e);
  return out.filter((f) => !f.name.startsWith('.'));
}

/** `inUse`: why a clip can't leave the project (it is on the timeline), or null. */
export function binPanel(openClip: (m: Media) => void, inUse: (m: Media) => string | null = () => null, tell: (msg: string) => void = () => {}) {
  const list = h('div', { class: 'bin-list' });
  const pick = h('input', { type: 'file', multiple: true, accept: 'video/*,audio/*,image/*,.mkv,.mov,.m4a,.flac,.opus', hidden: true }) as HTMLInputElement;
  pick.onchange = () => { add([...(pick.files ?? [])]); pick.value = ''; };
  const search = h('input', { type: 'search', class: 'bin-find', placeholder: 'Search the bin', title: 'Find media by name', 'data-own-keys': '' }) as HTMLInputElement;
  search.addEventListener('keydown', (e) => e.stopPropagation());
  search.oninput = () => draw();
  const el = h('div', { class: 'bin' },
    h('div', { class: 'bin-bar' }, search, h('button', { type: 'button', class: 'bin-btn', title: `Import media (${keys.label('file.import')}), or drop files or folders anywhere in the window`, onclick: () => pick.click() }, icon('import', 15), 'Import')),
    list, pick);
  /** Scrubbing a card: pictures from a small decoder, one at a time, the newest asked for. */
  const scrub = (m: Media, img: HTMLImageElement | null, pic: HTMLElement) => {
    let sink: CanvasSink | null = null, want: number | null = null, busy = false; const c = h('canvas', { class: 'bin-scrub' }) as HTMLCanvasElement;
    pic.addEventListener('pointermove', (e) => {
      if (m.kind !== 'video' || !m.ready || !m.duration) return;
      sink ??= pictures(m, 192); if (!sink) return;
      const r = pic.getBoundingClientRect(); want = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * m.duration * 0.999;
      if (busy) return; busy = true;
      void (async () => {
        while (want !== null) {
          const t = want; want = null;
          const w = await sink!.getCanvas(t).catch(() => null);
          if (w) { c.width = w.canvas.width; c.height = w.canvas.height; c.getContext('2d')!.drawImage(w.canvas, 0, 0); if (!c.isConnected) pic.append(c); if (img) img.hidden = true; }
        }
        busy = false;
      })();
    });
    pic.addEventListener('pointerleave', () => { want = null; c.remove(); if (img) img.hidden = false; });
  };
  const draw = () => {
    const q = search.value.trim().toLowerCase(), shown = media.filter((m) => !q || m.name.toLowerCase().includes(q));
    list.replaceChildren(...(shown.length ? shown.map((m) => {
      const img = m.thumb ? h('img', { src: m.thumb, alt: '', draggable: 'false' }) as HTMLImageElement : null;
      const pic = h('div', { class: 'bin-pic' }, img ?? icon(m.kind === 'audio' ? 'volume' : m.kind === 'image' ? 'custom' : 'film', 22),
        m.duration && m.kind !== 'image' ? h('span', { class: 'bin-dur' }, dur(m.duration)) : null,
        m.problem ? h('span', { class: 'bin-warn', title: m.problem }, '!') : !m.ready ? h('span', { class: 'bin-wait' }, '…') : null);
      const card = h('div', { class: `bin-item ${m.kind}${m.problem ? ' bad' : ''}`, 'data-media': m.id, title: about(m), draggable: 'true', tabindex: '0' }, pic, h('div', { class: 'bin-name' }, m.name));
      card.addEventListener('dragstart', (e) => { binDrag.m = m; e.dataTransfer?.setData('text/x-cf-media', m.id); if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy'; });
      card.addEventListener('dragend', () => { binDrag.m = null; });
      card.addEventListener('dblclick', () => openClip(m));
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.stopPropagation(); openClip(m); } else if (e.key === 'Delete' && !e.shiftKey) { e.stopPropagation(); remove(m); } });
      scrub(m, img, pic);
      return card;
    }) : [h('div', { class: 'bin-empty' }, media.length ? 'Nothing matches' : 'Import media or drop files and folders here: videos, sound and pictures')]));
  };
  /** Take a clip out of the project (the file itself stays). */
  function remove(m: Media) { const i = media.indexOf(m); if (i < 0) return; const why = inUse(m); if (why) { tell(why); return; } media.splice(i, 1); forget(m); draw(); }
  function add(files: File[]): Media[] {
    const added: Media[] = [];
    for (const f of files) {
      if (media.some((m) => m.file.name === f.name && m.file.size === f.size && m.file.lastModified === f.lastModified)) continue;   // already in
      const m = newMedia(f); media.push(m); added.push(m);
      void probe(m).then(draw);
    }
    draw(); return added;
  }
  draw();
  return { el, add, find: (id: string) => media.find((m) => m.id === id), redraw: draw };
}
