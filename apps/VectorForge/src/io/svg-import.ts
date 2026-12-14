import type { Constraints } from '../core/model/types';
import { apply, identity, matrixToTransform, multiply, rotate, scale, transformToMatrix, translate, type Mat, type Rect, type Vec } from '../core/math/matrix';
import { settleScales } from '../core/scale';
import { registerMarker, type CustomMarker, type MarkerKind } from '../core/geometry/markers';
import { parsePaintOrder } from '../core/model/paintorder';
import { createDocument, createNode, defaultStyle, none, solid, uid } from '../core/model/factory';
import type { Store } from '../core/model/store';
import type { BlendMode, GradientStop, LayerNode, Paint, PathData, Style, TextNode, VDocument, VNode } from '../core/model/types';
import { parsePathData } from '../core/geometry/svgpath';
import { anchor, ellipsePath, pathBounds, rectPath, transformPath } from '../core/geometry/path';
import { textLayout } from '../core/geometry/compute';
import { runsOrNone, type CharStyle } from '../core/geometry/richtext';
import { parseColor } from '../core/renderer/paint';
import { centerPivot } from '../core/commands';

const INK = 'http://www.inkscape.org/namespaces/inkscape';
const SODI = 'http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd';
const XLINK = 'http://www.w3.org/1999/xlink';

export function parseTransformAttr(s: string | null): Mat {
  let m = identity();
  if (!s) return m;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let r: RegExpExecArray | null;
  while ((r = re.exec(s))) {
    const a = r[2].split(/[\s,]+/).filter(Boolean).map(Number);
    let t: Mat = identity();
    switch (r[1]) {
      case 'matrix': t = [a[0], a[1], a[2], a[3], a[4], a[5]]; break;
      case 'translate': t = translate(a[0] || 0, a[1] || 0); break;
      case 'scale': t = scale(a[0], a[1] ?? a[0]); break;
      case 'rotate': t = a.length >= 3 ? multiply(translate(a[1], a[2]), multiply(rotate(a[0]), translate(-a[1], -a[2]))) : rotate(a[0]); break;
      case 'skewX': t = [1, 0, Math.tan((a[0] * Math.PI) / 180), 1, 0, 0]; break;
      case 'skewY': t = [1, Math.tan((a[0] * Math.PI) / 180), 0, 1, 0, 0]; break;
    }
    m = multiply(m, t);
  }
  return m;
}

const hasSkew = (m: Mat) => Math.abs(m[0] * m[2] + m[1] * m[3]) > 1e-6 * Math.max(1, Math.hypot(m[0], m[1]) * Math.hypot(m[2], m[3]));

export function parseLength(v: string | null | undefined, ref = 100): number | null {
  if (v == null || v === '') return null;
  const m = String(v).trim().match(/^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*(px|pt|pc|mm|cm|in|em|ex|%)?$/i);
  if (!m) return null;
  const n = parseFloat(m[1]);
  switch ((m[2] || '').toLowerCase()) {
    case 'pt': return n * (96 / 72);
    case 'pc': return n * 16;
    case 'mm': return n * (96 / 25.4);
    case 'cm': return n * (96 / 2.54);
    case 'in': return n * 96;
    case 'em': return n * 16;
    case 'ex': return n * 8;
    case '%': return (n / 100) * ref;
    default: return n;
  }
}

type StyleMap = Record<string, string>;
const INHERITED = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-opacity', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'paint-order', 'marker', 'marker-start', 'marker-mid', 'marker-end', 'stroke-dasharray', 'font-size', 'font-family', 'font-weight', 'font-style', 'text-anchor', 'letter-spacing', 'line-height', 'color', 'visibility', 'image-rendering'];
const PROPS = [...INHERITED, 'opacity', 'display', 'mix-blend-mode', 'filter', 'stop-color', 'stop-opacity', 'text-decoration'];

function parseStyleAttr(s: string | null): StyleMap {
  const out: StyleMap = {};
  if (!s) return out;
  for (const part of s.split(';')) {
    const i = part.indexOf(':');
    if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim().replace(/\s*!important$/, '');
  }
  return out;
}

interface Ctx {
  inherited: StyleMap;
  defs: Map<string, Element>;
  classRules: Map<string, StyleMap>;
  doc: VDocument;
  nodes: VNode[];
}

/** Presentation attributes < CSS class rules < style attribute. */
function ownStyle(el: Element, ctx: Ctx): StyleMap {
  const out: StyleMap = {};
  for (const p of PROPS) { const v = el.getAttribute(p); if (v != null) out[p] = v.trim(); }
  const cls = el.getAttribute('class');
  if (cls) for (const c of cls.split(/\s+/)) Object.assign(out, ctx.classRules.get(c) ?? {});
  const tagRule = ctx.classRules.get(`tag:${el.localName}`);
  if (tagRule) Object.assign(out, tagRule);
  Object.assign(out, parseStyleAttr(el.getAttribute('style')));
  return out;
}

