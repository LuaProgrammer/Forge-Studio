// Keyboard shortcuts, the same editor in every app: presets (an app's built-in key schemes, and sets you save under a
// name), a search that also finds keys, Find by key, one row per command with its keys, Change / Add / remove, a reset
// per row and for everything. Each app keeps its own commands and how it matches a key press; it plugs them in here.
//
//   const sets = new KeySets({ builtIn, defaults, load, save })   presets and saved sets, in the app's own settings
//   shortcutsEditor({ rows, comboOf, sets, ... })       the editor, for a Preferences pane
import { Dropdown } from './dropdown';
import { h } from './dom';

/** One command in the editor. */
export interface KeyRow {
  id: string;
  label: string;
  group: string;
  /** Its keys now. */
  keys: () => string[];
  /** Give it these keys (none = no key). Missing: a fixed key that can't change. */
  set?: (combos: string[]) => void;
  /** Its keys differ from the preset's. */
  changed?: () => boolean;
  /** Back to the preset's keys. */
  reset?: () => void;
  /** Words after the keys ("+ drag"). */
  gesture?: string;
  /** Keys only clash within one scope (a tool's own keys); default: everywhere. */
  scope?: string;
}

/** A key scheme to start from: built in (Inkscape, Premiere…) or one saved under a name. */
export interface KeyPreset { id: string; name: string; mine?: boolean }

/** A set saved under a name: the built-in scheme it grew from and every command's keys when it was saved. */
export interface SavedKeys { name: string; base: string; keys: Record<string, string[]> }
/** What an app keeps: the preset in use, its own changes on top (what its key lookup reads), and the saved sets. */
export interface KeyStore { preset: string; over: Record<string, string[]>; saved: Record<string, SavedKeys> }

const same = (a: string[], b: string[]) => a.length === b.length && a.every((k, i) => k === b[i]);

/** Presets and saved sets on top of an app's own key lookup (`over[command] ?? defaults(base, command)`). Using a saved
 *  set writes its keys as the changes, so the app's lookup needs nothing new; a saved set's id is `mine:<n>`. */
export class KeySets {
  constructor(private o: {
    builtIn: () => KeyPreset[];
    /** A built-in scheme's keys for a command. */
    defaults: (base: string, command: string) => string[];
    load: () => KeyStore;
    save: (s: KeyStore) => void;
  }) {}
  private st() { return this.o.load(); }
  presets(): KeyPreset[] { return [...this.o.builtIn(), ...Object.entries(this.st().saved).map(([id, s]) => ({ id, name: s.name, mine: true }))]; }
  current() { return this.st().preset; }
  /** The built-in scheme under the preset in use. */
  base(st = this.st()) { return st.saved[st.preset]?.base ?? st.preset; }
  /** A command's keys in the preset in use (what "reset" goes back to). */
  presetKeys(command: string, st = this.st()): string[] {
    const mine = st.saved[st.preset];
    return mine?.keys[command] ?? this.o.defaults(this.base(st), command);
  }
  keys(command: string, st = this.st()) { return st.over[command] ?? this.o.defaults(this.base(st), command); }
  changed(command: string) { const st = this.st(); return !same(this.keys(command, st), this.presetKeys(command, st)); }
  /** A command back to the preset's keys. */
  reset(command: string) {
    const st = this.st(), over = { ...st.over }, want = this.presetKeys(command, st);
    if (same(want, this.o.defaults(this.base(st), command))) delete over[command]; else over[command] = want;
    this.o.save({ ...st, over });
  }
  /** Switch presets: a built-in one drops every change, a saved one brings its keys. */
  use(id: string) {
    const st = this.st(), mine = st.saved[id];
    const base = mine?.base ?? id, over: Record<string, string[]> = {};
    if (mine) for (const [c, ks] of Object.entries(mine.keys)) if (!same(ks, this.o.defaults(base, c))) over[c] = ks;
    this.o.save({ ...st, preset: id, over });
  }
  /** Everything back to the first built-in preset (saved sets stay). */
  resetAll() { this.use(this.o.builtIn()[0].id); }
  /** Save the commands' keys now under a name (an existing name is replaced) and use it. Returns its id. */
  saveAs(name: string, commands: string[]): string {
    const st = this.st(), saved = { ...st.saved };
    let id = Object.entries(saved).find(([, x]) => x.name.toLowerCase() === name.toLowerCase())?.[0];
    if (!id) { let n = 1; while (saved[`mine:${n}`]) n++; id = `mine:${n}`; }
    saved[id] = { name, base: this.base(st), keys: Object.fromEntries(commands.map((c) => [c, this.keys(c, st)])) };
    this.o.save({ ...st, saved, preset: id });
    return id;
  }
  remove(id: string) {
    const st = this.st(), saved = { ...st.saved }, base = this.base(st); delete saved[id];
    this.o.save({ ...st, saved, preset: st.preset === id ? base : st.preset });
  }
}

