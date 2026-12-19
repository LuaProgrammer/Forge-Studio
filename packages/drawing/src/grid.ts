// The canvas grid all the apps share: its kinds, what is near a point (for snapping), the cell under a point (for the
// Paint Bucket) and the drawing. One description (DocGrid) covers them all.
//
// Most kinds are families of parallel lines: a direction and where line k sits. Crossings and cells follow from that,
// so a new kind of line grid is one line in `LINES`. Hexagons, rings, spirals and the fine center are their own.
//
// What is seen is what counts: zoomed far out the grid is drawn with wider cells (whole groups of `major`), zoomed so
// far in that a cell fills the view with finer ones, and snapping and filling use exactly the lines that are drawn
// (`gridView`).
import type { Vec } from './math/matrix';
import type { Anchor, DocGrid, PathData } from './model/types';

export type GridType = 'rect' | 'rectangle' | 'uneven' | 'nested' | 'diagonal' | 'iso30' | 'iso2' | 'iso' | 'dimetric' | 'trimetric' | 'slant' | 'custom'
  | 'tri' | 'hex' | 'polar' | 'spiral' | 'thirds' | 'golden';

/** The kinds, in the order menus list them: id, name, what it is for. */
export const GRID_TYPES: [GridType, string, string][] = [
  ['rect', 'Square', 'Equal squares. 8 or 16 px keeps UI edges on whole pixels.'],
  ['rectangle', 'Rectangular', 'Cells with their own width and height.'],
  ['uneven', 'Uneven', 'Your own column widths and row heights, repeated.'],
  ['nested', 'Fine center', 'A square grid with smaller cells around the middle of the page.'],
  ['diagonal', 'Diagonal', 'Squares standing on a corner (45°).'],
  ['iso30', 'Isometric', 'Two directions at 30°: true isometric drawing.'],
  ['iso2', 'Isometric 2 : 1', 'Two directions that go 2 across for each 1 up: pixel-art isometric.'],
  ['iso', 'Isometric with verticals', 'Isometric lines plus the uprights.'],
  ['dimetric', 'Dimetric', 'Two flat directions at 15°.'],
  ['trimetric', 'Trimetric', 'Two directions with different tilts.'],
  ['slant', 'Slanted', 'Level lines crossed by slanted ones, at the angle you set.'],
  ['custom', 'Custom angles', 'Two directions, both yours.'],
  ['tri', 'Triangles', 'Equal triangles (60°): hexagons, gems and stars.'],
  ['hex', 'Hexagons', 'Honeycomb cells.'],
  ['polar', 'Circles and spokes', 'Rings around the middle of the page, cut by spokes.'],
  ['spiral', 'Spiral', 'An even spiral from the middle of the page, cut by spokes.'],
  ['thirds', 'Rule of thirds', 'The page in nine equal parts.'],
  ['golden', 'Golden ratio', 'The page cut at the golden ratio, with its spiral.'],
];
export const gridName = (t: GridType) => GRID_TYPES.find((x) => x[0] === t)?.[1] ?? 'Square';

export type GridLook = Required<Pick<DocGrid, 'color' | 'alpha' | 'width' | 'majorColor' | 'majorAlpha' | 'majorWidth'>>;
export type FullGrid = Required<Omit<DocGrid, 'majorColor' | 'spacingY'>> & Pick<DocGrid, 'majorColor' | 'spacingY'>;
export const GRID_BASE: FullGrid = {
  type: 'rect', show: false, spacing: 10, major: 5, color: '#4c8dff', alpha: 0.25, width: 1, majorAlpha: 0.55, majorWidth: 1, marks: 'lines',
  angle: 45, angle2: -30, x: 0, y: 0, rotation: 0, spokes: 12, cols: [10, 20, 30], rows: [10, 20, 30], nest: 4, cut: 2, spiral: true, corner: 'tl', pageOnly: false, above: false,
};

/** Which settings a kind uses (the panels only show those). */
export function gridUses(t: GridType) {
  const page = t === 'thirds' || t === 'golden', round = t === 'polar' || t === 'spiral';
  return {
    spacing: !page && t !== 'uneven', spacingY: t === 'rectangle' || t === 'slant' || t === 'custom' || t === 'trimetric',
    major: !page && t !== 'hex' && t !== 'uneven', angle: t === 'slant' || t === 'custom', angle2: t === 'custom', spokes: round, lists: t === 'uneven',
    nest: t === 'nested', golden: t === 'golden', place: !page,
  };
}