function parseClassRules(svg: Element): Map<string, StyleMap> {
  const map = new Map<string, StyleMap>();
  for (const st of Array.from(svg.getElementsByTagName('style'))) {
    const css = (st.textContent ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
    const re = /([^{}]+)\{([^}]*)\}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(css))) {
      const decl = parseStyleAttr(m[2]);
      for (const sel of m[1].split(',').map((x) => x.trim())) {
        if (/^\.[\w-]+$/.test(sel)) map.set(sel.slice(1), { ...(map.get(sel.slice(1)) ?? {}), ...decl });
        else if (/^[a-z]+$/i.test(sel)) map.set(`tag:${sel}`, { ...(map.get(`tag:${sel}`) ?? {}), ...decl });
      }
    }
  }
  return map;
}

function refId(v: string | null | undefined): string | null {
  if (!v) return null;
  const m = v.match(/url\(\s*['"]?#([^'")]+)['"]?\s*\)/) ?? v.match(/^#(.+)$/);
  return m ? m[1] : null;
}

function href(el: Element): string | null {
  return el.getAttribute('href') ?? el.getAttributeNS(XLINK, 'href') ?? el.getAttribute('xlink:href');
}

function gradientStops(el: Element, ctx: Ctx, seen = new Set<Element>()): GradientStop[] {
  const stops = Array.from(el.children).filter((c) => c.localName === 'stop');
  if (stops.length) {
    return stops.map((s) => {
      const st = ownStyle(s, ctx);
      const off = s.getAttribute('offset') ?? '0';
      const offset = off.endsWith('%') ? parseFloat(off) / 100 : parseFloat(off) || 0;
      const c = parseColor(st['stop-color'] ?? 'black') ?? { color: '#000000', alpha: 0 };
      return { offset, color: c.color, alpha: c.alpha * (st['stop-opacity'] !== undefined ? parseFloat(st['stop-opacity']) : 1) };
    });
  }
  const ref = refId(href(el));
  const target = ref ? ctx.defs.get(ref) : null;
  if (target && !seen.has(target)) { seen.add(target); return gradientStops(target, ctx, seen); }
  return [];
}

/** Gradient attribute lookup following xlink:href inheritance. */
function gAttr(el: Element, name: string, ctx: Ctx, depth = 0): string | null {
  const v = el.getAttribute(name);
  if (v != null || depth > 8) return v;
  const ref = refId(href(el));
  const t = ref ? ctx.defs.get(ref) : null;
  return t ? gAttr(t, name, ctx, depth + 1) : null;
}

function resolvePaint(v: string | undefined, opacity: number, ctx: Ctx, bbox: Rect | null, offset: Vec, currentColor: string): Paint {
  if (!v || v === 'none' || v === 'transparent') return none();
  const ref = /url\(/.test(v) ? refId(v) : null;
  if (ref) {
    const g = ctx.defs.get(ref);
    if (g && (g.localName === 'linearGradient' || g.localName === 'radialGradient')) {
      const stops = gradientStops(g, ctx).map((s) => ({ ...s, alpha: s.alpha * opacity }));
      if (!stops.length) return none();
      if (stops.length === 1) return solid(stops[0].color, stops[0].alpha);
      const units = gAttr(g, 'gradientUnits', ctx) ?? 'objectBoundingBox';
      const gt = parseTransformAttr(gAttr(g, 'gradientTransform', ctx));
      const bb = bbox ?? { x: 0, y: 0, w: 1, h: 1 };
      const toUser = (u: number, w: number): Vec => {
        const p = apply(gt, { x: u, y: w });
        return units === 'userSpaceOnUse' ? p : { x: bb.x + p.x * bb.w, y: bb.y + p.y * bb.h };
      };
      const L = (p: Vec): Vec => ({ x: p.x - offset.x, y: p.y - offset.y });
      const num = (name: string, def: string, ref = 1) => parseLength(gAttr(g, name, ctx) ?? def, units === 'userSpaceOnUse' ? ref : 1) ?? 0;
      const frac = (name: string, def: string) => { const raw = gAttr(g, name, ctx) ?? def; return raw.endsWith('%') ? parseFloat(raw) / 100 : parseFloat(raw); };
      if (g.localName === 'linearGradient') {
        const a = L(toUser(units === 'userSpaceOnUse' ? num('x1', '0') : frac('x1', '0%'), units === 'userSpaceOnUse' ? num('y1', '0') : frac('y1', '0%')));
        const b = L(toUser(units === 'userSpaceOnUse' ? num('x2', '100%', bb.w) : frac('x2', '100%'), units === 'userSpaceOnUse' ? num('y2', '0') : frac('y2', '0%')));
        return { type: 'linear', x1: a.x, y1: a.y, x2: b.x, y2: b.y, stops };
      }
      const cxv = units === 'userSpaceOnUse' ? num('cx', '50%', bb.w) : frac('cx', '50%');
      const cyv = units === 'userSpaceOnUse' ? num('cy', '50%', bb.h) : frac('cy', '50%');
      const rv = units === 'userSpaceOnUse' ? num('r', '50%', Math.hypot(bb.w, bb.h) / Math.SQRT2) : frac('r', '50%');
      const fxRaw = gAttr(g, 'fx', ctx), fyRaw = gAttr(g, 'fy', ctx);
      const fxv = fxRaw == null ? cxv : units === 'userSpaceOnUse' ? num('fx', '0') : frac('fx', '0');
      const fyv = fyRaw == null ? cyv : units === 'userSpaceOnUse' ? num('fy', '0') : frac('fy', '0');
      const c = L(toUser(cxv, cyv)), f = L(toUser(fxv, fyv));
      const edge = toUser(cxv + rv, cyv), edge2 = toUser(cxv, cyv + rv), cu = toUser(cxv, cyv);
      const r = (Math.hypot(edge.x - cu.x, edge.y - cu.y) + Math.hypot(edge2.x - cu.x, edge2.y - cu.y)) / 2;
      return { type: 'radial', cx: c.x, cy: c.y, r, fx: f.x, fy: f.y, stops };
    }
    // Patterns/unsupported paint servers → fallback color (after url) or gray.
    const fb = v.replace(/url\([^)]*\)/, '').trim();
    const c = fb ? parseColor(fb) : { color: '#808080', alpha: 1 };
    return c ? solid(c.color, c.alpha * opacity) : none();
  }
  if (v === 'currentColor') v = currentColor;
  // CMYK: "#rrggbb icc-color(name, c, m, y, k)" or "device-cmyk(c m y k)".
  const icc = /icc-color\(\s*[^,]+,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/.exec(v);
  const dev = /device-cmyk\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)/.exec(v);
  const m = icc ?? dev;
  if (m) {
    const q = m.slice(1, 5).map((x) => (x.endsWith('%') ? parseFloat(x) : parseFloat(x) * 100)) as [number, number, number, number];
    const base = parseColor(v.replace(/icc-color\([^)]*\)|device-cmyk\([^)]*\)/g, '').trim());
    const rgb = q.slice(0, 3).map((c) => Math.round(255 * (1 - c / 100) * (1 - q[3] / 100)));
    const hex = base?.color ?? `#${rgb.map((x) => x.toString(16).padStart(2, '0')).join('')}`;
    return { type: 'solid', color: hex, alpha: (base?.alpha ?? 1) * opacity, cmyk: q };
  }
  const c = parseColor(v);
  return c ? solid(c.color, c.alpha * opacity) : none();
}

