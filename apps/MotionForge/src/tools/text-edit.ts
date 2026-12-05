import { commit } from '../core/history';
import { removeLayer, setTool } from '../core/layer-ops';
import { evalLayer } from '../core/model/interp';
import { $, h } from '../core/util';
import { layerWorld, textFont, textLayout } from '../render/geometry';
import { S, layerById } from '../state/app-state';
import { Props } from '../ui/properties/panel';
import { UI } from '../ui/ui';
import { View } from '../view/viewport';


/** What a new text says before you type (selected, so typing replaces it), as in VectorForge. */
export const SAMPLE_TEXT = 'Sample Text';

/* ================= on-canvas text editing ================= */
export const TextEdit = {
  ta: null, lid: null, isNew: false, before: null,
  start(L, isNew = false) {
    this.finish(true);
    if (S.tool !== 'text' && S.tool !== 'select') setTool('select');
    this.lid = L.id; this.isNew = isNew; this.before = L.text; S.textEdit = L.id;
    const ta = this.ta = h('textarea', { id: 'canvastext', spellcheck: 'true' });
    ta.value = L.text || '';
    ta.addEventListener('input', () => { const l = layerById(this.lid); if (!l) return; l.text = ta.value; this.position(); View.request(); Props.update(); });
    ta.addEventListener('keydown', e => { e.stopPropagation();
      // Ctrl+B / Ctrl+I: bold and italic, as in VectorForge (here for the whole text).
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && (key === 'b' || key === 'i')) { e.preventDefault(); const l = layerById(this.lid); if (l) { if (key === 'b') l.weight = (l.weight || 700) >= 600 ? 400 : 700; else l.italic = !l.italic; this.position(); View.request(); Props.update(); } return; }
      if (e.key === 'Escape') { e.preventDefault(); ta.blur(); } if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ta.blur(); } });
    ta.addEventListener('blur', () => setTimeout(() => this.finish(), 0));
    $('#viewport').append(ta);
    this.position(); View.request();
    setTimeout(() => { ta.focus(); ta.select(); }, 0);
  },
  position() {
    const ta = this.ta; if (!ta) return; const L = layerById(this.lid); if (!L) return this.finish(true);
    const ev = evalLayer(L, S.t), tl = textLayout(L, ev), M = layerWorld(L, S.t, ev);
    const Sm = new DOMMatrix([S.zoom, 0, 0, S.zoom, S.panX, S.panY]).multiply(M).translate(tl.x, tl.y);
    ta.wrap = L.boxWidth ? 'soft' : 'off'; ta.style.whiteSpace = L.boxWidth ? 'pre-wrap' : 'pre';
    ta.style.font = textFont(L, ev); ta.style.lineHeight = tl.lh + 'px'; ta.style.letterSpacing = (ev.tracking || 0) + 'px';
    ta.style.textAlign = L.align || 'center';
    ta.style.width = (L.boxWidth ? tl.W : Math.max(ev.fontSize * 0.6, tl.W + 2)) + 'px'; ta.style.height = Math.max(tl.lh, tl.H) + 'px';
    if (!L.boxWidth && L.align === 'center') ta.style.marginLeft = '-1px'; else ta.style.marginLeft = '0';
    ta.style.transform = `matrix(${Sm.a},${Sm.b},${Sm.c},${Sm.d},${Sm.e},${Sm.f})`;
    ta.style.outlineWidth = (1 / Math.max(1e-3, Math.hypot(Sm.a, Sm.b))) + 'px';
  },
  finish(silent?: any) {
    if (!this.ta) return; const ta = this.ta; this.ta = null; S.textEdit = null; ta.remove();
    const L = layerById(this.lid); this.lid = null;
    if (L) {
      if (!L.text.trim() && this.isNew) { removeLayer(L.id); if (!silent) { UI.refreshAll(); } return; }
      if (this.isNew || L.text !== this.before) { if (L.text) L.name = L.text.split('\n')[0].slice(0, 24) || 'Text'; commit(this.isNew ? 'New text' : 'Edit text'); }
    }
    if (!silent) UI.refreshAll(); else View.request();
  },
};
