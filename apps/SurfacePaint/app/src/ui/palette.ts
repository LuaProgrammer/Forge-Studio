// Quick search (Shift+/; Ctrl+Shift+P opens it on Actions): one box for every menu command, tool, shortcut command, panel and
// Preferences page, the layers of the texture set (with masks, effects and decals), the settings in Properties, and the
// Library's assets. Typing filters (every word must match, in the name or where it is); Enter runs the top one;
// Tab steps through the kinds (All, Actions, Layers, Settings, Assets).
import { h } from '../util';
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
interface Entry { label: string; path: string; key: string; run: () => void; disabled?: boolean; icon?: string; kind?: Kind; thumb?: string }
const KINDS: { k: 'all' | Kind; l: string }[] = [{ k: 'all', l: 'All' }, { k: 'action', l: 'Actions' }, { k: 'layer', l: 'Layers' }, { k: 'setting', l: 'Settings' }, { k: 'asset', l: 'Assets' }];
let menusOf: (() => Record<string, () => MenuItem[]>) | null = null;
let prefsOpen: ((tab?: string) => void) | null = null;
const PREF_TABS: [string, string][] = [['interface', 'Interface'], ['editing', 'Editing'], ['viewport', 'Viewport'], ['files', 'Files'], ['keys', 'Shortcuts']];
/** Where the palette gets the menus (the menu bar's, built fresh so enabled states are current) and Preferences. */
export function paletteSources(menus: () => Record<string, () => MenuItem[]>, prefs: (tab?: string) => void) { menusOf = menus; prefsOpen = prefs; }
const RECENT = 'sp.palette.recent';
const recent = (): string[] => { try { return JSON.parse(localStorage.getItem(RECENT) || '[]'); } catch { return []; } };