/** Key names as you press them: a shortcut stored as the character it types ("%", "Ctrl+#") is shown as the keys to
 *  press on a US layout ("Shift+5", "Ctrl+Shift+3"), so nobody has to work out which key makes "%". */
const SHIFTED: Record<string, string> = {
  '!': '1', '@': '2', '#': '3', '$': '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0',
  '_': '-', '+': '=', '{': '[', '}': ']', '|': '\\', ':': ';', '"': "'", '<': ',', '>': '.', '?': '/', '~': '`',
};
/** "%" → "Shift+5", "Ctrl+#" → "Ctrl+Shift+3", "Ctrl++" → "Ctrl+Shift+=", anything else as it is. */
export function displayKey(combo: string): string {
  if (!combo) return combo;
  const cut = combo.endsWith('++') ? combo.length - 2 : combo.lastIndexOf('+', combo.length - 2);
  const mods = cut > 0 ? combo.slice(0, cut) : '', key = cut > 0 ? combo.slice(cut + 1) : combo;
  const base = SHIFTED[key];
  if (!base) return combo;
  const list = mods ? mods.split('+') : [];
  if (!list.includes('Shift')) list.push('Shift');
  const order = ['Ctrl', 'Cmd', 'Alt', 'Shift'];
  list.sort((a, b) => (order.indexOf(a) + 1 || 9) - (order.indexOf(b) + 1 || 9));
  return [...list, base].join('+');
}

export interface ShortcutsEditorOptions {
  rows: () => KeyRow[];
  /** The app's name for a key press (null: not a key a shortcut can use). */
  comboOf: (e: KeyboardEvent) => string | null;
  /** How a stored key is written for people (default: displayKey). */
  show?: (combo: string) => string;
  sets?: KeySets;
  /** Everything back to the defaults (the app may reset more than keys). */
  resetAll?: () => void;
  /** After any change: menus and buttons show the new keys. */
  changed?: () => void;
  /** Order of the groups (others follow in the order they come). */
  groups?: string[];
  /** The app's own parts under the list (modifier keys, keyboard behavior…), drawn again with the search words. */
  extra?: (search: string) => HTMLElement[];
  /** Two commands may keep the same key (MotionForge's tools: the key then cycles through them). */
  canShare?: (a: KeyRow, b: KeyRow) => boolean;
  /** Ask before resetting everything (the app's own dialog); default: window.confirm. */
  confirm?: (title: string, text: string, ok: () => void) => void;
}

