// PDF export (VectorCraft's Save as PDF, remade small): one page per artboard (or one page of an area), drawn as real
// vector content where PDF can say it — paths with their fills and strokes (solid colors, linear and radial
// gradients, opacity, blend modes, caps, joins, dashes, inside / outside strokes), extra fills and strokes and their
// outline effects, clip groups, group opacity as transparency groups, pictures as images — and text as outlines.
// What PDF can't draw the same way (pattern and mesh paints, blurs, masks, halftones, gradient strokes, styled or
// path text) goes in as a picture of that object alone at high resolution, so the page always looks like the canvas.
import { easedStops } from '@forge/drawing/paint/gradops';
import { isIntertwine, raisedCopies } from '@forge/drawing/weave';
import { isGradX } from '@forge/drawing/paint/gradx';
import type { Editor } from '../core/editor';
import type { Store } from '@forge/drawing/model/store';
import type { PathData, Paint, VNode, Style, TextNode } from '@forge/drawing/model/types';
import { hasFill, hasStroke } from '@forge/drawing/model/types';
import { multiply, transformToMatrix, type Mat, type Rect } from '@forge/drawing/math/matrix';
import { inkGeometry, worldBounds, localBounds, metaballOf, metaballStyle, textHasEffects } from '@forge/drawing/geometry/compute';
import { widthOutline } from '@forge/drawing/geometry/width';
import { hasRuns } from '@forge/drawing/geometry/richtext';
import { fillLayers, strokeLayers, paintOpacity } from '@forge/drawing/renderer/paint';
import { fxBlur, fxShadow, fxChangesGeometry, fxGeometry } from '@forge/drawing/paint/paintfx';
import { allArtboards } from '../core/artboards';
import { renderRaster } from './png-export';

/** 1 document px = 0.75 pt (96 → 72 dpi), like Illustrator's px documents. */
const PT = 0.75;
const n = (v: number) => (Math.abs(v) < 1e-9 ? '0' : String(Math.round(v * 1e4) / 1e4));
const enc = new TextEncoder();

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate');
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(cs);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
const hex2 = (c: string): [number, number, number] => { const h = c.replace('#', ''); const f = h.length === 3 ? h.split('').map((x) => x + x).join('') : h.slice(0, 6); return [parseInt(f.slice(0, 2), 16) / 255, parseInt(f.slice(2, 4), 16) / 255, parseInt(f.slice(4, 6), 16) / 255]; };
const BM: Record<string, string> = { multiply: 'Multiply', screen: 'Screen', overlay: 'Overlay', darken: 'Darken', lighten: 'Lighten', 'color-dodge': 'ColorDodge', 'color-burn': 'ColorBurn', 'hard-light': 'HardLight', 'soft-light': 'SoftLight', difference: 'Difference', exclusion: 'Exclusion', hue: 'Hue', saturation: 'Saturation', color: 'Color', luminosity: 'Luminosity' };

