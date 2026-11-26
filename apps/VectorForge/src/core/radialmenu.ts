// The Radial Menu Generator (Extensions › Roblox › Radial Menu…): a live group that rebuilds its slices, sub rings and
// slice contents from a recipe (`GroupNode.radialMenu`), like a blend rebuilds its steps. Every slice has the same
// width and the same corners. Each slice can hold an icon, a label and a keybind badge (each optional, all on by
// default), upright by default or turned with the slice. Sub rings sit inside or outside the main ring and either
// have their own count, follow the main slices, or fly out under one slice. "Isolate slice" leaves only the first
// slice in a square the size of the whole menu with the menu's center in the middle, which is what a Roblox radial
// menu needs: one image, copied and turned by Rotation = 360 / count × i around its center.
// "Expand" drops the recipe: the pieces stay as ordinary paths, text and groups.
import type { Anchor, GroupNode, Paint, PathData, Style, TextNode, VNode } from './model/types';
import type { Store } from './model/store';
import { createNode } from './model/factory';
import { arcAnchors } from './geometry/path';
import { textLayout } from './geometry/compute';
import { parsePathData } from './geometry/svgpath';

const DEG = Math.PI / 180;

export interface SubRing {
  /** own: its own count and angles · aligned: the main ring's slices again · flyout: spread under one main slice. */
  kind: 'own' | 'aligned' | 'flyout';
  side: 'inner' | 'outer';
  /** Ring width and the space between it and the main ring (px). */
  thickness: number; distance: number;
  /** own / flyout: how many slices; own: where they start and how far they go. */
  count: number; startAngle: number; sweep: number;
  /** flyout: under which main slice (0-based). */
  slice: number;
  /** Icons and labels in its slices (sized to fit the ring): on/off, and per slice. */
  contents?: boolean; icons?: boolean; labels?: boolean; iconList?: string[]; labelList?: string[];
}

export interface RadialMenuSpec {
  count: number;
  /** Degrees, 0 = 12 o'clock, clockwise. */
  startAngle: number; sweep: number;
  inner: number; outer: number; gap: number;
  /** The same corners on every slice: the two outer and the two inner corners. */
  cornerOuter: number; cornerInner: number;
  fill: Paint; stroke: Paint; strokeWidth: number;
  // ── contents (each optional, all on by default)
  icons: boolean; labels: boolean; badges: boolean;
  /** upright (default) · follow: turned with the slice · readable: turned, but never upside down. */
  orient: 'upright' | 'follow' | 'readable';
  /** Where the contents sit between the inner and the outer edge, 0…1. */
  place: number;
  iconSize: number; iconColor: string;
  labelSize: number; labelColor: string; font: string; fontWeight: number;
  badgeSize: number; badgeFill: string; badgeColor: string;
  /** Per slice (index = slice): its label, icon name and badge text. */
  slices: { label?: string; icon?: string; badge?: string }[];
  rings: SubRing[];
  /** Only the first slice, in a square the size of the whole menu (Roblox). */
  isolate: boolean;
  /** With Isolate slice: keep its contents too (off: just the slice). */
  isolateContents: boolean;
  /** A highlighted slice (1-based; 0: none) for hover / selected mockups: its own fill and stroke, moved out a little. */
  highlight?: number; highlightFill?: Paint; highlightStroke?: Paint; highlightLift?: number;
}

export const DEFAULT_ICONS = ['star', 'swatches', 'layers', 'radial', 'transform', 'gradient', 'text', 'pen', 'bucket', 'eye', 'lock', 'settings'];

export function defaultRadialMenu(over: Partial<RadialMenuSpec> = {}): RadialMenuSpec {
  return {
    count: 8, startAngle: 0, sweep: 360, inner: 70, outer: 170, gap: 6, cornerOuter: 8, cornerInner: 6,
    fill: { type: 'solid', color: '#1f232b', alpha: 0.92 }, stroke: { type: 'solid', color: '#4c8dff', alpha: 1 }, strokeWidth: 2,
    icons: true, labels: true, badges: true, orient: 'upright', place: 0.5,
    iconSize: 28, iconColor: '#ffffff', labelSize: 13, labelColor: '#e8ecf2', font: 'Inter, system-ui, sans-serif', fontWeight: 600,
    badgeSize: 18, badgeFill: '#4c8dff', badgeColor: '#ffffff',
    slices: [], rings: [], isolate: false, isolateContents: false,
    highlight: 0, highlightFill: { type: 'solid', color: '#4c8dff', alpha: 0.95 }, highlightStroke: { type: 'solid', color: '#ffffff', alpha: 1 }, highlightLift: 8,
    ...over,
  };
}
export const defaultSubRing = (over: Partial<SubRing> = {}): SubRing => ({ kind: 'own', side: 'outer', thickness: 46, distance: 8, count: 12, startAngle: 0, sweep: 360, slice: 0, ...over });

