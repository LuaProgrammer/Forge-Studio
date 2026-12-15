// The Layers panel's search: plain words match names, and property queries (Roblox Studio's explorer filters, in
// plain words) match what objects are like. Terms are separated by spaces and all must match; `,` inside a value
// means "any of these"; a leading `-` or `!` turns a term around.
//   w>100  h<=20  x:0  size>50  area<1000  rotation!=0  opacity<100  fill:#ff0000  fill:none  stroke:gradient
//   sw>=2  type:rect,ellipse  name:icon  text:play  font:inter  nodes>20  is:locked  is:hidden  has:effects  -is:visible
import type { Store } from '@forge/drawing/model/store';
import type { Paint, VNode } from '@forge/drawing/model/types';
import { isContainer } from '@forge/drawing/model/types';
import { worldBounds } from '@forge/drawing/geometry/compute';

type Op = ':' | '=' | '!=' | '>' | '<' | '>=' | '<=';
interface Term { neg: boolean; key: string | null; op: Op; value: string }

/** Every key the search knows, with what it reads (the filter menu lists them). */
export const QUERY_KEYS: { key: string; alias?: string[]; kind: 'num' | 'text' | 'paint' | 'flag'; label: string; example: string }[] = [
  { key: 'name', kind: 'text', label: 'Name contains', example: 'name:button' },
  { key: 'type', kind: 'text', label: 'Kind (path, rect, ellipse, star, text, image, group, layer, boolean, clone…)', example: 'type:rect,ellipse' },
  { key: 'x', kind: 'num', label: 'Left edge on the page (px)', example: 'x<0' },
  { key: 'y', kind: 'num', label: 'Top edge on the page (px)', example: 'y>=100' },
  { key: 'w', alias: ['width'], kind: 'num', label: 'Width (px)', example: 'w>200' },
  { key: 'h', alias: ['height'], kind: 'num', label: 'Height (px)', example: 'h<=24' },
  { key: 'size', kind: 'num', label: 'The larger of width and height (px)', example: 'size<16' },
  { key: 'area', kind: 'num', label: 'Width × height (px²)', example: 'area>10000' },
  { key: 'rotation', alias: ['rot', 'angle'], kind: 'num', label: 'Rotation (degrees)', example: 'rotation!=0' },
  { key: 'opacity', kind: 'num', label: 'Opacity (%)', example: 'opacity<100' },
  { key: 'fill', kind: 'paint', label: 'Fill: a color, none, solid, gradient, pattern, image, mesh', example: 'fill:#ffffff' },
  { key: 'stroke', kind: 'paint', label: 'Stroke: a color, none, solid, gradient…', example: 'stroke:none' },
  { key: 'sw', alias: ['strokewidth'], kind: 'num', label: 'Stroke width (px)', example: 'sw>=2' },
  { key: 'blend', kind: 'text', label: 'Blend mode', example: 'blend:multiply' },
  { key: 'nodes', kind: 'num', label: 'Number of nodes (paths)', example: 'nodes>50' },
  { key: 'children', kind: 'num', label: 'Number of objects inside (groups, layers)', example: 'children=0' },
  { key: 'text', kind: 'text', label: 'Text contains', example: 'text:play' },
  { key: 'font', kind: 'text', label: 'Font family', example: 'font:inter' },
  { key: 'fontsize', kind: 'num', label: 'Font size (px)', example: 'fontsize>32' },
  { key: 'tag', kind: 'text', label: 'Color tag', example: 'tag:#ff4f4f' },
  { key: 'id', kind: 'text', label: 'Object id', example: 'id:n12' },
  { key: 'is', kind: 'flag', label: 'locked, hidden, visible, clipped, mask, live (a live shape), empty', example: 'is:hidden' },
  { key: 'has', kind: 'flag', label: 'fill, stroke, effects, blur, widths (variable width), corners, gradient, pattern, image', example: 'has:effects' },
];
const KEY_OF = new Map<string, string>();
for (const k of QUERY_KEYS) { KEY_OF.set(k.key, k.key); for (const a of k.alias ?? []) KEY_OF.set(a, k.key); }

/** Read a search into terms (unknown keys count as plain words). */
export function parseQuery(q: string): Term[] {
  const out: Term[] = [];
  for (let raw of q.trim().split(/\s+/).filter(Boolean)) {
    let neg = false;
    if (/^[-!]./.test(raw) && !/^-\d/.test(raw)) { neg = true; raw = raw.slice(1); }
    const m = /^([a-z]+)\s*(>=|<=|!=|=|:|>|<)(.*)$/i.exec(raw);
    const key = m ? KEY_OF.get(m[1].toLowerCase()) : undefined;
    if (m && key) out.push({ neg, key, op: m[2] as Op, value: m[3].toLowerCase() });
    else out.push({ neg, key: null, op: ':', value: raw.toLowerCase() });
  }
  return out;
}
/** Does the search use anything beyond plain words (the filter button lights up)? */
export const isPropertyQuery = (q: string) => parseQuery(q).some((t) => t.key !== null || t.neg);

