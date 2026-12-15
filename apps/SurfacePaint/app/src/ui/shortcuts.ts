// Keyboard shortcuts: every command has a default key that the shortcut editor (Edit › Preferences) can change.
import { h } from '../util';

export interface Command { id: string; label: string; group: string; keys: string[]; run: (e: KeyboardEvent) => void; when?: () => boolean }
const cmds: Command[] = [];
let custom: Record<string, string[]> = {};
try { custom = JSON.parse(localStorage.getItem('sp.keys') || '{}'); } catch { /* */ }

export function registerCommands(list: Command[]) { cmds.length = 0; cmds.push(...list); }
export const commands = () => cmds;
export const keysOf = (c: Command) => custom[c.id] ?? c.keys;
export function setKeys(id: string, keys: string[] | null) {
  if (keys === null) delete custom[id]; else custom[id] = keys;
  try { localStorage.setItem('sp.keys', JSON.stringify(custom)); } catch { /* */ }
}
export function resetKeys() { custom = {}; try { localStorage.removeItem('sp.keys'); } catch { /* */ } }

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

/** The shortcut editor: one row per command; click a key box and press the new key (Backspace clears, Esc cancels). */
export function shortcutEditor(): HTMLElement {
  const box = h('div.keyed');
  const render = () => {
    box.innerHTML = '';
    const groups = [...new Set(cmds.map((c) => c.group))];
    for (const g of groups) {
      box.appendChild(h('div.sub-h', { text: g }));
      for (const c of cmds.filter((x) => x.group === g)) {
        const ks = keysOf(c); const changed = !!custom[c.id];
        const btnK = h('button.key-box' + (changed ? '.changed' : ''), { type: 'button', title: 'Click, then press the new key. Backspace removes it, Esc cancels.', text: ks.join(' · ') || '—' });
        btnK.addEventListener('click', () => {
          btnK.textContent = 'Press a key…'; btnK.classList.add('listening');
          const onKey = (e: KeyboardEvent) => {
            e.preventDefault(); e.stopPropagation();
            if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
            window.removeEventListener('keydown', onKey, true);
            if (e.key === 'Escape') { render(); return; }
            if (e.key === 'Backspace' && !e.ctrlKey && !e.shiftKey && !e.altKey) { setKeys(c.id, []); render(); return; }
            const k = comboOf(e); if (!k) { render(); return; }
            // a key belongs to one command: take it from any other
            for (const o of cmds) if (o !== c && keysOf(o).includes(k)) setKeys(o.id, keysOf(o).filter((x) => x !== k));
            setKeys(c.id, [k]); render();
          };
          window.addEventListener('keydown', onKey, true);
        });
        const reset = changed ? h('button.ib.mini', { type: 'button', title: 'Back to ' + (c.keys.join(' · ') || 'no key'), html: '↺', onclick: () => { setKeys(c.id, null); render(); } }) : h('span');
        box.appendChild(h('div.key-row', {}, h('span.key-lab', { text: c.label }), btnK, reset));
      }
    }
  };
  render();
  return box;
}
