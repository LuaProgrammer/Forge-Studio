// SVG decals: an .svg is kept as vector text with the decal (src.svg). What the decal paints is drawn from that text at the
// size it covers in the texture (`Vector`), and again when the decal gets bigger, so it is as sharp as the texture can be.
// src.url is a picture of it (SVG_PX on its long side) for lists, thumbnails and older versions. Its colors can be swapped
// one by one (src.svg.colors: original → new), which draws both again.
import { embedBlobs, vectorPicture } from '../core/textures';
import { bus, randKey } from '../util';

export const SVG_PX = 2048;
/** The largest drawing: its long side, and all of its pixels together (graphics memory). */
const MAX_LONG = 8192, MAX_AREA = 33.6e6;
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
/** An SVG ready to draw: its colors swapped, its size from the viewBox, else width / height, else square. */
function open(src: SvgSrc) {
  const doc = new DOMParser().parseFromString(src.text, 'image/svg+xml');
  const root = doc.documentElement; if (root.nodeName.toLowerCase() !== 'svg') throw new Error('That is not an SVG file');
  swapColors(doc, src.colors);
  const vb = (root.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number), boxed = vb.length === 4 && vb[2] > 0 && vb[3] > 0;
  const w = boxed ? vb[2] : parseFloat(root.getAttribute('width') || '') || 512, h = boxed ? vb[3] : parseFloat(root.getAttribute('height') || '') || w;
  if (!boxed) root.setAttribute('viewBox', `0 0 ${w} ${h}`);
  return { doc, root, box: boxed ? vb : [0, 0, w, h], w, h };
}
/** Draw it with `long` pixels on its long side. */
async function drawSvg(src: SvgSrc, long: number): Promise<HTMLCanvasElement> {
  const { doc, root, w, h } = open(src), k = long / Math.max(w, h), W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
  root.setAttribute('width', String(W)); root.setAttribute('height', String(H)); root.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  const su = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(doc)], { type: 'image/svg+xml' }));
  try {
    const img = new Image(); img.decoding = 'async';
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('The SVG could not be drawn')); img.src = su; });
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    cv.getContext('2d')!.drawImage(img, 0, 0, W, H); return cv;
  } finally { URL.revokeObjectURL(su); }
}
/** Draw the SVG (with its swapped colors) into a PNG; returns its url and the embed key that saves it in projects. */
export async function renderSvg(src: SvgSrc): Promise<{ url: string; embedKey: string; aspect: number }> {
  const cv = await drawSvg(src, SVG_PX);
  const png: Blob = await new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('No picture'))), 'image/png'));
  const embedKey = randKey(); embedBlobs.set(embedKey, png);
  return { url: URL.createObjectURL(png), embedKey, aspect: cv.width / cv.height };
}
/** A new drawing without the empty page around it: the decal's frame then fits what is drawn, and all of its pixels go there. */
export async function trimSvg(text: string): Promise<string> {
  const src = { text, colors: {} }, { box, w, h } = open(src), cv = await drawSvg(src, 1024), W = cv.width, H = cv.height;
  const px = cv.getContext('2d')!.getImageData(0, 0, W, H).data; let x0 = W, x1 = -1, y0 = H, y1 = -1;
  for (let y = 0, i = 3; y < H; y++) for (let x = 0; x < W; x++, i += 4) if (px[i] > 2) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; }
  if (x1 < 0) return text;
  x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(W, x1 + 2); y1 = Math.min(H, y1 + 2);
  if ((x1 - x0) / W > 0.95 && (y1 - y0) / H > 0.95) return text;
  const n = (v: number) => String(+v.toFixed(4)), view = `${n(box[0] + (x0 / W) * w)} ${n(box[1] + (y0 / H) * h)} ${n(((x1 - x0) / W) * w)} ${n(((y1 - y0) / H) * h)}`;
  // only the opening tag changes: the objects other apps keep in the file stay as they are
  return text.replace(/<svg\b(?:"[^"]*"|'[^']*'|[^>"'])*>/i, (t) => t.replace(/\s(?:width|height|viewBox|preserveAspectRatio)\s*=\s*(?:"[^"]*"|'[^']*')/g, '').replace(/^<svg/i, (m) => `${m} viewBox="${view}"`));
}

// ---------------------------------------------------------------- drawn at the size it is used
/** A drawing in use. Its size only grows while a project is open: decals that share it use the largest one. */
interface Vector { id: number; src: SvgSrc; aspect: number; size: number; shown: string | null }
const byId = new Map<number, Vector>(), bySrc = new Map<string, Map<string, Vector>>(); let nextId = 1; let known = new WeakMap<SvgSrc, Vector>();
bus.on('sets-cleared', () => { byId.clear(); bySrc.clear(); known = new WeakMap(); });
export function vectorOf(src: SvgSrc): Vector | null {
  const was = known.get(src); if (was) return was;
  let m = bySrc.get(src.text); if (!m) bySrc.set(src.text, m = new Map());
  const k = JSON.stringify(src.colors || {}); let v = m.get(k);
  if (!v) {
    let a = 1; try { const o = open({ text: src.text, colors: {} }); a = o.w / o.h; } catch { return null; }
    v = { id: nextId++, src: { text: src.text, colors: { ...(src.colors || {}) } }, aspect: a, size: 1024, shown: null }; m.set(k, v); byId.set(v.id, v);
  }
  known.set(src, v); return v;
}
/** It is about to be drawn `px` texels long: twice that is kept (halves, quarters… of it stay sharp too). */
export function wantVector(v: Vector, px: number) {
  const top = Math.min(MAX_LONG, Math.floor(Math.sqrt(MAX_AREA * Math.max(v.aspect, 1 / v.aspect))));
  while (v.size < px * 1.5 && v.size < top) v.size = Math.min(top, v.size * 2);
}
export const vectorUrl = (v: Vector) => `svg:${v.id}@${v.size}`;
vectorPicture.draw = (url) => { const [id, px] = url.slice(4).split('@').map(Number), v = byId.get(id); if (!v) throw new Error('That drawing is gone'); return drawSvg(v.src, px); };
