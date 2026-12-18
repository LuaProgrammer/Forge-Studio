// What transparency looks like: the checks on the composition, and the canvas around it (the theme's gray, checks or a
// color). A composition can have its own look (P.look); the rest comes from Preferences › Canvas.
import type { Checks } from '@forge/controls/gridsettings';
import { css, hsl2rgb, rgb2hsl, rgba2hex } from '@forge/motion/core/color';
import { P } from '@forge/motion/core/model/project';
import { clamp } from '@forge/motion/core/util';
import { Prefs } from '../state/prefs';
import { cssVar } from '../ui/theme';

export interface CanvasLook { page?: Checks; desk?: Checks; around?: { mode: 'theme' | 'checker' | 'color'; color: string } }
const DESK: Checks = { a: '#3d3d3d', b: '#4a4a4a', size: 8 };
const look = (): CanvasLook => P.look ?? {};
/** The checks of earlier versions: one color, the other made from it. */
function oldChecks(): Checks {
  const c = Prefs.checker || [58, 58, 58, 1], [hh, s, l] = rgb2hsl(c[0], c[1], c[2]), l2 = l > 60 ? l - 12 : l + 7;
  const hex = (v: number[]) => rgba2hex([...v.slice(0, 3), 1]).slice(0, 7);
  return { a: hex(c), b: hex(hsl2rgb(hh, s, clamp(l2, 0, 100))), size: 8 };
}
export const defaultChecksOf = (k: 'page' | 'desk'): Checks => Prefs.canvasLook?.[k] ?? (k === 'page' ? oldChecks() : DESK);
export const checksOf = (k: 'page' | 'desk'): Checks => look()[k] ?? defaultChecksOf(k);
export const aroundOf = (): NonNullable<CanvasLook['around']> => look().around ?? Prefs.canvasLook?.around ?? { mode: 'theme', color: '#3c3c3c' };
export function checkerColors() { const c = checksOf('page'); return [c.a, c.b]; }

const made = new WeakMap<object, Map<string, CanvasPattern>>();
function pattern(x: CanvasRenderingContext2D, c: Checks, cell: number): CanvasPattern {
  let m = made.get(x); if (!m) made.set(x, (m = new Map()));
  const key = `${c.a}${c.b}${cell}`;
  let p = m.get(key);
  if (!p) {
    const t = document.createElement('canvas'); t.width = t.height = cell * 2;
    const g = t.getContext('2d')!;
    g.fillStyle = c.a; g.fillRect(0, 0, cell * 2, cell * 2);
    g.fillStyle = c.b; g.fillRect(0, 0, cell, cell); g.fillRect(cell, cell, cell, cell);
    p = x.createPattern(t, 'repeat')!; m.set(key, p);
    if (m.size > 24) m.delete(m.keys().next().value!);
  }
  return p;
}
/** The checks behind something see-through, `s` units to a check (its own size unless given). */
export function drawBackdrop(x, x0, y0, W, H, s = checksOf('page').size) {
  x.save(); x.beginPath(); x.rect(x0, y0, W, H); x.clip();
  x.translate(Math.floor(x0), Math.floor(y0)); x.fillStyle = pattern(x, checksOf('page'), Math.max(1, Math.round(s)));
  x.fillRect(-1, -1, W + 3, H + 3);
  x.restore();
}
/** The canvas around the composition, in device px (its checks move with the view). */
export function drawDesk(x: CanvasRenderingContext2D, W: number, H: number, panX: number, panY: number, dpr: number) {
  const a = aroundOf();
  x.save(); x.setTransform(1, 0, 0, 1, 0, 0);
  if (a.mode === 'checker') {
    const c = checksOf('desk'), px = Math.round(panX), py = Math.round(panY);
    x.translate(px, py); x.fillStyle = pattern(x, c, Math.max(1, Math.round(c.size * dpr))); x.fillRect(-px, -py, W, H);
  } else { x.fillStyle = a.mode === 'color' ? a.color : cssVar('paste') || '#282828'; x.fillRect(0, 0, W, H); }
  x.restore();
}
