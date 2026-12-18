// MotionForge layers as a suite drawing (VectorForge's objects), the way they look at one moment: for the clipboard, for
// .vforge files and for SVGs. The other way round is vforge-convert.ts. Each object carries its layer (keyframes,
// effects, everything) in `data.motionforge`, so a drawing that comes back is the animated layer again, with only what
// was changed in between. A layer that came from VectorForge gives its own object back the same way (`L.vforge`).
import { rgba2hex } from '@forge/motion/core/color';
import { toVF } from '@forge/motion/core/geometry/corners';
import { flatten, trimPolys } from '@forge/motion/core/geometry/path';
import { evalLayer } from '@forge/motion/core/model/interp';
import { extras, isTrimmed, paintProp, strokesOf, widthProp, type PaintKind } from '@forge/motion/core/model/paints';
import { Assets, P } from '@forge/motion/core/model/project';
import { alive } from '@forge/motion/core/groups';
import { cx, deep, mkCanvas } from '@forge/motion/core/util';
import { arcSweep, cornerRadius, cornerCount, gradPoints, layerShape, parentWorld, shapeNodes, srcBounds, textLayout } from '@forge/motion/render/geometry';
import { imageAdjust, imageBounds, imageCrop } from '@forge/motion/render/image';
import { warpOn } from '@forge/motion/render/warp';
import { bundleToDocument, keepChanges, same, type NodeBundle } from '@forge/drawing/exchange';
import { textBaseline } from '@forge/drawing/geometry/compute';
import { MARKERS, type MarkerKind } from '@forge/drawing/geometry/markers';
import { matrixToTransform, multiply, transformToMatrix } from '@forge/drawing/math/matrix';
import { containerStyle, createDocument, createNode, defaultStyle } from '@forge/drawing/model/factory';
import type { Paint, PathData, Style, VDocument, VNode } from '@forge/drawing/model/types';
import type { PaintFx } from '@forge/drawing/paint/paintfx';
import { baselineDrop } from './baseline';
import { convertVforge } from './vforge-convert';

export interface DrawingOut { bundle: NodeBundle; notes: string[] }
/** `home`: the group a mask really is in (null: none), when that is not where it was sent. */
interface Kept { layer: any; node: any; home?: string | null }

const round = (v: number) => Math.round(v * 1000) / 1000;
const DEG = Math.PI / 180;

