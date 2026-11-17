// The Align & Distribute controls (Inkscape's dialog), shared by the Align section of Properties and the Transform &
// Align panel. Their settings (relative to, as group, gap) are app-wide, so menu commands and task-bar buttons follow
// them too.
import type { Editor } from '../core/editor';
import { ALIGN_DEFAULTS, ALIGN_TO, alignSelection, distributeSelection, exchangePositions, randomizePositions, removeOverlaps, type AlignMode, type AlignSettings, type AlignTo, type DistMode } from '../core/align';
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import { evalMath } from './mathfield';
import { PREFS, setPrefs } from './prefs';

export const alignSettings = (): AlignSettings => ({ ...ALIGN_DEFAULTS, ...(PREFS.align ?? {}) });
const save = (p: Partial<AlignSettings>) => setPrefs({ align: { ...alignSettings(), ...p } });

/** What the menu's Object › Align commands (and task-bar buttons) do: the same settings as the Align section. */
export function alignNow(ed: Editor, mode: AlignMode) { alignSelection(ed.store, mode, alignSettings()); }

export function alignControls(ed: Editor): HTMLElement {
  const s = ed.store;
  const btn = (icon: IconName, title: string, fn: () => void) => h('button', { class: 'icon-btn', title, onclick: fn }, svgIcon(ICONS[icon]));
  const al = (m: AlignMode, icon: IconName, t: string) => btn(icon, t, () => alignSelection(s, m, alignSettings()));
  const di = (m: DistMode, icon: IconName, t: string) => btn(icon, t, () => distributeSelection(s, m, alignSettings()));
  const to = h('select', { class: 'al-to' }, ...ALIGN_TO.map(([v, l]) => h('option', { value: v }, l)));
  to.value = alignSettings().to;
  to.onchange = () => save({ to: to.value as AlignTo });
  const grp = h('button', { class: `icon-btn${alignSettings().asGroup ? ' active' : ''}`, title: 'Move the selection as a group' }, svgIcon(ICONS.group));
  grp.onclick = () => { const v = !alignSettings().asGroup; save({ asGroup: v }); grp.classList.toggle('active', v); };
  const gap = h('input', { type: 'number', value: String(alignSettings().gap), class: 'al-gap', title: 'Gap for Make gaps and Remove overlaps' });
  gap.onkeydown = (e) => e.stopPropagation();
  gap.onchange = () => { const v = evalMath(gap.value); if (v !== null) save({ gap: v }); };
  const lab = (t: string) => h('div', { class: 'al-h' }, t);
  return h('div', { class: 'al' },
    h('div', { class: 'al-row' }, h('span', { class: 'al-l' }, 'Relative to'), to, grp),
    lab('Align'),
    h('div', { class: 'al-grid' },
      al('leftOut', 'alignLOut', 'Right edges of objects to the left edge of the anchor'), al('left', 'alignL', 'Align left edges'), al('hcenter', 'alignHC', 'Center on vertical axis'), al('right', 'alignR', 'Align right edges'), al('rightOut', 'alignROut', 'Left edges of objects to the right edge of the anchor'),
      al('topOut', 'alignTOut', 'Bottom edges of objects to the top edge of the anchor'), al('top', 'alignT', 'Align top edges'), al('vcenter', 'alignVC', 'Center on horizontal axis'), al('bottom', 'alignB', 'Align bottom edges'), al('bottomOut', 'alignBOut', 'Top edges of objects to the bottom edge of the anchor')),
    lab('Distribute'),
    h('div', { class: 'al-grid' },
      di('left', 'distL', 'Even spacing between left edges'), di('hcenter', 'distH', 'Even spacing between centers horizontally'), di('right', 'distR', 'Even spacing between right edges'), di('hgap', 'gapH', 'Equal horizontal gaps'),
      btn('gapH', 'Make horizontal gaps this size', () => distributeSelection(s, 'hgap', alignSettings(), true)),
      di('top', 'distT', 'Even spacing between top edges'), di('vcenter', 'distV', 'Even spacing between centers vertically'), di('bottom', 'distB', 'Even spacing between bottom edges'), di('vgap', 'gapV', 'Equal vertical gaps'),
      btn('gapV', 'Make vertical gaps this size', () => distributeSelection(s, 'vgap', alignSettings(), true))),
    h('div', { class: 'al-row' }, h('span', { class: 'al-l' }, 'Gap'), gap, h('span', { class: 'pv' }, 'px')),
    lab('Rearrange'),
    h('div', { class: 'al-row' },
      btn('exchange', 'Exchange positions (in selection order)', () => exchangePositions(s)),
      btn('randomize', 'Randomize positions', () => randomizePositions(s)),
      btn('overlaps', 'Remove overlaps (keeps the gap)', () => removeOverlaps(s, alignSettings()))));
}
