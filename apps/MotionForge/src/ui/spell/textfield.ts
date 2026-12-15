// One view of every kind of text box (input, textarea, rich text box): its text, its selection, and which word is
// under the pointer — anywhere on the word's letters, not just on the red line.
import { wordAt, wordsIn, type Word } from './words';

export type TextBox = HTMLInputElement | HTMLTextAreaElement | HTMLElement;
const isField = (el: TextBox): el is HTMLInputElement | HTMLTextAreaElement => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;

export const isTextBox = (t: EventTarget | null): t is TextBox =>
  (t instanceof HTMLInputElement && !['checkbox', 'radio', 'range', 'color', 'button', 'file'].includes(t.type)) || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable);

/** The editable box around an event's target (a rich text box's letters are in spans inside it). */
export function textBoxOf(t: EventTarget | null): TextBox | null {
  if (t instanceof HTMLElement && t.isContentEditable) return t.closest<HTMLElement>('[contenteditable="true"], [contenteditable=""]') ?? t;
  return isTextBox(t) ? t : null;
}

/** Boxes that asked for spell checking with spellcheck="true". */
export const isSpellBox = (el: TextBox) => el.getAttribute('spellcheck') === 'true' && !(isField(el) && el.readOnly);

/** A rich text box's letters, with where each text node starts; line breaks the browser added count as one. */
function readRich(el: HTMLElement) {
  let text = '';
  const nodes: { node: Text; at: number }[] = [];
  const walk = (n: Node) => {
    if (n instanceof Text) { nodes.push({ node: n, at: text.length }); text += n.data; return; }
    if (n !== el && n instanceof HTMLElement && /^(DIV|P|BR)$/.test(n.tagName)) text += '\n';
    n.childNodes.forEach(walk);
  };
  walk(el);
  return { text, nodes };
}
function richRange(nodes: { node: Text; at: number }[], a: number, b: number): Range | null {
  const first = nodes.find((n) => a >= n.at && a < n.at + n.node.length), last = nodes.find((n) => b > n.at && b <= n.at + n.node.length);
  if (!first || !last) return null;
  const r = document.createRange();
  r.setStart(first.node, a - first.at);
  r.setEnd(last.node, b - last.at);
  return r;
}

export function select(el: TextBox, start: number, end: number) {
  el.focus();
  if (isField(el)) { el.setSelectionRange(start, end); return; }
  const r = richRange(readRich(el).nodes, start, end), s = getSelection();
  if (r && s) { s.removeAllRanges(); s.addRange(r); }
}

export function selectionOf(el: TextBox): [number, number] {
  if (isField(el)) return [el.selectionStart ?? 0, el.selectionEnd ?? 0];
  const s = getSelection();
  if (!s?.rangeCount) return [0, 0];
  const r = s.getRangeAt(0), { nodes } = readRich(el);
  const at = (n: Node, o: number) => {
    const hit = nodes.find((x) => x.node === n);
    if (hit) return hit.at + o;
    // A position between elements: count the text before it.
    const pre = document.createRange();
    pre.selectNodeContents(el);
    pre.setEnd(n, o);
    return pre.toString().length;
  };
  return el.contains(r.startContainer) ? [at(r.startContainer, r.startOffset), at(r.endContainer, r.endOffset)] : [0, 0];
}

// getBoundingClientRect (not getClientRects) everywhere: it's the one the interface scale reads back in page pixels,
// as pointer positions are.
const inRect = (r: DOMRect, x: number, y: number) => x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 2 && y <= r.bottom + 3;

/**
 * An input or textarea doesn't say where its letters are, so a hidden copy with the same layout does. The point is
 * taken inside the box (`offsetX / offsetY`), which also holds for a rotated or scaled box.
 */
function fieldWordAt(el: HTMLInputElement | HTMLTextAreaElement, x: number, y: number): Word | null {
  const cs = getComputedStyle(el), copy = document.createElement('div'), area = el instanceof HTMLTextAreaElement;
  for (const k of ['font', 'letterSpacing', 'wordSpacing', 'lineHeight', 'textTransform', 'textIndent', 'textAlign', 'direction', 'tabSize', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'] as const) copy.style[k] = cs[k];
  const wraps = area && el.getAttribute('wrap') !== 'off' && cs.whiteSpace !== 'pre';
  Object.assign(copy.style, { position: 'absolute', visibility: 'hidden', left: '-10000px', top: '0', boxSizing: 'border-box', width: `${el.clientWidth}px`, whiteSpace: wraps ? 'pre-wrap' : 'pre', overflowWrap: wraps ? 'break-word' : 'normal' });
  const words = wordsIn(el.value), spans: HTMLElement[] = [];
  let done = 0;
  for (const w of words) {
    const span = document.createElement('span');
    span.textContent = w.word;
    copy.append(el.value.slice(done, w.start), span);
    spans.push(span);
    done = w.end;
  }
  copy.append(el.value.slice(done));
  document.body.append(copy);
  const o = copy.getBoundingClientRect(), px = o.left + x + el.scrollLeft, py = o.top + y + el.scrollTop;
  // A one-line input centers its text: only the position along the line matters there.
  const i = spans.findIndex((s) => { const r = s.getBoundingClientRect(); return inRect(r, px, area ? py : r.top + 1); });
  copy.remove();
  return i < 0 ? null : words[i];
}

/** The word under a right-click, or at the caret when the menu came from the keyboard. */
export function wordUnder(el: TextBox, e: MouseEvent): Word | null {
  const pointer = e.button === 2;
  // offsetX / offsetY come zoomed by the interface scale.
  const zoom = Number(document.documentElement.style.zoom) || 1;
  if (isField(el)) return pointer ? fieldWordAt(el, e.offsetX / zoom, e.offsetY / zoom) : wordAt(el.value, el.selectionStart ?? 0);
  const { text, nodes } = readRich(el);
  if (!pointer) return wordAt(text, selectionOf(el)[0]);
  return wordsIn(text).find((w) => { const r = richRange(nodes, w.start, w.end); return !!r && inRect(r.getBoundingClientRect(), e.clientX, e.clientY); }) ?? null;
}