export function layersToDrawing(all: any[], t: number): DrawingOut {
  const notes = new Set<string>(), nodes: VNode[] = [], assets: Record<string, string> = {};
  const byId = new Map<string, any>([...P.layers, ...all].map((l) => [l.id, l])), inSet = new Set(all.map((l) => l.id));
  const addAsset = (id: string) => { const d = Assets[id]?.data; if (d) assets[id] = d; return !!d; };

  /* ---------- paints ---------- */
  const solid = (c: number[]) => ({ color: rgba2hex(c), alpha: round(c[3] ?? 1) });
  /** `off`: where the layer's origin sits in the object's own space. */
  function paintOf(p: any, b: any, off: number[]): Paint {
    if (!p || p.type === 'none') return { type: 'none' };
    if (p.type === 'solid') return { type: 'solid', ...solid(p.color) };
    if (p.type === 'vf') {
      const vf: any = deep(p.vf);
      if (vf.type === 'linear') {
        for (const g of [vf, ...(vf.layers ?? [])]) { g.x1 += off[0]; g.x2 += off[0]; g.y1 += off[1]; g.y2 += off[1]; }
        for (const q of vf.pts ?? []) { q.x += off[0]; q.y += off[1]; }
      }
      if (vf.type === 'image') addAsset(vf.asset);
      return vf;
    }
    const stops = [...p.stops].sort((x, y) => x[0] - y[0]).map((s) => ({ offset: s[0], ...solid(s[1]) }));
    const smooth = p.smooth ? { smooth: p.smooth } : {};
    const { p0, p1 } = gradPoints(p, b), x = p0[0] + off[0], y = p0[1] + off[1], dx = p1[0] - p0[0], dy = p1[1] - p0[1];
    if (p.type === 'radial') { const f = p.f || [0, 0]; return { type: 'radial', cx: round(x), cy: round(y), r: round(Math.hypot(dx, dy)), fx: round(x + f[0]), fy: round(y + f[1]), stops, ...smooth }; }
    // MotionForge's diamond reaches its edges at the handle, VectorForge's its points: an eighth of a turn, √2 longer.
    const [ex, ey] = p.type === 'diamond' ? [dx - dy, dx + dy] : [dx, dy];
    return { type: 'linear', x1: round(x), y1: round(y), x2: round(x + ex), y2: round(y + ey), stops, ...smooth, ...(p.type === 'angular' ? { kind: 'conic' as const } : p.type === 'diamond' ? { kind: 'diamond' as const } : {}) };
  }

  function styleOf(L: any, ev: any, off: number[], open = false): Style {
    const b = srcBounds(L, ev), st = defaultStyle({
      fill: paintOf(ev.fill, b, off), stroke: paintOf(ev.stroke, b, off), strokeWidth: round(ev.strokeWidth ?? 0),
      lineCap: L.cap || 'round', lineJoin: L.join || 'round', miterLimit: L.miter || 4, dash: [...(L.dash || [])],
      fillRule: L.fillRule === 'evenodd' ? 'evenodd' : 'nonzero', ...look(L, ev),
    });
    // MotionForge leaves open lines unfilled.
    if (open) st.fill = { type: 'none' };
    if (L.strokeAlign && L.strokeAlign !== 'center') st.strokeAlign = L.strokeAlign;
    if (L.strokeOver === false) st.paintOrder = 'stroke';
    if (L.fillFx?.length) st.fillFx = deep(L.fillFx);
    if (L.strokeFx?.length) st.strokeFx = deep(L.strokeFx);
    const more = (kind: PaintKind) => extras(L, kind).map((x) => ({
      paint: paintOf(ev[paintProp(kind, x.id)], b, off), ...(x.hidden ? { hidden: true } : {}), ...(x.fx?.length ? { fx: deep(x.fx) } : {}),
      ...(kind === 'stroke' ? { width: round(ev[widthProp(x.id)]), ...(x.align ? { align: x.align } : {}), ...(x.cap ? { cap: x.cap as CanvasLineCap } : {}), ...(x.join ? { join: x.join as CanvasLineJoin } : {}), ...(x.miter ? { miter: x.miter } : {}), ...(x.under !== undefined ? { under: x.under } : {}) } : {}),
    }));
    if (L.fills?.length && !open) st.fills = more('fill');
    if (L.strokes?.length) st.strokes = more('stroke');
    // Glow and shadow: VectorForge has them on one paint, so they go on the lowest one drawn.
    const add: PaintFx[] = [];
    if (L.fx?.glow) add.push({ id: 'mf-glow', kind: 'glow', on: true, radius: round(ev.glowSize), color: rgba2hex(ev.glowColor), alpha: Math.min(1, round(ev.glowColor[3] * ev.glowStrength / 100)) });
    if (L.fx?.shadow) add.push({ id: 'mf-shadow', kind: 'shadow', on: true, dx: round(ev.shOffset[0]), dy: round(ev.shOffset[1]), radius: round(ev.shBlur), color: rgba2hex(ev.shColor), alpha: round(ev.shColor[3]) });
    if (add.length) { if (st.fill.type !== 'none') st.fillFx = [...(st.fillFx ?? []), ...add]; else st.strokeFx = [...(st.strokeFx ?? []), ...add]; }
    const marker = (k: any): MarkerKind | undefined => {
      const name = k === true ? 'triangle' : k === 'stealth' ? 'arrow' : k;
      if (!name) return undefined;
      if (MARKERS.some(([m]) => m === name)) return name;
      notes.add('Picture arrowheads were left out');
      return undefined;
    };
    const ms = marker(L.arrowStart), me = marker(L.arrowEnd);
    if (ms) st.markerStart = ms;
    if (me) st.markerEnd = me;
    if ((ms || me) && L.arrowSize) st.markerScale = L.arrowSize;
    return st;
  }
  /** Opacity, blending, blur and halftone: what any object has. */
  function look(L: any, ev: any): Partial<Style> {
    const out: Partial<Style> = { opacity: round(Math.max(0, Math.min(100, ev.opacity)) / 100), blendMode: L.blend === 'add' ? 'screen' : L.blend || 'normal' };
    if (L.blend === 'add') notes.add('Add blending shows as Screen');
    if (L.fx?.blur) { out.blur = round(ev.blurAmt / 2); if (Math.abs(ev.blurAspect - 100) > 0.01) out.blurY = round(ev.blurAmt * ev.blurAspect / 200); }
    if (L.fx?.halftone) out.halftone = { ...deep(L.halftone ?? {}), radius: round(ev.htRadius), on: true };
    const other = Object.keys(L.fx ?? {}).filter((k) => L.fx[k] && !['blur', 'halftone', ...(L.type === 'null' || L.type === 'image' ? [] : ['glow', 'shadow'])].includes(k));
    if (other.length) notes.add('Some effects only show in MotionForge');
    if (L.rep?.on) notes.add('Repeater copies only show in MotionForge');
    if (L.textAnim && L.textAnim.on !== false) notes.add('Letter animation only shows in MotionForge');
    return out;
  }

  /** The object's place: its pivot is the layer's anchor. */
  const placeOf = (ev: any, off: number[]) => {
    const px = ev.anchor[0] + off[0], py = ev.anchor[1] + off[1];
    return { x: round(ev.position[0] - px), y: round(ev.position[1] - py), rotation: round(ev.rotation), scaleX: round(ev.scale[0] / 100), scaleY: round(ev.scale[1] / 100), pivotX: round(px), pivotY: round(py) };
  };
  const common = (L: any) => ({ id: L.id as string, name: L.name as string, visible: !!L.visible && alive(L, t), locked: !!L.locked });

  /* ---------- one layer ---------- */
  function shapeNode(L: any, ev: any): VNode {
    // Objects have no start and end: the outline itself is cut, when every stroke covers the same part of it.
    const parts = strokesOf(L, ev).map((s) => s.trim), alike = parts.every((t) => JSON.stringify(t) === JSON.stringify(parts[0]));
    if (!alike) notes.add('Strokes with a start and end of their own are shown whole');
    const part = parts[0], trimmed = alike && !!part && isTrimmed(part), sourced = L.pathFx?.some((e: any) => e.on && e.source);
    const plain = !trimmed && !warpOn(L, ev) && !ev.skew && !sourced;
    const effects = L.pathFx?.length ? { effects: deep(L.pathFx) } : {};
    if (plain && L.type === 'shape') {
      const [w, h] = ev.size ?? [0, 0], radii = Array.from({ length: cornerCount(L, ev) }, (_, i) => round(cornerRadius(L, ev, i)));
      const style = L.cornerStyles ? null : (L.cornerStyle || 'round');
      const at = (off: number[]) => ({ ...common(L), transform: placeOf(ev, off), style: styleOf(L, ev, off), ...effects });
      if (L.kind === 'rect') return createNode({ type: 'rect', ...at([w / 2, h / 2]), w: round(w), h: round(h), radius: radii.map((r) => Math.min(r, w / 2, h / 2)) as [number, number, number, number], ...(L.cornerStyles ? { cornerStyles: [...L.cornerStyles] as any } : style !== 'round' ? { cornerStyle: style } : {}) });
      if (L.kind === 'ellipse') { const sweep = arcSweep(L, ev); return createNode({ type: 'ellipse', ...at([w / 2, h / 2]), w: round(w), h: round(h), ...(sweep === 360 ? {} : { start: round(ev.arcStart), end: round(ev.arcEnd), arc: L.arcType || 'slice' }) }); }
      if ((L.kind === 'star' || L.kind === 'polygon') && style && radii.every((r) => Math.abs(r - radii[0]) < 1e-3))
        return createNode({ type: 'star', ...at([0, 0]), star: L.kind === 'star', points: Math.max(3, Math.round(ev.points)), outer: round(ev.outer), inner: round(ev.inner ?? ev.outer / 2), corner: radii[0] ?? 0, ...(style !== 'round' ? { cornerStyle: style } : {}) });
    }
    let d: PathData;
    if (plain) d = toVF(L.type === 'path' ? ev.path : shapeNodes(L, ev));
    else {
      let subs = layerShape(L, ev) ?? [];
      if (trimmed) {
        if (subs.some((s: any) => s.c) && ev.fill?.type !== 'none') notes.add('A trimmed outline with a fill is shown whole');
        else subs = trimPolys(flatten(subs), part.start / 100, part.end / 100, part.offset / 360).map((pl: any) => ({ c: false, p: pl.map((q: any) => [q[0], q[1], 0, 0, 0, 0]) }));
      }
      d = toVF(subs);
    }
    const node = createNode({ type: 'path', ...common(L), transform: placeOf(ev, [0, 0]), style: styleOf(L, ev, [0, 0], !d.some((sp) => sp.closed)), d, ...(plain ? effects : {}) });
    if (ev.skew) {
      // Objects have no skew: it goes into the outline, around the anchor, before the turn.
      const k = Math.tan(ev.skew * DEG) * (ev.scale[1] / ev.scale[0] || 1), ay = ev.anchor[1];
      for (const sp of node.d) for (const a of sp.nodes) { a.x += k * (a.y - ay); a.ix += k * (a.iy - ay); a.ox += k * (a.oy - ay); }
    }
    return node;
  }
  function textNode(L: any, ev: any): VNode {
    const tl = textLayout(L, ev), drop = baselineDrop(`${L.italic ? 'italic ' : ''}${L.weight || 700} ${ev.fontSize}px ${L.font}`, ev.fontSize);
    const base = {
      ...common(L), text: String(L.text ?? ''), fontSize: round(ev.fontSize), fontFamily: L.font || 'system-ui', fontWeight: L.weight || 700, fontStyle: L.italic ? 'italic' as const : 'normal' as const,
      align: L.align === 'left' ? 'start' as const : L.align === 'right' ? 'end' as const : 'middle' as const, lineHeight: L.lineHeight || 1.2, letterSpacing: round(ev.tracking || 0),
      ...(L.runs?.length ? { runs: deep(L.runs) } : {}), ...(L.boxWidth > 0 ? { boxWidth: L.boxWidth } : {}),
    };
    const n = createNode({ type: 'text', ...base }), off = [-tl.x, textBaseline(n, 0) - (tl.y + tl.lh / 2 + drop)];
    n.transform = placeOf(ev, off);
    n.style = styleOf(L, ev, off);
    if (L.kerns && Object.keys(L.kerns).length) notes.add('Hand-set kerning only shows in MotionForge');
    if (warpOn(L, ev)) notes.add('Warped text shows unwarped');
    if (ev.skew) notes.add('Skewed text and pictures show upright');
    return n;
  }
  function imageNode(L: any, ev: any): VNode | null {
    const a = Assets[L.asset];
    if (!a || !addAsset(L.asset)) { notes.add(`The picture of “${L.name}” is missing`); return null; }
    if (ev.skew) notes.add('Skewed text and pictures show upright');
    const b = imageBounds(L, ev), off = [-b.x, -b.y], crop = imageCrop(ev), fx = imageAdjust(ev);
    const at = { ...common(L), transform: placeOf(ev, off), w: round(b.w), h: round(b.h) };
    if (crop.w > 0.9999 && crop.h > 0.9999 && !Object.keys(fx).length) return createNode({ type: 'image', ...at, asset: L.asset, style: { ...containerStyle(), ...look(L, ev) } });
    // A cropped or adjusted picture: a box filled with it.
    return createNode({ type: 'rect', ...at, style: defaultStyle({ ...look(L, ev), fill: { type: 'image', asset: L.asset, name: a.name, mode: 'crop', crop, fx, scale: 100 } }) });
  }
  /** Particles and 3D models: a picture of them as they are now. */
  function pictureNode(L: any, ev: any): VNode | null {
    const pic = pictureHook?.(L, ev, t);
    if (!pic) return null;
    notes.add(L.type === 'model' ? '3D models became pictures' : 'Particles became pictures');
    const id = `mfpic-${L.id}`;
    assets[id] = pic.data;
    return createNode({ type: 'image', ...common(L), transform: placeOf(ev, [-pic.x, -pic.y]), w: round(pic.w), h: round(pic.h), asset: id, style: { ...containerStyle(), ...look(L, ev) } });
  }

  function plainNode(L: any): VNode | null {
    if (L.type === 'sound') { notes.add('Sounds stay in MotionForge'); return null; }
    const ev = evalLayer(L, t);
    switch (L.type) {
      case 'null': if (ev.skew) notes.add('Skewed groups show upright'); return createNode({ type: 'group', ...common(L), expanded: !L.collapsed, transform: placeOf(ev, [0, 0]), style: { ...containerStyle(), ...look(L, ev) }, children: [], ...(L.pathFx?.length ? { effects: deep(L.pathFx) } : {}) });
      case 'shape': case 'path': return shapeNode(L, ev);
      case 'text': return textNode(L, ev);
      case 'image': return imageNode(L, ev);
      default: return pictureNode(L, ev);
    }
  }
  /** The object a layer came from, with what MotionForge changed since (null when it has to be made anew). */
  function ownObject(L: any, now: VNode): VNode | null {
    const from = L.vforge as { node: VNode; nodes: VNode[]; extras?: Partial<VDocument> } | undefined;
    if (!from) return null;
    const doc: VDocument = { ...bundleToDocument({ nodes: from.nodes, roots: [{ id: from.node.id, world: [1, 0, 0, 1, 0, 0] }], assets }), ...from.extras };
    const was0 = convertVforge(doc, '', { baselineDrop }).layers;
    const was = was0.length === 1 ? plainNode(was0[0]) : null;
    if (!was || was.type !== now.type) return null;
    const meta = new Set(['id', 'name', 'visible', 'locked', 'rev', 'parent', 'data', 'transform', 'style']);
    const redrawn = [...new Set([...Object.keys(was), ...Object.keys(now)])].some((k) => !meta.has(k) && !same((was as any)[k], (now as any)[k]));
    if (from.node.type !== now.type && redrawn) return null;
    const out = keepChanges(from.node, was, now, ['id', 'rev', 'parent', 'data', 'name']);
    out.id = now.id;
    if (L.name !== was0[0].name) out.name = now.name;
    // What is inside it (a boolean's shapes) comes along under new names.
    const inside = from.nodes.filter((n) => n.id !== from.node.id), to = new Map(inside.map((n) => [n.id, `${now.id}-${n.id}`]));
    to.set(from.node.id, now.id);
    if ('children' in out) out.children = out.children.map((c) => to.get(c) ?? c);
    for (const n of inside) { const c: any = deep(n); c.id = to.get(n.id); c.parent = to.get(n.parent!) ?? null; if (c.children) c.children = c.children.map((k: string) => to.get(k) ?? k); nodes.push(c); }
    return out;
  }

  function nodeOf(L: any, parent: string | null, withKids = true): VNode | null {
    const plain = plainNode(L);
    if (!plain) return null;
    const n = ownObject(L, plain) ?? plain, { vforge: _from, ...layer } = L;
    n.parent = parent;
    n.data = { ...n.data, motionforge: { layer: deep(layer), node: deep({ ...plain, parent: null }) } satisfies Kept };
    nodes.push(n);
    if (n.type === 'group' && withKids) n.children = siblings(all.filter((l) => l.parent === L.id), n.id);
    return n;
  }
  /** A mask sent along with the layer it masks: where it is, seen from that layer's group. */
  function settle(node: VNode, M: any, L: any) {
    const kept = node.data!.motionforge as Kept;
    kept.layer.id = M.id;
    if ((M.parent || null) === (L.parent || null)) return;
    const m = parentWorld(L, t).inverse().multiply(parentWorld(M, t));
    node.transform = matrixToTransform(multiply([m.a, m.b, m.c, m.d, m.e, m.f], transformToMatrix(node.transform)), node.transform.pivotX, node.transform.pivotY);
    kept.node.transform = { ...node.transform };
    kept.home = M.parent || null;
  }
  /** Layers side by side (top first) as objects (bottom first). A masked layer and its mask become a clip group. */
  function siblings(list: any[], parent: string | null): string[] {
    const out: string[] = [];
    const masks = new Set(all.filter((l) => l.matte).map((l) => l.matte));
    for (const L of [...list].reverse()) {
      const M = L.matte ? byId.get(L.matte) : null;
      // A mask that only masks goes with what it masks.
      if (!L.visible && masks.has(L.id) && all.some((l) => l.matte === L.id)) continue;
      if (!M || M === L || M.type === 'null') { const n = nodeOf(L, parent); if (n) out.push(n.id); continue; }
      const mode = L.matteMode || 'alpha', shape = M.type === 'shape' || M.type === 'path' || M.type === 'text';
      if (mode === 'inverted' || mode === 'lumaInv') { notes.add('Inverted masks only show in MotionForge'); const n = nodeOf(L, parent); if (n) out.push(n.id); continue; }
      const g = createNode({ type: 'group', name: L.name, parent, clip: mode === 'alpha' && shape ? 'clip' : 'mask', data: { motionforge: { matte: mode } } });
      nodes.push(g);
      // A mask with a mask of its own: that one cuts the whole thing once more.
      const over = M.matte && M.matte !== L.id ? byId.get(M.matte) : null, overMode = M.matteMode || 'alpha';
      const outer = over && over !== M && over.type !== 'null' && overMode !== 'inverted' && overMode !== 'lumaInv'
        ? createNode({ type: 'group', name: L.name, parent, clip: overMode === 'alpha' && over.type !== 'image' ? 'clip' : 'mask', data: { motionforge: { matte: overMode, over: true } } }) : null;
      const body = nodeOf(L, g.id), mask = nodeOf({ ...M, id: `${M.id}-for-${L.id}`, visible: true }, g.id, false);
      const rest = outer ? nodeOf({ ...over, id: `${over.id}-over-${L.id}`, visible: true }, outer.id, false) : null;
      if (rest) { settle(rest, over, L); g.parent = outer!.id; outer!.children = [g.id, rest.id]; nodes.push(outer!); }
      if (mask) settle(mask, M, L);
      g.children = [body, mask].filter(Boolean).map((n) => n!.id);
      out.push(rest ? outer!.id : g.id);
    }
    return out;
  }

  const roots = siblings(all.filter((l) => !l.parent || !inSet.has(l.parent)), null);
  const get = new Map(nodes.map((n) => [n.id, n]));
  return { bundle: { nodes, roots: roots.map((id) => ({ id, world: [...transformToMatrix(get.get(id)!.transform)] })), assets }, notes: [...notes] };
}

