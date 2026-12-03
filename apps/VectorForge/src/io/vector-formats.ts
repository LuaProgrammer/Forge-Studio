// More vector formats for Save / Save As (VectorCraft writes these too): EPS (PostScript), DXF (CAD, R12 ASCII),
// EMF and WMF (Windows metafiles). All of them get the page's art as plain paths in page space: each visible object's
// outline (text as outlines, variable-width strokes as their shape) with a solid fill and stroke — a gradient gives
// its middle color, a picture or pattern is left out. Layers, live effects and transparency don't carry over; Save
// as VectorForge or SVG keeps everything.
import type { Store } from '../core/model/store';
import type { Paint, PathData, TextNode, VNode } from '../core/model/types';
import { hasFill, hasStroke, isContainer } from '../core/model/types';
import { nodeGeometry } from '../core/geometry/compute';
import { textOutlines } from '../core/geometry/textoutline';
import { flattenPath, transformPath } from '../core/geometry/path';
import { widthOutline } from '../core/geometry/width';

/** One thing to draw: its outline in page px, and how it is painted. */
export interface FlatItem {
  name: string;
  d: PathData;
  fill: [number, number, number] | null;
  stroke: [number, number, number] | null;
  /** Stroke width in page px. */
  width: number;
  evenOdd: boolean;
  opacity: number;
}

const rgb = (c: string): [number, number, number] => { const h = c.replace('#', ''); const f = h.length === 3 ? h.split('').map((x) => x + x).join('') : h.slice(0, 6); return [parseInt(f.slice(0, 2), 16) || 0, parseInt(f.slice(2, 4), 16) || 0, parseInt(f.slice(4, 6), 16) || 0]; };
/** A paint as one color (a gradient's middle stop, a mesh's first color; nothing for pictures and patterns). */
function solidOf(p: Paint): [number, number, number] | null {
  if (p.type === 'solid') return p.alpha > 0 ? rgb(p.color) : null;
  if (p.type === 'linear' || p.type === 'radial') { const s = p.stops[Math.floor(p.stops.length / 2)]; return s ? rgb(s.color) : null; }
  if (p.type === 'mesh') return p.colors[0] ? rgb(p.colors[0]) : null;
  return null;
}

/** Everything visible on the page, bottom first (hidden objects and layers left out). */
export function flattenScene(s: Store): FlatItem[] {
  const out: FlatItem[] = [];
  const walk = (id: string, op: number) => {
    const n = s.get(id) as VNode | undefined;
    if (!n || !n.visible) return;
    const o = op * (n.style.opacity ?? 1);
    if (n.type === 'layer' || n.type === 'group' || (n.type === 'radial' && n.params.mode === 'clone')) { if (isContainer(n)) n.children.forEach((c) => walk(c, o)); return; }
    if (n.type === 'image') return;
    const m = s.worldMatrix(id), k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    let local: PathData | null = n.type === 'text' ? textOutlines(n as TextNode) : nodeGeometry(s, id);
    if (!local?.length) return;
    const st = n.style;
    const fill = hasFill(st) ? solidOf(st.fill) ?? solidOf(st.fills?.find((f) => !f.hidden)?.paint ?? { type: 'none' }) : null;
    let stroke = hasStroke(st) && st.strokeWidth > 0 && n.type !== 'text' ? solidOf(st.stroke) : null;
    const evenOdd = n.type === 'boolean' || n.type === 'text' || st.fillRule === 'evenodd';
    if (fill) out.push({ name: n.name, d: transformPath(local, m), fill, stroke: null, width: 0, evenOdd, opacity: o });
    if (stroke && st.widthProfile?.length) {
      // A variable-width stroke: its painted shape as a filled outline.
      const rings = widthOutline(local, st.strokeWidth, st.widthProfile, 0.1);
      local = rings.map((r) => ({ closed: true, nodes: r.map((q) => ({ x: q.x, y: q.y, ix: q.x, iy: q.y, ox: q.x, oy: q.y })) }));
      out.push({ name: n.name, d: transformPath(local, m), fill: stroke, stroke: null, width: 0, evenOdd: true, opacity: o });
      stroke = null;
    }
    if (stroke) out.push({ name: n.name, d: transformPath(local, m), fill: null, stroke, width: st.strokeWidth * k, evenOdd, opacity: o });
  };
  s.doc.root.forEach((id) => walk(id, 1));
  return out;
}

const num = (v: number) => (Math.abs(v) < 1e-9 ? '0' : String(Math.round(v * 1000) / 1000));