/** Objects of the file being written, numbered from 1. */
class Pdf {
  private objs: (Uint8Array | null)[] = [];
  reserve() { this.objs.push(null); return this.objs.length; }
  set(id: number, body: string | Uint8Array) { this.objs[id - 1] = typeof body === 'string' ? enc.encode(body) : body; }
  add(body: string | Uint8Array) { const id = this.reserve(); this.set(id, body); return id; }
  async stream(dict: string, data: Uint8Array, compress = true) {
    const body = compress ? await deflate(data) : data;
    const head = enc.encode(`<< ${dict}${compress ? ' /Filter /FlateDecode' : ''} /Length ${body.length} >>\nstream\n`);
    const out = new Uint8Array(head.length + body.length + 11);
    out.set(head); out.set(body, head.length); out.set(enc.encode('\nendstream'), head.length + body.length);
    return this.add(out.subarray(0, head.length + body.length + 10));
  }
  finish(root: number, info: number): Blob {
    const parts: Uint8Array[] = [enc.encode('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')];
    let pos = parts[0].length;
    const offsets: number[] = [];
    this.objs.forEach((o, i) => {
      offsets.push(pos);
      const head = enc.encode(`${i + 1} 0 obj\n`), tail = enc.encode('\nendobj\n');
      parts.push(head, o ?? enc.encode('null'), tail);
      pos += head.length + (o?.length ?? 4) + tail.length;
    });
    const xref = `xref\n0 ${this.objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    parts.push(enc.encode(`${xref}trailer\n<< /Size ${this.objs.length + 1} /Root ${root} 0 R /Info ${info} 0 R >>\nstartxref\n${pos}\n%%EOF\n`));
    return new Blob(parts as BlobPart[], { type: 'application/pdf' });
  }
}

/** One page's drawing: its content operators and the resources they use. */
class Page {
  ops: string[] = [];
  gs = new Map<string, string>();      // key → name
  xobj = new Map<number, string>();    // object id → name
  sh = new Map<number, string>();      // object id → name
  private count = 0;
  name(prefix: string) { return `${prefix}${++this.count}`; }
  gstate(ca: number, CA: number, bm?: string) {
    const key = `${n(ca)}|${n(CA)}|${bm ?? ''}`;
    let nm = this.gs.get(key);
    if (!nm) { nm = this.name('G'); this.gs.set(key, nm); }
    return nm;
  }
  resources(gsObjs: Map<string, number>) {
    const gs = [...this.gs].map(([k, nm]) => `/${nm} ${gsObjs.get(k)} 0 R`).join(' ');
    const xo = [...this.xobj].map(([id, nm]) => `/${nm} ${id} 0 R`).join(' ');
    const sh = [...this.sh].map(([id, nm]) => `/${nm} ${id} 0 R`).join(' ');
    return `<< /ExtGState << ${gs} >> /XObject << ${xo} >> /Shading << ${sh} >> >>`;
  }
}

export interface PdfOptions {
  /** One page per artboard (default when there are several); otherwise one page of `area` (or the page). */
  artboards?: boolean;
  area?: Rect;
  /** Only these objects (Export Selected Only). */
  ids?: string[];
  /** Pixels per document px for objects that go in as pictures (default 3). */
  rasterScale?: number;
  title?: string;
}

/** Write the document (or an area, or a selection) as a PDF. */
export async function exportPDF(ed: Editor, o: PdfOptions = {}): Promise<Blob> {
  const s = ed.store, d = s.doc, pdf = new Pdf();
  const pagesId = pdf.reserve();
  const gsObjs = new Map<string, number>();
  const pageIds: number[] = [];
  const areas: Rect[] = o.area ? [o.area] : o.artboards ?? (allArtboards(d).length > 1) ? allArtboards(d).map((a) => ({ x: a.x, y: a.y, w: a.w, h: a.h })) : [{ x: 0, y: 0, w: d.width, h: d.height }];
  const only = o.ids?.length ? new Set(o.ids.flatMap((id) => [id, ...s.descendants(id), ...s.ancestors(id)])) : null;
  const rs = o.rasterScale ?? 3;
  for (const area of areas) {
    const pg = new Page();
    // Document px → page points, y up: the area's top-left at the page's top-left.
    pg.ops.push(`${n(PT)} 0 0 ${n(-PT)} ${n(-area.x * PT)} ${n((area.y + area.h) * PT)} cm`);
    if (d.background.alpha > 0 && !o.ids?.length) { const [r, g, b] = hex2(d.background.color); pg.ops.push('q', `/${pg.gstate(d.background.alpha, 1)} gs`, `${n(r)} ${n(g)} ${n(b)} rg`, `${n(area.x)} ${n(area.y)} ${n(area.w)} ${n(area.h)} re f`, 'Q'); }
    const ctx: Ctx = { ed, s, pdf, pg, rs, only, area };
    for (const id of d.root) await drawNode(ctx, id);
    // Shared graphics states.
    for (const [k] of pg.gs) if (!gsObjs.has(k)) {
      const [ca, CA, bm] = k.split('|');
      gsObjs.set(k, pdf.add(`<< /Type /ExtGState /ca ${ca} /CA ${CA}${bm ? ` /BM /${bm}` : ''} >>`));
    }
    const content = await pdf.stream('', enc.encode(pg.ops.join('\n')));
    pageIds.push(pdf.add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${n(area.w * PT)} ${n(area.h * PT)}] /Resources ${pg.resources(gsObjs)} /Contents ${content} 0 R >>`));
  }
  pdf.set(pagesId, `<< /Type /Pages /Kids [${pageIds.map((p) => `${p} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
  const root = pdf.add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  const esc = (t: string) => t.replace(/[\\()]/g, (c) => `\\${c}`).replace(/[^\x20-\x7e]/g, '?');
  const info = pdf.add(`<< /Title (${esc(o.title ?? d.name)}) /Producer (VectorForge) /Creator (VectorForge) >>`);
  return pdf.finish(root, info);
}

