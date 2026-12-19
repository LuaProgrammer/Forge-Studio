import { easedStops } from '../paint/gradops';
import { typeCss } from '../geometry/typeset';
import { shapeTextLayout } from '../geometry/textshape';
import { gradxBox, gradxCanvas, gradxPixels, isGradX } from '../paint/gradx';
import { isIntertwine, raisedCopies, ringsToD } from '../weave';
import { hasRuns, pieceWeight, sameStyle, styledLines, type CharStyle } from '../geometry/richtext';
import { rectCorner } from '../geometry/corners';
import { CUSTOM_MARKERS, MARKER_REACH, markerParts } from '../geometry/markers';
import { strokeUnder } from '../model/paintorder';
import { invert, matrixToSVG, multiply, transformToMatrix, translate, type Mat, type Rect } from '../math/matrix';
import type { Store } from '../model/store';
import { withCloneStyles, wrapperStyle } from '../cloneown';
import type { Paint, StrokePaint, Style, TextNode } from '../model/types';
import { fxBlur, fxChangesGeometry, fxGeometry, fxShadow, type PaintFx } from '../paint/paintfx';
import { inkGeometry, metaballOf, metaballStyle, nodeGeometry, radialInstances, selectionBounds, textHasEffects, textLayout } from '../geometry/compute';
import { pathToSVG } from '../geometry/path';
import { textBaseline } from '../renderer/renderer';
import { imagePlacement, meshCanvas, paintColor, paintOpacity, processedImage } from '../renderer/paint';
import { patternCell, patternPlacement } from '../paint/patterns';
import { localBounds } from '../geometry/compute';
import { textPathLayout } from '../geometry/textpath';
import { widthOutline } from '../geometry/width';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n6 = (v: number) => String(Math.round(v * 1e4) / 1e4);

export interface SvgExportOptions {
  /** Export only these nodes (cropped to their bounds). Default: whole document cropped to the artboard. */
  ids?: string[];
  /** With `ids`: the area to export, exactly (else their bounds, out to whole pixels). */
  bounds?: Rect;
  /** Embed the VectorForge project JSON for lossless re-import. */
  embedProject?: boolean;
  /** Include Inkscape layer/lock metadata (default true). */
  inkscape?: boolean;
}

class Writer {
  defs: string[] = [];
  private gid = 0;
  constructor(private store: Store, private opts: SvgExportOptions) {}

