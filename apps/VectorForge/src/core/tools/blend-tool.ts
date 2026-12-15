// Blend tool (Illustrator's W): click one object, then another — the shapes in between appear (steps from the control
// bar). With a blend selected, the control bar changes its steps (rebuilt at once), updates it after its ends were
// edited, or releases it. Object › Blend has the same as commands.
import type { Editor, PointerInfo, Tool } from '../editor';
import type { GroupNode } from '@forge/drawing/model/types';
import { isBlend, makeBlend, rebuildBlend } from '../blend';
import { topLevelSelection } from '@forge/drawing/commands';
import { COLORS } from './draw';

export class BlendTool implements Tool {
  id = 'blend' as const;
  cursor = 'crosshair';
  hint = 'Click an object, then another: the shapes in between appear · Steps in the control bar · Esc: start over';
  /** Steps for new blends. */
  steps = 5;
  /** The first object clicked. */
  first: string | null = null;
  constructor(private ed: Editor) {}

  deactivate() { this.first = null; }

  /** The blend the control bar edits (the selected one). */
  selectedBlend(): GroupNode | null {
    const s = this.ed.store, id = topLevelSelection(s)[0];
    return id && isBlend(s, id) ? (s.get(id) as GroupNode) : null;
  }
  setSteps(v: number) {
    this.steps = Math.max(1, Math.min(256, Math.round(v)));
    const g = this.selectedBlend();
    if (g?.blend) { const s = this.ed.store; s.update(g.id, { blend: { ...g.blend, steps: this.steps } } as Partial<GroupNode>); rebuildBlend(s, g.id); s.emit('change'); this.ed.requestRender(); }
  }

  down(e: PointerInfo) {
    if (e.button !== 0) return;
    const s = this.ed.store, leaf = this.ed.hitLeaf(e.world);
    // Inside an existing blend, the ends are what can be picked (not its steps).
    const target = leaf && s.get(leaf)?.generated !== 'blend' ? leaf : null;
    if (!target) { this.ed.status('Blend: click a shape (or a path)'); return; }
    if (!this.first || !s.get(this.first)) { this.first = target; s.setSelection([target]); this.ed.status('Blend: now click the second object'); this.ed.requestRender(); return; }
    if (target === this.first) return;
    const sel = [this.first, target];
    // Lower one first (paint order) so the steps go between them.
    const order = (id: string) => { const n = s.get(id)!; const list = n.parent ? (s.get(n.parent) as GroupNode).children : s.doc.root; return list.indexOf(id); };
    if (s.get(this.first)!.parent === s.get(target)!.parent && order(this.first) > order(target)) sel.reverse();
    const g = makeBlend(s, this.steps, sel);
    this.first = null;
    if (g) { s.commit('Blend'); this.ed.status(`Blend of ${this.steps} steps · change them in the control bar`); }
    this.ed.hooks.toolOptionsChanged?.();
    this.ed.requestRender();
  }

  commitSteps() { if (this.selectedBlend()) this.ed.store.commit('Blend steps'); }

  key(e: KeyboardEvent) { if (e.key === 'Escape' && this.first) { this.first = null; this.ed.status('Blend: start over — click the first object'); this.ed.requestRender(); return true; } return false; }

  overlay(ctx: CanvasRenderingContext2D) {
    if (!this.first || !this.ed.store.get(this.first)) return;
    const k = this.ed.dpr;
    ctx.save();
    const vp = this.ed.viewport;
    this.ed.renderer.outline(ctx, this.first, [vp.zoom * k, 0, 0, vp.zoom * k, vp.panX * k, vp.panY * k]);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.strokeStyle = COLORS.accent; ctx.lineWidth = 2 * k; ctx.setLineDash([4 * k, 3 * k]);
    ctx.stroke();
    ctx.restore();
  }
}
