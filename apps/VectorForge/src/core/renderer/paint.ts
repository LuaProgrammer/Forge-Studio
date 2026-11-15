import type { Paint } from '../model/types';

export function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '').trim();
  if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split('').map((c) => c + c).join('');
  const v = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(v)) return [0, 0, 0];
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
export const rgbToHex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
export function rgba(hex: string, alpha: number) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha))})`;
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Canvas fill/stroke style for a paint, in the current (local) coordinate system. */
export function paintStyle(ctx: Ctx, p: Paint): string | CanvasGradient | null {
  switch (p.type) {
    case 'none': return null;
    case 'solid': return rgba(p.color, p.alpha);
    case 'linear': {
      const g = ctx.createLinearGradient(p.x1, p.y1, p.x2, p.y2);
      for (const s of p.stops) g.addColorStop(Math.max(0, Math.min(1, s.offset)), rgba(s.color, s.alpha));
      return g;
    }
    case 'radial': {
      const g = ctx.createRadialGradient(p.fx, p.fy, 0, p.cx, p.cy, Math.max(0.0001, p.r));
      for (const s of p.stops) g.addColorStop(Math.max(0, Math.min(1, s.offset)), rgba(s.color, s.alpha));
      return g;
    }
  }
}

/** Approximate CSS colour for previews/swatches (first stop for gradients). */
export function paintPreview(p: Paint): string {
  if (p.type === 'none') return 'transparent';
  if (p.type === 'solid') return rgba(p.color, p.alpha);
  const stops = p.stops.map((s) => `${rgba(s.color, s.alpha)} ${Math.round(s.offset * 100)}%`).join(',');
  return p.type === 'linear' ? `linear-gradient(90deg,${stops})` : `radial-gradient(circle,${stops})`;
}

/** Parse any CSS colour string (hex, rgb(), named) → hex + alpha. */
export function parseColor(input: string): { color: string; alpha: number } | null {
  const s = input.trim().toLowerCase();
  if (!s || s === 'none' || s === 'transparent') return null;
  let m = s.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    const h = m[1];
    if (h.length === 4) return { color: '#' + h.slice(0, 3).split('').map((c) => c + c).join(''), alpha: parseInt(h[3] + h[3], 16) / 255 };
    if (h.length === 8) return { color: '#' + h.slice(0, 6), alpha: parseInt(h.slice(6), 16) / 255 };
    return { color: rgbToHex(...hexToRgb(h)), alpha: 1 };
  }
  m = s.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean);
    const ch = (v: string) => (v.endsWith('%') ? (parseFloat(v) / 100) * 255 : parseFloat(v));
    const a = parts[3] !== undefined ? (parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3])) : 1;
    return { color: rgbToHex(ch(parts[0]), ch(parts[1]), ch(parts[2])), alpha: a };
  }
  if (NAMED[s]) return { color: NAMED[s], alpha: 1 };
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas').getContext('2d');
    if (c) { c.fillStyle = '#010203'; c.fillStyle = s; if (c.fillStyle !== '#010203') return parseColor(String(c.fillStyle)); }
  }
  return null;
}

const NAMED: Record<string, string> = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', cyan: '#00ffff', magenta: '#ff00ff',
  gray: '#808080', grey: '#808080', orange: '#ffa500', purple: '#800080', lime: '#00ff00', navy: '#000080', silver: '#c0c0c0', maroon: '#800000', teal: '#008080', olive: '#808000',
};
