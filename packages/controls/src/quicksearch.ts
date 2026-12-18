// Quick search, the same box in every app (Shift+/; the app's actions key opens it on Actions): every command, tool, panel
// and Preferences page, and whatever else the app gives it (layers, settings in Properties, Library assets…). Typing filters
// (every word must match, in the name or where it is); ↑ ↓ choose, Enter runs, Tab steps through the kinds, Esc closes.
// Recent picks come first. The app gives the entries; nothing here knows what they do.
import { h } from './dom';

export interface QuickEntry {
  label: string;
  /** Where it is ("Edit", "Layers › Group 1", "Properties › Brush"). */
  path: string;
  /** Its shortcut, shown as keys ("Ctrl+D"). */
  key?: string;
  run: () => void;
  /** Can't run now (shown dimmed, never run). */
  disabled?: boolean;
  /** An icon (an SVG element) or a picture's address. */
  icon?: SVGElement | null;
  thumb?: string;
  /** Which tab finds it (default 'action'). */
  kind?: string;
}
export interface QuickKind { k: string; l: string }
export interface QuickSearchOptions {
  entries: () => QuickEntry[];
  /** The tabs (All first). Default: All and Actions. */
  kinds?: QuickKind[];
  /** The tab it opens on. */
  kind?: string;
  placeholder?: string;
  /** Recent picks, kept by the app (the newest first). */
  recent?: { get: () => string[]; set: (list: string[]) => void };
  /** The search icon (an SVG element). */
  searchIcon?: SVGElement | null;
  /** Keys as people press them ("%" → "Shift+5"). */
  show?: (key: string) => string;
}

const DEFAULT_KINDS: QuickKind[] = [{ k: 'all', l: 'All' }, { k: 'action', l: 'Actions' }];
const idOf = (e: QuickEntry) => e.path + '›' + e.label;

/** Every word must be found; earlier and whole-word hits in the name rank higher, recent picks first. */
function score(e: QuickEntry, words: string[], rec: string[]): number | null {
  const name = e.label.toLowerCase(), all = (e.path + ' ' + e.label).toLowerCase(); let s = 0;
  for (const w of words) { const i = name.indexOf(w); if (i >= 0) s += i === 0 ? 30 : /\W/.test(name[i - 1]) ? 20 : 10; else if (all.includes(w)) s += 3; else return null; }
  const r = rec.indexOf(idOf(e)); if (r >= 0) s += 40 - r;
  return s - (e.disabled ? 50 : 0);
}

let openEl: HTMLElement | null = null;
/** Is the box open? */
export const quickSearchOpen = () => !!openEl;