/** Each slice's center angle (degrees, 0 = up, clockwise). */
export function sliceAngles(count: number, startAngle: number, sweep: number): number[] {
  const n = Math.max(1, Math.round(count)), span = sweep / n;
  return Array.from({ length: n }, (_, i) => startAngle + span * (i + 0.5));
}

/**
 * One slice: an annulus sector from `a0` to `a1` (degrees, 0 = up, clockwise) between radii `ri` and `ro`, with
 * parallel gap edges and live corners (`r` on its four corner anchors, so they stay editable after Expand).
 */
export function sliceGeometry(ri: number, ro: number, a0: number, a1: number, gap: number, cOuter: number, cInner: number): PathData {
  const Ro = Math.max(ro, ri + 0.01), Ri = Math.max(0, Math.min(ri, Ro - 0.01));
  const g = Math.max(0, gap) / 2;
  const s0 = (a0 - 90) * DEG, s1 = (a1 - 90) * DEG;
  const dO = g ? Math.asin(Math.min(1, g / Ro)) : 0;
  if (s1 - dO <= s0 + dO) return [];
  const outer = arcAnchors(0, 0, Ro, s0 + dO, s1 - dO);
  const nodes: Anchor[] = outer.map((a) => ({ ...a }));
  // Corner radii can't be larger than the slice allows.
  const side = Ro - Ri, arcO = (s1 - s0 - 2 * dO) * Ro;
  const rO = Math.max(0, Math.min(cOuter, side / 2, arcO / 2));
  nodes[0].r = rO; nodes[nodes.length - 1].r = rO;
  const dI = Ri > g + 1e-6 ? Math.asin(Math.min(1, g / Ri)) : 0;
  if (Ri > g + 1e-6 && s1 - dI > s0 + dI) {
    const inner = arcAnchors(0, 0, Ri, s1 - dI, s0 + dI).map((a) => ({ ...a }));
    const rI = Math.max(0, Math.min(cInner, side / 2, ((s1 - s0 - 2 * dI) * Ri) / 2));
    inner[0].r = rI; inner[inner.length - 1].r = rI;
    nodes.push(...inner);
  } else {
    // No room for an inner edge: the slice ends in a point (pie slice).
    const c = ((a0 + a1) / 2 - 90) * DEG, half = ((a1 - a0) / 2) * DEG;
    const r = g && Math.sin(half) > 1e-6 ? g / Math.sin(half) : 0;
    const ax = Math.cos(c) * r, ay = Math.sin(c) * r;
    nodes.push({ x: ax, y: ay, ix: ax, iy: ay, ox: ax, oy: ay, r: Math.min(cInner, side / 4) });
  }
  for (const a of nodes) if (a.r) a.cs = 'round';
  return [{ closed: true, nodes }];
}

/** The angles and radii of every ring's slices: the main ring first, then each sub ring. */
export function ringLayout(sp: RadialMenuSpec): { ring: number; index: number; a0: number; a1: number; ri: number; ro: number }[] {
  const out: { ring: number; index: number; a0: number; a1: number; ri: number; ro: number }[] = [];
  const n = Math.max(1, Math.round(sp.count)), span = sp.sweep / n;
  for (let i = 0; i < n; i++) out.push({ ring: 0, index: i, a0: sp.startAngle + span * i, a1: sp.startAngle + span * (i + 1), ri: sp.inner, ro: sp.outer });
  sp.rings.forEach((r, k) => {
    const ri = r.side === 'outer' ? sp.outer + r.distance : Math.max(0, sp.inner - r.distance - r.thickness);
    const ro = r.side === 'outer' ? ri + r.thickness : Math.max(0, sp.inner - r.distance);
    if (ro <= ri + 0.5) return;
    let start = r.startAngle, sweep = r.sweep, count = r.count;
    if (r.kind === 'aligned') { start = sp.startAngle; sweep = sp.sweep; count = n; }
    if (r.kind === 'flyout') { const i = Math.max(0, Math.min(n - 1, Math.round(r.slice))); start = sp.startAngle + span * i; sweep = span; }
    const m = Math.max(1, Math.round(count)), s = sweep / m;
    for (let j = 0; j < m; j++) out.push({ ring: k + 1, index: j, a0: start + s * j, a1: start + s * (j + 1), ri, ro });
  });
  return out;
}
/** The largest radius drawn (the isolate square is twice this). */
export function menuRadius(sp: RadialMenuSpec) {
  return Math.max(sp.outer + (sp.highlight ? sp.highlightLift ?? 0 : 0), ...ringLayout(sp).map((l) => l.ro)) + Math.max(0, sp.strokeWidth) / 2;
}