function styleFrom(st: StyleMap, ctx: Ctx, bbox: Rect | null, offset: Vec): Style {
  const fo = st['fill-opacity'] !== undefined ? parseFloat(st['fill-opacity']) : 1;
  const so = st['stroke-opacity'] !== undefined ? parseFloat(st['stroke-opacity']) : 1;
  const currentColor = st['color'] ?? '#000000';
  const dash = st['stroke-dasharray'] && st['stroke-dasharray'] !== 'none' ? st['stroke-dasharray'].split(/[\s,]+/).map((x) => parseLength(x) ?? 0) : [];
  let blur = 0, blurY: number | undefined;
  const fid = refId(st['filter']);
  if (fid) {
    const f = ctx.defs.get(fid);
    const gb = f?.getElementsByTagName('feGaussianBlur')[0];
    if (gb) { const sd = (gb.getAttribute('stdDeviation') ?? '0').trim().split(/[\s,]+/).map(parseFloat); blur = sd[0] || 0; if (sd.length > 1 && sd[1] !== sd[0]) blurY = sd[1] || 0; }
  }
  const blend = (st['mix-blend-mode'] ?? 'normal') as BlendMode;
  // Markers written by VectorForge (its <marker>s say which they are).
  const markers: Partial<Style> = {};
  for (const [key, attr] of [['markerStart', 'marker-start'], ['markerMid', 'marker-mid'], ['markerEnd', 'marker-end']] as const) {
    const ref = refId(st[attr] ?? st['marker']), def = ref ? ctx.defs.get(ref) : null, kind = def?.getAttribute('data-vf-marker') as MarkerKind | null;
    if (!def || !kind) continue;
    const custom = def.getAttribute('data-vf-marker-def');
    if (custom && kind.startsWith('custom:')) { try { registerMarker(kind.slice(7), JSON.parse(custom) as CustomMarker); } catch { continue; } }
    markers[key] = kind;
    const sc = parseFloat(def.getAttribute('data-vf-scale') ?? '1');
    if (sc > 0 && sc !== 1) markers.markerScale = sc;
    const adj = def.getAttribute('data-vf-adjust');
    if (adj) { try { markers.markerAdjust = { ...(markers.markerAdjust ?? {}), [key === 'markerStart' ? 'start' : key === 'markerMid' ? 'mid' : 'end']: JSON.parse(adj) }; } catch { /* ignore */ } }
  }
  return defaultStyle({
    ...markers,
    fill: resolvePaint(st['fill'] ?? 'black', fo, ctx, bbox, offset, currentColor),
    stroke: resolvePaint(st['stroke'] ?? 'none', so, ctx, bbox, offset, currentColor),
    strokeWidth: parseLength(st['stroke-width']) ?? 1,
    lineCap: (st['stroke-linecap'] as CanvasLineCap) ?? 'butt',
    lineJoin: (st['stroke-linejoin'] === 'arcs' || st['stroke-linejoin'] === 'miter-clip' ? 'miter' : st['stroke-linejoin'] as CanvasLineJoin) ?? 'miter',
    miterLimit: parseFloat(st['stroke-miterlimit'] ?? '4') || 4,
    dash: dash.length % 2 ? [...dash, ...dash] : dash,
    fillRule: st['fill-rule'] === 'evenodd' ? 'evenodd' : 'nonzero',
    opacity: st['opacity'] !== undefined ? Math.max(0, Math.min(1, parseFloat(st['opacity']))) : 1,
    blendMode: blend,
    blur,
    ...(blurY !== undefined ? { blurY } : {}),
    ...(parsePaintOrder(st['paint-order']) ? { paintOrder: parsePaintOrder(st['paint-order']) } : {}),
  });
}

