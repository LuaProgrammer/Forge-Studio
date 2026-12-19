// CodeEditor: the one code box of every Forge Studio app (extension code, SVG corners, the AI prompt, code fields).
// It holds long files easily: the text lives in a plain <textarea> (so typing, undo, IME and the clipboard are the
// browser's own), and only the lines on screen are colored and numbered, so 10,000 lines cost no more than 50. Colors
// follow the code across lines (block comments, template strings, Python's triple quotes, Luau's long brackets), worked
// out line by line and kept until an edit above changes them.
//  • Problems (`setProblems`, or `lint` as you type): a red mark beside the line number, a wavy line under the place,
//    the message when you point at either, a list under the code; F8 / Shift+F8 go to the next / previous one
//  • Ctrl+F find, Ctrl+H replace (match case, whole word, regular expression), F3 / Shift+F3 next / previous; Ctrl+G go to line
//  • Tab / Shift+Tab indent and outdent (the selected lines too), Enter keeps the indent (and adds one after `{`,
//    `(`, `[`, `:` in Python, `then` / `do` / `function` in Luau), a typed closer steps over the one already there
//  • brackets and quotes close themselves; Backspace in an empty pair takes both
//  • Ctrl+/ comments the lines in or out, Ctrl+D duplicates the line, Alt+↑/↓ moves it, Ctrl+Shift+F formats
//  • the status line shows where the caret is (line, column) and how long the code is
import { h } from './dom';

export type CodeLang = 'js' | 'ts' | 'luau' | 'lua' | 'python' | 'json' | 'css' | 'html' | 'xml' | 'svg' | 'markdown' | 'text';

export interface CodeEditorOptions {
  value?: string;
  lang?: CodeLang;
  readOnly?: boolean;
  /** Called on every edit. */
  onChange?: (text: string) => void;
  /** Ctrl+S. */
  onSave?: (text: string) => void;
  placeholder?: string;
  /** Spaces per indent (default 2; Python 4). */
  indent?: number;
  /** Minimum height in px (default 160). */
  minHeight?: number;
  cls?: string;
  /** Show the language picker and the Format button in a small bar on top. */
  toolbar?: boolean;
  /** Called a moment after typing stops: the problems to show (e.g. a syntax check). */
  lint?: (text: string) => Problem[];
}

export const CODE_LANGS: [CodeLang, string][] = [
  ['js', 'JavaScript'], ['ts', 'TypeScript'], ['luau', 'Luau'], ['lua', 'Lua'], ['python', 'Python'], ['json', 'JSON'],
  ['css', 'CSS'], ['html', 'HTML'], ['svg', 'SVG'], ['xml', 'XML'], ['markdown', 'Markdown'], ['text', 'Plain text'],
];

