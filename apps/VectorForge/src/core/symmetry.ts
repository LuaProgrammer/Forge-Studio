// Symmetry drawing (the Symmetry tool): set a mirror line through a center, or a radial symmetry with N copies, and
// everything drawn while it is on is copied live across it. The copies are Inkscape clones of what was drawn (marked
// with their mirror matrix), so editing the drawing — its nodes, its colors — changes them too, and moving it moves
// them along (re-applied at every commit). Unlink a copy (Edit › Clone › Unlink) to make it its own.
import type { Editor, ToolId } from './editor';
import { multiply, type Mat, type Vec } from '@forge/drawing/math/matrix';
import { createNode } from '@forge/drawing/model/factory';
import type { CloneNode, VNode } from '@forge/drawing/model/types';
import { indexInParent } from '@forge/drawing/commands';

export type SymmetryMode = 'off' | 'vertical' | 'horizontal' | 'both' | 'radial';
export interface Symmetry {
  mode: SymmetryMode;
  /** The center (page coordinates); null: the page's middle. */
  center: Vec | null;
  /** The mirror line's turn in degrees (0: the vertical line of 'vertical'). */
  angle: number;
  /** Radial: how many copies around (2–64). */
  count: number;
  /** Radial: every wedge mirrored too (a kaleidoscope). */
  kaleido: boolean;
}
export const SYMMETRY_DEFAULT: Symmetry = { mode: 'off', center: null, angle: 0, count: 6, kaleido: false };

/** The tools whose new objects get symmetry copies. */
export const DRAWING_TOOLS = new Set<ToolId>(['pen', 'curvature', 'pencil', 'line', 'arc', 'spiral', 'rect', 'roundrect', 'ellipse', 'polygon', 'star', 'calligraphy', 'bucket']);