function pointsAttr(s: string | null): Vec[] {
  const n = (s ?? '').split(/[\s,]+/).filter(Boolean).map(Number);
  const out: Vec[] = [];
  for (let i = 0; i + 1 < n.length; i += 2) out.push({ x: n[i], y: n[i + 1] });
  return out;
}

function assignTransform(node: VNode, m: Mat) { node.transform = matrixToTransform(m, 0, 0); }

/** Convert one element (recursively), including its clip-path / mask (as an Inkscape-style clip or mask group). */
function convert(el: Element, ctx: Ctx, parentStyle: StyleMap, isRootLevel: boolean, useDepth = 0): VNode | null {
  const n = convertEl(el, ctx, parentStyle, isRootLevel, useDepth);
  if (!n || n.type === 'layer') return n;
  const own = ownStyle(el, ctx);
  for (const kind of ['clip', 'mask'] as const) {
    const attr = kind === 'clip' ? 'clip-path' : 'mask';
    const ref = refId(el.getAttribute(attr) ?? own[attr]);
    const def = ref ? ctx.defs.get(ref) : null;
    if (!def || useDepth > 6) continue;
    const parts: VNode[] = [];
    for (const c of Array.from(def.children)) { const p = convertEl(c, ctx, kind === 'clip' ? { fill: '#000000' } : {}, false, useDepth + 1); if (p) parts.push(p); }
    if (!parts.length) continue;
    let src = parts[0];
    if (parts.length > 1) { const sg = createNode({ type: 'group', name: kind === 'clip' ? 'Clip path' : 'Mask' }); sg.children = parts.map((p) => { p.parent = sg.id; return p.id; }); ctx.nodes.push(sg); src = sg; }
    // The clip lives in the element's user space: the group takes the element's transform.
    const g = createNode({ type: 'group', name: kind === 'clip' ? 'Clip group' : 'Mask group' }) as Extract<VNode, { type: 'group' }>;
    g.clip = kind;
    g.transform = { ...n.transform };
    n.transform = { ...n.transform, x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0, pivotY: 0 };
    n.parent = g.id; src.parent = g.id;
    g.children = [n.id, src.id];
    ctx.nodes.push(g);
    return g;
  }
  return n;
}