/** The editor. Rows rebuild after each change; one row records keys at a time (Esc gives up, Backspace clears). */
export function shortcutsEditor(o: ShortcutsEditorOptions): HTMLElement {
  const show = o.show ?? displayKey;
  const box = h('div', { class: 'sk' });
  const search = h('input', { type: 'search', class: 'sk-find', placeholder: 'Search commands or keys…', title: 'Find a command by its name or its keys', 'data-own-keys': '' });
  search.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') e.preventDefault(); if (e.key === 'Escape' && search.value) { e.preventDefault(); search.value = ''; onlyKey = null; render(); } });
  const byKey = h('button', { type: 'button', class: 'sk-b sk-bykey', title: 'Press keys to see which command they run' }, 'Find by key') as HTMLButtonElement;
  const list = h('div', { class: 'sk-list' });
  const note = h('div', { class: 'sk-note', role: 'status' });
  const extras = h('div', { class: 'sk-extra' });
  let onlyKey: string | null = null;

  // One recording at a time; Esc or a click elsewhere gives it up.
  let stop: (() => void) | null = null;
  const record = (btn: HTMLButtonElement, got: (e: KeyboardEvent) => void) => {
    stop?.();
    const was = btn.textContent;
    btn.textContent = 'Press keys…'; btn.classList.add('on', 'sk-rec');
    const on = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation();
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
      stop?.(); got(e);
    };
    const away = (e: Event) => { if (e.target !== btn) stop?.(); };
    window.addEventListener('keydown', on, true);
    window.addEventListener('pointerdown', away, true);
    stop = () => {
      stop = null; btn.textContent = was; btn.classList.remove('on', 'sk-rec');
      window.removeEventListener('keydown', on, true); window.removeEventListener('pointerdown', away, true);
    };
  };

  const after = (msg = '') => { note.textContent = msg; o.changed?.(); render(); };
  /** Give a row a key, taking it from any other command that had it (the note says which). */
  const give = (row: KeyRow, combo: string, add: boolean) => {
    const took = o.rows().filter((r) => r.id !== row.id && r.set && r.scope === row.scope && r.keys().includes(combo) && !o.canShare?.(row, r));
    for (const r of took) r.set!(r.keys().filter((k) => k !== combo));
    row.set!(add ? [...row.keys().filter((k) => k !== combo), combo] : [combo]);
    after(took.length ? `${show(combo)} was taken from ${took.map((r) => r.label).join(', ')}.` : '');
  };

  const rowEl = (r: KeyRow) => {
    const ks = r.keys();
    const cell = h('div', { class: 'sk-keys' }, ...ks.map((k) => {
      const kb = h('kbd', { title: r.set ? `Remove ${show(k)}` : show(k) }, show(k));
      if (r.set) {
        const x = h('button', { type: 'button', class: 'sk-x', title: `Remove ${show(k)} from ${r.label}`, 'aria-label': `Remove ${show(k)}` }, '×');
        x.onclick = () => { r.set!(r.keys().filter((c) => c !== k)); after(); };
        return h('span', { class: 'sk-key' }, kb, x);
      }
      return kb;
    }), r.gesture ? h('span', { class: 'sk-gesture' }, r.gesture) : null);
    if (!r.set) return h('div', { class: 'sk-row', 'data-id': r.id }, h('span', { class: 'sk-label' }, r.label), cell, h('span', { class: 'sk-fixed', title: 'The system’s own key: it can’t be changed' }, 'Fixed'));
    const change = h('button', { type: 'button', class: 'sk-b', title: ks.length ? `Press new keys for ${r.label} (they replace the old ones)` : `Press keys for ${r.label}` }, ks.length ? 'Change' : 'Set') as HTMLButtonElement;
    change.onclick = () => record(change, (e) => {
      if (e.key === 'Escape') return render();
      if (e.key === 'Backspace' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) { r.set!([]); return after(); }
      const c = o.comboOf(e); if (c) give(r, c, false); else render();
    });
    const add = ks.length ? h('button', { type: 'button', class: 'sk-b sk-add', title: `Add another key for ${r.label}` }, '+') as HTMLButtonElement : null;
    if (add) add.onclick = () => record(add, (e) => { if (e.key === 'Escape') return render(); const c = o.comboOf(e); if (c) give(r, c, true); else render(); });
    const dirty = r.changed?.() ?? false;
    const reset = h('button', { type: 'button', class: 'sk-reset', title: `Back to the preset’s keys for ${r.label}`, disabled: !dirty || !r.reset }, '↺');
    reset.onclick = () => { r.reset?.(); after(); };
    return h('div', { class: 'sk-row' + (dirty ? ' changed' : ''), 'data-id': r.id }, h('span', { class: 'sk-label' }, r.label), cell, h('span', { class: 'sk-btns' }, change, add, reset));
  };

  const render = () => {
    stop?.();
    const q = search.value.trim().toLowerCase();
    const hit = (r: KeyRow) => {
      const ks = r.keys();
      if (onlyKey) return ks.includes(onlyKey);
      return !q || [r.label, r.group, r.id, ...ks, ...ks.map(show)].some((t) => t.toLowerCase().includes(q));
    };
    const groups = new Map<string, HTMLElement[]>();
    for (const g of o.groups ?? []) groups.set(g, []);
    for (const r of o.rows()) if (hit(r)) { if (!groups.has(r.group)) groups.set(r.group, []); groups.get(r.group)!.push(rowEl(r)); }
    const out = [...groups].filter(([, rs]) => rs.length).flatMap(([g, rs]) => [h('h4', { class: 'sk-group' }, g), ...rs]);
    list.replaceChildren(...(out.length ? out : [h('div', { class: 'sk-empty' }, onlyKey ? `${show(onlyKey)} runs no command.` : 'No command matches.')]));
    extras.replaceChildren(...(onlyKey ? [] : o.extra?.(q) ?? []));
    presetBox?.();
  };

  byKey.onclick = () => record(byKey, (e) => {
    if (e.key === 'Escape') { onlyKey = null; return render(); }
    onlyKey = o.comboOf(e); search.value = onlyKey ? show(onlyKey) : ''; render();
  });
  search.oninput = () => { onlyKey = null; render(); };

  // Presets: pick one, save the keys now under a name, remove a saved one.
  let presetBox: (() => void) | null = null;
  const head = h('div', { class: 'sk-head' });
  if (o.sets) {
    const sets = o.sets;
    const dd = new Dropdown({ editable: false, cls: 'sk-preset', title: 'The keys to start from: a built-in scheme or one you saved', onChange: (v) => { stop?.(); sets.use(v); after(`Using ${sets.presets().find((p) => p.id === v)?.name ?? v}.`); } });
    const name = h('input', { type: 'text', class: 'sk-name', placeholder: 'Name', title: 'A name for the keys you have now', 'data-own-keys': '' }) as HTMLInputElement;
    name.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); saveNow(); } if (e.key === 'Escape') { e.preventDefault(); naming(false); } });
    const ok = h('button', { type: 'button', class: 'sk-b on', title: 'Save the keys you have now under this name' }, 'Save');
    const cancel = h('button', { type: 'button', class: 'sk-b', title: 'Don’t save' }, 'Cancel');
    const form = h('span', { class: 'sk-form', hidden: true }, name, ok, cancel);
    const saveAs = h('button', { type: 'button', class: 'sk-b', title: 'Keep the keys you have now as a preset of your own, with a name' }, 'Save as…');
    const del = h('button', { type: 'button', class: 'sk-b', title: 'Remove this saved preset (the keys you have now stay)' }, 'Remove');
    const naming = (on: boolean) => { form.hidden = !on; saveAs.hidden = on; if (on) { name.value = ''; name.focus(); } };
    const saveNow = () => {
      const n = name.value.trim(); if (!n) { name.focus(); return; }
      sets.saveAs(n, o.rows().filter((r) => r.set).map((r) => r.id)); naming(false); after(`Saved as ${n}.`);
    };
    ok.onclick = saveNow; cancel.onclick = () => naming(false); saveAs.onclick = () => naming(true);
    del.onclick = () => { const id = sets.current(); const p = sets.presets().find((x) => x.id === id); if (!p?.mine) return; sets.remove(id); after(`Removed ${p.name}; its keys stay until you pick another preset.`); };
    presetBox = () => {
      const ps = sets.presets(), cur = sets.current();
      dd.setOptions(ps.map((p) => ({ value: p.id, label: p.name, group: p.mine ? 'Saved' : 'Built in' })));
      dd.value = cur; dd.sync();
      del.hidden = !ps.find((p) => p.id === cur)?.mine;
    };
    head.append(h('label', { class: 'sk-lab' }, 'Preset'), dd.el, saveAs, form, del);
  }
  if (o.resetAll) {
    const all = h('button', { type: 'button', class: 'sk-b sk-resetall', title: 'Put every shortcut back to the default preset' }, 'Reset all');
    all.onclick = () => {
      stop?.();
      const go = () => { o.resetAll!(); search.value = ''; onlyKey = null; after('Every shortcut is back to its default.'); };
      if (o.confirm) o.confirm('Reset shortcuts', 'Put every shortcut back to its default? Your changes are lost (presets you saved stay).', go);
      else if (window.confirm('Put every shortcut back to its default?')) go();
    };
    head.append(all);
  }
  box.append(head, h('p', { class: 'sk-hint' }, 'Change: press the new keys (they replace the old ones). +: add another key. Backspace clears, Esc gives up. A key used elsewhere moves here.'),
    h('div', { class: 'sk-search' }, search, byKey), note, list, extras);
  render();
  return box;
}
