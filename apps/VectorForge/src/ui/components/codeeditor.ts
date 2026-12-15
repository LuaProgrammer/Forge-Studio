// CodeEditor: the one code box of the app (extension code, SVG corners, the AI prompt, extension `code` fields).
// A real editor in a single component: line numbers, syntax colors for JavaScript / TypeScript, Luau / Lua, Python,
// JSON, CSS, HTML / XML / SVG and Markdown, the current line lit, and the keys you'd expect —
//  • Tab / Shift+Tab indent and outdent (the selected lines too), Enter keeps the indent (and adds one after `{`,
//    `(`, `[`, `:` in Python, `then` / `do` / `function` in Luau), a typed closer steps over the one already there
//  • brackets and quotes close themselves; Backspace in an empty pair takes both
//  • Ctrl+/ comments the lines in or out, Ctrl+D duplicates the line, Alt+↑/↓ moves it, Ctrl+Shift+F formats
//  • Format re-indents by the code's blocks (braces, Luau's keywords, Python's colons are kept as written)
// It's a <textarea> laid over a colored <pre>, so typing, undo, IME and the clipboard are the browser's own.
import { h } from '../dom';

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

// ───────────── highlighting ─────────────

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

/** The code as HTML with a span per colored token (exported for tests). */
export function highlight(text: string, lang: CodeLang): string {
  const rules = rulesFor(lang);
  if (!rules) return esc(text);
  let out = '', i = 0, plain = '';
  const flush = () => { if (plain) { out += esc(plain); plain = ''; } };
  // A regex with /m and ^ only matches at a line start: test that by hand (sticky + ^ needs the m flag).
  while (i < text.length) {
    let hit = false;
    for (const [re, cls] of rules) {
      re.lastIndex = i;
      const m = re.exec(text);
      if (!m || m.index !== i || !m[0].length) continue;
      if (re.multiline && re.source.startsWith('^') && i > 0 && text[i - 1] !== '\n') continue;
      if (cls) { flush(); out += `<span class="ce-${cls}">${esc(m[0])}</span>`; } else plain += m[0];
      i += m[0].length; hit = true; break;
    }
    if (!hit) plain += text[i++];
  }
  flush();
  return out;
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

// ───────────── the component ─────────────

const PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`' };
const COMMENT: Partial<Record<CodeLang, [string, string?]>> = { js: ['//'], ts: ['//'], luau: ['--'], lua: ['--'], python: ['#'], css: ['/*', '*/'], html: ['<!--', '-->'], xml: ['<!--', '-->'], svg: ['<!--', '-->'], markdown: ['<!--', '-->'] };

export class CodeEditor {
  readonly el: HTMLDivElement;
  readonly textarea: HTMLTextAreaElement;
  private pre: HTMLElement;
  private gutter: HTMLElement;
  private lineHi: HTMLElement;
  private langSel: HTMLSelectElement | null = null;
  private o: CodeEditorOptions;
  private lines = 0;
  lang: CodeLang;

  constructor(o: CodeEditorOptions = {}) {
    this.o = o;
    this.lang = o.lang ?? guessLang(o.value ?? '');
    this.textarea = h('textarea', { class: 'ce-input', spellcheck: 'false', wrap: 'off', autocapitalize: 'off', autocomplete: 'off', placeholder: o.placeholder ?? '' }) as HTMLTextAreaElement;
    this.textarea.value = o.value ?? '';
    this.textarea.readOnly = !!o.readOnly;
    this.pre = h('pre', { class: 'ce-hl', 'aria-hidden': 'true' });
    this.gutter = h('div', { class: 'ce-gutter', 'aria-hidden': 'true' });
    this.lineHi = h('div', { class: 'ce-line' });
    const scroller = h('div', { class: 'ce-scroll' }, this.lineHi, this.pre, this.textarea);
    const bar = o.toolbar ? this.toolbar() : null;
    this.el = h('div', { class: `ce${o.readOnly ? ' ro' : ''}${o.cls ? ` ${o.cls}` : ''}` }, bar, h('div', { class: 'ce-body', style: { minHeight: `${o.minHeight ?? 160}px` } }, this.gutter, scroller));
    this.textarea.addEventListener('input', () => { this.paint(); o.onChange?.(this.textarea.value); });
    this.textarea.addEventListener('scroll', () => this.syncScroll());
    for (const ev of ['keyup', 'click', 'select', 'focus']) this.textarea.addEventListener(ev, () => this.markLine());
    this.textarea.addEventListener('keydown', (e) => this.key(e));
    this.paint();
  }

  get value() { return this.textarea.value; }
  set value(t: string) { this.textarea.value = t; this.paint(); }
  setLang(l: CodeLang) { this.lang = l; if (this.langSel) this.langSel.value = l; this.paint(); }
  focus() { this.textarea.focus(); }
  format() { const t = formatCode(this.textarea.value, this.lang, this.indentSize()); if (t !== this.textarea.value) this.replaceAll(t); }

  private indentSize() { return this.o.indent ?? (this.lang === 'python' ? 4 : 2); }
  private toolbar() {
    this.langSel = h('select', { class: 'ce-lang', title: 'Language (colors and formatting)' }, ...CODE_LANGS.map(([v, l]) => h('option', { value: v }, l))) as HTMLSelectElement;
    this.langSel.value = this.lang;
    this.langSel.onchange = () => this.setLang(this.langSel!.value as CodeLang);
    return h('div', { class: 'ce-bar' }, this.langSel, h('span', { class: 'spacer' }),
      this.o.readOnly ? null : h('button', { class: 'btn small', title: 'Re-indent the code (Ctrl+Shift+F)', onclick: () => this.format() }, 'Format'));
  }

  /** Redraw the colors and line numbers. */
  private paint() {
    const t = this.textarea.value;
    // A trailing newline needs a line of its own in the <pre> to stay as tall as the textarea.
    this.pre.innerHTML = highlight(t, this.lang) + (t.endsWith('\n') || !t ? ' ' : '');
    const n = t.split('\n').length;
    if (this.lines !== n) { this.lines = n; this.gutter.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n'); }
    this.markLine();
    this.syncScroll();
  }
  private syncScroll() {
    const ta = this.textarea;
    this.pre.style.transform = `translate(${-ta.scrollLeft}px, ${-ta.scrollTop}px)`;
    this.gutter.scrollTop = ta.scrollTop;
    this.lineHi.style.transform = `translateY(${-ta.scrollTop}px)`;
  }
  private markLine() {
    const ta = this.textarea, line = ta.value.slice(0, ta.selectionStart).split('\n').length - 1;
    const lh = parseFloat(getComputedStyle(ta).lineHeight) || 18, pad = parseFloat(getComputedStyle(ta).paddingTop) || 0;
    this.lineHi.style.top = `${pad + line * lh}px`;
    this.lineHi.style.height = `${lh}px`;
    this.lineHi.hidden = document.activeElement !== ta;
  }

  /** Replace text keeping the browser's undo (execCommand where it exists). */
  private insert(text: string, from = this.textarea.selectionStart, to = this.textarea.selectionEnd, selStart?: number, selEnd?: number) {
    const ta = this.textarea;
    ta.setSelectionRange(from, to);
    const ok = typeof document.execCommand === 'function' && document.execCommand('insertText', false, text);
    if (!ok) { ta.setRangeText(text, from, to, 'end'); ta.dispatchEvent(new Event('input')); }
    if (selStart !== undefined) ta.setSelectionRange(selStart, selEnd ?? selStart);
  }
  private replaceAll(t: string) { const p = this.textarea.selectionStart; this.insert(t, 0, this.textarea.value.length); this.textarea.setSelectionRange(Math.min(p, t.length), Math.min(p, t.length)); }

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