interface Ctx { ed: Editor; s: Store; pdf: Pdf; pg: Page; rs: number; only: Set<string> | null; area: Rect }

const cmOf = (m: Mat) => `${n(m[0])} ${n(m[1])} ${n(m[2])} ${n(m[3])} ${n(m[4])} ${n(m[5])} cm`;
/** Path operators for outline data (in the current user space). */
function pathOps(dd: PathData): string {
  const out: string[] = [];
  for (const sp of dd) {
    if (!sp.nodes.length) continue;
    const a = sp.nodes[0];
    out.push(`${n(a.x)} ${n(a.y)} m`);
    const seg = (p: typeof a, q: typeof a) => out.push(`${n(p.ox)} ${n(p.oy)} ${n(q.ix)} ${n(q.iy)} ${n(q.x)} ${n(q.y)} c`);
    for (let i = 1; i < sp.nodes.length; i++) seg(sp.nodes[i - 1], sp.nodes[i]);
    if (sp.closed) { seg(sp.nodes[sp.nodes.length - 1], a); out.push('h'); }
  }
  return out.join(' ');
}

/** What PDF can't draw like the canvas: the object goes in as a picture. */
function needsPicture(n0: VNode, st: Style): boolean {
  const flat = (p: Paint) => p.type === 'none' || p.type === 'solid' || (p.type === 'linear' && !isGradX(p)) || p.type === 'radial';
  const layersF = fillLayers(st), layersS = strokeLayers(st);
  if (st.blur > 0 || (st.blurY ?? 0) > 0 || st.halftone?.on) return true;
  if ([...layersF, ...layersS].some((L) => !flat(L.paint) || fxBlur(L.fx) > 0 || !!fxShadow(L.fx))) return true;
  if (layersS.some((L) => L.paint.type === 'linear' || L.paint.type === 'radial')) return true;
  if ([...layersF, ...layersS].some((L) => (L.paint.type === 'linear' || L.paint.type === 'radial') && L.paint.stops.some((x) => x.alpha < 1))) return true;
  if (n0.type === 'text') { const t = n0 as TextNode; return !!t.onPath || !!t.inShape || (hasRuns(t) && !textHasEffects(t)); }
  if (n0.type === 'group' && n0.clip === 'mask') return true;
  return false;
}

