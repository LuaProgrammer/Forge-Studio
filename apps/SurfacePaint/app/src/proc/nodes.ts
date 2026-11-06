// Material graphs for the node editor: nodes are the procedural engine's building blocks (noise, cells, bricks,
// blends, levels, gradient maps…), linked from outputs to inputs, ending in one Material output. A graph compiles
// into an ordinary procedural material (engine.ts), so it builds at any size and lands on fill layers like the
// built-in ones. The built-in materials can be opened as graphs too: their code is run once with a recorder in
// place of the engine, which gives the same nodes and values, laid out left to right.
import { Graph, ProcDef, ProcParam, EXTRA_DEFS, PROC_DEFS, procDefaults } from './engine';

// ---------------------------------------------------------------- documents
export interface GNode { id: number; type: string; x: number; y: number; p: Record<string, any>; in: Record<string, number | null>; expose?: string[] }
export interface GraphDoc { v: 1; name: string; nodes: GNode[]; seed?: number }

export type ParamKind = 'num' | 'int' | 'color' | 'select' | 'bool' | 'stops' | 'grey';
export interface NParam { k: string; label: string; kind: ParamKind; def: any; min?: number; max?: number; step?: number; opts?: { v: any; l: string }[]; title?: string }
export interface NType {
  type: string; label: string; cat: 'Pattern' | 'Noise' | 'Adjust' | 'Combine' | 'Colour' | 'Surface' | 'Output';
  ins: { k: string; label: string }[];
  /** what the result holds (shown under the node's title) */
  out?: string;
  params: NParam[];
  /** build it with the engine; `i` has the linked inputs' graph indices (undefined: not linked) */
  build: (g: Graph, i: Record<string, number | undefined>, p: Record<string, any>) => number;
}

const num = (k: string, label: string, def: number, min: number, max: number, step = 0.001, title?: string): NParam => ({ k, label, kind: 'num', def, min, max, step, title });
const int = (k: string, label: string, def: number, min: number, max: number, title?: string): NParam => ({ k, label, kind: 'int', def, min, max, step: 1, title });
const seedP = (): NParam => int('seed', 'Seed', 0, 0, 999, 'Another random variation');
const grey = (g: Graph, i: number | undefined, v = 0.5) => (i ?? g.constant(v));
const BLEND_MODES = ['Normal', 'Multiply', 'Add', 'Subtract', 'Lighten', 'Darken', 'Overlay', 'Screen'].map((l, v) => ({ v, l }));
const CHANNELS = [{ v: 0, l: 'Red' }, { v: 1, l: 'Green' }, { v: 2, l: 'Blue' }, { v: 3, l: 'Alpha' }, { v: 4, l: 'Brightness' }];

