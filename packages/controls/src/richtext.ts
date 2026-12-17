// The rich text box of every app: type as usual, select some letters and give them their own color, bold, italic or
// underline; with nothing selected the buttons change the whole text. The box shows the styles (and kerning) as they are
// drawn. The text stays plain, with the styles kept as character runs (packages/drawing/src/geometry/richtext.ts).
//
// One component for every place text is edited: the box in a panel and the one on the canvas. Keys: Ctrl+B / Ctrl+I /
// Ctrl+U, Enter is a new line. Styles: richtext.css.
import type { TextRun } from '../../drawing/src/model/types';
import { charStyles, letterWeight, runsOrNone, type CharStyle } from '../../drawing/src/geometry/richtext';
import { h } from './dom';
import { icon } from './host';

export interface RichValue { text: string; runs?: TextRun[] }
export interface RichBase { weight: number; italic: boolean; color?: string }
type Flag = 'bold' | 'italic' | 'under';

export interface RichTextOptions {
  get: () => RichValue;
  /** final: the end of an edit (leaving the box, a style button) — make an undo step. */
  set: (v: RichValue, final: boolean, what: 'text' | keyof CharStyle) => void;
  /** The text's own bold / italic (and the color to show unstyled letters in, if any). */
  base: () => RichBase;
  /** A style button with no letters selected: the text's own bold or italic changes (letters lose theirs). */
  setWhole?: (k: 'bold' | 'italic', v: boolean) => void;
  cls?: string;
  id?: string;
  /** The CSS font family the box is written in (default: the app's own font). */
  font?: () => string;
  /** Underline misspelled words (default true). */
  spell?: boolean;
  /** Kerning: extra space (box px) before the letter at an offset, and the box's own letter spacing. */
  gaps?: () => { before: (i: number) => number; spacing: number } | null;
  /** Extra keys (the canvas box closes on Esc / Ctrl+Enter): return true when handled. */
  onKey?: (e: KeyboardEvent) => boolean;
  onBlur?: () => void;
  placeholder?: string;
  /**
   * Which text this box edits (its object's id): its selection is kept per key, so it survives the panel being
   * rebuilt around it (a slider, a selection change…) and stays until the user clicks into the box and changes it.
   */
  key?: string;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The selection highlight shown while the box doesn't have the focus (the browser hides a blurred box's own). */
type HL = { add(r: Range): void; delete(r: Range): boolean; [Symbol.iterator](): Iterator<Range> };
let hlSet: HL | null | undefined;
function highlights(): HL | null {
  if (hlSet !== undefined) return hlSet;
  const css = (globalThis as unknown as { CSS?: { highlights?: { set(n: string, h: unknown): void } } }).CSS;
  const Ctor = (globalThis as unknown as { Highlight?: new () => HL }).Highlight;
  if (!css?.highlights || !Ctor) return (hlSet = null);
  const hl = new Ctor();
  css.highlights.set('rt-sel', hl);
  return (hlSet = hl);
}
/** Selections kept by `key` (see RichTextOptions.key). */
const kept = new Map<string, [number, number]>();

export class RichText {
  readonly el: HTMLDivElement;
  private shown: Range | null = null;
  /** Bold, italic and underline buttons (they keep the box's selection). */
  readonly tools: HTMLButtonElement[];
  /** The last selection in the box (kept while a color popup is open). */
  private sel: [number, number] | null = null;
  private selFns: (() => void)[] = [];
  private dirty = false;