async function drawNode(c: Ctx, id: string, parent: Mat = [1, 0, 0, 1, 0, 0]) {
  const { s } = c;
  const node = s.get(id);
  if (!node || !node.visible) return;
  if (c.only && !c.only.has(id)) return;
  const wb = worldBounds(s, id);
  if (wb && (wb.x > c.area.x + c.area.w || wb.y > c.area.y + c.area.h || wb.x + wb.w < c.area.x || wb.y + wb.h < c.area.y)) return;
  const m = multiply(parent, transformToMatrix(node.transform));
  // A metaball group is one shape, painted like its bottom shape.
  const blob = !!metaballOf(node);
  const st = blob ? metaballStyle(s, id) : node.style;
  if (node.type === 'layer' || (node.type === 'group' && !blob) || (node.type === 'radial' && node.params.mode === 'clone') || node.type === 'clone') {
    if (node.type === 'radial' || node.type === 'clone') { await picture(c, id); return; }
    if (node.type === 'group' && node.clip === 'mask') { await picture(c, id); return; }
    const kids = node.children;
    // Group opacity / blend: a transparency group (the children drawn into a form, faded as one).
    const faded = node.type === 'group' && (st.opacity < 1 || st.blendMode !== 'normal');
    const outer = c.pg;
    if (faded) c.pg = new Page();
    if (node.type === 'group' && node.clip === 'clip' && kids.length > 1) {
      const src = s.get(kids[kids.length - 1]);
      const g = src ? inkGeometry(s, src.id) : null;
      // The clip shape (the group's top child) clips the rest: set in its own space, then that space is undone.
      c.pg.ops.push('q');
      if (g && src) { const sm = multiply(m, transformToMatrix(src.transform)); c.pg.ops.push(cmOf(sm), `${pathOps(g)} ${src.style.fillRule === 'evenodd' ? 'W*' : 'W'} n`, cmOf(invertMat(sm))); }
      for (const k of kids.slice(0, -1)) await drawNode(c, k, m);
      c.pg.ops.push('Q');
    } else for (const k of kids) await drawNode(c, k, m);
    // Intertwine: a copy of each member over the others in the areas it passes over them.
    if (isIntertwine(node)) {
      for (const r of raisedCopies(s, node)) {
        const pd: PathData = r.rings.map((ring) => ({ closed: true, nodes: ring.map((q) => ({ x: q.x, y: q.y, ix: q.x, iy: q.y, ox: q.x, oy: q.y })) }));
        c.pg.ops.push('q', cmOf(m), `${pathOps(pd)} W* n`, cmOf(invertMat(m)));
        await drawNode(c, r.id, m);
        c.pg.ops.push('Q');
      }
    }
    if (faded) {
      const inner = c.pg; c.pg = outer;
      await formFrom(c, inner, st.opacity, BM[st.blendMode]);
    }
    return;
  }
  if (node.type === 'image') { await imageNode(c, node, m); return; }
  if (needsPicture(node, st)) { await picture(c, id); return; }
  // Outline: the shape's own, or a text's letters.
  const g = inkGeometry(s, id);
  if (!g?.length) return;
  const evenOdd = st.fillRule === 'evenodd' || node.type === 'boolean' || node.type === 'text' || node.type === 'offset';
  const ca = st.opacity, bm = st.blendMode !== 'normal' ? BM[st.blendMode] : undefined;
  c.pg.ops.push('q', cmOf(m));
  const both = hasFill(st) && hasStroke(st) && st.strokeWidth > 0 && st.opacity < 1;
  const outerPg = c.pg;
  if (both) c.pg = new Page();
  const P = c.pg;
  const fills = () => {
    for (const L of fillLayers(st)) {
      if (L.paint.type === 'none') continue;
      const dd = fxChangesGeometry(L.fx) ? fxGeometry(g, L.fx, evenOdd) : g;
      paintFill(c, P, dd, L.paint, evenOdd, both ? 1 : ca, both ? undefined : bm, node);
    }
  };
  const strokes = (underFill: boolean) => {
    for (const L of strokeLayers(st)) {
      if (L.paint.type !== 'solid' || !!L.under !== underFill) continue;
      const W = L.width ?? st.strokeWidth;
      if (W <= 0) continue;
      const dd = fxChangesGeometry(L.fx) ? fxGeometry(g, L.fx, evenOdd) : g;
      const a = (both ? 1 : ca) * paintOpacity(L.paint), [r, gg, b] = hex2(L.paint.color);
      if (st.widthProfile?.length) {
        const rings = widthOutline(dd, W, st.widthProfile, 0.1);
        P.ops.push(`/${P.gstate(a, a, both ? undefined : bm)} gs`, `${n(r)} ${n(gg)} ${n(b)} rg`, rings.map((q) => `${q.map((v, i) => `${n(v.x)} ${n(v.y)} ${i ? 'l' : 'm'}`).join(' ')} h`).join(' ') + ' f*');
        continue;
      }
      const lc = L.cap ?? st.lineCap, lj = L.join ?? st.lineJoin, al = L.align ?? st.strokeAlign;
      const cap = lc === 'round' ? 1 : lc === 'square' ? 2 : 0, join = lj === 'round' ? 1 : lj === 'bevel' ? 2 : 0;
      const closed = dd.every((sp) => sp.closed);
      const align = al && al !== 'center' && closed ? al : null;
      P.ops.push('q', `/${P.gstate(a, a, both ? undefined : bm)} gs`, `${n(r)} ${n(gg)} ${n(b)} RG`, `${n(align ? W * 2 : W)} w ${cap} J ${join} j ${n(L.miter ?? st.miterLimit)} M`, `[${st.dash.map(n).join(' ')}] 0 d`);
      if (align === 'inside') P.ops.push(`${pathOps(dd)} ${evenOdd ? 'W*' : 'W'} n`);
      else if (align === 'outside') { const b2 = localBounds(c.s, node.id) ?? { x: 0, y: 0, w: 0, h: 0 }, M = Math.max(b2.w, b2.h) + W * 4 + 10; P.ops.push(`${n(b2.x - M)} ${n(b2.y - M)} ${n(b2.w + M * 2)} ${n(b2.h + M * 2)} re ${pathOps(dd)} W* n`); }
      P.ops.push(`${pathOps(dd)} S`, 'Q');
    }
  };
  strokes(true); fills(); strokes(false);
  if (both) { c.pg = outerPg; await formFrom(c, P, ca, bm, true); }
  outerPg.ops.push('Q');
}