/** How content at slice angle `deg` turns. */
export function contentRotation(orient: RadialMenuSpec['orient'], deg: number) {
  if (orient === 'upright') return 0;
  const a = ((deg % 360) + 360) % 360;
  return orient === 'readable' && a > 90 && a < 270 ? a + 180 : a;
}

// ───────────── icons ─────────────
/** The app's icons as path parts (set by the UI: the icons live there). */
export interface IconPart { d: string; opacity: number; evenodd: boolean; stroke?: number }
let iconSource: ((name: string) => IconPart[] | null) | null = null;
export function setRadialIconSource(f: (name: string) => IconPart[] | null) { iconSource = f; }
/** Parse an icon's markup (24-unit glyphs: `<path d=… opacity=… fill-rule=… stroke-width=…/>`) into parts. */
export function iconParts(markup: string): IconPart[] {
  const out: IconPart[] = [];
  for (const m of markup.matchAll(/<path\b([^>]*)\/?>/g)) {
    const at = (k: string) => new RegExp(`\\b${k}="([^"]*)"`).exec(m[1])?.[1];
    const d = at('d'); if (!d) continue;
    const sw = at('stroke-width');
    out.push({ d, opacity: Number(at('opacity') ?? 1), evenodd: at('fill-rule') === 'evenodd', stroke: at('fill') === 'none' && sw ? Number(sw) : undefined });
  }
  return out;
}

// ───────────── building ─────────────
const solid = (color: string, alpha = 1): Paint => ({ type: 'solid', color, alpha });
const none: Paint = { type: 'none' };
const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)) as T);

export const isRadialMenu = (n: VNode | undefined): n is GroupNode & { radialMenu: RadialMenuSpec } => n?.type === 'group' && !!n.radialMenu;
/** The radial menu an object belongs to (itself, or the group it was generated in). */
export function radialMenuOf(store: Store, id: string): string | null {
  let n = store.get(id);
  while (n) { if (isRadialMenu(n)) return n.id; n = n.parent ? store.get(n.parent) : undefined; }
  return null;
}

/** Make a new radial menu group centered at (x, y) in `parent`. */
export function createRadialMenu(store: Store, spec: RadialMenuSpec, x: number, y: number, parent = store.insertionParent()): string {
  const g = createNode({ type: 'group', name: 'Radial Menu' }) as GroupNode;
  g.radialMenu = clone(spec);
  g.transform = { ...g.transform, x, y };
  store.insert(g, parent);
  buildRadialMenu(store, g.id);
  return g.id;
}

