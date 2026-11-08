// Material graphs: the Designer side of Material Lab. A graph is a stored document of nodes (with positions and
// settings) and links, compiled into the same engine graph (proc/engine.ts) the layer stack compiles into. Each node
// has one output; its inputs take another node's output. An Output node collects the channels. A Graph layer in
// the stack writes what its graph makes, so a graph can sit among layers, be instanced and be referenced.
import { Graph } from './engine';
import { getTex } from '../core/textures';
import { GENS, GEN_BY, genDefaults, buildGen, LTYPE, BLENDS, CHS, num, int, col, sel, seed, defaultsOf, sourceOf, newLayer, graphHook, type PSpec, type Ch } from './stack';

/** What flows along a wire: a grey value or a colour. 'same': whatever comes into the node's first input. */
export type Sock = 'gray' | 'color';
export interface GIn { k: string; label: string; kind: Sock | 'any'; opt?: boolean }
export interface GNodeDef {
  type: string; label: string; cat: 'Inputs' | 'Generators' | 'Adjust' | 'Filters' | 'Blend' | 'Output'; icon: string; desc: string;
  ins: GIn[]; out: Sock | 'same' | null; params: PSpec[];
  /** Build into the engine graph: `i` holds the input nodes (undefined: not linked). */
  build: (g: Graph, i: Record<string, number | undefined>, p: Record<string, any>) => number;
}
export interface GNode { id: number; type: string; x: number; y: number; p: Record<string, any>; name?: string }
export interface GLink { from: number; to: number; in: string }
/** A group of nodes (Designer's frames): drawn round its nodes, moved with them, named and coloured. */
export interface GFrame { id: number; name: string; color: string; nodes: number[] }
export interface GraphDoc { nodes: GNode[]; links: GLink[]; next: number; frames?: GFrame[] }
export const OUT_INS: { k: Ch | 'normal'; label: string; kind: Sock }[] = [
  { k: 'color', label: 'Base colour', kind: 'color' }, { k: 'rough', label: 'Roughness', kind: 'gray' }, { k: 'metal', label: 'Metallic', kind: 'gray' },
  { k: 'height', label: 'Height', kind: 'gray' }, { k: 'ao', label: 'Occlusion', kind: 'gray' }, { k: 'normal', label: 'Normal', kind: 'color' }];

const A: GIn = { k: 'a', label: 'In', kind: 'any' };
const G: GIn = { k: 'a', label: 'In', kind: 'gray' };
const C: GIn = { k: 'a', label: 'Colour', kind: 'color' };
const grey = (g: Graph, x: number | undefined, def = 0.5) => x ?? g.constant(def);
/** A filter layer's settings, for the node that does the same thing (less the ones about the stack). */
const lp = (t: string, drop: string[] = []) => (LTYPE.get(t as any)?.params || []).filter((s) => !drop.includes(s.k));