export function openQuickSearch(o: QuickSearchOptions) {
  if (openEl) { (openEl.querySelector('input') as HTMLInputElement).select(); return; }
  const KINDS = o.kinds ?? DEFAULT_KINDS, show = o.show ?? ((k: string) => k);
  const all = o.entries(); for (const e of all) e.kind ??= 'action';
  const rec = o.recent?.get() ?? [];
  let sel = 0, shown: QuickEntry[] = [], kind = o.kind && KINDS.some((k) => k.k === o.kind) ? o.kind : 'all';
  const input = h('input', { class: 'qs-in', type: 'text', placeholder: o.placeholder ?? 'Search commands, tools and panels…', spellcheck: 'false', 'aria-label': 'Quick search', title: 'Type to find; Enter runs the one picked' }) as HTMLInputElement;
  const chips = h('div', { class: 'qs-kinds', role: 'tablist' }, ...KINDS.map((k) => h('button', {
    class: 'qs-kind', type: 'button', 'data-k': k.k, title: k.k === 'all' ? 'Search everything (Tab: next kind)' : `Search only ${k.l.toLowerCase()} (Tab: next kind)`,
    onclick: () => { kind = k.k; sel = 0; draw(); input.focus(); },
  }, k.l)));
  const list = h('div', { class: 'qs-list', role: 'listbox' });
  const back = h('div', { class: 'qs-back' });
  const foot = h('div', { class: 'qs-foot' }, h('kbd', {}, '↑'), h('kbd', {}, '↓'), ' choose · ', ...(KINDS.length > 1 ? [h('kbd', {}, 'Tab'), ' kind · '] : []), h('kbd', {}, 'Enter'), ' run · ', h('kbd', {}, 'Esc'), ' close');
  const box = h('div', { class: 'qs', role: 'dialog', 'aria-label': 'Quick search' }, h('div', { class: 'qs-top' }, h('span', { class: 'qs-ic' }, o.searchIcon ?? null), input), KINDS.length > 1 ? chips : null, list, foot);
  const close = () => { back.remove(); box.remove(); openEl = null; };
  const run = (e: QuickEntry | undefined) => {
    if (!e || e.disabled) return; close();
    o.recent?.set([idOf(e), ...(o.recent.get()).filter((x) => x !== idOf(e))].slice(0, 12));
    setTimeout(() => e.run(), 0);
  };
  const keycaps = (k: string) => show(k.split(/\s*·\s*/)[0]).split(/\+(?!$)/).map((x) => h('kbd', {}, x));
  const draw = () => {
    const words = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const pool = kind === 'all' ? (words.length ? all : all.filter((e) => e.kind === 'action')) : all.filter((e) => e.kind === kind);
    chips.querySelectorAll<HTMLElement>('.qs-kind').forEach((b) => b.classList.toggle('on', b.dataset.k === kind));
    shown = (words.length ? pool.map((e) => ({ e, s: score(e, words, rec) })).filter((x): x is { e: QuickEntry; s: number } => x.s !== null).sort((a, b) => b.s - a.s).map((x) => x.e)
      : [...rec.map((k) => pool.find((e) => idOf(e) === k)).filter((e): e is QuickEntry => !!e), ...pool.filter((e) => !rec.includes(idOf(e)))]).slice(0, 80);
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    list.replaceChildren(...(shown.length ? shown.map((e, i) => h('div', {
      class: 'qs-it' + (i === sel ? ' on' : '') + (e.disabled ? ' dis' : ''), role: 'option', title: e.disabled ? `${e.label}: not now` : e.label,
      onclick: () => run(e), onpointermove: () => { if (sel !== i) { sel = i; mark(); } },
    }, e.thumb ? h('span', { class: 'qs-iic qs-th' }, h('img', { src: e.thumb, alt: '', loading: 'lazy' })) : h('span', { class: 'qs-iic' }, e.icon ? e.icon.cloneNode(true) : null),
    h('span', { class: 'qs-l' }, e.label), h('span', { class: 'qs-p' }, e.path), e.key ? h('span', { class: 'qs-k' }, ...keycaps(e.key)) : h('span')))
      : [h('div', { class: 'qs-none' }, 'Nothing matches')]));
  };
  const mark = () => { list.querySelectorAll('.qs-it').forEach((x, i) => x.classList.toggle('on', i === sel)); (list.children[sel] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' }); };
  input.addEventListener('input', () => { sel = 0; draw(); });
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(shown.length - 1, sel + 1); mark(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); mark(); }
    else if (e.key === 'PageDown') { e.preventDefault(); sel = Math.min(shown.length - 1, sel + 8); mark(); }
    else if (e.key === 'PageUp') { e.preventDefault(); sel = Math.max(0, sel - 8); mark(); }
    else if (e.key === 'Enter') { e.preventDefault(); run(shown[sel]); }
    else if (e.key === 'Tab' && KINDS.length > 1) { e.preventDefault(); const i = KINDS.findIndex((k) => k.k === kind); kind = KINDS[(i + (e.shiftKey ? KINDS.length - 1 : 1)) % KINDS.length].k; sel = 0; draw(); }
  });
  back.addEventListener('pointerdown', close);
  document.body.append(back, box); openEl = box; draw(); input.focus();
}

/** A menu tree walked into entries (an app's menu bar): `items` gives each menu's rows. */
export interface MenuRow { label?: string; run?: () => void; disabled?: boolean; key?: string; icon?: SVGElement | null; sub?: () => MenuRow[] }
export function menuEntries(menus: Record<string, () => MenuRow[]>, maxDepth = 2): QuickEntry[] {
  const out: QuickEntry[] = [];
  const walk = (items: MenuRow[], path: string, depth: number) => {
    for (const it of items) {
      if (!it.label) continue;
      if (it.sub) { if (depth < maxDepth) { try { walk(it.sub(), `${path} › ${it.label}`, depth + 1); } catch { /* a menu that can't be built now */ } } continue; }
      if (it.run) out.push({ label: it.label.replace(/…$/, ''), path, key: it.key, run: it.run, disabled: it.disabled, icon: it.icon });
    }
  };
  for (const [name, f] of Object.entries(menus)) { try { walk(f(), name, 0); } catch { /* */ } }
  return out;
}

/** Entries that differ only by where they are found once are kept once. */
export function uniqueEntries(list: QuickEntry[]): QuickEntry[] {
  const seen = new Set<string>();
  return list.filter((e) => { const k = idOf(e); if (!e.label || seen.has(k)) return false; seen.add(k); return true; });
}