/** Rebuild a radial menu's pieces from its recipe. */
export function buildRadialMenu(store: Store, id: string) {
  const g = store.get(id);
  if (!isRadialMenu(g)) return;
  const sp = { ...defaultRadialMenu(), ...g.radialMenu };
  // The pieces are made with ids from their place in the menu (`<menu>~slice.3`…), then laid over what is there:
  // unchanged pieces stay untouched, changed ones are updated in place and only new or gone ones are added or removed.
  // So a slider drag doesn't rebuild the whole tree, and a selected piece stays selected.
  const want: { node: VNode; parent: string }[] = [];
  const put = (n: VNode, key: string, parent = id) => { n.id = `${id}~${key}`; n.generated = 'radial'; want.push({ node: n, parent }); return n.id; };
  const style = (o: Partial<Style>): Style => ({ ...baseStyle(), ...o });
  const sliceStyle = style({ fill: clone(sp.fill), stroke: clone(sp.stroke), strokeWidth: sp.strokeWidth, lineJoin: 'round' });
  const n = Math.max(1, Math.round(sp.count)), span = sp.sweep / n;
  const hl = Math.round(sp.highlight ?? 0) - 1;
  /** The highlighted slice moves out along its middle by `highlightLift`. */
  const lift = (ring: number, index: number, a0: number, a1: number) => {
    if (ring !== 0 || index !== hl || !sp.highlightLift) return { x: 0, y: 0 };
    const c = ((a0 + a1) / 2 - 90) * DEG;
    return { x: Math.cos(c) * sp.highlightLift, y: Math.sin(c) * sp.highlightLift };
  };
  if (sp.isolate) {
    // The square of the whole menu, centered on the menu's center: export it and the slice sits where it belongs.
    const R = Math.ceil(menuRadius(sp));
    const frame = createNode({ type: 'rect', name: 'Frame (whole menu)', w: R * 2, h: R * 2 });
    frame.transform = { ...frame.transform, x: -R, y: -R };
    frame.style = style({ fill: none, stroke: none, strokeWidth: 0 });
    put(frame, 'frame');
  }
  const layout = ringLayout(sp).filter((l) => !sp.isolate || (l.ring === 0 && l.index === 0));
  for (const l of layout) {
    const d = sliceGeometry(l.ri, l.ro, l.a0, l.a1, sp.gap, sp.cornerOuter, sp.cornerInner);
    if (!d.length) continue;
    const p = createNode({ type: 'path', name: l.ring ? `Ring ${l.ring} · Slice ${l.index + 1}` : `Slice ${l.index + 1}`, d });
    const on = l.ring === 0 && l.index === hl;
    p.style = on ? style({ ...clone(sliceStyle), fill: clone(sp.highlightFill ?? sp.fill), stroke: clone(sp.highlightStroke ?? sp.stroke) }) : clone(sliceStyle);
    const m = lift(l.ring, l.index, l.a0, l.a1);
    p.transform = { ...p.transform, x: m.x, y: m.y };
    put(p, `r${l.ring}.s${l.index}`);
  }
  const showContents = !sp.isolate || sp.isolateContents;
  // The main ring's contents.
  if ((sp.icons || sp.labels || sp.badges) && showContents) {
    sliceAngles(n, sp.startAngle, sp.sweep).forEach((deg, i) => {
      if (sp.isolate && i > 0) return;
      const info = sp.slices[i] ?? {};
      const m = lift(0, i, deg - span / 2, deg + span / 2);
      contents(put, sp, `r0.c${i}`, `Slice ${i + 1} contents`, deg, span, sp.inner, sp.outer, m, {
        icon: sp.icons ? info.icon ?? DEFAULT_ICONS[i % DEFAULT_ICONS.length] : null, iconSize: sp.iconSize,
        label: sp.labels ? info.label ?? `Item ${i + 1}` : null, labelSize: sp.labelSize,
        badge: sp.badges ? info.badge ?? String(i + 1) : null,
      });
    });
  }
  // Sub rings' contents (icons and labels sized to fit the ring).
  if (showContents && !sp.isolate) sp.rings.forEach((r, k) => {
    if (!r.contents) return;
    const slices = ringLayout(sp).filter((l) => l.ring === k + 1);
    for (const l of slices) {
      const th = l.ro - l.ri, deg = (l.a0 + l.a1) / 2;
      contents(put, sp, `r${k + 1}.c${l.index}`, `Ring ${k + 1} · Slice ${l.index + 1} contents`, deg, l.a1 - l.a0, l.ri, l.ro, { x: 0, y: 0 }, {
        icon: r.icons !== false ? r.iconList?.[l.index] ?? DEFAULT_ICONS[(l.index + 3) % DEFAULT_ICONS.length] : null, iconSize: Math.min(sp.iconSize, th * 0.5),
        label: r.labels !== false ? r.labelList?.[l.index] ?? `Sub ${l.index + 1}` : null, labelSize: Math.min(sp.labelSize, th * 0.26),
        badge: null,
      });
    }
  });
  reconcile(store, id, want);
}

