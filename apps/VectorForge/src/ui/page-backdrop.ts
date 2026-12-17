// What sits behind the art on the page: the transparency checks (light, or Inkscape's dark checks when the desk is
// set to checkers) and the document's background color on top. The canvas and the Layers thumbnails both draw it
// from here, so a thumbnail always shows its object on the same background as the canvas.
import type { VDocument } from '@forge/drawing/model/types';
import { rgba } from '@forge/drawing/renderer/paint';
import { PREFS } from './prefs';

export const CHECKS_LIGHT: [string, string] = ['#ffffff', '#e6e6e6'];
export const CHECKS_DARK: [string, string] = ['#3d3d3d', '#4a4a4a'];
type Backdrop = Pick<VDocument, 'background' | 'checker' | 'desk' | 'deskChecker' | 'checkSize'>;

/** The canvas around the page: the document's own, else the one from the status bar. */
export const deskOf = (doc?: Partial<Backdrop>): NonNullable<VDocument['desk']> => doc?.desk ?? PREFS.desk ?? { mode: 'theme', color: '#3c3c3c' };

/** The checks around the page: the document's own, else the dark ones from Preferences › Canvas. */
export const deskChecks = (doc?: Partial<Backdrop>): [string, string] => doc?.deskChecker ?? PREFS.checker?.desk ?? CHECKS_DARK;
/** How big a check is, screen px. */
export const CHECK_SIZE = 8;
export const deskCheckSize = (doc?: Pick<VDocument, 'deskCheckSize'>) => Math.max(2, Math.round(doc?.deskCheckSize ?? PREFS.checker?.deskSize ?? CHECK_SIZE));
export const pageCheckSize = (doc?: Pick<VDocument, 'checkSize'>) => Math.max(2, Math.round(doc?.checkSize ?? PREFS.checker?.pageSize ?? CHECK_SIZE));
/**
 * The page's transparency checks: the document's own colors (Document properties) when it has them, else the
 * preference for the current desk (light checks, or the dark ones on a checkerboard desk).
 */
export const pageChecks = (doc?: Partial<Backdrop>): [string, string] => doc?.checker ?? (darkChecks(doc) ? deskChecks(doc) : PREFS.checker?.page ?? CHECKS_LIGHT);
const cache = new WeakMap<CanvasRenderingContext2D, Map<string, CanvasPattern>>();

function checks(ctx: CanvasRenderingContext2D, [a, b]: [string, string], cell: number): CanvasPattern {
  let m = cache.get(ctx);
  if (!m) { m = new Map(); cache.set(ctx, m); }
  const key = `${a}${b}${cell}`;
  let p = m.get(key);
  if (!p) {
    const c = document.createElement('canvas'); c.width = c.height = cell * 2;
    const g = c.getContext('2d')!;
    g.fillStyle = a; g.fillRect(0, 0, cell * 2, cell * 2);
    g.fillStyle = b; g.fillRect(0, 0, cell, cell); g.fillRect(cell, cell, cell, cell);
    p = ctx.createPattern(c, 'repeat')!;
    m.set(key, p);
  }
  return p;
}

/** Whether the page's checks are the dark (desk) ones. */
export const darkChecks = (doc?: Partial<Backdrop>) => deskOf(doc).mode === 'checker';

/** Paint the page backdrop into a rectangle (device pixels). `cell` is the size of one check. */
export function paintPageBackdrop(ctx: CanvasRenderingContext2D, doc: Backdrop, x: number, y: number, w: number, h: number, cell = pageCheckSize(doc)) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = checks(ctx, pageChecks(doc), cell);
  ctx.translate(x, y);
  ctx.fillRect(0, 0, w, h);
  if (doc.background.alpha > 0) { ctx.fillStyle = rgba(doc.background.color, doc.background.alpha); ctx.fillRect(0, 0, w, h); }
  ctx.restore();
}

/** A key that changes whenever the backdrop would look different (for caches of drawn thumbnails). */
export const backdropKey = (doc: Backdrop) => `${pageChecks(doc).join('')}${doc.background.color}${doc.background.alpha}`;