/** A grid with everything filled in: the document's own settings over the app's defaults, and numbers kept sane. */
export function fullGrid(g: Partial<DocGrid> | undefined, defaults?: Partial<DocGrid>): FullGrid {
  const has = (o?: Partial<DocGrid>) => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined && v !== null)) as Partial<DocGrid>;
  const f = { ...GRID_BASE, ...has(defaults), ...has(g) } as FullGrid;
  const ok = (v: unknown, d: number, lo: number, hi = 1e6) => (Number.isFinite(v as number) ? Math.max(lo, Math.min(hi, v as number)) : d);
  if (!GRID_TYPES.some((t) => t[0] === f.type)) f.type = 'rect';
  f.spacing = ok(f.spacing, GRID_BASE.spacing, 0.01);
  if (f.spacingY !== undefined) f.spacingY = ok(f.spacingY, f.spacing, 0.01);
  f.major = Math.round(ok(f.major, 5, 0, 1000)); f.spokes = Math.round(ok(f.spokes, 12, 3, 360));
  f.nest = Math.round(ok(f.nest, 4, 1, 1000)); f.cut = Math.round(ok(f.cut, 2, 2, 16));
  for (const k of ['x', 'y', 'rotation'] as const) f[k] = ok(f[k], 0, -1e6);
  const list = (l: unknown, d: number[]) => { const r = Array.isArray(l) ? l.filter((v) => Number.isFinite(v) && v > 0.01).slice(0, 64) : []; return r.length ? r as number[] : d; };
  f.cols = list(f.cols, GRID_BASE.cols); f.rows = list(f.rows, GRID_BASE.rows);
  return f;
}

/** The directions (degrees, counted up from level) of each kind of line grid. The first two make the crossings. */
const LINES: Partial<Record<GridType, number[]>> = {
  rect: [90, 0], rectangle: [90, 0], diagonal: [45, -45], iso30: [30, -30], iso2: [26.565051177077994, -26.565051177077994], iso: [30, -30, 90],
  dimetric: [15, -15], trimetric: [8.5, -65.8], tri: [60, -60, 0],
};
/** Closer than this on screen (CSS px) the lines would run into a gray mush: wider cells are drawn instead. */
const MIN_PX = 6;

/** Parallel lines: the direction they face (unit normal) and where line `k` is along it. */
interface Family { nx: number; ny: number; pos: (k: number) => number; at: (v: number) => number; major: (k: number) => boolean; k0: number; k1: number }

export interface GridView {
  g: FullGrid; page: { w: number; h: number };
  /** How much wider than set the cells are drawn at this zoom (1: as set). */
  step: number;
  fams: Family[]; fine: Family[];
  ox: number; oy: number; cos: number; sin: number;
}

const DEG = Math.PI / 180;
/** Both angles of the slanted and custom grids, kept from running the same way. */
function angles(g: FullGrid): number[] {
  const l = g.type === 'slant' ? [0, g.angle] : g.type === 'custom' ? [g.angle, g.angle2] : LINES[g.type] ?? [90, 0];
  return Math.abs(Math.sin((l[0] - l[1]) * DEG)) < 0.02 ? [l[0], l[0] + 90] : l;
}

/** The smallest gap between lines, as the grid is set (px on the page). */
function gap(g: FullGrid, page: { w: number; h: number }): number {
  const sy = g.spacingY ?? g.spacing;
  switch (g.type) {
    case 'thirds': return Math.min(page.w, page.h) / 3;
    case 'golden': return Math.min(page.w, page.h) * 0.236;
    case 'uneven': return Math.min(...g.cols, ...g.rows);
    case 'nested': return g.spacing / g.cut;
    case 'hex': case 'polar': case 'spiral': return g.spacing;
    case 'rect': return g.spacing;
    default: { const a = angles(g); return (gridUses(g.type).spacingY ? Math.min(g.spacing, sy) : g.spacing) * Math.abs(Math.sin((a[0] - a[1]) * DEG)); }
  }
}

/**
 * The grid as it is seen at a zoom: `view` is the shorter side of the canvas on screen (CSS px). Everything else here
 * takes this, so what is drawn, snapped to and filled is always the same grid.
 */
