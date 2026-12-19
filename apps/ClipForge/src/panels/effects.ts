// The Effects library: video effects, transitions, sound and titles, with a search. Drag one onto a clip on the Timeline
// (a transition onto a cut; what it will land on lights up), or double-click it to add it to the selected clips (a
// transition goes on the cut nearest the playhead; a title goes in at the playhead).
import { h } from '@forge/controls/dom';
import { icon } from '../icons';
import { MOTION_PRESETS } from '../motionpresets';

export type ItemKind = 'fx' | 'motion' | 'transition' | 'sound' | 'afx' | 'title' | 'caption' | 'anim' | 'later';
export interface Item { id: string; name: string; kind: ItemKind; tip: string }
export const GROUPS: [string, string, Item[]][] = [
  ['Video effects', 'effects', [
    { id: 'blur', name: 'Blur', kind: 'fx', tip: 'Softens the picture' }, { id: 'sharpen', name: 'Sharpen', kind: 'fx', tip: 'Crisper edges' },
    { id: 'color', name: 'Color correct', kind: 'fx', tip: 'Exposure, contrast, saturation and white balance' }, { id: 'bc', name: 'Brightness and contrast', kind: 'fx', tip: 'Simple brightness and contrast' },
    { id: 'crop', name: 'Crop', kind: 'motion', tip: 'Every clip can be cropped: Properties › Motion › Crop' }, { id: 'transform', name: 'Transform', kind: 'motion', tip: 'Every clip has position, zoom and rotation: Properties › Motion' },
    { id: 'zoomRegion', name: 'Zoom to region', kind: 'motion', tip: 'Zoom and Position in Properties › Motion (keyframe them to move in)' },
    { id: 'mirror', name: 'Mirror', kind: 'fx', tip: 'Flips the picture' }, { id: 'vignette', name: 'Vignette', kind: 'fx', tip: 'Darker corners' },
  ]],
  ['Transitions', 'transition', [
    { id: 'dissolve', name: 'Cross dissolve', kind: 'transition', tip: 'One picture fades into the next' }, { id: 'dipBlack', name: 'Dip to black', kind: 'transition', tip: 'Fades to black, then up into the next' },
    { id: 'dipWhite', name: 'Dip to white', kind: 'transition', tip: 'Fades to white, then into the next' }, { id: 'wipe', name: 'Wipe', kind: 'transition', tip: 'The next picture wipes across from the left' },
    { id: 'push', name: 'Push', kind: 'transition', tip: 'The next picture pushes the last one out' }, { id: 'zoom', name: 'Zoom', kind: 'transition', tip: 'The next picture zooms in as it fades in' },
  ]],
  ['Sound', 'volume', [
    { id: 'volume', name: 'Volume', kind: 'sound', tip: 'Every sound clip has Volume and Pan: Properties › Sound' }, { id: 'fadeIn', name: 'Fade in', kind: 'sound', tip: 'The sound comes up over the first second' },
    { id: 'fadeOut', name: 'Fade out', kind: 'sound', tip: 'The sound goes quiet over the last second' },
    { id: 'denoise', name: 'Noise removal', kind: 'afx', tip: 'Turns down steady background noise: hum, hiss, fans, room tone' }, { id: 'eq', name: 'EQ', kind: 'afx', tip: 'Bass, middle and treble, and a low cut for rumble' },
    { id: 'normalize', name: 'Normalize', kind: 'sound', tip: 'Sets Volume so the loudest moment reaches −1 dB' },
  ]],
  ['Titles', 'title', [
    { id: 'title', name: 'Basic title', kind: 'title', tip: 'Big words in the middle of the frame' }, { id: 'lower', name: 'Lower third', kind: 'title', tip: 'A name and what they do, on a band low on the left' },
    { id: 'caption', name: 'Captions', kind: 'caption', tip: 'A caption at the playhead (the Captions track)' },
  ]],
  ['Animations (MotionForge)', 'motion', MOTION_PRESETS.map((x) => ({ id: x.id, name: x.name, kind: 'anim' as const, tip: `${x.tip}. Drawn as vectors; change its words in Properties, or the whole animation in MotionForge` }))],
];
export const itemOf = (id: string) => GROUPS.flatMap((g) => g[2]).find((i) => i.id === id);
/** The item being dragged (the Timeline lights up what it would land on). */
export const fxDrag: { item: Item | null } = { item: null };

export function effectsPanel(apply: (item: Item) => void): { el: HTMLElement } {
  const search = h('input', { type: 'search', class: 'fx-find', placeholder: 'Search effects', title: 'Find an effect, transition or title', 'data-own-keys': '' }) as HTMLInputElement;
  search.addEventListener('keydown', (e) => e.stopPropagation());
  const list = h('div', { class: 'fx-list' });
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    list.replaceChildren(...GROUPS.flatMap(([g, ic, items]) => {
      const hits = items.filter((x) => !q || x.name.toLowerCase().includes(q) || g.toLowerCase().includes(q));
      if (!hits.length) return [];
      return [h('div', { class: 'fx-group' }, g), ...hits.map((it) => {
        const how = it.kind === 'transition' ? 'drag onto a cut, or double-click (the cut nearest the playhead)' : it.kind === 'title' || it.kind === 'caption' || it.kind === 'anim' ? 'double-click: at the playhead (or drag it onto a track)' : it.kind === 'later' ? '' : 'drag onto a clip, or double-click to add it to the selected clips';
        const row = h('div', { class: `fx-item${it.kind === 'later' ? ' later' : ''}`, draggable: it.kind === 'later' ? 'false' : 'true', tabindex: '0', 'data-fx': it.id, title: `${it.name}: ${it.tip}${how ? `\n${how[0].toUpperCase()}${how.slice(1)}` : ''}` }, icon(ic, 15), h('span', {}, it.name));
        row.addEventListener('dragstart', (e) => { fxDrag.item = it; e.dataTransfer?.setData('text/x-cf-effect', it.id); if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy'; });
        row.addEventListener('dragend', () => { fxDrag.item = null; });
        row.addEventListener('dblclick', () => apply(it));
        row.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.stopPropagation(); apply(it); } });
        return row;
      })];
    }));
  };
  search.oninput = draw; draw();
  return { el: h('div', { class: 'fx' }, h('div', { class: 'fx-bar' }, search), list) };
}
