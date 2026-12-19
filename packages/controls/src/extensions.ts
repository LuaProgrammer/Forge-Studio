// Extensions, the same in every Forge Studio app: small JavaScript files that add commands. Each app gives them one
// object (`vf` in VectorForge, `mf` in MotionForge, `sp` in SurfacePaint: `ExtHostOptions.makeApi`)
// and a description of it for the AI prompt (`apiDoc`); everything else is here and shared:
//  • running them, and errors with their line and column: syntax errors from a real parser (acorn) before they run,
//    errors while running from the stack (each extension's code is named with a sourceURL, the wrapper's lines taken off);
//    an error in a command shows in a message, in the extension's row, in the log and as a mark in the code
//  • `console.log` / `warn` / `error` of each extension in the Log
//  • the Manage Extensions window: on / off, Edit (the shared CodeEditor with a syntax check as you type, Run, the log),
//    Export, Remove, New, Import, Add example, Paste
//  • Write with AI: the prompt (how extensions work + the app's API + what you ask for) to copy into any assistant, and
//    its answer pasted back in (the code block is taken out of it)
//  • a form and dialog for apps that have no form of their own (`extDialog`), with live preview through the app's undo
// Extensions are kept in the app's settings (localStorage), so they survive restarts.
import { parse } from 'acorn';
import { CodeEditor, type Problem } from './codeeditor';
import { h } from './dom';
import { Dropdown } from './dropdown';
import { NumberBox } from './numbox';
import { Slider } from './slider';

export interface StoredExtension { id: string; name: string; code: string; enabled: boolean }
export interface ExtCommand { id: string; name: string; menu?: string; description?: string; ext: string; run: () => void; enabled?: () => boolean }
/** What a command looks like to an extension (`register`). */
export interface ExtCommandSpec { id: string; name: string; menu?: string; description?: string; needsSelection?: boolean; run: () => void | Promise<void> }
export interface ExtLog { ext: string; level: 'log' | 'warn' | 'error'; text: string; line?: number; time: number }
export interface ExtError { message: string; line?: number; col?: number; when: 'load' | 'run'; command?: string }
export interface ExtConsole { log(...a: unknown[]): void; info(...a: unknown[]): void; warn(...a: unknown[]): void; error(...a: unknown[]): void }

/** What one extension's API is built with. */
export interface ApiContext {
  extId: string;
  /** Add a command (the host names it, wraps it so its errors show with their line, and hands it to the app). */
  register: (c: ExtCommandSpec) => void;
  /** Run `f` the way commands run: an error is shown with its line instead of thrown. */
  guard: <T>(name: string, f: () => T | Promise<T>) => Promise<T | undefined>;
  console: ExtConsole;
  /** Built-in extensions (shipped with the app, written with the same API): their command ids in the app. */
  builtinIds?: Record<string, string>;
}
export interface ExtHostOptions {
  /** The app's name ("VectorForge") and the extension object's name ("vf"). */
  app: string; global: string;
  storageKey: string; fileSuffix: string; apiVersion: number;
  /** The app's part of the AI prompt: its API, its rules, an example (Markdown). */
  apiDoc: string;
  /** The New… template, examples (Add example) and extensions that ship with the app. */
  sample: string; examples: { name: string; code: string }[]; builtins?: { code: string; ids: Record<string, string> }[];
  makeApi: (ctx: ApiContext) => object;
  addCommand: (c: ExtCommand, builtinId?: string) => void;
  removeCommand: (id: string) => void;
  /** `enabled` for commands that need a selection. */
  hasSelection?: () => boolean;
  toast: (msg: string, kind?: 'info' | 'error' | 'ok') => void;
}

// ───────────── errors with lines ─────────────

/** How many lines `new Function` puts before an extension's first line (measured once, as the browser does it). */
const WRAP = (() => {
  try { new Function('a', 'b', '"use strict";\nthrow new Error("probe")\n//# sourceURL=forge-ext-probe.js')(); } catch (e) {
    const m = /forge-ext-probe\.js:(\d+)/.exec(String((e as Error).stack)); if (m) return Number(m[1]) - 1;
  }
  return 3;
})();
const nameOf = (app: string, id: string) => `${app.toLowerCase()}-ext-${id}.js`;
/** Where in the extension's own code an error happened (1-based), from its stack. */
export function errorPlace(e: unknown, file: string): { line?: number; col?: number } {
  const st = String((e as Error)?.stack ?? '');
  const m = new RegExp(`${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:(\\d+):(\\d+)`).exec(st);
  return m ? { line: Math.max(1, Number(m[1]) - WRAP), col: Number(m[2]) } : {};
}
/** A syntax check (no running): the first error with its line and column, or null. */
export function syntaxProblem(code: string): Problem | null {
  try { parse(code, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, locations: true }); return null; }
  catch (e) {
    const x = e as SyntaxError & { loc?: { line: number; column: number } };
    return { line: x.loc?.line ?? 1, col: (x.loc?.column ?? 0) + 1, message: x.message.replace(/\s*\(\d+:\d+\)\s*$/, ''), severity: 'error' };
  }
}
/**
 * Every syntax mistake, not only the first: the parser stops at the first one, so its line is blanked and the code
 * read again, up to `max` times. A blanked line whose brackets don't balance would make mistakes of its own further
 * down, so the search stops there (what follows could be wrong).
 */
