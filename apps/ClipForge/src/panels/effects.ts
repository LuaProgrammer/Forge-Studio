// The Effects library: video effects, transitions, sound effects and titles, with a search. Drag one onto a clip or a cut
// (what it lands on lights up), or double-click it to add it to the selected clips. They go on clips, so they work from
// step 6; until then they say so.
import { h } from '@forge/controls/dom';
import { icon } from '../icons';

const GROUPS: [string, string, string[]][] = [
  ['Video effects', 'effects', ['Blur', 'Sharpen', 'Color correct', 'Brightness and contrast', 'Crop', 'Transform', 'Zoom to region', 'Mirror', 'Vignette']],
  ['Transitions', 'transition', ['Cross dissolve', 'Dip to black', 'Dip to white', 'Wipe', 'Push', 'Zoom']],
  ['Sound', 'volume', ['Volume', 'Fade in', 'Fade out', 'Noise removal', 'EQ']],
  ['Titles', 'title', ['Basic title', 'Lower third', 'Captions']],
];
export function effectsPanel(tell: (msg: string) => void): { el: HTMLElement } {
  const search = h('input', { type: 'search', class: 'fx-find', placeholder: 'Search effects', title: 'Find an effect, transition or title', 'data-own-keys': '' }) as HTMLInputElement;
  search.addEventListener('keydown', (e) => e.stopPropagation());
  const list = h('div', { class: 'fx-list' });
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    list.replaceChildren(...GROUPS.flatMap(([g, ic, items]) => {
      const hits = items.filter((x) => !q || x.toLowerCase().includes(q) || g.toLowerCase().includes(q));
      if (!hits.length) return [];
      return [h('div', { class: 'fx-group' }, g), ...hits.map((name) => {
        const row = h('div', { class: 'fx-item', draggable: 'true', tabindex: '0', title: `${name}: drag onto a clip${g === 'Transitions' ? ' or a cut' : ''}, or double-click to add it to the selected clips` }, icon(ic, 15), h('span', {}, name));
        row.addEventListener('dragstart', (e) => e.dataTransfer?.setData('text/x-cf-effect', name));
        row.addEventListener('dblclick', () => tell(`${name} goes on clips: effects work from step 6 (clips come first)`));
        return row;
      })];
    }));
  };
  search.oninput = draw; draw();
  return { el: h('div', { class: 'fx' }, h('div', { class: 'fx-bar' }, search), list) };
}
