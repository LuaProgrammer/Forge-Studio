// A VectorForge drawing (.vforge) as MotionForge layers: groups, names, colors, fills, strokes, gradients, corners,
// text, pictures and effects. Outlines, effects and special fills come from VectorForge's own code (packages/drawing), so
// shapes look the same, and effects stay live. What MotionForge has no equivalent for (custom corners, width
// profiles, clones) is baked or simplified, and listed in `notes`.
import { cornerStyleIndex } from '@forge/motion/core/geometry/corners';
import { hex2rgba } from '@forge/motion/core/color';
import { addPaint, parseDash } from '@forge/motion/core/model/paints';
import { newLayer, setStatic } from '@forge/motion/core/model/project';
import { BLENDS, PD, layerPropNames } from '@forge/motion/core/model/schema';
import { deep } from '@forge/motion/core/util';
import { keepChanges, same } from '@forge/drawing/exchange';
import { engine } from '@forge/drawing/geometry/boolean';
import { registerCorner } from '@forge/drawing/geometry/corners';
import { clearGeometryCache, inkGeometry, nodeGeometry, radialInstances, textBaseline, textLayout, worldBounds } from '@forge/drawing/geometry/compute';
import { fitRing } from '@forge/drawing/geometry/fit';
import { shownText } from '@forge/drawing/geometry/richtext';
import { widthOutline } from '@forge/drawing/geometry/width';
import { transformPath } from '@forge/drawing/geometry/path';
import { matrixToTransform, multiply, transformToMatrix } from '@forge/drawing/math/matrix';
import { Store } from '@forge/drawing/model/store';
import { isGradX } from '@forge/drawing/paint/gradx';
import { fxChangesGeometry } from '@forge/drawing/paint/paintfx';
import { paintColor } from '@forge/drawing/renderer/paint';
import type { PathData, Paint, VDocument, VNode } from '@forge/drawing/model/types';

export interface ImportedImage { layer: any; asset: string; data: string; name: string; w: number; h: number }
export interface Converted {
  name: string; w: number; h: number;
  background: number[] | null;
  guides: { a: 'x' | 'y'; v: number }[];
  /** Flat, top first, every group followed by what is in it (MotionForge's layer order). Top level: parent null. */
  layers: any[];
  /** Pictures to load: each layer's asset id and scale are set from the picture's own size once it is read. */
  images: ImportedImage[];
  /** Picture fills: each one's `vf.asset` is replaced by MotionForge's asset id once the picture is read. */
  fills: { paint: any; data: string; name: string }[];
  /** The drawing's bounds in document units, for centering it. */
  bounds: { x: number; y: number; w: number; h: number } | null;
  notes: string[];
}
export interface ConvertOptions {
  /** How far below the 'middle' line (canvas textBaseline) the alphabetic baseline of a font sits, in pixels. */
  baselineDrop?: (font: string, size: number) => number;
}

export function parseVforge(text: string): VDocument {
  let d: VDocument;
  try { d = JSON.parse(text); } catch { throw new Error('Not a VectorForge project'); }
  if (!d || d.format !== 'vectorforge' || !d.nodes || !Array.isArray(d.root)) throw new Error('Not a VectorForge project');
  d.assets ??= {};
  d.guides ??= [];
  return d;
}

const round = (v: number) => Math.round(v * 1000) / 1000;
const gray = [128, 128, 128, 1];
const rgba = (hex: string, alpha = 1) => { const c = hex2rgba(hex, alpha); return [c[0], c[1], c[2], round(c[3] * (hex.replace('#', '').length === 8 ? alpha : 1))]; };