export function gridView(g: FullGrid, page: { w: number; h: number }, zoom: number, view = 800): GridView {
  let step = 1;
  const fixed = g.type === 'thirds' || g.type === 'golden';
  const by = g.type === 'uneven' ? 4 : Math.max(2, g.major || 2);
  if (!fixed) {
    let px = gap(g, page) * zoom, n = 0;
    while (px < MIN_PX && n++ < 60) { step *= by; px *= by; }
    if (step === 1 && view > 0) { while (px > view && n++ < 60) { step /= by; px /= by; } }
  }
  const round = g.type === 'polar' || g.type === 'spiral';
  const ox = fixed ? 0 : g.x + (round ? page.w / 2 : 0), oy = fixed ? 0 : g.y + (round ? page.h / 2 : 0);
  const rot = fixed ? 0 : -g.rotation * DEG;
  const v: GridView = { g, page, step, fams: [], fine: [], ox, oy, cos: Math.cos(rot), sin: Math.sin(rot) };
  const major = (k: number) => g.major > 1 && ((k % g.major) + g.major) % g.major === 0;
  const even = (deg: number, s: number, isMajor = major): Family => {
    const a = deg * DEG;
    return { nx: clean(Math.sin(a)), ny: clean(Math.cos(a)), pos: (k) => k * s, at: (q) => Math.floor(q / s + 1e-9), major: isMajor, k0: -Infinity, k1: Infinity };
  };
  const listed = (nx: number, ny: number, l: number[]): Family => {
    const sum = l.reduce((a, b) => a + b, 0), starts = l.map((_, i) => l.slice(0, i).reduce((a, b) => a + b, 0)), n = l.length;
    return {
      nx, ny, k0: -Infinity, k1: Infinity, major: (k) => ((k % n) + n) % n === 0,
      pos: (k) => Math.floor(k / n) * sum + starts[((k % n) + n) % n],
      at: (q) => { const r = Math.floor(q / sum + 1e-9), rest = q - r * sum; let i = n - 1; while (i > 0 && starts[i] > rest + 1e-9) i--; return r * n + i; },
    };
  };
  const cuts = (nx: number, ny: number, l: number[]): Family => ({
    nx, ny, k0: 0, k1: l.length - 1, pos: (k) => l[Math.max(0, Math.min(l.length - 1, k))], major: () => true,
    at: (q) => { let i = -1; while (i + 1 < l.length && l[i + 1] <= q) i++; return i; },
  });
  const s = g.spacing * step, sy = (g.spacingY ?? g.spacing) * step;
  if (fixed) {
    const p = g.type === 'thirds' ? [1 / 3, 2 / 3] : [0.3819660112501051, 0.6180339887498949];
    v.fams = [cuts(1, 0, [0, page.w * p[0], page.w * p[1], page.w]), cuts(0, 1, [0, page.h * p[0], page.h * p[1], page.h])];
  } else if (g.type === 'uneven') {
    // Too fine for the zoom: one line per repeat, then per several. Too wide: each part cut up.
    const scale = (l: number[]) => {
      if (step === 1) return l;
      if (step < 1) { const n = Math.min(4096, Math.round(1 / step)); return l.flatMap((w) => Array(n).fill(w / n) as number[]); }
      let sum = l.reduce((x, y) => x + y, 0);
      while (sum * zoom < MIN_PX) sum *= 5;
      return [sum];
    };
    v.fams = [listed(1, 0, scale(g.cols)), listed(0, 1, scale(g.rows))];
  } else if (g.type === 'nested') {
    v.fams = [even(90, s), even(0, s)];
    if (step <= 1) v.fine = [even(90, s / g.cut, () => false), even(0, s / g.cut, () => false)];
  } else if (g.type === 'rect' || g.type === 'rectangle') v.fams = [even(90, s), even(0, g.type === 'rect' ? s : sy)];
  else if (g.type !== 'hex' && !round) {
    const a = angles(g), k = Math.abs(Math.sin((a[0] - a[1]) * DEG)), two = gridUses(g.type).spacingY;
    v.fams = a.map((d, i) => even(d, (i === 0 && two ? sy : s) * k));
  }
  return v;
}
const clean = (v: number) => (Math.abs(v) < 1e-12 ? 0 : Math.abs(Math.abs(v) - 1) < 1e-12 ? Math.sign(v) : v);

/** Page → the grid's own (unturned, from its start) coordinates, and back. */
const inn = (v: GridView, p: Vec): Vec => { const x = p.x - v.ox, y = p.y - v.oy; return { x: x * v.cos + y * v.sin, y: -x * v.sin + y * v.cos }; };
const out = (v: GridView, p: Vec): Vec => ({ x: v.ox + p.x * v.cos - p.y * v.sin, y: v.oy + p.x * v.sin + p.y * v.cos });
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

/** The fine part of a Fine-center grid, in the grid's own coordinates. */
function nestBox(v: GridView) {
  const s = v.g.spacing * v.step, c = inn(v, { x: v.page.w / 2, y: v.page.h / 2 }), n = v.g.nest, half = (q: number) => (n % 2 ? Math.floor(q / s + 1e-9) - (n - 1) / 2 : Math.round(q / s) - n / 2) * s;
  const x0 = half(c.x), y0 = half(c.y);
  return { x0, y0, x1: x0 + n * s, y1: y0 + n * s };
}
const inNest = (v: GridView, p: Vec) => { if (!v.fine.length) return false; const b = nestBox(v); return p.x >= b.x0 - 1e-9 && p.x < b.x1 - 1e-9 && p.y >= b.y0 - 1e-9 && p.y < b.y1 - 1e-9; };
/** The same with its far edges, where the fine lines end. */
const onNest = (v: GridView, p: Vec) => { const b = nestBox(v), e = 1e-6; return p.x >= b.x0 - e && p.x <= b.x1 + e && p.y >= b.y0 - e && p.y <= b.y1 + e; };
const famsAt = (v: GridView, p: Vec) => (inNest(v, p) ? v.fine : v.fams);