export const NODE_TYPES: NType[] = [
  // patterns
  { type: 'noise', label: 'Noise', cat: 'Noise', ins: [], out: 'Grey', params: [int('sx', 'Scale X', 8, 1, 256), int('sy', 'Scale Y', 8, 1, 256), int('oct', 'Detail', 5, 1, 10), num('gain', 'Roughness', 0.5, 0, 1), seedP()],
    build: (g, _i, p) => g.noise([p.sx, p.sy], p.oct, p.gain, p.seed) },
  { type: 'cells', label: 'Cells', cat: 'Noise', ins: [], out: 'R distance · G borders · B random', params: [int('sx', 'Scale X', 8, 1, 256), int('sy', 'Scale Y', 8, 1, 256), num('jit', 'Disorder', 1, 0, 1), seedP()],
    build: (g, _i, p) => g.cells([p.sx, p.sy], p.jit, p.seed) },
  { type: 'bricks', label: 'Bricks / tiles', cat: 'Pattern', ins: [], out: 'R face · G random · B mortar · A edge distance',
    params: [int('rows', 'Rows', 8, 1, 128), int('cols', 'Columns', 4, 1, 128), num('offset', 'Row offset', 0.5, 0, 1), num('mortar', 'Gap', 0.01, 0, 0.1, 0.0005), num('bevel', 'Bevel', 0.01, 0, 0.1, 0.0005), num('jitterOffset', 'Offset jitter', 0, 0, 1), seedP()],
    build: (g, _i, p) => g.bricks({ rows: p.rows, cols: p.cols, offset: p.offset, mortar: p.mortar, bevel: p.bevel, jitterOffset: p.jitterOffset, seed: p.seed }) },
  { type: 'weave', label: 'Weave', cat: 'Pattern', ins: [], out: 'R height · G direction · B thread', params: [int('count', 'Threads', 32, 1, 256), num('width', 'Thread width', 0.9, 0.1, 1)],
    build: (g, _i, p) => g.weave(p.count, p.width) },
  { type: 'scratches', label: 'Scratches', cat: 'Pattern', ins: [], out: 'Grey',
    params: [int('count', 'Count', 40, 1, 96), num('length', 'Length', 0.15, 0.005, 0.5), num('width', 'Width', 0.002, 0.0002, 0.02, 0.0001), num('angle', 'Angle', 0.3, -3.1416, 3.1416, 0.01), num('spread', 'Angle spread', 0.6, 0, 3.1416, 0.01), seedP()],
    build: (g, _i, p) => g.scratches({ count: p.count, length: p.length, width: p.width, angle: p.angle, spread: p.spread, seed: p.seed }) },
  { type: 'dots', label: 'Dots / studs', cat: 'Pattern', ins: [], out: 'R height · G random',
    params: [int('count', 'Count', 8, 1, 128), num('radius', 'Radius', 0.3, 0.01, 0.7), num('stretch', 'Stretch', 1, 0.2, 6), num('rot', 'Turn', 0, -1.6, 1.6, 0.01), num('stagger', 'Stagger', 0, 0, 1)],
    build: (g, _i, p) => g.dots({ count: p.count, radius: p.radius, stretch: p.stretch, rot: p.rot, stagger: p.stagger }) },
  { type: 'stripes', label: 'Stripes', cat: 'Pattern', ins: [{ k: 'warp', label: 'Warp by' }], out: 'Grey', params: [int('count', 'Count', 8, 1, 256), num('amount', 'Warp amount', 0, 0, 2)],
    build: (g, i, p) => g.stripes(p.count, i.warp, p.amount) },
  { type: 'checker', label: 'Checker', cat: 'Pattern', ins: [], out: 'Grey', params: [int('count', 'Count', 8, 1, 256)], build: (g, _i, p) => g.checker(p.count) },
  { type: 'color', label: 'Colour', cat: 'Colour', ins: [], out: 'Colour', params: [{ k: 'c', label: 'Colour', kind: 'color', def: '#808080' }], build: (g, _i, p) => g.constant(p.c) },
  { type: 'value', label: 'Value', cat: 'Colour', ins: [], out: 'Grey', params: [num('v', 'Value', 0.5, 0, 1)], build: (g, _i, p) => g.constant(+p.v) },
  // adjust
  { type: 'levels', label: 'Levels', cat: 'Adjust', ins: [{ k: 'a', label: 'In' }], out: 'Grey',
    params: [num('lo', 'Black', 0, 0, 1), num('hi', 'White', 1, 0, 1), num('gamma', 'Gamma', 1, 0.1, 5, 0.01), { k: 'ch', label: 'Channel', kind: 'select', def: 0, opts: CHANNELS }, { k: 'invert', label: 'Invert', kind: 'bool', def: false }],
    build: (g, i, p) => g.levels(grey(g, i.a), p.lo, p.hi, { gamma: p.gamma, invert: !!p.invert, ch: p.ch }) },
  { type: 'blur', label: 'Blur', cat: 'Adjust', ins: [{ k: 'a', label: 'In' }], out: 'Same as input', params: [num('radius', 'Radius', 0.01, 0, 0.2, 0.0005)], build: (g, i, p) => g.blur(grey(g, i.a), p.radius) },
  { type: 'warp', label: 'Warp', cat: 'Adjust', ins: [{ k: 'a', label: 'In' }, { k: 'by', label: 'Warp by' }], out: 'Same as input', params: [num('amount', 'Amount', 0.05, 0, 0.5)],
    build: (g, i, p) => g.warp(grey(g, i.a), grey(g, i.by), p.amount) },
  { type: 'slope', label: 'Slope blur', cat: 'Adjust', ins: [{ k: 'a', label: 'In' }, { k: 'by', label: 'Slope of' }], out: 'Same as input', params: [num('amount', 'Amount', 0.02, 0, 0.2, 0.0005)],
    build: (g, i, p) => g.slopeBlur(grey(g, i.a), grey(g, i.by), p.amount) },
  // combine
  { type: 'blend', label: 'Blend', cat: 'Combine', ins: [{ k: 'a', label: 'Background' }, { k: 'b', label: 'Foreground' }, { k: 'mask', label: 'Mask' }], out: 'Same as inputs',
    params: [{ k: 'mode', label: 'Mode', kind: 'select', def: 0, opts: BLEND_MODES }, num('amount', 'Amount', 1, 0, 1)],
    build: (g, i, p) => g.blend(grey(g, i.a, 0), grey(g, i.b, 1), p.mode, p.amount, i.mask) },
  // colour
  { type: 'gradmap', label: 'Gradient map', cat: 'Colour', ins: [{ k: 'a', label: 'Grey' }], out: 'Colour',
    params: [{ k: 'stops', label: 'Colours', kind: 'stops', def: [[0, '#202020'], [1, '#e0e0e0']] }],
    build: (g, i, p) => g.gradmap(grey(g, i.a), (p.stops || []).slice().sort((a: any, b: any) => a[0] - b[0])) },
  { type: 'vary', label: 'Colour variation', cat: 'Colour', ins: [{ k: 'color', label: 'Colour' }, { k: 'by', label: 'By (grey)' }], out: 'Colour',
    params: [num('hue', 'Hue', 0, -0.5, 0.5), num('sat', 'Saturation', 0, -1, 1), num('val', 'Value', 0, -1, 1)],
    build: (g, i, p) => g.vary(i.color ?? g.constant('#808080'), grey(g, i.by), p.hue, p.sat, p.val) },
  // surface
  { type: 'normal', label: 'Normal from height', cat: 'Surface', ins: [{ k: 'h', label: 'Height' }], out: 'Normal', params: [num('strength', 'Strength', 1, 0, 10, 0.01)], build: (g, i, p) => g.normal(grey(g, i.h), p.strength) },
  { type: 'ao', label: 'Occlusion from height', cat: 'Surface', ins: [{ k: 'h', label: 'Height' }], out: 'Grey', params: [num('radius', 'Radius', 0.01, 0.001, 0.1, 0.0005), num('strength', 'Strength', 1, 0, 4, 0.01)],
    build: (g, i, p) => g.ao(grey(g, i.h), p.radius, p.strength) },
  { type: 'curv', label: 'Curvature from height', cat: 'Surface', ins: [{ k: 'h', label: 'Height' }], out: 'Grey (0.5 flat)', params: [num('radius', 'Radius', 0.003, 0.0005, 0.05, 0.0001), num('strength', 'Strength', 1, 0, 8, 0.01)],
    build: (g, i, p) => g.curvature(grey(g, i.h), p.radius, p.strength) },
  // the end of the graph
  { type: 'output', label: 'Material output', cat: 'Output', ins: [{ k: 'color', label: 'Base colour' }, { k: 'rough', label: 'Roughness' }, { k: 'metal', label: 'Metallic' }, { k: 'height', label: 'Height' }, { k: 'normal', label: 'Normal' }, { k: 'ao', label: 'Occlusion' }],
    params: [num('relief', 'Normal strength', 1, 0, 10, 0.01, 'How strongly the height shows as normal detail (when Normal is not linked)')], build: () => -1 },
];
export const NODE_BY_TYPE = new Map(NODE_TYPES.map((t) => [t.type, t]));
export const nodeDefaults = (t: NType) => Object.fromEntries(t.params.map((p) => [p.k, structuredClone(p.def)]));