function convertEl(el: Element, ctx: Ctx, parentStyle: StyleMap, isRootLevel: boolean, useDepth = 0): VNode | null {
  const tag = el.localName;
  if (['defs', 'metadata', 'title', 'desc', 'style', 'script', 'clipPath', 'mask', 'linearGradient', 'radialGradient', 'pattern', 'filter', 'symbol', 'marker', 'namedview'].includes(tag)) return null;
  if (el.namespaceURI === SODI || el.namespaceURI === INK) return null;
  const own = ownStyle(el, ctx);
  const st: StyleMap = {};
  for (const k of INHERITED) if (parentStyle[k] !== undefined) st[k] = parentStyle[k];
  Object.assign(st, own);
  // Non-inherited props only from own element
  for (const k of ['opacity', 'display', 'mix-blend-mode', 'filter']) { if (own[k] !== undefined) st[k] = own[k]; else delete st[k]; }
  const m = parseTransformAttr(el.getAttribute('transform'));
  const label = el.getAttributeNS(INK, 'label') ?? el.getAttribute('inkscape:label') ?? el.getAttribute('id') ?? undefined;
  const hidden = st['display'] === 'none' || st['visibility'] === 'hidden';
  const locked = (el.getAttributeNS(SODI, 'insensitive') ?? el.getAttribute('sodipodi:insensitive')) === 'true';
  const finish = (n: VNode) => {
    if (label) n.name = label;
    const cons = el.getAttribute('data-vf-constraints')?.split(',');
    if (cons?.length === 2) n.constraints = { h: cons[0] as Constraints['h'], v: cons[1] as Constraints['v'] };
    n.visible = !hidden;
    n.locked = locked;
    ctx.nodes.push(n);
    return n;
  };
  const L = (name: string, ref = 100) => parseLength(el.getAttribute(name), ref) ?? 0;

  switch (tag) {
    case 'g': case 'svg': case 'a': case 'switch': {
      const isLayer = isRootLevel && (el.getAttributeNS(INK, 'groupmode') ?? el.getAttribute('inkscape:groupmode')) === 'layer';
      const g = createNode({ type: isLayer ? 'layer' : 'group' });
      g.style = { ...g.style, opacity: st['opacity'] !== undefined ? parseFloat(st['opacity']) : 1, blendMode: (st['mix-blend-mode'] ?? 'normal') as BlendMode };
      const fid = refId(st['filter']);
      if (fid) { const gb = ctx.defs.get(fid)?.getElementsByTagName('feGaussianBlur')[0]; if (gb) { const sd = (gb.getAttribute('stdDeviation') ?? '0').trim().split(/[\s,]+/).map(parseFloat); g.style.blur = sd[0] || 0; if (sd.length > 1 && sd[1] !== sd[0]) g.style.blurY = sd[1] || 0; } }
      let mm = m;
      if (tag === 'svg') mm = multiply(translate(L('x'), L('y')), m);
      assignTransform(g, mm);
      const kids: string[] = [];
      // A VectorForge frame: its box rect gives the frame's fill and stroke; a clip wrapper is unwrapped.
      const fr = el.getAttribute('data-vf-frame');
      let frameKids = Array.from(el.children);
      if (fr && g.type === 'group') {
        try { g.frame = JSON.parse(fr); } catch { /* not a frame */ }
        const boxEl = frameKids.find((c) => c.getAttribute('data-vf-frame-box'));
        if (boxEl && g.frame) {
          const b = convert(boxEl, ctx, st, false, useDepth);
          if (b) { g.style = { ...b.style, opacity: g.style.opacity, blendMode: g.style.blendMode, blur: g.style.blur, blurY: g.style.blurY }; ctx.nodes.splice(ctx.nodes.indexOf(b), 1); }
          frameKids = frameKids.filter((c) => c !== boxEl);
          if (frameKids.length === 1 && frameKids[0].localName === 'g' && frameKids[0].getAttribute('clip-path') && !frameKids[0].getAttribute('id')) frameKids = Array.from(frameKids[0].children);
        }
      }
      for (const c of frameKids) {
        const n = convert(c, ctx, st, false, useDepth);
        if (n) { n.parent = g.id; kids.push(n.id); }
      }
      g.children = kids;
      return finish(g);
    }
    case 'use': {
      if (useDepth > 6) return null;
      const ref = refId(href(el));
      const target = ref ? ctx.defs.get(ref) : null;
      if (!target) return null;
      const g = createNode({ type: 'group', name: `Clone of ${ref}` });
      assignTransform(g, multiply(m, translate(L('x'), L('y'))));
      g.style.opacity = st['opacity'] !== undefined ? parseFloat(st['opacity']) : 1;
      const inner = target.localName === 'symbol' ? (() => {
        const sg = createNode({ type: 'group', name: ref! });
        const kids: string[] = [];
        for (const c of Array.from(target.children)) { const n = convert(c, ctx, { ...st, ...ownStyle(target, ctx) }, false, useDepth + 1); if (n) { n.parent = sg.id; kids.push(n.id); } }
        sg.children = kids;
        ctx.nodes.push(sg);
        return sg;
      })() : convert(target, ctx, st, false, useDepth + 1);
      if (!inner) return null;
      inner.parent = g.id;
      g.children = [inner.id];
      return finish(g);
    }
    case 'path': case 'line': case 'polyline': case 'polygon': {
      let d: PathData;
      if (tag === 'path') d = parsePathData(el.getAttribute('d') ?? '');
      else if (tag === 'line') d = [{ closed: false, nodes: [anchor(L('x1'), L('y1')), anchor(L('x2'), L('y2'))] }];
      else d = [{ closed: tag === 'polygon', nodes: pointsAttr(el.getAttribute('points')).map((p) => anchor(p.x, p.y)) }];
      if (!d.length) return null;
      const bb = pathBounds(d);
      const node = createNode({ type: 'path', d, style: styleFrom(st, ctx, bb, { x: 0, y: 0 }) });
      if (hasSkew(m)) { node.d = transformPath(d, m); bakeGradient(node.style, m); }
      else assignTransform(node, m);
      return finish(node);
    }
    case 'rect': {
      const x = L('x'), y = L('y'), w = L('width', ctx.doc.width), h = L('height', ctx.doc.height);
      if (w <= 0 || h <= 0) return null;
      let rx = parseLength(el.getAttribute('rx')), ry = parseLength(el.getAttribute('ry'));
      if (rx == null) rx = ry ?? 0;
      const r = Math.min(rx, w / 2, h / 2);
      const node = createNode({ type: 'rect', w, h, radius: [r, r, r, r], style: styleFrom(st, ctx, { x, y, w, h }, { x, y }) });
      assignTransform(node, multiply(m, translate(x, y)));
      if (hasSkew(m)) return finish(skewToPath(node, multiply(m, translate(x, y))));
      return finish(node);
    }
    case 'circle': case 'ellipse': {
      const cx = L('cx'), cy = L('cy');
      const rx = tag === 'circle' ? L('r') : L('rx'), ry = tag === 'circle' ? L('r') : L('ry') || rx;
      if (rx <= 0 || ry <= 0) return null;
      const node = createNode({ type: 'ellipse', w: rx * 2, h: ry * 2, style: styleFrom(st, ctx, { x: cx - rx, y: cy - ry, w: rx * 2, h: ry * 2 }, { x: cx - rx, y: cy - ry }) });
      assignTransform(node, multiply(m, translate(cx - rx, cy - ry)));
      if (hasSkew(m)) return finish(skewToPath(node, multiply(m, translate(cx - rx, cy - ry))));
      return finish(node);
    }
    case 'image': {
      const src = href(el);
      if (!src) return null;
      const x = L('x'), y = L('y'), w = L('width'), h = L('height');
      const asset = uid('a');
      ctx.doc.assets[asset] = src;
      const node = createNode({ type: 'image', w: w || 100, h: h || 100, asset, smoothing: !/pixelated|optimizeSpeed|crisp-edges/i.test(st['image-rendering'] ?? '') });
      node.style = { ...node.style, fill: none(), opacity: st['opacity'] !== undefined ? parseFloat(st['opacity']) : 1 };
      assignTransform(node, multiply(m, translate(x, y)));
      return finish(node);
    }
    case 'text': {
      const lines: string[] = [];
      let x = parseLength(el.getAttribute('x')?.split(/[\s,]+/)[0]) ?? 0;
      let y = parseLength(el.getAttribute('y')?.split(/[\s,]+/)[0]) ?? 0;
      const tspans = Array.from(el.children).filter((c) => c.localName === 'tspan');
      // Styled pieces inside the lines (our own export, Inkscape's) become rich text runs.
      const raw: { fill?: string; weight?: string; italic?: string; under?: boolean }[] = [];
      const walk = (nd: Node, inh: (typeof raw)[number]) => {
        if (nd.nodeType === 3) { for (const _ of nd.nodeValue ?? '') raw.push(inh); return; }
        if (!(nd instanceof Element)) return;
        const o = nd.localName === 'tspan' ? ownStyle(nd, ctx) : {};
        const deco = o['text-decoration'] ?? o['text-decoration-line'];
        const next = { ...inh, ...(o['fill'] ? { fill: o['fill'] } : {}), ...(o['font-weight'] ? { weight: o['font-weight'] } : {}), ...(o['font-style'] ? { italic: o['font-style'] } : {}), ...(deco ? { under: /underline/.test(deco) } : {}) };
        nd.childNodes.forEach((c) => walk(c, next));
      };
      if (tspans.length && tspans.some((t) => (t.getAttributeNS(SODI, 'role') ?? t.getAttribute('sodipodi:role')) === 'line')) {
        tspans.forEach((t, i) => { if (i) raw.push({}); t.childNodes.forEach((c) => walk(c, {})); });
        for (const t of tspans) lines.push(t.textContent ?? '');
        const t0 = tspans[0];
        if (el.getAttribute('x') == null && t0.getAttribute('x')) x = parseLength(t0.getAttribute('x')) ?? 0;
        if (el.getAttribute('y') == null && t0.getAttribute('y')) y = parseLength(t0.getAttribute('y')) ?? 0;
        Object.assign(st, ownStyle(t0, ctx));
      } else {
        if (tspans[0] && el.getAttribute('x') == null) { x = parseLength(tspans[0].getAttribute('x')) ?? x; y = parseLength(tspans[0].getAttribute('y')) ?? y; Object.assign(st, ownStyle(tspans[0], ctx)); }
        lines.push((el.textContent ?? '').replace(/\s+/g, ' ').trim());
      }
      const fontSize = parseLength(st['font-size'] ?? '16') ?? 16;
      const lh = st['line-height'] ? (st['line-height'].endsWith('%') ? parseFloat(st['line-height']) / 100 : (parseLength(st['line-height']) ?? fontSize * 1.25) / (/[a-z]/i.test(st['line-height']) ? fontSize : 1)) : 1.25;
      const node = createNode({
        type: 'text', text: lines.join('\n'), fontSize,
        fontFamily: (st['font-family'] ?? 'sans-serif').replace(/^['"]|['"]$/g, ''),
        fontWeight: st['font-weight'] === 'bold' ? 700 : st['font-weight'] === 'normal' ? 400 : parseInt(st['font-weight'] ?? '400') || 400,
        fontStyle: st['font-style'] === 'italic' || st['font-style'] === 'oblique' ? 'italic' : 'normal',
        align: (st['text-anchor'] as TextNode['align']) ?? 'start',
        lineHeight: lh || 1.25,
        letterSpacing: parseLength(st['letter-spacing']) ?? 0,
        style: styleFrom(st, ctx, null, { x: 0, y: 0 }),
      }) as TextNode;
      if (raw.some((r) => r.fill || r.weight || r.italic || r.under) && raw.length === node.text.length) {
        const baseBold = node.fontWeight >= 600, w = (v: string) => (v === 'bold' || v === 'bolder' ? 700 : v === 'normal' || v === 'lighter' ? 400 : parseInt(v) || 400);
        node.runs = runsOrNone(raw.map((r): CharStyle => {
          const c: CharStyle = {};
          const col = r.fill ? parseColor(r.fill) : null;
          if (col) c.color = col.color;
          if (r.weight && (w(r.weight) >= 600) !== baseBold) c.bold = w(r.weight) >= 600;
          if (r.italic && (r.italic !== 'normal') !== (node.fontStyle === 'italic')) c.italic = r.italic !== 'normal';
          if (r.under) c.under = true;
          return c;
        }));
      }
      // Our text box origin is its top-left; SVG x/y is the anchor on the first baseline.
      const tmpWidth = Math.max(...node.text.split('\n').map((l) => l.length)) * fontSize * 0.55;
      const ax = node.align === 'middle' ? tmpWidth / 2 : node.align === 'end' ? tmpWidth : 0;
      const baseline = fontSize * (0.8 + (node.lineHeight - 1) / 2);
      assignTransform(node, multiply(m, translate(x - ax, y - baseline)));
      (node as TextNode & { _anchorFix?: number })._anchorFix = ax;
      return finish(node);
    }
    default:
      return null;
  }
}

function bakeGradient(style: Style, m: Mat) {
  for (const key of ['fill', 'stroke'] as const) {
    const p = style[key];
    if (p.type === 'linear') { const a = apply(m, { x: p.x1, y: p.y1 }), b = apply(m, { x: p.x2, y: p.y2 }); style[key] = { ...p, x1: a.x, y1: a.y, x2: b.x, y2: b.y }; }
    if (p.type === 'radial') { const c = apply(m, { x: p.cx, y: p.cy }), f = apply(m, { x: p.fx, y: p.fy }); style[key] = { ...p, cx: c.x, cy: c.y, fx: f.x, fy: f.y, r: p.r * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) }; }
  }
}

function skewToPath(node: VNode, m: Mat): VNode {
  if (node.type !== 'rect' && node.type !== 'ellipse') return node;
  const d = node.type === 'rect' ? rectPath(node.w, node.h, node.radius) : ellipsePath(node.w, node.h);
  const p = createNode({ type: 'path', name: node.name, d: transformPath(d, m), style: node.style });
  p.id = node.id;
  bakeGradient(p.style, m);
  return p;
}

/** Parse SVG text into a fresh document (layers preserved). Lossless if it carries VectorForge metadata. */
export function svgToDocument(text: string, name = 'Imported'): VDocument {
  const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
  const svg = parsed.documentElement;
  if (!svg || svg.localName !== 'svg' || parsed.getElementsByTagName('parsererror').length) throw new Error('Not a valid SVG file');

  const meta = svg.querySelector('metadata#vectorforge-project, metadata[id="vectorforge-project"]');
  if (meta?.textContent?.trim()) {
    try { const d = JSON.parse(meta.textContent) as VDocument; if (d.format === 'vectorforge') return d; } catch { /* fall through */ }
  }

  const doc = createDocument(name);
  doc.nodes = {}; doc.root = [];
  const vb = (svg.getAttribute('viewBox') ?? '').split(/[\s,]+/).filter(Boolean).map(Number);
  const w = parseLength(svg.getAttribute('width')) ?? (vb.length === 4 ? vb[2] : 512);
  const h = parseLength(svg.getAttribute('height')) ?? (vb.length === 4 ? vb[3] : 512);
  doc.width = Math.round(w * 1000) / 1000; doc.height = Math.round(h * 1000) / 1000;
  let rootM = identity();
  if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) rootM = multiply(scale(w / vb[2], h / vb[3]), translate(-vb[0], -vb[1]));

  const defs = new Map<string, Element>();
  for (const el of Array.from(svg.querySelectorAll('[id]'))) defs.set(el.getAttribute('id')!, el);
  const ctx: Ctx = { inherited: {}, defs, classRules: parseClassRules(svg), doc, nodes: [] };
  const rootStyle = ownStyle(svg, ctx);

  // Inkscape page background
  const nv = Array.from(svg.children).find((c) => c.localName === 'namedview');
  const pc = nv?.getAttribute('pagecolor');
  if (pc) { const c = parseColor(pc); if (c) doc.background = { color: c.color, alpha: parseFloat(nv!.getAttributeNS(INK, 'pageopacity') ?? nv!.getAttribute('inkscape:pageopacity') ?? '0') || 0 }; }
  // Guides
  for (const g of Array.from(nv?.children ?? []).filter((c) => c.localName === 'guide')) {
    const pos = (g.getAttribute('position') ?? '').split(',').map(Number), ori = (g.getAttribute('orientation') ?? '').split(',').map(Number);
    if (pos.length === 2 && ori.length === 2) {
      const p = apply(rootM, { x: pos[0], y: pos[1] });
      if (Math.abs(ori[1]) < 1e-6) doc.guides.push({ id: uid('g'), axis: 'x', pos: p.x });
      else if (Math.abs(ori[0]) < 1e-6) doc.guides.push({ id: uid('g'), axis: 'y', pos: doc.height - p.y }); // sodipodi guides are y-up
    }
  }

  let looseLayer: LayerNode | null = null;
  for (const c of Array.from(svg.children)) {
    const n = convert(c, ctx, rootStyle, true);
    if (!n) continue;
    if (n.type === 'layer') {
      n.parent = null;
      // Apply viewBox transform to layers.
      n.transform = matrixToTransform(multiply(rootM, matrixFromNode(n)), 0, 0);
      doc.root.push(n.id);
    } else {
      if (!looseLayer) { looseLayer = createNode({ type: 'layer', name: doc.root.length ? `Layer ${doc.root.length + 1}` : 'Layer 1' }); looseLayer.transform = matrixToTransform(rootM); ctx.nodes.push(looseLayer); doc.root.push(looseLayer.id); }
      n.parent = looseLayer.id;
      looseLayer.children.push(n.id);
    }
  }
  for (const n of ctx.nodes) doc.nodes[n.id] = n;
  if (!doc.root.length) { const l = createNode({ type: 'layer', name: 'Layer 1' }); doc.nodes[l.id] = l; doc.root.push(l.id); }
  return doc;
}