const cross = (a: Family, ka: number, b: Family, kb: number): Vec => {
  const d = a.nx * b.ny - a.ny * b.nx, p = a.pos(ka), q = b.pos(kb);
  return { x: (p * b.ny - q * a.ny) / d, y: (a.nx * q - b.nx * p) / d };
};
const inRange = (f: Family, k: number) => k >= f.k0 && k <= f.k1;

// Hexagons stand on a corner; `s` is a side. Rows are 1.5 sides apart, every other one half a cell over.
const R3 = Math.sqrt(3);
function hexAt(s: number, p: Vec): Vec {
  const r0 = Math.round(p.y / (1.5 * s));
  let best: Vec = { x: 0, y: 0 }, bd = Infinity;
  for (let r = r0 - 1; r <= r0 + 1; r++) {
    const off = r & 1 ? (R3 * s) / 2 : 0, c = { x: Math.round((p.x - off) / (R3 * s)) * R3 * s + off, y: r * 1.5 * s }, d = dist(c, p);
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}
const hexRing = (s: number, c: Vec): Vec[] => [[0, -1], [R3 / 2, -0.5], [R3 / 2, 0.5], [0, 1], [-R3 / 2, 0.5], [-R3 / 2, -0.5]].map(([x, y]) => ({ x: c.x + x * s, y: c.y + y * s }));

// Rings and spirals: the angle runs clockwise from straight up; the spiral's turn grows by `s` each time round.
const TAU = Math.PI * 2;
const angleOf = (p: Vec) => { const a = Math.atan2(p.x, -p.y); return a < 0 ? a + TAU : a; };
const at = (r: number, a: number): Vec => ({ x: Math.sin(a) * r, y: -Math.cos(a) * r });
/** The radius of turn `t` at angle `a` (a ring doesn't grow). */
const radius = (v: GridView, t: number, a: number) => Math.max(0, v.g.spacing * v.step * (t + (v.g.type === 'spiral' ? a / TAU : 0)));

/** The crossing of grid lines nearest to a point. */
export function gridPoint(v: GridView, page: Vec): Vec {
  const p = inn(v, page), g = v.g;
  let best: Vec | null = null, bd = Infinity;
  const test = (q: Vec) => { const d = dist(q, p); if (d < bd) { bd = d; best = q; } };
  if (g.type === 'hex') for (const q of hexRing(g.spacing * v.step, hexAt(g.spacing * v.step, p))) test(q);
  else if (g.type === 'polar' || g.type === 'spiral') {
    test({ x: 0, y: 0 });
    const w = TAU / g.spokes, j0 = Math.floor(angleOf(p) / w), r = Math.hypot(p.x, p.y);
    for (const j of [j0, j0 + 1]) {
      const a = j * w, s = g.spacing * v.step, t0 = Math.round(r / s - (g.type === 'spiral' ? a / TAU : 0));
      for (const t of [t0 - 1, t0, t0 + 1]) if (t >= 0) test(at(radius(v, t, a), a));
    }
  } else {
    for (const [a, b] of v.fine.length ? [v.fams, v.fine] : [v.fams]) {
      const ka = a.at(p.x * a.nx + p.y * a.ny), kb = b.at(p.x * b.nx + p.y * b.ny);
      for (let i = ka - 1; i <= ka + 2; i++) for (let j = kb - 1; j <= kb + 2; j++) if (inRange(a, i) && inRange(b, j)) { const q = cross(a, i, b, j); if (a !== v.fine[0] || onNest(v, q)) test(q); }
    }
  }
  return out(v, best ?? p);
}

/** The nearest spot on a grid line (not only where lines cross). */
export function gridLinePoint(v: GridView, page: Vec): Vec {
  const p = inn(v, page), g = v.g;
  let best: Vec = p, bd = Infinity;
  const test = (q: Vec) => { const d = dist(q, p); if (d < bd) { bd = d; best = q; } };
  if (g.type === 'hex') { const r = hexRing(g.spacing * v.step, hexAt(g.spacing * v.step, p)); r.forEach((a, i) => test(onSeg(p, a, r[(i + 1) % 6]))); }
  else if (g.type === 'polar' || g.type === 'spiral') {
    const a = angleOf(p), r = Math.hypot(p.x, p.y), w = TAU / g.spokes, s = g.spacing * v.step;
    const t = Math.round(r / s - (g.type === 'spiral' ? a / TAU : 0));
    test(at(radius(v, Math.max(0, t), a), a));
    for (const j of [Math.floor(a / w), Math.floor(a / w) + 1]) { const u = at(1, j * w), along = p.x * u.x + p.y * u.y; if (along > 0) test({ x: u.x * along, y: u.y * along }); }
  } else for (const f of [...v.fams, ...v.fine]) {
    const q = p.x * f.nx + p.y * f.ny, k = f.at(q);
    for (const i of [k, k + 1]) if (inRange(f, i)) { const d = f.pos(i) - q, t = { x: p.x + f.nx * d, y: p.y + f.ny * d }; if (!v.fine.includes(f) || onNest(v, t)) test(t); }
  }
  return out(v, best);
}
function onSeg(p: Vec, a: Vec, b: Vec): Vec {
  const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return { x: a.x + dx * t, y: a.y + dy * t };
}

/**
 * What a point snaps to: a crossing within `reach`, else a line within it, else nothing. `always`: the nearest
 * crossing however far it is.
 */
export function gridSnap(v: GridView, p: Vec, reach: number, always = false): { p: Vec; on: 'crossing' | 'line' } | null {
  const c = gridPoint(v, p);
  if (always || dist(c, p) <= reach) return { p: c, on: 'crossing' };
  const l = gridLinePoint(v, p);
  return dist(l, p) <= reach * 0.75 ? { p: l, on: 'line' } : null;
}

/** Where an upright (`x`) or level (`y`) guide at the pointer lands: on a grid line that runs its way, else through the nearest crossing. */
export function gridAxis(v: GridView, p: Vec, axis: 'x' | 'y'): number {
  const c = gridPoint(v, p)[axis];
  if (v.sin !== 0 && Math.abs(v.cos) > 1e-9) return c;
  const q = inn(v, p);
  const turned = Math.abs(v.cos) <= 1e-9, want = (axis === 'x') !== turned;
  const f = famsAt(v, q).find((a) => (want ? a.ny === 0 : a.nx === 0));
  if (!f) return c;
  const n = want ? q.x * f.nx : q.y * f.ny, k = f.at(n);
  let best = c, bd = Infinity;
  for (const i of [k, k + 1]) if (inRange(f, i)) { const d = f.pos(i) - n, w = out(v, { x: q.x + f.nx * d, y: q.y + f.ny * d })[axis], e = Math.abs(w - p[axis]); if (e < bd) { bd = e; best = w; } }
  return best;
}

const node = (p: Vec): Anchor => ({ x: p.x, y: p.y, ix: p.x, iy: p.y, ox: p.x, oy: p.y, smooth: false });
/** Nodes along a ring's or spiral's turn `t` from angle `a0` to `a1` (a cubic every 30° or less). */
function arc(v: GridView, t: number, a0: number, a1: number): Anchor[] {
  const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 6) - 1e-9)), d = (a1 - a0) / n, g = v.g.type === 'spiral' && t + a0 / TAU >= -1e-9 ? (v.g.spacing * v.step) / TAU : 0;
  const nodes: Anchor[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + d * i, r = radius(v, t, a), p = at(r, a), u = at(1, a);
    // The way the curve runs there: outward as the radius grows, and across.
    const dx = u.x * g + Math.cos(a) * r, dy = u.y * g + Math.sin(a) * r, k = (4 / 3) * Math.tan(d / 4);
    const m = node(p);
    if (i > 0) { m.ix = p.x - dx * k; m.iy = p.y - dy * k; }
    if (i < n) { m.ox = p.x + dx * k; m.oy = p.y + dy * k; }
    m.smooth = i > 0 && i < n;
    nodes.push(m);
  }
  return nodes;
}