export const NODES: GNodeDef[] = [
  // inputs
  { type: 'color', label: 'Colour', cat: 'Inputs', icon: 'palette', desc: 'One colour', ins: [], out: 'color', params: [col('c', 'Colour', '#8a8a8a')], build: (g, _i, p) => g.constant(p.c || '#8a8a8a') },
  { type: 'value', label: 'Value', cat: 'Inputs', icon: 'levels', desc: 'One grey value', ins: [], out: 'gray', params: [num('v', 'Value', 0.5, 0, 1)], build: (g, _i, p) => g.constant(+(p.v ?? 0.5)) },
  { type: 'image', label: 'Picture', cat: 'Inputs', icon: 'texture', desc: 'A picture from the Library or your computer, repeated across the tile', ins: [], out: 'color',
    params: [int('rep', 'Repeat', 1, 1, 16), { k: 'tile', label: 'Hide the seams', kind: 'bool', def: false, title: 'Blend the picture across the tile edges so it repeats without a line' }],
    build: (g, _i, p) => { let im = g.image(p.picUrl ? getTex(p.picUrl) : null, [p.rep || 1, p.rep || 1]); if (p.tile) im = g.seam(im, 0.18, 0.6); return im; } },
  { type: 'material', label: 'Material channel', cat: 'Inputs', icon: 'sphere', desc: 'One channel of a procedural material', ins: [], out: 'same',
    params: [sel('procId', 'Material', 'bricks', []), sel('ch', 'Channel', 'color', CHS.map((c) => ({ v: c, l: ({ color: 'Base colour', rough: 'Roughness', metal: 'Metallic', height: 'Height', ao: 'Occlusion' } as any)[c] }))), int('rep', 'Repeat', 1, 1, 16)],
    build: (g, _i, p) => { const L = newLayer('material'); Object.assign(L.p, { src: 'proc', procId: p.procId, rep: p.rep || 1 }); const o = sourceOf(g, L); return o[(p.ch || 'color') as Ch] ?? g.constant(p.ch === 'color' ? '#808080' : 0.5); } },
  // generators: one card per generator; they share this node type
  { type: 'gen', label: 'Generator', cat: 'Generators', icon: 'gen', desc: 'A pattern or noise', ins: [], out: 'gray', params: [], build: (g, _i, p) => buildGen(g, p.gen || { id: 'tile', p: {} }) },
  // adjust
  { type: 'levels', label: 'Levels', cat: 'Adjust', icon: 'levels', desc: 'Black and white points, and the mid tones', ins: [G], out: 'gray',
    params: [num('lo', 'In black', 0, 0, 1), num('hi', 'In white', 1, 0, 1), num('gamma', 'Mid tones', 1, 0.1, 5), num('outLo', 'Out black', 0, 0, 1), num('outHi', 'Out white', 1, 0, 1), { k: 'inv', label: 'Invert', kind: 'bool', def: false }],
    build: (g, i, p) => { let v = g.levels(grey(g, i.a), p.lo ?? 0, p.hi ?? 1, { gamma: p.gamma ?? 1, invert: !!p.inv }); if ((p.outLo ?? 0) !== 0 || (p.outHi ?? 1) !== 1) v = g.mix(g.constant(+p.outLo || 0), g.constant(p.outHi ?? 1), v); return v; } },
  { type: 'invert', label: 'Invert', cat: 'Adjust', icon: 'invert', desc: 'Black becomes white', ins: [A], out: 'same', params: [], build: (g, i) => g.invert(grey(g, i.a)) },
  { type: 'grayscale', label: 'Greyscale', cat: 'Adjust', icon: 'levels', desc: 'The brightness of a colour', ins: [C], out: 'gray', params: [], build: (g, i) => g.levels(i.a ?? g.constant('#808080'), 0, 1, { ch: 4 }) },
  { type: 'gradmap', label: 'Gradient map', cat: 'Adjust', icon: 'palette', desc: 'Colour a grey value through a gradient', ins: [G], out: 'color',
    params: [{ k: 'stops', label: 'Gradient', kind: 'stops', def: [[0, '#2a2420'], [1, '#c8b8a0']] }],
    build: (g, i, p) => g.gradmap(grey(g, i.a), (p.stops || [[0, '#000000'], [1, '#ffffff']]).slice().sort((a: any, b: any) => a[0] - b[0]), p.stopsSmooth || 0) },
  { type: 'hsl', label: 'Hue / saturation', cat: 'Adjust', icon: 'palette', desc: 'Shift a colour', ins: [C], out: 'color', params: lp('hsl'), build: (g, i, p) => g.vary(i.a ?? g.constant('#808080'), g.constant(1), (p.hue ?? 0) * 2, p.sat ?? 0, p.val ?? 0) },
  { type: 'vary', label: 'Colour variation', cat: 'Adjust', icon: 'gen', desc: 'Uneven colour, from a noise (or the grey you link into By)', ins: [C, { k: 'by', label: 'By', kind: 'gray', opt: true }], out: 'color',
    params: lp('variation', ['rough']), build: (g, i, p) => g.vary(i.a ?? g.constant('#808080'), i.by ?? g.noise(p.scale || 4, 6, 0.55, p.seed || 0), p.hue ?? 0, p.sat ?? 0, p.val ?? 0) },
  // filters
  { type: 'blur', label: 'Blur', cat: 'Filters', icon: 'filter', desc: 'Soften', ins: [A], out: 'same', params: lp('blur'), build: (g, i, p) => g.blur(grey(g, i.a), p.radius || 0.005) },
  { type: 'warp', label: 'Warp', cat: 'Filters', icon: 'filter', desc: 'Bend with a noise, or with the grey you link into By', ins: [A, { k: 'by', label: 'By', kind: 'gray', opt: true }], out: 'same',
    params: [int('scale', 'Noise scale', 6, 1, 64), num('amount', 'Amount', 0.03, 0, 0.3), seed()], build: (g, i, p) => g.warp(grey(g, i.a), i.by ?? g.noise(p.scale || 6, 4, 0.5, p.seed || 0), p.amount || 0.03) },
  { type: 'slopeblur', label: 'Slope blur', cat: 'Filters', icon: 'filter', desc: 'Smear downhill along a slope (link one into Slope, or it uses its own)', ins: [A, { k: 'slope', label: 'Slope', kind: 'gray', opt: true }], out: 'same',
    params: lp('slopeblur', ['from', 'ref']), build: (g, i, p) => g.tilefx('slopeblur', grey(g, i.a), { ...p, from: 0 }, { slope: i.slope }) },
  { type: 'pertile', label: 'Per-tile variation', cat: 'Filters', icon: 'gen', desc: 'Every separate shape its own brightness, colour or tilt (shapes from Shapes, or from itself)', ins: [A, { k: 'shapes', label: 'Shapes', kind: 'gray', opt: true }], out: 'same',
    params: lp('pertile', ['shapes']), build: (g, i, p) => g.tilefx('pertile', grey(g, i.a), p, { shapes: i.shapes }) },
  { type: 'grow', label: 'Grow / shrink', cat: 'Filters', icon: 'filter', desc: 'Thicker or thinner light shapes, or outlines', ins: [G], out: 'gray', params: lp('grow'), build: (g, i, p) => g.tilefx('grow', grey(g, i.a), p) },
  { type: 'bevel', label: 'Bevel', cat: 'Filters', icon: 'filter', desc: 'Round or chamfer the edges of raised shapes', ins: [G], out: 'gray', params: lp('bevel'), build: (g, i, p) => g.tilefx('bevelsdf', grey(g, i.a), p) },
  { type: 'mirror', label: 'Mirror', cat: 'Filters', icon: 'filter', desc: 'Mirror one half onto the other, four ways, or a kaleidoscope', ins: [A], out: 'same', params: lp('mirror'), build: (g, i, p) => g.tilefx('mirror', grey(g, i.a), p) },
  { type: 'transform', label: 'Transform', cat: 'Filters', icon: 'gzMove', desc: 'Move, turn, scale and skew', ins: [A], out: 'same', params: lp('transform'),
    build: (g, i, p) => g.xform(grey(g, i.a), { ox: p.ox, oy: p.oy, rot: p.rot, sx: p.sx, sy: p.sy, kx: p.kx, ky: p.ky }) },
  { type: 'curv', label: 'Edges / cavities', cat: 'Filters', icon: 'filter', desc: 'Where a height bends up (edges) or down (cavities)', ins: [{ k: 'a', label: 'Height', kind: 'gray' }], out: 'gray',
    params: [sel('mode', 'Find', 0, [{ v: 0, l: 'Edges' }, { v: 1, l: 'Cavities' }]), num('r', 'Radius', 0.004, 0.0005, 0.03), num('str', 'Strength', 1.5, 0.1, 6)],
    build: (g, i, p) => { const c = g.curvature(grey(g, i.a), p.r ?? 0.004, p.str ?? 1.5); return p.mode === 1 ? g.levels(c, 0, 0.5, { invert: true }) : g.levels(c, 0.5, 1); } },
  { type: 'aonode', label: 'Occlusion from height', cat: 'Filters', icon: 'sphere', desc: 'Dark in the low, enclosed places of a height', ins: [{ k: 'a', label: 'Height', kind: 'gray' }], out: 'gray',
    params: [num('r', 'Radius', 0.012, 0.002, 0.05), num('str', 'Strength', 1, 0, 3)], build: (g, i, p) => g.ao(grey(g, i.a), p.r ?? 0.012, p.str ?? 1) },
  { type: 'normal', label: 'Normal from height', cat: 'Filters', icon: 'meshmaps', desc: 'A normal map from a height', ins: [{ k: 'a', label: 'Height', kind: 'gray' }], out: 'color',
    params: [num('str', 'Strength', 1, 0, 8)], build: (g, i, p) => g.normal(grey(g, i.a), p.str ?? 1) },
  // blend
  { type: 'blend', label: 'Blend', cat: 'Blend', icon: 'paintLayer', desc: 'Put one over another, through a mask if you link one', ins: [{ k: 'a', label: 'Background', kind: 'any' }, { k: 'b', label: 'Foreground', kind: 'any' }, { k: 'm', label: 'Mask', kind: 'gray', opt: true }], out: 'same',
    params: [sel('mode', 'Blend mode', 0, BLENDS), num('amount', 'Opacity', 1, 0, 1)],
    build: (g, i, p) => g.blend(grey(g, i.a), grey(g, i.b), p.mode || 0, p.amount ?? 1, i.m) },
  // output
  { type: 'output', label: 'Material output', cat: 'Output', icon: 'sphere', desc: 'The channels the graph makes (the ones not linked keep the material under the Graph layer)', ins: OUT_INS.map((o) => ({ k: o.k, label: o.label, kind: o.kind, opt: true })), out: null, params: [], build: (g) => g.constant(0) },
];
export const NODE_BY = new Map(NODES.map((d) => [d.type, d]));
// the material list for Material channel nodes (filled in when the procedural materials are known)
export function setMaterialChoices(opts: { v: string; l: string }[]) { const s = NODE_BY.get('material')!.params[0]; s.opts = opts; if (opts.length && !opts.some((o) => o.v === s.def)) s.def = opts[0].v; }