const T = (x: number, y: number): Mat => [1, 0, 0, 1, x, y];
const R = (a: number): Mat => [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
const FLIP_X: Mat = [-1, 0, 0, 1, 0, 0];

export function symmetryCenter(ed: Editor): Vec { return ed.symmetry.center ?? { x: ed.store.doc.width / 2, y: ed.store.doc.height / 2 }; }

/** The page-space matrices of the copies (not the original itself). */
export function symmetryMatrices(sym: Symmetry, c: Vec): Mat[] {
  const a = (sym.angle * Math.PI) / 180;
  // A mirror across the line through c turned by `turn` from vertical.
  const mirror = (turn: number): Mat => multiply(T(c.x, c.y), multiply(R(turn), multiply(FLIP_X, multiply(R(-turn), T(-c.x, -c.y)))));
  const rot = (b: number): Mat => multiply(T(c.x, c.y), multiply(R(b), T(-c.x, -c.y)));
  switch (sym.mode) {
    case 'vertical': return [mirror(a)];
    case 'horizontal': return [mirror(a + Math.PI / 2)];
    case 'both': return [mirror(a), mirror(a + Math.PI / 2), rot(Math.PI)];
    case 'radial': {
      const n = Math.max(2, Math.min(64, Math.round(sym.count))), out: Mat[] = [];
      for (let k = 1; k < n; k++) out.push(rot((k * 2 * Math.PI) / n));
      if (sym.kaleido) for (let k = 0; k < n; k++) out.push(multiply(rot((k * 2 * Math.PI) / n), mirror(a)));
      return out;
    }
    default: return [];
  }
}

/** The mirror lines to draw (page coordinates, long enough to cross the page), for the overlay. */
export function symmetryLines(sym: Symmetry, c: Vec, len: number): [Vec, Vec][] {
  const a = (sym.angle * Math.PI) / 180;
  const line = (b: number): [Vec, Vec] => { const d = { x: -Math.sin(b), y: Math.cos(b) }; return [{ x: c.x - d.x * len, y: c.y - d.y * len }, { x: c.x + d.x * len, y: c.y + d.y * len }]; };
  switch (sym.mode) {
    case 'vertical': return [line(a)];
    case 'horizontal': return [line(a + Math.PI / 2)];
    case 'both': return [line(a), line(a + Math.PI / 2)];
    case 'radial': {
      const n = Math.max(2, Math.min(64, Math.round(sym.count))), out: [Vec, Vec][] = [];
      // Half lines from the center, one per wedge edge.
      for (let k = 0; k < n; k++) { const b = a + (k * 2 * Math.PI) / n; out.push([c, { x: c.x - Math.sin(b) * len, y: c.y + Math.cos(b) * len }]); }
      return out;
    }
    default: return [];
  }
}

/**
 * Hook into the store's commits: new objects drawn with a drawing tool while symmetry is on get their copies; every
 * copy follows its original's position (its mirror matrix re-applied).
 */
/** While the mirror line itself is dragged, it isn't a snap target. */
export const symState = { dragging: false };

/** The mirror line's turn handle: on the first line, this many screen px from the center (the "up" end). */
export const TURN_PX = 72;
export function symmetryTurnHandle(ed: Editor): Vec {
  const c = symmetryCenter(ed), a = ((ed.symmetry.mode === 'horizontal' ? ed.symmetry.angle + 90 : ed.symmetry.angle) * Math.PI) / 180, r = TURN_PX / ed.viewport.zoom;
  // Radial lines run from the center the other way.
  const k = ed.symmetry.mode === 'radial' ? -1 : 1;
  return { x: c.x + k * Math.sin(a) * r, y: c.y - k * Math.cos(a) * r };
}
/** The mirror angle that puts the turn handle at `p` (the inverse of `symmetryTurnHandle`). */
export function symmetryAngleAt(ed: Editor, p: Vec): number {
  const c = symmetryCenter(ed), k = ed.symmetry.mode === 'radial' ? -1 : 1;
  let a = (Math.atan2(k * (p.x - c.x), -k * (p.y - c.y)) * 180) / Math.PI;
  if (ed.symmetry.mode === 'horizontal') a -= 90;
  return ((a + 540) % 360) - 180;
}

export function installSymmetry(ed: Editor) {
  const s = ed.store;
  // Drawing snaps to the symmetry center and the mirror lines.
  ed.snapper.extra = () => {
    if (ed.symmetry.mode === 'off' || symState.dragging) return null;
    const c = symmetryCenter(ed), len = Math.max(s.doc.width, s.doc.height) * 4 + 4000 / Math.max(0.01, ed.viewport.zoom);
    return { points: [c], lines: symmetryLines(ed.symmetry, c, len), name: 'Symmetry' };
  };
  s.beforeCommit.push((_label, isNew) => {
    // Copies follow their originals.
    for (const n of Object.values(s.doc.nodes)) {
      if (n.type !== 'clone' || !n.mirror) continue;
      const o = s.get(n.ref);
      if (!o) continue;
      const want = multiply(n.mirror, s.worldMatrix(n.ref)), have = s.worldMatrix(n.id);
      if (want.some((v, i) => Math.abs(v - have[i]) > 1e-7)) s.setWorldMatrix(n.id, want);
    }
    if (ed.symmetry.mode === 'off' || !DRAWING_TOOLS.has(ed.tool.id)) return;
    const mats = symmetryMatrices(ed.symmetry, symmetryCenter(ed));
    if (!mats.length) return;
    const fresh = Object.values(s.doc.nodes).filter((n) => isNew(n.id) && n.type !== 'clone' && n.type !== 'layer' && !n.generated && (!n.parent || s.get(n.parent)?.type === 'layer'));
    for (const o of fresh) {
      let at = indexInParent(s, o.id);
      for (const M of mats) {
        const c = createNode({ type: 'clone', ref: o.id, name: `${o.name} (symmetry)` } as never) as VNode as CloneNode;
        c.mirror = M;
        s.insert(c, o.parent, ++at);
        s.setWorldMatrix(c.id, multiply(M, s.worldMatrix(o.id)));
      }
    }
  });
}