/** A fill: solid, or a gradient (a shading painted inside the outline). */
function paintFill(c: Ctx, P: Page, dd: PathData, p: Paint, evenOdd: boolean, ca: number, bm: string | undefined, node: VNode) {
  if (p.type === 'solid') {
    const a = ca * p.alpha, [r, g, b] = hex2(p.color);
    P.ops.push(`/${P.gstate(a, a, bm)} gs`, `${n(r)} ${n(g)} ${n(b)} rg`, `${pathOps(dd)} ${evenOdd ? 'f*' : 'f'}`);
    return;
  }
  if (p.type !== 'linear' && p.type !== 'radial') return;
  // Stops: one exponential function per pair, stitched (alpha < 1 stops went in as pictures already).
  const stops = [...easedStops(p.stops, p.smooth)].sort((a, b) => a.offset - b.offset);
  const ext = [stops[0], ...stops, stops[stops.length - 1]];
  const fns = ext.slice(0, -1).map((a, i) => { const b = ext[i + 1]; const A = hex2(a.color), B = hex2(b.color); return `<< /FunctionType 2 /Domain [0 1] /C0 [${A.map(n).join(' ')}] /C1 [${B.map(n).join(' ')}] /N 1 >>`; });
  const bounds = ext.slice(1, -1).map((x) => n(Math.max(0, Math.min(1, x.offset))));
  const fn = `<< /FunctionType 3 /Domain [0 1] /Functions [${fns.join(' ')}] /Bounds [${[...bounds].join(' ')}] /Encode [${fns.map(() => '0 1').join(' ')}] >>`;
  const coords = p.type === 'linear' ? `[${n(p.x1)} ${n(p.y1)} ${n(p.x2)} ${n(p.y2)}]` : `[${n(p.fx)} ${n(p.fy)} 0 ${n(p.cx)} ${n(p.cy)} ${n(p.r)}]`;
  const id = c.pdf.add(`<< /ShadingType ${p.type === 'linear' ? 2 : 3} /ColorSpace /DeviceRGB /Coords ${coords} /Function ${fn} /Extend [true true] >>`);
  let nm = P.sh.get(id);
  if (!nm) { nm = P.name('S'); P.sh.set(id, nm); }
  const a = ca * paintOpacity(p);
  P.ops.push('q', `/${P.gstate(a, a, bm)} gs`, `${pathOps(dd)} ${evenOdd ? 'W*' : 'W'} n`, `/${nm} sh`, 'Q');
  void node;
}

