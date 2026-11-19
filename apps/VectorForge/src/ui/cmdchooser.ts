// Choose commands (and, for the task bar, properties) to pin: every command in the app, searchable, grouped by menu,
// with its icon and shortcut. Used by the commands bar and the contextual task bar.
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import type { Keymap } from './keymap';
import { modal } from './dialogs';

export interface PropItem { id: string; label: string; icon: IconName }
/** Properties that can sit on the task bar as live fields. */
export const PROP_ITEMS: PropItem[] = [
  { id: 'prop:x', label: 'X position', icon: 'select' }, { id: 'prop:y', label: 'Y position', icon: 'select' },
  { id: 'prop:w', label: 'Width', icon: 'transform' }, { id: 'prop:h', label: 'Height', icon: 'transform' },
  { id: 'prop:rot', label: 'Rotation', icon: 'rotateT' }, { id: 'prop:opacity', label: 'Opacity', icon: 'transparency' },
  { id: 'prop:stroke', label: 'Stroke width', icon: 'stroke' },
  { id: 'prop:fill', label: 'Fill color', icon: 'paintSolid' }, { id: 'prop:strokeColor', label: 'Stroke color', icon: 'stroke' },
  { id: 'prop:radius', label: 'Corner radius (all corners)', icon: 'roundrect' }, { id: 'prop:corners', label: 'Each corner (four radius boxes)', icon: 'cornerTL' },
  { id: 'prop:rTL', label: 'Top left corner', icon: 'cornerTL' }, { id: 'prop:rTR', label: 'Top right corner', icon: 'cornerTL' },
  { id: 'prop:rBR', label: 'Bottom right corner', icon: 'cornerTL' }, { id: 'prop:rBL', label: 'Bottom left corner', icon: 'cornerTL' },
  { id: 'prop:blur', label: 'Blur', icon: 'transparency' },
];

export function commandChooser(title: string, keys: Keymap, icons: Record<string, IconName>, current: string[], save: (ids: string[]) => void, withProps = false) {
  const on = new Set(current);
  let tab: 'cmd' | 'prop' = 'cmd';
  const find = h('input', { type: 'search', placeholder: 'Search commands…', class: 'cc-find', spellcheck: 'false' });
  find.onkeydown = (e) => e.stopPropagation();
  const list = h('div', { class: 'cc-list' });
  const tabs = h('div', { class: 'xp-tabs xp-main' });
  const count = h('span', { class: 'hint' });
  const row = (id: string, label: string, icon: IconName | undefined, sub: string) => {
    const c = h('input', { type: 'checkbox' });
    c.checked = on.has(id);
    c.onchange = () => { if (c.checked) on.add(id); else on.delete(id); count.textContent = `${on.size} pinned`; };
    const k = keys.label(id);
    return h('label', { class: 'cc-row' }, c, icon ? svgIcon(ICONS[icon], 15) : h('i', { class: 'cc-noicon' }), h('span', {}, label), h('small', {}, sub), k ? h('kbd', {}, k) : null);
  };
  const fill = () => {
    const q = find.value.trim().toLowerCase();
    tabs.replaceChildren(...([['cmd', 'Commands'], ...(withProps ? [['prop', 'Properties']] : [])] as ['cmd' | 'prop', string][]).map(([k, l]) =>
      h('button', { class: `xp-tab${tab === k ? ' on' : ''}`, onclick: () => { tab = k; fill(); } }, l)));
    if (tab === 'prop') { list.replaceChildren(...PROP_ITEMS.filter((p) => !q || p.label.toLowerCase().includes(q)).map((p) => row(p.id, p.label, p.icon, 'field'))); return; }
    const acts = [...keys.actions.values()].filter((a) => !q || `${a.cat} ${a.label}`.toLowerCase().includes(q));
    const cats = [...new Set(acts.map((a) => a.cat))];
    list.replaceChildren(...cats.flatMap((c) => [h('div', { class: 'cc-cat' }, c), ...acts.filter((a) => a.cat === c).map((a) => row(a.id, a.label.replace(/…$/, ''), icons[a.id], ''))]));
  };
  find.oninput = fill;
  fill();
  count.textContent = `${on.size} pinned`;
  const ok = () => { save([...current.filter((id) => on.has(id)), ...[...on].filter((id) => !current.includes(id))]); close(); };
  const close = modal(title, h('div', { class: 'cc' }, tabs, find, list,
    h('div', { class: 'row' }, count, h('span', { style: { flex: '1' } }), h('button', { class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: ok }, 'OK'))));
  find.focus();
}
