// Material Graph's spline nodes (Substance Designer's Spline tools): makers, editors and renderers. The data and the
// drawing are in splines.ts; the 2D view editor and the point lists are in spline2d.ts.
import { docSplines } from './svgdoc';
import type { Graph } from './engine';
import type { GNodeDef, GIn } from './graph';
import { num, int, sel, seed, type PSpec } from './stack';
import {
  type Spline, type SplineVal, type PPt, type CPt, splHandle, splOf, fixed, derive, polyQuad, cubic, through, circle, flatten, at, resample, reverse, mapPts, trim,
  grayOf, rgbOf, traceLoops, textLoops, svgSplines, shapePoints, SHAPE_KINDS, renderSplines, fillSplines, mapSplines, flowSplines, scatterSplines, bridgeMap, EMPTY,
} from './splines';

type P = Record<string, any>;
const S_IN = (k = 's', label = 'Spline', opt = false): GIn => ({ k, label, kind: 'spline', opt });
const GRAY = (k: string, label: string, opt = true): GIn => ({ k, label, kind: 'gray', opt });
const bool = (k: string, label: string, def: boolean, o: Partial<PSpec> = {}): PSpec => ({ k, label, kind: 'bool', def, ...o });
const PREV = (): PSpec[] => [bool('prevPts', 'Show points', true, { group: 'Preview' }), bool('prevEnv', 'Show thickness envelope', false, { group: 'Preview' })];
const withPrev = (v: SplineVal, p: P): SplineVal => ({ ...v, pv: { points: p.prevPts !== false, envelope: !!p.prevEnv } } as any);
const sigOf = (type: string, p: P) => type + ':' + JSON.stringify(p);
/** Append the input splines before this node's own (Designer's "Append Input Spline"). */
const appendIn = (g: Graph, i: Record<string, number | undefined>, p: P, own: SplineVal) => (p.append !== false && i.s != null ? derive([splOf(i.s), own], 'app', [], ([a, b]) => [...a, ...b]) : own);
void (null as unknown as Graph);

// default points: an S across the tile
export const DEF_QUAD: PPt[] = [{ x: 0.15, y: 0.3, h: 1, s: 1, t: 0.05 }, { x: 0.35, y: 0.75, h: 1, s: 1, t: 0.05 }, { x: 0.65, y: 0.25, h: 1, s: 1, t: 0.05 }, { x: 0.85, y: 0.7, h: 1, s: 1, t: 0.05 }];
export const DEF_CUBIC: CPt[] = [{ x: 0.15, y: 0.35, h: 1, t: 0.05, ox: 0.12, oy: 0.25, ix: -0.12, iy: -0.25 }, { x: 0.5, y: 0.5, h: 1, t: 0.05, ox: 0.12, oy: -0.2, ix: -0.12, iy: 0.2 }, { x: 0.85, y: 0.65, h: 1, t: 0.05, ox: 0.12, oy: 0.25, ix: -0.12, iy: -0.25 }];
/** The spline a Poly Quadratic / Cubic / Drawn node makes from its own points (for its build and the 2D view). */
export function ownSplines(type: string, p: P): Spline[] {
  if (type === 'splquad') { const s = polyQuad(p.pts || DEF_QUAD, !!p.closed, p.gsmooth ?? 0); return [p.flip ? reverse(s) : s]; }
  if (type === 'splcubic') { const s = cubic(p.pts || DEF_CUBIC, !!p.closed); return [p.flip ? reverse(s) : s]; }
  if (type === 'spldraw') return (p.strokes || []).filter((st: PPt[]) => st.length > 1).map((st: PPt[]) => polyQuad(st.map((q) => ({ ...q, h: q.h ?? p.h ?? 1, t: q.t ?? p.t ?? 0.05, s: p.smooth ?? 1 })), false));
  return [];
}

// caches for the slow makers (tracing text runs on every compile otherwise)
const textCache = new Map<string, Spline[]>();
function cached(m: Map<string, Spline[]>, key: string, make: () => Spline[]) { let v = m.get(key); if (!v) { v = make(); m.set(key, v); if (m.size > 40) m.delete(m.keys().next().value!); } return v; }
const loopsToSplines = (loops: { x: number; y: number }[][], smooth: number, h: number, t: number) => loops.map((l) => through(l.map((q) => ({ ...q, h, t })), true, smooth));

const SEL_PARAMS = (): PSpec[] => [sel('selMode', 'Spline input', 0, [{ v: 0, l: 'All splines' }, { v: 1, l: 'Single spline' }, { v: 2, l: 'Spline range' }]),
  int('selIndex', 'Spline index', 0, 0, 64, { show: (p) => p.selMode === 1 }), int('selFrom', 'Range from', 0, 0, 64, { show: (p) => p.selMode === 2 }), int('selTo', 'Range to', 1, 0, 64, { show: (p) => p.selMode === 2 })];
const TRIM = (): PSpec[] => [num('start', 'Start', 0, 0, 1, { title: 'Where along each spline it starts (normalized length)' }), num('end', 'End', 1, 0, 1)];

function gen(type: string, label: string, desc: string, params: PSpec[], make: (p: P, i: Record<string, number | undefined>) => SplineVal, ins: GIn[] = [S_IN('s', 'Spline', true)]): GNodeDef {
  return { type, label, cat: 'Splines' as any, icon: 'path', desc, ins, out: 'spline' as any, params: [...params, ...PREV()], build: (g, i, p) => splHandle(withPrev(appendIn(g, i, p, make(p, i)), p)) };
}
function mod(type: string, label: string, desc: string, ins: GIn[], params: PSpec[], make: (p: P, i: Record<string, number | undefined>) => SplineVal): GNodeDef {
  return { type, label, cat: 'Splines' as any, icon: 'path', desc, ins, out: 'spline' as any, params: [...params, ...PREV()], build: (_g, i, p) => splHandle(withPrev(make(p, i), p)) };
}
function rend(type: string, label: string, desc: string, ins: GIn[], params: PSpec[], out: 'gray' | 'color' | 'same', build: (g: Graph, i: Record<string, number | undefined>, p: P) => number): GNodeDef {
  return { type, label, cat: 'Splines' as any, icon: 'path', desc, ins, out, params, build };
}
const HT = (): PSpec[] => [num('h', 'Height', 1, 0, 1, { title: 'The splines’ height (used by Render’s height style, the mappers and scatter)' }), num('t', 'Thickness', 0.05, 0, 0.5, { title: 'The splines’ thickness (used by the mappers, scatter and thickness modes)' })];
const APPEND = (): PSpec => bool('append', 'Append input spline', true, { title: 'With a spline linked in: put this one after the input splines' });

