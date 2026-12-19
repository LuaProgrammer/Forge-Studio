// Commands and their keys. Every command is one entry (menus, quick search, the shortcuts editor and the keyboard read
// it). Keys come from a preset: Premiere Pro's first (the user's decision), and sets saved under a name in Preferences ›
// Keyboard (packages/controls/src/shortcuts.ts). Changes on top of a preset are kept in PREFS.keys.
import { displayKey, KeySets } from '@forge/controls/shortcuts';
import type { MenuKeys } from '@forge/controls/menu';
import { PREFS, setPrefs } from './prefs';

export interface Command { id: string; label: string; cat: string; run: () => void; enabled?: () => boolean; why?: () => string; check?: () => boolean; icon?: string }

/** Premiere Pro's keys (Windows) for what ClipForge has. */
export const PREMIERE: Record<string, string[]> = {
  'file.new': ['Ctrl+Alt+N'], 'file.open': ['Ctrl+O'], 'file.save': ['Ctrl+S'], 'file.saveAs': ['Ctrl+Shift+S'], 'file.relink': [], 'file.import': ['Ctrl+I'], 'file.export': ['Ctrl+M'], 'file.revealExport': [], 'file.home': [],
  'edit.undo': ['Ctrl+Z'], 'edit.redo': ['Ctrl+Shift+Z'], 'edit.selectAll': ['Ctrl+A'], 'edit.deselect': ['Ctrl+Shift+A'], 'edit.prefs': ['Ctrl+,'], 'edit.keys': ['Ctrl+Alt+K'],
  'tool.select': ['V'], 'tool.razor': ['C'], 'tool.ripple': ['B'], 'tool.roll': ['N'], 'tool.slip': ['Y'], 'tool.slide': ['U'], 'tool.hand': ['H'],
  'clip.rippleDelete': ['Shift+Delete'], 'clip.lift': ['Delete', 'Backspace'], 'clip.addEdit': ['Ctrl+K'], 'clip.insert': [','], 'clip.overwrite': ['.'], 'clip.link': ['Ctrl+L'], 'clip.closeGaps': [], 'clip.normalize': ['G'], 'seq.makeVertical': [], 'seq.removeVertical': [], 'view.vertical': [], 'clip.makeProxy': [], 'view.proxies': [], 'clip.editMotion': [], 'record.toggle': [], 'caption.add': [], 'caption.speech': [], 'caption.import': [], 'caption.export': [], 'seq.addVideo': [], 'seq.addAudio': [],
  'play.toggle': ['Space'], 'play.back': ['J'], 'play.stop': ['K'], 'play.fwd': ['L'], 'play.prevFrame': ['Left'], 'play.nextFrame': ['Right'],
  'play.start': ['Home'], 'play.end': ['End'], 'play.prevEdit': ['Up'], 'play.nextEdit': ['Down'], 'mark.in': ['I'], 'mark.out': ['O'], 'play.goIn': ['Shift+I'], 'play.goOut': ['Shift+O'], 'play.source': [], 'play.program': [], 'mark.clear': ['Ctrl+Shift+X'], 'mark.add': ['M'],
  'view.snap': ['S'], 'view.zoomIn': ['='], 'view.zoomOut': ['-'], 'view.zoomFit': ['\\'], 'view.twoPlayers': [], 'view.safe': [],
  'app.quick': ['Shift+?'], 'app.actions': ['Ctrl+Shift+Space'],
};

const NAMES: Record<string, string> = { ' ': 'Space', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', Esc: 'Escape' };
/** "Ctrl+Shift+K" for a key press (by the character it types, as Premiere lists them). Null: a modifier alone. */
export function comboOf(e: KeyboardEvent): string | null {
  let k = NAMES[e.key] ?? e.key;
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(k)) return null;
  if (k.length === 1) k = k.toUpperCase();
  return (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + k;
}

class Keymap implements MenuKeys {
  actions = new Map<string, Command>();
  private index = new Map<string, string>();
  sets = new KeySets({
    builtIn: () => [{ id: 'premiere', name: 'Premiere Pro' }],
    defaults: (_base, id) => PREMIERE[id] ?? [],
    load: () => ({ preset: PREFS.keyPreset ?? 'premiere', over: PREFS.keys ?? {}, saved: PREFS.keySets ?? {} }),
    save: (st) => { setPrefs({ keyPreset: st.preset === 'premiere' ? undefined : st.preset, keys: Object.keys(st.over).length ? st.over : undefined, keySets: Object.keys(st.saved).length ? st.saved : undefined }); this.reindex(); },
  });
  add(list: Command[]) { for (const c of list) this.actions.set(c.id, c); this.reindex(); }
  keysFor(id: string): string[] { return PREFS.keys?.[id] ?? PREMIERE[id] ?? []; }
  setKeys(id: string, combos: string[]) { setPrefs({ keys: { ...(PREFS.keys ?? {}), [id]: combos } }); this.reindex(); }
  reindex() { this.index.clear(); for (const id of this.actions.keys()) for (const c of this.keysFor(id)) this.index.set(c, id); }
  can(id: string) { const c = this.actions.get(id); return !!c && (!c.enabled || c.enabled()); }
  run(id: string) { const c = this.actions.get(id); if (c && (!c.enabled || c.enabled())) c.run(); }
  label(id: string) { return displayKey(this.keysFor(id)[0] ?? ''); }
  /** The command a key press runs (and runs it). */
  handle(e: KeyboardEvent): boolean {
    const c = comboOf(e); if (!c) return false;
    const id = this.index.get(c); if (!id) return false;
    e.preventDefault();
    this.run(id);
    return true;
  }
}
export const keys = new Keymap();

/** Not built yet: shown greyed, with when it comes as the reason. */
export const later = (step: string) => ({ enabled: () => false, why: () => `Comes with ${step}` });
