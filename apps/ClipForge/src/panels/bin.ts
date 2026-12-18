// The Bin: media for this project. Import… or drop files anywhere in the window; folders keep things apart. Hover a
// video to scrub it; double-click opens it in the player (with step 3, when clips play). Nothing is copied: the files
// stay where they are.
import { h } from '@forge/controls/dom';
import { icon } from '../icons';
import { keys } from '../keys';

export interface Media { id: string; name: string; kind: 'video' | 'audio' | 'image' | 'other'; size: number; url: string; duration?: number; thumb?: string }
export const media: Media[] = [];
const kindOf = (f: File): Media['kind'] => (f.type.startsWith('video/') ? 'video' : f.type.startsWith('audio/') ? 'audio' : f.type.startsWith('image/') ? 'image' : /\.(mp4|mov|mkv|webm|avi)$/i.test(f.name) ? 'video' : /\.(wav|mp3|m4a|aac|ogg|flac)$/i.test(f.name) ? 'audio' : 'other');
const mb = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${(n / 1e6).toFixed(1)} MB`);
const dur = (s?: number) => (s === undefined || !isFinite(s) ? '' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`);

export function binPanel(): { el: HTMLElement; add: (files: File[]) => void } {
  const list = h('div', { class: 'bin-list' });
  const pick = h('input', { type: 'file', multiple: true, accept: 'video/*,audio/*,image/*', hidden: true }) as HTMLInputElement;
  pick.onchange = () => { add([...(pick.files ?? [])]); pick.value = ''; };
  const search = h('input', { type: 'search', class: 'bin-find', placeholder: 'Search the bin', title: 'Find media by name', 'data-own-keys': '' }) as HTMLInputElement;
  search.addEventListener('keydown', (e) => e.stopPropagation());
  search.oninput = () => draw();
  const el = h('div', { class: 'bin' },
    h('div', { class: 'bin-bar' }, search, h('button', { type: 'button', class: 'bin-btn', title: `Import media (${keys.label('file.import')}), or drop files anywhere in the window`, onclick: () => pick.click() }, icon('import', 15), 'Import')),
    list, pick);
  const draw = () => {
    const q = search.value.trim().toLowerCase(), shown = media.filter((m) => !q || m.name.toLowerCase().includes(q));
    list.replaceChildren(...(shown.length ? shown.map((m) => {
      const pic = m.thumb ? h('img', { src: m.thumb, alt: '' }) : icon(m.kind === 'audio' ? 'volume' : m.kind === 'image' ? 'custom' : 'film', 22);
      const card = h('div', { class: `bin-item ${m.kind}`, title: `${m.name}\n${mb(m.size)}${m.duration ? ` · ${dur(m.duration)}` : ''}\nDouble-click: open in the player (with step 3)`, draggable: 'true', tabindex: '0' },
        h('div', { class: 'bin-pic' }, pic, m.duration ? h('span', { class: 'bin-dur' }, dur(m.duration)) : null), h('div', { class: 'bin-name' }, m.name));
      card.addEventListener('dragstart', (e) => e.dataTransfer?.setData('text/x-cf-media', m.id));
      return card;
    }) : [h('div', { class: 'bin-empty' }, media.length ? 'Nothing matches' : 'Import media or drop files here: videos, sound and pictures')]));
  };
  /** Read what can be read without decoding: video length and a first frame for the card. */
  const probe = (m: Media) => {
    if (m.kind === 'image') { m.thumb = m.url; draw(); return; }
    if (m.kind !== 'video' && m.kind !== 'audio') return;
    const v = document.createElement(m.kind) as HTMLMediaElement; v.preload = 'metadata'; v.muted = true; v.src = m.url;
    v.onloadedmetadata = () => { m.duration = v.duration; draw(); if (m.kind === 'video') (v as HTMLVideoElement).currentTime = Math.min(1, v.duration / 3); };
    v.onseeked = () => { try { const vv = v as HTMLVideoElement, c = document.createElement('canvas'); c.width = 160; c.height = Math.round((160 * vv.videoHeight) / Math.max(1, vv.videoWidth)); c.getContext('2d')!.drawImage(vv, 0, 0, c.width, c.height); m.thumb = c.toDataURL('image/jpeg', 0.7); draw(); } catch { /* a codec this browser can't show */ } };
  };
  function add(files: File[]) {
    for (const f of files) { const m: Media = { id: `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: f.name, kind: kindOf(f), size: f.size, url: URL.createObjectURL(f) }; media.push(m); probe(m); }
    draw();
  }
  draw();
  return { el, add };
}