  /** The local bounds of the node being written (pattern and image fills are laid out in them). */
  private cur: Rect | null = null;
  private paint(p: Paint, key: 'fill' | 'stroke'): string {
    if (p.type === 'none') return `${key}="none"`;
    // CMYK colors keep their print values as an ICC color after the sRGB fallback (SVG 1.1), plus device-cmyk for CSS readers.
    if (p.type === 'solid') return `${key}="${p.color}${p.cmyk ? ` icc-color(cmyk, ${p.cmyk.map((v) => n6(v / 100)).join(', ')})` : ''}"${p.alpha < 1 ? ` ${key}-opacity="${n6(p.alpha)}"` : ''}`;
    const id = `vfg${++this.gid}`;
    const op = paintOpacity(p) < 1 ? ` ${key}-opacity="${n6(paintOpacity(p))}"` : '';
    const b = this.cur ?? { x: 0, y: 0, w: 100, h: 100 };
    if (p.type === 'pattern') {
      const { tw, th, cw, ch } = patternCell(p), o = patternPlacement(p, b);
      const turn = o.angle ? ` patternTransform="rotate(${n6((o.angle * 180) / Math.PI)} ${n6(o.x)} ${n6(o.y)})"` : '';
      const vb = /viewBox="([^"]*)"/.exec(p.svg)?.[1] ?? `0 0 ${p.w} ${p.h}`;
      const content = p.svg.replace(/^[\s\S]*?<svg\b[^>]*>/, '').replace(/<\/svg>\s*$/, '');
      const inner = `<svg width="${n6(tw)}" height="${n6(th)}" viewBox="${vb}" preserveAspectRatio="none" overflow="visible">${content}</svg>`;
      const at = (x: number, y: number) => `<g transform="translate(${n6(x)},${n6(y)})">${inner}</g>`;
      const pw = p.tile === 'column' ? cw * 2 : cw, ph = p.tile === 'brick' ? ch * 2 : ch;
      const body = at(0, 0) + (p.tile === 'brick' ? at(cw / 2, ch) + at(cw / 2 - cw, ch) : '') + (p.tile === 'column' ? at(cw, ch / 2) + at(cw, ch / 2 - ch) : '');
      this.defs.push(`<pattern id="${id}" patternUnits="userSpaceOnUse" x="${n6(o.x)}" y="${n6(o.y)}" width="${n6(pw)}" height="${n6(ph)}"${turn} data-vf-pattern="${esc(p.name)}">${body}</pattern>`);
      return `${key}="url(#${id})"${op}`;
    }
    if (p.type === 'image') {
      const pic = processedImage(p, this.store.doc.assets);
      const W = pic?.canvas.width ?? 100, H = pic?.canvas.height ?? 100;
      const href = pic && 'toDataURL' in pic.canvas ? (pic.canvas as HTMLCanvasElement).toDataURL('image/png') : this.store.doc.assets[p.asset] ?? '';
      const pl = imagePlacement(p, b, W, H, pic?.r ?? 1);
      const [sx, sy, x, y] = pl.m;
      const img = `<image width="${W}" height="${H}" preserveAspectRatio="none" href="${href}" xlink:href="${href}"/>`;
      this.defs.push(pl.repeat
        ? `<pattern id="${id}" patternUnits="userSpaceOnUse" width="${W}" height="${H}" patternTransform="matrix(${n6(sx)} 0 0 ${n6(sy)} ${n6(x)} ${n6(y)})">${img}</pattern>`
        : `<pattern id="${id}" patternUnits="userSpaceOnUse" x="${n6(b.x)}" y="${n6(b.y)}" width="${n6(b.w)}" height="${n6(b.h)}"><g transform="matrix(${n6(sx)} 0 0 ${n6(sy)} ${n6(x - b.x)} ${n6(y - b.y)})">${img}</g></pattern>`);
      return `${key}="url(#${id})"${op}`;
    }
    if (p.type === 'mesh') {
      // SVG 2's meshgradient isn't drawn by browsers: the mesh goes in as a picture laid over the bounds (the mesh
      // itself is kept in the lossless project metadata).
      const W = Math.max(2, Math.min(1024, Math.round(b.w * 2))), H = Math.max(2, Math.min(1024, Math.round(b.h * 2)));
      const c = meshCanvas(p, W, H);
      if (!c || !('toDataURL' in c)) return `${key}="${paintColor(p)}"`;
      const href = (c as HTMLCanvasElement).toDataURL('image/png');
      this.defs.push(`<pattern id="${id}" patternUnits="userSpaceOnUse" x="${n6(b.x)}" y="${n6(b.y)}" width="${n6(b.w)}" height="${n6(b.h)}" data-vf-mesh="${p.rows}x${p.cols}"><image width="${n6(b.w)}" height="${n6(b.h)}" preserveAspectRatio="none" href="${href}" xlink:href="${href}"/></pattern>`);
      return `${key}="url(#${id})"${op}`;
    }
    if (isGradX(p)) {
      // Kinds SVG can't say: a picture laid over the bounds (the gradient itself stays in the project metadata).
      const box = gradxBox(b), W = Math.max(2, Math.min(1024, Math.round(box.w * 2))), H = Math.max(2, Math.min(1024, Math.round(box.h * 2)));
      const c = gradxCanvas(p, box, W, H);
      const href = c && 'toDataURL' in c ? (c as HTMLCanvasElement).toDataURL('image/png') : c && 'convertToBlob' in c ? canvasToDataUrl(c as OffscreenCanvas, W, H) : null;
      if (!href) return `${key}="${paintColor(p)}"`;
      this.defs.push(`<pattern id="${id}" patternUnits="userSpaceOnUse" x="${n6(box.x)}" y="${n6(box.y)}" width="${n6(box.w)}" height="${n6(box.h)}" data-vf-gradient="${p.kind}"><image width="${n6(box.w)}" height="${n6(box.h)}" preserveAspectRatio="none" href="${href}" xlink:href="${href}"/></pattern>`);
      return `${key}="url(#${id})"${op}`;
    }
    const stops = easedStops(p.stops, p.smooth).map((s) => `<stop offset="${n6(s.offset)}" stop-color="${s.color}"${s.alpha < 1 ? ` stop-opacity="${n6(s.alpha)}"` : ''}/>`).join('');
    if (p.type === 'linear') this.defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${n6(p.x1)}" y1="${n6(p.y1)}" x2="${n6(p.x2)}" y2="${n6(p.y2)}">${stops}</linearGradient>`);
    else this.defs.push(`<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${n6(p.cx)}" cy="${n6(p.cy)}" r="${n6(p.r)}" fx="${n6(p.fx)}" fy="${n6(p.fy)}">${stops}</radialGradient>`);
    return `${key}="url(#${id})"${op}`;
  }

  private style(s: Style, shape: boolean, forceEvenOdd = false): string {
    const a: string[] = [];
    if (shape) {
      a.push(this.paint(s.fill, 'fill'));
      a.push(this.paint(s.stroke, 'stroke'));
      if (s.stroke.type !== 'none') {
        a.push(`stroke-width="${n6(s.strokeWidth)}"`);
        // Markers: one <marker> per shape and color, in stroke-width units like Inkscape's. data-vf-* bring them
        // back as VectorForge markers when the file is opened again.
        for (const [k, at] of [[s.markerStart, 'start'], [s.markerMid, 'mid'], [s.markerEnd, 'end']] as const) {
          if (!k) continue;
          const parts = markerParts(k);
          if (!parts.length) continue;
          const col = paintColor(s.stroke);
          const sc = s.markerScale ?? 1, adj = s.markerAdjust?.[at];
          // The marker's own turn and offset, in marker units (stroke width × marker size); a start marker's are mirrored
          // like its direction (auto-start-reverse).
          const u = (s.strokeWidth || 1) * sc, tf = adj && (adj.rotate || adj.along || adj.across) ? ` transform="translate(${n6((adj.along ?? 0) / u)} ${n6((adj.across ?? 0) / u)}) rotate(${n6(adj.rotate ?? 0)})"` : '';
          const mid = `vfm-${k.replace(/[^\w-]/g, '_')}-${col.slice(1)}-${String(sc).replace('.', '_')}${at === 'start' ? '-s' : ''}${tf ? `-${[adj!.rotate ?? 0, adj!.along ?? 0, adj!.across ?? 0, s.strokeWidth].map((v) => String(Math.round(v * 100))).join('_').replace(/-/g, 'm')}` : ''}`;
          const custom = k.startsWith('custom:') ? CUSTOM_MARKERS.get(k.slice(7)) : undefined;
          const keep = `data-vf-marker="${k}" data-vf-scale="${n6(sc)}"${tf ? ` data-vf-adjust="${esc(JSON.stringify(adj))}"` : ''}${custom ? ` data-vf-marker-def="${esc(JSON.stringify(custom))}"` : ''}`;
          const shapes = parts.map((p) => `<path d="${p.d}" fill="${p.color ?? col}"${p.alpha !== undefined && p.alpha < 1 ? ` fill-opacity="${n6(p.alpha)}"` : ''}${p.evenOdd ? ' fill-rule="evenodd"' : ''}/>`).join('');
          const size = MARKER_REACH * 2;
          if (!this.defs.some((d) => d.includes(`id="${mid}"`))) this.defs.push(`<marker id="${mid}" ${keep} markerUnits="strokeWidth" orient="${at === 'start' ? 'auto-start-reverse' : 'auto'}" markerWidth="${n6(size * sc)}" markerHeight="${n6(size * sc)}" viewBox="${-MARKER_REACH} ${-MARKER_REACH} ${size} ${size}" refX="0" refY="0" style="overflow:visible">${tf ? `<g${tf}>${shapes}</g>` : shapes}</marker>`);
          a.push(`marker-${at}="url(#${mid})"`);
        }
        if (s.lineCap !== 'butt') a.push(`stroke-linecap="${s.lineCap}"`);
        if (s.lineJoin !== 'miter') a.push(`stroke-linejoin="${s.lineJoin}"`);
        if (s.miterLimit !== 4) a.push(`stroke-miterlimit="${n6(s.miterLimit)}"`);
        if (s.dash.length) a.push(`stroke-dasharray="${s.dash.map(n6).join(' ')}"`);
        if (s.paintOrder && s.paintOrder !== 'normal') a.push(`paint-order="${s.paintOrder}"`);
      }
      if (forceEvenOdd || s.fillRule === 'evenodd') a.push('fill-rule="evenodd"');
    }
    if (s.opacity < 1) a.push(`opacity="${n6(s.opacity)}"`);
    const css: string[] = [];
    if (s.blendMode !== 'normal') css.push(`mix-blend-mode:${s.blendMode}`);
    if (s.blur > 0 || (s.blurY ?? 0) > 0) {
      const id = `vfb${++this.gid}`;
      this.defs.push(`<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${s.blurY !== undefined && s.blurY !== s.blur ? `${n6(s.blur)} ${n6(s.blurY)}` : n6(s.blur)}"/></filter>`);
      a.push(`filter="url(#${id})"`);
    }
    if (css.length) a.push(`style="${css.join(';')}"`);
    return a.join(' ');
  }

  /** Whether rich text's own letter colors are written (off for the copies that paint a stroke or an extra fill). */
  private runColors = true;

  /** A text as live SVG text (straight, rich or along a path), with the given attributes and paint attributes. */
  private textElement(n: TextNode, attrs: string, style: string): string {
    const tp = n.onPath ? textPathLayout(this.store, n) : null;
    if (tp && n.onPath) {
      const font = `font-family="${esc(n.fontFamily)}" font-size="${n6(n.fontSize)}" font-weight="${n.fontWeight}"${n.fontStyle === 'italic' ? ' font-style="italic"' : ''}${n.letterSpacing ? ` letter-spacing="${n6(n.letterSpacing)}"` : ''}${typeAttrs(n)}`;
      const op = n.onPath;
      if (op.effect === 'rainbow') {
        // An SVG textPath on a copy of the path in the text's own coordinates (already turned around when flipped).
        const pid = `${n.id}-path`;
        // Text that goes on round a closed outline past its seam: the path copy starts where the text does.
        const wrap = tp.endS > tp.frame.L + 1e-6;
        let pts = tp.frame.pts;
        if (wrap) {
          const f = tp.frame, i = f.cum.findIndex((c) => c > tp.startS), k = Math.max(1, i), u = (tp.startS - f.cum[k - 1]) / ((f.cum[k] - f.cum[k - 1]) || 1);
          const a = f.pts[k - 1], b = f.pts[k], p0 = { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
          pts = [p0, ...f.pts.slice(k, -1), ...f.pts.slice(0, k), p0];
        }
        if (!this.defs.some((d) => d.startsWith(`<path id="${esc(pid)}"`))) this.defs.push(`<path id="${esc(pid)}" d="M${pts.map((q) => `${n6(q.x)} ${n6(q.y)}`).join('L')}"/>`);
        const fit = op.fit && tp.glyphs.length > 1;
        const anchor = fit ? 'start' : n.align;
        const off = wrap ? (fit || n.align === 'start' ? 0 : n.align === 'end' ? 100 : 50) : fit || n.align === 'start' ? op.start : n.align === 'end' ? op.end : (op.start + op.end) / 2;
        const len = fit ? ` textLength="${n6(tp.endS - tp.startS)}" lengthAdjust="spacing"` : '';
        // Rich text: one tspan per stretch of letters sharing a style.
        const runAttrs = (cs: CharStyle) => [cs.color && this.runColors ? `fill="${esc(cs.color)}"` : '', cs.bold !== undefined ? `font-weight="${pieceWeight(n, cs)}"` : '', cs.italic !== undefined ? `font-style="${cs.italic ? 'italic' : 'normal'}"` : '', cs.under ? 'text-decoration="underline"' : ''].filter(Boolean).join(' ');
        let body = '';
        for (let k = 0; k < tp.glyphs.length;) {
          let j = k + 1;
          while (j < tp.glyphs.length && sameStyle(tp.glyphs[j].cs, tp.glyphs[k].cs)) j++;
          const a = runAttrs(tp.glyphs[k].cs), txt = esc(tp.glyphs.slice(k, j).map((g) => g.ch).join(''));
          body += a ? `<tspan ${a}>${txt}</tspan>` : txt;
          k = j;
        }
        return `<text ${attrs} xml:space="preserve" ${font}${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''} ${style}><textPath href="#${esc(pid)}" xlink:href="#${esc(pid)}" startOffset="${n6(off)}%"${len}>${op.baseline ? `<tspan dy="${n6(-op.baseline)}">${body}</tspan>` : body}</textPath></text>`;
      }
      // Skew, 3D Ribbon, Stair Step and Gravity have no SVG equivalent: each letter is placed on its own.
      const glyphs = tp.glyphs.filter((g) => g.ch.trim()).map((g) => { const a = [g.cs.color && this.runColors ? `fill="${esc(g.cs.color)}"` : '', g.cs.bold !== undefined ? `font-weight="${pieceWeight(n, g.cs)}"` : '', g.cs.italic !== undefined ? `font-style="${g.cs.italic ? 'italic' : 'normal'}"` : '', g.cs.under ? 'text-decoration="underline"' : ''].filter(Boolean).join(' '); return `<text transform="${matrixToSVG(g.m)}"${a ? ` ${a}` : ''}>${esc(g.ch)}</text>`; }).join('');
      return `<g ${attrs} xml:space="preserve" ${font} ${style}>${glyphs}</g>`;
    }
    const ts = n.inShape ? shapeTextLayout(this.store, n) : null;
    if (ts) {
      // Inside a shape: every span placed where VectorForge laid it out, so it looks the same everywhere (SVG 2's
      // shape-inside isn't drawn by browsers). data-vf-shape keeps the link for VectorForge.
      const font = `font-family="${esc(n.fontFamily)}" font-size="${n6(n.fontSize)}" font-weight="${n.fontWeight}"${n.fontStyle === 'italic' ? ' font-style="italic"' : ''}${n.letterSpacing ? ` letter-spacing="${n6(n.letterSpacing)}"` : ''}${typeAttrs(n)}`;
      const runAttrs = (cs: CharStyle) => [cs.color && this.runColors ? `fill="${esc(cs.color)}"` : '', cs.bold !== undefined ? `font-weight="${pieceWeight(n, cs)}"` : '', cs.italic !== undefined ? `font-style="${cs.italic ? 'italic' : 'normal'}"` : '', cs.under ? 'text-decoration="underline"' : ''].filter(Boolean).join(' ');
      const spans = ts.spans.map((sp) => `<tspan x="${n6(sp.x)}" y="${n6(sp.y)}">${sp.pieces.map((p) => { const a = runAttrs(p.cs); return a ? `<tspan ${a}>${esc(p.text)}</tspan>` : esc(p.text); }).join('')}</tspan>`).join('');
      return `<text ${attrs} xml:space="preserve" data-vf-shape="${esc(n.inShape!.ref)}" data-vf-padding="${n6(n.inShape!.padding)}" ${font} ${style}>${spans}</text>`;
    }
    const layout = textLayout(n);
    const ax = n.align === 'middle' ? layout.width / 2 : n.align === 'end' ? layout.width : 0;
    // Rich text: each styled piece is a tspan of its own inside its line.
    const lineBody = (l: string, i: number) => {
      if (!hasRuns(n)) return esc(l);
      return styledLines(n)[i].map((p) => {
        const a = [p.cs.color && this.runColors ? `fill="${esc(p.cs.color)}"` : '', p.cs.bold !== undefined ? `font-weight="${pieceWeight(n, p.cs)}"` : '', p.cs.italic !== undefined ? `font-style="${p.cs.italic ? 'italic' : 'normal'}"` : '', p.cs.under ? 'text-decoration="underline"' : ''].filter(Boolean).join(' ');
        return a ? `<tspan ${a}>${esc(p.text)}</tspan>` : esc(p.text);
      }).join('');
    };
    const spans = layout.lines.map((l, i) => `<tspan sodipodi:role="line" x="${n6(ax)}" y="${n6(textBaseline(n, i))}"${typeCss(n) ? ` style="${esc(typeCss(n))}"` : ''}>${lineBody(l, i)}</tspan>`).join('');
    const font = `font-family="${esc(n.fontFamily)}" font-size="${n6(n.fontSize)}" font-weight="${n.fontWeight}"${n.fontStyle === 'italic' ? ' font-style="italic"' : ''}${n.align !== 'start' ? ` text-anchor="${n.align}"` : ''}${n.letterSpacing ? ` letter-spacing="${n6(n.letterSpacing)}"` : ''}${typeAttrs(n)}`;
    return `<text ${attrs} xml:space="preserve" ${font} ${style}>${spans}</text>`;
  }

  /**
   * An object with extra strokes (Figma's): SVG gives an element one stroke, so it goes out as a group: the object with
   * its main stroke, then a stroke-only copy for each extra stroke, in order.
   */
  node(id: string, m?: Mat): string {
    const n = this.store.get(id);
    const shapeLike = n && !['layer', 'group', 'clone', 'image'].includes(n.type) && !(n.type === 'radial' && n.params.mode === 'clone');
    const vis = (l?: StrokePaint[]) => (l ?? []).filter((x) => !x.hidden && x.paint.type !== 'none');
    const exF = shapeLike ? vis(n.style.fills) : [], exS = shapeLike ? vis(n.style.strokes).filter((x) => (x.width ?? n.style.strokeWidth) > 0) : [];
    const anyFx = shapeLike && !!(n.style.fillFx?.some((f) => f.on) || n.style.strokeFx?.some((f) => f.on) || [...exF, ...exS].some((x) => x.fx?.some((f) => f.on)));
    if (!n || (!exF.length && !exS.length && !anyFx)) return this.nodeInner(id, m);
    const st = n.style, idAttr = `id="${esc(n.id)}"`;
    // The node's own style is swapped while each copy is written (synchronously, and always put back).
    const as = (style: Style, runColors = false) => { const was = this.runColors; n.style = style; this.runColors = runColors; try { return this.nodeInner(id, m).replace(idAttr, ''); } finally { n.style = st; this.runColors = was; } };
    // Rich text letters with their own color show in place of the main fill, even a None one.
    const colored = n.type === 'text' && !!n.runs?.some((r) => r.color);
    // An extra stroke's own settings (width, display, caps, corners) over the object's.
    const own = (x?: StrokePaint): Partial<Style> => (x ? { strokeWidth: x.width ?? st.strokeWidth, strokeAlign: x.align ?? st.strokeAlign, lineCap: x.cap ?? st.lineCap, lineJoin: x.join ?? st.lineJoin, miterLimit: x.miter ?? st.miterLimit } : {});
    const strokeOnly = (p: Paint, markers: boolean, x?: StrokePaint) => as({ ...st, ...own(x), fill: { type: 'none' }, fills: undefined, stroke: p, strokes: undefined, opacity: 1, paintOrder: undefined, ...(markers ? {} : { markerStart: undefined, markerMid: undefined, markerEnd: undefined }) });
    // A paint with its own effects (Appearance): its own path on the effect's outline, with its own blur.
    const geo = inkGeometry(this.store, id) ?? [];
    const tm = matrixToSVG(m ?? transformToMatrix(n.transform)), tAttr = tm ? ` transform="${tm}"` : '';
    const withFx = (style: Style, fx: PaintFx[] | undefined, runColors = false) => {
      if (!fx?.some((f) => f.on)) return as(style, runColors);
      this.cur = localBounds(this.store, id);
      const d = fxChangesGeometry(fx) ? fxGeometry(geo, fx, st.fillRule === 'evenodd' || n.type === 'boolean') : geo;
      const bl = fxBlur(fx);
      let filt = '';
      const sh = fxShadow(fx);
      const own = st.blur > 0 || (st.blurY ?? 0) > 0;
      if (bl > 0 || sh || own) {
        // Blur, then the drop shadow / outer glow (VectorCraft's) under the paint.
        const fid = `vfb${++this.gid}`;
        const blurPart = bl > 0 ? `<feGaussianBlur in="SourceGraphic" stdDeviation="${n6(bl)}" result="b"/>` : '';
        const shPart = sh ? `<feDropShadow in="${bl > 0 ? 'b' : 'SourceGraphic'}" dx="${n6(sh.dx)}" dy="${n6(sh.dy)}" stdDeviation="${n6(sh.blur / 2)}" flood-color="${sh.color}" flood-opacity="${n6(sh.alpha)}"/>` : '';
        // The object's own blur on top.
        const ownPart = own ? `<feGaussianBlur stdDeviation="${n6(st.blur)} ${n6(st.blurY ?? st.blur)}"/>` : '';
        this.defs.push(`<filter id="${fid}" x="-50%" y="-50%" width="200%" height="200%">${blurPart}${shPart}${ownPart}</filter>`);
        filt = ` filter="url(#${fid})"`;
      }
      // Text keeps its letters live unless an effect changes their shape.
      if (n.type === 'text' && !fxChangesGeometry(fx) && !textHasEffects(n)) return as({ ...style, opacity: 1, blur: 0, blurY: undefined }, runColors).replace(/^<(\w+)/, `<$1${filt}`);
      return `<path${tAttr} d="${pathToSVG(d)}" ${this.style({ ...style, opacity: 1, blur: 0, blurY: undefined }, true)}${filt}/>`;
    };
    let parts: string[];
    if (anyFx) {
      // Every fill as its own path, then every stroke (each with its effects).
      const fillSt = (p: Paint): Style => ({ ...st, fill: p, fills: undefined, stroke: { type: 'none' }, strokes: undefined, markerStart: undefined, markerMid: undefined, markerEnd: undefined, fillFx: undefined, strokeFx: undefined });
      const strokeSt = (p: Paint, markers: boolean, x?: StrokePaint): Style => ({ ...st, ...own(x), fill: { type: 'none' }, fills: undefined, stroke: p, strokes: undefined, paintOrder: undefined, fillFx: undefined, strokeFx: undefined, ...(markers ? {} : { markerStart: undefined, markerMid: undefined, markerEnd: undefined }) });
      const fills = [{ paint: st.fill, fx: st.fillFx }, ...exF].map((x, i) => ({ ...x, main: i === 0 })).filter((x) => x.paint.type !== 'none' || (x.main && colored)).map((x) => withFx(fillSt(x.paint), x.fx, x.main));
      const list = [...(st.strokeWidth > 0 ? [{ paint: st.stroke, fx: st.strokeFx, main: true, x: undefined as StrokePaint | undefined, under: strokeUnder(st.paintOrder) }] : []), ...exS.map((x) => ({ paint: x.paint, fx: x.fx, main: false, x, under: x.under ?? strokeUnder(st.paintOrder) }))].filter((x) => x.paint.type !== 'none');
      const draw = (x: (typeof list)[number]) => withFx(strokeSt(x.paint, x.main, x.x), x.fx);
      parts = [...list.filter((x) => x.under).map(draw), ...fills, ...list.filter((x) => !x.under).map(draw)];
    } else if (!exF.length) {
      // Extra strokes only: the object with its main stroke, then a stroke-only copy per extra stroke.
      const base = as({ ...st, strokes: undefined, opacity: 1 }, true);
      // Strokes set under the fill go below the object, the others above it.
      const under = exS.filter((x) => x.under ?? strokeUnder(st.paintOrder)), over = exS.filter((x) => !(x.under ?? strokeUnder(st.paintOrder)));
      parts = [...under.map((x) => strokeOnly(x.paint, false, x)), base, ...over.map((x) => strokeOnly(x.paint, false, x))];
    } else {
      // Extra fills: every fill as a fill-only copy, then every stroke as a stroke-only copy.
      const fillOnly = (p: Paint, main = false) => as({ ...st, fill: p, fills: undefined, stroke: { type: 'none' }, strokes: undefined, opacity: 1, markerStart: undefined, markerMid: undefined, markerEnd: undefined }, main);
      const fills = [fillOnly(st.fill, true), ...exF.map((x) => fillOnly(x.paint))];
      const strokes = [...(st.stroke.type !== 'none' && st.strokeWidth > 0 ? [strokeOnly(st.stroke, true)] : []), ...exS.map((x) => strokeOnly(x.paint, false))];
      parts = strokeUnder(st.paintOrder) ? [...strokes, ...fills] : [...fills, ...strokes];
    }
    return `<g ${idAttr}${this.opts.inkscape !== false ? ` inkscape:label="${esc(n.name)}"` : ''}${st.opacity < 1 ? ` opacity="${n6(st.opacity)}"` : ''} data-vf-paints="${exF.length + 1},${exS.length + 1}">${parts.join('')}</g>`;
  }

  private nodeInner(id: string, m?: Mat): string {
    this.cur = localBounds(this.store, id);
    const n = this.store.get(id);
    if (!n) return '';
    const tm = matrixToSVG(m ?? transformToMatrix(n.transform));
    const t = tm ? ` transform="${tm}"` : '';
    const common = `id="${esc(n.id)}"${this.opts.inkscape !== false ? ` inkscape:label="${esc(n.name)}"` : ''}${n.visible ? '' : ' display="none"'}${n.locked && this.opts.inkscape !== false ? ' sodipodi:insensitive="true"' : ''}`;
    // Inside / outside strokes: the fill, then the stroke twice as wide, clipped to the shape (inside) or masked off it.
    const al = n.style.strokeAlign;
    // Text: the same, with live text. Its letters clip (or mask) the doubled stroke.
    if (n.type === 'text' && !textHasEffects(n) && al && al !== 'center' && n.style.stroke.type !== 'none' && n.style.strokeWidth > 0 && !n.style.widthProfile?.length) {
      const cid = `vfsa${++this.gid}`;
      // A <clipPath> can't hold groups (letters placed one by one on a path): those clip by their traced outline.
      const letters = n.onPath && n.onPath.effect !== 'rainbow' ? `<path d="${pathToSVG(inkGeometry(this.store, id) ?? [])}" fill="#000"/>` : this.textElement(n, '', 'fill="#000"');
      this.defs.push(al === 'inside' ? `<clipPath id="${cid}" clipPathUnits="userSpaceOnUse">${letters}</clipPath>`
        : `<mask id="${cid}" maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000"><rect x="-100000" y="-100000" width="200000" height="200000" fill="#fff"/>${letters}</mask>`);
      const none = { markerStart: undefined, markerMid: undefined, markerEnd: undefined, opacity: 1 };
      const parts = [this.textElement(n, '', this.style({ ...n.style, ...none, stroke: { type: 'none' } }, true))];
      const was = this.runColors;
      this.runColors = false;
      const line = this.textElement(n, `${al === 'inside' ? 'clip-path' : 'mask'}="url(#${cid})"`, this.style({ ...n.style, ...none, fill: { type: 'none' }, strokeWidth: n.style.strokeWidth * 2, blur: 0, blurY: undefined, paintOrder: undefined }, true));
      this.runColors = was;
      if (strokeUnder(n.style.paintOrder)) parts.unshift(line); else parts.push(line);
      return `<g ${common}${t}${n.style.opacity < 1 ? ` opacity="${n6(n.style.opacity)}"` : ''} data-vf-stroke="${al}">${parts.join('')}</g>`;
    }
    if (al && al !== 'center' && n.style.stroke.type !== 'none' && ['rect', 'ellipse', 'star', 'path', 'offset', 'boolean'].includes(n.type)) {
      const g = nodeGeometry(this.store, id) ?? [];
      if (g.length && g.every((sp) => sp.closed)) {
        const d = pathToSVG(g), cid = `vfsa${++this.gid}`;
        this.defs.push(al === 'inside' ? `<clipPath id="${cid}" clipPathUnits="userSpaceOnUse"><path d="${d}"/></clipPath>`
          : `<mask id="${cid}" maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000"><rect x="-100000" y="-100000" width="200000" height="200000" fill="#fff"/><path d="${d}" fill="#000"/></mask>`);
        const fillOnly = this.style({ ...n.style, stroke: { type: 'none' }, opacity: 1, markerStart: undefined, markerMid: undefined, markerEnd: undefined }, true);
        const strokeOnly = this.style({ ...n.style, fill: { type: 'none' }, strokeWidth: n.style.strokeWidth * 2, opacity: 1, blur: 0 }, true);
        return `<g ${common}${t}${n.style.opacity < 1 ? ` opacity="${n6(n.style.opacity)}"` : ''} data-vf-stroke="${al}"><path d="${d}" ${fillOnly}/><path d="${d}" ${strokeOnly} ${al === 'inside' ? 'clip-path' : 'mask'}="url(#${cid})"/></g>`;
      }
    }
    // Variable width (Width tool): the fill, then the stroke's outline filled with the stroke's paint (SVG has no
    // variable-width strokes); the profile rides along for VectorForge.
    if (n.style.widthProfile?.length && n.style.stroke.type !== 'none' && n.style.strokeWidth > 0 && ['rect', 'ellipse', 'star', 'path', 'offset', 'boolean', 'text'].includes(n.type)) {
      const g = inkGeometry(this.store, id) ?? [];
      const out = widthOutline(g, n.style.strokeWidth, n.style.widthProfile, 0.1);
      const od = out.map((r) => `M${r.map((q) => `${n6(q.x)} ${n6(q.y)}`).join('L')}Z`).join('');
      const fillOnly = this.style({ ...n.style, stroke: { type: 'none' }, opacity: 1 }, true);
      const band = this.style({ ...n.style, fill: n.style.stroke, stroke: { type: 'none' }, opacity: 1, blur: 0 }, true, true);
      const face = n.type === 'text' && !textHasEffects(n) ? this.textElement(n, '', fillOnly) : `<path d="${pathToSVG(g)}" ${fillOnly}/>`;
      const parts = [face, `<path d="${od}" ${band}/>`];
      if (strokeUnder(n.style.paintOrder)) parts.reverse();
      return `<g ${common}${t}${n.style.opacity < 1 ? ` opacity="${n6(n.style.opacity)}"` : ''} data-vf-width="${esc(JSON.stringify(n.style.widthProfile))}">${parts.join('')}</g>`;
    }
    // Path effects: the result, as a plain path.
    if (n.effects?.some((e) => e.on) && (n.type === 'rect' || n.type === 'ellipse' || n.type === 'star' || n.type === 'path' || n.type === 'offset' || n.type === 'boolean')) return `<path ${common}${t} data-vf-effects="${n.effects.filter((e) => e.on).map((e) => e.kind).join(' ')}" d="${pathToSVG(nodeGeometry(this.store, id) ?? [])}" ${this.style(n.style, true)}/>`;
    switch (n.type) {
      case 'layer': case 'group': {
        // A metaball group: its blended outline as one path, painted like its bottom shape.
        if (metaballOf(n)) return `<path ${common}${t} data-vf-effects="${n.effects!.filter((e) => e.on).map((e) => e.kind).join(' ')}" d="${pathToSVG(nodeGeometry(this.store, id) ?? [])}" ${this.style(metaballStyle(this.store, id), true)}/>`;
        const mode = n.type === 'layer' && this.opts.inkscape !== false ? ' inkscape:groupmode="layer"' : '';
        if (n.type === 'group' && n.clip && n.children.length > 1) {
          // Clip / mask: the last child goes into <clipPath>/<mask> (in the group's own space), the rest stays in the group.
          const cid = `vf${n.clip}${++this.gid}`, src = n.children[n.children.length - 1];
          this.defs.push(n.clip === 'clip' ? `<clipPath id="${cid}" clipPathUnits="userSpaceOnUse">${this.node(src)}</clipPath>` : `<mask id="${cid}" maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000">${this.node(src)}</mask>`);
          // The group's blur goes on its art inside the clip (filter, then clip), as the canvas draws it.
          const blurred = n.style.blur > 0 || (n.style.blurY ?? 0) > 0;
          const outer = this.style(blurred ? { ...n.style, blur: 0, blurY: undefined } : n.style, false);
          const art = n.children.slice(0, -1).map((c) => this.node(c)).join('');
          const inner = blurred ? `<g ${this.style({ ...n.style, opacity: 1, blendMode: 'normal' }, false)}>${art}</g>` : art;
          return `<g ${common}${t} ${outer}><g ${n.clip === 'clip' ? 'clip-path' : 'mask'}="url(#${cid})">${inner}</g></g>`;
        }
        // Intertwine: the members, then a copy of each over the others in the areas it passes over them (ids only once).
        const raised = isIntertwine(n) ? raisedCopies(this.store, n).map((r) => {
          const cid = `vfweave${++this.gid}`;
          this.defs.push(`<clipPath id="${cid}" clipPathUnits="userSpaceOnUse"><path clip-rule="evenodd" d="${ringsToD(r.rings, n6)}"/></clipPath>`);
          return `<g clip-path="url(#${cid})">${this.node(r.id).replace(/ id="[^"]*"/g, '')}</g>`;
        }).join('') : '';
        const lib = n.type === 'group' && n.libLink ? ` data-vf-lib="${esc(`${n.libLink.item}|${n.libLink.ver}|${n.libLink.name ?? ''}`)}"` : '';
        return `<g ${common}${mode}${t}${lib}${isIntertwine(n) ? ' data-vf-intertwine="1"' : ''} ${this.style(n.style, false)}>${n.children.map((c) => this.node(c)).join('')}${raised}</g>`;
      }
      case 'rect': {
        const [a, b, c, d] = n.radius;
        if (a === b && b === c && c === d && (!a || [0, 1, 2, 3].every((i) => rectCorner(n, i) === 'round'))) return `<rect ${common}${t} width="${n6(n.w)}" height="${n6(n.h)}"${a ? ` rx="${n6(a)}"` : ''} ${this.style(n.style, true)}/>`;
        return `<path ${common}${t} d="${pathToSVG(nodeGeometry(this.store, id)!)}" ${this.style(n.style, true)}/>`;
      }
      case 'ellipse':
        if (n.start !== undefined && n.end !== undefined) {
          // Inkscape keeps arcs editable through sodipodi:arc attributes.
          const ink = this.opts.inkscape !== false ? ` sodipodi:type="arc" sodipodi:cx="${n6(n.w / 2)}" sodipodi:cy="${n6(n.h / 2)}" sodipodi:rx="${n6(n.w / 2)}" sodipodi:ry="${n6(n.h / 2)}" sodipodi:start="${n6((n.start * Math.PI) / 180)}" sodipodi:end="${n6((n.end * Math.PI) / 180)}" sodipodi:arc-type="${n.arc ?? 'slice'}"${(n.arc ?? 'slice') === 'arc' ? ' sodipodi:open="true"' : ''}` : '';
          return `<path ${common}${t}${ink} d="${pathToSVG(nodeGeometry(this.store, id) ?? [])}" ${this.style(n.style, true)}/>`;
        }
        return `<ellipse ${common}${t} cx="${n6(n.w / 2)}" cy="${n6(n.h / 2)}" rx="${n6(n.w / 2)}" ry="${n6(n.h / 2)}" ${this.style(n.style, true)}/>`;
      case 'path': case 'star':
        return `<path ${common}${t}${n.type === 'star' ? ` data-vf-star="${n.points},${n.star ? 1 : 0}"` : ''} d="${pathToSVG(nodeGeometry(this.store, id) ?? [])}" ${this.style(n.style, true)}/>`;
      case 'offset':
        return `<path ${common}${t} data-vf-offset="${n6(n.distance)}"${n.source ? ` data-vf-offset-source="${esc(n.source)}"` : ''} d="${pathToSVG(nodeGeometry(this.store, id) ?? [])}" ${this.style(n.style, true, true)}/>`;
      case 'boolean':
        return `<path ${common}${t} data-vf-boolean="${n.op}" d="${pathToSVG(nodeGeometry(this.store, id) ?? [])}" ${this.style(n.style, true, true)}/>`;
      case 'radial': {
        if (n.params.mode === 'wedge') return `<path ${common}${t} data-vf-radial="wedge" d="${pathToSVG(nodeGeometry(this.store, id) ?? [])}" ${this.style(n.style, true)}/>`;
        const inst = radialInstances(this.store, n).map((im) => `<g transform="${matrixToSVG(im) || 'translate(0,0)'}">${n.children.map((c) => this.node(c)).join('')}</g>`).join('');
        return `<g ${common}${t} data-vf-radial="clone" ${this.style(n.style, false)}>${inst}</g>`;
      }
      case 'clone': {
        const o = this.store.get(n.ref);
        if (!o) return '';
        // A whole document: Inkscape's <use> (its transform = the clone's, minus the original's). Exporting a selection:
        // the original's content inline, since it may not be in the file.
        const local = m ?? transformToMatrix(n.transform);
        // Properties the clone keeps for itself (cloneown.ts): a <use> can't override its original's own values, so
        // the original's content is written inline with them (ids made unique: the original is in the file too).
        if (n.own?.length) {
          const inner = withCloneStyles(this.store, n, () => this.node(n.ref, [1, 0, 0, 1, 0, 0]));
          const body = this.opts.ids?.length ? inner : inner.replace(/ id="([^"]*)"/g, (_, x: string) => ` id="${x}-${esc(n.id)}"`);
          return `<g ${common}${t} ${this.style(wrapperStyle(n), false)}>${body}</g>`;
        }
        if (!this.opts.ids?.length) return `<use ${common} xlink:href="#${esc(n.ref)}" transform="${matrixToSVG(multiply(local, invert(transformToMatrix(o.transform)))) || 'translate(0,0)'}" ${this.style(n.style, false)}/>`;
        return `<g ${common}${t} ${this.style(n.style, false)}>${this.node(n.ref, [1, 0, 0, 1, 0, 0])}</g>`;
      }
      case 'image': {
        const src = this.store.doc.assets[n.asset] ?? '';
        return `<image ${common}${t} width="${n6(n.w)}" height="${n6(n.h)}" preserveAspectRatio="none" href="${esc(src)}"${n.smoothing ? '' : ' style="image-rendering:pixelated"'} ${this.style(n.style, false)}/>`;
      }
      case 'text': {
        // Warped text (live effects) leaves as its outlines; the words stay in the title for searching.
        if (textHasEffects(n)) return `<path ${common}${t} aria-label="${esc(n.text)}" d="${pathToSVG(nodeGeometry(this.store, id) ?? [])}" ${this.style(n.style, true)}/>`;
        const st = n.style;
        // SVG puts no markers on text: they go on an unpainted copy of the letters' outline.
        if (st.stroke.type !== 'none' && (st.markerStart || st.markerMid || st.markerEnd)) {
          const marks = this.style({ ...st, fill: { type: 'none' }, dash: [], opacity: 1, blur: 0, blurY: undefined, blendMode: 'normal', paintOrder: undefined }, true).replace(/ stroke="[^"]*"/, ' stroke="none"');
          return `<g ${common}${t}${st.opacity < 1 ? ` opacity="${n6(st.opacity)}"` : ''}>${this.textElement(n, '', this.style({ ...st, opacity: 1, markerStart: undefined, markerMid: undefined, markerEnd: undefined }, true))}<path d="${pathToSVG(inkGeometry(this.store, id) ?? [])}" ${marks}/></g>`;
        }
        return this.textElement(n, `${common}${t}`, this.style(st, true));
      }
    }
  }
}

