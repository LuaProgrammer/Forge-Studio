// Quick search (Shift+/; Ctrl+Shift+P opens it on Actions): one box for every menu command, tool, shortcut command, panel and
// Preferences page, the layers of the texture set (with masks, effects and decals), the settings in Properties, and the
// Library's assets. Typing filters (every word must match, in the name or where it is); Enter runs the top one;
// Tab steps through the kinds (All, Actions, Layers, Settings, Assets).
import { openQuickSearch, menuEntries, uniqueEntries, type QuickEntry } from '@forge/controls/quicksearch';
import { icon } from './icons';
import { commands, keysOf } from './shortcuts';
import { panelList, showPanel } from './dock';
import type { MenuItem } from './widgets';
import { S, Layer } from '../core/state';
import { library } from '../io/library';
import { api } from '../io/api';
import * as C from './commands';
import { DEC, selectDecal, type Decal } from '../decals/decals';
import { settingEntries, revealSetting } from './properties';

type Kind = 'action' | 'layer' | 'setting' | 'asset';
/** An entry as this file builds it (icons by name); `entries()` turns the names into SVGs for the shared box. */
interface Entry { label: string; path: string; key: string; run: () => void; disabled?: boolean; icon?: string; kind?: Kind; thumb?: string }
const svg = (name?: string): SVGElement | null => { if (!name) return null; const d = document.createElement('span'); d.innerHTML = icon(name, 14); return d.firstElementChild as SVGElement | null; };
const KINDS: { k: 'all' | Kind; l: string }[] = [{ k: 'all', l: 'All' }, { k: 'action', l: 'Actions' }, { k: 'layer', l: 'Layers' }, { k: 'setting', l: 'Settings' }, { k: 'asset', l: 'Assets' }];
let menusOf: (() => Record<string, () => MenuItem[]>) | null = null;
let prefsOpen: ((tab?: string) => void) | null = null;
const PREF_TABS: [string, string][] = [['interface', 'Interface'], ['editing', 'Editing'], ['viewport', 'Viewport'], ['files', 'Files'], ['keys', 'Shortcuts']];
/** Where the palette gets the menus (the menu bar's, built fresh so enabled states are current) and Preferences. */
export function paletteSources(menus: () => Record<string, () => MenuItem[]>, prefs: (tab?: string) => void) { menusOf = menus; prefsOpen = prefs; }
const RECENT = 'sp.palette.recent';
const recent = (): string[] => { try { return JSON.parse(localStorage.getItem(RECENT) || '[]'); } catch { return []; } };

function entries(): QuickEntry[] {
  const out: Entry[] = []; const seen = new Set<string>();
  const add = (e: Entry) => { const k = e.path + '›' + e.label; if (seen.has(k) || !e.label) return; seen.add(k); out.push(e); };
  if (menusOf) for (const e of menuEntries(menusOf() as any)) add({ label: e.label, path: e.path, key: (e.key || '').replace(/ /g, '+'), run: e.run, disabled: e.disabled, icon: e.icon as unknown as string });
  for (const c of commands()) { if (c.when && !c.when()) continue; add({ label: c.label, path: c.group, key: keysOf(c).join(' · '), run: () => c.run(new KeyboardEvent('keydown')) }); }
  for (const p of panelList()) add({ label: p.title, path: 'Panels', key: '', run: () => showPanel(p.id), icon: 'display' });
  for (const [id, name] of PREF_TABS) add({ label: name + ' settings', path: 'Preferences', key: '', run: () => prefsOpen?.(id), icon: 'settings' });
  for (const e of out) e.kind ??= 'action';
  // the layers of this texture set, their masks, effects and decals
  const walkL = (ls: Layer[], path: string) => {
    for (const L of [...ls].reverse()) {
      const where = path ? 'Layers › ' + path : 'Layers';
      add({ kind: 'layer', label: L.name, path: where, key: '', icon: L.type === 'folder' ? 'folder' : L.type === 'fill' ? 'fillLayer' : 'paintLayer', run: () => C.select(L) });
      if (L.mask) {
        add({ kind: 'layer', label: 'Mask', path: where + ' › ' + L.name, key: '', icon: 'mask', run: () => C.select(L, 'mask') });
        for (const e of L.mask.effects) add({ kind: 'layer', label: e.name || e.type, path: where + ' › ' + L.name + ' › Mask', key: '', icon: 'gen', run: () => C.select(L, 'mask', e.id) });
      }
      for (const [d, e] of [...(((L as any).decals as Decal[]) || []).map((d) => [d, null] as const), ...(L.mask?.effects || []).flatMap((e) => (((e as any).decals as Decal[]) || []).map((d) => [d, e] as const))])
        add({ kind: 'layer', label: d.name, path: where + ' › ' + L.name + (e ? ' › Mask' : '') + ' · decal', key: '', icon: d.src.kind === 'text' ? 'text' : 'decal',
          run: () => { if (e) C.select(L, 'mask', e.id); else C.select(L); if (S.tool !== 'decal') C.setTool('decal'); selectDecal(d); } });
      if ((L as any).children) walkL((L as any).children, path ? path + ' › ' + L.name : L.name);
    }
  };
  if (S.mode === 'paint') walkL(S.layers, '');
  // what Properties shows now (folded or behind another tab too)
  for (const x of settingEntries()) add({ kind: 'setting', label: x.label, path: 'Properties › ' + x.where, key: '', icon: 'sliders', run: () => revealSetting(x) });
  // the Library
  const I = library.index; const lib = (p: string) => api.libUrl(p);
  if (I) {
    for (const m of I.materials) add({ kind: 'asset', label: m.name, path: 'Assets › Materials · adds a fill layer', key: '', icon: 'sphere', thumb: (m as any).thumb ? lib((m as any).thumb) : undefined, run: () => C.addMaterialLayer(m) });
    for (const m of I.smart || []) add({ kind: 'asset', label: m.name, path: 'Assets › Smart materials · adds a folder', key: '', icon: 'smart', run: () => void C.addSmart(m) });
    for (const m of I.smartmasks || []) add({ kind: 'asset', label: m.name, path: 'Assets › Smart masks · on the selected layer', key: '', icon: 'mask', run: () => C.applySmartMask((m as any).doc) });
    for (const m of I.brushes || []) add({ kind: 'asset', label: m.name, path: 'Assets › Brush presets', key: '', icon: 'brush', run: () => C.applyBrushPreset((m as any).doc) });
    for (const m of I.alphas) add({ kind: 'asset', label: m.name, path: 'Assets › Alphas · brush shape', key: '', icon: 'alpha', thumb: lib(m.path), run: () => void C.setBrushAlpha(m) });
    for (const m of I.decals) add({ kind: 'asset', label: m.name, path: 'Assets › Decals · the decal’s picture', key: '', icon: 'decal', thumb: lib(m.path),
      run: () => { if (S.tool !== 'decal') C.setTool('decal'); C.setDecalImage({ url: lib(m.path), rel: m.path, name: m.name, useAlpha: m.id.startsWith('decal') }, C.decalKit(m)); } });
  }
  return uniqueEntries(out.map((e) => ({ ...e, icon: svg(e.icon) })));
}
export function openPalette(kind: 'all' | Kind = 'all') {
  openQuickSearch({
    entries, kinds: KINDS, kind, searchIcon: svg('search'),
    placeholder: 'Search actions, tools, layers, settings and assets…',
    recent: { get: recent, set: (r) => { try { localStorage.setItem(RECENT, JSON.stringify(r)); } catch { /* */ } } },
  });
}
