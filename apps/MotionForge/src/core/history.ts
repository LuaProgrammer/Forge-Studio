import { P, setProject } from '@forge/motion/core/model/project';
import { Autosave } from '../io/persistence';
import { touch } from '../io/note-recent';
import { S, layerById } from '../state/app-state';
import { toast } from '../ui/components/toast';
import { UI } from '../ui/ui';


/* ================= history ================= */
export const Hist = {
  stack: [], idx: -1,
  /** The grid is a view setting, not an undo step: it is left out here and kept as it is on Undo / Redo. */
  snap() { return JSON.stringify(P, (k, v) => (k === 'grid' && v === P.grid ? undefined : v)); },
  reset() { this.stack = [{ s: this.snap(), label: 'Open' }]; this.idx = 0; },
  commit(label = 'Edit') {
    const s = this.snap(); if (this.stack[this.idx] && this.stack[this.idx].s === s) return;
    this.stack = this.stack.slice(0, this.idx + 1); this.stack.push({ s, label });
    if (this.stack.length > 150) this.stack.shift(); this.idx = this.stack.length - 1;
    Autosave.queue(); UI.dirty = true; touch();
  },
  lastPen: null as any,
  restore() { if (S.pen) this.lastPen = S.pen; const pen = S.pen || (S.tool === 'pen' ? this.lastPen : null); { const grid = P.grid; setProject(JSON.parse(this.stack[this.idx].s)); if (grid) P.grid = grid; } if (!layerById(S.sel)) S.sel = null; if (S.tool === 'node') { const NL = layerById(S.nodeEdit); if (!NL || (NL.type !== 'path' && NL.type !== 'shape')) { S.nodeEdit = null; S.tool = 'select'; } } S.selKeys.clear(); S.selVerts.clear();
    // Undo while drawing with the pen takes the last node away and drawing goes on (VectorForge).
    const drawing = pen && S.tool === 'pen' ? layerById(pen.lid)?.props?.path?.v?.[pen.si] : null;
    S.pen = drawing && !drawing.c && drawing.p.length ? pen : null; Autosave.queue(); UI.refreshAll(); },
  undo() { if (this.idx > 0) { this.idx--; this.restore(); toast('Undo ' + this.stack[this.idx + 1].label); } },
  redo() { if (this.idx < this.stack.length - 1) { this.idx++; this.restore(); toast('Redo ' + this.stack[this.idx].label); } },
};
export const commit = label => Hist.commit(label);
