// Liquify tools (Illustrator's, ported from VectorCraft's `distort/liquify.rs`): Warp, Twirl, Pucker, Bloat and
// Wrinkle. Brush over objects to reshape them: the selection, or everything under the brush when nothing is selected.
//
// The stroke is resampled into dabs a fraction of the brush apart. For each dab the segments the brush touches are
// first subdivided (Detail: more anchors where the brush passes; straight lines become curves so the result stays
// smooth), then anchors and handles move by the tool's displacement field, weighted by a smooth falloff (1 − r²)²
// inside the elliptical, rotated brush. Twirl, Pucker and Bloat keep working while the brush holds still. Wrinkle's
// noise is a hash of the dab and anchor numbers, so a stroke always gives the same result. Afterwards Simplify removes
// anchors that ended up lying flat between their neighbors.
import { toolKey, held } from '../bindings';
import type { Editor, PointerInfo, Tool } from '../editor';
import type { Anchor, PathData, PathNode, SubPath, VNode } from '@forge/drawing/model/types';
import { apply, invert, type Mat, type Vec } from '@forge/drawing/math/matrix';
import { bakeNode, topLevelSelection } from '@forge/drawing/commands';
import { cubicAt, isLine, splitSegment } from '@forge/drawing/geometry/path';
import { worldBounds } from '@forge/drawing/geometry/compute';
import { COLORS } from './draw';

export type LiquifyKind = 'warp' | 'twirl' | 'pucker' | 'bloat' | 'wrinkle';
export const LIQUIFY_NAMES: Record<LiquifyKind, string> = { warp: 'Warp', twirl: 'Twirl', pucker: 'Pucker', bloat: 'Bloat', wrinkle: 'Wrinkle' };

/** Brush and tool options (Warp Tool Options and friends). Sizes in document units. */
export interface LiquifyParams {
  kind: LiquifyKind;
  width: number; height: number; angle: number;
  /** 0…1 */
  intensity: number;
  /** 1…10: anchor density added where the brush passes. */
  detail: number;
  /** 0…100: removal of flat anchors afterwards (0 = off). */
  simplify: number;
  /** Twirl rate in degrees (−180…180; negative turns counterclockwise). */
  rate: number;
  /** Wrinkle: complexity 0…15, horizontal and vertical amounts 0…1. */
  complexity: number; horizontal: number; vertical: number;
}

export const LIQUIFY_DEFAULTS = { width: 100, height: 100, angle: 0, intensity: 50, detail: 2, simplify: 50, rate: 40, complexity: 1, horizontal: 0, vertical: 100 };

const radii = (p: LiquifyParams) => ({ rx: p.width / 2, ry: p.height / 2 });
export const dabSpacing = (p: LiquifyParams) => { const { rx, ry } = radii(p); return Math.max(0.5, Math.min(rx, ry) * 0.2); };
function detailSpacing(p: LiquifyParams) {
  const { rx, ry } = radii(p);
  const extra = p.kind === 'wrinkle' ? 1 + p.complexity * 0.5 : 1;
  return Math.max(0.5, (Math.min(rx, ry) * 2) / (p.detail * 2 + 1) / extra);
}
const holds = (k: LiquifyKind) => k === 'twirl' || k === 'pucker' || k === 'bloat';

/** Falloff of `q` for a brush centered at `c`: (1 − r²)² inside the (rotated, elliptical) brush, 0 outside. */
export function falloff(p: LiquifyParams, c: Vec, q: Vec): number {
  const { rx, ry } = radii(p);
  const a = (-p.angle * Math.PI) / 180, s = Math.sin(a), co = Math.cos(a);
  const dx = q.x - c.x, dy = q.y - c.y;
  const ux = dx * co - dy * s, uy = dx * s + dy * co;
  const r2 = (ux / rx) ** 2 + (uy / ry) ** 2;
  return r2 >= 1 ? 0 : (1 - r2) ** 2;
}
const brushBox = (p: LiquifyParams, c: Vec) => { const r = Math.max(p.width, p.height) / 2; return { x0: c.x - r, y0: c.y - r, x1: c.x + r, y1: c.y + r }; };

