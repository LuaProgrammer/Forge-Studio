// SVG decals: an .svg is kept as vector text with the decal (src.svg) and drawn into a big picture (SVG_PX on its long
// side, so it stays crisp on a 4K texture), which the decal then uses like any image. Its colors can be swapped one by
// one (src.svg.colors: original → new), which draws the picture again.
import { embedBlobs } from '../core/textures';
import { randKey } from '../util';

export const SVG_PX = 4096;
export interface SvgSrc { text: string; colors: Record<string, string> }

const NAMED: Record<string, string> = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', gray: '#808080', grey: '#808080', orange: '#ffa500', purple: '#800080' };
/** A CSS color as #rrggbb (null for none, gradients, currentColor and the like). */
export function normColor(c: string | null | undefined): string | null {
  if (!c) return null; let s = c.trim().toLowerCase();
  if (!s || s === 'none' || s === 'transparent' || s.startsWith('url(') || s === 'currentcolor' || s === 'inherit') return null;
  if (NAMED[s]) return NAMED[s];
  if (/^#[0-9a-f]{3}$/.test(s)) s = '#' + s.slice(1).split('').map((x) => x + x).join('');
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  const m = /^rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/.exec(s);
  if (m) return '#' + [m[1], m[2], m[3]].map((v) => Math.max(0, Math.min(255, +v)).toString(16).padStart(2, '0')).join('');
  return null;
}
const PROPS = ['fill', 'stroke', 'stop-color'];
/** Every element with a color, and which properties hold it (attribute or inline style). */
function colored(doc: Document) {
  const out: { el: Element; prop: string; inStyle: boolean; c: string }[] = [];
  doc.querySelectorAll('*').forEach((el) => {
    for (const p of PROPS) {
      const a = normColor(el.getAttribute(p)); if (a) out.push({ el, prop: p, inStyle: false, c: a });
      const st = (el as SVGElement).style?.getPropertyValue?.(p); const b = normColor(st); if (b) out.push({ el, prop: p, inStyle: true, c: b });
    }
  });
  // a shape with no fill at all is black in SVG
  doc.querySelectorAll('path, rect, circle, ellipse, polygon, polyline, text').forEach((el) => {
    if (!el.getAttribute('fill') && !(el as SVGElement).style?.getPropertyValue('fill') && !el.closest('[fill]')) out.push({ el, prop: 'fill', inStyle: false, c: '#000000' });
  });
  return out;
}
/** The colors an SVG uses, most used first. */
export function svgColors(text: string): string[] {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml'); const n = new Map<string, number>();
  for (const x of colored(doc)) n.set(x.c, (n.get(x.c) || 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
}
/** The SVG's text with its colors swapped. */
export function recolorSvg(src: SvgSrc): string {
  const doc = new DOMParser().parseFromString(src.text, 'image/svg+xml'); swapColors(doc, src.colors);
  return new XMLSerializer().serializeToString(doc);
}
function swapColors(doc: Document, colors: Record<string, string>) {
  for (const x of colored(doc)) {
    const to = colors[x.c]; if (!to || to === x.c) continue;
    if (x.inStyle) (x.el as SVGElement).style.setProperty(x.prop, to); else x.el.setAttribute(x.prop, to);
  }
}
/** Draw the SVG (with its swapped colors) into a PNG; returns its url and the embed key that saves it in projects. */
export async function renderSvg(src: SvgSrc): Promise<{ url: string; embedKey: string; aspect: number }> {
  const doc = new DOMParser().parseFromString(src.text, 'image/svg+xml');
  const root = doc.documentElement; if (root.nodeName.toLowerCase() !== 'svg') throw new Error('That is not an SVG file');
  swapColors(doc, src.colors);
  // its size: viewBox, else width / height, else square
  const vb = (root.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
  let w = vb.length === 4 && vb[2] > 0 ? vb[2] : parseFloat(root.getAttribute('width') || '') || 512;
  let hh = vb.length === 4 && vb[3] > 0 ? vb[3] : parseFloat(root.getAttribute('height') || '') || w;
  if (!root.getAttribute('viewBox')) root.setAttribute('viewBox', `0 0 ${w} ${hh}`);
  const k = SVG_PX / Math.max(w, hh); const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(hh * k));
  root.setAttribute('width', String(W)); root.setAttribute('height', String(H)); root.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  const blob = new Blob([new XMLSerializer().serializeToString(doc)], { type: 'image/svg+xml' });
  const su = URL.createObjectURL(blob);
  try {
    const img = new Image(); img.decoding = 'async';
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('The SVG could not be drawn')); img.src = su; });
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    cv.getContext('2d')!.drawImage(img, 0, 0, W, H);
    const png: Blob = await new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('No picture'))), 'image/png'));
    const embedKey = randKey(); embedBlobs.set(embedKey, png);
    return { url: URL.createObjectURL(png), embedKey, aspect: W / H };
  } finally { URL.revokeObjectURL(su); }
  void w; void hh;
}