// ---------------------------------------------------------------- compile: a graph document → a procedural material
function hash(s: string) { let a = 0x811c9dc5, b = 0x9e3779b1; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 13); } return (a >>> 0).toString(36) + (b >>> 0).toString(36); }
/** The parts of a document that change what it makes (not where the nodes sit). */
const essence = (d: GraphDoc) => JSON.stringify([d.seed ?? 0, d.nodes.map((n) => [n.id, n.type, n.p, n.in, n.expose || []])]);
export const graphId = (d: GraphDoc) => 'graph:' + hash(essence(d));

/** Build the graph's nodes into `g`; `over` holds exposed settings ("<node id>.<key>"). Returns each node's index. */
export function buildGraph(doc: GraphDoc, g: Graph, over: Record<string, any> = {}): { idx: Map<number, number>; out: GNode | null } {
  const byId = new Map(doc.nodes.map((n) => [n.id, n])); const idx = new Map<number, number>(); const busy = new Set<number>();
  const visit = (id: number | null | undefined): number | undefined => {
    if (id == null) return undefined; const n = byId.get(id); if (!n || n.type === 'output') return undefined;
    if (idx.has(id)) return idx.get(id); if (busy.has(id)) return undefined;   // a loop: ignored
    busy.add(id); const t = NODE_BY_TYPE.get(n.type); if (!t) return undefined;
    const ins: Record<string, number | undefined> = {}; for (const s of t.ins) ins[s.k] = visit(n.in[s.k]);
    const p = { ...nodeDefaults(t), ...n.p }; for (const k of n.expose || []) if ((n.id + '.' + k) in over) p[k] = over[n.id + '.' + k];
    const r = t.build(g, ins, p); idx.set(id, r); busy.delete(id); return r;
  };
  const out = doc.nodes.find((n) => n.type === 'output') || null;
  for (const n of doc.nodes) visit(n.id);
  return { idx, out };
}
/** The procedural material a graph makes (registered so fill layers and projects can find it by id). */
export function graphDef(doc: GraphDoc): ProcDef & { graph: GraphDoc } {
  const id = graphId(doc); const have = EXTRA_DEFS.get(id) as any; if (have) return have;
  const params: ProcParam[] = [];
  for (const n of doc.nodes) for (const k of n.expose || []) {
    const t = NODE_BY_TYPE.get(n.type); const pp = t?.params.find((x) => x.k === k); if (!pp) continue;
    const kind = pp.kind === 'color' ? 'color' : pp.kind === 'bool' ? 'bool' : pp.kind === 'int' || pp.kind === 'select' ? 'int' : 'num';
    const lbl = (n as any).title || t!.label;
    params.push({ id: n.id + '.' + k, label: `${pp.label} (${lbl})`, type: kind as any, def: n.p[k] ?? pp.def, min: pp.min ?? (pp.opts ? 0 : undefined), max: pp.max ?? (pp.opts ? pp.opts.length - 1 : undefined), step: pp.step });
  }
  params.push({ id: 'seed', label: 'Random seed', type: 'int', def: doc.seed ?? 0, min: 0, max: 999 });
  const def = {
    id, name: doc.name || 'Material graph', group: 'Graph', desc: 'Made in the node editor', params, graph: JSON.parse(JSON.stringify(doc)) as GraphDoc,
    build: (p: Record<string, any>, g: Graph) => {
      const { idx, out } = buildGraph(doc, g, p);
      const at = (k: string) => (out?.in[k] != null ? idx.get(out.in[k]!) : undefined);
      const color = at('color') ?? g.constant('#808080'); const height = at('height') ?? g.constant(0.5);
      return { color, rough: at('rough') ?? g.constant(0.5), metal: at('metal'), height, normal: at('normal'), ao: at('ao'), relief: out?.p.relief ?? 1 };
    },
  };
  EXTRA_DEFS.set(id, def); return def;
}