// ───────────── EPS ─────────────
/** Encapsulated PostScript (level 2): the page in points (1 px = 0.75 pt), y up like PostScript. */
export function encodeEPS(s: Store): Blob {
  const d = s.doc, W = d.width * 0.75, H = d.height * 0.75;
  const L: string[] = [
    '%!PS-Adobe-3.0 EPSF-3.0',
    `%%BoundingBox: 0 0 ${Math.ceil(W)} ${Math.ceil(H)}`,
    `%%HiResBoundingBox: 0 0 ${num(W)} ${num(H)}`,
    `%%Title: (${d.name.replace(/[()\\]/g, '')})`,
    '%%Creator: VectorForge',
    '%%LanguageLevel: 2',
    '%%Pages: 1',
    '%%EndComments',
    '%%Page: 1 1',
    'gsave',
    // Page px, y down (as drawn in the app): flip once here.
    `0 ${num(H)} translate 0.75 -0.75 scale`,
  ];
  const path = (pd: PathData) => {
    for (const sp of pd) {
      if (!sp.nodes.length) continue;
      const a0 = sp.nodes[0];
      L.push(`${num(a0.x)} ${num(a0.y)} moveto`);
      const segs = sp.closed ? sp.nodes.length : sp.nodes.length - 1;
      for (let i = 0; i < segs; i++) {
        const a = sp.nodes[i], b = sp.nodes[(i + 1) % sp.nodes.length];
        const line = a.ox === a.x && a.oy === a.y && b.ix === b.x && b.iy === b.y;
        L.push(line ? `${num(b.x)} ${num(b.y)} lineto` : `${num(a.ox)} ${num(a.oy)} ${num(b.ix)} ${num(b.iy)} ${num(b.x)} ${num(b.y)} curveto`);
      }
      if (sp.closed) L.push('closepath');
    }
  };
  for (const it of flattenScene(s)) {
    L.push(`% ${it.name.replace(/[\r\n]/g, ' ')}`, 'newpath');
    path(it.d);
    if (it.fill) L.push(`${it.fill.map((v) => num(v / 255)).join(' ')} setrgbcolor ${it.evenOdd ? 'eofill' : 'fill'}`);
    else if (it.stroke) L.push(`${it.stroke.map((v) => num(v / 255)).join(' ')} setrgbcolor ${num(it.width)} setlinewidth 1 setlinejoin 1 setlinecap stroke`);
  }
  L.push('grestore', 'showpage', '%%EOF', '');
  return new Blob([L.join('\n')], { type: 'application/postscript' });
}

// ───────────── DXF ─────────────
/** AutoCAD's 9 basic colors (ACI 1–9): the nearest is used (R12 has no true color). */
const ACI: [number, [number, number, number]][] = [[1, [255, 0, 0]], [2, [255, 255, 0]], [3, [0, 255, 0]], [4, [0, 255, 255]], [5, [0, 0, 255]], [6, [255, 0, 255]], [7, [0, 0, 0]], [8, [128, 128, 128]], [9, [192, 192, 192]]];
const aci = (c: [number, number, number]) => { let best = 7, bd = Infinity; for (const [i, q] of ACI) { const dd = (c[0] - q[0]) ** 2 + (c[1] - q[1]) ** 2 + (c[2] - q[2]) ** 2; if (dd < bd) { bd = dd; best = i; } } return best; };
/** DXF (R12 ASCII, units: px): every outline as polylines (curves flattened finely), y up like CAD. */
export function encodeDXF(s: Store): Blob {
  const H = s.doc.height, L: string[] = [];
  const g = (code: number, v: string | number) => L.push(String(code), typeof v === 'number' ? num(v) : v);
  g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1009'); g(9, '$INSUNITS'); g(70, 0);
  g(9, '$EXTMIN'); g(10, 0); g(20, 0); g(9, '$EXTMAX'); g(10, s.doc.width); g(20, H); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'ENTITIES');
  for (const it of flattenScene(s)) {
    const color = aci(it.stroke ?? it.fill ?? [0, 0, 0]);
    for (const r of flattenPath(it.d, 0.1)) {
      if (r.pts.length < 2) continue;
      g(0, 'POLYLINE'); g(8, '0'); g(62, color); g(66, 1); g(70, r.closed ? 1 : 0);
      for (const q of r.pts) { g(0, 'VERTEX'); g(8, '0'); g(10, q.x); g(20, H - q.y); g(30, 0); }
      g(0, 'SEQEND'); g(8, '0');
    }
  }
  g(0, 'ENDSEC'); g(0, 'EOF');
  return new Blob([L.join('\r\n') + '\r\n'], { type: 'image/vnd.dxf' });
}

