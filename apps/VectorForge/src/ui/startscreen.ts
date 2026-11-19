// Start screen (SurfacePaint-style): covers the window under the menu bar. New from a preset (yours first), recent
// projects with a search, open a file, and whether it shows when the app opens. Esc or any choice closes it.
import { BRAND } from '../brand';
import { listProjects, type ProjectEntry } from '../io/project';
import { DOC_PRESETS, type DocSpec } from './dialogs';
import { h, svgIcon } from './dom';
import { ICONS } from './icons';
import { PREFS, setPrefs } from './prefs';
import type { Unit } from '../core/units';

export interface StartHooks {
  newDoc: (spec?: Partial<DocSpec>) => void;
  newDialog: () => void;
  openProject: (name: string) => void;
  openFile: () => void;
  /** Open a recently used file by its path. */
  openRecent: (path: string) => void;
}

let shown: HTMLElement | null = null;
export const startScreenOpen = () => !!shown;
export function closeStartScreen() { shown?.remove(); shown = null; }

export async function startScreen(host: HTMLElement, hooks: StartHooks) {
  closeStartScreen();
  const go = (f: () => void) => () => { closeStartScreen(); f(); };
  const presets = [...(PREFS.docPresets ?? []).map((p) => ({ group: 'Yours', name: p.name, w: p.w, h: p.h, unit: p.unit as Unit })), ...DOC_PRESETS.map((p) => ({ ...p, unit: 'px' as Unit }))];
  const tile = (p: (typeof presets)[number]) => {
    const k = 34 / Math.max(p.w, p.h);
    return h('button', { class: 'ss-tile', title: `${p.w} × ${p.h} px`, onclick: go(() => hooks.newDoc({ width: p.w, height: p.h, unit: p.unit, name: undefined })) },
      h('span', { class: 'ss-pv' }, h('i', { style: { width: `${Math.max(4, p.w * k)}px`, height: `${Math.max(4, p.h * k)}px` } })),
      h('b', {}, p.name), h('span', {}, `${p.w} × ${p.h}${p.group === 'Yours' ? ` · ${p.unit}` : ''}`));
  };
  const find = h('input', { type: 'search', class: 'ss-find', placeholder: 'Search projects…' });
  find.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Escape') closeStartScreen(); };
  const recent = h('div', { class: 'ss-recent' }, h('p', { class: 'hint' }, 'Loading…'));
  let items: ProjectEntry[] = [];
  const fill = () => {
    const q = find.value.trim().toLowerCase();
    const files = (PREFS.recentFiles ?? []).filter((p) => !q || p.toLowerCase().includes(q));
    const list = items.filter((p) => !q || p.name.toLowerCase().includes(q));
    const fileRows = files.map((p) => h('button', { class: 'ss-proj', title: p, onclick: go(() => hooks.openRecent(p)) },
      svgIcon(ICONS.folder, 16), h('b', {}, p.split(/[\\/]/).pop() ?? p), h('span', { class: 'ss-path' }, p), h('span', {}, '')));
    recent.replaceChildren(...fileRows, ...(list.length ? list.map((p) => h('button', { class: 'ss-proj', onclick: go(() => hooks.openProject(p.name)) },
      svgIcon(ICONS.docSetup, 16), h('b', {}, p.name), h('span', {}, new Date(p.modified).toLocaleString()), h('span', {}, `${(p.size / 1024).toFixed(1)} KB`)))
      : fileRows.length ? [] : [h('p', { class: 'hint' }, items.length ? 'No project matches.' : 'Nothing saved yet. Ctrl+S saves the document where you choose.')]));
  };
  find.oninput = fill;
  const atStart = h('input', { type: 'checkbox' });
  atStart.checked = PREFS.startScreen !== false;
  atStart.onchange = () => setPrefs({ startScreen: atStart.checked });
  const groups = [...new Set(presets.map((p) => p.group))];
  const el = h('div', { class: 'start' },
    h('aside', { class: 'ss-side' },
      h('div', { class: 'ss-brand' }, h('span', { class: 'ss-logo' }, BRAND.badge), h('div', {}, h('b', {}, BRAND.name), h('span', {}, 'Vector UI for Roblox'))),
      h('button', { class: 'btn primary ss-big', onclick: go(hooks.newDialog) }, svgIcon(ICONS.newDoc, 14), 'New document…'),
      h('button', { class: 'btn ss-big', onclick: go(hooks.openFile) }, svgIcon(ICONS.folder, 14), 'Open file…'),
      h('span', { style: { flex: '1' } }),
      h('label', { class: 'check' }, atStart, h('span', {}, 'Show when the app opens')),
      h('button', { class: 'btn ss-big', onclick: () => closeStartScreen(), title: 'Esc' }, 'Close')),
    h('main', { class: 'ss-main' },
      h('h3', {}, 'New from a preset'),
      ...groups.map((g) => h('div', { class: 'ss-group' }, h('h4', {}, g), h('div', { class: 'ss-tiles' }, ...presets.filter((p) => p.group === g).map(tile)))),
      h('div', { class: 'ss-rhead' }, h('h3', {}, 'Recent projects'), find),
      recent));
  el.tabIndex = -1;
  el.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeStartScreen(); } };
  host.append(el);
  shown = el;
  el.focus();
  try { items = await listProjects(); } catch { /* no storage */ }
  fill();
}
