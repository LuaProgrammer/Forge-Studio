// A VectorForge drawing (.vforge) as MotionForge layers: groups, names, colors, fills, strokes, gradients, corners,
// text and pictures. Outlines come from VectorForge's own geometry code (src/vforge), so shapes look the same.
// What MotionForge has no equivalent for (pattern, picture and mesh fills, custom corners, effects) is baked or
// simplified, and listed in `notes`.
import { cornerStyleIndex } from '../core/geometry/corners';
import { hex2rgba } from '../core/color';
import { addPaint, parseDash } from '../core/model/paints';
import { newLayer, setStatic } from '../core/model/project';
import { BLENDS, PD, layerPropNames } from '../core/model/schema';
import { deep } from '../core/util';
import { engine } from '../vforge/core/geometry/boolean';
import { registerCorner } from '../vforge/core/geometry/corners';
import { inkGeometry, nodeGeometry, radialInstances, textBaseline, textLayout, worldBounds } from '../vforge/core/geometry/compute';
import { fitRing } from '../vforge/core/geometry/fit';
import { shownText } from '../vforge/core/geometry/richtext';
import { widthOutline } from '../vforge/core/geometry/width';
import { Store } from '../vforge/core/model/store';
import type { PathData, Paint, VDocument, VNode } from '../vforge/core/model/types';

export interface ImportedImage { layer: any; asset: string; data: string; name: string; w: number; h: number }
export interface Converted {
  name: string; w: number; h: number;
  background: number[] | null;
  guides: { a: 'x' | 'y'; v: number }[];
  /** Flat, top first, every group followed by what is in it (MotionForge's layer order). Top level: parent null. */
  layers: any[];
  /** Pictures to load: each layer's asset id and scale are set from the picture's own size once it is read. */
  images: ImportedImage[];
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
  // The drawing's own corner profiles, so custom corners come out as drawn.
  for (const [id, c] of Object.entries(doc.customCorners ?? {})) registerCorner(id, c);
  const store = new Store(doc);
  const notes = new Set<string>();
  const images: ImportedImage[] = [];
  const drop = o.baselineDrop ?? ((_font: string, size: number) => size * 0.3);