/** The cell under a point as a closed path in page coordinates (null outside a grid that only covers the page). */
export function gridCell(v: GridView, page: Vec): PathData | null {
  const p = inn(v, page), g = v.g;
  if (!Number.isFinite(p.x + p.y)) return null;
  let nodes: Anchor[];
  if (g.type === 'hex') nodes = hexRing(g.spacing * v.step, hexAt(g.spacing * v.step, p)).map(node);
  else if (g.type === 'polar' || g.type === 'spiral') {
    const a = angleOf(p), w = TAU / g.spokes, j = Math.min(g.spokes - 1, Math.floor(a / w)), a0 = j * w, a1 = a0 + w, s = g.spacing * v.step;
    const t = Math.floor(Math.hypot(p.x, p.y) / s - (g.type === 'spiral' ? a / TAU : 0));
    const outer = arc(v, t + 1, a0, a1);
    const i0 = radius(v, t, a0), i1 = radius(v, t, a1);
    if (i0 < 1e-9 && i1 < 1e-9) nodes = radius(v, t + 1, a0) < 1e-9 ? outer : [node({ x: 0, y: 0 }), ...outer];
    else {
      const inner = arc(v, t, a1, a0);
      // The last outer node and the first inner one sit on the same spoke: straight between them.
      nodes = [...outer, ...inner];
      if (i0 < 1e-9) nodes = [...outer, ...inner.slice(0, -1), { ...inner[inner.length - 1], x: 0, y: 0, ox: 0, oy: 0 }];
    }
  } else {
    const B = 1e7;
    let poly: Vec[] = [{ x: p.x - B, y: p.y - B }, { x: p.x + B, y: p.y - B }, { x: p.x + B, y: p.y + B }, { x: p.x - B, y: p.y + B }];
    const cut = (nx: number, ny: number, c: number) => { // keep n·q ≥ c
      const r: Vec[] = [];
      poly.forEach((a, i) => {
        const b = poly[(i + 1) % poly.length], da = a.x * nx + a.y * ny - c, db = b.x * nx + b.y * ny - c;
        if (da >= 0) r.push(a);
        if (da * db < 0) { const t = da / (da - db); r.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }); }
      });
      poly = r;
    };
    for (const f of famsAt(v, p)) {
      const k = f.at(p.x * f.nx + p.y * f.ny);
      if (k < f.k0 || k + 1 > f.k1) return null;
      cut(f.nx, f.ny, f.pos(k)); cut(-f.nx, -f.ny, -f.pos(k + 1));
    }
    // Three families meeting in one point leave corners on top of each other.
    const eps = gap(g, v.page) * v.step * 1e-5;
    poly = poly.filter((a, i) => dist(a, poly[(i + 1) % poly.length]) > eps);
    if (poly.length < 3) return null;
    nodes = poly.map((q) => node({ x: tidy(q.x), y: tidy(q.y) }));
  }
  const o = (x: number, y: number) => out(v, { x, y });
  return [{ closed: true, nodes: nodes.map((n) => { const a = o(n.x, n.y), i = o(n.ix, n.iy), q = o(n.ox, n.oy); return { x: tidy(a.x), y: tidy(a.y), ix: tidy(i.x), iy: tidy(i.y), ox: tidy(q.x), oy: tidy(q.y), smooth: n.smooth }; }) }];
}
const tidy = (v: number) => { const r = Math.round(v * 1e6) / 1e6; return r === 0 ? 0 : r; };

