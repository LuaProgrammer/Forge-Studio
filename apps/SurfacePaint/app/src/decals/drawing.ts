// Drawings from and for the other apps of the suite (packages/drawing). A VectorForge file or copied objects come in as
// a vector decal: an SVG that still carries the objects, so copying the decal gives them back. A single plain text
// becomes a text decal you can type in. Copying a decal puts it on the clipboard the same way.
import { bundleToDocument, embedBundle, extractBundle, keepChanges, recolorBundle, stripBundle, type NodeBundle } from '@forge/drawing/exchange';
import { textLayout } from '@forge/drawing/geometry/compute';
import { exportSVG } from '@forge/drawing/io/svg-export';
import { createNode, defaultStyle, solid } from '@forge/drawing/model/factory';
import { Store } from '@forge/drawing/model/store';
import { captureNodes } from '@forge/drawing/placement';
import { paintColor } from '@forge/drawing/renderer/paint';
import type { PaintFx } from '@forge/drawing/paint/paintfx';
import type { TextNode, VDocument, VNode } from '@forge/drawing/model/types';
import { SYSTEM_UI, cssFamily } from '../core/fonts';
import { recolorSvg } from './svgdecal';
import { defaultText, type Decal, type TextStyle } from './decals';

export const DRAWING_ACCEPT = '.svg,image/svg+xml,.vforge';
export const isDrawingFile = (f: File) => /\.(svg|vforge)$/i.test(f.name) || f.type === 'image/svg+xml';

/** A VectorForge document as an SVG that carries its objects. */
export function documentToSvg(doc: VDocument): string {
  if (doc?.format !== 'vectorforge' || !doc.nodes || !Array.isArray(doc.root)) throw new Error('not a VectorForge drawing');
  doc.assets ??= {}; doc.guides ??= [];
  const s = new Store(doc, true);
  const ids = doc.root.map((id) => doc.nodes[id]).filter((n) => n?.visible).flatMap((n) => (n.type === 'layer' ? n.children : [n.id])).filter((id) => doc.nodes[id]?.visible);
  if (!ids.length) throw new Error('the drawing has nothing visible in it');
  return embedBundle(exportSVG(s, { ids, inkscape: false }), captureNodes(s, ids));
}
/** A dropped or picked drawing as SVG text. */
export async function drawingSvg(f: File): Promise<string> {
  const text = await f.text();
  return /\.vforge$/i.test(f.name) ? documentToSvg(JSON.parse(text)) : text;
}
/** The same for places that only want the shapes (a graph's SVG node). */
export const drawingShapes = async (f: File) => stripBundle(await drawingSvg(f));