/** A node's title: its own name, a generator's name, or its type. */
export function nodeTitle(n: GNode) { return n.name || (n.type === 'gen' ? GEN_BY.get(n.p.gen?.id)?.name || 'Generator' : NODE_BY.get(n.type)?.label || n.type); }
export function newNode(doc: GraphDoc, type: string, x: number, y: number, p: Record<string, any> = {}): GNode {
  const def = NODE_BY.get(type)!; const n: GNode = { id: doc.next++, type, x: Math.round(x), y: Math.round(y), p: { ...defaultsOf(def.params), ...p } };
  if (type === 'gen' && !n.p.gen) n.p.gen = { id: 'tile', p: genDefaults('tile') };
  doc.nodes.push(n); return n;
}
/** A new graph: a generator through a gradient into the base colour, and into the height. */
export function newGraph(): GraphDoc {
  const d: GraphDoc = { nodes: [], links: [], next: 1 };
  const t = newNode(d, 'gen', 0, 0, { gen: { id: 'tile', p: genDefaults('tile') } });
  const gm = newNode(d, 'gradmap', 260, -120);
  const o = newNode(d, 'output', 560, 0);
  d.links.push({ from: t.id, to: gm.id, in: 'a' }, { from: gm.id, to: o.id, in: 'color' }, { from: t.id, to: o.id, in: 'height' });
  return d;
}
export const linkInto = (d: GraphDoc, to: number, k: string) => d.links.find((l) => l.to === to && l.in === k);
/** Would a link from `from` into `to` make a loop? */
export function makesLoop(d: GraphDoc, from: number, to: number) {
  if (from === to) return true; const seen = new Set<number>(); const st = [from];
  while (st.length) { const x = st.pop()!; if (x === to) return true; if (seen.has(x)) continue; seen.add(x); for (const l of d.links) if (l.to === x) st.push(l.from); }
  return false;
}
/** What a node puts out: grey or colour ('same' nodes follow their first input). */
export function outKind(d: GraphDoc, id: number, seen = new Set<number>()): Sock {
  const n = d.nodes.find((x) => x.id === id); const def = n && NODE_BY.get(n.type); if (!n || !def) return 'gray';
  if (def.out === 'gray' || def.out === 'color') return def.out;
  if (n.type === 'material') return n.p.ch === 'color' ? 'color' : 'gray';
  if (seen.has(id)) return 'gray'; seen.add(id);
  const first = def.ins.find((x) => x.kind === 'any') || def.ins[0];
  const l = first && linkInto(d, id, first.k); if (!l) return 'gray';
  if (n.type === 'blend') { const b = linkInto(d, id, 'b'); const ka = outKind(d, l.from, seen); return ka === 'color' || (b && outKind(d, b.from, seen) === 'color') ? 'color' : 'gray'; }
  return outKind(d, l.from, seen);
}