// Deterministic noise in [−1, 1] (splitmix-style integer hash, 32-bit).
function hash(x: number) { x = (x + 0x9e3779b9) | 0; x = Math.imul(x ^ (x >>> 16), 0x85ebca6b); x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35); return (x ^ (x >>> 16)) >>> 0; }
const noise = (a: number, b: number, c: number) => (hash(hash(a * 0x1000193) ^ hash(b * 31 + hash(c))) / 4294967295) * 2 - 1;

/** Resample a polyline into dabs `spacing` apart (the first point is always a dab). */
export function dabsAlong(points: Vec[], spacing: number, from = 0): { dabs: Vec[]; carry: number } {
  const out: Vec[] = [];
  let carry = from;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-12) continue;
    let s = spacing - carry;
    while (s <= len) { const t = s / len; out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }); s += spacing; }
    carry = len - (s - spacing);
  }
  return { dabs: out, carry };
}

const MAX_ANCHORS = 20000;
function segLength(p0: Vec, c1: Vec, c2: Vec, p3: Vec) {
  let L = 0, prev = p0;
  for (let i = 1; i <= 8; i++) { const q = cubicAt(p0, c1, c2, p3, i / 8); L += Math.hypot(q.x - prev.x, q.y - prev.y); prev = q; }
  return L;
}

/** Split the segments the brush at `c` touches until they are at most `spacing` long (lines become curves first). */
function subdivide(sp: SubPath, prm: LiquifyParams, c: Vec, spacing: number) {
  const bb = brushBox(prm, c);
  let seg = 0;
  const count = () => (sp.closed ? sp.nodes.length : sp.nodes.length - 1);
  while (seg < count()) {
    if (sp.nodes.length >= MAX_ANCHORS) return;
    const n = sp.nodes.length, a = sp.nodes[seg], b = sp.nodes[(seg + 1) % n];
    const p0 = { x: a.x, y: a.y }, c1 = { x: a.ox, y: a.oy }, c2 = { x: b.ix, y: b.iy }, p3 = { x: b.x, y: b.y };
    const xs = [p0.x, c1.x, c2.x, p3.x], ys = [p0.y, c1.y, c2.y, p3.y];
    const off = Math.max(...xs) < bb.x0 || Math.min(...xs) > bb.x1 || Math.max(...ys) < bb.y0 || Math.min(...ys) > bb.y1;
    let touched = false;
    if (!off) for (let i = 0; i <= 8 && !touched; i++) touched = falloff(prm, c, cubicAt(p0, c1, c2, p3, i / 8)) > 0;
    if (!touched) { seg++; continue; }
    const k = Math.min(Math.ceil(segLength(p0, c1, c2, p3) / spacing), MAX_ANCHORS - sp.nodes.length + 1);
    if (k <= 1) { seg++; continue; }
    if (isLine(p0, c1, c2, p3)) {
      a.ox = p0.x + (p3.x - p0.x) / 3; a.oy = p0.y + (p3.y - p0.y) / 3;
      b.ix = p0.x + ((p3.x - p0.x) * 2) / 3; b.iy = p0.y + ((p3.y - p0.y) * 2) / 3;
    }
    // k equal-parameter pieces: split at 1/k, then 1/(k−1) of the rest, …
    let cur = seg;
    for (let j = 0; j < k - 1; j++) { splitSegment(sp, cur, 1 / (k - j)); cur++; }
    seg = cur + 1;
  }
}