  /* ---------- paints ---------- */
  function paintOf(p: Paint | undefined, off: number[]): any {
    const base = deep(PD.fill.def);
    if (!p || p.type === 'none') return { ...base, type: 'none' };
    if (p.type === 'solid') return { ...base, type: 'solid', color: rgba(p.color, p.alpha ?? 1) };
    if (p.type === 'linear' || p.type === 'radial') {
      const k = p.opacity ?? 1;
      const stops = (p.stops.length ? p.stops : [{ offset: 0, color: '#808080', alpha: 1 }]).map((s) => [s.offset, rgba(s.color, (s.alpha ?? 1) * k)]);
      if (stops.length < 2) stops.push([1, (stops[0][1] as number[]).slice()]);
      let type: string = p.type, p0: number[], p1: number[];
      if (p.type === 'radial') {
        p0 = [p.cx, p.cy]; p1 = [p.cx + p.r, p.cy];
        if (Math.hypot(p.fx - p.cx, p.fy - p.cy) > 0.5) notes.add('A radial gradient’s off-center focus was centered');
      } else {
        p0 = [p.x1, p.y1]; p1 = [p.x2, p.y2];
        const kind = p.kind ?? 'linear';
        if (kind === 'conic') type = 'angular';
        else if (kind === 'diamond') type = 'diamond';
        else if (kind !== 'linear') notes.add(`A ${kind} gradient became a linear one`);
      }
      p0 = [round(p0[0] - off[0]), round(p0[1] - off[1])];
      p1 = [round(p1[0] - off[0]), round(p1[1] - off[1])];
      const angle = Math.round((Math.atan2(p1[0] - p0[0], -(p1[1] - p0[1])) * 180) / Math.PI);
      return { type, color: (stops[0][1] as number[]).slice(), stops, angle: (angle + 360) % 360, p0, p1 };
    }
    if (p.type === 'pattern') { notes.add('Pattern fills became plain colors'); return { ...base, type: 'solid', color: p.preset ? rgba(p.preset.fg, p.opacity ?? 1) : gray.slice() }; }
    if (p.type === 'mesh') {
      notes.add('Mesh gradients became their average color');
      const cs = p.colors.map((c, i) => rgba(c, p.alphas?.[i] ?? 1)), n = cs.length || 1;
      return { ...base, type: 'solid', color: [0, 1, 2, 3].map((j) => round(cs.reduce((a, c) => a + c[j], 0) / n)) };
    }
    notes.add('Picture fills became gray');
    return { ...base, type: 'solid', color: gray.slice() };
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
    for (const x of st.fills ?? []) {
      const added = addPaint(L, 'fill', paintOf(x.paint, off));
      if (x.hidden) added.hidden = true;
    }
    for (const x of st.strokes ?? []) {
      const added = addPaint(L, 'stroke', paintOf(x.paint, off), round(x.width ?? st.strokeWidth ?? 1));
      if (x.hidden) added.hidden = true;
      if (x.align) added.align = x.align;
      if (x.cap) added.cap = x.cap;
      if (x.join) added.join = x.join;
      if (x.miter) added.miter = x.miter;
      if (x.under !== undefined) added.under = x.under;
    }
    if (st.fillFx?.length || st.strokeFx?.length) notes.add('Per-paint effects (Appearance) are not imported');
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
      if (st.blur > 0) { L.fx = { blur: true }; for (const name of layerPropNames(L)) if (!L.props[name]) L.props[name] = { v: deep(PD[name].def) }; setStatic(L, 'blurAmt', round(st.blur * 2)); }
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
    if (n.style.fill.type === 'none' && !n.style.fills?.length) { place(stroke, n); return [stroke]; }
    // Fill underneath, the outline on top, moving together in one group.
    const group = base('null', n);
    place(group, n);
    const fill = pathLayer({ ...n, name: `${n.name} fill`, style: { ...n.style, stroke: { type: 'none' }, strokes: [], opacity: 1, blendMode: 'normal', blur: 0 }, transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0, pivotY: 0 }, visible: true, locked: false } as VNode, d);
    const top = stroke;
    top.name = `${n.name} stroke`; top.visible = true; top.locked = false; top.blend = 'normal';
    delete top.fx; setStatic(top, 'opacity', 100);
    top.parent = fill.parent = group.id;
    return [group, top, fill];
  }

  function textLayers(n: VNode & { type: 'text' }): any[] {
    if (n.onPath || n.runs?.length || effectsOn(n) || varied(n)) {
      const d = inkGeometry(store, n.id);
      if (d?.length) {
        notes.add('Text on a path, with mixed styles or with effects became outlines');
        const L = pathLayer(n, d);
        L.fillRule = 'evenodd';
        return [L];
      }
    }
    const L = base('text', n, {
      text: shownText(n), font: n.fontFamily, weight: n.fontWeight, italic: n.fontStyle === 'italic',
      align: n.align === 'middle' ? 'center' : n.align === 'end' ? 'right' : 'left', lineHeight: n.lineHeight,
    });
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
    switch (n.type) {
      case 'layer': case 'group': {
        const g = base('null', n, { collapsed: n.expanded === false });
        place(g, n);
        const kids = n.children.map((id) => doc.nodes[id]).filter(Boolean);
        if (n.type === 'group' && n.clip && kids.length > 1) {
          // The top object clips the others: MotionForge's mask.
          if (n.clip === 'mask') notes.add('Luminance masks became shape (alpha) masks');
          const top = kids[kids.length - 1];
          const mask = convert(n.clip === 'clip' ? ({ ...top, style: { ...top.style, fill: { type: 'solid', color: '#ffffff', alpha: 1 }, fills: [], stroke: { type: 'none' }, strokes: [], opacity: 1, blur: 0, blendMode: 'normal' } } as VNode) : top, depth + 1);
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
          else style.blur = n.style.blur;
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
    const d = nodeGeometry(store, n.id);
    if (!d?.length) { notes.add(`“${n.name}” has nothing to draw and was left out`); return []; }
    if (effectsOn(n)) notes.add('Path effects were applied (baked into the outlines)');
    if (varied(n)) return widthLayers(n, d);
    const L = pathLayer(n, d);
    if (n.type === 'boolean' || n.type === 'offset') L.fillRule = 'evenodd';
    return [L];
  }
  /** Put a converted node's own layer (the first) into a group; its descendants already point at it. */
  function adopt(made: any[], parent: string) {
    if (made[0]) made[0].parent = parent;
    return made;
  }

  const roots = doc.root.map((id) => doc.nodes[id]).filter(Boolean);
  const layers = [...roots].reverse().flatMap((n) => convert(n, 0));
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
    layers, images, bounds, notes: [...notes],
  };
}