/** Compile a graph into the engine graph. Returns each node's engine node (built only for what reaches the output,
 *  or for `want`, such as the nodes whose pictures are shown) and the output channels. */
export function compileGraph(d: GraphDoc, g: Graph, want: number[] = []) {
  const done = new Map<number, number>(); const busy = new Set<number>();
  const build = (id: number): number | undefined => {
    if (done.has(id)) return done.get(id); if (busy.has(id)) return undefined;   // a loop (should not happen)
    const n = d.nodes.find((x) => x.id === id); const def = n && NODE_BY.get(n.type); if (!n || !def || !def.out) return undefined;
    busy.add(id);
    const ins: Record<string, number | undefined> = {};
    for (const s of def.ins) {
      const l = linkInto(d, id, s.k); let v = l ? build(l.from) : undefined;
      // a colour into a grey input: its brightness
      if (v != null && s.kind === 'gray' && outKind(d, l!.from) === 'color') v = g.levels(v, 0, 1, { ch: 4 });
      ins[s.k] = v;
    }
    const r = def.build(g, ins, n.p); busy.delete(id); done.set(id, r); return r;
  };
  const out: Partial<Record<Ch | 'normal', number>> = {};
  const o = d.nodes.find((x) => x.type === 'output');
  if (o) for (const s of OUT_INS) {
    const l = linkInto(d, o.id, s.k); if (!l) continue; let v = build(l.from); if (v == null) continue;
    if (s.kind === 'gray' && outKind(d, l.from) === 'color') v = g.levels(v, 0, 1, { ch: 4 });
    out[s.k] = v;
  }
  for (const id of want) build(id);
  return { out, nodes: done };
}
graphHook.compile = (doc: GraphDoc, g: Graph) => compileGraph(doc, g);
export { GENS };