// ---------------------------------------------------------------- text
const EM = 96;
const family = (css: string) => (css.split(',')[0] || '').trim().replace(/^['"]|['"]$/g, '') || SYSTEM_UI;
/** A text decal as a text object. */
function textNode(st: TextStyle): TextNode {
  const n = createNode({ type: 'text', name: (st.text.split('\n')[0] || 'Text').slice(0, 24), text: st.text, fontSize: EM, fontFamily: cssFamily(st.font, "'"), fontWeight: st.bold ? 700 : 400, fontStyle: st.italic ? 'italic' : 'normal',
    align: st.align === 'left' ? 'start' : st.align === 'right' ? 'end' : 'middle', lineHeight: st.lineHeight, letterSpacing: st.spacing * EM * 0.1, ...(st.runs?.length ? { runs: st.runs.map((r) => ({ ...r })) } : {}) });
  const ol = Math.max(0, st.outline) * EM * 0.24, style = defaultStyle({ fill: solid(st.color), ...(ol ? { stroke: solid(st.outlineColor), strokeWidth: ol, lineJoin: 'round', paintOrder: 'stroke' } : {}) });
  if (st.grad?.on) {
    const b = textLayout(n), a = st.grad.angle * Math.PI / 180, r = Math.hypot(b.width, b.height) / 2, cx = b.width / 2, cy = b.height / 2;
    style.fill = { type: 'linear', x1: cx - Math.sin(a) * r, y1: cy - Math.cos(a) * r, x2: cx + Math.sin(a) * r, y2: cy + Math.cos(a) * r, stops: [{ offset: 0, color: st.grad.from, alpha: 1 }, { offset: 1, color: st.grad.to, alpha: 1 }] };
  }
  const fx: PaintFx[] = [];
  if (st.glow?.on) fx.push({ id: 'sp-glow', kind: 'glow', on: true, radius: st.glow.size * EM * 0.7, color: st.glow.color, alpha: Math.min(1, st.glow.strength) });
  if (st.shadow?.on) { const s = st.shadow, a = s.angle * Math.PI / 180, d = s.dist * EM * 0.25; fx.push({ id: 'sp-shadow', kind: 'shadow', on: true, dx: Math.cos(a) * d, dy: Math.sin(a) * d, radius: s.blur * EM * 0.5, color: s.color, alpha: s.opacity }); }
  if (fx.length) { if (ol) style.strokeFx = fx; else style.fillFx = fx; }
  n.style = style;
  n.data = { surfacepaint: { text: JSON.parse(JSON.stringify(st)), node: JSON.parse(JSON.stringify(n)) } };
  return n;
}
/** A text object as a text decal's style. */
function textStyle(n: TextNode): TextStyle {
  const st = defaultText(), s = n.style, F = n.fontSize, f = s.fill, fx = [...(s.fillFx ?? []), ...(s.strokeFx ?? [])].filter((x) => x.on);
  Object.assign(st, { text: n.text, font: family(n.fontFamily), bold: n.fontWeight >= 600, italic: n.fontStyle === 'italic', color: paintColor(f).slice(0, 7), lineHeight: n.lineHeight, spacing: (n.letterSpacing / F) * 10, align: n.align === 'start' ? 'left' : n.align === 'end' ? 'right' : 'center' });
  if (n.runs?.length) st.runs = n.runs.map((r) => ({ ...r }));
  if (s.stroke.type !== 'none' && s.strokeWidth > 0) { st.outline = s.strokeWidth / F / 0.24; st.outlineColor = paintColor(s.stroke).slice(0, 7); }
  if (f.type === 'linear' && f.stops.length > 1) st.grad = { on: true, from: f.stops[0].color.slice(0, 7), to: f.stops[f.stops.length - 1].color.slice(0, 7), angle: Math.atan2(f.x2 - f.x1, f.y2 - f.y1) * 180 / Math.PI };
  const glow = fx.find((x) => x.kind === 'glow'), sh = fx.find((x) => x.kind === 'shadow');
  if (glow) st.glow = { on: true, color: glow.color ?? '#ffffff', size: (glow.radius ?? 0) / F / 0.7, strength: glow.alpha ?? 1 };
  if (sh) st.shadow = { on: true, color: sh.color ?? '#000000', dist: Math.hypot(sh.dx ?? 0, sh.dy ?? 0) / F / 0.25, angle: Math.atan2(sh.dy ?? 0, sh.dx ?? 0) * 180 / Math.PI, blur: (sh.radius ?? 0) / F / 0.5, opacity: sh.alpha ?? 1 };
  return st;
}
/** The one plain text a drawing is, as a text decal's style; null when it is anything else (it stays a drawing). */
export function drawingText(svg: string): TextStyle | null {
  const b = extractBundle(svg), n = b?.nodes[0] as VNode | undefined;
  if (!b || b.nodes.length !== 1 || n?.type !== 'text') return null;
  const s = n.style, kept = n.data?.surfacepaint as { text: TextStyle; node: TextNode } | undefined;
  const plain = !n.onPath && !n.inShape && !n.boxWidth && !n.effects?.some((e) => e.on) && !s.fills?.length && !s.strokes?.length && s.opacity === 1 && !s.blur && !s.widthProfile?.length
    && (s.fill.type === 'solid' || (s.fill.type === 'linear' && !s.fill.kind && s.fill.stops.length === 2)) && (s.stroke.type === 'none' || s.stroke.type === 'solid')
    && [...(s.fillFx ?? []), ...(s.strokeFx ?? [])].every((x) => !x.on || x.kind === 'glow' || x.kind === 'shadow');
  if (!plain) return null;
  const now = textStyle(n);
  return kept ? keepChanges(kept.text, textStyle(kept.node), now) : now;
}

// ---------------------------------------------------------------- out
function asSvg(nodes: VNode[], assets: Record<string, string> = {}): string {
  const b: NodeBundle = { nodes, roots: nodes.map((n) => ({ id: n.id, world: [1, 0, 0, 1, 0, 0] })), assets }, doc = bundleToDocument(b);
  return embedBundle(exportSVG(new Store(doc, true), { ids: doc.root, inkscape: false }), b);
}
/** A decal as an SVG that carries its objects: VectorForge and MotionForge paste it as their own. */
export async function decalToSvg(d: Decal): Promise<{ svg: string; note?: string }> {
  if (d.src.kind === 'text') { const st = d.src.text || defaultText(); return { svg: asSvg([textNode(st)]), note: Math.abs(st.arc) > 1 ? 'the bend stays here' : undefined }; }
  if (d.src.svg) {
    const { text, colors } = d.src.svg, b = extractBundle(text), svg = recolorSvg(d.src.svg);
    return { svg: b ? embedBundle(stripBundle(svg), recolorBundle(b, colors)) : svg };
  }
  if (!d.src.url) throw new Error('this decal has no picture yet');
  const blob = await (await fetch(d.src.url)).blob(), bmp = await createImageBitmap(blob), { width: w, height: h } = bmp; bmp.close();
  const data = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result as string); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
  const n = createNode({ type: 'image', name: d.name, w, h, asset: 'picture' });
  return { svg: asSvg([n], { picture: data }) };
}
