// Picture slots: a picture's thumbnail and name in a big box. Click it to pick another from the Library in a floating
// panel, × takes the picture away, and pictures from the shelf can be dropped on it. Used wherever a tool or layer
// takes one picture (decal image, brush shape, projection, screen stencil, generator tile and input pictures).
import { h } from '../util';
import { icon } from './icons';
import { iconBtn } from './widgets';
import { library } from '../io/library';
import { api } from '../io/api';
import { openPicker, type PickItem } from '../library/assetpicker';
import { ASSET_MIME } from '../layers/layerspanel';

/** The Library's alphas and decals as picker items. */
export function libraryPictures(): PickItem[] {
  return [...(library.index?.alphas || []).map((a) => ({ id: a.id, name: a.name, group: 'Alphas', thumb: api.libUrl(a.path), icon: 'alpha' })),
    ...(library.index?.decals || []).map((a) => ({ id: a.id, name: a.name, group: 'Decals', thumb: api.libUrl(a.path), icon: 'decal' }))];
}
/** Pictures in the floating picker, by group (the Library's alphas and decals unless other items are given). */
export function pickLibraryPicture(anchor: HTMLElement, onPick: (id: string) => void, current?: string | null, title = 'Pictures', items?: PickItem[]) {
  const list = items || libraryPictures(); const groups = [...new Set(list.map((x) => x.group))];
  openPicker(anchor, { title, items: list, current: current ?? null, onPick, tabs: true, groups, empty: 'No pictures yet. Put them in <span class="mono">Library\\Custom Imports\\Alphas</span> or <span class="mono">Decals</span>.' });
}
export interface PictureSlotOpts {
  url?: string | null; name?: string; sub?: string; current?: string | null; onPick: (id: string) => void; onClear?: () => void;
  title?: string; empty?: string; extra?: HTMLElement | null; items?: () => PickItem[]; pickerTitle?: string; emptyIcon?: string;
  /** A slim row instead of the big box. */
  compact?: boolean;
  /** Files dropped on it from the computer (pictures, drawings). */
  onFiles?: (f: File) => void;
}
export function pictureSlot(o: PictureSlotOpts) {
  const has = !!o.url;
  const clear = has && o.onClear ? iconBtn('close', 'Take the picture away', () => o.onClear!()) : null;
  const slot = h('div.slot.pick' + (has ? '' : '.empty') + (o.compact ? '.compact' : ''), { role: 'button', tabindex: 0, title: (o.title || 'Click to pick a picture from the Library') + (o.onFiles ? ' · drop one from the shelf or from your computer' : ' · drop one from the shelf') },
    h('span.slot-thumb.checker', {}, has ? h('img', { src: o.url!, alt: '' }) : h('span', { html: icon(o.emptyIcon || 'srcImage', o.compact ? 16 : 20) })),
    h('div.slot-text', {}, h('div.slot-name', { text: has ? o.name || 'Picture' : o.empty || 'No picture' }), h('div.slot-sub', { text: o.sub || (has ? 'Click to change' : 'Click to pick one from the Library') })),
    h('div.row.tight', {}, o.extra || '', clear || '', h('span.slot-more', { html: icon('chevronDown', 11) })));
  const all = () => (o.items ? o.items() : libraryPictures());
  const open = (e: Event) => { if ((e.target as HTMLElement).closest('button')) return; pickLibraryPicture(slot, o.onPick, o.current, o.pickerTitle || 'Pictures', all()); };
  slot.addEventListener('click', open); slot.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(e); } });
  slot.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes(ASSET_MIME) || (o.onFiles && e.dataTransfer?.types.includes('Files'))) { e.preventDefault(); e.stopPropagation(); slot.classList.add('drop'); } });
  slot.addEventListener('dragleave', () => slot.classList.remove('drop'));
  slot.addEventListener('drop', (e) => { slot.classList.remove('drop'); const f = o.onFiles ? e.dataTransfer?.files?.[0] : null; if (f) { e.preventDefault(); e.stopPropagation(); o.onFiles!(f); return; } const id = e.dataTransfer?.getData(ASSET_MIME) || ''; const hit = all().find((x) => x.id === id || x.id === id + ':color'); if (hit) { e.preventDefault(); e.stopPropagation(); o.onPick(hit.id); } });
  return slot;
}