export function syntaxProblems(code: string, max = 20): Problem[] {
  const out: Problem[] = [], lines = code.split('\n');
  // Brackets that don't pair up anywhere put every later line in the wrong place: only the first mistake is sure then.
  const bare = code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|(['"`])(?:\\[\s\S]|(?!\1)[^\\])*\1/g, '');
  const count = (c: string) => bare.split(c).length - 1;
  if (count('{') !== count('}') || count('(') !== count(')') || count('[') !== count(']')) max = 1;
  for (let i = 0; i < max; i++) {
    const p = syntaxProblem(lines.join('\n'));
    if (!p) break;
    if (out.some((q) => q.line === p.line)) break;
    out.push(p);
    const ln = lines[p.line - 1] ?? '';
    const n = (c: string) => ln.split(c).length - 1;
    if (n('{') !== n('}') || n('(') !== n(')') || n('[') !== n(']') || /[`'"]/.test(ln.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, ''))) break;
    lines[p.line - 1] = ln.replace(/\S/g, ' ');
  }
  return out;
}
const show = (a: unknown[]) => a.map((x) => (typeof x === 'string' ? x : (() => { try { return x instanceof Error ? x.message : JSON.stringify(x); } catch { return String(x); } })())).join(' ');

// ───────────── the host ─────────────

export class ExtHost {
  list: StoredExtension[] = [];
  commands: ExtCommand[] = [];
  /** Commands of the extensions that ship with the app (under the app's own command ids). */
  builtin: ExtCommand[] = [];
  errors = new Map<string, ExtError>();
  log: ExtLog[] = [];
  /** Told when something changes (the manager redraws, an open editor marks an error). */
  private heard = new Set<() => void>();
  constructor(readonly o: ExtHostOptions) {
    // Errors in code an extension left running (timers, listeners) are its too.
    window.addEventListener('error', (e) => { const x = this.list.find((s) => e.filename?.endsWith(nameOf(o.app, s.id))); if (x) this.fail(x, e.error ?? new Error(e.message), 'run'); });
    window.addEventListener('unhandledrejection', (e) => { const st = String((e.reason as Error)?.stack ?? ''); const x = this.list.find((s) => st.includes(nameOf(o.app, s.id))); if (x) this.fail(x, e.reason, 'run'); });
  }
  on(f: () => void) { this.heard.add(f); return () => this.heard.delete(f); }
  private tell() { for (const f of this.heard) f(); }

  /** Load the extensions that ship with the app, then the user's. */
  install() {
    for (const b of this.o.builtins ?? []) this.run({ id: 'builtin', name: 'Built-in', code: b.code, enabled: true }, b.ids);
    try { this.list = JSON.parse(localStorage.getItem(this.o.storageKey) ?? '[]') as StoredExtension[]; } catch { this.list = []; }
    for (const x of this.list) this.load(x);
  }
  private save() { try { localStorage.setItem(this.o.storageKey, JSON.stringify(this.list)); } catch { this.o.toast('Couldn’t save the extensions (storage full?)', 'error'); } }

  private consoleFor(x: StoredExtension): ExtConsole {
    const add = (level: ExtLog['level'], a: unknown[]) => {
      const where = errorPlace(new Error(), nameOf(this.o.app, x.id));
      this.log.push({ ext: x.id, level, text: show(a), line: where.line, time: Date.now() }); if (this.log.length > 500) this.log.shift();
      (level === 'log' ? console.log : level === 'warn' ? console.warn : console.error)(`[${x.name}]`, ...a);
      this.tell();
    };
    return { log: (...a) => add('log', a), info: (...a) => add('log', a), warn: (...a) => add('warn', a), error: (...a) => add('error', a) };
  }
  /** An error in an extension: kept with its line, logged, and shown. */
  fail(x: StoredExtension, e: unknown, when: ExtError['when'], command?: string) {
    const place = errorPlace(e, nameOf(this.o.app, x.id)), message = (e as Error)?.message ?? String(e);
    const err: ExtError = { message, ...place, when, command };
    this.errors.set(x.id, err);
    this.log.push({ ext: x.id, level: 'error', text: `${command ? `${command}: ` : ''}${message}`, line: place.line, time: Date.now() });
    this.o.toast(`${x.name}${command ? ` › ${command}` : ''}: ${message}${place.line ? ` (line ${place.line})` : ''}`, 'error');
    console.error(`Extension "${x.name}"`, e);
    this.tell();
  }
  /** Run one extension's code: its commands register themselves. */
  private run(x: StoredExtension, builtinIds?: Record<string, string>) {
    const cons = this.consoleFor(x);
    const guard = async <T>(name: string, f: () => T | Promise<T>): Promise<T | undefined> => { try { return await f(); } catch (e) { this.fail(x, e, 'run', name); return undefined; } };
    const register = (c: ExtCommandSpec) => {
      if (!c || typeof c.run !== 'function' || !c.name) throw new Error(`${this.o.global}.register needs at least { id, name, run }`);
      const own = builtinIds?.[c.id];
      const id = own ?? `ext.user.${x.id}.${String(c.id || c.name).replace(/[^\w-]+/g, '-')}`;
      this.commands = this.commands.filter((k) => k.id !== id);
      const cmd: ExtCommand = { id, name: c.name, menu: c.menu, description: c.description, ext: x.id, run: () => void guard(c.name, c.run), enabled: c.needsSelection && this.o.hasSelection ? this.o.hasSelection : undefined };
      if (!own) this.commands.push(cmd); else { this.builtin = this.builtin.filter((k) => k.id !== id); this.builtin.push(cmd); }
      this.o.addCommand(cmd, own);
    };
    const api = this.o.makeApi({ extId: x.id, register, guard, console: cons, builtinIds });
    const problem = syntaxProblem(x.code);
    if (problem) { this.errors.set(x.id, { message: problem.message, line: problem.line, col: problem.col, when: 'load' }); this.log.push({ ext: x.id, level: 'error', text: `Syntax: ${problem.message}`, line: problem.line, time: Date.now() }); return; }
    try { new Function(this.o.global, 'console', `"use strict";\n${x.code}\n//# sourceURL=${nameOf(this.o.app, x.id)}`)(api, cons); }
    catch (e) { const place = errorPlace(e, nameOf(this.o.app, x.id)); this.errors.set(x.id, { message: (e as Error)?.message ?? String(e), ...place, when: 'load' }); this.log.push({ ext: x.id, level: 'error', text: (e as Error)?.message ?? String(e), line: place.line, time: Date.now() }); console.error(`Extension "${x.name}"`, e); }
  }
  /** (Re)load one stored extension: its old commands go first. */
  load(x: StoredExtension) {
    for (const c of this.commands.filter((c) => c.ext === x.id)) this.o.removeCommand(c.id);
    this.commands = this.commands.filter((c) => c.ext !== x.id);
    this.errors.delete(x.id);
    if (x.enabled) this.run(x);
    this.tell();
  }
  add(code: string, name = extName(code)): StoredExtension {
    const x: StoredExtension = { id: `x${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name, code, enabled: true };
    this.list.push(x); this.save(); this.load(x); return x;
  }
  update(id: string, patch: Partial<StoredExtension>) { const x = this.list.find((e) => e.id === id); if (!x) return; Object.assign(x, patch); this.save(); this.load(x); }
  remove(id: string) { const x = this.list.find((e) => e.id === id); if (!x) return; x.enabled = false; this.load(x); this.list = this.list.filter((e) => e.id !== id); this.save(); this.tell(); }
  /** The commands grouped for a menu: loose ones, then a submenu per `menu`. */
  menu(withBuiltin = false): (string | { label: string; sub: string[] })[] {
    const out: (string | { label: string; sub: string[] })[] = [], groups = new Map<string, string[]>();
    for (const c of withBuiltin ? [...this.builtin, ...this.commands] : this.commands) { if (c.menu) groups.set(c.menu, [...(groups.get(c.menu) ?? []), c.id]); else out.push(c.id); }
    for (const [label, sub] of groups) out.push({ label, sub });
    return out;
  }
  /** The whole AI prompt: how extensions work here, the app's API, and what to make. */
  prompt(request = '') { return buildPrompt(this.o, request); }
}

/** The name in a `// @name …` header line, else the first registered command's, else "Extension". */
export function extName(code: string): string {
  return /^\s*\/\/\s*@name\s+(.+)$/m.exec(code)?.[1].trim() ?? /name\s*:\s*['"`]([^'"`]+)['"`]/.exec(code)?.[1] ?? 'Extension';
}
/** The code out of an assistant's answer: the longest fenced code block, else the whole text. */
export function codeFromAnswer(text: string): string {
  const blocks = [...text.matchAll(/```[a-zA-Z]*\s*\n([\s\S]*?)```/g)].map((m) => m[1]);
  return (blocks.sort((a, b) => b.length - a.length)[0] ?? text).trim() + '\n';
}

// ───────────── the AI prompt ─────────────

export function buildPrompt(o: Pick<ExtHostOptions, 'app' | 'global' | 'apiVersion' | 'apiDoc' | 'fileSuffix'>, request = ''): string {
  const g = o.global;
  return `# Writing a ${o.app} extension

You are writing an extension for ${o.app}, part of the Forge Studio apps. Answer with ONE complete JavaScript file in a
\`\`\`js code block, nothing left out ("…" or "rest unchanged" breaks it), then two or three plain sentences on how to use it.

## How extensions work
- The file is plain JavaScript (no imports, no TypeScript, no \`export\`). It runs once when ${o.app} starts (and again when
  it is saved in the editor) with two names in scope: \`${g}\`, the app's API (version ${o.apiVersion}), and \`console\`.
- It adds commands with \`${g}.register({ id, name, menu?, description?, needsSelection?, run })\`. They show in the
  Extensions menu (under \`menu\` when given), in quick search (Shift+/), and can get shortcuts. \`run\` may be \`async\`.
- Start the file with \`// @name Something Short\` (the name shown in Manage Extensions) and a comment line saying what it does.
- Use only \`${g}\`, \`console\` and standard JavaScript (Math, JSON, arrays…). No \`fetch\`, no DOM, no \`window\`, no
  \`localStorage\`: keep anything that must last with the API's own data functions.
- Every change goes through \`${g}\` and becomes ONE undo step per command (see Undo below). Never leave things half done:
  check what you need first (e.g. "Select something first" with \`${g}.toast\`) and stop.
- Errors: a thrown error stops the command, nothing it changed is kept, and the user sees the message with the line
  number. Throw \`new Error('plain words')\` for problems the user can fix. \`console.log\` output shows in Manage
  Extensions › Log, with the line it came from.
- Write clearly: short functions, names that say what they hold, a comment over anything clever. Plain words for the user
  (US spelling), and a \`title\`/description on every field.
- Numbers from fields arrive as numbers, checkboxes as booleans, colors as '#rrggbb'.

${o.apiDoc.trim()}
${request.trim() ? `\n## What to make\n\n${request.trim()}\n` : ''}`;
}

// ───────────── windows, forms and dialogs (shared look) ─────────────

let zTop = 4000;
/** A window over the app (title, close, body); Esc closes it. Resolves nothing: returns `close`. */
export function openWindow(title: string, body: HTMLElement, o: { wide?: boolean; tall?: boolean; onClose?: () => void; cls?: string } = {}): () => void {
  const x = h('button', { type: 'button', class: 'xw-x', title: 'Close (Esc)' }, '×');
  const win = h('div', { class: `xw${o.wide ? ' wide' : ''}${o.tall ? ' tall' : ''}${o.cls ? ` ${o.cls}` : ''}`, role: 'dialog', 'aria-label': title }, h('div', { class: 'xw-head' }, h('b', {}, title), x), h('div', { class: 'xw-body' }, body));
  const back = h('div', { class: 'xw-back', style: { zIndex: String(++zTop) } }, win);
  let closed = false;
  const close = () => { if (closed) return; closed = true; back.remove(); window.removeEventListener('keydown', esc, true); o.onClose?.(); };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && back === [...document.querySelectorAll('.xw-back')].at(-1)) { const fb = (e.target as HTMLElement).closest?.('.ce-find'); if (fb) return; e.preventDefault(); e.stopPropagation(); close(); } };
  x.onclick = close; back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });
  window.addEventListener('keydown', esc, true);
  document.body.append(back);
  return close;
}
export function askConfirm(message: string, o: { title?: string; okLabel?: string; cancelLabel?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    let yes = false;
    const close = openWindow(o.title ?? 'Extension', h('div', { class: 'xw-form' }, h('p', { class: 'xw-msg' }, message),
      h('div', { class: 'xw-row end' }, o.cancelLabel === '' ? null : h('button', { type: 'button', class: 'btn', onclick: () => close() }, o.cancelLabel ?? 'Cancel'),
        h('button', { type: 'button', class: `btn ${o.danger ? 'danger' : 'primary'}`, onclick: () => { yes = true; close(); } }, o.okLabel ?? 'OK'))), { onClose: () => resolve(yes) });
  });
}
export function askText(title: string, label = '', value = ''): Promise<string | null> {
  return new Promise((resolve) => {
    let out: string | null = null;
    const box = h('input', { type: 'text', class: 'xw-text', value, title: label || title }) as HTMLInputElement;
    const ok = () => { out = box.value; close(); };
    box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') ok(); });
    const close = openWindow(title, h('div', { class: 'xw-form' }, label ? h('label', { class: 'xw-label' }, label) : null, box,
      h('div', { class: 'xw-row end' }, h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { type: 'button', class: 'btn primary', onclick: ok }, 'OK'))), { onClose: () => resolve(out) });
    setTimeout(() => { box.focus(); box.select(); }, 20);
  });
}

/** A field of `extDialog`. */
export interface FormField {
  key?: string; label?: string; type: 'number' | 'slider' | 'text' | 'textarea' | 'select' | 'checkbox' | 'color' | 'note';
  value?: unknown; title?: string; min?: number; max?: number; step?: number; integer?: boolean; suffix?: string;
  options?: (string | [string, string] | { value: string; label: string })[];
  /** Notes: the text (also `value`). */
  text?: string;
}
/** The fields as the shared controls; `changed(key)` on every change (`final`: a drag or typing is done). */
export function buildForm(fields: FormField[], values: Record<string, unknown>, changed: (key: string, final: boolean) => void): HTMLElement {
  const rows = fields.map((f0, i) => {
    // The names VectorForge's forms use work here too.
    const alias: Record<string, FormField['type']> = { check: 'checkbox', toggle: 'checkbox', segmented: 'select', radio: 'select', heading: 'note' };
    const f: FormField = { ...f0, type: alias[f0.type as string] ?? f0.type };
    if (f.type === 'note' && f.value === undefined) f.value = f0.text;
    const key = f.key ?? `field${i}`;
    if (f.type !== 'note' && values[key] === undefined) values[key] = f.value ?? (f.type === 'checkbox' ? false : f.type === 'number' || f.type === 'slider' ? (f.min ?? 0) : f.type === 'color' ? '#ffffff' : f.type === 'select' ? optVal(f.options?.[0]) : '');
    const title = f.title ?? f.label ?? key;
    let input: HTMLElement;
    if (f.type === 'note') return h('p', { class: 'xw-note' }, String(f.value ?? f.label ?? ''));
    if (f.type === 'slider' && f.min !== undefined && f.max !== undefined) {
      // The shared slider has its own label (drag the name or the line, type in the box).
      return h('div', { class: 'xw-slider', title }, new Slider({ label: f.label ?? key, title, get: () => Number(values[key]), set: (v, final) => { values[key] = f.integer ? Math.round(v) : v; changed(key, final); }, min: f.min, max: f.max, step: f.step, integer: f.integer, suffix: f.suffix ?? '', def: typeof f.value === 'number' ? f.value : undefined, prop: null }).el);
    }
    if (f.type === 'number' || f.type === 'slider') {
      input = new NumberBox({ title, get: () => Number(values[key]), set: (v, final) => { values[key] = f.integer ? Math.round(v) : v; changed(key, final); }, min: f.min, max: f.max, step: f.step ?? (f.integer ? 1 : 0.1), integer: f.integer, suffix: f.suffix ?? '', prop: null, live: true }).el;
    } else if (f.type === 'select') {
      input = new Dropdown({ editable: false, title, options: (f.options ?? []).map((x) => (typeof x === 'string' ? { value: x, label: x } : Array.isArray(x) ? { value: x[0], label: x[1] } : x)), value: String(values[key]), onChange: (v: string) => { values[key] = v; changed(key, true); } }).el;
    } else if (f.type === 'checkbox') {
      const b = h('input', { type: 'checkbox', title }) as HTMLInputElement; b.checked = !!values[key];
      b.onchange = () => { values[key] = b.checked; changed(key, true); };
      return h('label', { class: 'xw-check', title }, b, h('span', {}, f.label ?? key));
    } else if (f.type === 'color') {
      const c = h('input', { type: 'color', class: 'xw-color', title, value: String(values[key]) }) as HTMLInputElement;
      c.oninput = () => { values[key] = c.value; changed(key, false); }; c.onchange = () => { values[key] = c.value; changed(key, true); };
      input = c;
    } else {
      const t = h(f.type === 'textarea' ? 'textarea' : 'input', { class: 'xw-text', title, ...(f.type === 'text' ? { type: 'text' } : { rows: 4 }) }) as HTMLInputElement;
      t.value = String(values[key] ?? ''); t.addEventListener('keydown', (e) => e.stopPropagation());
      t.oninput = () => { values[key] = t.value; changed(key, false); }; t.onchange = () => changed(key, true);
      input = t;
    }
    return h('div', { class: 'xw-field', title }, h('label', { class: 'xw-label' }, f.label ?? key), input);
  });
  return h('div', { class: 'xw-fields' }, ...rows);
}
const optVal = (o: string | [string, string] | { value: string; label: string } | undefined) => (o === undefined ? '' : typeof o === 'string' ? o : Array.isArray(o) ? o[0] : o.value);

/** How an app previews and keeps a dialog's changes (its undo). */
export interface ExtTransaction { begin(): void; preview(f: () => void): void; commit(label: string): void; cancel(): void }
export interface DialogSpec { title: string; fields: FormField[]; live?: boolean; okLabel?: string; cancelLabel?: string; run(values: Record<string, unknown>): void | Promise<void>; onChange?(values: Record<string, unknown>, key: string): void }
/** A dialog of fields with OK / Cancel; `live`: what `run` does shows while the values change (Cancel takes it back). */
export function extDialog(o: DialogSpec, tx: ExtTransaction, guard: (name: string, f: () => unknown) => Promise<unknown>): Promise<boolean> {
  return new Promise((resolve) => {
    const values: Record<string, unknown> = {};
    let kept = false, raf = 0;
    tx.begin();
    const preview = () => { if (!o.live || raf) return; raf = requestAnimationFrame(() => { raf = 0; tx.preview(() => { void guard(o.title, () => o.run({ ...values })); }); }); };
    const form = buildForm(o.fields, values, (key) => { try { o.onChange?.(values, key); } catch (e) { console.error(e); } preview(); });
    const ok = async () => {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      let failed = false;
      tx.preview(() => undefined);
      await guard(o.title, async () => { try { await o.run({ ...values }); } catch (e) { failed = true; throw e; } });
      if (failed) { tx.cancel(); } else { tx.commit(o.title); kept = true; }
      close();
    };
    const close = openWindow(o.title, h('div', { class: 'xw-form' }, form, h('div', { class: 'xw-row end' },
      h('button', { type: 'button', class: 'btn', onclick: () => close() }, o.cancelLabel ?? 'Cancel'),
      h('button', { type: 'button', class: 'btn primary', onclick: () => void ok() }, o.okLabel ?? 'OK'))), { onClose: () => { if (raf) cancelAnimationFrame(raf); if (!kept) tx.cancel(); resolve(kept); } });
    preview();
  });
}

// ───────────── Manage Extensions ─────────────

/** The code editor window for one extension (or a new one): syntax check as you type, Run, the log. */
export function editExtension(host: ExtHost, x: StoredExtension | null, opts: { line?: number; col?: number; code?: string } = {}) {
  const log = h('div', { class: 'xw-log', title: 'What this extension printed (console.log) and its errors' });
  const ed = new CodeEditor({ value: opts.code ?? x?.code ?? host.o.sample, lang: 'js', toolbar: true, minHeight: 420, cls: 'xw-code',
    lint: (t) => { const out: Problem[] = syntaxProblems(t), p = out[0]; if (!p && !new RegExp(`\\b${host.o.global}\\.register\\s*\\(`).test(t)) out.push({ line: 1, message: `It doesn’t call ${host.o.global}.register: it adds no commands`, severity: 'warning' }); return out; },
    onSave: () => void runIt(), onChange: () => { clearTimeout(later); later = window.setTimeout(showErrors, 300); } });
  let cur = x, later = 0;
  const showErrors = () => {
    const err = cur ? host.errors.get(cur.id) : undefined;
    // (syntax errors come from the editor's own check as you type)
    const ps: Problem[] = [];
    // An error of the saved code shows while the code is the same (edited, it may be fixed: Save and run tells).
    if (err && cur && ed.value === cur.code) ps.push({ line: err.line ?? 1, col: err.col, message: `${err.when === 'run' ? `While running${err.command ? ` “${err.command}”` : ''}: ` : 'While loading: '}${err.message}`, severity: 'error' });
    ed.setProblems(ps);
    const lines = cur ? host.log.filter((l) => l.ext === cur!.id).slice(-80) : [];
    log.replaceChildren(...(lines.length ? lines.map((l) => h('div', { class: `xw-logline ${l.level}`, title: l.line ? `Go to line ${l.line}` : '', onclick: () => l.line && ed.reveal(l.line, 1) }, l.line ? h('span', { class: 'xw-where' }, `${l.line}`) : null, l.text)) : [h('div', { class: 'xw-note' }, 'console.log output and errors show here.')]));
    log.scrollTop = log.scrollHeight;
  };
  /** Save and load it again (Ctrl+S): new code runs now, errors show at once. */
  const runIt = () => {
    const code = ed.value;
    if (cur) host.update(cur.id, { code, name: extName(code) }); else cur = host.add(code);
    showErrors();
    const err = host.errors.get(cur.id), n = host.commands.filter((c) => c.ext === cur!.id).length;
    status.textContent = err ? `Error${err.line ? ` on line ${err.line}` : ''}: ${err.message}` : `Saved and loaded: ${n} command${n === 1 ? '' : 's'} (${host.commands.filter((c) => c.ext === cur!.id).map((c) => c.name).join(', ') || 'none'})`;
    status.className = `xw-status ${err ? 'bad' : 'ok'}`;
  };
  const status = h('span', { class: 'xw-status' });
  /** A confirmation right where you looked: the button says it for a moment, the status line says what to do next. */
  const said = (b: HTMLElement, label: string, next: string, bad = false) => {
    const was = b.dataset.label ?? b.textContent ?? ''; b.dataset.label = was; b.textContent = label; b.classList.toggle('done', !bad);
    setTimeout(() => { b.textContent = was; b.classList.remove('done'); }, 1800);
    status.textContent = next; status.title = next; status.className = `xw-status ${bad ? 'bad' : 'ok'}`;
  };
  const off = host.on(showErrors);
  const body = h('div', { class: 'xw-editor' }, ed.el, h('div', { class: 'xw-loghead' }, h('b', {}, 'Log'), h('button', { type: 'button', class: 'btn small', title: 'Clear this extension’s log', onclick: () => { host.log = host.log.filter((l) => l.ext !== cur?.id); showErrors(); } }, 'Clear')), log,
    h('div', { class: 'xw-row' }, status, h('span', { class: 'spacer' }),
      h('button', { type: 'button', class: 'btn', title: 'Copy the code', onclick: () => void navigator.clipboard?.writeText(ed.value).then(() => host.o.toast('Copied')) }, 'Copy'),
      h('button', { type: 'button', class: 'btn', title: `Copies a prompt with this code and its problems. ${host.o.app} has no AI of its own: paste the prompt into an AI assistant (Claude, ChatGPT, Gemini…), add what you want changed, then copy its whole answer and press Paste AI answer.`, onclick: (e: Event) => { const b = e.currentTarget as HTMLElement; void navigator.clipboard?.writeText(fixPrompt(host, ed.value, ed.problemsShown)).then(() => { said(b, 'Copied ✓', 'Prompt copied. Paste it into an AI assistant (Claude, ChatGPT…), then copy its answer and press Paste AI answer.'); }, () => said(b, 'Couldn’t copy', 'The clipboard refused the prompt: try again.', true)); } }, 'Copy prompt for AI'),
      h('button', { type: 'button', class: 'btn', title: 'Take the code out of the assistant’s answer you copied and put it in place of this code (Ctrl+Z in the editor brings the old code back)', onclick: async (e: Event) => {
        const b = e.currentTarget as HTMLElement, t = await navigator.clipboard?.readText().catch(() => '') ?? '';
        if (!t.includes(`${host.o.global}.`)) { said(b, 'Nothing to paste', `The clipboard has no ${host.o.app} extension: copy the assistant’s whole answer first.`, true); return; }
        ed.replaceAll(codeFromAnswer(t)); said(b, 'Pasted ✓', 'The answer’s code is in. Check it, then Save and run (Ctrl+S).');
      } }, 'Paste AI answer'),
      h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Close'),
      h('button', { type: 'button', class: 'btn primary', title: 'Save and load it again now (Ctrl+S)', onclick: () => runIt() }, cur ? 'Save and run' : 'Add and run')));
  const close = openWindow(cur ? `Edit — ${cur.name}` : 'New extension', body, { wide: true, tall: true, onClose: () => off() });
  showErrors();
  setTimeout(() => { if (opts.line) ed.reveal(opts.line, opts.col ?? 1); else ed.focus(); }, 30);
  return { editor: ed, close };
}
function fixPrompt(host: ExtHost, code: string, problems: Problem[]) {
  return `${host.prompt()}\n## The extension to fix or change\n\n${problems.length ? `It has these problems:\n${problems.map((p) => `- line ${p.line}${p.col ? `:${p.col}` : ''}: ${p.message}`).join('\n')}\n\n` : ''}Its code now:\n\n\`\`\`js\n${code}\n\`\`\`\n\nWhat I want changed: (write it here)\n`;
}

/** "Write with AI": what to make, the prompt to copy, the answer to paste back. */
export function writeWithAI(host: ExtHost, done?: () => void) {
  const ask = h('textarea', { class: 'xw-text', rows: 5, placeholder: `What should the extension do? e.g. “${host.o.examples[0]?.name ?? 'A command that…'}”`, title: 'Describe the extension: what it does, which settings it asks for' }) as HTMLTextAreaElement;
  ask.addEventListener('keydown', (e) => e.stopPropagation());
  const steps = h('ol', { class: 'xw-steps' },
    h('li', {}, 'Say what the extension should do, then Copy prompt.'),
    h('li', {}, `Paste it into an AI assistant (Claude, ChatGPT, Gemini…): ${host.o.app} has no AI of its own, the assistant writes the code.`),
    h('li', {}, 'Copy its whole answer, then Paste answer: the code opens in the editor, checked, ready to run.'));
  const note = h('p', { class: 'xw-said', hidden: true });
  const close = openWindow('Write an extension with AI', h('div', { class: 'xw-form' }, steps, ask, note, h('div', { class: 'xw-row' },
    h('button', { type: 'button', class: 'btn', title: 'Read the whole prompt', onclick: () => { const v = new CodeEditor({ value: host.prompt(ask.value), lang: 'markdown', readOnly: true, toolbar: true, minHeight: 460 }); openWindow('The AI prompt', v.el, { wide: true, tall: true }); } }, 'View prompt'),
    h('span', { class: 'spacer' }),
    h('button', { type: 'button', class: 'btn', title: 'Copy the prompt with what you asked for', onclick: (e: Event) => { const b = e.currentTarget as HTMLElement; void navigator.clipboard?.writeText(host.prompt(ask.value)).then(() => { b.textContent = 'Copied ✓'; b.classList.add('done'); note.textContent = 'Prompt copied. Paste it into your AI assistant, then copy its whole answer and press Paste answer.'; note.hidden = false; setTimeout(() => { b.textContent = 'Copy prompt'; b.classList.remove('done'); }, 1800); }, () => { note.textContent = 'The clipboard refused the prompt: try again.'; note.hidden = false; }); } }, 'Copy prompt'),
    h('button', { type: 'button', class: 'btn primary', title: 'Take the code out of the assistant’s answer (copied) and open it in the editor', onclick: async () => {
      const t = await navigator.clipboard?.readText().catch(() => '') ?? '';
      if (!t.includes(`${host.o.global}.`)) { host.o.toast(`The clipboard has no ${host.o.app} extension (its code uses ${host.o.global}.register)`, 'error'); return; }
      close(); editExtension(host, null, { code: codeFromAnswer(t) }); done?.();
    } }, 'Paste answer'))), { wide: true });
  setTimeout(() => ask.focus(), 20);
}

/** Manage Extensions: the list, and everything to add, change and share them. */
/** A small list of choices under a button (Add example). */
export function pickMenu(items: { label: string; run: () => void }[], at: HTMLElement) {
  document.querySelector('.xw-pick')?.remove();
  const r = at.getBoundingClientRect();
  const m = h('div', { class: 'xw-pick', style: { left: `${r.left}px`, top: `${r.bottom + 4}px` } }, ...items.map((i) => h('button', { type: 'button', title: i.label, onclick: () => { m.remove(); i.run(); } }, i.label)));
  const away = (e: PointerEvent) => { if (!m.contains(e.target as Node)) { m.remove(); window.removeEventListener('pointerdown', away, true); } };
  setTimeout(() => window.addEventListener('pointerdown', away, true));
  document.body.append(m);
  const b = m.getBoundingClientRect(); if (b.bottom > innerHeight - 8) m.style.top = `${Math.max(8, r.top - b.height - 4)}px`;
}

export function extensionsManager(host: ExtHost, pick: (items: { label: string; run: () => void }[], at: HTMLElement) => void = pickMenu) {
  const list = h('div', { class: 'xm-list' });
  const logBox = h('div', { class: 'xw-log tall', hidden: true });
  const draw = () => {
    list.replaceChildren(...(host.list.length ? host.list.map((x) => {
      const on = h('input', { type: 'checkbox', title: 'Load this extension' }) as HTMLInputElement; on.checked = x.enabled;
      on.onchange = () => host.update(x.id, { enabled: on.checked });
      const cmds = host.commands.filter((c) => c.ext === x.id), err = host.errors.get(x.id);
      const b = (label: string, title: string, f: () => void) => h('button', { type: 'button', class: 'btn small', title, onclick: f }, label);
      return h('div', { class: `xm-row${err ? ' err' : ''}`, 'data-ext': x.id },
        h('label', { class: 'xw-check' }, on),
        h('div', { class: 'xm-main' }, h('b', {}, x.name),
          err ? h('div', { class: 'xm-err', role: 'button', tabindex: '0', title: 'Click to open the code at this line; drag across the message to select it', onclick: () => { if (window.getSelection()?.isCollapsed) editExtension(host, x, { line: err.line, col: err.col }); } }, `${err.line ? `Line ${err.line}: ` : ''}${err.message}`)
            : h('span', { class: 'xm-sub' }, x.enabled ? (cmds.length ? cmds.map((c) => c.name).join(' · ') : 'No commands registered') : 'Off')),
        b('Edit', 'Edit the code', () => editExtension(host, x)),
        b('Export', `Save as a ${host.o.fileSuffix} file to share`, () => { const a = h('a', { href: URL.createObjectURL(new Blob([x.code], { type: 'text/javascript' })), download: `${x.name.replace(/[^\p{L}\p{N} _.-]+/gu, ' ').trim() || 'extension'}${host.o.fileSuffix}` }) as HTMLAnchorElement; a.click(); }),
        b('Remove', 'Remove it', () => { void askConfirm(`Remove “${x.name}”? Its code is deleted from ${host.o.app} and its commands leave the menus. This can’t be undone: export it first if you may want it back.`, { title: 'Remove extension', okLabel: 'Remove', danger: true }).then((yes) => { if (yes) host.remove(x.id); }); }));
    }) : [h('p', { class: 'xw-note' }, `No extensions yet. Write one with AI, start from an example, or write your own (New…).`)]));
    const lines = host.log.slice(-200);
    logBox.replaceChildren(...(lines.length ? lines.map((l) => { const x = host.list.find((e) => e.id === l.ext); return h('div', { class: `xw-logline ${l.level}`, title: l.line && x ? `Open ${x.name} at line ${l.line}` : '', onclick: () => x && editExtension(host, x, { line: l.line }) }, h('span', { class: 'xw-where' }, `${x?.name ?? 'built-in'}${l.line ? `:${l.line}` : ''}`), l.text); }) : [h('div', { class: 'xw-note' }, 'Nothing logged yet.')]));
  };
  const off = host.on(draw); draw();
  const importFile = () => { const inp = h('input', { type: 'file', accept: '.js,.txt,text/javascript', multiple: true }) as HTMLInputElement; inp.onchange = async () => { for (const f of inp.files ?? []) { const t = await f.text(); host.add(t, extName(t) === 'Extension' ? f.name.replace(/(\.\w+ext)?\.js$/i, '') : extName(t)); } }; inp.click(); };
  const exBtn = h('button', { type: 'button', class: 'btn', title: 'Add an example extension that comes with the app' }, 'Add example') as HTMLButtonElement;
  exBtn.onclick = () => pick(host.o.examples.map((e) => ({ label: e.name, run: () => { host.add(e.code); } })), exBtn);
  const logBtn = h('button', { type: 'button', class: 'btn', title: 'What the extensions printed (console.log) and their errors' }, 'Log') as HTMLButtonElement;
  logBtn.onclick = () => { logBox.hidden = !logBox.hidden; logBtn.classList.toggle('on', !logBox.hidden); };
  openWindow('Manage Extensions', h('div', { class: 'xm' },
    h('p', { class: 'xw-note' }, `Extensions are small JavaScript files that add commands to ${host.o.app} (the Extensions menu, quick search, shortcuts). They can do anything the app can, so only add code you trust.`),
    list, logBox,
    h('div', { class: 'xw-row' },
      h('button', { type: 'button', class: 'btn', title: 'Write a new extension in the code editor', onclick: () => editExtension(host, null) }, 'New…'),
      h('button', { type: 'button', class: 'btn', title: `Add ${host.o.fileSuffix} or .js files`, onclick: importFile }, 'Import file…'), exBtn,
      h('button', { type: 'button', class: 'btn', title: 'Add an extension’s code from the clipboard (an assistant’s whole answer works too)', onclick: async () => { const t = await navigator.clipboard?.readText().catch(() => '') ?? ''; if (t.includes(`${host.o.global}.register`)) host.add(codeFromAnswer(t)); else host.o.toast(`The clipboard has no extension code (it should call ${host.o.global}.register)`, 'error'); } }, 'Paste'),
      logBtn, h('span', { class: 'spacer' }),
      h('button', { type: 'button', class: 'btn primary', title: 'Describe what you want; copy the prompt for an AI assistant; paste its answer back', onclick: () => writeWithAI(host) }, 'Write with AI…'))), { wide: true, onClose: () => off() });
}