  constructor(private o: RichTextOptions) {
    this.el = h('div', { class: `rt-edit ${o.cls ?? ''}`.trim(), id: o.id, contenteditable: 'true', spellcheck: String(o.spell !== false), lang: 'en-US', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Text', 'data-placeholder': o.placeholder ?? '' });
    const btn = (k: Flag, title: string) => {
      const b = h('button', { class: 'rt-btn', type: 'button', title }, icon(k === 'under' ? 'underline' : k, 15));
      b.addEventListener('pointerdown', (e) => e.preventDefault()); // keep the box's selection
      b.addEventListener('click', () => this.toggle(k));
      return b;
    };
    this.tools = [btn('bold', 'Bold (Ctrl+B): the selected letters, or the whole text'), btn('italic', 'Italic (Ctrl+I): the selected letters, or the whole text'), btn('under', 'Underline (Ctrl+U): the selected letters, or the whole text')];

    const onSelChange = () => {
      if (!this.el.isConnected) { document.removeEventListener('selectionchange', onSelChange); return; }
      this.readSel();
    };
    document.addEventListener('selectionchange', onSelChange);
    // selectionchange isn't always sent for keyboard selections: read it after keys and clicks too.
    this.el.addEventListener('keyup', () => this.readSel());
    this.el.addEventListener('mouseup', () => requestAnimationFrame(() => this.readSel()));
    (this.el as HTMLDivElement & { richText?: RichText }).richText = this; // tests and tools can reach the editor
    this.el.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (o.onKey?.(e)) return;
      if (e.key === 'Enter') { e.preventDefault(); document.execCommand('insertText', false, '\n'); return; }
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (k === 'b' || k === 'i' || k === 'u')) { e.preventDefault(); this.toggle(k === 'b' ? 'bold' : k === 'i' ? 'italic' : 'under'); }
    });
    this.el.addEventListener('paste', (e) => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData?.getData('text/plain') ?? ''); });
    this.el.addEventListener('input', (e) => {
      const { text, cs } = this.read(); this.dirty = true; o.set({ text, runs: runsOrNone(cs) }, false, 'text');
      // Kerning belongs to pairs of letters, which just moved: draw it again where it is now.
      if (!(e as InputEvent).isComposing && o.gaps?.()) this.redraw();
    });
    this.el.addEventListener('blur', () => { if (this.dirty) { this.dirty = false; o.set(o.get(), true, 'text'); } this.paintSel(); o.onBlur?.(); });
    const was = o.key ? kept.get(o.key) : undefined;
    this.render();
    if (was && was[1] <= o.get().text.length) this.sel = was;
    else if (o.key) kept.delete(o.key);
    this.el.addEventListener('focus', () => this.paintSel());
    this.sync();
    this.paintSel();
  }

  /** Remember the selection (also across rebuilds of the panel), and show it while the box is not focused. */
  private setSelState(sel: [number, number] | null) {
    this.sel = sel;
    if (this.o.key) { if (sel) kept.set(this.o.key, sel); else kept.delete(this.o.key); }
    this.paintSel();
  }
  private paintSel() {
    const hl = highlights();
    if (!hl) return;
    for (const r of [...hl]) if (r.collapsed || !r.startContainer.isConnected) hl.delete(r); // left by boxes that were rebuilt
    if (this.shown) { hl.delete(this.shown); this.shown = null; }
    if (!this.sel || document.activeElement === this.el) return;
    const r = this.rangeFor(this.sel[0], this.sel[1]);
    if (r) { this.shown = r; hl.add(r); }
  }
  /** A range over characters a…b of the box's text. */
  private rangeFor(a: number, b: number): Range | null {
    const r = document.createRange();
    let n = 0, setA = false;
    const tw = document.createTreeWalker(this.el, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = tw.nextNode())) {
      const L = (node.nodeValue ?? '').length;
      if (!setA && a <= n + L) { r.setStart(node, a - n); setA = true; }
      if (setA && b <= n + L) { r.setEnd(node, b - n); return r; }
      n += L;
    }
    return null;
  }

  /** Draw the box again, keeping the caret or selection where it is. */
  redraw() {
    const at = document.activeElement === this.el ? this.getSel() : null;
    this.render(); this.sync();
    if (at) this.setSel(at[0], at[1]);
  }
  /** The selected characters, or the caret's place twice. */
  range(): [number, number] | null { return (document.activeElement === this.el ? this.getSel() : null) ?? this.sel; }
  /** Back into the box, with the letters that were selected still selected. */
  restore(at: [number, number] | null = null) { const r = at ?? this.sel; this.el.focus(); if (r) this.setSel(r[0], r[1]); }
  /** The text was saved by someone else (an undo step made): leaving the box doesn't make another. */
  saved() { this.dirty = false; }

  // ───── drawing and reading the box ─────
  /** The text as spans, one per stretch of equal style. */
  private render() {
    const v = this.o.get(), b = this.o.base(), t = v.text, cs = charStyles(t, v.runs);
    const gaps = this.o.gaps?.() ?? null;
    /** The letter before a kerned gap carries it, as extra letter spacing. */
    const kern = (i: number) => (gaps && i + 1 < t.length ? gaps.before(i + 1) : 0);
    let html = '', i = 0;
    while (i < t.length) {
      let j = i + 1;
      const k = JSON.stringify(cs[i]);
      while (j < t.length && JSON.stringify(cs[j]) === k && !kern(j) && !kern(j - 1)) j++;
      const c = cs[i], css: string[] = [], data: string[] = [];
      if (c.color !== undefined) { css.push(`color:${c.color}`); data.push(`data-c="${esc(c.color)}"`); }
      if (c.bold !== undefined) { css.push(`font-weight:${letterWeight(b.weight, c)}`); data.push(`data-b="${c.bold ? 1 : 0}"`); }
      if (c.italic !== undefined) { css.push(`font-style:${c.italic ? 'italic' : 'normal'}`); data.push(`data-i="${c.italic ? 1 : 0}"`); }
      if (c.under) { css.push('text-decoration:underline'); data.push('data-u="1"'); }
      if (j === i + 1 && kern(i)) css.push(`letter-spacing:${gaps!.spacing + kern(i)}px`);
      const body = esc(t.slice(i, j));
      html += css.length ? `<span style="${css.join(';')}" ${data.join(' ')}>${body}</span>` : body;
      i = j;
    }
    // A last empty line needs something after it to show.
    this.el.innerHTML = html + (t.endsWith('\n') ? '\n' : '');
    if (this.o.font) this.el.style.fontFamily = this.o.font();
    this.el.style.fontWeight = String(b.weight);
    this.el.style.fontStyle = b.italic ? 'italic' : 'normal';
    this.el.style.color = b.color ?? '';
    this.paintSel();
  }
  /** Text and styles back from the box. */
  private read(): { text: string; cs: CharStyle[] } {
    let text = '';
    const cs: CharStyle[] = [];
    const walk = (n: Node, inh: CharStyle) => {
      if (n.nodeType === 3) { const v = n.nodeValue ?? ''; text += v; for (let i = 0; i < v.length; i++) cs.push({ ...inh }); return; }
      if (!(n instanceof HTMLElement)) return;
      if (n.tagName === 'BR') { if (n.nextSibling || n.parentNode !== this.el) { text += '\n'; cs.push({ ...inh }); } return; }
      const s2: CharStyle = { ...inh }, d = n.dataset;
      if (d.c !== undefined) s2.color = d.c;
      if (d.b !== undefined) s2.bold = d.b === '1';
      if (d.i !== undefined) s2.italic = d.i === '1';
      if (d.u === '1') s2.under = true;
      const block = n !== this.el && (n.tagName === 'DIV' || n.tagName === 'P');
      if (block && text && !text.endsWith('\n')) { text += '\n'; cs.push({}); }
      n.childNodes.forEach((c) => walk(c, s2));
    };
    walk(this.el, {});
    // The filler newline after a last empty line.
    const was = this.o.get().text;
    if (text.endsWith('\n') && text.length === was.length + 1 && was.endsWith('\n')) { text = text.slice(0, -1); cs.pop(); }
    if (text.endsWith('\n\n') && !was.endsWith('\n')) { text = text.slice(0, -1); cs.pop(); }
    return { text, cs };
  }
  /** Take the selection from the page when it's inside the box (it stays as it was while focus is elsewhere). */
  private readSel() {
    const g = this.getSel();
    if (!g) return;
    const was = JSON.stringify(this.sel);
    this.setSelState(g[0] === g[1] ? null : g);
    if (JSON.stringify(this.sel) !== was) { this.sync(); for (const f of this.selFns) f(); }
  }
  /** Character offsets of the selection inside the box. */
  private getSel(): [number, number] | null {
    const s = getSelection();
    if (!s?.rangeCount) return null;
    const r = s.getRangeAt(0);
    if (!this.el.contains(r.startContainer) || !this.el.contains(r.endContainer)) return null;
    const off = (node: Node, o: number) => { const pre = document.createRange(); pre.selectNodeContents(this.el); pre.setEnd(node, o); return pre.toString().length; };
    return [off(r.startContainer, r.startOffset), off(r.endContainer, r.endOffset)];
  }
  private setSel(a: number, b: number) {
    const s = getSelection();
    if (!s) return;
    const r = document.createRange();
    let n = 0, setA = false, last: Node | null = null;
    const tw = document.createTreeWalker(this.el, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = tw.nextNode())) {
      const L = (node.nodeValue ?? '').length;
      last = node;
      if (!setA && a <= n + L) { r.setStart(node, a - n); setA = true; }
      if (setA && b <= n + L) { r.setEnd(node, b - n); s.removeAllRanges(); s.addRange(r); return; }
      n += L;
    }
    if (last) { r.setEnd(last, (last.nodeValue ?? '').length); if (!setA) r.collapse(false); s.removeAllRanges(); s.addRange(r); }
  }

  // ───── styles ─────
  /** Set one property on the selected letters (or, with none, on the whole text). */
  private style<K extends keyof CharStyle>(k: K, v: CharStyle[K], final = true) {
    const hadFocus = document.activeElement === this.el;
    if (hadFocus) this.readSel();
    const r = this.sel, val = this.o.get(), caret = hadFocus ? this.getSel() : null;
    const cs = charStyles(val.text, val.runs);
    if (!r) {
      // Whole text: its own style changes and the letters' own values of it go.
      if ((k === 'bold' || k === 'italic') && this.o.setWhole) this.o.setWhole(k, !!v);
      for (const c of cs) { delete c[k]; if (k === 'under' && v) c.under = true; }
    } else for (let i = r[0]; i < r[1]; i++) cs[i][k] = v;
    this.dirty = false;
    this.o.set({ text: val.text, runs: runsOrNone(cs) }, final, k);
    this.render();
    // Back into the box only when it had the focus (B / I / U, the keys). A color typed elsewhere keeps its own focus:
    // the Enter that confirmed it would otherwise land in the box and replace the selected letters.
    if (r && hadFocus) { this.el.focus(); this.setSel(r[0], r[1]); } else if (caret) this.setSel(caret[0], caret[1]);
    this.setSelState(r);
    this.sync();
  }
  /** Is the flag on for every selected letter (or the whole text)? */
  current(k: Flag): boolean {
    const v = this.o.get(), b = this.o.base(), cs = charStyles(v.text, v.runs), r = this.sel ?? [0, v.text.length];
    const own = k === 'bold' ? b.weight >= 600 : k === 'italic' ? b.italic : false;
    for (let i = r[0]; i < r[1]; i++) if (!(cs[i]?.[k] ?? own)) return false;
    return r[1] > r[0] || own;
  }
  toggle(k: Flag) { this.style(k, !this.current(k)); }
  private sync() { for (const [b, k] of [[this.tools[0], 'bold'], [this.tools[1], 'italic'], [this.tools[2], 'under']] as const) { const on = this.current(k); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); } }

  /** Are letters selected? (Then the color box colors only them.) */
  hasSelection() { if (document.activeElement === this.el) this.readSel(); return !!this.sel; }
  /** Color the selected letters (true), or report that nothing is selected (false: the caller colors the whole text). */
  applyColor(c: string, final = true): boolean { if (document.activeElement === this.el) this.readSel(); if (!this.sel) return false; this.style('color', c, final); return true; }
  /** The whole text got a color: the letters' own colors go. */
  clearColors() { const v = this.o.get(), cs = charStyles(v.text, v.runs); for (const c of cs) delete c.color; this.o.set({ text: v.text, runs: runsOrNone(cs) }, false, 'color'); this.refresh(); }
  /** The color the color box shows: the selection's first letter's own color (null: it has none). */
  colorNow(): string | null { const v = this.o.get(), i = this.sel ? this.sel[0] : -1; return i >= 0 ? (charStyles(v.text, v.runs)[i]?.color ?? null) : null; }
  onSel(fn: () => void) { this.selFns.push(fn); }
  /** Draw the box again from the value (after a change made outside it); left alone while it's being typed in. */
  refresh() {
    if (document.activeElement === this.el && this.dirty) return;
    const r = this.sel;
    this.render(); this.sync();
    if (r && document.activeElement === this.el) this.setSel(r[0], r[1]);
  }
  focus(selectAll = false) { this.el.focus(); if (selectAll) { const v = this.o.get().text; this.setSel(0, v.length); } }
}