/** Where the dab moves point `q`. */
function displace(prm: LiquifyParams, c: Vec, prev: Vec, dab: number, key: number, q: Vec): Vec {
  const f = falloff(prm, c, q), i = prm.intensity;
  if (f <= 0) return q;
  const { rx, ry } = radii(prm), r = Math.max(rx, ry);
  const dx = q.x - c.x, dy = q.y - c.y, len = Math.hypot(dx, dy);
  const ux = len > 1e-9 ? dx / len : 0, uy = len > 1e-9 ? dy / len : 0;
  switch (prm.kind) {
    case 'warp': return { x: q.x + (c.x - prev.x) * i * f, y: q.y + (c.y - prev.y) * i * f };
    case 'twirl': {
      const a = ((prm.rate * Math.PI) / 180) * i * f * 0.25, s = Math.sin(a), co = Math.cos(a);
      return { x: c.x + dx * co - dy * s, y: c.y + dx * s + dy * co };
    }
    case 'pucker': return { x: q.x - dx * i * f * 0.2, y: q.y - dy * i * f * 0.2 };
    case 'bloat': return { x: q.x + ux * i * f * 0.1 * r, y: q.y + uy * i * f * 0.1 * r };
    case 'wrinkle': {
      const amp = i * f * 0.06 * r * (1 + prm.complexity * 0.1);
      return { x: q.x + noise(dab, key, 11) * prm.horizontal * amp, y: q.y + noise(dab, key, 13) * prm.vertical * amp };
    }
  }
}

/** One dab on one subpath (already subdivided). True when something moved. */
function applyDab(sp: SubPath, prm: LiquifyParams, c: Vec, prev: Vec, dab: number, salt: number): boolean {
  const bb = brushBox(prm, c), inBox = (x: number, y: number) => x >= bb.x0 && x <= bb.x1 && y >= bb.y0 && y <= bb.y1;
  let changed = false;
  sp.nodes.forEach((a, ai) => {
    if (!inBox(a.x, a.y) && !inBox(a.ix, a.iy) && !inBox(a.ox, a.oy)) return;
    const key = hash(salt ^ Math.imul(ai, 0x9e3779b9));
    const np = displace(prm, c, prev, dab, key, a);
    const handle = (hx: number, hy: number, k: number): Vec => (Math.hypot(hx - a.x, hy - a.y) < 1e-12 ? np : displace(prm, c, prev, dab, key ^ k, { x: hx, y: hy }));
    const hi = handle(a.ix, a.iy, 1), ho = handle(a.ox, a.oy, 2);
    if (np.x !== a.x || np.y !== a.y || hi.x !== a.ix || hi.y !== a.iy || ho.x !== a.ox || ho.y !== a.oy) {
      changed = true;
      a.x = np.x; a.y = np.y; a.ix = hi.x; a.iy = hi.y; a.ox = ho.x; a.oy = ho.y;
    }
  });
  return changed;
}

function distSeg(p: Vec, a: Vec, b: Vec) {
  const abx = b.x - a.x, aby = b.y - a.y, l2 = abx * abx + aby * aby;
  if (l2 < 1e-18) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / l2));
  return Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t));
}

/** Remove anchors lying flat between their neighbors (every control point within `tol` of the chord). */
export function simplifyFlat(sp: SubPath, tol: number) {
  if (tol <= 0) return;
  const min = sp.closed ? 4 : 3;
  for (let i = sp.closed ? 0 : 1; i < (sp.closed ? sp.nodes.length : sp.nodes.length - 1) && sp.nodes.length > min;) {
    const n = sp.nodes.length, p = sp.nodes[(i - 1 + n) % n], a = sp.nodes[i], q = sp.nodes[(i + 1) % n];
    if (a.r) { i++; continue; } // keep live corners
    const pts: Vec[] = [{ x: p.ox, y: p.oy }, { x: a.ix, y: a.iy }, a, { x: a.ox, y: a.oy }, { x: q.ix, y: q.iy }];
    if (pts.every((v) => distSeg(v, p, q) <= tol)) {
      sp.nodes.splice(i, 1);
      p.ox = p.x + (q.x - p.x) / 3; p.oy = p.y + (q.y - p.y) / 3;
      q.ix = p.x + ((q.x - p.x) * 2) / 3; q.iy = p.y + ((q.y - p.y) * 2) / 3;
    } else i++;
  }
}

/** Apply dabs to world-space path data in place. `first` numbers the dabs (noise) across calls of one stroke. */
export function liquifyPath(d: PathData, prm: LiquifyParams, dabs: Vec[], prevOf: (i: number) => Vec, first = 0, salt = 0): boolean {
  const spacing = detailSpacing(prm);
  let changed = false;
  dabs.forEach((c, k) => {
    d.forEach((sp, si) => {
      if (sp.nodes.length < 2) return;
      subdivide(sp, prm, c, spacing);
      if (applyDab(sp, prm, c, prevOf(k), first + k, salt ^ Math.imul(si + 1, 0x51ed27))) changed = true;
    });
  });
  return changed;
}