// ---------------------------------------------------------------- new graphs, and the built-in materials as graphs
export function newNode(doc: GraphDoc, type: string, x: number, y: number): GNode {
  const t = NODE_BY_TYPE.get(type)!; const id = Math.max(0, ...doc.nodes.map((n) => n.id)) + 1;
  const n: GNode = { id, type, x, y, p: nodeDefaults(t), in: Object.fromEntries(t.ins.map((s) => [s.k, null])) };
  doc.nodes.push(n); return n;
}
/** A small starting graph: noise → gradient map → base colour, and the noise as roughness and height. */
export function starterGraph(name = 'New material'): GraphDoc {
  const d: GraphDoc = { v: 1, name, nodes: [], seed: 0 };
  const nz = newNode(d, 'noise', 40, 120); const gm = newNode(d, 'gradmap', 330, 40); const lv = newNode(d, 'levels', 330, 330); const out = newNode(d, 'output', 640, 140);
  gm.in.a = nz.id; gm.p.stops = [[0, '#3a3f45'], [1, '#9aa3ab']]; lv.in.a = nz.id; lv.p.lo = 0.2; lv.p.hi = 0.9;
  out.in.color = gm.id; out.in.rough = lv.id; out.in.height = nz.id; out.p.relief = 0.6;
  return d;
}