const paintKind = (p: Paint | undefined): string => (!p ? 'none' : p.type === 'linear' || p.type === 'radial' ? 'gradient' : p.type);
function paintMatches(p: Paint | undefined, v: string): boolean {
  const kind = paintKind(p);
  if (['none', 'solid', 'gradient', 'pattern', 'image', 'mesh', 'linear', 'radial'].includes(v)) return v === kind || v === p?.type;
  const c = v.replace(/^#/, '');
  if (p?.type === 'solid') return p.color.replace('#', '').toLowerCase().startsWith(c);
  if (p?.type === 'linear' || p?.type === 'radial') return p.stops.some((s) => s.color.replace('#', '').toLowerCase().startsWith(c));
  return false;
}
function compare(a: number, op: Op, b: number): boolean {
  switch (op) {
    case '>': return a > b;
    case '<': return a < b;
    case '>=': return a >= b;
    case '<=': return a <= b;
    case '!=': return Math.abs(a - b) > 1e-6;
    default: return Math.abs(a - b) < 0.5 + 1e-6 * Math.abs(b);
  }
}
function textHas(s: string | undefined, op: Op, v: string): boolean {
  const t = (s ?? '').toLowerCase();
  if (op === '=') return t === v;
  if (op === '!=') return t !== v;
  return t.includes(v);
}
function flag(s: Store, n: VNode, v: string): boolean {
  const st = n.style;
  switch (v) {
    case 'locked': return s.isLocked(n.id);
    case 'hidden': return !s.isVisible(n.id);
    case 'visible': return s.isVisible(n.id);
    case 'clipped': case 'clip': return n.type === 'group' && n.clip === 'clip';
    case 'mask': return n.type === 'group' && n.clip === 'mask';
    case 'live': return n.type === 'path' && !!n.shape;
    case 'empty': return isContainer(n) && !n.children.length;
    case 'fill': return st.fill.type !== 'none';
    case 'stroke': return st.stroke.type !== 'none' && st.strokeWidth > 0;
    case 'effects': return !!n.effects?.some((e) => e.on) || !!st.fillFx?.length || !!st.strokeFx?.length;
    case 'blur': return st.blur > 0;
    case 'widths': return !!st.widthProfile?.length;
    case 'corners': return (n.type === 'rect' && n.radius.some((r) => r > 0)) || (n.type === 'path' && n.d.some((sp) => sp.nodes.some((a) => (a.r ?? 0) > 0)));
    case 'gradient': return paintKind(st.fill) === 'gradient' || paintKind(st.stroke) === 'gradient';
    case 'pattern': return st.fill.type === 'pattern' || st.stroke.type === 'pattern';
    case 'image': return n.type === 'image' || st.fill.type === 'image';
    default: return false;
  }
}

/** Does an object match every term? */
export function matchesQuery(s: Store, n: VNode, terms: Term[]): boolean {
  let box: { x: number; y: number; w: number; h: number } | null | undefined;
  const b = () => (box === undefined ? (box = worldBounds(s, n.id)) : box);
  for (const t of terms) {
    let ok: boolean;
    const vs = t.value.split(',').filter(Boolean);
    const any = (f: (v: string) => boolean) => (vs.length ? vs.some(f) : false);
    const num = (a: number | undefined) => a !== undefined && any((v) => { const x = parseFloat(v); return Number.isFinite(x) && compare(a, t.op, x); });
    switch (t.key) {
      case null: ok = n.name.toLowerCase().includes(t.value); break;
      case 'name': ok = any((v) => textHas(n.name, t.op, v)); break;
      case 'type': ok = any((v) => (t.op === '!=' ? n.type !== v : n.type === v || (v === 'shape' && n.type === 'path' && !!n.shape))); break;
      case 'x': ok = num(b()?.x); break;
      case 'y': ok = num(b()?.y); break;
      case 'w': ok = num(b()?.w); break;
      case 'h': ok = num(b()?.h); break;
      case 'size': { const r = b(); ok = num(r ? Math.max(r.w, r.h) : undefined); break; }
      case 'area': { const r = b(); ok = num(r ? r.w * r.h : undefined); break; }
      case 'rotation': ok = num(((n.transform.rotation % 360) + 360) % 360 > 180 ? (((n.transform.rotation % 360) + 360) % 360) - 360 : ((n.transform.rotation % 360) + 360) % 360); break;
      case 'opacity': ok = num(n.style.opacity * 100); break;
      case 'fill': ok = any((v) => paintMatches(n.style.fill, v)) !== (t.op === '!='); break;
      case 'stroke': ok = any((v) => paintMatches(n.style.stroke, v)) !== (t.op === '!='); break;
      case 'sw': ok = n.style.stroke.type !== 'none' && num(n.style.strokeWidth); break;
      case 'blend': ok = any((v) => textHas(n.style.blendMode, t.op, v)); break;
      case 'nodes': ok = n.type === 'path' && num(n.d.reduce((a, sp) => a + sp.nodes.length, 0)); break;
      case 'children': ok = isContainer(n) && num(n.children.length); break;
      case 'text': ok = n.type === 'text' && any((v) => textHas(n.text, t.op, v)); break;
      case 'font': ok = n.type === 'text' && any((v) => textHas(n.fontFamily, t.op, v)); break;
      case 'fontsize': ok = n.type === 'text' && num(n.fontSize); break;
      case 'tag': ok = any((v) => textHas(n.tag, t.op, v)); break;
      case 'id': ok = any((v) => textHas(n.id, t.op, v)); break;
      case 'is': case 'has': ok = any((v) => flag(s, n, v)) !== (t.op === '!='); break;
      default: ok = true;
    }
    if (ok === t.neg) return false;
  }
  return true;
}
