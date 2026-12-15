// Global colors (Illustrator's global swatches): a swatch marked global is a color the document's paints can link
// to (`ref` on a solid paint or a gradient stop, with a `tint`). The paints keep their own `color` (so drawing and
// export need nothing new); changing the global color rewrites every linked one. A paint given another color some
// other way loses its link (Store.linkGuard).
import { Store } from '@forge/drawing/model/store';
import type { Paint, Style, Swatch, VNode } from '@forge/drawing/model/types';

type Linked = { color: string; ref?: string; tint?: number; cmyk?: unknown };

/** A color at a tint (1: itself, 0: white), as #rrggbb. */
export function tinted(hex: string, tint = 1): string {
  const t = Math.max(0, Math.min(1, tint));
  const m = /^#?([0-9a-f]{6})/i.exec(hex);
  if (!m || t >= 1) return m ? `#${m[1].toLowerCase()}` : hex;
  const v = parseInt(m[1], 16), ch = [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => Math.round(255 - (255 - c) * t));
  return `#${ch.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

export const globalSwatches = (s: Store): Swatch[] => (s.doc.swatches ?? []).filter((w) => w.global && w.paint.type === 'solid');
export const globalById = (s: Store, id: string) => globalSwatches(s).find((w) => w.id === id);
const baseOf = (w: Swatch) => (w.paint.type === 'solid' ? w.paint.color : '#000000');

/** Every color-holding object in a style (solid paints, gradient stops, extra fills / strokes, effects). */
export function eachColor(v: unknown, fn: (c: Linked) => void, depth = 0) {
  if (!v || typeof v !== 'object' || depth > 8) return;
  if (Array.isArray(v)) { for (const x of v) eachColor(x, fn, depth + 1); return; }
  const o = v as Record<string, unknown>;
  if (typeof o.color === 'string' && (o.type === 'solid' || typeof o.offset === 'number')) fn(o as unknown as Linked);
  for (const k in o) if (k !== 'color' && o[k] && typeof o[k] === 'object') eachColor(o[k], fn, depth + 1);
}

/** Rewrite the paints linked to a global color; returns how many objects changed. `extra` styles too (new objects). */
export function syncGlobal(s: Store, id: string, extra: Style[] = []): number {
  const w = globalById(s, id);
  if (!w) return 0;
  const base = baseOf(w);
  let count = 0;
  for (const n of Object.values(s.doc.nodes)) if (restyle(s, n, (c) => { if (c.ref !== id) return false; const col = tinted(base, c.tint ?? 1); if (c.color === col) return false; c.color = col; delete c.cmyk; return true; })) count++;
  for (const st of extra) eachColor(st, (c) => { if (c.ref === id) { c.color = tinted(base, c.tint ?? 1); delete c.cmyk; } });
  return count;
}

/** Change an object's colors on a copy of its style (history keeps the old one); true when any changed. */
function restyle(s: Store, n: VNode, fn: (c: Linked) => boolean): boolean {
  let hit = false;
  eachColor(n.style, (c) => { if (c.ref || fn({ ...c })) hit = true; });
  if (!hit) return false;
  hit = false;
  const st = JSON.parse(JSON.stringify(n.style)) as Style;
  eachColor(st, (c) => { if (fn(c)) hit = true; });
  if (hit) s.update(n.id, { style: st }, true);
  return hit;
}

/** Objects using a global color. */
export function usersOf(s: Store, id: string): string[] {
  const out: string[] = [];
  for (const n of Object.values(s.doc.nodes)) { let hit = false; eachColor(n.style, (c) => { if (c.ref === id) hit = true; }); if (hit) out.push(n.id); }
  return out;
}

/** Link paints already in a global color's exact color (tint 1); returns how many objects. */
export function linkMatching(s: Store, id: string): number {
  const w = globalById(s, id);
  if (!w) return 0;
  const base = baseOf(w).toLowerCase();
  let count = 0;
  for (const n of Object.values(s.doc.nodes)) if (restyle(s, n, (c) => { if (c.ref || c.color.toLowerCase() !== base) return false; c.ref = id; c.tint = 1; return true; })) count++;
  return count;
}

/** Drop the links to a global color (the colors stay as they are). */
export function unlinkGlobal(s: Store, id: string, ids?: string[]): number {
  let count = 0;
  const nodes = ids ? ids.map((x) => s.get(x)).filter((n): n is VNode => !!n) : Object.values(s.doc.nodes);
  for (const n of nodes) if (restyle(s, n, (c) => { if (c.ref !== id) return false; delete c.ref; delete c.tint; return true; })) count++;
  return count;
}

/** A solid paint linked to a global color at a tint. */
export function linkedPaint(w: Swatch, tint = 1, alpha = 1): Paint {
  return { type: 'solid', color: tinted(baseOf(w), tint), alpha, ref: w.id, tint };
}

// A paint arriving with a link but another color than the link gives (edited by a color picker, an eyedropper…)
// is no longer that global color: the link goes.
Store.linkGuard = (s, style) => {
  if (!s.doc.swatches?.some((w) => w.global)) { eachColor(style, (c) => { if (c.ref && !s.doc.swatches?.some((w) => w.id === c.ref)) { delete c.ref; delete c.tint; } }); return; }
  eachColor(style, (c) => {
    if (!c.ref) return;
    const w = globalById(s, c.ref);
    if (!w || c.color.toLowerCase() !== tinted(baseOf(w), c.tint ?? 1)) { delete c.ref; delete c.tint; }
  });
};