/** A recorder with the engine's builder methods: running a built-in material through it gives its nodes. */
class Recorder {
  seed = 0; nodes: { type: string; p: Record<string, any>; in: Record<string, number | null> }[] = [];
  private put(type: string, p: Record<string, any>, ins: Record<string, number | undefined> = {}) {
    const t = NODE_BY_TYPE.get(type)!; const inn: Record<string, number | null> = {};
    for (const s of t.ins) inn[s.k] = ins[s.k] ?? null;
    this.nodes.push({ type, p: { ...nodeDefaults(t), ...p }, in: inn }); return this.nodes.length - 1;
  }
  private pair(s: number | [number, number]) { return Array.isArray(s) ? s : [s, s]; }
  noise(scale: number | [number, number], oct = 5, gain = 0.5, seed = 0) { const [sx, sy] = this.pair(scale); return this.put('noise', { sx: Math.round(sx), sy: Math.round(sy), oct, gain, seed }); }
  cells(scale: number | [number, number], jitter = 1, seed = 0) { const [sx, sy] = this.pair(scale); return this.put('cells', { sx: Math.round(sx), sy: Math.round(sy), jit: jitter, seed }); }
  bricks(o: any) { return this.put('bricks', { rows: Math.round(o.rows), cols: Math.round(o.cols), offset: o.offset ?? 0.5, mortar: o.mortar ?? 0.01, bevel: o.bevel ?? 0.01, jitterOffset: o.jitterOffset ?? 0, seed: o.seed ?? 0 }); }
  weave(count: number, width = 0.9) { return this.put('weave', { count: Math.round(count), width }); }
  scratches(o: any) { return this.put('scratches', { count: Math.round(o.count), length: o.length ?? 0.15, width: o.width ?? 0.002, angle: o.angle ?? 0.3, spread: o.spread ?? 0.6, seed: o.seed ?? 0 }); }
  dots(o: any) { return this.put('dots', { count: Math.round(o.count), radius: o.radius ?? 0.3, stretch: o.stretch ?? 1, rot: o.rot ?? 0, stagger: o.stagger ?? 0 }); }
  stripes(count: number, warpBy?: number, amount = 0) { return this.put('stripes', { count: Math.round(count), amount }, { warp: warpBy }); }
  checker(count: number) { return this.put('checker', { count: Math.round(count) }); }
  constant(c: string | number) { return typeof c === 'number' ? this.put('value', { v: c }) : this.put('color', { c }); }
  warp(a: number, by: number, amount: number) { return this.put('warp', { amount }, { a, by }); }
  blur(a: number, radius: number) { return this.put('blur', { radius }, { a }); }
  levels(a: number, lo = 0, hi = 1, o: { gamma?: number; invert?: boolean; ch?: number } = {}) { return this.put('levels', { lo, hi, gamma: o.gamma ?? 1, invert: !!o.invert, ch: o.ch ?? 0 }, { a }); }
  invert(a: number) { return this.levels(a, 0, 1, { invert: true }); }
  channel(a: number, ch: number) { return this.levels(a, 0, 1, { ch }); }
  blend(a: number, b: number, mode = 0, amount = 1, mask?: number) { return this.put('blend', { mode, amount }, { a, b, mask }); }
  mix(a: number, b: number, mask: number, amount = 1) { return this.blend(a, b, 0, amount, mask); }
  gradmap(a: number, stops: [number, string][]) { return this.put('gradmap', { stops: stops.map(([t, c]) => [t, c]) }, { a }); }
  vary(color: number, by: number, hue = 0, sat = 0, val = 0) { return this.put('vary', { hue, sat, val }, { color, by }); }
  slopeBlur(a: number, by: number, amount: number) { return this.put('slope', { amount }, { a, by }); }
  normal(h: number, strength: number) { return this.put('normal', { strength }, { h }); }
  ao(h: number, radius = 0.01, strength = 1) { return this.put('ao', { radius, strength }, { h }); }
  curvature(h: number, radius = 0.003, strength = 1) { return this.put('curv', { radius, strength }, { h }); }
}
/** A built-in procedural material as an editable graph (with the given settings). */
export function graphFromBuiltin(id: string, params: Record<string, any> = {}): GraphDoc | null {
  const def = PROC_DEFS.find((d) => d.id === id); if (!def) return null;
  const r = new Recorder(); const p = { ...procDefaults(def), ...params };
  const out = def.build(p, r as unknown as Graph);
  const doc: GraphDoc = { v: 1, name: def.name, nodes: [], seed: Number(p.seed) || 0 };
  // keep only what reaches the output; the recorder's node i becomes node i + 1
  const used = new Set<number>(); const mark = (i?: number) => { if (i == null || used.has(i)) return; used.add(i); for (const s of Object.values(r.nodes[i].in)) if (s != null) mark(s); };
  for (const k of ['color', 'rough', 'metal', 'height', 'normal', 'ao'] as const) mark((out as any)[k]);
  r.nodes.forEach((n, i) => { if (used.has(i)) doc.nodes.push({ id: i + 1, type: n.type, x: 0, y: 0, p: n.p, in: Object.fromEntries(Object.entries(n.in).map(([k, v]) => [k, v == null ? null : v + 1])) }); });
  const o = newNode(doc, 'output', 0, 0);
  for (const k of ['color', 'rough', 'metal', 'height', 'normal', 'ao'] as const) o.in[k] = (out as any)[k] != null ? (out as any)[k] + 1 : null;
  o.p.relief = out.relief ?? 1;
  layoutGraph(doc); return doc;
}
/** Left to right by depth (how many steps from the output), spread out vertically in each column. */
export function layoutGraph(doc: GraphDoc) {
  const byId = new Map(doc.nodes.map((n) => [n.id, n])); const depth = new Map<number, number>();
  const out = doc.nodes.find((n) => n.type === 'output'); if (!out) return;
  const walk = (n: GNode, d: number) => { if ((depth.get(n.id) ?? -1) >= d) return; depth.set(n.id, d); for (const s of Object.values(n.in)) { const m = s != null ? byId.get(s) : null; if (m) walk(m, d + 1); } };
  walk(out, 0);
  const maxD = Math.max(0, ...depth.values()); const cols = new Map<number, GNode[]>();
  for (const n of doc.nodes) { const d = depth.get(n.id) ?? maxD + 1; if (!cols.has(d)) cols.set(d, []); cols.get(d)!.push(n); }
  for (const [d, ns] of cols) ns.forEach((n, i) => { n.x = (Math.max(maxD + 1, ...cols.keys()) - d) * 270 + 40; n.y = i * 230 + 40; });
}