/** Sample a picture along each spline (or at each point in the tile) and set height or thickness. */
function sampleOnto(what: 'h' | 't', p: P, i: Record<string, number | undefined>): SplineVal {
  const src = splOf(i.s); if (i.a == null) return src;
  return derive([src], 'sample' + what + JSON.stringify(p), [i.a], ([list], [tex]) => {
    const f = grayOf(tex); if (!f) return list;
    return list.map((sp, si) => {
      const res = Math.max(2, Math.round(p.res ?? 0)); const base = res > 2 ? through(resample(sp, res), sp.closed) : sp;
      const fl = flatten(base, 24); const N = base.n.length;
      return { closed: base.closed, n: base.n.map((a, k) => {
        const u = base.closed ? k / N : N > 1 ? k / (N - 1) : 0; void fl;
        const v = (p.mode ?? 0) === 0 ? f(a.x, a.y) : f(u, (p.row ?? 0.5) + ((p.mode === 2 ? si * 0.137 : 0) % 1));
        const val = v * (p.mul ?? 1) + (p.add ?? 0); const cur = what === 'h' ? a.h : a.t;
        const nv = (p.op ?? 0) === 0 ? val : p.op === 1 ? cur * val : cur + val;
        return what === 'h' ? { ...a, h: nv } : { ...a, t: Math.max(0, nv * (p.max ?? 1)) };
      }) };
    });
  });
}