/** Wrap a page's drawing in a form (a transparency group) and draw it faded. */
async function formFrom(c: Ctx, inner: Page, opacity: number, bm: string | undefined, local = false) {
  const gsObjs = new Map<string, number>();
  for (const [k] of inner.gs) { const [ca, CA, b] = k.split('|'); gsObjs.set(k, c.pdf.add(`<< /Type /ExtGState /ca ${ca} /CA ${CA}${b ? ` /BM /${b}` : ''} >>`)); }
  const big = 1e6;
  const id = await c.pdf.stream(`/Type /XObject /Subtype /Form /BBox [${-big} ${-big} ${big} ${big}] /Group << /S /Transparency >> /Resources ${inner.resources(gsObjs)}`, enc.encode(inner.ops.join('\n')));
  let nm = c.pg.xobj.get(id);
  if (!nm) { nm = c.pg.name('X'); c.pg.xobj.set(id, nm); }
  c.pg.ops.push('q', `/${c.pg.gstate(opacity, opacity, bm)} gs`, `/${nm} Do`, 'Q');
  void local;
}

/** RGBA pixels as an image XObject (RGB, with its alpha as a soft mask). */
async function imageObj(pdf: Pdf, px: Uint8ClampedArray, w: number, h: number): Promise<number> {
  const rgb = new Uint8Array(w * h * 3), a = new Uint8Array(w * h);
  let opaque = true;
  for (let i = 0, j = 0; i < w * h; i++, j += 4) { rgb[i * 3] = px[j]; rgb[i * 3 + 1] = px[j + 1]; rgb[i * 3 + 2] = px[j + 2]; a[i] = px[j + 3]; if (px[j + 3] < 255) opaque = false; }
  const smask = opaque ? 0 : await pdf.stream(`/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceGray /BitsPerComponent 8`, a);
  return pdf.stream(`/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8${smask ? ` /SMask ${smask} 0 R` : ''}`, rgb);
}

/** Draw an image XObject into a box (document coordinates, under the current matrix). */
function placeImage(P: Page, id: number, x: number, y: number, w: number, h: number) {
  let nm = P.xobj.get(id);
  if (!nm) { nm = P.name('I'); P.xobj.set(id, nm); }
  P.ops.push('q', `${n(w)} 0 0 ${n(-h)} ${n(x)} ${n(y + h)} cm`, `/${nm} Do`, 'Q');
}

/** A picture element: its pixels (as decoded), in its own box. */
async function imageNode(c: Ctx, node: Extract<VNode, { type: 'image' }>, m: Mat) {
  const src = c.s.doc.assets[node.asset];
  if (!src) return;
  try {
    const bmp = await createImageBitmap(await (await fetch(src)).blob());
    const cv = new OffscreenCanvas(bmp.width, bmp.height), cx = cv.getContext('2d')!;
    cx.drawImage(bmp, 0, 0);
    const id = await imageObj(c.pdf, cx.getImageData(0, 0, bmp.width, bmp.height).data, bmp.width, bmp.height);
    const a = node.style.opacity;
    c.pg.ops.push('q', cmOf(m), `/${c.pg.gstate(a, a, node.style.blendMode !== 'normal' ? BM[node.style.blendMode] : undefined)} gs`);
    placeImage(c.pg, id, 0, 0, node.w, node.h);
    c.pg.ops.push('Q');
  } catch { await picture(c, node.id); }
}

/** An object PDF can't draw the same way: a picture of it alone (its own blur, effects and all), where it sits. */
async function picture(c: Ctx, id: string) {
  const r = renderRaster(c.ed, { ids: [id], scale: c.rs, bleed: false, trim: false, padFor: [id] });
  if (!r) return;
  const img = await imageObj(c.pdf, r.pixels, r.width, r.height);
  placeImage(c.pg, img, r.origin.x, r.origin.y, r.origin.w, r.origin.h);
}

function invertMat(m: Mat): Mat {
  const det = m[0] * m[3] - m[1] * m[2] || 1;
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}
