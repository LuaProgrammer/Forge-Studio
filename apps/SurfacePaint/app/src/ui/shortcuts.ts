// Keyboard shortcuts: every command has a default key that the shortcut editor (Edit › Preferences) can change.
import { KeySets, shortcutsEditor as sharedEditor } from '@forge/controls/shortcuts';

export interface Command { id: string; label: string; group: string; keys: string[]; run: (e: KeyboardEvent) => void; when?: () => boolean }
const cmds: Command[] = [];
let custom: Record<string, string[]> = {};
try { custom = JSON.parse(localStorage.getItem('sp.keys') || '{}'); } catch { /* */ }

export function registerCommands(list: Command[]) { cmds.length = 0; cmds.push(...list, ...extra); }
/** Commands extensions add (they come and go while the app runs; registerCommands keeps them). */
const extra: Command[] = [];
export function addExtraCommand(c: Command) { removeExtraCommand(c.id); extra.push(c); cmds.push(c); }
export function removeExtraCommand(id: string) { for (const l of [extra, cmds]) { const i = l.findIndex((x) => x.id === id); if (i >= 0) l.splice(i, 1); } }
export const commands = () => cmds;
export const keysOf = (c: Command) => custom[c.id] ?? c.keys;
export function setKeys(id: string, keys: string[] | null) {
  if (keys === null) delete custom[id]; else custom[id] = keys;
  try { localStorage.setItem('sp.keys', JSON.stringify(custom)); } catch { /* */ }
}
export function resetKeys() { keySets.resetAll(); }

/** Presets: SurfacePaint's own keys and sets saved under a name, on top of the changes (sp.keys). */
const BUILT_IN = 'surfacepaint';
const readJSON = (k: string) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
export const keySets = new KeySets({
  builtIn: () => [{ id: BUILT_IN, name: 'SurfacePaint' }],
  defaults: (_base, id) => cmds.find((c) => c.id === id)?.keys ?? [],
  load: () => ({ preset: localStorage.getItem('sp.keyset') || BUILT_IN, over: custom, saved: readJSON('sp.keysets') ?? {} }),
  save: (st) => {
    custom = { ...st.over };
    try {
      if (Object.keys(custom).length) localStorage.setItem('sp.keys', JSON.stringify(custom)); else localStorage.removeItem('sp.keys');
      if (st.preset === BUILT_IN) localStorage.removeItem('sp.keyset'); else localStorage.setItem('sp.keyset', st.preset);
      if (Object.keys(st.saved).length) localStorage.setItem('sp.keysets', JSON.stringify(st.saved)); else localStorage.removeItem('sp.keysets');
    } catch { /* */ }
  },
});

const CODE: Record<string, string> = { BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Semicolon: ';', Quote: "'", Backquote: '`', Space: 'Space' };
/** "Ctrl+Shift+G" style name of a key press (by physical key, so Shift does not change it). */
export function comboOf(e: KeyboardEvent): string | null {
  const c = e.code; let k: string | null = null;
  if (/^Key[A-Z]$/.test(c)) k = c.slice(3);
  else if (/^Digit\d$/.test(c)) k = c.slice(5);
  else if (/^Numpad\d$/.test(c)) k = c.slice(6);
  else if (/^F\d{1,2}$/.test(c)) k = c;
  else if (CODE[c]) k = CODE[c];
  else if (['Delete', 'Backspace', 'Enter', 'Escape', 'Tab', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Insert'].includes(e.key)) k = e.key;
  if (!k) return null;
  return [(e.ctrlKey || e.metaKey) && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', k].filter(Boolean).join('+');
}
/** Run the command bound to this key press. Returns true when one ran. */
export function dispatch(e: KeyboardEvent): boolean {
  if (e.defaultPrevented) return false; // a panel already handled this key
  const combo = comboOf(e); if (!combo) return false;
  for (const c of cmds) if (keysOf(c).includes(combo) && (!c.when || c.when())) { e.preventDefault(); c.run(e); return true; }
  return false;
}
export const keyLabel = (id: string) => { const c = cmds.find((x) => x.id === id); return c ? keysOf(c).join(' · ') : ''; };
/** What a menu shows as an item's shortcut: the current binding of its command (by id, or by the default key it was
 *  written with), so menus follow the keys you set in Preferences. */
export function menuKey(cmd?: string, key?: string, label = ''): string {
  const show = (ks: string[]) => ks.map((k) => k.replace(/\+/g, ' ')).join(' · ');
  if (cmd) { const c = cmds.find((x) => x.id === cmd); return c ? show(keysOf(c)) : key || ''; }
  if (!key) return '';
  const k = key.trim().replace(/\s+/g, '+'); const all = cmds.filter((x) => x.keys.includes(k));
  // several commands share a default key in different places: the one whose name matches the menu item
  const c = all.length === 1 ? all[0] : all.find((x) => x.label.toLowerCase() === label.toLowerCase()) || null;
  return c ? show(keysOf(c)) : key;
}

/** The shortcut editor, the one every app shares (packages/controls/src/shortcuts.ts). */
export function shortcutEditor(): HTMLElement {
  return sharedEditor({
    rows: () => cmds.map((c) => ({ id: c.id, label: c.label, group: c.group, keys: () => keysOf(c), set: (ks: string[]) => setKeys(c.id, ks), changed: () => keySets.changed(c.id), reset: () => keySets.reset(c.id) })),
    comboOf, sets: keySets, resetAll: () => keySets.resetAll(),
  });
}