// ───────────── EMF ─────────────
/** Little-endian record writer. */
class Bin {
  private parts: number[] = [];
  u8(v: number) { this.parts.push(v & 255); }
  u16(v: number) { this.u8(v); this.u8(v >> 8); }
  u32(v: number) { this.u16(v & 0xffff); this.u16((v >>> 16) & 0xffff); }
  i32(v: number) { this.u32(v | 0); }
  i16(v: number) { this.u16(v & 0xffff); }
  get length() { return this.parts.length; }
  bytes() { return new Uint8Array(this.parts); }
  setU32(at: number, v: number) { for (let i = 0; i < 4; i++) this.parts[at + i] = (v >>> (i * 8)) & 255; }
  setU16(at: number, v: number) { this.parts[at] = v & 255; this.parts[at + 1] = (v >> 8) & 255; }
}
const colorref = (c: [number, number, number]) => c[0] | (c[1] << 8) | (c[2] << 16);

/**
 * Enhanced Metafile: real Bézier paths (EMR_POLYBEZIERTO) filled and stroked with solid brushes and pens, in 1/16 px
 * device units so curves stay smooth; the frame is the page in 0.01 mm at 96 dpi.
 */
export function encodeEMF(s: Store): Blob {
  const d = s.doc, Q = 16, W = Math.round(d.width * Q), H = Math.round(d.height * Q);
  const b = new Bin();
  let records = 0, handles = 1;
  const rec = (type: number, body: (x: Bin) => void) => {
    const start = b.length;
    b.u32(type); b.u32(0);
    body(b);
    b.setU32(start + 4, b.length - start);
    records++;
  };
  // Header (filled in at the end).
  rec(1, (x) => {
    x.i32(0); x.i32(0); x.i32(W - 1); x.i32(H - 1); // bounds (device units)
    const mm = (px: number) => Math.round((px / 96) * 25.4 * 100);
    x.i32(0); x.i32(0); x.i32(mm(d.width)); x.i32(mm(d.height)); // frame, 0.01 mm
    x.u32(0x464d4520); x.u32(0x10000); x.u32(0); x.u32(0); // signature, version, size, records
    x.u16(0); x.u16(0); x.u32(0); x.u32(0); x.u32(0); // handles, reserved, nDescription, offDescription, nPalEntries
    x.i32(W); x.i32(H); // device in pixels (1/16 px units here)
    x.i32(Math.round((d.width / 96) * 25.4)); x.i32(Math.round((d.height / 96) * 25.4)); // device in mm
  });
  const P = (v: number) => Math.round(v * Q);
  rec(17, (x) => x.u32(1)); // EMR_SETMAPMODE MM_TEXT
  for (const it of flattenScene(s)) {
    rec(19, (x) => x.u32(it.evenOdd ? 1 : 2)); // EMR_SETPOLYFILLMODE ALTERNATE / WINDING
    const brush = handles++, pen = handles++;
    rec(39, (x) => { x.u32(brush); x.u32(it.fill ? 0 : 1); x.u32(colorref(it.fill ?? [0, 0, 0])); x.u32(0); }); // EMR_CREATEBRUSHINDIRECT (BS_SOLID / BS_NULL)
    rec(38, (x) => { x.u32(pen); x.u32(it.stroke ? 0 : 5); x.i32(Math.max(1, P(it.width))); x.i32(0); x.u32(colorref(it.stroke ?? [0, 0, 0])); }); // EMR_CREATEPEN (PS_SOLID / PS_NULL)
    rec(37, (x) => x.u32(brush)); rec(37, (x) => x.u32(pen)); // EMR_SELECTOBJECT
    rec(59, () => {}); // EMR_BEGINPATH
    for (const sp of it.d) {
      if (!sp.nodes.length) continue;
      const a0 = sp.nodes[0];
      rec(27, (x) => { x.i32(P(a0.x)); x.i32(P(a0.y)); }); // EMR_MOVETOEX
      const segs = sp.closed ? sp.nodes.length : sp.nodes.length - 1, pts: number[] = [];
      for (let i = 0; i < segs; i++) {
        const a = sp.nodes[i], c = sp.nodes[(i + 1) % sp.nodes.length];
        pts.push(P(a.ox), P(a.oy), P(c.ix), P(c.iy), P(c.x), P(c.y));
      }
      if (pts.length) rec(5, (x) => { // EMR_POLYBEZIERTO
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]); }
        x.i32(x0); x.i32(y0); x.i32(x1); x.i32(y1); x.u32(pts.length / 2);
        for (const v of pts) x.i32(v);
      });
      if (sp.closed) rec(61, () => {}); // EMR_CLOSEFIGURE
    }
    rec(60, () => {}); // EMR_ENDPATH
    const bounds = (x: Bin) => { x.i32(0); x.i32(0); x.i32(W); x.i32(H); };
    if (it.fill && it.stroke) rec(63, bounds); else if (it.fill) rec(62, bounds); else rec(64, bounds); // STROKEANDFILL / FILL / STROKE
    rec(37, (x) => x.u32(0x80000000 | 5)); rec(37, (x) => x.u32(0x80000000 | 8)); // back to NULL_BRUSH / NULL_PEN (stock)
    rec(40, (x) => x.u32(brush)); rec(40, (x) => x.u32(pen)); // EMR_DELETEOBJECT
  }
  rec(14, (x) => { x.u32(0); x.u32(16); x.u32(20); }); // EMR_EOF
  // Header totals: file size, record count, handle count.
  b.setU32(48, b.length); b.setU32(52, records); b.setU16(56, handles);
  return new Blob([b.bytes() as BlobPart], { type: 'image/emf' });
}