const matrixFromNode = (n: VNode) => transformToMatrix(n.transform);

/** Post-process: fix text anchors with real metrics and center pivots. */
export function finalizeImported(store: Store, ids: string[]) {
  for (const id of ids) {
    const n = store.get(id);
    if (!n) continue;
    if (n.type === 'text') {
      const fix = (n as TextNode & { _anchorFix?: number })._anchorFix;
      delete (n as TextNode & { _anchorFix?: number })._anchorFix;
      if (fix !== undefined && n.align !== 'start') {
        // Re-anchor using measured width now that a canvas is available.
        const real = textLayout(n).width;
        const ax = n.align === 'middle' ? real / 2 : real;
        const c = Math.cos((n.transform.rotation * Math.PI) / 180) * n.transform.scaleX, sn = Math.sin((n.transform.rotation * Math.PI) / 180) * n.transform.scaleX;
        store.update(id, { transform: { x: n.transform.x + (fix - ax) * c, y: n.transform.y + (fix - ax) * sn } }, true);
      }
    }
    if (n.type !== 'layer') centerPivot(store, id);
  }
}

/** Import SVG into the current document as a group in the active layer. */
export function importSVGInto(store: Store, text: string, name = 'Imported SVG'): string | null {
  const doc = svgToDocument(text, name);
  Object.assign(store.doc.assets, doc.assets);
  const parent = store.insertionParent();
  const group = createNode({ type: 'group', name });
  store.insert(group, parent);
  const created: string[] = [];
  for (const rid of doc.root) {
    const layer = doc.nodes[rid];
    const g = { ...layer, type: 'group', parent: group.id } as VNode;
    doc.nodes[rid] = g;
  }
  for (const n of Object.values(doc.nodes)) { store.doc.nodes[n.id] = n; created.push(n.id); }
  // An import comes in folded in the Layers panel: its group and every group inside it closed.
  group.expanded = false;
  for (const id of created) { const n = store.doc.nodes[id]; if (n && 'children' in n) (n as { expanded?: boolean }).expanded = false; }
  group.children = [...doc.root];
  store.changed(group.id);
  finalizeImported(store, created.reverse());
  // Scales the file carried go into the shapes, so their strokes aren't stretched.
  settleScales(store, [group.id]);
  centerPivot(store, group.id);
  store.emit('structure');
  return group.id;
}
