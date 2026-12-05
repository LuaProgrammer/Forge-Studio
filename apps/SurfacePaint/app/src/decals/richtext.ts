// The rich text box for text decals: type as usual, select some letters and give them their own color, bold, italic
// or underline (with nothing selected the buttons change the whole text). The box shows the styles as they will
// look; the decal's text stays plain (`st.text`) with the styles kept as character runs (`st.runs`).
import { cssFamily } from '../core/fonts';
import { h, esc } from '../util';
import { type TextStyle, type CharStyle, charStyles, toRuns } from './decals';

type Change = (label: string, fn: () => void) => void;
export interface RichEditor { el: HTMLElement; tools: HTMLElement[]; applyColor: (c: string) => boolean; setFont: (f: string) => void; colorNow: () => string; onSel: (fn: () => void) => void; refresh: () => void }

export function richEditor(st: TextStyle, change: Change): RichEditor {
  const ed = h('div.rt-edit', { contenteditable: 'true', spellcheck: 'false', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Text' });
  ed.style.fontFamily = `${cssFamily(st.font)}, sans-serif`;
  let sel: [number, number] | null = null;   // the last selection inside the box (kept while a color picker is open)
  const selFns: (() => void)[] = [];

  /** The text as spans, one per run of equal style. */
  function render() {
    const cs = charStyles(st); const t = st.text; let html = ''; let i = 0;
    while (i < t.length) {
      let j = i + 1; const k = JSON.stringify(cs[i]); while (j < t.length && JSON.stringify(cs[j]) === k) j++;
      const c = cs[i]; const css: string[] = []; const data: string[] = [];
      if (c.color !== undefined) { css.push(`color:${c.color}`); data.push(`data-c="${esc(c.color)}"`); }
      if (c.bold !== undefined) { css.push(`font-weight:${c.bold ? 700 : 400}`); data.push(`data-b="${c.bold ? 1 : 0}"`); }
      if (c.italic !== undefined) { css.push(`font-style:${c.italic ? 'italic' : 'normal'}`); data.push(`data-i="${c.italic ? 1 : 0}"`); }
      if (c.under) { css.push('text-decoration:underline'); data.push('data-u="1"'); }
      const body = esc(t.slice(i, j));
      html += data.length ? `<span style="${css.join(';')}" ${data.join(' ')}>${body}</span>` : body; i = j;
    }
    // a last empty line needs something after it to show
    ed.innerHTML = html + (t.endsWith('\n') || !t ? '\n' : '');
    ed.style.fontWeight = st.bold ? '700' : '400'; ed.style.fontStyle = st.italic ? 'italic' : 'normal'; ed.style.color = st.color;
  }
  /** Text and styles back from the box. */
  function read(): { text: string; cs: CharStyle[] } {
    let text = ''; const cs: CharStyle[] = [];
    const walk = (n: Node, inh: CharStyle) => {
      if (n.nodeType === 3) { const v = n.nodeValue || ''; text += v; for (let i = 0; i < v.length; i++) cs.push({ ...inh }); return; }
      if (!(n instanceof HTMLElement)) return;
      if (n.tagName === 'BR') { text += '\n'; cs.push({ ...inh }); return; }
      const s2: CharStyle = { ...inh }; const d = n.dataset;
      if (d.c !== undefined) s2.color = d.c; if (d.b !== undefined) s2.bold = d.b === '1'; if (d.i !== undefined) s2.italic = d.i === '1'; if (d.u === '1') s2.under = true;
      const block = n !== ed && (n.tagName === 'DIV' || n.tagName === 'P');
      if (block && text && !text.endsWith('\n')) { text += '\n'; cs.push({}); }
      n.childNodes.forEach((c) => walk(c, s2));
    };
    walk(ed, {});
    // the filler newline after a last empty line
    if (text.endsWith('\n') && (st.text.endsWith('\n') || !st.text) && text.length > 0) { /* kept */ }
    if (text.endsWith('\n') && text.length === st.text.length + 1) { text = text.slice(0, -1); cs.pop(); }
    return { text, cs };
  }
  /** Character offsets of the selection inside the box. */
  function getSel(): [number, number] | null {
    const s = getSelection(); if (!s || !s.rangeCount) return null; const r = s.getRangeAt(0);
    if (!ed.contains(r.startContainer) || !ed.contains(r.endContainer)) return null;
    const off = (node: Node, o: number) => { const pre = document.createRange(); pre.selectNodeContents(ed); pre.setEnd(node, o); return pre.toString().length; };
    return [off(r.startContainer, r.startOffset), off(r.endContainer, r.endOffset)];
  }
  function setSel(a: number, b: number) {
    const s = getSelection(); if (!s) return; const r = document.createRange(); let n = 0; let setA = false;
    const tw = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT); let node: Node | null;
    while ((node = tw.nextNode())) {
      const L = (node.nodeValue || '').length;
      if (!setA && a <= n + L) { r.setStart(node, a - n); setA = true; }
      if (setA && b <= n + L) { r.setEnd(node, b - n); s.removeAllRanges(); s.addRange(r); return; }
      n += L;
    }
  }
  document.addEventListener('selectionchange', () => { if (!ed.isConnected) return; const g = getSel(); if (g) { const was = JSON.stringify(sel); sel = g[0] === g[1] ? null : g; if (JSON.stringify(sel) !== was) for (const f of selFns) f(); } });
  ed.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); document.execCommand('insertText', false, '\n'); }
    if ((e.ctrlKey || e.metaKey) && ['b', 'i', 'u'].includes(e.key.toLowerCase())) { e.preventDefault(); toggle(e.key.toLowerCase() === 'b' ? 'bold' : e.key.toLowerCase() === 'i' ? 'italic' : 'under'); }
  });
  ed.addEventListener('paste', (e) => { e.preventDefault(); const t = e.clipboardData?.getData('text/plain') || ''; document.execCommand('insertText', false, t); });
  ed.addEventListener('input', () => {
    const { text, cs } = read();
    change('text', () => { st.text = text; const runs = toRuns(cs); st.runs = runs.length ? runs : undefined; });
  });

  /** Set one property on the selection (or, with none, on the whole text). */
  function style(k: keyof CharStyle, v: any, label: string) {
    const r = sel;
    change(label, () => {
      if (!r) {
        // whole text: the base style changes and the letters' own values of it go
        if (k === 'color') st.color = v; else if (k === 'bold') st.bold = v; else if (k === 'italic') st.italic = v;
        const cs = charStyles(st).map((c) => { const o = { ...c }; delete (o as any)[k]; if (k === 'under' && v) o.under = true; return o; });
        const runs = toRuns(cs); st.runs = runs.length ? runs : undefined; return;
      }
      const cs = charStyles(st); for (let i = r[0]; i < r[1]; i++) (cs[i] as any)[k] = v;
      const runs = toRuns(cs); st.runs = runs.length ? runs : undefined;
    });
    render(); if (r) { ed.focus(); setSel(r[0], r[1]); sel = r; }
    sync();
  }
  function current(k: 'bold' | 'italic' | 'under'): boolean {
    const cs = charStyles(st); const r = sel || [0, st.text.length];
    const base = k === 'bold' ? st.bold : k === 'italic' ? st.italic : false;
    for (let i = r[0]; i < r[1]; i++) { const v = cs[i]?.[k] ?? base; if (!v) return false; }
    return r[1] > r[0] || base;
  }
  const toggle = (k: 'bold' | 'italic' | 'under') => style(k, !current(k), k === 'under' ? 'underline' : k);
  const btn = (html: string, title: string, k: 'bold' | 'italic' | 'under') => { const b = h('button.btn.small', { type: 'button', html, title }); b.addEventListener('mousedown', (e) => e.preventDefault()); b.addEventListener('click', () => toggle(k)); return b; };
  const bB = btn('<b>B</b>', 'Bold (Ctrl+B): the selected letters, or all of them', 'bold'), bI = btn('<i>I</i>', 'Italic (Ctrl+I)', 'italic'), bU = btn('<u>U</u>', 'Underline (Ctrl+U)', 'under');
  const sync = () => { for (const [b, k] of [[bB, 'bold'], [bI, 'italic'], [bU, 'under']] as const) b.setAttribute('aria-pressed', String(current(k))); };
  document.addEventListener('selectionchange', () => { if (ed.isConnected && document.activeElement === ed) sync(); });
  render(); sync();
  return {
    el: ed, tools: [bB, bI, bU],
    /** Color the selected letters (true), or report that nothing is selected (false: the caller colors the whole text). */
    applyColor: (c: string) => { if (!sel) return false; style('color', c, 'text color'); return true; },
    setFont: (f: string) => { ed.style.fontFamily = `${cssFamily(f)}, sans-serif`; },
    /** The color the picker shows: the selection's first letter, else the text's first letter. */
    colorNow: () => { const cs = charStyles(st); const i = sel ? sel[0] : 0; return cs[i]?.color ?? st.color; },
    onSel: (fn: () => void) => { selFns.push(fn); },
    /** Draw the box again from the style (after a change made outside it, like the whole text's color). */
    refresh: () => { const r = sel; render(); sync(); if (r && document.activeElement === ed) setSel(r[0], r[1]); },
  };
}
