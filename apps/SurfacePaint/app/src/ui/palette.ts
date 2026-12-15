// Command palette (Ctrl+Shift+P): one search box for every menu command, tool and shortcut command, panel and
// Preferences page. Typing filters (every word must match, in the name or its menu path); Enter runs the top one.
import { h } from '../util';
import { icon } from './icons';
import { commands, keysOf } from './shortcuts';
import { panelList, showPanel } from './dock';
import type { MenuItem } from './widgets';

interface Entry { label: string; path: string; key: string; run: () => void; disabled?: boolean; icon?: string }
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
export function openPalette() {
  if (openEl) { (openEl.querySelector('input') as HTMLInputElement).select(); return; }
  const all = entries(); const rec = recent(); let sel = 0; let shown: Entry[] = [];
  const input = h('input.cmdp-in', { type: 'text', placeholder: 'Search commands, tools, panels and settings…', spellcheck: 'false', 'aria-label': 'Search commands' }) as HTMLInputElement;
  const list = h('div.cmdp-list', { role: 'listbox' });
  const back = h('div.cmdp-back'); const box = h('div.cmdp', { role: 'dialog', 'aria-label': 'Command palette' }, h('div.cmdp-top', {}, h('span.cmdp-ic', { html: icon('search', 15) }), input), list, h('div.cmdp-foot', { html: '<kbd>↑</kbd><kbd>↓</kbd> choose · <kbd>Enter</kbd> run · <kbd>Esc</kbd> close' }));
  const close = () => { back.remove(); box.remove(); openEl = null; };
  const run = (e: Entry | undefined) => {
    if (!e || e.disabled) return; close();
    const k = e.path + '›' + e.label; const r = [k, ...recent().filter((x) => x !== k)].slice(0, 12); try { localStorage.setItem(RECENT, JSON.stringify(r)); } catch { /* */ }
    setTimeout(() => e.run(), 0);
  };
  const draw = () => {
    const q = input.value.trim().toLowerCase(); const words = q.split(/\s+/).filter(Boolean);
    shown = (words.length ? all.map((e) => ({ e, s: score(e, words, rec) })).filter((x) => x.s >= 0).sort((a, b) => b.s - a.s).map((x) => x.e)
      : [...rec.map((k) => all.find((e) => e.path + '›' + e.label === k)).filter((e): e is Entry => !!e), ...all.filter((e) => !rec.includes(e.path + '›' + e.label))]).slice(0, 60);
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    list.replaceChildren(...(shown.length ? shown.map((e, i) => h('div.cmdp-it' + (i === sel ? '.on' : '') + (e.disabled ? '.dis' : ''), { role: 'option', onclick: () => run(e), onpointermove: () => { if (sel !== i) { sel = i; mark(); } } },
      h('span.cmdp-iic', { html: e.icon ? icon(e.icon, 14) : '' }), h('span.cmdp-l', { text: e.label }), h('span.cmdp-p', { text: e.path }), e.key ? h('span.cmdp-k', { html: e.key.split(/\s*·\s*/)[0].split('+').map((k) => `<kbd>${k}</kbd>`).join('') }) : ''))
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
  });
  back.addEventListener('pointerdown', close);
  document.body.append(back, box); openEl = box; draw(); input.focus();
}