/** One slice's icon, label and badge, stacked along the slice (up = outward when they turn with it). */
function contents(put: (n: VNode, key: string, parent?: string) => string, sp: RadialMenuSpec, key: string, name: string, deg: number, span: number, ri: number, ro: number, move: { x: number; y: number },
  o: { icon: string | null; iconSize: number; label: string | null; labelSize: number; badge: string | null }) {
  if (!o.icon && !o.label && !o.badge) return;
  const style = (x: Partial<Style>): Style => ({ ...baseStyle(), ...x });
  const box = createNode({ type: 'group', name });
  box.transform = { ...box.transform, x: move.x, y: move.y };
  const boxId = put(box, key);
  const rc = ri + (ro - ri) * Math.max(0, Math.min(1, sp.place));
  const a = (deg - 90) * DEG, cx = Math.cos(a) * rc, cy = Math.sin(a) * rc;
  const rot = contentRotation(sp.orient, deg);
  const labelH = o.label ? o.labelSize * 1.2 : 0, iconH = o.icon ? o.iconSize : 0, gapH = o.icon && o.label ? 4 : 0;
  const total = iconH + gapH + labelH;
  const at = (dy: number) => { const r = rot * DEG; return { x: cx - Math.sin(r) * dy, y: cy + Math.cos(r) * dy }; };
  if (o.icon) {
    const parts = iconPaths(o.icon);
    const c = at(-total / 2 + iconH / 2), k = o.iconSize / 24;
    const ig = createNode({ type: 'group', name: `Icon (${o.icon})` });
    ig.transform = { ...ig.transform, x: c.x - 12, y: c.y - 12, pivotX: 12, pivotY: 12, rotation: rot, scaleX: k, scaleY: k };
    const igId = put(ig, `${key}.icon`, boxId);
    if (parts?.length) parts.forEach((part, j) => {
      const p = createNode({ type: 'path', name: 'Icon part', d: clone(part.d) });
      p.style = part.stroke
        ? style({ fill: none, stroke: solid(sp.iconColor), strokeWidth: part.stroke, lineCap: 'round', lineJoin: 'round', opacity: part.opacity })
        : style({ fill: solid(sp.iconColor), stroke: none, fillRule: part.evenodd ? 'evenodd' : 'nonzero', opacity: part.opacity });
      put(p, `${key}.icon.${j}`, igId);
    });
    else {
      // No icon by that name: a placeholder square to swap later.
      const p = createNode({ type: 'rect', name: 'Icon placeholder', w: 20, h: 20, radius: [4, 4, 4, 4] });
      p.transform = { ...p.transform, x: 2, y: 2 };
      p.style = style({ fill: solid(sp.iconColor, 0.35), stroke: none });
      put(p, `${key}.icon.0`, igId);
    }
  }
  if (o.label) {
    const t = createNode({ type: 'text', name: 'Label', text: o.label, fontSize: o.labelSize, fontFamily: sp.font, fontWeight: sp.fontWeight, align: 'middle', lineHeight: 1.2 }) as TextNode;
    t.style = style({ fill: solid(sp.labelColor), stroke: none });
    const L = layoutOf(t), c = at(total / 2 - labelH / 2);
    t.transform = { ...t.transform, x: c.x - L.width / 2, y: c.y - L.height / 2, pivotX: L.width / 2, pivotY: L.height / 2, rotation: rot };
    put(t, `${key}.label`, boxId);
  }
  if (o.badge) {
    // Near the outer edge, towards the slice's clockwise side.
    const bd = sp.badgeSize, br = ro - bd * 0.85, ba = (deg + Math.min(span * 0.3, 22) - 90) * DEG;
    const bx = Math.cos(ba) * br, by = Math.sin(ba) * br;
    const bgId = put(createNode({ type: 'group', name: 'Badge' }), `${key}.badge`, boxId);
    const dot = createNode({ type: 'ellipse', name: 'Badge back', w: bd, h: bd });
    dot.transform = { ...dot.transform, x: bx - bd / 2, y: by - bd / 2 };
    dot.style = style({ fill: solid(sp.badgeFill), stroke: none });
    put(dot, `${key}.badge.back`, bgId);
    const t = createNode({ type: 'text', name: 'Badge text', text: o.badge, fontSize: Math.round(bd * 0.62), fontFamily: sp.font, fontWeight: 700, align: 'middle', lineHeight: 1 }) as TextNode;
    t.style = style({ fill: solid(sp.badgeColor), stroke: none });
    const L = layoutOf(t);
    t.transform = { ...t.transform, x: bx - L.width / 2, y: by - L.height / 2, pivotX: L.width / 2, pivotY: L.height / 2, rotation: rot };
    put(t, `${key}.badge.text`, bgId);
  }
}