/** Guess a language from a file name or the code itself. */
export function guessLang(text: string, name = ''): CodeLang {
  const ext = /\.([a-z]+)$/i.exec(name)?.[1]?.toLowerCase();
  const byExt: Record<string, CodeLang> = { js: 'js', mjs: 'js', cjs: 'js', ts: 'ts', luau: 'luau', lua: 'lua', py: 'python', json: 'json', css: 'css', html: 'html', htm: 'html', svg: 'svg', xml: 'xml', md: 'markdown' };
  if (ext && byExt[ext]) return byExt[ext];
  const t = text.trimStart();
  if (t.startsWith('<svg') || /^<\?xml[\s\S]*<svg/.test(t)) return 'svg';
  if (t.startsWith('<')) return 'html';
  if (/^[[{]/.test(t)) { try { JSON.parse(t); return 'json'; } catch { /* not JSON */ } }
  if (/^\s*(local\s+\w+\s*=|function\s+\w+[.:]?\w*\s*\(|--\[\[|--)/m.test(t) && /\bend\b/.test(t)) return 'luau';
  if (/^\s*(def |import |from \w+ import|class \w+.*:)/m.test(t)) return 'python';
  if (/^#{1,6} /m.test(t) && !/[;{}]\s*$/m.test(t)) return 'markdown';
  return 'js';
}


type Rule = [RegExp, string];
const words = (w: string) => new RegExp(`\\b(?:${w.trim().split(/\s+/).join('|')})\\b`, 'y');
const JS_KW = 'await break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while with yield async get set as';
const TS_KW = `${JS_KW} interface type enum implements private public protected readonly declare namespace abstract keyof infer is satisfies`;
const LUA_KW = 'and break do else elseif end for function goto if in local not or repeat return then until while continue export type typeof';
const PY_KW = 'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case';
const NUM: Rule = [/-?(?:0x[\da-f_]+|0b[01_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:e[+-]?\d+)?)n?\b/iy, 'num'];

const RULES: Record<string, Rule[]> = {
  js: [[/\/\/[^\n]*/y, 'com'], [/\/\*[\s\S]*?(?:\*\/|$)/y, 'com'], [/`(?:\\[\s\S]|\$\{[^}]*\}|[^`\\])*`?/y, 'str'], [/'(?:\\.|[^'\\\n])*'?/y, 'str'], [/"(?:\\.|[^"\\\n])*"?/y, 'str'],
    [words(JS_KW), 'kw'], [/\b(?:true|false|null|undefined|NaN|Infinity)\b/y, 'lit'], NUM, [/\b(?:vf|Math|JSON|Array|Object|String|Number|Promise|console)\b/y, 'bi'],
    [/[A-Za-z_$][\w$]*(?=\s*\()/y, 'fn'], [/[A-Za-z_$][\w$]*/y, ''], [/[{}()[\]]/y, 'br'], [/[=+\-*/%<>!&|^~?:.,;]+/y, 'op']],
  luau: [[/--\[(=*)\[[\s\S]*?(?:\]\1\]|$)/y, 'com'], [/--[^\n]*/y, 'com'], [/\[(=*)\[[\s\S]*?(?:\]\1\]|$)/y, 'str'], [/'(?:\\.|[^'\\\n])*'?/y, 'str'], [/"(?:\\.|[^"\\\n])*"?/y, 'str'], [/`(?:\\.|\{[^}]*\}|[^`\\])*`?/y, 'str'],
    [words(LUA_KW), 'kw'], [/\b(?:true|false|nil|self)\b/y, 'lit'], NUM, [/\b(?:game|workspace|script|Instance|Vector2|Vector3|UDim2|UDim|Color3|CFrame|Enum|math|string|table|task|print|warn|pairs|ipairs|require|typeof|tostring|tonumber)\b/y, 'bi'],
    [/[A-Za-z_][\w]*(?=\s*[({"'])/y, 'fn'], [/[A-Za-z_]\w*/y, ''], [/[{}()[\]]/y, 'br'], [/[=+\-*/%<>~#^.:,;]+/y, 'op']],
  python: [[/#[^\n]*/y, 'com'], [/(?:[rbuf]{0,2})("""|''')[\s\S]*?(?:\1|$)/iy, 'str'], [/(?:[rbuf]{0,2})'(?:\\.|[^'\\\n])*'?/iy, 'str'], [/(?:[rbuf]{0,2})"(?:\\.|[^"\\\n])*"?/iy, 'str'],
    [/@[\w.]+/y, 'bi'], [words(PY_KW), 'kw'], [/\b(?:True|False|None|self|cls)\b/y, 'lit'], NUM, [/\b(?:print|len|range|int|float|str|list|dict|set|tuple|open|enumerate|zip|map|filter|isinstance|super)\b/y, 'bi'],
    [/[A-Za-z_]\w*(?=\s*\()/y, 'fn'], [/[A-Za-z_]\w*/y, ''], [/[{}()[\]]/y, 'br'], [/[=+\-*/%<>!&|^~:.,;]+/y, 'op']],
  json: [[/"(?:\\.|[^"\\\n])*"(?=\s*:)/y, 'key'], [/"(?:\\.|[^"\\\n])*"?/y, 'str'], [/\b(?:true|false|null)\b/y, 'lit'], NUM, [/[{}[\]]/y, 'br'], [/[:,]/y, 'op']],
  css: [[/\/\*[\s\S]*?(?:\*\/|$)/y, 'com'], [/'(?:\\.|[^'\\\n])*'?|"(?:\\.|[^"\\\n])*"?/y, 'str'], [/#[\da-f]{3,8}\b/iy, 'num'], [/-?\d*\.?\d+(?:px|em|rem|%|deg|s|ms|vh|vw|fr)?\b/y, 'num'],
    [/@[\w-]+/y, 'kw'], [/[\w-]+(?=\s*:)/y, 'key'], [/[.#]?[A-Za-z_][\w-]*/y, 'fn'], [/[{}()[\]]/y, 'br'], [/[:;,>+~*]/y, 'op']],
  html: [[/<!--[\s\S]*?(?:-->|$)/y, 'com'], [/<\/?[A-Za-z][\w:-]*/y, 'kw'], [/\/?>/y, 'kw'], [/[A-Za-z_:][\w:.-]*(?==)/y, 'key'], [/"[^"]*"?|'[^']*'?/y, 'str'], [/&[\w#]+;/y, 'lit']],
  markdown: [[/^#{1,6} [^\n]*/my, 'kw'], [/```[\s\S]*?(?:```|$)/y, 'str'], [/`[^`\n]*`?/y, 'str'], [/\*\*[^*\n]+\*\*/y, 'key'], [/\*[^*\n]+\*/y, 'lit'], [/^\s*(?:[-*]|\d+\.) /my, 'op'], [/\[[^\]\n]*\]\([^)\n]*\)/y, 'fn']],
};
const rulesFor = (l: CodeLang): Rule[] | null =>
  l === 'ts' ? [RULES.js[0], RULES.js[1], RULES.js[2], RULES.js[3], RULES.js[4], [words(TS_KW), 'kw'], ...RULES.js.slice(6)] :
  l === 'lua' ? RULES.luau : l === 'xml' || l === 'svg' ? RULES.html : l === 'text' ? null : RULES[l] ?? null;


const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ───────────── highlighting, line by line ─────────────

/** What a line starts inside of (a comment or string still open from the line before), or null. */
export interface LineState { cls: string; end: string }
/** A token that opens something that can go on to the next lines: what closes it. */
function opened(lang: CodeLang, tok: string, cls: string): LineState | null {
  if (cls !== 'com' && cls !== 'str') return null;
  const js = lang === 'js' || lang === 'ts';
  if ((js || lang === 'css') && tok.startsWith('/*')) return tok.length >= 4 && tok.endsWith('*/') ? null : { cls, end: '*/' };
  if (js && tok.startsWith('`')) { const closed = tok.length > 1 && tok.endsWith('`') && !tok.endsWith('\\`'); return closed ? null : { cls, end: '`' }; }
  if (lang === 'python') { const m = /^[rbuf]{0,2}("""|\'\'\')/i.exec(tok); if (m) return tok.length >= m[0].length + 3 && tok.endsWith(m[1]) ? null : { cls, end: m[1] }; }
  if (lang === 'luau' || lang === 'lua') { const m = /^(?:--)?\[(=*)\[/.exec(tok); if (m) { const end = `]${m[1]}]`; return tok.length >= m[0].length + end.length && tok.endsWith(end) ? null : { cls, end }; } }
  if ((lang === 'html' || lang === 'xml' || lang === 'svg' || lang === 'markdown') && tok.startsWith('<!--')) return tok.endsWith('-->') && tok.length >= 7 ? null : { cls, end: '-->' };
  if (lang === 'markdown' && tok.startsWith('```')) return tok.length >= 6 && tok.endsWith('```') ? null : { cls, end: '```' };
  return null;
}
/** One line as HTML, and what the next line starts inside of. */
export function highlightLine(line: string, lang: CodeLang, state: LineState | null): { html: string; state: LineState | null } {
  const rules = rulesFor(lang);
  if (!rules) return { html: esc(line), state: null };
  let out = '', i = 0, plain = '';
  const flush = () => { if (plain) { out += esc(plain); plain = ''; } };
  if (state) {
    const at = line.indexOf(state.end);
    if (at < 0) return { html: `<span class="ce-${state.cls}">${esc(line)}</span>`, state };
    i = at + state.end.length; out = `<span class="ce-${state.cls}">${esc(line.slice(0, i))}</span>`; state = null;
  }
  while (i < line.length) {
    let hit = false;
    for (const [re, cls] of rules) {
      re.lastIndex = i;
      const m = re.exec(line);
      if (!m || m.index !== i || !m[0].length) continue;
      if (re.multiline && re.source.startsWith('^') && i > 0) continue;
      if (cls) { flush(); out += `<span class="ce-${cls}">${esc(m[0])}</span>`; } else plain += m[0];
      i += m[0].length; hit = true;
      if (cls && i >= line.length) state = opened(lang, m[0], cls);
      break;
    }
    if (!hit) plain += line[i++];
  }
  flush();
  return { html: out, state };
}
/** The whole code as HTML (tests, read-only views). */
export function highlight(text: string, lang: CodeLang): string {
  let state: LineState | null = null;
  return text.split('\n').map((l) => { const r = highlightLine(l, lang, state); state = r.state; return r.html; }).join('\n');
}

// ───────────── formatting ─────────────

/** Re-indent by blocks: braces / brackets for C-like code and JSON, keywords for Luau, tags for HTML / SVG. */
export function formatCode(text: string, lang: CodeLang, indent = 2): string {
  const unit = ' '.repeat(indent);
  if (lang === 'json') { try { return JSON.stringify(JSON.parse(text), null, indent); } catch { /* keep going */ } }
  if (lang === 'python' || lang === 'markdown' || lang === 'text') return text.replace(/[ \t]+$/gm, '');
  const lines = text.replace(/\t/g, unit).split('\n');
  let depth = 0, inBlockComment = false;
  const out: string[] = [];
  for (const raw of lines) {
    const t = raw.trim();
    if (!t) { out.push(''); continue; }
    // Strip strings and comments before counting.
    let code = t.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""');
    if (lang === 'luau' || lang === 'lua') code = code.replace(/--.*$/, '');
    else if (lang !== 'html' && lang !== 'xml' && lang !== 'svg') code = code.replace(/\/\/.*$/, '');
    if (inBlockComment) { out.push(unit.repeat(depth) + (t.startsWith('*') ? ' ' : '') + t); if (/\*\/|\]\]/.test(t)) inBlockComment = false; continue; }
    if (/^\/\*(?!.*\*\/)|^--\[\[(?!.*\]\])/.test(t)) inBlockComment = true;
    let opens = 0, closes = 0, lead = 0;
    if (lang === 'luau' || lang === 'lua') {
      // Openers: function, then, do, repeat and brackets; closers: end, until and brackets; else / elseif are both
      // (they close one branch and open the next), so they sit one level out.
      const toks = code.match(/\b(?:function|then|do|repeat|end|until|else|elseif)\b|[{}()[\]]/g) ?? [];
      for (const k of toks) {
        if (k === 'else') { closes++; opens++; }
        else if (k === 'elseif') closes++;
        else if (/^(?:function|then|do|repeat|[{([])$/.test(k)) opens++;
        else closes++;
      }
      lead = /^(?:end|until|else|elseif)\b|^[})\]]/.test(t) ? 1 : 0;
      out.push(unit.repeat(Math.max(0, depth - lead)) + t);
      depth = Math.max(0, depth + opens - closes);
      continue;
    }
    if (lang === 'html' || lang === 'xml' || lang === 'svg') {
      const open = (code.match(/<[A-Za-z][^>]*[^/]>|<[A-Za-z]>/g) ?? []).length - (code.match(/<[A-Za-z][^>]*\/>/g) ?? []).length;
      const close = (code.match(/<\/[A-Za-z]/g) ?? []).length;
      const startsClose = /^<\//.test(t);
      const before = Math.max(0, depth - (startsClose ? 1 : 0));
      out.push(unit.repeat(before) + t);
      depth = Math.max(0, depth + Math.max(0, open) - close);
      continue;
    }
    for (const ch of code) { if ('{(['.includes(ch)) opens++; else if ('})]'.includes(ch)) { if (opens) opens--; else closes++; } }
    const startsClose = /^[})\]]/.test(t), caseLine = /^(?:case\b.*|default):/.test(t);
    const before = Math.max(0, depth - (startsClose ? 1 : 0) - (caseLine && depth > 0 ? 0 : 0));
    out.push(unit.repeat(before) + t);
    depth = Math.max(0, depth - closes + opens);
  }
  return out.join('\n');
}


const PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`' };
const COMMENT: Partial<Record<CodeLang, [string, string?]>> = { js: ['//'], ts: ['//'], luau: ['--'], lua: ['--'], python: ['#'], css: ['/*', '*/'], html: ['<!--', '-->'], xml: ['<!--', '-->'], svg: ['<!--', '-->'], markdown: ['<!--', '-->'] };


// ───────────── the component ─────────────

/** Something wrong in the code: 1-based line and column (as editors show them). */
export interface Problem { line: number; col?: number; length?: number; message: string; severity?: 'error' | 'warning' }

export class CodeEditor {
  readonly el: HTMLDivElement;
  readonly textarea: HTMLTextAreaElement;
  private view: HTMLElement; private lit: HTMLElement; private gutter: HTMLElement; private marks: HTMLElement;
  private lineHi: HTMLElement; private status: HTMLElement; private list: HTMLElement;
  private langSel: HTMLSelectElement | null = null;
  private findBar: HTMLElement | null = null;
  private o: CodeEditorOptions;
  lang: CodeLang;
  /** The lines, and per line its colored HTML and the state it starts in, worked out up to `known`. */
  private lines: string[] = [''];
  private html: string[] = []; private states: (LineState | null)[] = [null]; private known = 0;
  private problems: Problem[] = [];
  private found: { from: number; to: number }[] = [];
  private lh = 18; private cw = 7.2; private padTop = 8; private padLeft = 10;
  private lintTimer = 0; private raf = 0;

  constructor(o: CodeEditorOptions = {}) {
    this.o = o;
    this.lang = o.lang ?? guessLang(o.value ?? '');
    this.textarea = h('textarea', { class: 'ce-input', spellcheck: 'false', wrap: 'off', autocapitalize: 'off', autocomplete: 'off', placeholder: o.placeholder ?? '' }) as HTMLTextAreaElement;
    this.textarea.value = o.value ?? '';
    this.textarea.readOnly = !!o.readOnly;
    this.lit = h('div', { class: 'ce-hl', 'aria-hidden': 'true' });
    this.marks = h('div', { class: 'ce-marks', 'aria-hidden': 'true' });
    this.lineHi = h('div', { class: 'ce-line' });
    this.view = h('div', { class: 'ce-scroll' }, this.lineHi, this.marks, this.lit, this.textarea);
    this.gutter = h('div', { class: 'ce-gutter' });
    this.status = h('div', { class: 'ce-status', title: 'Where the caret is' });
    this.list = h('div', { class: 'ce-problems', hidden: true });
    const bar = o.toolbar ? this.toolbar() : null;
    this.el = h('div', { class: `ce${o.readOnly ? ' ro' : ''}${o.cls ? ` ${o.cls}` : ''}` }, bar,
      h('div', { class: 'ce-body', style: { minHeight: `${o.minHeight ?? 160}px` } }, this.gutter, this.view), this.list, this.status);
    const ta = this.textarea;
    ta.addEventListener('input', () => this.edited());
    ta.addEventListener('scroll', () => this.paint());
    for (const ev of ['keyup', 'click', 'select', 'focus', 'blur']) ta.addEventListener(ev, () => this.caret());
    ta.addEventListener('keydown', (e) => this.key(e));
    this.gutter.addEventListener('click', (e) => { const ln = Number((e.target as HTMLElement).closest<HTMLElement>('[data-line]')?.dataset.line); if (ln) { const p = this.problems.find((x) => x.line === ln); this.reveal(ln, p?.col ?? 1); } });
    // Measuring needs the element on the page: the first frame it is.
    new ResizeObserver(() => { this.measure(); this.paint(); }).observe(this.view);
    this.reset();
  }

  get value() { return this.textarea.value; }
  set value(t: string) { this.textarea.value = t; this.reset(); }
  setLang(l: CodeLang) { this.lang = l; if (this.langSel) this.langSel.value = l; this.known = 0; this.html = []; this.paint(); this.relint(); }
  focus() { this.textarea.focus(); }
  format() { const t = formatCode(this.textarea.value, this.lang, this.indentSize()); if (t !== this.textarea.value) this.replaceAll(t); }
  /** How many lines the code has. */
  get lineCount() { return this.lines.length; }

  /** Show these problems (the red marks, the list under the code). */
  setProblems(ps: Problem[]) { this.given = ps; this.show(); }
  /** Problems given from outside (`setProblems`) and those the `lint` check found, together. */
  private given: Problem[] = []; private linted: Problem[] = [];
  private show() {
    const ps = [...this.linted, ...this.given];
    this.problems = [...ps].sort((a, b) => a.line - b.line || (a.col ?? 0) - (b.col ?? 0));
    this.list.hidden = !this.problems.length;
    // Each row: where (click to go there), the message (select it, or click to go there), and a copy button. The text
    // can be selected and copied like any text: a click that made a selection doesn't move the caret.
    const text = (p: Problem) => `Line ${p.line}${p.col ? `:${p.col}` : ''}: ${p.message}`;
    const copy = (t: string, b: HTMLElement) => void navigator.clipboard?.writeText(t).then(() => { const was = b.textContent; b.textContent = 'Copied'; b.classList.add('done'); setTimeout(() => { b.textContent = was; b.classList.remove('done'); }, 1200); });
    const go = (p: Problem) => () => { if (!window.getSelection()?.isCollapsed) return; this.reveal(p.line, p.col ?? 1); };
    const n = this.problems.length, errs = this.problems.filter((p) => (p.severity ?? 'error') === 'error').length;
    const all: HTMLElement = h('button', { type: 'button', class: 'ce-copy', title: 'Copy every problem as text', onclick: () => copy(this.problems.map(text).join('\n'), all) }, 'Copy all');
    this.list.replaceChildren(
      h('div', { class: 'ce-problems-head' }, h('span', {}, `${errs ? `${errs} error${errs === 1 ? '' : 's'}` : ''}${errs && n > errs ? ', ' : ''}${n > errs ? `${n - errs} warning${n - errs === 1 ? '' : 's'}` : ''}`), h('span', { class: 'spacer' }), all),
      ...this.problems.slice(0, 200).map((p) => {
        const c: HTMLElement = h('button', { type: 'button', class: 'ce-copy', title: 'Copy this message', onclick: (e: Event) => { e.stopPropagation(); copy(text(p), c); } }, 'Copy');
        return h('div', { class: `ce-problem ${p.severity ?? 'error'}`, role: 'button', tabindex: '0', title: 'Click to go to this line; drag across the message to select it', onclick: go(p), onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') this.reveal(p.line, p.col ?? 1); } },
          h('span', { class: 'ce-where' }, `Line ${p.line}${p.col ? `:${p.col}` : ''}`), h('span', { class: 'ce-msg' }, p.message), c);
      }));
    this.el.classList.toggle('has-problems', this.problems.some((p) => (p.severity ?? 'error') === 'error'));
    this.paint(); this.caret();
  }
  get problemsShown() { return this.problems; }
  /** Put the caret at a line and column (1-based), scrolled into the middle of the view. */
  reveal(line: number, col = 1) {
    const ta = this.textarea, ln = Math.max(1, Math.min(this.lines.length, line));
    let at = 0; for (let i = 0; i < ln - 1; i++) at += this.lines[i].length + 1;
    at += Math.max(0, Math.min(this.lines[ln - 1].length, col - 1));
    ta.focus(); ta.setSelectionRange(at, at);
    ta.scrollTop = Math.max(0, (ln - 1) * this.lh - ta.clientHeight / 3);
    this.paint(); this.caret();
  }

  private indentSize() { return this.o.indent ?? (this.lang === 'python' ? 4 : 2); }
  private toolbar() {
    this.langSel = h('select', { class: 'ce-lang', title: 'Language (colors and formatting)' }, ...CODE_LANGS.map(([v, l]) => h('option', { value: v }, l))) as HTMLSelectElement;
    this.langSel.value = this.lang;
    this.langSel.onchange = () => this.setLang(this.langSel!.value as CodeLang);
    return h('div', { class: 'ce-bar' }, this.langSel, h('span', { class: 'spacer' }),
      h('button', { type: 'button', class: 'btn small', title: 'Find (Ctrl+F) and replace (Ctrl+H)', onclick: () => this.openFind(false) }, 'Find'),
      h('button', { type: 'button', class: 'btn small', title: 'Go to a line (Ctrl+G)', onclick: () => this.goToLine() }, 'Go to line'),
      this.o.readOnly ? null : h('button', { type: 'button', class: 'btn small', title: 'Re-indent the code (Ctrl+Shift+F)', onclick: () => this.format() }, 'Format'));
  }
  private measure() {
    const cs = getComputedStyle(this.textarea);
    this.lh = parseFloat(cs.lineHeight) || 18; this.padTop = parseFloat(cs.paddingTop) || 0; this.padLeft = parseFloat(cs.paddingLeft) || 0;
    const g = document.createElement('canvas').getContext('2d'); if (g) { g.font = `${cs.fontSize} ${cs.fontFamily}`; this.cw = g.measureText('0123456789').width / 10 || 7.2; }
  }
  /** The text was set from outside: everything is worked out again. */
  private reset() { this.lines = this.textarea.value.split('\n'); this.known = 0; this.html = []; this.states = [null]; this.paint(); this.caret(); this.relint(); }
  /** Typed: only the lines from the first changed one on are colored again. */
  private edited() {
    const t = this.textarea.value, old = this.lines;
    const next = t.split('\n');
    let k = 0; const n = Math.min(old.length, next.length);
    while (k < n && old[k] === next[k]) k++;
    this.lines = next; this.known = Math.min(this.known, k); this.html.length = Math.min(this.html.length, k); this.states.length = Math.min(this.states.length, k + 1);
    this.paint(); this.caret();
    this.o.onChange?.(t);
    this.relint();
  }
  private relint() {
    if (!this.o.lint) return;
    clearTimeout(this.lintTimer);
    this.lintTimer = window.setTimeout(() => { try { this.linted = this.o.lint!(this.textarea.value); this.show(); } catch { /* the checker failed: keep what is shown */ } }, 350);
  }
  /** Lines colored up to `upto` (exclusive). */
  private upTo(upto: number) {
    for (let i = this.known; i < Math.min(upto, this.lines.length); i++) {
      const r = highlightLine(this.lines[i], this.lang, this.states[i] ?? null);
      this.html[i] = r.html; this.states[i + 1] = r.state; this.known = i + 1;
    }
  }
  /** Draw the lines on screen (and a few around them): colors, numbers, marks. */
  private paint() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); });
  }
  private draw() {
    const ta = this.textarea, top = ta.scrollTop, hgt = ta.clientHeight || 400, lh = this.lh;
    const a = Math.max(0, Math.floor((top - this.padTop) / lh) - 5), b = Math.min(this.lines.length, Math.ceil((top + hgt) / lh) + 5);
    this.upTo(b);
    const y0 = this.padTop + a * lh - top;
    this.lit.style.transform = `translate(${-ta.scrollLeft}px, ${y0}px)`;
    this.lit.innerHTML = this.html.slice(a, b).map((x) => `<div class="ce-ln">${x || ' '}</div>`).join('');
    // Line numbers, with a mark where there is a problem.
    const bad = new Map<number, Problem>(); for (const p of this.problems) if (!bad.has(p.line)) bad.set(p.line, p);
    const digits = String(this.lines.length).length;
    this.gutter.style.minWidth = `${digits * this.cw + 22}px`;
    this.gutter.replaceChildren(h('div', { class: 'ce-nums', style: { transform: `translateY(${y0}px)` } }, ...Array.from({ length: b - a }, (_, i) => {
      const n = a + i + 1, p = bad.get(n);
      return h('div', { class: `ce-lno${p ? ` ${p.severity ?? 'error'}` : ''}`, 'data-line': String(n), title: p ? p.message : '' }, String(n));
    })));
    // Wavy lines under the problems' places, and found text lit.
    const out: HTMLElement[] = [];
    for (const p of this.problems) {
      if (p.line - 1 < a || p.line - 1 >= b) continue;
      const text = this.lines[p.line - 1] ?? '', c = Math.max(0, (p.col ?? 1) - 1), len = p.length ?? Math.max(1, (/^[\w$.]+/.exec(text.slice(c))?.[0].length ?? 0) || text.length - c);
      out.push(h('div', { class: `ce-squiggle ${p.severity ?? 'error'}`, title: p.message, style: { top: `${this.padTop + (p.line - 1) * lh - top + lh - 3}px`, left: `${this.padLeft + c * this.cw - ta.scrollLeft}px`, width: `${Math.max(1, len) * this.cw}px` } }));
    }
    if (this.found.length) {
      let at = 0; const starts: number[] = []; for (let i = 0; i < b; i++) { starts.push(at); at += this.lines[i].length + 1; }
      for (const f of this.found) {
        let ln = a; while (ln + 1 < b && starts[ln + 1] <= f.from) ln++;
        if (f.from < starts[a] || ln >= b) continue;
        out.push(h('div', { class: 'ce-hit', style: { top: `${this.padTop + ln * lh - top}px`, left: `${this.padLeft + (f.from - starts[ln]) * this.cw - ta.scrollLeft}px`, width: `${Math.max(1, f.to - f.from) * this.cw}px`, height: `${lh}px` } }));
      }
    }
    this.marks.replaceChildren(...out);
    this.caretLine();
  }
  /** Where the caret is: the lit line and the status line. */
  private caret() {
    const ta = this.textarea, v = ta.value, s = ta.selectionStart;
    let line = 1, ls = 0; for (let i = v.indexOf('\n'); i >= 0 && i < s; i = v.indexOf('\n', i + 1)) { line++; ls = i + 1; }
    const sel = ta.selectionEnd - s;
    this.status.textContent = `Ln ${line}, Col ${s - ls + 1}${sel ? ` (${sel} selected)` : ''} · ${this.lines.length} lines${this.problems.length ? ` · ${this.problems.length} problem${this.problems.length > 1 ? 's' : ''}` : ''}`;
    this.curLine = line; this.caretLine();
  }
  private curLine = 1;
  private caretLine() {
    const ta = this.textarea;
    this.lineHi.style.top = `${this.padTop + (this.curLine - 1) * this.lh - ta.scrollTop}px`;
    this.lineHi.style.height = `${this.lh}px`;
    this.lineHi.hidden = document.activeElement !== ta;
  }

  // ── find, replace, go to line
  private openFind(replace: boolean) {
    if (!this.findBar) {
      const q = h('input', { type: 'text', class: 'ce-q', placeholder: 'Find', title: 'What to find (Enter: next, Shift+Enter: previous)' }) as HTMLInputElement;
      const r = h('input', { type: 'text', class: 'ce-r', placeholder: 'Replace with', title: 'What to put instead' }) as HTMLInputElement;
      const opt = (label: string, title: string) => { const b = h('button', { type: 'button', class: 'ce-opt', title }, label) as HTMLButtonElement; b.onclick = () => { b.classList.toggle('on'); this.search(q.value); }; return b; };
      const mc = opt('Aa', 'Match case'), ww = opt('W', 'Whole words'), rx = opt('.*', 'Regular expression');
      const count = h('span', { class: 'ce-count' });
      const go = (back: boolean) => this.findNext(q.value, back);
      q.addEventListener('input', () => this.search(q.value));
      for (const box of [q, r]) box.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); this.closeFind(); }
        else if (e.key === 'Enter' && box === q) { e.preventDefault(); go(e.shiftKey); }
        else if (e.key === 'Enter') { e.preventDefault(); this.replaceOne(q.value, r.value); }
      });
      this.findBar = h('div', { class: 'ce-find' }, q, mc, ww, rx, count,
        h('button', { type: 'button', class: 'btn small', title: 'Previous (Shift+F3)', onclick: () => go(true) }, '↑'),
        h('button', { type: 'button', class: 'btn small', title: 'Next (F3)', onclick: () => go(false) }, '↓'),
        h('div', { class: 'ce-repl' }, r,
          h('button', { type: 'button', class: 'btn small', title: 'Replace this one, go to the next', onclick: () => this.replaceOne(q.value, r.value) }, 'Replace'),
          h('button', { type: 'button', class: 'btn small', title: 'Replace every one', onclick: () => this.replaceEvery(q.value, r.value) }, 'All')),
        h('button', { type: 'button', class: 'ce-x', title: 'Close (Esc)', onclick: () => this.closeFind() }, '×'));
      Object.assign(this.findBar, { q, r, mc, ww, rx, count });
      this.el.querySelector('.ce-body')!.prepend(this.findBar);
    }
    const fb = this.findBar as HTMLElement & { q: HTMLInputElement; r: HTMLInputElement };
    fb.hidden = false; fb.classList.toggle('with-replace', replace || this.o.readOnly === false && fb.classList.contains('with-replace'));
    if (replace) fb.classList.add('with-replace');
    const ta = this.textarea, sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    if (sel && !sel.includes('\n')) fb.q.value = sel;
    fb.q.focus(); fb.q.select(); this.search(fb.q.value);
  }
  private closeFind() { if (this.findBar) this.findBar.hidden = true; this.found = []; this.paint(); this.textarea.focus(); }
  private pattern(q: string): RegExp | null {
    if (!q || !this.findBar) return null;
    const fb = this.findBar as HTMLElement & { mc: HTMLElement; ww: HTMLElement; rx: HTMLElement };
    let src = fb.rx.classList.contains('on') ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (fb.ww.classList.contains('on')) src = `\\b${src}\\b`;
    try { return new RegExp(src, fb.mc.classList.contains('on') ? 'g' : 'gi'); } catch { return null; }
  }
  private search(q: string) {
    const re = this.pattern(q), v = this.textarea.value; this.found = [];
    if (re) for (let m = re.exec(v); m && this.found.length < 5000; m = re.exec(v)) { if (!m[0].length) { re.lastIndex++; continue; } this.found.push({ from: m.index, to: m.index + m[0].length }); }
    const c = (this.findBar as (HTMLElement & { count: HTMLElement }) | null)?.count;
    if (c) c.textContent = q ? (this.found.length ? `${this.found.length} found` : 'Not found') : '';
    this.paint();
  }
  private findNext(q: string, back = false) {
    this.search(q); if (!this.found.length) return;
    const ta = this.textarea, at = back ? ta.selectionStart : ta.selectionEnd;
    const f = back ? [...this.found].reverse().find((x) => x.to <= at - (ta.selectionEnd > ta.selectionStart ? 0 : 0) && x.from < ta.selectionStart) ?? this.found[this.found.length - 1] : this.found.find((x) => x.from >= at) ?? this.found[0];
    ta.setSelectionRange(f.from, f.to);
    const line = ta.value.slice(0, f.from).split('\n').length;
    if ((line - 1) * this.lh < ta.scrollTop || (line + 1) * this.lh > ta.scrollTop + ta.clientHeight) ta.scrollTop = Math.max(0, (line - 1) * this.lh - ta.clientHeight / 3);
    this.paint(); this.caret();
  }
  private replaceOne(q: string, r: string) {
    if (this.textarea.readOnly) return;
    const ta = this.textarea, re = this.pattern(q); if (!re) return;
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd), one = new RegExp(`^(?:${re.source})$`, re.flags.replace('g', ''));
    if (sel && one.test(sel)) { const s = ta.selectionStart; const t = sel.replace(one, r); this.insert(t, s, ta.selectionEnd, s + t.length); }
    this.findNext(q);
  }
  private replaceEvery(q: string, r: string) {
    if (this.textarea.readOnly) return;
    const re = this.pattern(q); if (!re) return;
    const n = this.found.length, t = this.textarea.value.replace(re, r);
    if (t !== this.textarea.value) this.replaceAll(t);
    this.search(q);
    const c = (this.findBar as (HTMLElement & { count: HTMLElement }) | null)?.count; if (c) c.textContent = `${n} replaced`;
  }
  private goToLine() {
    const n = Number(window.prompt?.(`Go to line (1–${this.lines.length})`, String(this.curLine)) ?? '');
    if (n > 0) this.reveal(n, 1);
  }
  /** F8 / Shift+F8: the next / previous problem. */
  private nextProblem(back: boolean) {
    if (!this.problems.length) return;
    const ps = this.problems, at = this.curLine;
    const p = back ? [...ps].reverse().find((x) => x.line < at) ?? ps[ps.length - 1] : ps.find((x) => x.line > at) ?? ps[0];
    this.reveal(p.line, p.col ?? 1);
  }

  /** Replace text keeping the browser's undo (execCommand where it exists). */
  private insert(text: string, from = this.textarea.selectionStart, to = this.textarea.selectionEnd, selStart?: number, selEnd?: number) {
    const ta = this.textarea;
    ta.setSelectionRange(from, to);
    const ok = typeof document.execCommand === 'function' && document.execCommand('insertText', false, text);
    if (!ok) { ta.setRangeText(text, from, to, 'end'); ta.dispatchEvent(new Event('input')); }
    if (selStart !== undefined) ta.setSelectionRange(selStart, selEnd ?? selStart);
  }
  /** Put this text in place of all the code, as one step Ctrl+Z takes back. */
  replaceAll(t: string) { const p = this.textarea.selectionStart; this.insert(t, 0, this.textarea.value.length); this.textarea.setSelectionRange(Math.min(p, t.length), Math.min(p, t.length)); }

  private lineRange() {
    const ta = this.textarea, v = ta.value;
    const a = v.lastIndexOf('\n', ta.selectionStart - 1) + 1;
    let b = v.indexOf('\n', Math.max(ta.selectionEnd - (ta.selectionEnd > ta.selectionStart && v[ta.selectionEnd - 1] === '\n' ? 1 : 0), ta.selectionStart));
    if (b < 0) b = v.length;
    return [a, b] as const;
  }

  private key(e: KeyboardEvent) {
    e.stopPropagation();
    const ta = this.textarea;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && this.o.onSave) { e.preventDefault(); this.o.onSave(ta.value); return; }
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (k === 'f' || k === 'h')) { e.preventDefault(); this.openFind(k === 'h' && !ta.readOnly); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'g') { e.preventDefault(); this.goToLine(); return; }
    if (e.key === 'F3') { e.preventDefault(); const q = (this.findBar as (HTMLElement & { q: HTMLInputElement }) | null)?.q.value; if (q) this.findNext(q, e.shiftKey); else this.openFind(false); return; }
    if (e.key === 'F8') { e.preventDefault(); this.nextProblem(e.shiftKey); return; }
    if (e.key === 'Escape' && this.findBar && !this.findBar.hidden) { e.preventDefault(); this.closeFind(); return; }
    if (ta.readOnly) return;
    const v = ta.value, s = ta.selectionStart, en = ta.selectionEnd, unit = ' '.repeat(this.indentSize());
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); this.format(); return; }
    if (e.key === 'Tab') {
      e.preventDefault();
      if (s === en && !e.shiftKey) { this.insert(unit); return; }
      const [a, b] = this.lineRange(), block = v.slice(a, b);
      const lines = block.split('\n');
      const next = e.shiftKey ? lines.map((l) => l.replace(new RegExp(`^ {1,${unit.length}}|^\\t`), '')) : lines.map((l) => unit + l);
      const t = next.join('\n');
      this.insert(t, a, b, a, a + t.length);
      return;
    }
    if (mod && e.key === '/') {
      e.preventDefault();
      const c = COMMENT[this.lang];
      if (!c) return;
      const [a, b] = this.lineRange(), lines = v.slice(a, b).split('\n');
      const [open, close] = c;
      const isOn = lines.filter((l) => l.trim()).every((l) => l.trimStart().startsWith(open));
      const next = lines.map((l) => {
        if (!l.trim()) return l;
        if (isOn) { let x = l.replace(open + ' ', '').replace(open, ''); if (close) x = x.replace(' ' + close, '').replace(close, ''); return x; }
        const ind = /^\s*/.exec(l)![0];
        return `${ind}${open} ${l.slice(ind.length)}${close ? ` ${close}` : ''}`;
      });
      const t = next.join('\n');
      this.insert(t, a, b, a, a + t.length);
      return;
    }
    if (mod && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      const [a, b] = this.lineRange(), t = v.slice(a, b);
      this.insert(`\n${t}`, b, b, s + t.length + 1, en + t.length + 1);
      return;
    }
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const [a, b] = this.lineRange(), cur = v.slice(a, b);
      if (e.key === 'ArrowUp' && a > 0) {
        const pa = v.lastIndexOf('\n', a - 2) + 1, prev = v.slice(pa, a - 1);
        this.insert(`${cur}\n${prev}`, pa, b, s - (a - pa), en - (a - pa));
      } else if (e.key === 'ArrowDown' && b < v.length) {
        let nb = v.indexOf('\n', b + 1); if (nb < 0) nb = v.length;
        const nxt = v.slice(b + 1, nb), shift = nxt.length + 1;
        this.insert(`${nxt}\n${cur}`, a, nb, s + shift, en + shift);
      }
      return;
    }
    if (e.key === 'Enter' && !mod) {
      e.preventDefault();
      const ls = v.lastIndexOf('\n', s - 1) + 1, line = v.slice(ls, s), ind = /^\s*/.exec(line)![0];
      const before = line.trimEnd(), after = v.slice(en, v.indexOf('\n', en) < 0 ? v.length : v.indexOf('\n', en));
      const opens = /[{([]$/.test(before) || (this.lang === 'python' && /:$/.test(before)) ||
        ((this.lang === 'luau' || this.lang === 'lua') && /\b(?:then|do|repeat|else)$|\bfunction\b[^)]*\)$|=\s*function\s*\([^)]*\)$/.test(before) && !/\bend\b/.test(before));
      const closer = /^[})\]]/.test(after.trimStart());
      if (opens && closer) { const t = `\n${ind}${unit}\n${ind}`; this.insert(t, s, en, s + 1 + ind.length + unit.length); return; }
      this.insert(`\n${ind}${opens ? unit : ''}`);
      return;
    }
    if (e.key === 'Backspace' && s === en && s > 0) {
      const a = v[s - 1], b = v[s];
      if (PAIRS[a] && PAIRS[a] === b) { e.preventDefault(); this.insert('', s - 1, s + 1); return; }
      // Back over a whole indent unit.
      const ls = v.lastIndexOf('\n', s - 1) + 1, pre = v.slice(ls, s);
      if (pre.length && /^ +$/.test(pre)) { e.preventDefault(); const k = ((pre.length - 1) % unit.length) + 1; this.insert('', s - k, s); return; }
    }
    if (e.key.length === 1 && !mod && !e.altKey) {
      const ch = e.key;
      // Step over a closer that's already there.
      if ((')]}'.includes(ch) || `"'\``.includes(ch)) && v[s] === ch && s === en) { e.preventDefault(); ta.setSelectionRange(s + 1, s + 1); return; }
      if (PAIRS[ch]) {
        const prev = v[s - 1] ?? '', quote = `"'\``.includes(ch);
        // Quotes pair only between words (not in “don't”); in Markdown and plain text nothing pairs.
        if (this.lang === 'markdown' || this.lang === 'text' || (quote && /\w/.test(prev))) return;
        e.preventDefault();
        const sel = v.slice(s, en);
        this.insert(`${ch}${sel}${PAIRS[ch]}`, s, en, s + 1, s + 1 + sel.length);
        return;
      }
      // A closer typed on a line of only spaces goes one indent out.
      if ('}])'.includes(ch) && s === en) {
        const ls = v.lastIndexOf('\n', s - 1) + 1, pre = v.slice(ls, s);
        if (pre.length >= unit.length && /^ +$/.test(pre)) { e.preventDefault(); this.insert(pre.slice(unit.length) + ch, ls, s); return; }
      }
    }
  }
}
