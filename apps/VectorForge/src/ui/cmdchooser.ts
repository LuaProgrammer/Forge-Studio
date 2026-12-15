// Choose commands (and, for the task bar, properties) to pin: every command in the app, searchable, grouped by menu,
// with its icon and shortcut. Used by the commands bar and the contextual task bar.
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import type { Keymap } from './keymap';
import { modal } from './dialogs';
import { Dropdown } from '@forge/controls/dropdown';
import { TOOL_META } from './toolbox';
import type { ToolId } from '../core/editor';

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
  { id: 'prop:miter', label: 'Miter limit', icon: 'joinMiter' },
  { id: 'prop:fontSize', label: 'Font size (text)', icon: 'text' }, { id: 'prop:lineHeight', label: 'Line height (text)', icon: 'text' }, { id: 'prop:tracking', label: 'Tracking (text)', icon: 'text' },
];

/** Every command has an icon: the menu's own, the tool's, or one that fits its kind. */
export function commandIcon(id: string, cat: string, icons: Record<string, IconName>): IconName {
  if (icons[id]) return icons[id];
  if (id.startsWith('tool.')) { const t = TOOL_META[id.slice(5) as ToolId]; if (t) return t.icon; }
  const rules: [RegExp, IconName][] = [
    [/^select\.(all|allLayers)$/, 'selectAll'], [/^select\.none$/, 'deselect'], [/^select\.invert$/, 'exchange'], [/^select\.(next|prev)$/, 'select'], [/^select\.same/, 'swatches'],
    [/raise|top$/, 'raiseTop'], [/lower|bottom$/, 'lowerBottom'], [/rot90CCW|rotCCW/, 'rotCCW'], [/rot90CW|rotCW/, 'rotCW'], [/grow/, 'outset'], [/shrink/, 'inset'],
    [/unlock/, 'unlock'], [/lock/, 'lock'], [/showAll/, 'eye'], [/hide/, 'eyeOff'], [/clipRelease|maskRelease/, 'clipMask'], [/unlinkClone/, 'unlink'], [/selectOriginal/, 'target'],
    [/pasteStyle/, 'paste'], [/file\.close/, 'close'], [/saveAs|download|exportPNG|exportSVG|exportInkscape/, 'download'], [/Template/, 'docSetup'], [/docProps/, 'docSetup'],
    [/prefs/, 'settings'], [/install/, 'download'], [/nextDoc|prevDoc/, 'chevrons'], [/snapshot/i, 'duplicate'], [/zoom100/, 'zoomT'], [/zoom/, 'zoomT'],
    [/pixelGrid|showGrid|isoGrid/, 'grid'], [/rulers/, 'guides'], [/help\.start/, 'home'], [/paint\.swap/, 'swap'], [/paint\.default/, 'none'], [/^panel\./, 'properties'],
    [/^align\./, 'align'], [/^dist/, 'distH'], [/^layer\./, 'layers'], [/^path\./, 'path'], [/^ext\./, 'pathEffects'], [/^view\./, 'eye'],
  ];
  for (const [re, ic] of rules) if (re.test(id)) return ic;
  const byCat: Record<string, IconName> = { File: 'folder', Edit: 'edit', Select: 'select', Object: 'group', Path: 'path', View: 'eye', Window: 'workspace', Help: 'info', Extensions: 'pathEffects', Tools: 'select', Layer: 'layers', Text: 'text' };
  return byCat[cat] ?? 'settings';
}

/**
 * Pick commands (and, for the task bar, properties) to pin. Search on top, a category filter beside it (All by
 * default, where everything is listed under bold section headings), the list scrolls, Cancel / OK stay at the bottom.
 */
export function commandChooser(title: string, keys: Keymap, icons: Record<string, IconName>, current: string[], save: (ids: string[]) => void, withProps = false, live = false, onClose?: () => void) {
  const on = new Set(current);
  const find = h('input', { type: 'search', placeholder: 'Search commands and properties…', class: 'cmdc-find', spellcheck: 'false' });
  find.onkeydown = (e) => e.stopPropagation();
  const list = h('div', { class: 'cmdc-list' });
  const count = h('span', { class: 'hint' });
  const acts = [...keys.actions.values()];
  const cats = [...new Set(acts.map((a) => a.cat))];
  const PROPS = 'Properties';
  const allCats = [...(withProps ? [PROPS] : []), ...cats];
  let cat = 'All';
  const filter = new Dropdown({ options: [{ value: 'All', label: 'All' }, ...allCats.map((c) => ({ value: c, label: c }))], value: 'All', editable: false, cls: 'cmdc-cat', title: 'Show one category', onChange: (v) => { cat = v; fill(); } });
  const row = (id: string, label: string, icon: IconName, sub: string) => {
    const c = h('input', { type: 'checkbox' });
    c.checked = on.has(id);
    c.onchange = () => { if (c.checked) on.add(id); else on.delete(id); count.textContent = `${on.size} pinned`; if (live) { save(picked()); changed = true; } };
    const k = keys.label(id);
    return h('label', { class: 'cmdc-row' }, c, svgIcon(ICONS[icon], 15), h('span', {}, label), h('small', {}, sub), k ? h('kbd', {}, k) : h('span', {}));
  };
  const head = (t: string) => h('div', { class: 'cmdc-head' }, t);
  const fill = () => {
    const q = find.value.trim().toLowerCase();
    const out: HTMLElement[] = [];
    for (const c of allCats) {
      if (cat !== 'All' && cat !== c) continue;
      const rows = c === PROPS
        ? PROP_ITEMS.filter((p) => !q || p.label.toLowerCase().includes(q)).map((p) => row(p.id, p.label, p.icon, 'field'))
        : acts.filter((a) => a.cat === c && (!q || `${a.cat} ${a.label}`.toLowerCase().includes(q))).map((a) => row(a.id, a.label.replace(/…$/, ''), commandIcon(a.id, a.cat, icons), ''));
      if (rows.length) out.push(head(c), ...rows);
    }
    list.replaceChildren(...(out.length ? out : [h('p', { class: 'hint cmdc-empty' }, 'Nothing matches.')]));
  };
  find.oninput = fill;
  fill();
  count.textContent = `${on.size} pinned`;
  // Live (the commands bar): every tick shows on the bar at once; Cancel puts the bar back as it was.
  const picked = () => [...current.filter((id) => on.has(id)), ...[...on].filter((id) => !current.includes(id))];
  let changed = false;
  const ok = () => { save(picked()); changed = false; close(); };
  const cancel = () => { if (live && changed) save([...current]); changed = false; close(); };
  const close = modal(title, h('div', { class: 'cmdc' },
    h('div', { class: 'cmdc-top' }, find, filter.el),
    list,
    h('div', { class: 'cmdc-foot' }, count, h('span', { style: { flex: '1' } }), h('button', { class: 'btn', onclick: cancel }, live ? 'Undo changes' : 'Cancel'), h('button', { class: 'btn primary', onclick: ok }, live ? 'Done' : 'OK'))), { onClose });
  find.focus();
}
