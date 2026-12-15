// SVG documents for Material Graph: the SVG node draws a whole SVG (fills, strokes, colors, opacity, text…) the way the
// browser does into a picture; SVG to Spline reads its shapes as splines in the same place. Also the XML tidy-up used by
// the code window.
import * as THREE from 'three';
import { bus } from '../util';
import { type Spline, svgSplines, mapPts } from './splines';

export const SAMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 420" width="420" height="420">
  <path d="M 269.7,81.2 113.3,191.8 166.3,316.1 332.7,195.6 312.2,95.6 260.8,155.8 Z" fill="#ffffff" stroke="#000000" stroke-width="10"/>
</svg>`;

/** The document's box (its viewBox, or width × height, or the shapes' extent). */
export function viewBoxOf(doc: Document): [number, number, number, number] {
  const r = doc.documentElement; const vb = (r.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  if (vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0) return vb as any;
  const w = parseFloat(r.getAttribute('width') || ''), h = parseFloat(r.getAttribute('height') || '');
  if (w > 0 && h > 0) return [0, 0, w, h];
  return [0, 0, 100, 100];
}
export function parseSvg(text: string): Document | null {
  try { const d = new DOMParser().parseFromString(text || '', 'image/svg+xml'); if (d.querySelector('parsererror') || d.documentElement.nodeName.toLowerCase() !== 'svg') return null; return d; } catch { return null; }
}

// ---------------------------------------------------------------- the rendered picture (browser's own SVG drawing)
type Entry = { tex: THREE.Texture | null; err?: string; last: number };
const cache = new Map<string, Entry>();
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + ':' + s.length; };
/** The SVG drawn into a square picture (the document's box stretched to the tile, or kept in proportion), over a color
 *  or transparent black; `alpha` gives the coverage as gray instead. Null until it is ready (then 'svg-ready' fires). */
export function svgTexture(text: string, o: { size: number; bg?: string | null; alpha?: boolean; fit?: 'stretch' | 'meet' }): THREE.Texture | null {
  const key = hash(text) + '|' + o.size + '|' + (o.bg || '') + '|' + (o.alpha ? 1 : 0) + '|' + (o.fit || 'meet');
  let e = cache.get(key);
  if (!e) {
    e = { tex: null, last: performance.now() }; cache.set(key, e); const ent = e;
    (async () => {
      const doc = parseSvg(text); if (!doc) { ent.err = 'Not a valid SVG'; return; }
      const root = doc.documentElement; const S = o.size;
      root.setAttribute('width', String(S)); root.setAttribute('height', String(S));
      if (!root.getAttribute('viewBox')) { const vb = viewBoxOf(doc); root.setAttribute('viewBox', vb.join(' ')); }
      root.setAttribute('preserveAspectRatio', o.fit === 'stretch' ? 'none' : 'xMidYMid meet');
      if (!root.getAttribute('xmlns')) root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(doc)], { type: 'image/svg+xml' }));
      try {
        const img = new Image(); img.decoding = 'async'; img.src = url; await img.decode();
        const c = document.createElement('canvas'); c.width = c.height = S; const ctx = c.getContext('2d')!;
        if (o.bg && !o.alpha) { ctx.fillStyle = o.bg; ctx.fillRect(0, 0, S, S); }
        ctx.drawImage(img, 0, 0, S, S);
        if (o.alpha) { const id = ctx.getImageData(0, 0, S, S); const d = id.data; for (let i = 0; i < d.length; i += 4) { const a = d[i + 3]; d[i] = d[i + 1] = d[i + 2] = a; d[i + 3] = 255; } ctx.putImageData(id, 0, 0); }
        else if (!o.bg) { // transparent parts read as black (color without its alpha would show fringes)
          const id = ctx.getImageData(0, 0, S, S); const d = id.data; for (let i = 0; i < d.length; i += 4) { const a = d[i + 3] / 255; d[i] = Math.round(d[i] * a); d[i + 1] = Math.round(d[i + 1] * a); d[i + 2] = Math.round(d[i + 2] * a); d[i + 3] = 255; } ctx.putImageData(id, 0, 0); }
        const bmp = await createImageBitmap(c, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
        const t = new THREE.Texture(bmp as any); t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = true;
        t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true;
        ent.tex = t; bus.emit('svg-ready', key);
      } catch (err: any) { ent.err = 'The SVG could not be drawn'; console.warn('svg', err); }
      finally { URL.revokeObjectURL(url); }
    })();
    // keep a few
    if (cache.size > 12) { const old = [...cache.entries()].sort((a, b) => a[1].last - b[1].last)[0]; old[1].tex?.dispose(); cache.delete(old[0]); }
  }
  e.last = performance.now(); return e.tex;
}
export const svgError = (text: string) => (parseSvg(text) ? null : 'Not a valid SVG');

// ---------------------------------------------------------------- shapes → splines (with their transforms)
type M = [number, number, number, number, number, number];   // a b c d e f
const mul = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const I: M = [1, 0, 0, 1, 0, 0];
export function parseTransform(t: string | null): M {
  let m: M = I; if (!t) return m;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g; let r: RegExpExecArray | null;
  while ((r = re.exec(t))) {
    const a = r[2].trim().split(/[\s,]+/).map(Number); let n: M = I;
    if (r[1] === 'matrix' && a.length >= 6) n = a.slice(0, 6) as M;
    else if (r[1] === 'translate') n = [1, 0, 0, 1, a[0] || 0, a[1] || 0];
    else if (r[1] === 'scale') n = [a[0], 0, 0, a.length > 1 ? a[1] : a[0], 0, 0];
    else if (r[1] === 'rotate') { const q = ((a[0] || 0) * Math.PI) / 180, c = Math.cos(q), s = Math.sin(q); n = [c, s, -s, c, 0, 0]; if (a.length >= 3) n = mul(mul([1, 0, 0, 1, a[1], a[2]], n), [1, 0, 0, 1, -a[1], -a[2]]); }
    else if (r[1] === 'skewX') n = [1, 0, Math.tan(((a[0] || 0) * Math.PI) / 180), 1, 0, 0];
    else if (r[1] === 'skewY') n = [1, Math.tan(((a[0] || 0) * Math.PI) / 180), 0, 1, 0, 0];
    m = mul(m, n);
  }
  return m;
}
const num = (e: Element, k: string, d = 0) => { const v = parseFloat(e.getAttribute(k) || ''); return Number.isFinite(v) ? v : d; };
/** Any basic shape as path data (Inkscape's Object to Path). */
export function shapeToD(e: Element): string | null {
  const t = e.tagName.toLowerCase().replace(/^svg:/, '');
  if (t === 'path') return e.getAttribute('d');
  if (t === 'rect') { const x = num(e, 'x'), y = num(e, 'y'), w = num(e, 'width'), h = num(e, 'height'); let rx = num(e, 'rx', NaN), ry = num(e, 'ry', NaN); if (!(w > 0 && h > 0)) return null;
    if (isNaN(rx)) rx = isNaN(ry) ? 0 : ry; if (isNaN(ry)) ry = rx; rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
    if (!rx) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
    return `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`; }
  if (t === 'circle' || t === 'ellipse') { const cx = num(e, 'cx'), cy = num(e, 'cy'); const rx = t === 'circle' ? num(e, 'r') : num(e, 'rx'), ry = t === 'circle' ? rx : num(e, 'ry'); if (!(rx > 0 && ry > 0)) return null;
    return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`; }
  if (t === 'line') return `M${num(e, 'x1')} ${num(e, 'y1')}L${num(e, 'x2')} ${num(e, 'y2')}`;
  if (t === 'polyline' || t === 'polygon') { const p = (e.getAttribute('points') || '').trim(); return p ? 'M' + p + (t === 'polygon' ? 'Z' : '') : null; }
  return null;
}
/** Every shape of an SVG document as splines, placed where the SVG node draws them (the box fitted to the tile, y up). */
export function docSplines(text: string, h = 1, t = 0.05, fit: 'stretch' | 'meet' = 'meet'): Spline[] {
  const doc = parseSvg(text); if (!doc) return [];
  const [vx, vy, vw, vh] = viewBoxOf(doc);
  const s = fit === 'stretch' ? [1 / vw, 1 / vh] : [1 / Math.max(vw, vh), 1 / Math.max(vw, vh)];
  const ox = fit === 'stretch' ? 0 : (1 - vw * s[0]) / 2, oy = fit === 'stretch' ? 0 : (1 - vh * s[1]) / 2;
  const out: Spline[] = [];
  const walk = (el: Element, m: M) => {
    for (const c of Array.from(el.children)) {
      const tag = c.tagName.toLowerCase(); if (tag === 'defs' || tag === 'clippath' || tag === 'mask' || tag === 'pattern' || tag === 'symbol' || tag === 'metadata' || tag.includes(':')) continue;
      if ((c.getAttribute('style') || '').includes('display:none') || c.getAttribute('display') === 'none') continue;
      const cm = mul(m, parseTransform(c.getAttribute('transform')));
      if (tag === 'g' || tag === 'a' || tag === 'switch') { walk(c, cm); continue; }
      const d = shapeToD(c); if (!d) continue;
      for (const sp of svgSplines(d, { fit: false, margin: 0, flipY: false })) {
        out.push(mapPts(sp, (x, y) => { const X = cm[0] * x + cm[2] * y + cm[4], Y = cm[1] * x + cm[3] * y + cm[5]; return [ox + (X - vx) * s[0], 1 - (oy + (Y - vy) * s[1])]; }, () => ({ h, t })));
      }
    }
  };
  walk(doc.documentElement, I);
  return out;
}

