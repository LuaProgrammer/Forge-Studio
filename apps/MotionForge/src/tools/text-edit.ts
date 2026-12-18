import { commit } from '../core/history';
import { removeLayer, setTool } from '../core/layer-ops';
import { evalLayer } from '@forge/motion/core/model/interp';
import { KERN_STEP, addKern, setLayerText, styleWhole } from '@forge/motion/core/text';
import { $ } from '@forge/motion/core/util';
import { css } from '@forge/motion/core/color';
import { layerWorld, textFont, textLayout } from '@forge/motion/render/geometry';
import { S, layerById } from '../state/app-state';
import { ColorPop } from '../ui/components/color-popup';
import { RichText } from '@forge/controls/richtext';
import { ControlBar } from '../ui/control-bar';
import { Props } from '../ui/properties/panel';
import { UI } from '../ui/ui';
import { View } from '../view/viewport';


/** What a new text says before you type (selected, so typing replaces it), as in VectorForge. */
export const SAMPLE_TEXT = 'Sample Text';

/** Places focus can go without ending the typing: the controls that style the letters being typed. */
const KEEPS_TYPING = '#cb, .cpop, .dd-list, .menu';

/** The options of a rich text box that edits layer `id` (the canvas box and the one in Properties). */
export function richOptions(id: () => string) {
  const L = () => layerById(id());
  return {
    get: () => ({ text: String(L()?.text ?? ''), runs: L()?.runs }),
    set: (v: { text: string; runs?: any }) => { const l = L(); if (!l) return; setLayerText(l, v.text, v.runs ?? null); View.request(); },
    base: () => { const l = L(), fill = l?.props.fill?.v; return { weight: l?.weight || 700, italic: !!l?.italic, color: fill?.type === 'solid' ? css(fill.color) : undefined }; },
    setWhole: (k: 'bold' | 'italic', on: boolean) => { const l = L(); if (l) styleWhole(l, k, on); },
  };
}

/* ================= on-canvas text editing ================= */
export const TextEdit = {
  rich: null as RichText | null, lid: null as any, isNew: false, before: '',
  /** The box itself while typing (null otherwise). */
  get ta(): HTMLDivElement | null { return this.rich?.el ?? null; },
  start(L, isNew = false) {
    this.finish(true);
    if (S.tool !== 'text' && S.tool !== 'select') setTool('select');
    this.lid = L.id; this.isNew = isNew; this.before = this.state(L); S.textEdit = L.id;
    // VectorForge's rich text box, see-through: what shows is the text drawn on the canvas, with the caret over it.
    const rich: RichText = this.rich = new RichText({
      ...richOptions(() => this.lid),
      set: (v) => { const l = layerById(this.lid); if (!l) return; setLayerText(l, v.text, v.runs ?? null); this.position(); View.request(); Props.update(); },
      id: 'canvastext', cls: 'ghost',
      gaps: () => { const l = layerById(this.lid); if (!l?.kerns) return null; const ev = evalLayer(l, S.t); return { before: (i) => ((l.kerns?.[i] || 0) / 1000) * ev.fontSize, spacing: ev.tracking || 0 }; },
      onKey: (e) => this.key(e),
      onBlur: () => setTimeout(() => this.left(), 0),
    });
    rich.onSel(() => Props.update());
    $('#viewport').append(rich.el);
    this.position(); View.request(); ControlBar.rebuild();
    setTimeout(() => { if (this.rich === rich) rich.focus(true); }, 0);
  },
  key(e: KeyboardEvent) {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape' || (e.key === 'Enter' && mod)) { e.preventDefault(); this.finish(); return true; }
    // Alt+← / →: kerning between the two letters at the caret, or between the selected ones (Illustrator); Ctrl: ×5.
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); this.kern((e.key === 'ArrowLeft' ? -1 : 1) * KERN_STEP * (mod ? 5 : 1)); return true; }
    return false;
  },
  kern(by: number) {
    const L = layerById(this.lid), r = this.rich?.range();
    if (!L || !r) return;
    const [a, b] = r, gaps = a === b ? [a] : Array.from({ length: b - a - 1 }, (_, i) => a + 1 + i);
    addKern(L, gaps, by);
    this.rich!.redraw(); this.position(); View.request();
  },
  /** Where the caret is, as a character offset. */
  caret(): [number, number] | null {
    const s = getSelection(), el = this.rich?.el;
    if (!el || !s?.rangeCount || !el.contains(s.focusNode)) return null;
    const pre = document.createRange(); pre.selectNodeContents(el); pre.setEnd(s.focusNode!, s.focusOffset);
    return [pre.toString().length, pre.toString().length];
  },
  /** Focus left the box: typing ends, unless it went to a control that styles the letters. */
  left() {
    const el = this.rich?.el, at = document.activeElement as HTMLElement | null;
    if (!el || at === el || ColorPop.el) return;
    if (at?.closest(KEEPS_TYPING)) { at.addEventListener('blur', () => setTimeout(() => this.left(), 0), { once: true }); return; }
    this.finish();
  },
  position() {
    const ta = this.ta; if (!ta) return; const L = layerById(this.lid); if (!L) return this.finish(true);
    const ev = evalLayer(L, S.t), tl = textLayout(L, ev), M = layerWorld(L, S.t, ev);
    const Sm = new DOMMatrix([S.zoom, 0, 0, S.zoom, S.panX, S.panY]).multiply(M).translate(tl.x, tl.y);
    ta.style.whiteSpace = L.boxWidth ? 'pre-wrap' : 'pre';
    ta.style.font = textFont(L, ev); ta.style.lineHeight = tl.lh + 'px'; ta.style.letterSpacing = (ev.tracking || 0) + 'px';
    ta.style.textAlign = L.align || 'center';
    ta.style.width = (L.boxWidth ? tl.W : Math.max(ev.fontSize * 0.6, tl.W + 2)) + 'px'; ta.style.height = Math.max(tl.lh, tl.H) + 'px';
    if (!L.boxWidth && L.align === 'center') ta.style.marginLeft = '-1px'; else ta.style.marginLeft = '0';
    ta.style.transform = `matrix(${Sm.a},${Sm.b},${Sm.c},${Sm.d},${Sm.e},${Sm.f})`;
    ta.style.outlineWidth = (1 / Math.max(1e-3, Math.hypot(Sm.a, Sm.b))) + 'px';
  },
  /** Everything typing and styling can change, to know whether there is something to undo. */
  state(L) { return JSON.stringify([L.text, L.runs, L.kerns, L.weight, L.italic]); },
  finish(silent?: any) {
    if (!this.rich) return; const rich = this.rich; this.rich = null; S.textEdit = null; rich.saved(); rich.el.remove();
    const L = layerById(this.lid); this.lid = null;
    ControlBar.rebuild();
    if (L) {
      if (!L.text.trim() && this.isNew) { removeLayer(L.id); if (!silent) { UI.refreshAll(); } return; }
      if (this.isNew || this.state(L) !== this.before) { if (L.text) L.name = L.text.split('\n')[0].slice(0, 24) || 'Text'; commit(this.isNew ? 'New text' : 'Edit text'); }
    }
    if (!silent) UI.refreshAll(); else View.request();
  },
};