/** Simplify's distance for the brush (0 when off or for Wrinkle, which keeps its detail). */
export const simplifyTolerance = (p: LiquifyParams) => (p.kind === 'wrinkle' || p.simplify <= 0 ? 0 : (p.simplify / 100) * detailSpacing(p) * 0.02);

const mapAnchor = (m: Mat, a: Anchor): Anchor => { const p = apply(m, a), i = apply(m, { x: a.ix, y: a.iy }), o = apply(m, { x: a.ox, y: a.oy }); return { ...a, x: p.x, y: p.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y }; };
const mapPath = (m: Mat, d: PathData): PathData => d.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((a) => mapAnchor(m, a)) }));

/**
 * The Liquify tool (Illustrator's liquify brushes as one tool): its mode — Warp, Twirl, Pucker, Bloat or Wrinkle — is
 * picked in the control bar; options live in the editor (the control bar edits them).
 */
export class LiquifyTool implements Tool {
  readonly id = 'liquify' as const;
  cursor = 'crosshair';
  get hint() {
    const extra = holds(this.kind) ? ' · hold still to keep going' : '';
    return `${LIQUIFY_NAMES[this.kind]}: drag over objects to ${({ warp: 'push them along', twirl: 'twirl them', pucker: 'pull them in', bloat: 'push them out', wrinkle: 'wrinkle them' })[this.kind]}${extra} · the selection, or anything under the brush · Alt+drag: brush size · [ ]: size`;
  }
  private at: Vec | null = null;
  private last: Vec | null = null;
  private carry = 0;
  private dabNo = 0;
  private touched = new Set<string>();
  private timer = 0;
  private salt = 0;
  private prevDab: Vec | null = null;
  constructor(private ed: Editor, public kind: LiquifyKind = 'warp') {}
  busy() { return !!this.last; }
  params(): LiquifyParams {
    const o = this.ed.options;
    return { kind: this.kind, width: o.liqWidth, height: o.liqHeight, angle: o.liqAngle, intensity: o.liqIntensity / 100, detail: o.liqDetail, simplify: o.liqSimplify, rate: o.liqRate, complexity: o.liqComplexity, horizontal: o.liqHorizontal / 100, vertical: o.liqVertical / 100 };
  }
  key(e: KeyboardEvent) {
    const up = toolKey('brush.larger', e);
    if (up || toolKey('brush.smaller', e)) {
      const o = this.ed.options, f = up ? 1.2 : 0.83;
      o.liqWidth = Math.max(2, Math.min(5000, o.liqWidth * f)); o.liqHeight = Math.max(2, Math.min(5000, o.liqHeight * f));
      this.ed.hooks.toolOptionsChanged?.(); this.ed.requestRender(); return true;
    }
    return false;
  }
  private altSize: { start: Vec; w: number; h: number } | null = null;
  down(e: PointerInfo) {
    if (e.button !== 0) return;
    if (held('brush.resize', e)) { this.altSize = { start: e.screen, w: this.ed.options.liqWidth, h: this.ed.options.liqHeight }; return; }
    this.last = e.world; this.carry = 0; this.dabNo = 0; this.touched.clear(); this.salt = (Math.random() * 0x7fffffff) | 0; this.prevDab = null;
    this.stroke([e.world]);
    if (holds(this.kind)) this.timer = window.setInterval(() => { if (this.last) this.stroke([this.last]); }, 70);
  }
  move(e: PointerInfo, dragging: boolean) {
    this.at = e.world;
    this.ed.requestRender();
    if (this.altSize && dragging) {
      // Alt+drag sizes the brush (Illustrator): sideways the width, up and down the height (Shift: a circle).
      const o = this.ed.options, z = this.ed.viewport.zoom, a = this.altSize;
      o.liqWidth = Math.max(2, a.w + ((e.screen.x - a.start.x) * 2) / z);
      o.liqHeight = held('line.angle', e) || e.constrain ? o.liqWidth : Math.max(2, a.h - ((e.screen.y - a.start.y) * 2) / z);
      this.ed.hooks.toolOptionsChanged?.();
      return;
    }
    if (!dragging || !this.last) return;
    const prm = this.params();
    const { dabs, carry } = dabsAlong([this.last, e.world], dabSpacing(prm), this.carry);
    this.carry = carry;
    if (dabs.length) this.stroke(dabs);
    this.last = e.world;
  }
  up() {
    clearInterval(this.timer);
    if (this.altSize) { this.altSize = null; return; }
    if (!this.last) return;
    this.last = null;
    const s = this.ed.store, tol = simplifyTolerance(this.params());
    if (tol > 0) for (const id of this.touched) {
      const n = s.get<PathNode>(id); if (!n) continue;
      const m = s.worldMatrix(id), k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
      const d = n.d.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((a) => ({ ...a })) }));
      d.forEach((sp) => simplifyFlat(sp, tol / k));
      s.update(id, { d } as Partial<VNode>, true);
    }
    if (this.touched.size) s.commit(LIQUIFY_NAMES[this.kind]);
    this.touched.clear();
  }
  deactivate() { clearInterval(this.timer); this.at = null; }

  /** The paths the brush can reach: inside the selection, or (nothing selected) any unlocked object under it. */
  private targets(c: Vec, prm: LiquifyParams): string[] {
    const s = this.ed.store, r = Math.max(prm.width, prm.height) / 2;
    const near = (id: string) => { const b = worldBounds(s, id); return !!b && b.x <= c.x + r && b.x + b.w >= c.x - r && b.y <= c.y + r && b.y + b.h >= c.y - r; };
    const out: string[] = [];
    const walk = (id: string) => {
      const n = s.get(id);
      if (!n || !n.visible || s.isLocked(id) || !near(id)) return;
      if (n.type === 'group' || n.type === 'layer') { n.children.forEach(walk); return; }
      if (n.type === 'rect' || n.type === 'ellipse' || n.type === 'star') bakeNode(s, id);
      if (s.get(id)?.type === 'path') out.push(id);
    };
    const sel = topLevelSelection(s);
    (sel.length ? sel : s.doc.root).forEach(walk);
    return out;
  }

  private stroke(dabs: Vec[]) {
    const s = this.ed.store, prm = this.params();
    const c = dabs[dabs.length - 1];
    // Warp moves by the step between dabs; the first dab of a stroke has none.
    const first = this.prevDab ?? dabs[0];
    const prevOf = (k: number) => (k > 0 ? dabs[k - 1] : first);
    this.prevDab = c;
    let any = false;
    for (const id of this.targets(c, prm)) {
      const n = s.get<PathNode>(id)!, m = s.worldMatrix(id), inv = invert(m);
      const w = mapPath(m, n.d);
      if (liquifyPath(w, prm, dabs, prevOf, this.dabNo, this.salt ^ hash(id.length * 7919 + id.charCodeAt(id.length - 1)))) {
        s.update(id, { d: mapPath(inv, w) } as Partial<VNode>, true);
        this.touched.add(id);
        any = true;
      }
    }
    this.dabNo += dabs.length;
    if (any) s.emit('change');
  }

  overlay(ctx: CanvasRenderingContext2D) {
    const p = this.at; if (!p) return;
    const ed = this.ed, k = ed.dpr, q = ed.viewport.toScreen(p), o = ed.options, z = ed.viewport.zoom;
    ctx.save();
    ctx.translate(q.x * k, q.y * k);
    ctx.rotate((-o.liqAngle * Math.PI) / 180);
    ctx.beginPath();
    ctx.ellipse(0, 0, (o.liqWidth / 2) * z * k, (o.liqHeight / 2) * z * k, 0, 0, Math.PI * 2);
    ctx.strokeStyle = COLORS.accent; ctx.lineWidth = 1.2 * k; ctx.setLineDash([4 * k, 3 * k]); ctx.stroke(); ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(0, 0, 1.6 * k, 0, Math.PI * 2); ctx.fillStyle = COLORS.accent; ctx.fill();
    ctx.restore();
  }
}