export function convertVforge(doc: VDocument, fileName: string, o: ConvertOptions = {}): Converted {
  // Node ids repeat between versions of a file: nothing cached from an earlier import may stand in for this one.
  clearGeometryCache();
  // The drawing's own corner profiles, so custom corners come out as drawn.
  for (const [id, c] of Object.entries(doc.customCorners ?? {})) registerCorner(id, c);
  const store = new Store(doc, true);
  const notes = new Set<string>();
  const images: ImportedImage[] = [];
  const fills: Converted['fills'] = [];
  const drop = o.baselineDrop ?? ((_font: string, size: number) => size * 0.3);

  /* ---------- paints ---------- */
  /** A fill MotionForge has no kind of its own for: kept as VectorForge's paint and drawn by VectorForge's code. */
  function ownPaint(p: Paint, off: number[]): any {
    const vf: any = deep(p);
    // Special gradients are placed in the object's own coordinates: move them with the layer's origin.
    if (vf.type === 'linear') {
      for (const g of [vf, ...(vf.layers ?? [])]) { g.x1 -= off[0]; g.x2 -= off[0]; g.y1 -= off[1]; g.y2 -= off[1]; }
      for (const q of vf.pts ?? []) { q.x -= off[0]; q.y -= off[1]; }
    }
    const color = rgba(paintColor(p), 1);
    const out = { ...deep(PD.fill.def), type: 'vf', vf, color, stops: [[0, color.slice()], [1, color.slice()]] };
    if (vf.type === 'image') {
      const data = doc.assets[vf.asset];
      if (!data) { notes.add('A picture fill’s picture is missing from the file'); return { ...out, type: 'solid', color: gray.slice() }; }
      fills.push({ paint: out, data, name: vf.name || 'Picture fill' });
    }
    return out;
  }
  function paintOf(p: Paint | undefined, off: number[]): any {
    const base = deep(PD.fill.def);
    if (!p || p.type === 'none') return { ...base, type: 'none' };
    if (p.type === 'solid') return { ...base, type: 'solid', color: rgba(p.color, p.alpha ?? 1) };
    if (p.type === 'pattern' || p.type === 'mesh' || p.type === 'image') return ownPaint(p, off);
    // Linear and conic gradients are MotionForge's own (editable and animatable); the other kinds stay VectorForge's.
    if (isGradX(p) && p.kind !== 'conic') return ownPaint(p, off);
    const k = p.opacity ?? 1;
    const stops = (p.stops.length ? p.stops : [{ offset: 0, color: '#808080', alpha: 1 }]).map((s) => [s.offset, rgba(s.color, (s.alpha ?? 1) * k)]);
    if (stops.length < 2) stops.push([1, (stops[0][1] as number[]).slice()]);
    let type: string = p.type, p0: number[], p1: number[], focus: number[] | null = null;
    if (p.type === 'radial') {
      p0 = [p.cx, p.cy]; p1 = [p.cx + p.r, p.cy];
      if (Math.hypot(p.fx - p.cx, p.fy - p.cy) > 0.5) focus = [round(p.fx - p.cx), round(p.fy - p.cy)];
    } else {
      p0 = [p.x1, p.y1]; p1 = [p.x2, p.y2];
      if (p.kind === 'conic') type = 'angular';
    }
    p0 = [round(p0[0] - off[0]), round(p0[1] - off[1])];
    p1 = [round(p1[0] - off[0]), round(p1[1] - off[1])];
    const angle = Math.round((Math.atan2(p1[0] - p0[0], -(p1[1] - p0[1])) * 180) / Math.PI);
    return { type, color: (stops[0][1] as number[]).slice(), stops, angle: (angle + 360) % 360, p0, p1, ...(focus ? { f: focus } : {}), ...(p.smooth ? { smooth: p.smooth } : {}) };
  }

  /** Every fill, stroke and stroke setting of a node's style onto a layer. `off`: where the layer's origin is. */
  function applyStyle(L: any, st: VNode['style'], off: number[]) {
    setStatic(L, 'fill', paintOf(st.fill, off));
    setStatic(L, 'stroke', paintOf(st.stroke, off));
    setStatic(L, 'strokeWidth', round(st.strokeWidth ?? 1));
    L.cap = st.lineCap || 'butt';
    L.join = st.lineJoin || 'miter';
    if (st.miterLimit && st.miterLimit !== 4) L.miter = st.miterLimit;
    const dash = parseDash((st.dash ?? []).join(' '));
    if (dash.length) L.dash = dash.length % 2 ? [...dash, ...dash] : dash;
    if (st.strokeAlign && st.strokeAlign !== 'center') L.strokeAlign = st.strokeAlign;
    L.strokeOver = st.paintOrder !== 'stroke';
    if (st.fillRule === 'evenodd') L.fillRule = 'evenodd';
    // Each fill's and stroke's own effects (VectorForge's Appearance): live in MotionForge too.
    if (st.fillFx?.length) L.fillFx = deep(st.fillFx);
    if (st.strokeFx?.length) L.strokeFx = deep(st.strokeFx);
    for (const x of st.fills ?? []) {
      const added = addPaint(L, 'fill', paintOf(x.paint, off));
      if (x.hidden) added.hidden = true;
      if (x.fx?.length) added.fx = deep(x.fx);
    }
    for (const x of st.strokes ?? []) {
      const added = addPaint(L, 'stroke', paintOf(x.paint, off), round(x.width ?? st.strokeWidth ?? 1));
      if (x.hidden) added.hidden = true;
      if (x.align) added.align = x.align;
      if (x.cap) added.cap = x.cap;
      if (x.join) added.join = x.join;
      if (x.miter) added.miter = x.miter;
      if (x.under !== undefined) added.under = x.under;
      if (x.fx?.length) added.fx = deep(x.fx);
    }
  }

  function applyMarkers(L: any, st: VNode['style']) {
    const arrow = (k?: string) => (k === 'arrow' ? 'stealth' : k);
    if (st.markerStart) L.arrowStart = arrow(st.markerStart);
    if (st.markerEnd) L.arrowEnd = arrow(st.markerEnd);
    if ((L.arrowStart || L.arrowEnd) && st.markerScale) L.arrowSize = round(st.markerScale);
    if (st.markerMid) notes.add('Middle markers are not imported');
  }

  /* ---------- layers ---------- */
  function base(type: string, n: VNode, extra: any = {}) {
    const st = n.style;
    const L = newLayer(type, { name: n.name || n.type, visible: n.visible !== false, locked: !!n.locked, ...extra });
    if (n.tag) L.tag = n.tag;
    if (st) {
      if (st.opacity != null && st.opacity < 1) setStatic(L, 'opacity', round(st.opacity * 100));
      if (st.blendMode && st.blendMode !== 'normal' && (BLENDS as any)[st.blendMode]) L.blend = st.blendMode;
      const bx = st.blur ?? 0, by = st.blurY ?? bx, ht = st.halftone?.on ? st.halftone : null;
      if (bx > 0 || by > 0 || ht) {
        L.fx = { ...(bx > 0 || by > 0 ? { blur: true } : {}), ...(ht ? { halftone: true } : {}) };
        for (const name of layerPropNames(L)) if (!L.props[name]) L.props[name] = { v: deep(PD[name].def) };
        if (L.fx.blur) {
          const x = Math.max(bx, 0.01);
          setStatic(L, 'blurAmt', round(x * 2));
          if (Math.abs(by - bx) > 1e-6) setStatic(L, 'blurAspect', round((by / x) * 100));
        }
        if (ht) { const { on: _on, radius, ...rest } = ht; L.halftone = deep(rest); setStatic(L, 'htRadius', round(radius)); }
      }
    }
    return L;
  }
  /** VectorForge's transform, for a layer whose origin sits at `off` in the node's own space. */
  function place(L: any, n: VNode, off = [0, 0]) {
    const t = n.transform;
    setStatic(L, 'position', [round(t.x + t.pivotX), round(t.y + t.pivotY)]);
    setStatic(L, 'anchor', [round(t.pivotX - off[0]), round(t.pivotY - off[1])]);
    if (t.rotation) setStatic(L, 'rotation', round(t.rotation));
    if (t.scaleX !== 1 || t.scaleY !== 1) setStatic(L, 'scale', [round(t.scaleX * 100), round(t.scaleY * 100)]);
  }

  const toPathValue = (d: PathData, off = [0, 0]) => d.filter((sp) => sp.nodes.length).map((sp) => ({
    c: sp.closed,
    p: sp.nodes.map((a) => {
      const v = [round(a.x - off[0]), round(a.y - off[1]), round(a.ix - a.x), round(a.iy - a.y), round(a.ox - a.x), round(a.oy - a.y)];
      if (a.r && a.r > 0) { v[6] = round(a.r); if (a.cs && a.cs !== 'round') v[7] = cornerStyleIndex(a.cs); }
      return v;
    }),
  }));
  const customCorners = (d: PathData) => d.some((sp) => sp.nodes.some((a) => a.r && a.cs?.startsWith('custom')));
  const effectsOn = (n: VNode) => !!n.effects?.some((e) => e.on);
  const varied = (n: VNode) => !!n.style.widthProfile?.some((w) => Math.abs(w.w - 1) > 1e-3);
  const reshapedPaint = (st: VNode['style']) => [st.fillFx, st.strokeFx, ...(st.fills ?? []).map((x) => x.fx), ...(st.strokes ?? []).map((x) => x.fx)].some((l) => fxChangesGeometry(l));

  /** The outline a node has before its path effects (for text, its letters traced). */
  function outlineBefore(n: VNode): PathData | null {
    if (n.type === 'path' && !customCorners(n.d)) return n.d;
    const without = new Store({ ...doc, nodes: { ...doc.nodes, [n.id]: { ...n, effects: undefined } as VNode } }, true);
    clearGeometryCache();
    const d = inkGeometry(without, n.id);
    clearGeometryCache();
    return d;
  }
  /** The outline with the node's path effects, which stay live on the layer. Null when there is nothing to draw. */
  function liveEffectLayer(n: VNode): any | null {
    const d = outlineBefore(n);
    if (!d?.length) return null;
    const L = pathLayer(n, d);
    L.pathFx = n.effects!.map((e) => {
      // Pattern Along Path repeats another object's outline: it travels with the effect.
      const src = e.kind === 'pattern' && e.source ? doc.nodes[e.source] : null;
      const g = src ? nodeGeometry(store, src.id) : null;
      const t = src?.transform;
      const placed = g && t ? transformPath(g, transformToMatrix({ ...t, x: 0, y: 0 })) : null;
      return { ...deep(e), ...(placed ? { srcPath: placed } : {}) };
    });
    if (n.type === 'boolean' || n.type === 'offset' || n.type === 'text') L.fillRule = 'evenodd';
    return L;
  }

  function pathLayer(n: VNode, d: PathData) {
    const L = base('path', n);
    place(L, n);
    setStatic(L, 'path', toPathValue(d));
    applyStyle(L, n.style, [0, 0]);
    applyMarkers(L, n.style);
    return L;
  }

  /** A variable-width stroke (Width tool) as its filled outline, over the object's own fills. */
  function widthLayers(n: VNode, d: PathData): any[] {
    const rings = widthOutline(d, n.style.strokeWidth, n.style.widthProfile!, 0.1);
    const outline = rings.filter((r) => r.length > 2).map((r) => fitRing(engine().simplify(r, 0.04), true, 0.3)).filter(Boolean) as PathData;
    if (!outline.length || n.style.stroke.type === 'none') return [pathLayer(n, d)];
    notes.add('Variable-width strokes became filled outlines');
    const stroke = base('path', n, { name: `${n.name} stroke` });
    setStatic(stroke, 'path', toPathValue(outline));
    stroke.fillRule = 'nonzero';
    setStatic(stroke, 'fill', paintOf(n.style.stroke, [0, 0]));
    setStatic(stroke, 'stroke', paintOf(undefined, [0, 0]));
    if (n.style.strokeFx?.length) stroke.fillFx = deep(n.style.strokeFx);
    if (n.style.fill.type === 'none' && !n.style.fills?.length) { place(stroke, n); return [stroke]; }
    // Fill underneath, the outline on top, moving together in one group.
    const group = base('null', n);
    place(group, n);
    const fill = pathLayer({ ...n, name: `${n.name} fill`, style: { ...n.style, stroke: { type: 'none' }, strokes: [], strokeFx: [], opacity: 1, blendMode: 'normal', blur: 0, blurY: 0, halftone: undefined }, transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0, pivotY: 0 }, visible: true, locked: false } as VNode, d);
    const top = stroke;
    top.name = `${n.name} stroke`; top.visible = true; top.locked = false; top.blend = 'normal';
    delete top.fx; delete top.halftone; setStatic(top, 'opacity', 100);
    top.parent = fill.parent = group.id;
    return [group, top, fill];
  }

  function textLayers(n: VNode & { type: 'text' }): any[] {
    if (effectsOn(n) && !varied(n)) {
      const L = liveEffectLayer(n);
      if (L) { notes.add('Text with effects became outlines (the effects stay editable)'); return [L]; }
    }
    // Effects that reshape a fill or stroke work on outlines, as they do in VectorForge.
    if (n.onPath || effectsOn(n) || varied(n) || reshapedPaint(n.style)) {
      const d = inkGeometry(store, n.id);
      if (d?.length) {
        notes.add('Text on a path or with reshaping effects became outlines');
        const L = pathLayer(n, d);
        L.fillRule = 'evenodd';
        return [L];
      }
    }
    const L = base('text', n, {
      text: shownText(n), font: n.fontFamily, weight: n.fontWeight, italic: n.fontStyle === 'italic',
      align: n.align === 'middle' ? 'center' : n.align === 'end' ? 'right' : 'left', lineHeight: n.lineHeight,
    });
    // Letters with their own color, bold, italic or underline stay live text.
    if (n.runs?.length) L.runs = deep(n.runs);
    // A text box stays one: its own words (not VectorForge's wrapped lines), wrapped by the same rule.
    if (n.boxWidth) { L.text = n.text; L.boxWidth = round(n.boxWidth); }
    const tl = textLayout(n), lh = n.fontSize * n.lineHeight, H = tl.lines.length * lh;
    // MotionForge centers the block on the layer vertically and draws each line on its middle line.
    const font = `${n.fontStyle === 'italic' ? 'italic ' : ''}${n.fontWeight} ${n.fontSize}px ${n.fontFamily}`;
    const offX = n.boxWidth || n.align === 'middle' ? tl.width / 2 : n.align === 'end' ? tl.width : 0;
    if (n.boxWidth) L.boxHeight = round(H);
    const offY = textBaseline(n, 0) - (-H / 2 + lh / 2 + drop(font, n.fontSize));
    const off = [offX, offY];
    place(L, n, off);
    setStatic(L, 'fontSize', round(n.fontSize));
    setStatic(L, 'tracking', round(n.letterSpacing || 0));
    applyStyle(L, n.style, off);
    return [L];
  }

  /** One node and everything in it, as MotionForge layers (top first), the node's own layer first. */
  function convert(n: VNode, depth: number): any[] {
    if (depth > 40) return [];
    const own = n.data?.motionforge as { layer?: any; node?: VNode; home?: string | null; matte?: string; over?: boolean } | undefined;
    if (own?.matte && n.type === 'group' && n.children.length === 2 && (n.style.opacity ?? 1) === 1) return unmask(n, own.matte, !!own.over, depth);
    const made = convertPlain(n, depth);
    if (own?.layer && own.node && made[0]) comeBack(made[0], own.layer, own.node, own.home);
    else if (made.length === 1 && n.type !== 'group' && n.type !== 'layer' && n.type !== 'clone' && vforgeOnly(n)) keepOriginal(made[0], n);
    return made;
  }
  /** MotionForge's own layer again (keyframes, effects, settings), with what was changed while it was away. */
  function comeBack(now: any, layer: any, node: VNode, home?: string | null) {
    const marks = [images.length, fills.length], said = new Set(notes);
    const was = convertPlain({ ...node, ...('children' in node ? { children: [] } : {}) } as VNode, 39)[0];
    images.length = marks[0]; fills.length = marks[1];
    notes.clear(); said.forEach((s) => notes.add(s));
    if (!was) return;
    const out: any = keepChanges(layer, was, now, ['id', 'parent', 'matte', 'matteMode', 'props', 'vforge']);
    out.id = now.id; out.parent = now.parent; out.matte = now.matte ?? null;
    out.props = deep(layer.props);
    for (const k of new Set([...Object.keys(was.props), ...Object.keys(now.props)])) {
      const a = was.props[k]?.v, b = now.props[k]?.v;
      if (same(a, b)) continue;
      if (b === undefined) delete out.props[k];
      else out.props[k] = changeProp(out.props[k], k, a, b);
    }
    back.set(layer.id, now.id); origin.set(now, layer.id);
    if (home !== undefined) homes.set(now, home);
    const p = out.props.position?.v, p0 = layer.props.position?.v;
    if (p && p0) moved.set(now, [p[0] - p0[0], p[1] - p0[1]]);
    const i = images.findIndex((im) => im.layer === now);
    // Particles and 3D models went as a picture; they are themselves again.
    if (i >= 0 && out.type !== 'image') images.splice(i, 1);
    for (const k of Object.keys(now)) delete now[k];
    Object.assign(now, out);
  }
  /** A property changed elsewhere: an animated one moves as a whole, or takes the value on its keyframe. */
  function changeProp(p: any, name: string, was: any, now: any) {
    if (!p?.k?.length) return { ...(p ?? {}), v: deep(now) };
    const each = (f: (v: any) => any) => { p.k.forEach((k: any) => { k.v = f(k.v); }); p.v = f(p.v); return p; };
    if (name === 'position' || name === 'anchor') return each((v) => [round(v[0] + now[0] - was[0]), round(v[1] + now[1] - was[1])]);
    if (name === 'rotation') return each((v) => round(v + now - was));
    if (name === 'scale') return each((v) => v.map((x: number, i: number) => (was[i] ? round((x * now[i]) / was[i]) : now[i])));
    const hit = p.k.find((k: any) => same(k.v, was)) ?? p.k[0];
    hit.v = deep(now);
    return p;
  }
  /** What a masked layer was sent as: the layer and its (hidden) mask side by side again. */
  function unmask(g: VNode & { type: 'group' }, mode: string, over: boolean, depth: number): any[] {
    const m = transformToMatrix(g.transform);
    const [body, mask] = g.children.map((id) => doc.nodes[id]).map((k) => convert({ ...k, transform: matrixToTransform(multiply(m, transformToMatrix(k.transform)), k.transform.pivotX, k.transform.pivotY) } as VNode, depth + 1));
    if (!body[0] || !mask[0]) return body;
    mask[0].visible = false;
    masks.push(mask[0]);
    // `over`: it masks the mask inside, not the layer.
    const cut = (over && body.find((l) => masks.includes(l))) || body.find((l) => !masks.includes(l)) || body[0];
    cut.matte = mask[0].id; cut.matteMode = mode;
    return [...mask, ...body];
  }
  /** Does the object have something MotionForge has no place for? Then the object itself stays with its layer. */
  function vforgeOnly(n: VNode): boolean {
    if (n.type === 'boolean' || n.type === 'offset' || n.type === 'radial') return true;
    const x = n as any, st = n.style as any;
    return ['slice', 'exportScales', 'persp', 'weave', 'spiral', 'shape', 'ot', 'axes', 'caps', 'kerning', 'wordSpacing', 'onPath', 'inShape', 'data'].some((k) => x[k] !== undefined)
      || !!st.widthProfile || !!st.markerMid || !!st.markerAdjust || [x.cornerStyle, ...(x.cornerStyles ?? [])].some((c) => c?.startsWith?.('custom'))
      || (n.type === 'path' && customCorners(n.d)) || (n.type === 'text' && effectsOn(n)) || /"(cmyk|ref)":/.test(JSON.stringify(st));
  }
  function keepOriginal(L: any, n: VNode) {
    const nodes: VNode[] = [];
    const take = (id: string) => { const c = doc.nodes[id]; if (!c) return; nodes.push(deep(c)); if ('children' in c) c.children.forEach(take); };
    take(n.id);
    // What it runs along or inside, for working out what changed later.
    for (const id of [(n as any).onPath?.ref, (n as any).inShape?.ref, (n as any).source]) if (id && !nodes.some((c) => c.id === id)) take(id);
    L.vforge = { node: deep(n), nodes, ...(doc.customCorners ? { extras: { customCorners: deep(doc.customCorners) } } : {}) };
  }
  /** The objects as they are, without what they remember. */
  function convertPlain(n: VNode, depth: number): any[] {
    switch (n.type) {
      case 'layer': case 'group': {
        const g = base('null', n, { collapsed: n.expanded === false });
        place(g, n);
        const kids = n.children.map((id) => doc.nodes[id]).filter(Boolean);
        if (n.type === 'group' && n.clip && kids.length > 1) {
          // The top object clips the others: MotionForge's mask.
          if (n.clip === 'mask') notes.add('Luminance masks became shape (alpha) masks');
          const top = kids[kids.length - 1];
          const mask = convert(n.clip === 'clip' ? ({ ...top, style: { ...top.style, fill: { type: 'solid', color: '#ffffff', alpha: 1 }, fills: [], stroke: { type: 'none' }, strokes: [], opacity: 1, blur: 0, blurY: 0, halftone: undefined, fillFx: [], strokeFx: [], blendMode: 'normal' } } as VNode) : top, depth + 1);
          const inner = newLayer('null', { name: 'Clipped', parent: g.id, matte: mask[0].id, matteMode: 'alpha' });
          mask[0].parent = g.id; mask[0].visible = false;
          const rest = kids.slice(0, -1).reverse().flatMap((k) => adopt(convert(k, depth + 1), inner.id));
          return [g, ...mask, inner, ...rest];
        }
        return [g, ...[...kids].reverse().flatMap((k) => adopt(convert(k, depth + 1), g.id))];
      }
      case 'rect': {
        const styles = [0, 1, 2, 3].map((i) => n.cornerStyles?.[i] ?? n.cornerStyle ?? 'round');
        const rounded = n.radius.some((r) => r > 0);
        const plain = !effectsOn(n) && !varied(n) && (!rounded || !styles.some((c) => c.startsWith('custom')));
        if (!plain) break;
        const L = base('shape', n, { kind: 'rect' });
        const off = [n.w / 2, n.h / 2];
        place(L, n, off);
        setStatic(L, 'size', [round(n.w), round(n.h)]);
        setStatic(L, 'radius', round(n.radius[0]));
        if (new Set(n.radius).size > 1) setStatic(L, 'cornerR', n.radius.map(round));
        if (rounded && new Set(styles).size > 1) L.cornerStyles = styles;
        else if (rounded && styles[0] !== 'round') L.cornerStyle = styles[0];
        applyStyle(L, n.style, off);
        return [L];
      }
      case 'ellipse': {
        if (effectsOn(n) || varied(n)) break;
        const L = base('shape', n, { kind: 'ellipse' });
        const off = [n.w / 2, n.h / 2];
        place(L, n, off);
        setStatic(L, 'size', [round(n.w), round(n.h)]);
        if (n.start !== undefined && n.end !== undefined) {
          setStatic(L, 'arcStart', round(n.start)); setStatic(L, 'arcEnd', round(n.end));
          if (n.arc && n.arc !== 'slice') L.arcType = n.arc;
        }
        applyStyle(L, n.style, off);
        return [L];
      }
      case 'star': {
        if (effectsOn(n) || varied(n) || n.cornerStyle?.startsWith('custom')) break;
        const L = base('shape', n, { kind: n.star ? 'star' : 'polygon' });
        place(L, n);
        setStatic(L, 'points', Math.max(3, Math.round(n.points)));
        setStatic(L, 'outer', round(n.outer));
        setStatic(L, 'roundness', round(n.corner || 0));
        if (n.star) { setStatic(L, 'inner', round(n.inner)); setStatic(L, 'iroundness', round(n.corner || 0)); }
        if (n.cornerStyle && n.cornerStyle !== 'round') L.cornerStyle = n.cornerStyle;
        applyStyle(L, n.style, [0, 0]);
        return [L];
      }
      case 'path': {
        if (effectsOn(n) || customCorners(n.d)) break;
        if (varied(n)) return widthLayers(n, nodeGeometry(store, n.id) ?? n.d);
        return [pathLayer(n, n.d)];
      }
      case 'text': return textLayers(n);
      case 'image': {
        const data = doc.assets[n.asset];
        if (!data) { notes.add(`The picture “${n.name}” is missing from the file`); return []; }
        const L = base('image', n);
        place(L, n, [n.w / 2, n.h / 2]);
        images.push({ layer: L, asset: n.asset, data, name: n.name, w: n.w, h: n.h });
        return [L];
      }
      case 'clone': {
        const orig = doc.nodes[n.ref];
        if (!orig) return [];
        const style = { ...orig.style };
        for (const k of n.own ?? []) {
          if (k === 'fill') { style.fill = n.style.fill; style.fills = n.style.fills; }
          else if (k === 'stroke') { style.stroke = n.style.stroke; style.strokes = n.style.strokes; style.strokeWidth = n.style.strokeWidth; }
          else if (k === 'opacity') style.opacity = n.style.opacity;
          else { style.blur = n.style.blur; style.blurY = n.style.blurY; }
        }
        const made = convert({ ...orig, name: n.name, transform: n.transform, visible: n.visible, locked: n.locked, style, tag: n.tag ?? orig.tag } as VNode, depth + 1);
        notes.add('Clones became ordinary copies');
        return made;
      }
      case 'radial': {
        if (n.params.mode === 'wedge') break;
        const g = base('null', n);
        place(g, n);
        const kids = n.children.map((id) => doc.nodes[id]).filter(Boolean);
        const copies = radialInstances(store, n).flatMap((m, i) => {
          const c = newLayer('null', { name: `${n.name} ${i + 1}`, parent: g.id, collapsed: true });
          const sx = Math.hypot(m[0], m[1]), sy = (m[0] * m[3] - m[1] * m[2]) / (sx || 1);
          setStatic(c, 'position', [round(m[4]), round(m[5])]);
          setStatic(c, 'rotation', round((Math.atan2(m[1], m[0]) * 180) / Math.PI));
          setStatic(c, 'scale', [round(sx * 100), round(sy * 100)]);
          return [c, ...[...kids].reverse().flatMap((k) => adopt(convert(k, depth + 1), c.id))];
        });
        notes.add('A radial repeat became separate copies');
        return [g, ...copies];
      }
      default: break;
    }
    // Everything else (booleans, offsets, arcs, wedges, effects, custom corners): the outline VectorForge draws.
    if (effectsOn(n) && !varied(n)) {
      const L = liveEffectLayer(n);
      if (L) return [L];
    }
    const d = nodeGeometry(store, n.id);
    if (!d?.length) { notes.add(`“${n.name}” has nothing to draw and was left out`); return []; }
    if (varied(n)) return widthLayers(n, d);
    const L = pathLayer(n, d);
    if (n.type === 'boolean' || n.type === 'offset') L.fillRule = 'evenodd';
    return [L];
  }
  /** Put a converted node's own layer (the first) into a group; its descendants already point at it. */
  function adopt(made: any[], parent: string) {
    for (const m of made) if (!m.parent || m === made[0]) m.parent = parent;
    return made;
  }

  /** Layers that came back: what they were called here, for what points at them. */
  const back = new Map<string, string>(), origin = new Map<any, string>(), masks: any[] = [], homes = new Map<any, string | null>(), moved = new Map<any, number[]>();
  const roots = doc.root.map((id) => doc.nodes[id]).filter(Boolean);
  const layers = [...roots].reverse().flatMap((n) => convert(n, 0));
  // A mask that was in another group goes back there; outside any, it moves as what it masks did.
  for (const [M, home] of homes) {
    const there = home && back.get(home);
    if (home && !there) continue;
    let top = layers.find((l) => l.id === M.parent);
    while (top?.parent) top = layers.find((l) => l.id === top.parent);
    M.parent = there || null;
    const d = !home && top && moved.get(top), p = M.props.position;
    if (d && p.k?.length) M.props.position = changeProp(p, 'position', [0, 0], d);
    else if (d) M.props.position = { ...p, v: [round(p.v[0] + d[0]), round(p.v[1] + d[1])] };
  }
  // A mask is sent once for each layer it masks, and once more as itself when it shows: one layer again.
  const bare = ({ id: _i, visible: _v, matte: _m, matteMode: _o, ...l }: any) => l;
  for (const M of masks) {
    const from = origin.get(M);
    if (!from) continue;
    const twin = layers.find((l) => l !== M && origin.get(l) === from && same(bare(l), bare(M)) && (!masks.includes(l) || layers.indexOf(l) < layers.indexOf(M)));
    if (!twin) continue;
    if (M.matte && !twin.matte) { twin.matte = M.matte; twin.matteMode = M.matteMode; }
    for (const l of layers) if (l.matte === M.id) l.matte = twin.id;
    back.set(from, twin.id);
    layers.splice(layers.indexOf(M), 1);
  }
  for (const L of layers) {
    const to = (id: string | undefined) => (id && back.get(id)) || id;
    if (L.follow?.path) L.follow.path = to(L.follow.path);
    if (L.pt?.layer) L.pt.layer = to(L.pt.layer);
    for (const k in L.links ?? {}) L.links[k].layer = to(L.links[k].layer);
    for (const e of L.pathFx ?? []) if (e.source) e.source = to(e.source);
  }
  // Every picture fill, animated ones too.
  fills.length = 0;
  for (const L of layers) for (const p of Object.values(L.props) as any[]) for (const v of [p.v, ...(p.k ?? []).map((k: any) => k.v)])
    if (v?.type === 'vf' && v.vf?.type === 'image' && doc.assets[v.vf.asset]) fills.push({ paint: v, data: doc.assets[v.vf.asset], name: v.vf.name || 'Picture fill' });
  let bounds: Converted['bounds'] = null;
  for (const n of roots) {
    if (!n.visible) continue;
    const b = worldBounds(store, n.id);
    if (!b) continue;
    if (!bounds) bounds = { ...b };
    else {
      const x = Math.min(bounds.x, b.x), y = Math.min(bounds.y, b.y);
      bounds = { x, y, w: Math.max(bounds.x + bounds.w, b.x + b.w) - x, h: Math.max(bounds.y + bounds.h, b.y + b.h) - y };
    }
  }
  const bg = doc.background;
  return {
    name: fileName.replace(/\.vforge$/i, '') || doc.name,
    w: Math.max(1, Math.round(doc.width)), h: Math.max(1, Math.round(doc.height)),
    background: bg && bg.alpha > 0 ? rgba(bg.color, bg.alpha) : null,
    guides: (doc.guides ?? []).map((g) => ({ a: g.axis, v: round(g.pos) })),
    layers, images, fills, bounds, notes: [...notes],
  };
}