// ---------------------------------------------------------------- tidy XML (the code window)
/** The SVG re-indented, one element per line, attributes kept as written. */
export function prettySvg(text: string): string {
  const doc = parseSvg(text); if (!doc) return text;
  const lines: string[] = [];
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const visit = (n: Node, depth: number) => {
    const pad = '  '.repeat(depth);
    if (n.nodeType === 3) { const t = (n.nodeValue || '').trim(); if (t) lines.push(pad + esc(t).replace(/"/g, '"')); return; }
    if (n.nodeType === 8) { lines.push(pad + '<!--' + n.nodeValue + '-->'); return; }
    if (n.nodeType !== 1) return;
    const e = n as Element; const attrs = Array.from(e.attributes).map((a) => `${a.name}="${esc(a.value)}"`);
    const open = '<' + e.tagName + (attrs.length ? (attrs.join(' ').length > 90 ? '\n' + attrs.map((a) => pad + '    ' + a).join('\n') : ' ' + attrs.join(' ')) : '');
    const kids = Array.from(e.childNodes).filter((k) => k.nodeType === 1 || k.nodeType === 8 || (k.nodeType === 3 && (k.nodeValue || '').trim()));
    if (!kids.length) { lines.push(pad + open + ' />'); return; }
    if (kids.length === 1 && kids[0].nodeType === 3) { lines.push(pad + open + '>' + esc((kids[0].nodeValue || '').trim()) + '</' + e.tagName + '>'); return; }
    lines.push(pad + open + '>'); for (const k of kids) visit(k, depth + 1); lines.push(pad + '</' + e.tagName + '>');
  };
  visit(doc.documentElement, 0);
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + lines.join('\n') + '\n';
}
/** The SVG made tidy for storing: our editor's documents keep their namespaces and a viewBox. */
export function serialize(doc: Document) { return new XMLSerializer().serializeToString(doc); }
