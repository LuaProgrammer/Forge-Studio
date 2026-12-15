// Save As, step one: pick the format (VectorForge, SVG, PDF, PNG…). Windows' save window can't tell the app which
// file type was picked in its list, so the format is chosen here first; the save window then offers only that type
// and the file gets its extension. The last format picked is remembered.
import { SAVE_FORMATS, type SaveFormat } from '../io/save-formats';
import { h } from './dom';
import { modal } from './dialogs';
import { PREFS, setPrefs } from './prefs';

const GROUPS: [string, SaveFormat[]][] = [
  ['Editable (opens again as it is)', ['vforge', 'svg']],
  ['Vector', ['pdf', 'ai', 'eps', 'svgz', 'dxf', 'emf', 'wmf']],
  ['Picture', ['png', 'jpg', 'webp', 'tiff', 'bmp', 'psd', 'ico']],
];

export function pickSaveFormat(title: string, name: string, current: SaveFormat | null, done: (f: SaveFormat | null) => void) {
  let pick: SaveFormat = current ?? (PREFS.saveFormat as SaveFormat | undefined) ?? 'vforge';
  const file = h('div', { class: 'sf-file' });
  const paint = () => {
    const f = SAVE_FORMATS.find((x) => x.id === pick)!;
    file.textContent = `${name}.${f.ext[0]}`;
    list.querySelectorAll<HTMLElement>('.sf-it').forEach((b) => b.classList.toggle('on', b.dataset.id === pick));
  };
  let close = () => {}, settled = false;
  const go = () => { settled = true; setPrefs({ saveFormat: pick }); close(); done(pick); };
  const list = h('div', { class: 'sf-list' }, ...GROUPS.flatMap(([g, ids]) => [h('div', { class: 'sf-head' }, g), ...ids.map((id) => {
    const f = SAVE_FORMATS.find((x) => x.id === id)!;
    const b = h('button', { class: 'sf-it', title: f.lossless ? 'Keeps everything: opens again exactly as it is' : 'A copy of the art in this format (layers, live effects and settings are not kept)' }, h('b', {}, `.${f.ext[0]}`), h('span', {}, f.name));
    b.dataset.id = id;
    b.onclick = () => { pick = id; paint(); };
    b.ondblclick = () => { pick = id; go(); };
    return b;
  })]));
  const body = h('div', { class: 'sf' }, list, h('div', { class: 'sf-foot' }, file, h('span', { style: { flex: '1' } }),
    h('button', { class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: go }, 'Save…')));
  body.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
  // Closed any other way (Cancel, ×, Esc): nothing is saved.
  close = modal(title, body, { dock: false, onClose: () => { if (!settled) { settled = true; done(null); } } });
  paint();
  (list.querySelector('.sf-it.on') as HTMLElement | null)?.focus();
}