// ───── caches: the default style, icons (parsed once), text sizes (measured once per text and font) ─────
let base: Style | null = null;
const baseStyle = (): Style => clone(base ??= createNode({ type: 'path' }).style);
const ICON_CACHE = new Map<string, { d: PathData; opacity: number; evenodd: boolean; stroke?: number }[] | null>();
function iconPaths(name: string) {
  if (!ICON_CACHE.has(name)) ICON_CACHE.set(name, iconSource?.(name)?.map((p) => ({ d: parsePathData(p.d), opacity: p.opacity, evenodd: p.evenodd, stroke: p.stroke })) ?? null);
  return ICON_CACHE.get(name);
}
const TEXT_CACHE = new Map<string, { width: number; height: number }>();
function layoutOf(t: TextNode) {
  const k = `${t.text}|${t.fontFamily}|${t.fontSize}|${t.fontWeight}|${t.lineHeight}`;
  let L = TEXT_CACHE.get(k);
  if (!L) { const l = textLayout(t); L = { width: l.width, height: l.height }; if (TEXT_CACHE.size > 2000) TEXT_CACHE.clear(); TEXT_CACHE.set(k, L); }
  return L;
}

/** Lay the wanted pieces over the menu's generated ones: update in place, add, move and remove only what differs. */
function reconcile(store: Store, menu: string, want: { node: VNode; parent: string }[]) {
  const keep = new Set(want.map((w) => w.node.id));
  // Gone pieces first (deepest last is fine: removing a group removes its children).
  const old: string[] = [];
  const walk = (cid: string) => { const c = store.get(cid); if (!c || c.generated !== 'radial') return; old.push(cid); if ('children' in c) (c.children as string[]).forEach(walk); };
  (store.get(menu) as GroupNode).children.forEach(walk);
  let structure = false;
  for (const o of old) if (!keep.has(o) && store.get(o)) { store.remove(o); structure = true; }
  const order = new Map<string, number>();
  for (const w of want) {
    const idx = order.get(w.parent) ?? 0;
    order.set(w.parent, idx + 1);
    const cur = store.get(w.node.id);
    if (cur && cur.type === w.node.type) {
      // Only the fields that differ (children are the pieces' own business).
      const patch: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(w.node)) {
        if (k === 'id' || k === 'parent' || k === 'children' || k === 'rev' || k === 'expanded') continue;
        if (JSON.stringify((cur as unknown as Record<string, unknown>)[k]) !== JSON.stringify(v)) patch[k] = v;
      }
      if (Object.keys(patch).length) store.update(w.node.id, patch as Partial<VNode>, true);
      const sib = store.childrenOf(w.parent);
      if (cur.parent !== w.parent || sib[idx] !== w.node.id) { store.move(w.node.id, w.parent, idx, false); structure = true; }
    } else {
      if (cur) store.remove(cur.id);
      store.insert(w.node, w.parent, idx);
      structure = true;
    }
  }
  if (structure) store.emit('structure');
  store.changed(menu);
}

/** Change a menu's recipe and rebuild it (not committed). */
export function updateRadialMenu(store: Store, id: string, patch: Partial<RadialMenuSpec>) {
  const g = store.get(id);
  if (!isRadialMenu(g)) return;
  store.update(id, { radialMenu: { ...g.radialMenu, ...clone(patch) } } as Partial<VNode>, true);
  buildRadialMenu(store, id);
}

/** Expand: keep the pieces as ordinary objects; the group is no longer a live menu. */
export function expandRadialMenu(store: Store, id: string) {
  const g = store.get(id);
  if (!isRadialMenu(g)) return false;
  const walk = (cid: string) => { const n = store.get(cid); if (!n) return; if (n.generated === 'radial') store.update(cid, { generated: undefined } as Partial<VNode>, true); if ('children' in n) (n.children as string[]).forEach(walk); };
  g.children.forEach(walk);
  // The invisible isolate frame has no use as a plain object.
  for (const c of [...g.children]) if (store.get(c)?.name === 'Frame (whole menu)') store.remove(c);
  store.update(id, { radialMenu: undefined } as Partial<VNode>, true);
  store.emit('structure');
  return true;
}