/** Where the page is on the canvas being drawn to (device px): its corner, device px per page px, and the canvas size. */
export interface GridFrame { x: number; y: number; scale: number; W: number; H: number; dpr: number }

/** Draw the grid over the canvas. The context must be in device pixels (no transform). */
export function drawGrid(ctx: CanvasRenderingContext2D, v: GridView, f: GridFrame) {
  const { g, page } = v, fixed = g.type === 'thirds' || g.type === 'golden';
  const sx = (p: Vec) => f.x + p.x * f.scale, sy = (p: Vec) => f.y + p.y * f.scale;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over'; ctx.filter = 'none'; ctx.setLineDash([]); ctx.lineCap = 'butt'; ctx.lineJoin = 'round';
  if (g.pageOnly || fixed) { ctx.beginPath(); ctx.rect(f.x, f.y, page.w * f.scale, page.h * f.scale); ctx.clip(); }
  // What shows, in the grid's own coordinates.
  const corners = [[0, 0], [f.W, 0], [f.W, f.H], [0, f.H]].map(([x, y]) => {
    const q = { x: (x - f.x) / f.scale, y: (y - f.y) / f.scale };
    return inn(v, g.pageOnly || fixed ? { x: Math.max(0, Math.min(page.w, q.x)), y: Math.max(0, Math.min(page.h, q.y)) } : q);
  });
  const m = f.dpr / f.scale, vx0 = Math.min(...corners.map((c) => c.x)) - m, vx1 = Math.max(...corners.map((c) => c.x)) + m, vy0 = Math.min(...corners.map((c) => c.y)) - m, vy1 = Math.max(...corners.map((c) => c.y)) + m;
  const pens = {
    minor: { color: g.color, alpha: g.alpha, width: Math.max(0.25, g.width) * f.dpr },
    major: { color: g.majorColor ?? g.color, alpha: g.majorAlpha, width: Math.max(0.25, g.majorWidth) * f.dpr },
  };
  const paths = { minor: new Path2D(), major: new Path2D() };
  type Pen = 'minor' | 'major';
  const line = (a: Vec, b: Vec, pen: Pen) => {
    const p = out(v, a), q = out(v, b);
    let x0 = sx(p), y0 = sy(p), x1 = sx(q), y1 = sy(q);
    // Upright and level lines sit on whole pixels, so they stay crisp.
    const w = Math.max(1, Math.round(pens[pen].width)), crisp = (t: number) => Math.round(t - (w % 2) / 2) + (w % 2) / 2;
    if (Math.abs(x0 - x1) < 0.01) x0 = x1 = crisp(x0); else if (Math.abs(y0 - y1) < 0.01) y0 = y1 = crisp(y0);
    paths[pen].moveTo(x0, y0); paths[pen].lineTo(x1, y1);
  };
  const range = (a: Family, box = [vx0, vy0, vx1, vy1]): [number, number] => {
    const q = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]].map(([x, y]) => x * a.nx + y * a.ny);
    return [Math.max(a.k0, a.at(Math.min(...q))), Math.min(a.k1, a.at(Math.max(...q)) + 1)];
  };
  const family = (a: Family, box?: [number, number, number, number], skip?: (k: number) => boolean) => {
    const [x0, y0, x1, y1] = box ?? [vx0, vy0, vx1, vy1];
    if (x1 <= x0 || y1 <= y0) return;
    const [k0, k1] = range(a, [x0, y0, x1, y1]);
    for (let k = k0; k <= k1 && k - k0 < 6000; k++) {
      if (skip?.(k)) continue;
      const c = clipLine(a.nx, a.ny, a.pos(k), x0, y0, x1, y1);
      if (c) line(c[0], c[1], a.major(k) ? 'major' : 'minor');
    }
  };
  const dots: { minor: Vec[]; major: Vec[] } = { minor: [], major: [] };
  const wantDots = g.marks !== 'lines' && !fixed, wantLines = g.marks !== 'dots' || fixed;
  const dot = (p: Vec, pen: Pen) => { if (dots.minor.length + dots.major.length < 60000) dots[pen].push(p); };
  const seen = (p: Vec) => p.x >= vx0 && p.x <= vx1 && p.y >= vy0 && p.y <= vy1;
  const s = g.spacing * v.step;
  if (g.type === 'hex') {
    for (let r = Math.floor(vy0 / (1.5 * s)) - 1; r <= Math.ceil(vy1 / (1.5 * s)) + 1; r++) {
      const off = r & 1 ? (R3 * s) / 2 : 0;
      for (let c = Math.floor((vx0 - off) / (R3 * s)) - 1; c <= Math.ceil((vx1 - off) / (R3 * s)) + 1; c++) {
        const h = hexRing(s, { x: c * R3 * s + off, y: r * 1.5 * s });
        // Three sides each: the neighbors draw the others.
        if (wantLines) { const q = h.slice(0, 4).map((p) => out(v, p)); q.forEach((p, i) => (i ? paths.minor.lineTo(sx(p), sy(p)) : paths.minor.moveTo(sx(p), sy(p)))); }
        if (wantDots) for (const p of [h[0], h[1]]) if (seen(p)) dot(p, 'minor');
      }
    }
  } else if (g.type === 'polar' || g.type === 'spiral') {
    const far = Math.max(...[[vx0, vy0], [vx1, vy0], [vx1, vy1], [vx0, vy1]].map(([x, y]) => Math.hypot(x, y)));
    const near = vx0 <= 0 && vx1 >= 0 && vy0 <= 0 && vy1 >= 0 ? 0 : Math.hypot(Math.max(vx0, -vx1, 0), Math.max(vy0, -vy1, 0));
    const t0 = Math.max(0, Math.floor(near / s) - 1), t1 = Math.min(t0 + 4000, Math.ceil(far / s) + 1), w = TAU / g.spokes, quarter = g.spokes % 4 === 0 ? g.spokes / 4 : 0;
    const o = out(v, { x: 0, y: 0 });
    if (wantLines) {
      for (let t = t0; t <= t1; t++) {
        const pen: Pen = g.major > 1 && t % g.major === 0 && g.type === 'polar' ? 'major' : 'minor';
        if (g.type === 'polar') { if (!t) continue; paths[pen].moveTo(sx(o) + t * s * f.scale, sy(o)); paths[pen].arc(sx(o), sy(o), t * s * f.scale, 0, TAU); }
        else arc(v, t, 0, TAU).forEach((n, i, all) => {
          const P = (x: number, y: number) => { const q = out(v, { x, y }); return [sx(q), sy(q)] as const; }, b = all[i - 1];
          if (!b) paths.major.moveTo(...P(n.x, n.y)); else paths.major.bezierCurveTo(...P(b.ox, b.oy), ...P(n.ix, n.iy), ...P(n.x, n.y));
        });
      }
      // Near the middle the spokes of a fine fan run together: every other one starts further out.
      for (let j = 0; j < g.spokes; j++) {
        let k = 1; while (k < g.spokes && j % (k * 2) === 0) k *= 2;
        const from = quarter && j % quarter === 0 ? 0 : Math.min(far, Math.max(0, (3 * f.dpr) / f.scale / (w * k)));
        line(at(Math.max(near * 0.9, from), j * w), at(far, j * w), quarter && j % quarter === 0 && g.major > 1 ? (g.type === 'polar' ? 'major' : 'minor') : 'minor');
      }
    }
    if (wantDots) for (let t = t0; t <= t1; t++) for (let j = 0; j < g.spokes; j++) { const p = at(radius(v, t, j * w), j * w); if (seen(p)) dot(p, g.major > 1 && t % g.major === 0 ? 'major' : 'minor'); }
  } else {
    const nest = v.fine.length ? nestBox(v) : null, sub = g.cut;
    if (wantLines) {
      for (const a of v.fams) family(a);
      if (nest) for (const a of v.fine) family(a, [Math.max(nest.x0, vx0), Math.max(nest.y0, vy0), Math.min(nest.x1, vx1), Math.min(nest.y1, vy1)], (k) => k % sub === 0);
    }
    if (wantDots) {
      const [a, b] = v.fams, [a0, a1] = range(a), [b0, b1] = range(b);
      for (let i = a0; i <= a1; i++) for (let j = b0; j <= b1; j++) { const p = cross(a, i, b, j); if (seen(p)) dot(p, a.major(i) && b.major(j) ? 'major' : 'minor'); }
      if (nest) { const [c, d] = v.fine, B: number[] = [nest.x0, nest.y0, nest.x1, nest.y1], [c0, c1] = range(c, B), [d0, d1] = range(d, B);
        for (let i = c0; i <= c1; i++) for (let j = d0; j <= d1; j++) if (i % sub || j % sub) { const p = cross(c, i, d, j); if (seen(p) && p.x <= nest.x1 + 1e-9 && p.y <= nest.y1 + 1e-9) dot(p, 'minor'); } }
    }
  }
  for (const pen of ['minor', 'major'] as const) {
    const p = pens[pen];
    ctx.strokeStyle = ctx.fillStyle = p.color; ctx.globalAlpha = Math.max(0, Math.min(1, p.alpha)); ctx.lineWidth = p.width;
    if (wantLines) ctx.stroke(paths[pen]);
    if (dots[pen].length) {
      // Dots are stronger than lines of the same strength would be: there is much less of them.
      ctx.globalAlpha = Math.max(0, Math.min(1, p.alpha * 2));
      const r = p.width * (pen === 'major' ? 1.8 : 1.2), d = new Path2D();
      for (const q of dots[pen]) { const o = out(v, q), x = sx(o), y = sy(o); if (r < 2.2) d.rect(Math.round(x - r), Math.round(y - r), Math.max(1, Math.round(r * 2)), Math.max(1, Math.round(r * 2))); else { d.moveTo(x + r, y); d.arc(x, y, r, 0, TAU); } }
      ctx.fill(d);
    }
  }
  if (g.type === 'golden' && g.spiral) goldenSpiral(ctx, v, f, pens.major);
  ctx.restore();
}