function entries(): Entry[] {
  const out: Entry[] = []; const seen = new Set<string>();
  const add = (e: Entry) => { const k = e.path + '›' + e.label; if (seen.has(k) || !e.label) return; seen.add(k); out.push(e); };
  const walk = (items: MenuItem[], path: string, depth: number) => {
    for (const it of items) {
      if (it.sep || it.head || !it.label) continue;
      if (it.sub) { if (depth < 2) { try { walk(it.sub(), path + ' › ' + it.label, depth + 1); } catch { /* */ } } continue; }
      if (it.run) add({ label: it.label.replace(/…$/, ''), path, key: (it.key || '').replace(/ /g, '+'), run: it.run, disabled: it.disabled, icon: it.icon });
    }
  };
  if (menusOf) for (const [name, f] of Object.entries(menusOf())) { try { walk(f(), name, 0); } catch { /* */ } }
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
  return out;
}
/** Every word must be found; earlier and whole-word hits in the name rank higher, recent picks first. */
function score(e: Entry, words: string[], rec: string[]) {
  const name = e.label.toLowerCase(), all = (e.path + ' ' + e.label).toLowerCase(); let s = 0;
  for (const w of words) { const i = name.indexOf(w); if (i >= 0) s += i === 0 ? 30 : /\W/.test(name[i - 1]) ? 20 : 10; else if (all.includes(w)) s += 3; else return -1; }
  const r = rec.indexOf(e.path + '›' + e.label); if (r >= 0) s += 40 - r;
  return s - (e.disabled ? 50 : 0);
}
let openEl: HTMLElement | null = null;
let lastKind: 'all' | Kind = 'all';
export function openPalette(kind: 'all' | Kind = 'all') {
  if (openEl) { (openEl.querySelector('input') as HTMLInputElement).select(); return; }
  const all = entries(); const rec = recent(); let sel = 0; let shown: Entry[] = []; lastKind = kind;
  const input = h('input.cmdp-in', { type: 'text', placeholder: 'Search actions, tools, layers, settings and assets…', spellcheck: 'false', 'aria-label': 'Quick search' }) as HTMLInputElement;
  const chips = h('div.cmdp-kinds', { role: 'tablist' }, ...KINDS.map((k) => h('button.cmdp-kind', { type: 'button', 'data-k': k.k, title: k.k === 'all' ? 'Search everything (Tab: next kind)' : `Search only ${k.l.toLowerCase()} (Tab: next kind)`, text: k.l,
    onclick: () => { lastKind = k.k; sel = 0; draw(); input.focus(); } })));
  const list = h('div.cmdp-list', { role: 'listbox' });
  const back = h('div.cmdp-back'); const box = h('div.cmdp', { role: 'dialog', 'aria-label': 'Quick search' }, h('div.cmdp-top', {}, h('span.cmdp-ic', { html: icon('search', 15) }), input), chips, list, h('div.cmdp-foot', { html: '<kbd>↑</kbd><kbd>↓</kbd> choose · <kbd>Tab</kbd> kind · <kbd>Enter</kbd> run · <kbd>Esc</kbd> close' }));
  const close = () => { back.remove(); box.remove(); openEl = null; };
  const run = (e: Entry | undefined) => {
    if (!e || e.disabled) return; close();
    const k = e.path + '›' + e.label; const r = [k, ...recent().filter((x) => x !== k)].slice(0, 12); try { localStorage.setItem(RECENT, JSON.stringify(r)); } catch { /* */ }
    setTimeout(() => e.run(), 0);
  };
  const draw = () => {
    const q = input.value.trim().toLowerCase(); const words = q.split(/\s+/).filter(Boolean);
    const pool = lastKind === 'all' ? (words.length ? all : all.filter((e) => e.kind === 'action')) : all.filter((e) => e.kind === lastKind);
    chips.querySelectorAll<HTMLElement>('.cmdp-kind').forEach((b) => b.classList.toggle('on', b.dataset.k === lastKind));
    shown = (words.length ? pool.map((e) => ({ e, s: score(e, words, rec) })).filter((x) => x.s >= 0).sort((a, b) => b.s - a.s).map((x) => x.e)
      : [...rec.map((k) => pool.find((e) => e.path + '›' + e.label === k)).filter((e): e is Entry => !!e), ...pool.filter((e) => !rec.includes(e.path + '›' + e.label))]).slice(0, 80);
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    list.replaceChildren(...(shown.length ? shown.map((e, i) => h('div.cmdp-it' + (i === sel ? '.on' : '') + (e.disabled ? '.dis' : ''), { role: 'option', onclick: () => run(e), onpointermove: () => { if (sel !== i) { sel = i; mark(); } } },
      (e.thumb ? h('span.cmdp-iic.cmdp-th', {}, h('img', { src: e.thumb, alt: '', loading: 'lazy' })) : h('span.cmdp-iic', { html: e.icon ? icon(e.icon, 14) : '' })), h('span.cmdp-l', { text: e.label }), h('span.cmdp-p', { text: e.path }), e.key ? h('span.cmdp-k', { html: e.key.split(/\s*·\s*/)[0].split('+').map((k) => `<kbd>${k}</kbd>`).join('') }) : ''))
      : [h('div.cmdp-none', { text: 'Nothing matches' })]));
  };
  const mark = () => { list.querySelectorAll('.cmdp-it').forEach((x, i) => x.classList.toggle('on', i === sel)); (list.children[sel] as HTMLElement)?.scrollIntoView({ block: 'nearest' }); };
  input.addEventListener('input', () => { sel = 0; draw(); });
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(shown.length - 1, sel + 1); mark(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); mark(); }
    else if (e.key === 'Enter') { e.preventDefault(); run(shown[sel]); }
    else if (e.key === 'Tab') { e.preventDefault(); const i = KINDS.findIndex((k) => k.k === lastKind); lastKind = KINDS[(i + (e.shiftKey ? KINDS.length - 1 : 1)) % KINDS.length].k; sel = 0; draw(); }
  });
  back.addEventListener('pointerdown', close);
  document.body.append(back, box); openEl = box; draw(); input.focus();
}