// ───────────── WMF ─────────────
/**
 * Windows Metafile (placeable, 16-bit): outlines flattened into polygons (WMF has no curves or paths) at 1/8 px,
 * filled (META_POLYPOLYGON) and stroked (META_POLYLINE) with solid brushes and pens.
 */
export function encodeWMF(s: Store): Blob {
  const d = s.doc, Q = Math.max(0.5, Math.min(8, 32000 / Math.max(d.width, d.height))), W = Math.round(d.width * Q), H = Math.round(d.height * Q);
  const body = new Bin();
  let maxRec = 0, objs = 0;
  const rec = (fn: number, f: (x: Bin) => void) => {
    const start = body.length;
    body.u32(0); body.u16(fn);
    f(body);
    if ((body.length - start) % 2) body.u8(0);
    const words = (body.length - start) / 2;
    body.setU32(start, words);
    maxRec = Math.max(maxRec, words);
  };
  const P = (v: number) => Math.max(-32768, Math.min(32767, Math.round(v * Q)));
  rec(0x0103, (x) => x.u16(8)); // META_SETMAPMODE MM_ANISOTROPIC
  rec(0x020b, (x) => { x.i16(0); x.i16(0); }); // META_SETWINDOWORG (y, x)
  rec(0x020c, (x) => { x.i16(H); x.i16(W); }); // META_SETWINDOWEXT (y, x)
  for (const it of flattenScene(s)) {
    const rings = flattenPath(it.d, 0.15).filter((r) => r.pts.length >= 2);
    if (!rings.length) continue;
    rec(0x0106, (x) => x.u16(it.evenOdd ? 1 : 2)); // META_SETPOLYFILLMODE
    if (it.fill) {
      rec(0x02fc, (x) => { x.u16(0); x.u32(colorref(it.fill!)); x.u16(0); }); // META_CREATEBRUSHINDIRECT (BS_SOLID)
      rec(0x02fa, (x) => { x.u16(5); x.i16(0); x.i16(0); x.u32(0); }); // META_CREATEPENINDIRECT (PS_NULL)
      rec(0x012d, (x) => x.u16(0)); rec(0x012d, (x) => x.u16(1)); // META_SELECTOBJECT
      const closed = rings.filter((r) => r.pts.length >= 3);
      if (closed.length) rec(0x0538, (x) => { x.u16(closed.length); for (const r of closed) x.u16(r.pts.length); for (const r of closed) for (const q of r.pts) { x.i16(P(q.x)); x.i16(P(q.y)); } }); // META_POLYPOLYGON
      rec(0x01f0, (x) => x.u16(0)); rec(0x01f0, (x) => x.u16(1)); // META_DELETEOBJECT
    }
    if (it.stroke) {
      rec(0x02fa, (x) => { x.u16(0); x.i16(Math.max(1, Math.round(it.width * Q))); x.i16(0); x.u32(colorref(it.stroke!)); }); // pen
      rec(0x012d, (x) => x.u16(0));
      for (const r of rings) {
        const pts = r.closed ? [...r.pts, r.pts[0]] : r.pts;
        rec(0x0325, (x) => { x.u16(pts.length); for (const q of pts) { x.i16(P(q.x)); x.i16(P(q.y)); } }); // META_POLYLINE
      }
      rec(0x01f0, (x) => x.u16(0));
    }
    objs = Math.max(objs, 2);
  }
  rec(0x0000, () => {}); // META_EOF
  const head = new Bin();
  // Placeable header: key, handle, bounds, units per inch, reserved, checksum.
  head.u32(0x9ac6cdd7); head.u16(0); head.i16(0); head.i16(0); head.i16(W); head.i16(H); head.u16(Math.round(96 * Q)); head.u32(0);
  const hb = head.bytes();
  let sum = 0;
  for (let i = 0; i < 20; i += 2) sum ^= hb[i] | (hb[i + 1] << 8);
  head.u16(sum);
  // META_HEADER: type, header words, version, size (words), objects, largest record, no parameters.
  const size = 9 + body.length / 2;
  head.u16(1); head.u16(9); head.u16(0x0300); head.u32(size); head.u16(Math.max(2, objs)); head.u32(maxRec); head.u16(0);
  return new Blob([head.bytes() as BlobPart, body.bytes() as BlobPart], { type: 'image/wmf' });
}