/** The piece of the line n·q = c inside a box. */
function clipLine(nx: number, ny: number, c: number, x0: number, y0: number, x1: number, y1: number): [Vec, Vec] | null {
  const p = { x: nx * c, y: ny * c }, dx = -ny, dy = nx;
  let t0 = -Infinity, t1 = Infinity;
  for (const [o, d, lo, hi] of [[p.x, dx, x0, x1], [p.y, dy, y0, y1]]) {
    if (Math.abs(d) < 1e-12) { if (o < lo || o > hi) return null; continue; }
    const a = (lo - o) / d, b = (hi - o) / d;
    t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
  }
  return t0 < t1 && Number.isFinite(t0 + t1) ? [{ x: p.x + dx * t0, y: p.y + dy * t0 }, { x: p.x + dx * t1, y: p.y + dy * t1 }] : null;
}

/** The golden spiral: quarter circles inside ever smaller golden rectangles, stretched onto the page. */
function goldenSpiral(ctx: CanvasRenderingContext2D, v: GridView, f: GridFrame, pen: { color: string; alpha: number; width: number }) {
  const PHI = (1 + Math.sqrt(5)) / 2, { w, h } = v.page, tall = h > w, c = v.g.corner, fx = c === 'tr' || c === 'br', fy = c === 'bl' || c === 'br';
  let rx = 0, ry = 0, rw = PHI, rh = 1;
  ctx.strokeStyle = pen.color; ctx.globalAlpha = pen.alpha; ctx.lineWidth = pen.width * 1.2;
  ctx.beginPath();
  for (let i = 0, first = true; i < 12; i++) {
    const d = i % 4;
    let cx: number, cy: number, r: number, a0: number;
    if (d === 0) { r = rh; cx = rx + r; cy = ry + r; a0 = Math.PI; rx += r; rw -= r; }
    else if (d === 1) { r = rw; cx = rx; cy = ry + r; a0 = -Math.PI / 2; ry += r; rh -= r; }
    else if (d === 2) { r = rh; cx = rx + rw - r; cy = ry; a0 = 0; rw -= r; }
    else { r = rw; cx = rx + r; cy = ry + rh - r; a0 = Math.PI / 2; rh -= r; }
    for (let k = 0; k <= 16; k++, first = false) {
      const a = a0 + ((k / 16) * Math.PI) / 2;
      let u = (cx + Math.cos(a) * r) / PHI, q = cy + Math.sin(a) * r;
      if (tall) [u, q] = [q, u];
      if (fx) u = 1 - u; if (fy) q = 1 - q;
      const x = f.x + u * w * f.scale, y = f.y + q * h * f.scale;
      if (first) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
  }
  ctx.stroke();
}
