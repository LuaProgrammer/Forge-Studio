// Copied from VectorForge (src/core/paint/patterns.ts). Kept as there, so imported drawings look the same; see src/vforge/README.md.
// Pattern fills: the built-in presets (each a small SVG tile drawn in two colors) and helpers that make a pattern
// paint from a preset or from objects copied off the canvas.
import type { PatternPaint } from '../model/types';

export interface PatternPreset { id: string; name: string; w: number; h: number; draw: (fg: string, bg: string) => string }

const bgRect = (w: number, h: number, bg: string) => (bg === 'none' ? '' : `<rect width="${w}" height="${h}" fill="${bg}"/>`);

export const PATTERN_PRESETS: PatternPreset[] = [
  { id: 'dots', name: 'Dots', w: 20, h: 20, draw: (fg, bg) => `${bgRect(20, 20, bg)}<circle cx="10" cy="10" r="4" fill="${fg}"/>` },
  { id: 'grid', name: 'Grid', w: 20, h: 20, draw: (fg, bg) => `${bgRect(20, 20, bg)}<path d="M0 0h20v2H2v18H0Z" fill="${fg}"/>` },
  { id: 'stripes', name: 'Stripes', w: 20, h: 20, draw: (fg, bg) => `${bgRect(20, 20, bg)}<rect width="10" height="20" fill="${fg}"/>` },
  { id: 'diagonal', name: 'Diagonal', w: 20, h: 20, draw: (fg, bg) => `${bgRect(20, 20, bg)}<path d="M0 20L20 0h-7L0 13ZM20 13v7h-7Z" fill="${fg}"/>` },
  { id: 'checker', name: 'Checker', w: 20, h: 20, draw: (fg, bg) => `${bgRect(20, 20, bg)}<path d="M0 0h10v10H0ZM10 10h10v10H10Z" fill="${fg}"/>` },
  { id: 'crosshatch', name: 'Crosshatch', w: 16, h: 16, draw: (fg, bg) => `${bgRect(16, 16, bg)}<path d="M0 0L16 16M16 0L0 16" stroke="${fg}" stroke-width="2" fill="none"/>` },
  { id: 'zigzag', name: 'Zigzag', w: 24, h: 12, draw: (fg, bg) => `${bgRect(24, 12, bg)}<path d="M0 9L6 3L12 9L18 3L24 9" stroke="${fg}" stroke-width="2.5" fill="none" stroke-linejoin="round"/>` },
  { id: 'waves', name: 'Waves', w: 24, h: 12, draw: (fg, bg) => `${bgRect(24, 12, bg)}<path d="M0 6C4 1 8 1 12 6S20 11 24 6" stroke="${fg}" stroke-width="2.5" fill="none"/>` },
  { id: 'plus', name: 'Plus', w: 20, h: 20, draw: (fg, bg) => `${bgRect(20, 20, bg)}<path d="M9 5h2v4h4v2h-4v4H9v-4H5V9h4Z" fill="${fg}"/>` },
  { id: 'triangles', name: 'Triangles', w: 20, h: 18, draw: (fg, bg) => `${bgRect(20, 18, bg)}<path d="M10 2L18 16H2Z" fill="${fg}"/>` },
  { id: 'rings', name: 'Rings', w: 20, h: 20, draw: (fg, bg) => `${bgRect(20, 20, bg)}<circle cx="10" cy="10" r="6" fill="none" stroke="${fg}" stroke-width="2"/>` },
  { id: 'bricks', name: 'Bricks', w: 40, h: 20, draw: (fg, bg) => `${bgRect(40, 20, bg)}<path d="M0 0h40v2H0ZM0 10h40v2H0ZM19 2h2v8h-2ZM0 12h1v8H0ZM39 12h1v8h-1Z" fill="${fg}"/>` },
];

export const svgDoc = (w: number, h: number, inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${inner}</svg>`;

export const PATTERN_DEFAULTS: Omit<PatternPaint, 'svg' | 'w' | 'h' | 'name'> = { type: 'pattern', tile: 'grid', scale: 100, spacingX: 0, spacingY: 0, align: 0 };

/** A pattern paint from a preset in two colors, keeping the other settings of `base`. */
export function presetPattern(id: string, fg = '#d9d9d9', bg = 'none', base?: Partial<PatternPaint>): PatternPaint {
  const p = PATTERN_PRESETS.find((x) => x.id === id) ?? PATTERN_PRESETS[0];
  return { ...PATTERN_DEFAULTS, ...base, type: 'pattern', svg: svgDoc(p.w, p.h, p.draw(fg, bg)), w: p.w, h: p.h, name: p.name, preset: { id: p.id, fg, bg } };
}

/** A pattern paint from an exported SVG of some objects (a copy: the objects can be deleted afterwards). */
export function svgPattern(svg: string, name: string, base?: Partial<PatternPaint>): PatternPaint | null {
  const body = svg.replace(/^<\?xml[^>]*>\s*/, '');
  const m = /viewBox="\s*([-\d.e]+)[\s,]+([-\d.e]+)[\s,]+([-\d.e]+)[\s,]+([-\d.e]+)/.exec(body);
  const w = m ? +m[3] : 0, h = m ? +m[4] : 0;
  if (!(w > 0 && h > 0)) return null;
  return { ...PATTERN_DEFAULTS, ...base, type: 'pattern', svg: body, w, h, name, preset: undefined };
}

/** The tile's origin inside bounds for an alignment 0…8, given the cell size (x left/center/right, y top/middle/bottom). */
export function patternOrigin(align: number, b: { x: number; y: number; w: number; h: number }, cw: number, ch: number) {
  const ax = align % 3, ay = Math.floor(align / 3);
  const x = ax === 0 ? b.x : ax === 1 ? b.x + b.w / 2 - cw / 2 : b.x + b.w - cw;
  const y = ay === 0 ? b.y : ay === 1 ? b.y + b.h / 2 - ch / 2 : b.y + b.h - ch;
  return { x, y };
}

/** Where the tiles start (the first tile's top-left corner, `align` plus the offset) and how far they're turned
 * (radians), in the object's own units: the pattern's frame is origin + rotate(angle) · (x, y). */
export function patternPlacement(p: PatternPaint, b: { x: number; y: number; w: number; h: number }) {
  const { cw, ch } = patternCell(p);
  const o = patternOrigin(p.align, b, cw, ch);
  return { x: o.x + (p.dx ?? 0), y: o.y + (p.dy ?? 0), angle: ((p.rotation ?? 0) * Math.PI) / 180 };
}

/** One cell's size (tile plus gaps) in document units. */
export function patternCell(p: PatternPaint) {
  const w = (p.w * p.scale) / 100, h = (p.h * (p.scaleY ?? p.scale)) / 100;
  return { tw: w, th: h, cw: w * (1 + p.spacingX / 100), ch: h * (1 + p.spacingY / 100) };
}
