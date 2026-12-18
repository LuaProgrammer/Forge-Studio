// The composition's grid: the one all the apps share (packages/drawing/src/grid.ts), with MotionForge's starting look.
// It is kept in the project (P.grid) over the defaults from Preferences › Canvas. Drawing, snapping and guides all ask
// `shownGrid`, so they always mean the same lines.
import { drawGrid, fullGrid, gridView, type FullGrid, type GridView } from '@forge/drawing/grid';
import type { DocGrid } from '@forge/drawing/model/types';
import { P } from '@forge/motion/core/model/project';
import { S } from '../state/app-state';
import { Prefs } from '../state/prefs';

/** What a grid starts with before anything is changed. */
export const GRID_START: Partial<DocGrid> = { spacing: 16, major: 4, color: '#ffffff', alpha: 0.18, majorAlpha: 0.38, pageOnly: true };
/** Settings from before 0.20 become the default grid, once. */
if (Prefs.gridO && !Prefs.canvasGrid) { Prefs.canvasGrid = oldGrid(Prefs.gridO); Prefs.gridO = undefined; }
export const gridDefaults = (): Partial<DocGrid> => ({ ...GRID_START, show: !!Prefs.grid, ...(Prefs.canvasGrid ?? {}) });
export const compGrid = (): FullGrid => fullGrid(P.grid, gridDefaults());

/** Change the composition's grid. The first change writes all of it into the project, so it stays the same elsewhere. */
export function patchGrid(patch: Partial<DocGrid>) { P.grid = { ...(P.grid ?? compGrid()), ...patch }; }

/** The shorter side of the canvas on screen; the viewport keeps it. */
export const gridScreen = { view: 800 };
/** The grid as drawn now, or null while it is hidden. */
export function shownGrid(zoom = S.zoom): GridView | null {
  const g = compGrid();
  return g.show ? gridView(g, { w: P.w, h: P.h }, zoom, gridScreen.view) : null;
}

/** Draw it (the context is in CSS px × `dpr`; the composition's corner is at x0, y0 in CSS px). */
export function paintGrid(x: CanvasRenderingContext2D, x0: number, y0: number, dpr: number) {
  const v = shownGrid(); if (!v) return;
  x.save(); x.setTransform(1, 0, 0, 1, 0, 0);
  drawGrid(x, v, { x: x0 * dpr, y: y0 * dpr, scale: S.zoom * dpr, W: x.canvas.width, H: x.canvas.height, dpr });
  x.restore();
}

/** The grid settings of MotionForge before 0.20 (kinds, sizes and one color of their own) as a shared one. */
export function oldGrid(o: any, w = 256, h = 256): Partial<DocGrid> {
  const hex = (c: number[]) => '#' + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  const c = Array.isArray(o.color) ? o.color : [255, 255, 255, 0.15], size = Math.max(0.5, o.size || 16), div = o.unit === 'div';
  const base: Partial<DocGrid> = { major: o.major || 0, pageOnly: true, ...(String(c) === '255,255,255,0.15' || String(c) === '123,97,255,0.28' ? {} : { color: hex(c), alpha: c[3] ?? 1, majorAlpha: Math.min(1, (c[3] ?? 1) * 2) }) };
  const cell = div ? { type: 'rectangle' as const, spacing: w / Math.max(1, o.divX || 8), spacingY: h / Math.max(1, o.divY || 8) } : { type: 'rect' as const, spacing: size };
  const x = div ? w / Math.max(1, o.divX || 8) : size;
  switch (o.type) {
    case 'dots': return { ...base, ...cell, marks: 'dots' };
    case 'pixel': return { ...base, type: 'rect', spacing: 1 };
    case 'iso': return { ...base, type: 'iso2', spacing: (x * Math.sqrt(5)) / 4 };
    case 'tri': return { ...base, type: 'tri', spacing: x };
    case 'polar': return { ...base, type: 'polar', spacing: Math.min(w, h) / 2 / Math.max(1, o.rings || 6), spokes: o.spokes || 12 };
    case 'thirds': return { ...base, type: 'thirds' };
    case 'golden': return { ...base, type: 'golden', spiral: o.spiral !== false, corner: o.corner || 'tl' };
    default: return { ...base, ...cell };
  }
}