export function exportSVG(store: Store, opts: SvgExportOptions = {}): string {
  const w = new Writer(store, opts);
  const d = store.doc;
  let view: Rect = { x: 0, y: 0, w: d.width, h: d.height };
  let body = '';
  if (opts.ids?.length) {
    const b = opts.bounds ?? selectionBounds(store, opts.ids);
    if (opts.bounds) view = { ...opts.bounds };
    else if (b) view = { x: Math.floor(b.x), y: Math.floor(b.y), w: Math.ceil(b.x + b.w) - Math.floor(b.x), h: Math.ceil(b.y + b.h) - Math.floor(b.y) };
    body = opts.ids.map((id) => w.node(id, store.worldMatrix(id))).join('');
    body = `<g transform="${matrixToSVG(translate(-view.x, -view.y)) || 'translate(0,0)'}">${body}</g>`;
    view = { ...view, x: 0, y: 0 };
  } else {
    body = d.root.map((id) => w.node(id)).join('');
    // No artboards (all deleted): the page is the drawing's own box.
    if (d.noPage) {
      const b = selectionBounds(store, d.root.flatMap((id) => { const n = store.get(id); return n?.type === 'layer' ? n.children : [id]; }));
      if (b && b.w > 0 && b.h > 0) {
        view = { x: Math.floor(b.x), y: Math.floor(b.y), w: Math.ceil(b.x + b.w) - Math.floor(b.x), h: Math.ceil(b.y + b.h) - Math.floor(b.y) };
        body = `<g transform="${matrixToSVG(translate(-view.x, -view.y)) || 'translate(0,0)'}">${body}</g>`;
        view = { ...view, x: 0, y: 0 };
      }
    }
  }
  const bg = !opts.ids?.length && d.background.alpha > 0 ? `<rect id="vf-background" width="100%" height="100%" fill="${d.background.color}"${d.background.alpha < 1 ? ` fill-opacity="${n6(d.background.alpha)}"` : ''}/>` : '';
  const nv = opts.inkscape === false ? '' : `<sodipodi:namedview id="namedview1" pagecolor="${d.background.color}" inkscape:pageopacity="${n6(d.background.alpha)}" inkscape:document-units="px">${opts.ids?.length ? '' : d.guides.map((g) => `<sodipodi:guide position="${g.axis === 'x' ? `${n6(g.pos)},0` : `0,${n6(d.height - g.pos)}`}" orientation="${g.axis === 'x' ? '1,0' : '0,1'}"/>`).join('')}</sodipodi:namedview>`;
  const meta = opts.embedProject ? `<metadata id="vectorforge-project">${esc(JSON.stringify(d))}</metadata>` : '';
  const head = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" width="${n6(view.w)}" height="${n6(view.h)}" viewBox="0 0 ${n6(view.w)} ${n6(view.h)}">`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n${head}${nv}${meta}${w.defs.length ? `<defs>${w.defs.join('')}</defs>` : ''}${bg}${body}</svg>\n`;
}

/** Inline SVG for a single node's world geometry (clipboard / Motion bridge). */
export function nodeToSVGFragment(store: Store, id: string): string {
  return exportSVG(store, { ids: [id], inkscape: false });
}


/** An OffscreenCanvas as a PNG data URL (synchronously: drawn again into a page canvas). */
function canvasToDataUrl(c: OffscreenCanvas, W: number, H: number): string | null {
  if (typeof document === 'undefined') return null;
  const d = document.createElement('canvas'); d.width = W; d.height = H;
  d.getContext('2d')?.drawImage(c, 0, 0);
  return d.toDataURL('image/png');
}
void gradxPixels;

/** A text's type settings: kept exactly for VectorForge (data-vf-type). */
function typeAttrs(n: TextNode): string {
  const o: Partial<TextNode> = {};
  for (const k of ['ot', 'axes', 'caps', 'kerning', 'wordSpacing'] as const) if (n[k] !== undefined) (o as Record<string, unknown>)[k] = n[k];
  return Object.keys(o).length ? ` data-vf-type="${esc(JSON.stringify(o))}"` : '';
}