export const SPLINE_NODES: GNodeDef[] = [
  // ---- makers
  gen('splquad', 'Spline (Poly Quadratic)', 'Draw a spline with points you move in the 2D view: each point pulls the curve toward it (its Smoothness: 0 a sharp corner, 1 fully round). Click the curve to add a point, right-click a point to remove it, Draw to sketch one freehand',
    [bool('closed', 'Close spline', false), bool('flip', 'Flip direction', false), num('gsmooth', 'Global smoothness adjustment', 0, -1, 1), APPEND()],
    (p) => fixed(sigOf('q', { pts: p.pts, c: p.closed, f: p.flip, g: p.gsmooth }), ownSplines('splquad', p))),
  gen('splcubic', 'Spline (Cubic)', 'Draw a spline with points and Bézier handles in the 2D view (drag a handle; Alt breaks the pair)',
    [bool('closed', 'Close spline', false), bool('flip', 'Flip direction', false), APPEND()],
    (p) => fixed(sigOf('c', { pts: p.pts, c: p.closed, f: p.flip }), ownSplines('splcubic', p))),
  gen('spldraw', 'Spline (Drawn)', 'Sketch splines freehand in the 2D view: each stroke becomes a smooth spline (Clear in Properties starts over)',
    [num('tol', 'Simplify', 0.004, 0.0005, 0.03, { title: 'How far a stroke may be smoothed away from what you drew' }), num('smooth', 'Smoothness', 1, 0, 1), ...HT(), APPEND()],
    (p) => fixed(sigOf('d', { s: p.strokes, sm: p.smooth, h: p.h, t: p.t }), ownSplines('spldraw', p))),
  gen('splcircle', 'Spline Circle', 'A circle (or an arc, or an ellipse) of points',
    [num('cx', 'Center X', 0.5, 0, 1), num('cy', 'Center Y', 0.5, 0, 1), num('rx', 'Radius X', 0.35, 0, 1, { pairY: 'ry' }), num('ry', 'Radius Y', 0.35, 0, 1), int('count', 'Points amount', 8, 2, 64),
      num('rot', 'Rotation', 0, 0, 360), num('a0', 'Arc start', 0, 0, 360), num('a1', 'Arc end', 360, 0, 360), ...HT(), APPEND()],
    (p) => fixed(sigOf('o', p), [circle({ cx: p.cx ?? 0.5, cy: p.cy ?? 0.5, rx: p.rx ?? 0.35, ry: p.ry ?? p.rx ?? 0.35, count: p.count ?? 8, rot: p.rot ?? 0, a0: p.a0, a1: p.a1, h: p.h, t: p.t })])),
  gen('splshape', 'Spline Shape', 'Ready-made paths: star, polygon, heart, rounded rectangle, wave, zigzag, spiral, infinity, flower, gear, arrow, cross, drop, crescent, lightning',
    [sel('kind', 'Shape', 0, SHAPE_KINDS.map((l, v) => ({ v, l }))), int('n', 'Points / sides / waves', 5, 2, 32), num('inner', 'Inner size', 0.45, 0.05, 1, { title: 'Star’s inner points, flower petals, gear teeth, rectangle height, cross arms' }),
      num('r', 'Size', 0.35, 0.02, 0.7), num('round', 'Smoothness', 0, 0, 1), num('turns', 'Turns', 3, 0.5, 12, { show: (p) => p.kind === 6 }), num('amp', 'Amplitude', 0.3, 0, 1, { show: (p) => p.kind === 4 || p.kind === 5 }),
      num('cx', 'Center X', 0.5, 0, 1), num('cy', 'Center Y', 0.5, 0, 1), num('rot', 'Rotation', 0, 0, 360), num('sx', 'Stretch X', 1, 0.1, 4, { pairY: 'sy' }), num('sy', 'Stretch Y', 1, 0.1, 4), ...HT(), APPEND()],
    (p) => {
      const sh = shapePoints(p.kind ?? 0, { n: p.n ?? 5, inner: p.inner ?? 0.45, r: p.r ?? 0.35, turns: p.turns ?? 3, amp: p.amp ?? 0.3, round: p.round ?? 0 });
      const r = ((p.rot ?? 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r), sx = p.sx ?? 1, sy = p.sy ?? sx;
      const sp = mapPts(polyQuad(sh.pts.map((q) => ({ ...q, h: p.h ?? 1, t: p.t ?? 0.05 })), sh.closed), (x, y) => { const dx = (x - 0.5) * sx, dy = (y - 0.5) * sy; return [(p.cx ?? 0.5) + c * dx - s * dy, (p.cy ?? 0.5) + s * dx + c * dy]; });
      return fixed(sigOf('sh', p), [sp]);
    }),
  gen('spltext', 'Text to Spline', 'Text in any font installed on this computer, as closed splines round each letter (and its holes): fill it, render its outline, scatter along it',
    [{ k: 'text', label: 'Text', kind: 'text', def: 'Text', title: 'Write \\n for a new line' } as PSpec,
      sel('font', 'Font', 'system-ui', ['system-ui', 'sans-serif', 'serif', 'monospace', 'Arial', 'Arial Black', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Georgia', 'Times New Roman', 'Courier New', 'Impact', 'Comic Sans MS', 'Segoe UI', 'Consolas', 'cursive', 'fantasy'].map((v) => ({ v, l: v === 'system-ui' ? 'System UI' : v }))),
      bool('bold', 'Bold', true), bool('italic', 'Italic', false), num('size', 'Size', 0.25, 0.02, 1), num('x', 'Position X', 0.5, 0, 1), num('y', 'Position Y', 0.5, 0, 1), sel('align', 'Align', 1, [{ v: 0, l: 'Left' }, { v: 1, l: 'Center' }, { v: 2, l: 'Right' }]),
      num('spacing', 'Letter spacing', 0, -0.2, 1), num('lineH', 'Line height', 1.1, 0.5, 3), num('rot', 'Rotation', 0, -180, 180), num('tol', 'Simplify', 1, 0.3, 6, { title: 'Fewer points (smoother, less exact)' }), num('smooth', 'Smoothness', 0.6, 0, 1), ...HT(), APPEND()],
    (p) => { const key = JSON.stringify([p.text, p.font, p.bold, p.italic, p.size, p.x, p.y, p.align, p.spacing, p.lineH, p.rot, p.tol, p.smooth, p.h, p.t]);
      return fixed('tx' + key, cached(textCache, key, () => loopsToSplines(textLoops({ text: String(p.text ?? 'Text').replace(/\\n/g, '\n'), font: p.font, bold: p.bold, italic: p.italic, size: p.size ?? 0.25, x: p.x ?? 0.5, y: p.y ?? 0.5, align: p.align ?? 1, spacing: p.spacing ?? 0, lineH: p.lineH ?? 1.1, rot: p.rot ?? 0, tol: p.tol ?? 1 }), p.smooth ?? 0.6, p.h ?? 1, p.t ?? 0.05))); }),
  gen('splsvg', 'SVG to Spline', 'Your own vector drawing as splines: every path, rectangle, circle, ellipse, line and polygon of an SVG (with their transforms), in the same place the SVG node draws them. Draw it in the 2D view with Inkscape-style tools, or open its code (</>)',
    [{ k: 'd', label: 'Path data (d)', kind: 'text', def: 'M10 80 C 40 10, 65 10, 95 80 S 150 150, 180 80', show: (p) => !p.svg } as PSpec, bool('fit', 'Fit to the tile', true, { show: (p) => !p.svg }), num('margin', 'Margin', 0.08, 0, 0.45, { show: (p) => !p.svg && p.fit !== false }), bool('flipY', 'Flip vertically (SVG’s y goes down)', true, { show: (p) => !p.svg }),
      sel('fitMode', 'Fit', 'meet', [{ v: 'meet', l: 'Keep proportions' }, { v: 'stretch', l: 'Stretch to the tile' }], { show: (p) => !!p.svg }), ...HT(), APPEND()],
    (p) => p.svg ? fixed(sigOf('svgdoc', { s: p.svg, h: p.h, t: p.t, f: p.fitMode }), docSplines(p.svg, p.h ?? 1, p.t ?? 0.05, p.fitMode === 'stretch' ? 'stretch' : 'meet'))
      : fixed(sigOf('svg', p), svgSplines(p.d || '', { fit: p.fit !== false, margin: p.margin ?? 0.08, flipY: p.flipY !== false }).map((s) => ({ ...s, n: s.n.map((a) => ({ ...a, h: p.h ?? 1, t: p.t ?? 0.05 })) })))),
  mod('splmask', 'Mask to Spline', 'Traces the outlines of the light shapes in a picture into closed splines (Designer’s Mask to Paths and Paths to Spline)', [GRAY('a', 'Mask', false)],
    [num('thr', 'Threshold', 0.5, 0.01, 0.99), num('tol', 'Simplify', 1, 0.2, 6), int('minPts', 'Smallest outline', 8, 3, 200, { title: 'Outlines with fewer points are left out' }), num('smooth', 'Smoothness', 0.7, 0, 1), ...HT()],
    (p, i) => i.a == null ? EMPTY : derive([], 'mask' + JSON.stringify(p), [i.a], (_x, [tex]) => {
      const f = grayOf(tex); if (!f) return []; const W = 256; const g = new Float32Array(W * W); for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) g[y * W + x] = f((x + 0.5) / W, 1 - (y + 0.5) / W);
      return loopsToSplines(traceLoops(g, W, W, p.thr ?? 0.5, p.tol ?? 1, p.minPts ?? 8), p.smooth ?? 0.7, p.h ?? 1, p.t ?? 0.05);
    })),
  gen('splweave', 'Spline Weave', 'Woven threads as splines, their point heights taking each thread over and under (plain, twill, satin, basket, herringbone, oxford): straight into Spline Mapper for fabric, wicker, chain mail',
    [sel('weave', 'Weave', 0, ['Plain', 'Twill 2/2', 'Twill 2/1', 'Satin (5)', 'Basket 2×2', 'Herringbone', 'Oxford'].map((l, v) => ({ v, l }))), int('nx', 'Threads X', 8, 1, 64, { pairY: 'ny', title: 'Warp threads across (whole numbers repeat seamlessly)' }), int('ny', 'Threads Y', 8, 1, 64),
      sel('which', 'Threads', 0, [{ v: 0, l: 'Weft then warp' }, { v: 1, l: 'Weft only (across)' }, { v: 2, l: 'Warp only (up)' }]), num('hi', 'Over height', 1, 0, 1), num('lo', 'Under height', 0.2, 0, 1),
      num('t', 'Thickness', 0.045, 0.002, 0.3, { title: 'Half the thread width, as a part of the tile' }), num('wob', 'Waviness', 0, 0, 0.5, { title: 'Threads wander sideways a little (a part of the gap)' }), num('tRnd', 'Thickness random', 0, 0, 1), seed(), APPEND()],
    (p) => fixed(sigOf('weave', p), weave(p))),
  gen('splpaint', 'Paths from Texture Painting', 'Your Texture Painting paths, in UV space: in Texture Painting, right-click a path in the viewport’s Paths list › Copy as UV splines (or Copy all), then Paste here. Breaks where a path crosses a UV seam',
    [num('smooth', 'Smoothness', 1, 0, 1), ...HT(), APPEND()],
    (p) => fixed(sigOf('paint', { s: p.strokes, sm: p.smooth, h: p.h, t: p.t }), (p.strokes || []).filter((st: PPt[]) => st.length > 1).map((st: PPt[]) => through(st.map((q) => ({ x: q.x, y: q.y, h: p.h ?? 1, t: p.t ?? 0.05 })), false, p.smooth ?? 1)))),
  mod('splflowlines', 'Splines from Flow', 'Streamlines that follow a vector map (red across, green up, like Vector warp’s) or an angle map (gray: black 0°, white a full turn): hair, wood grain, brushed metal and currents bending round shapes', [{ k: 'a', label: 'Vector / angle map', kind: 'any', opt: false }],
    [sel('mode', 'Map is', 0, [{ v: 0, l: 'Vector (red, green)' }, { v: 1, l: 'Angle (gray)' }]), int('count', 'Lines', 48, 1, 1024), num('len', 'Length', 0.3, 0.01, 2), int('steps', 'Steps', 40, 4, 200),
      bool('both', 'Grow both ways', true), num('angle', 'Angle offset', 0, -180, 180), num('jit', 'Seed jitter', 1, 0, 1), num('lenRnd', 'Length random', 0.3, 0, 1), ...HT(), seed()],
    (p, i) => i.a == null ? EMPTY : derive([], 'flowl' + JSON.stringify(p), [i.a], (_x, [tex]) => {
      const f = rgbOf(tex); if (!f) return []; const out: Spline[] = []; const N = Math.max(1, p.count ?? 48); const side = Math.ceil(Math.sqrt(N)); const off = ((p.angle ?? 0) * Math.PI) / 180;
      const dir = (x: number, y: number) => { const c = f(x, y); let dx: number, dy: number; if ((p.mode ?? 0) === 1) { const a = c[0] * Math.PI * 2 + off; dx = Math.cos(a); dy = Math.sin(a); } else { const a0 = Math.atan2(c[1] * 2 - 1, c[0] * 2 - 1) + off; const m = Math.hypot(c[0] * 2 - 1, c[1] * 2 - 1); dx = Math.cos(a0) * Math.min(1, m * 4); dy = Math.sin(a0) * Math.min(1, m * 4); } return [dx, dy]; };
      for (let k = 0; k < N; k++) {
        const r = rnd2(k, p.seed ?? 0); const sx = ((k % side) + 0.5 + (r[0] - 0.5) * (p.jit ?? 1)) / side, sy = (Math.floor(k / side) + 0.5 + (r[1] - 0.5) * (p.jit ?? 1)) / side;
        const L = (p.len ?? 0.3) * (1 - (p.lenRnd ?? 0) * rnd2(k + 77, p.seed ?? 0)[0]); const steps = Math.max(2, p.steps ?? 40); const h = L / steps;
        const trace = (sgn: number) => { const pts: { x: number; y: number }[] = []; let x = sx, y = sy; for (let j = 0; j < (p.both !== false ? steps / 2 : steps); j++) { const [dx, dy] = dir(x, y); const d1 = dir(x + dx * h * 0.5 * sgn, y + dy * h * 0.5 * sgn); x += d1[0] * h * sgn; y += d1[1] * h * sgn; pts.push({ x, y }); if (Math.hypot(d1[0], d1[1]) < 0.02) break; } return pts; };
        const fw = trace(1), bw = p.both !== false ? trace(-1).reverse() : []; const pts = [...bw, { x: sx, y: sy }, ...fw]; if (pts.length < 3) continue;
        const keep = pts.filter((_, j) => j % 2 === 0 || j === pts.length - 1);
        out.push(through(keep.map((q) => ({ ...q, h: p.h ?? 1, t: p.t ?? 0.05 })), false));
      }
      return out;
    })),
  mod('sploffset', 'Spline Offset / Outline', 'Parallel copies of the splines at a distance (stitching beside a seam, road lines, rings), or a closed outline round each one (for Spline Fill)', [S_IN()],
    [sel('mode', 'Make', 0, [{ v: 0, l: 'Parallel copies' }, { v: 1, l: 'Outline round each spline' }]), num('dist', 'Distance', 0.02, -0.5, 0.5), int('count', 'Copies', 1, 1, 32, { show: (p) => (p.mode ?? 0) === 0 }),
      sel('side', 'Side', 2, [{ v: 0, l: 'Left' }, { v: 1, l: 'Right' }, { v: 2, l: 'Both' }], { show: (p) => (p.mode ?? 0) === 0 }), bool('keep', 'Keep the input splines', true, { show: (p) => (p.mode ?? 0) === 0 }),
      bool('byT', 'Distance follows thickness', false, { title: 'Each point offset by its own thickness × Distance × 10' }), bool('caps', 'Round ends', true, { show: (p) => p.mode === 1 }), int('res', 'Resolution (points)', 96, 8, 512)],
    (p, i) => derive([splOf(i.s)], 'off' + JSON.stringify(p), [], ([list]) => {
      const out: Spline[] = []; const res = Math.max(8, p.res ?? 96);
      const shift = (sp: Spline, d: number) => { const pts = resample(sp, res); return pts.map((q) => { const k = p.byT ? d * q.t * 10 : d; return { x: q.x - q.dy * k, y: q.y + q.dx * k, h: q.h, t: q.t }; }); };
      for (const sp of list) {
        if ((p.mode ?? 0) === 1) {
          const d = Math.abs(p.dist ?? 0.02); const L = shift(sp, d), Rr = shift(sp, -d).reverse();
          if (sp.closed) { out.push(through(L, true), through(Rr, true)); continue; }
          const cap = (a: { x: number; y: number }, b: { x: number; y: number }) => { if (p.caps === false) return []; const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, r = Math.hypot(a.x - cx, a.y - cy); const a0 = Math.atan2(a.y - cy, a.x - cx); return [1, 2, 3].map((j) => ({ x: cx + Math.cos(a0 - (j * Math.PI) / 4) * r, y: cy + Math.sin(a0 - (j * Math.PI) / 4) * r })); };
          out.push(through([...L, ...cap(L[L.length - 1], Rr[0]), ...Rr, ...cap(Rr[Rr.length - 1], L[0])].map((q) => ({ ...q, h: (q as any).h ?? 1, t: (q as any).t ?? 0.05 })), true));
        } else {
          if (p.keep !== false) out.push(sp);
          for (let c = 1; c <= Math.max(1, p.count ?? 1); c++) { const d = (p.dist ?? 0.02) * c;
            if ((p.side ?? 2) !== 1) out.push(through(shift(sp, d), sp.closed)); if ((p.side ?? 2) !== 0) out.push(through(shift(sp, -d), sp.closed)); }
        }
      }
      return out;
    })),
  // ---- editing
  mod('spl2d', 'Spline 2D Transform', 'Move, turn and scale splines (about a pivot), and change their height and thickness', [S_IN()],
    [num('ox', 'Offset X', 0, -1, 1), num('oy', 'Offset Y', 0, -1, 1), num('rot', 'Rotation', 0, -180, 180), num('sx', 'Scale X', 1, 0, 4, { pairY: 'sy' }), num('sy', 'Scale Y', 1, 0, 4),
      num('px', 'Pivot X', 0.5, 0, 1), num('py', 'Pivot Y', 0.5, 0, 1), num('hMul', 'Height multiplier', 1, 0, 4), num('hAdd', 'Height offset', 0, -1, 1), num('tMul', 'Thickness multiplier', 1, 0, 8), bool('flip', 'Flip direction', false)],
    (p, i) => derive([splOf(i.s)], 'x2d' + JSON.stringify(p), [], ([list]) => {
      const r = ((p.rot ?? 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r), sx = p.sx ?? 1, sy = p.sy ?? sx, px = p.px ?? 0.5, py = p.py ?? 0.5;
      return list.map((sp) => { const m = mapPts(sp, (x, y) => { const dx = (x - px) * sx, dy = (y - py) * sy; return [px + c * dx - s * dy + (p.ox ?? 0), py + s * dx + c * dy + (p.oy ?? 0)]; }, (a) => ({ h: a.h * (p.hMul ?? 1) + (p.hAdd ?? 0), t: a.t * (p.tMul ?? 1) })); return p.flip ? reverse(m) : m; });
    })),
  mod('splappend', 'Spline Append', 'Puts the splines of the inputs one after another in a list (the order counts for bridges and mappers)', [S_IN('a', 'Spline 1', true), S_IN('b', 'Spline 2', true), S_IN('c', 'Spline 3', true), S_IN('d', 'Spline 4', true)],
    [bool('flip1', 'Flip spline 1 direction', false), bool('flip2', 'Flip spline 2 direction', false)],
    (p, i) => derive(['a', 'b', 'c', 'd'].map((k) => splOf(i[k])), 'append' + JSON.stringify(p), [], (ls) => ls.flatMap((l, k) => (k === 0 && p.flip1) || (k === 1 && p.flip2) ? l.map(reverse) : l))),
  mod('splmerge', 'Spline Merge List', 'Joins all the splines of a list into one, end to start (before Spline Fill, for one smooth shape)', [S_IN()], [bool('closed', 'Close spline', false), num('smooth', 'Joint smoothness', 0, 0, 1)],
    (p, i) => derive([splOf(i.s)], 'merge' + JSON.stringify(p), [], ([list]) => {
      if (!list.length) return []; const n = list.flatMap((sp) => (sp.closed ? [...sp.n, { ...sp.n[0] }] : sp.n).map((a) => ({ ...a })));
      return [{ closed: !!p.closed, n }];
    })),
  mod('splselect', 'Spline Select', 'Keeps one spline or a range of them, and trims their start and end', [S_IN()], [...SEL_PARAMS(), ...TRIM(), bool('invert', 'Invert selection', false)],
    (p, i) => derive([splOf(i.s)], 'sel' + JSON.stringify(p), [], ([list]) => {
      const m = p.selMode ?? 0; const keep = (k: number) => m === 1 ? k === (p.selIndex ?? 0) : m === 2 ? k >= (p.selFrom ?? 0) && k <= (p.selTo ?? 1) : true;
      return list.filter((_, k) => keep(k) !== !!p.invert).map((s) => trim(s, p.start ?? 0, p.end ?? 1, 64));
    })),
  mod('splsampleh', 'Spline Sample Height', 'Sets the splines’ height from a picture: where they lie on it (texture space) or along them (the picture read left to right)', [S_IN(), GRAY('a', 'Height map')],
    [sel('mode', 'Sampling', 0, [{ v: 0, l: 'Texture space' }, { v: 1, l: 'Along the spline' }, { v: 2, l: 'Along, a row per spline' }]), num('row', 'Row', 0.5, 0, 1, { show: (p) => (p.mode ?? 0) !== 0 }),
      sel('op', 'Combine', 0, [{ v: 0, l: 'Replace' }, { v: 1, l: 'Multiply' }, { v: 2, l: 'Add' }]), num('mul', 'Multiplier', 1, 0, 4), num('add', 'Offset', 0, -1, 1), int('res', 'Resolution (points)', 32, 2, 256, { title: 'The spline is redrawn through this many points so the height can change along it' })],
    (p, i) => sampleOnto('h', p, i)),
  mod('splsamplet', 'Spline Sample Thickness', 'Sets the splines’ thickness from a picture (texture space or along them)', [S_IN(), GRAY('a', 'Thickness map')],
    [sel('mode', 'Sampling', 0, [{ v: 0, l: 'Texture space' }, { v: 1, l: 'Along the spline' }, { v: 2, l: 'Along, a row per spline' }]), num('row', 'Row', 0.5, 0, 1, { show: (p) => (p.mode ?? 0) !== 0 }),
      sel('op', 'Combine', 0, [{ v: 0, l: 'Replace' }, { v: 1, l: 'Multiply' }, { v: 2, l: 'Add' }]), num('mul', 'Multiplier', 1, 0, 4), num('add', 'Offset', 0, -1, 1), num('max', 'Max thickness', 0.06, 0, 0.5), int('res', 'Resolution (points)', 32, 2, 256)],
    (p, i) => sampleOnto('t', p, i)),
  mod('splwarp', 'Spline Warp', 'Pushes the splines sideways by a picture (0.5 stays, white one way, black the other): wobbly lines, cracks, roots', [S_IN(), GRAY('a', 'Warp map')],
    [num('amt', 'Intensity', 0.05, -0.5, 0.5), sel('mode', 'Sampling', 0, [{ v: 0, l: 'Texture space' }, { v: 1, l: 'Along the spline' }]), int('res', 'Resolution (points)', 64, 4, 512), bool('scaleT', 'Scale by thickness', false)],
    (p, i) => i.a == null ? splOf(i.s) : derive([splOf(i.s)], 'warp' + JSON.stringify(p), [i.a], ([list], [tex]) => {
      const f = grayOf(tex); if (!f) return list;
      return list.map((sp, si) => { const pts = resample(sp, p.res ?? 64); const N = pts.length;
        return through(pts.map((q, k) => { const u = sp.closed ? k / N : k / (N - 1); const v = (p.mode ?? 0) === 0 ? f(q.x, q.y) : f(u, (0.5 + si * 0.137) % 1); const d = (v - 0.5) * 2 * (p.amt ?? 0.05) * (p.scaleT ? q.t * 10 : 1);
          return { x: q.x - q.dy * d, y: q.y + q.dx * d, h: q.h, t: q.t }; }), sp.closed); });
    })),
  mod('splbridge2', 'Spline Bridge (2 Splines)', 'Splines running from one spline to the other (at the same place along each), or in-between copies blending one into the other', [S_IN('a', 'Spline 1'), S_IN('b', 'Spline 2')],
    [sel('mode', 'Mode', 0, [{ v: 0, l: 'Bridges across (from 1 to 2)' }, { v: 1, l: 'In-between copies' }]), int('count', 'Amount', 12, 1, 256), bool('ends', 'Include the input splines', false, { show: (p) => p.mode === 1 }),
      num('bend', 'Bend', 0, -1, 1, { show: (p) => (p.mode ?? 0) === 0, title: 'Arches the bridges sideways' }), num('jit', 'Position random', 0, 0, 1), seed()],
    (p, i) => derive([splOf(i.a), splOf(i.b)], 'br2' + JSON.stringify(p), [], ([la, lb]) => { const A = la[0], B = lb[0]; if (!A || !B) return [...la, ...lb]; return bridge([A, B], p); })),
  mod('splbridgel', 'Spline Bridge (List)', 'Splines running through every spline of a list in order (at the same place along each): trails, ribs, fields of lines', [S_IN()],
    [sel('mode', 'Mode', 0, [{ v: 0, l: 'Bridges across the list' }, { v: 1, l: 'In-between copies' }]), int('count', 'Amount', 16, 1, 256), num('smooth', 'Smoothness', 1, 0, 1, { show: (p) => (p.mode ?? 0) === 0 }), bool('ends', 'Include the input splines', false, { show: (p) => p.mode === 1 }), num('jit', 'Position random', 0, 0, 1), seed()],
    (p, i) => derive([splOf(i.s)], 'brl' + JSON.stringify(p), [], ([list]) => (list.length < 2 ? list : bridge(list, p)))),
  mod('splonspl', 'Scatter Splines on Splines', 'Copies of the Child splines placed along the Parent splines, turned along them (Designer 14.1’s node): branches, veins, hair, leaves on a stem', [S_IN('a', 'Parent'), S_IN('b', 'Child')],
    [int('count', 'Amount', 10, 1, 256), ...TRIM(), num('scale', 'Scale', 0.3, 0, 2), num('scaleRnd', 'Scale random', 0.3, 0, 1), bool('align', 'Align with tangent', true), num('rot', 'Rotation', 45, -180, 180), num('rotRnd', 'Rotation random', 0.1, 0, 1),
      bool('alt', 'Alternate sides', true), num('offN', 'Offset across', 0, -0.5, 0.5), num('pivX', 'Child pivot X', 0, -0.5, 1.5, { title: 'The point of the child that sits on the parent (in the child’s tile)' }), num('pivY', 'Child pivot Y', 0.5, -0.5, 1.5), bool('thickScale', 'Scale by parent thickness', false), seed()],
    (p, i) => derive([splOf(i.a), splOf(i.b)], 'sos' + JSON.stringify(p), [], ([par, ch]) => {
      const out: Spline[] = []; let k = 0;
      for (const sp of par) { const f = flatten(sp, 24); const N = Math.max(1, p.count ?? 10);
        for (let j = 0; j < N; j++, k++) { const u = (p.start ?? 0) + ((p.end ?? 1) - (p.start ?? 0)) * (N === 1 ? 0.5 : j / (N - 1)); const q = at(f, u); const r = rnd2(k, p.seed ?? 0);
          const side = p.alt !== false && j % 2 ? -1 : 1; const ang = (p.align !== false ? Math.atan2(q.dy, q.dx) : 0) + side * ((p.rot ?? 45) + (r[0] - 0.5) * 360 * (p.rotRnd ?? 0)) * Math.PI / 180;
          const sc = (p.scale ?? 0.3) * (1 - (p.scaleRnd ?? 0) * r[1]) * (p.thickScale ? q.t * 10 : 1); const c = Math.cos(ang), s = Math.sin(ang);
          const ox = q.x - q.dy * (p.offN ?? 0) * side, oy = q.y + q.dx * (p.offN ?? 0) * side;
          for (const cs of ch) out.push(mapPts(cs, (x, y) => { const dx = (x - (p.pivX ?? 0)) * sc, dy = (y - (p.pivY ?? 0.5)) * sc * side; return [ox + c * dx - s * dy, oy + s * dx + c * dy]; }, (a) => ({ h: a.h * q.h, t: a.t * sc }))); } }
      return out;
    })),
  // ---- drawing
  rend('splrender', 'Spline Render', 'Draws the splines as lines over the Background: solid, a gradient along them or their height; thickness from the image, in pixels or from the splines; random cuts', [S_IN(), GRAY('bg', 'Background')],
    [...SEL_PARAMS(), ...TRIM(), int('segs', 'Segments amount', 64, 4, 512), sel('thMode', 'Thickness size mode', 0, [{ v: 0, l: 'Image' }, { v: 1, l: 'Pixels' }, { v: 2, l: 'From the spline' }]),
      num('th', 'Thickness (image)', 0.005, 0, 0.2, { show: (p) => (p.thMode ?? 0) === 0 }), num('thPx', 'Thickness (px)', 2, 0.5, 64, { show: (p) => p.thMode === 1 }), num('thMul', 'Thickness multiplier', 1, 0, 4, { show: (p) => p.thMode === 2 }),
      sel('prof', 'Profile', 0, [{ v: 0, l: 'Flat' }, { v: 1, l: 'Round' }, { v: 2, l: 'Bell' }, { v: 3, l: 'Sharp (ridge)' }]),
      num('bgK', 'Background intensity', 1, 0, 1, { group: 'Color' }), sel('style', 'Spline style', 0, [{ v: 0, l: 'Solid' }, { v: 1, l: 'Gradient (along)' }, { v: 2, l: 'Height' }], { group: 'Color' }), num('color', 'Spline color', 1, 0, 1, { group: 'Color' }),
      num('lumRnd', 'Random luminance', 0, 0, 1, { group: 'Color' }), sel('blend', 'Blend mode', 0, [{ v: 0, l: 'Max (brightest)' }, { v: 1, l: 'Add' }], { group: 'Color' }),
      num('cutS', 'Random segments start', 0, 0, 1, { group: 'Random segments', title: 'How likely pieces near the start are cut out' }), num('cutE', 'Random segments end', 0, 0, 1, { group: 'Random segments' }), seed()],
    'gray', (g, i, p) => renderSplines(g, splOf(i.s), i.bg, p)),
  rend('splfill', 'Spline Fill', 'Fills the inside of the splines (closed or not): all together, so holes stay holes (letters), or each on its own with its own value', [S_IN(), GRAY('bg', 'Background')],
    [...SEL_PARAMS(), sel('each', 'Fill', 0, [{ v: 0, l: 'All together (holes cut out)' }, { v: 1, l: 'Each spline on its own' }]), sel('rule', 'Fill rule', 1, [{ v: 0, l: 'Nonzero' }, { v: 1, l: 'Even-odd' }]),
      sel('style', 'Value', 0, [{ v: 0, l: 'Solid' }, { v: 1, l: 'Spline height' }, { v: 2, l: 'Spline index (gradient)' }], { show: (p) => p.each === 1 }), num('color', 'Fill color', 1, 0, 1), num('lumRnd', 'Random luminance', 0, 0, 1, { show: (p) => p.each === 1 }),
      num('bgK', 'Background intensity', 1, 0, 1), sel('blend', 'Blend mode', 0, [{ v: 0, l: 'Max' }, { v: 1, l: 'Add' }]), int('segs', 'Segments amount', 64, 4, 512), seed()],
    'gray', (g, i, p) => fillSplines(g, splOf(i.s), i.bg, p)),
  ...([['splmapg', 'Spline Mapper (Grayscale)', 'gray'], ['splmapc', 'Spline Mapper (Color)', 'color']] as const).map(([type, label, kind]) => rend(type, label,
    'Lays a picture along the splines, as a flat ribbon or a (half) cylinder: ropes, cables, vines, roads. Gives the color, a height (with the cylinder and the spline height), the UVs or a value per spline',
    [S_IN(), { k: 'cm', label: kind === 'gray' ? 'Grayscale map' : 'Color map', kind: kind === 'gray' ? 'gray' : 'color', opt: true }, GRAY('hm', 'Height map'), { k: 'bg', label: 'Background', kind: kind === 'gray' ? 'gray' : 'color', opt: true }],
    [sel('out', 'Output', 0, ['Color', 'Height', 'UV', 'ID (per spline)'].map((l, v) => ({ v, l }))), ...SEL_PARAMS(), ...TRIM(), int('segs', 'Segments amount', 64, 4, 512),
      bool('auto', 'Auto scale UVs', true, { title: 'Keeps the picture square along the spline (repeats as often as fits)' }), num('ux', 'UV scale X', 1, 0.05, 32, { pairY: 'uy' }), num('uy', 'UV scale Y', 1, 0.05, 32),
      sel('thMode', 'Thickness mode', 1, [{ v: 0, l: 'Manual' }, { v: 1, l: 'From the spline' }]), num('th', 'Thickness', 0.02, 0, 0.3, { show: (p) => p.thMode === 0 }), num('thMul', 'Thickness multiplier', 0.5, 0, 4, { show: (p) => (p.thMode ?? 1) === 1 }),
      sel('shape', 'Shape', 0, [{ v: 0, l: 'Plane' }, { v: 1, l: 'Half cylinder' }, { v: 2, l: 'Cylinder' }]), num('cylK', 'Cylinder height multiplier', 1, 0, 2, { show: (p) => (p.shape ?? 0) > 0 }), num('cylOff', 'Cylinder height offset', 0, 0, 1, { show: (p) => (p.shape ?? 0) > 0 }),
      num('twist', 'Twist UVs intensity', 0, -16, 16, { show: (p) => (p.shape ?? 0) > 0, title: 'Turns of the picture round the cylinder from start to end' }), num('splK', 'Spline height multiplier', 0, 0, 2), num('inK', 'Input height multiplier', 1, 0, 2)],
    kind === 'gray' ? 'gray' : 'color', (g, i, p) => mapSplines(g, splOf(i.s), { color: i.cm, height: i.hm, bg: i.bg }, p))),
  ...([['splscatg', 'Scatter on Spline (Grayscale)', false], ['splscatc', 'Scatter on Spline (Color)', true]] as const).map(([type, label, color]) => rend(type, label,
    'Places shapes along the splines (a built-in pattern or the Pattern inputs): by amount or spacing, sized, turned with the spline, offset, duplicated, random. Rivets, stitches, chains, dotted lines, leaves',
    [S_IN(), ...[1, 2, 3, 4].map((n) => ({ k: 'p' + n, label: 'Pattern ' + n, kind: color ? 'color' : 'gray', opt: true } as GIn)), { k: 'bg', label: 'Background', kind: color ? 'color' : 'gray', opt: true }],
    [...SEL_PARAMS(), sel('mode', 'Scatter mode', 0, [{ v: 0, l: 'Shape amount' }, { v: 1, l: 'Shape spacing' }]), int('amount', 'Shape amount', 16, 1, 1024, { show: (p) => (p.mode ?? 0) === 0 }), num('spacing', 'Shape spacing', 0.05, 0.002, 1, { show: (p) => p.mode === 1 }), ...TRIM(),
      sel('pattern', 'Pattern', 2, ['Pattern input', 'Square', 'Disc', 'Paraboloid', 'Bell', 'Gaussian', 'Thorn', 'Pyramid', 'Brick', 'Gradation', 'Waves', 'Half bell', 'Ridged bell', 'Crescent', 'Capsule', 'Cone', 'Hemisphere'].map((l, v) => ({ v, l })), { group: 'Pattern' }),
      num('spec', 'Pattern specific', 0.2, 0, 1, { group: 'Pattern' }), sel('dist', 'Pattern input distribution', 0, ['Random', 'Along the spline', 'By shape number', 'By spline'].map((l, v) => ({ v, l })), { group: 'Pattern' }),
      int('dup', 'Duplicates amount', 1, 1, 16, { group: 'Duplicates', title: 'Copies side by side across the spline' }), num('dupGap', 'Duplicates offset', 0.03, 0, 0.3, { group: 'Duplicates' }),
      sel('sizeMode', 'Size mode', 0, [{ v: 0, l: 'Normal' }, { v: 1, l: 'Use thickness from spline' }], { group: 'Size' }), sel('thAff', 'Thickness affects', 0, [{ v: 0, l: 'X and Y' }, { v: 1, l: 'X' }, { v: 2, l: 'Y' }], { group: 'Size', show: (p) => p.sizeMode === 1 }),
      num('thK', 'Thickness scale', 10, 0, 40, { group: 'Size', show: (p) => p.sizeMode === 1 }), num('sx', 'Size X', 0.03, 0.001, 0.5, { group: 'Size', pairY: 'sy' }), num('sy', 'Size Y', 0.03, 0.001, 0.5, { group: 'Size' }),
      num('sxRnd', 'Size random X', 0, 0, 1, { group: 'Size' }), num('syRnd', 'Size random Y', 0, 0, 1, { group: 'Size' }), num('scale', 'Scale', 1, 0, 4, { group: 'Size' }), num('scaleRnd', 'Scale random', 0, 0, 1, { group: 'Size' }),
      num('attS', 'Start attenuation', 0, 0, 1, { group: 'Size', title: 'Smaller toward the start, over this much of the length' }), num('attE', 'End attenuation', 0, 0, 1, { group: 'Size' }),
      num('offT', 'Local offset along', 0, -0.3, 0.3, { group: 'Position' }), num('offN', 'Local offset across', 0, -0.3, 0.3, { group: 'Position' }), num('offTRnd', 'Offset random along', 0, 0, 0.3, { group: 'Position' }), num('offNRnd', 'Offset random across', 0, 0, 0.3, { group: 'Position' }),
      num('offU', 'Offset on spline', 0, -1, 1, { group: 'Position' }), num('offURnd', 'Random offset on spline', 0, 0, 0.5, { group: 'Position' }),
      bool('align', 'Align with tangent', true, { group: 'Rotation' }), num('rot', 'Rotation', 0, -180, 180, { group: 'Rotation' }), num('rotRnd', 'Rotation random', 0, 0, 1, { group: 'Rotation' }), bool('flipRnd', 'Flip at random', false, { group: 'Rotation' }),
      sel('blend', 'Blend mode', 0, [{ v: 0, l: 'Max (brightest)' }, { v: 1, l: 'Add' }], { group: 'Color' }), num('color', 'Shape base color', 1, 0, 1, { group: 'Color' }), num('lumRnd', 'Random luminance', 0, 0, 1, { group: 'Color' }),
      num('hK', 'Spline height multiplier', 0, 0, 1, { group: 'Color' }), num('idxK', 'Shape index multiplier', 0, 0, 1, { group: 'Color', title: 'Brighter toward the end of each spline' }), num('maskRnd', 'Mask random', 0, 0, 1, { group: 'Color' }), seed()],
    color ? 'color' : 'gray', (g, i, p) => scatterSplines(g, splOf(i.s), { pats: [i.p1, i.p2, i.p3, i.p4], bg: i.bg }, { ...p, pattern: (p.pattern ?? 2) === 0 && ![i.p1, i.p2, i.p3, i.p4].some((x) => x != null) ? 2 : p.pattern ?? 2 }, color))),
  rend('splflow', 'Spline Flow Mapper', 'The splines’ direction as a vector map (for Vector warp / Vector morph): flows, fur directions, brushed metal following a curve', [S_IN()],
    [...SEL_PARAMS(), sel('thMode', 'Thickness mode', 0, [{ v: 0, l: 'Manual' }, { v: 1, l: 'From the spline' }]), num('th', 'Width', 0.08, 0.002, 0.5, { show: (p) => (p.thMode ?? 0) === 0 }), num('thMul', 'Thickness multiplier', 1, 0, 8, { show: (p) => p.thMode === 1 }),
      num('fall', 'Falloff', 1, 0, 6), num('k', 'Intensity', 1, 0, 1)], 'color', (g, i, p) => flowSplines(g, splOf(i.s), p)),
  rend('splbmap', 'Spline Bridge Mapper', 'Lays a picture across a list of splines in order (along them one way, from the first to the last the other): fabric between seams, roads between edges', [S_IN(), { k: 'cm', label: 'Color map', kind: 'any', opt: true }, GRAY('hm', 'Height map')],
    [sel('out', 'Output', 0, ['Color', 'Height', 'UV'].map((l, v) => ({ v, l }))), ...SEL_PARAMS(), int('segs', 'Segments amount', 64, 4, 512), num('ux', 'UV scale X', 1, 0.05, 32, { pairY: 'uy' }), num('uy', 'UV scale Y', 1, 0.05, 32)],
    'same', (g, i, p) => bridgeMap(g, splOf(i.s), { color: i.cm, height: i.hm }, p)),
];
const rnd2 = (k: number, s: number) => [Math.abs(Math.sin(k * 12.9898 + s * 78.233) * 43758.5453) % 1, Math.abs(Math.sin(k * 39.346 + s * 11.135) * 24634.6345) % 1];
/** Bridges: `count` splines through every input spline at the same place along each (or in-between copies). */
function bridge(list: Spline[], p: P): Spline[] {
  const M = Math.max(8, 48); const rows = list.map((s) => resample(s, M)); const N = Math.max(1, p.count ?? 12); const out: Spline[] = [];
  if ((p.mode ?? 0) === 1) {
    // in-between copies: N in each gap (and the inputs themselves when asked)
    const L = list.length; const lerpRow = (a: number, w: number) => rows[a].map((q, j) => { const r = rows[a + 1][j]; return { x: q.x + (r.x - q.x) * w, y: q.y + (r.y - q.y) * w, h: q.h + (r.h - q.h) * w, t: q.t + (r.t - q.t) * w }; });
    for (let a = 0; a < L - 1; a++) {
      if (p.ends) out.push(list[a]);
      for (let k = 1; k <= N; k++) out.push(through(lerpRow(a, k / (N + 1)), list[a].closed && list[a + 1].closed));
    }
    if (p.ends) out.push(list[L - 1]);
    return out;
  }
  for (let k = 0; k < N; k++) {
    const jr = (rnd2(k, p.seed ?? 0)[0] - 0.5) * (p.jit ?? 0) / N; const u = N === 1 ? 0.5 : list[0].closed ? k / N + jr : Math.max(0, Math.min(1, k / (N - 1) + jr));
    const pts = list.map((sp) => { const f = flatten(sp, 24); return at(f, u); });
    if (list.length === 2 && (p.bend ?? 0) !== 0) { const [a, b] = pts; const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2; const dx = b.x - a.x, dy = b.y - a.y;
      out.push(through([a, { x: mx - dy * (p.bend ?? 0) * 0.5, y: my + dx * (p.bend ?? 0) * 0.5, h: (a.h + b.h) / 2, t: (a.t + b.t) / 2 }, b], false)); }
    else out.push(list.length === 2 ? through(pts, false, 0) : through(pts, false, p.smooth ?? 1));
  }
  return out;
}

/** Spline Weave: weft rows (across) then warp columns (up); each passes over where the weave says so. */
function weave(p: P): Spline[] {
  const NX = Math.max(1, Math.round(p.nx ?? 8)), NY = Math.max(1, Math.round(p.ny ?? p.nx ?? 8)); const w = p.weave ?? 0;
  const md = (a: number, b: number) => ((a % b) + b) % b;
  /** whether the weft (row k) lies over the warp (column c) at their crossing */
  const over = (c: number, k: number) => { switch (w) {
    case 1: return md(c + k, 4) < 2; case 2: return md(c + k, 3) < 2; case 3: return md(c * 2 + k, 5) !== 0;
    case 4: return md(Math.floor(c / 2) + Math.floor(k / 2), 2) === 0; case 5: return md(Math.floor(c / 4), 2) === 0 ? md(c + k, 4) < 2 : md(c - k, 4) < 2;
    case 6: return md(Math.floor(c / 2) + k, 2) === 0; default: return md(c + k, 2) === 0; } };
  const hi = p.hi ?? 1, lo = p.lo ?? 0.2, T = p.t ?? 0.045; const out: Spline[] = [];
  const tr = (k: number) => T * (1 - (p.tRnd ?? 0) * rnd2(k, (p.seed ?? 0) + 3)[0]);
  const wob = (k: number, j: number, n: number) => (p.wob ? (rnd2(k * 131 + j, p.seed ?? 0)[1] - 0.5) * (p.wob ?? 0) / n : 0);
  if ((p.which ?? 0) !== 2) for (let k = 0; k < NY; k++) { const y = (k + 0.5) / NY; const t = tr(k);
    out.push(polyQuad(Array.from({ length: NX + 3 }, (_, j) => { const c = j - 1; return { x: (c + 0.5) / NX, y: y + wob(k, md(c, NX), NY), h: over(md(c, NX), k) ? hi : lo, t, s: 1 }; }), false)); }
  if ((p.which ?? 0) !== 1) for (let c = 0; c < NX; c++) { const x = (c + 0.5) / NX; const t = tr(c + 999);
    out.push(polyQuad(Array.from({ length: NY + 3 }, (_, j) => { const k = j - 1; return { x: x + wob(c + 500, md(k, NY), NX), y: (k + 0.5) / NY, h: over(c, md(k, NY)) ? lo : hi, t, s: 1 }; }), false)); }
  return out;
}