/** Draws a layer that only a picture can stand in for (set by the app: it needs the renderer). */
type Picture = { data: string; x: number; y: number; w: number; h: number };
let pictureHook: ((L: any, ev: any, t: number) => Picture | null) | null = null;
export const setPictureHook = (f: typeof pictureHook) => { pictureHook = f; };
/** A layer drawn on its own by `draw`, cut to what it covers. */
export function pictureOf(L: any, ev: any, draw: (c: CanvasRenderingContext2D) => void): Picture | null {
  const half = L.type === 'model' ? Math.max(1, ev.modelSize) / 2 : Math.max(P.w, P.h), k = Math.min(2, 2048 / (half * 2)), S = Math.ceil(half * 2 * k);
  const c = mkCanvas(S, S), g = cx(c);
  g.setTransform(k, 0, 0, k, S / 2, S / 2);
  draw(g);
  const px = g.getImageData(0, 0, S, S).data;
  let x0 = S, y0 = S, x1 = -1, y1 = -1;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (px[(y * S + x) * 4 + 3]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  const w = x1 - x0 + 1, h = y1 - y0 + 1, o = mkCanvas(w, h);
  cx(o).drawImage(c, -x0, -y0);
  return { data: o.toDataURL('image/png'), x: x0 / k - S / 2 / k, y: y0 / k - S / 2 / k, w: w / k, h: h / k };
}

/** The whole composition at one moment as a VectorForge document. */
export function compositionToDocument(t: number): { doc: VDocument; notes: string[] } {
  const { bundle, notes } = layersToDrawing(P.layers, t), doc = createDocument(P.name), top = doc.nodes[doc.root[0]] as VNode & { type: 'layer' };
  for (const n of bundle.nodes) doc.nodes[n.id] = n;
  for (const r of bundle.roots) { doc.nodes[r.id].parent = top.id; top.children.push(r.id); }
  Object.assign(doc, { width: P.w, height: P.h, assets: bundle.assets, background: P.bg ? solid4(P.bg) : { color: '#ffffff', alpha: 0 } });
  doc.guides = (P.guides ?? []).map((g: any, i: number) => ({ id: `g${i}`, axis: g.a, pos: g.v }));
  return { doc, notes };
}
const solid4 = (c: number[]) => ({ color: rgba2hex(c), alpha: c[3] ?? 1 });
