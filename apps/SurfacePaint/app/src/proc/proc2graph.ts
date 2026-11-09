// Built-in procedural materials as Material Graphs, so they can be opened, changed and saved like any graph.
// A built-in material is code that calls the engine (see ./materials). Running that code against a recorder instead
// of the engine gives every call it makes; each call becomes the node that does the same thing (a Color or Value, a
// generator, Levels, Blend, Warp…), linked as the calls were. The material's own settings (Paint color, Wear…) become
// the graph's Parameters where a setting goes straight into a node's value; where the code works a value out of a
// setting (0.78 − wear × 0.42), the node keeps the worked-out number, which you can change like any other.
import { procDef, procDefaults, type ProcDef } from './engine';
import { newDoc, newLayer, genDefaults, type MatDoc, type Exposed } from './stack';
import { newNode, outKind, NODE_BY, OUT_INS, levelsMid, type GraphDoc, type GNode } from './graph';

type Kind = 'gray' | 'color' | 'raw';
interface V { id: number; kind: Kind }
class Unsupported extends Error {}

/** Records what a material's code asks of the engine, as graph nodes. */
class Recorder {
  seed = 0;
  constructor(public d: GraphDoc) {}
  private node(type: string, p: Record<string, any>, ins: Record<string, V | undefined>, kind: Kind): V {
    const n = newNode(this.d, type, 0, 0, p);
    for (const [k, v] of Object.entries(ins)) if (v) this.d.links.push({ from: v.id, to: n.id, in: k });
    return { id: n.id, kind };
  }
  private gen(id: string, p: Record<string, any>, kind: Kind = 'gray'): V { return this.node('gen', { gen: { id, p: { ...genDefaults(id), ...p } } }, {}, kind); }
  /** A channel of anything (Channel extract). */
  private extract(a: V, ch: number): V { return this.node('extract', { ch }, { a }, 'gray'); }
  constant(c: string | number): V { return typeof c === 'number' ? this.node('value', { v: c }, {}, 'gray') : this.node('color', { c }, {}, 'color'); }
  noise(scale: number | [number, number], oct = 5, gain = 0.5, seed = 0): V {
    if (Array.isArray(scale)) return this.gen('aniso', { sx: scale[0], sy: scale[1], oct, gain, seed });
    return this.gen('clouds', { scale, oct, gain, seed });
  }
  cells(scale: number, jit = 1, seed = 0): V { if (Array.isArray(scale)) throw new Unsupported('cells scale'); return this.gen('cells', { scale, jit, seed, ch: -1 }, 'raw'); }
  bricks(o: { rows: number; cols: number; offset?: number; mortar?: number; bevel?: number; jitterOffset?: number; seed?: number }): V {
    return this.gen('bricks', { rows: o.rows, cols: o.cols, offset: o.offset ?? 0.5, mortar: o.mortar ?? 0.01, bevelB: o.bevel ?? 0.01, jit: o.jitterOffset ?? 0, seed: o.seed ?? 0, ch: -1 }, 'raw');
  }
  weave(count: number, width = 0.9): V { return this.gen('weave', { count, width, ch: -1 }, 'raw'); }
  dots(o: { count: number; radius?: number; stretch?: number; rot?: number; stagger?: number }): V {
    return this.gen('dots', { count: o.count, radius: o.radius ?? 0.3, stretch: o.stretch ?? 1, angle: ((o.rot ?? 0) * 180) / Math.PI, stagger: o.stagger ?? 0, ch: -1 }, 'raw');
  }
  checker(count: number): V { return this.gen('checker', { count }); }
  scratches(o: { count: number; length?: number; width?: number; angle?: number; spread?: number; seed?: number }): V {
    return this.gen('scratch', { count: o.count, length: o.length ?? 0.15, width: o.width ?? 0.002, angle: ((o.angle ?? 0.3) * 180) / Math.PI, spread: o.spread ?? 0.6, seed: o.seed ?? 0 });
  }
  levels(a: V, lo = 0, hi = 1, o: { gamma?: number; invert?: boolean; ch?: number } = {}): V {
    // the engine's Levels reads one channel (red unless told): a color or a many-channel pattern is pulled apart first
    const src = (o.ch ?? 0) !== 0 || a.kind !== 'gray' ? this.extract(a, o.ch ?? 0) : a;
    if (lo === 0 && hi === 1 && (o.gamma ?? 1) === 1 && !o.invert) return src;
    return this.node('levels', { lo, hi, mid: levelsMid({ gamma: o.gamma ?? 1 }), outLo: 0, outHi: 1, inv: !!o.invert }, { a: src }, 'gray');
  }
  invert(a: V): V { return this.node('invert', {}, { a }, 'gray'); }
  channel(a: V, ch: number): V { return this.extract(a, ch); }
  blend(a: V, b: V, mode = 0, amount = 1, mask?: V): V {
    return this.node('blend', { mode, amount }, { a, b, m: mask }, a.kind === 'color' || b.kind === 'color' ? 'color' : a.kind === 'raw' ? 'raw' : 'gray');
  }
  mix(a: V, b: V, mask: V, amount = 1): V { return this.blend(a, b, 0, amount, mask); }
  warp(a: V, by: V, amount: number): V { return this.node('warp', { amount }, { a, by }, a.kind); }
  blur(a: V, radius: number): V { return this.node('blur', { radius }, { a }, a.kind); }
  gradmap(a: V, stops: [number, string][], smooth = 0): V { return this.node('gradmap', { stops: stops.map((s) => [s[0], s[1]]), stopsSmooth: smooth }, { a }, 'color'); }
  vary(a: V, by: V, hue = 0, sat = 0, val = 0): V { return this.node('vary', { hue, sat, val }, { a, by }, 'color'); }
}

/** Anything else the code might call: not something a graph has a node for yet. */
function recorder(d: GraphDoc) {
  const r = new Recorder(d);
  return new Proxy(r, { get: (t, k) => (k in t ? (t as any)[k] : () => { throw new Unsupported(String(k)); }) });
}

/** Run a material's code against the recorder: the graph and the node values it makes. */
function trace(def: ProcDef, p: Record<string, any>) {
  const d: GraphDoc = { nodes: [], links: [], next: 1 };
  const out = def.build(p, recorder(d) as any) as Record<string, any>;
  const o = newNode(d, 'output', 0, 0);
  for (const s of OUT_INS) {
    const v = out[s.k] as V | undefined; if (!v || typeof v !== 'object') continue;
    d.links.push({ from: v.id, to: o.id, in: s.k });
  }
  // the engine reads a gray input's red: where a color goes into one, the graph would take its brightness, so its
  // red is pulled out first
  for (const l of [...d.links]) {
    const to = d.nodes.find((n) => n.id === l.to)!; const sock = NODE_BY.get(to.type)!.ins.find((x) => x.k === l.in);
    if (sock?.kind !== 'gray' || outKind(d, l.from) !== 'color') continue;
    const x = newNode(d, 'extract', 0, 0, { ch: 0 }); d.links.push({ from: l.from, to: x.id, in: 'a' }); l.from = x.id;
  }
  return { d, relief: typeof out.relief === 'number' ? out.relief : 1 };
}

/** Lay the cards out in columns by how far they are from the output (the output on the right). */
function layout(d: GraphDoc) {
  const depth = new Map<number, number>(); const o = d.nodes.find((n) => n.type === 'output')!;
  const walk = (id: number, k: number) => { if ((depth.get(id) ?? -1) >= k) return; depth.set(id, k); for (const l of d.links) if (l.to === id) walk(l.from, k + 1); };
  walk(o.id, 0);
  const D = Math.max(0, ...depth.values()); const rows = new Map<number, number>();
  // cards no link reaches (none expected) go in the far column
  const cols = new Map<number, GNode[]>();
  for (const n of d.nodes) { const k = depth.get(n.id) ?? D; if (!cols.has(k)) cols.set(k, []); cols.get(k)!.push(n); }
  // in each column, cards follow the order of what they feed, so the wires cross less
  const yOf = new Map<number, number>();
  for (let k = 0; k <= D; k++) {
    const list = cols.get(k) || [];
    const key = (n: GNode) => { const ys = d.links.filter((l) => l.from === n.id && yOf.has(l.to)).map((l) => yOf.get(l.to)!); return ys.length ? Math.min(...ys) : 0; };
    list.sort((a, b) => key(a) - key(b) || a.id - b.id);
    list.forEach((n, i) => { n.x = (D - k) * 230; n.y = i * 175; yOf.set(n.id, n.y); rows.set(k, i); });
  }
  // center each column against the tallest
  const tall = Math.max(...[...cols.values()].map((c) => c.length));
  for (const [, list] of cols) { const off = ((tall - list.length) * 175) / 2; for (const n of list) n.y = Math.round(n.y + off); }
}

/** The values a node holds, keyed so two runs of the same code can be compared node by node. */
const values = (n: GNode): [string, any, boolean][] => n.type === 'gen' ? Object.entries(n.p.gen.p).map(([k, v]) => [k, v, true]) : Object.entries(n.p).map(([k, v]) => [k, v, false]);
const same = (a: any, b: any) => (typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : a === b);

/** The material's settings that go straight into a node's value: found by running the code again with the setting
 *  changed and seeing which values follow it exactly. */
function findParams(def: ProcDef, p: Record<string, any>, base: GraphDoc, uid: number): Exposed[] {
  const out: Exposed[] = [];
  for (const q of def.params) {
    if (q.id === 'seed' || q.id === 'relief') continue;
    const alt = q.type === 'color' ? (String(p[q.id]).toLowerCase() === '#123456' ? '#654321' : '#123456') : q.type === 'bool' ? !p[q.id] : q.type === 'select' ? q.opts?.find((o) => o.v !== p[q.id])?.v : +p[q.id] + (q.type === 'int' ? 1 : 0.0173);
    if (alt === undefined) continue;
    let t: GraphDoc; try { t = trace(def, { ...p, [q.id]: alt }).d; } catch { continue; }
    if (t.nodes.length !== base.nodes.length) continue;
    const hits: Exposed[] = [];
    base.nodes.forEach((n, i) => {
      const m = t.nodes[i]; if (m.type !== n.type) return;
      const mv = new Map(values(m).map(([k, v]) => [k, v]));
      for (const [k, v, gen] of values(n)) if (same(v, p[q.id]) && same(mv.get(k), alt)) hits.push({ uid, node: n.id, gen: gen || undefined, k, name: q.label, desc: q.title, min: q.min, max: q.max, step: q.step });
    });
    // one control for the setting: where it feeds several nodes, the first (the others keep their own value)
    if (hits.length) out.push(hits[0]);
  }
  return out;
}

/** Whether a built-in material can be opened as a graph. */
export function canOpenAsGraph(id: string) { try { const def = procDef(id); return !!def && !(def as any).stack && !!trace(def, procDefaults(def)); } catch { return false; } }

/** A built-in procedural material (with its current settings, or its defaults) as a Material Graph material. */
export function procToGraph(id: string, params: Record<string, any> = {}): MatDoc {
  const def = procDef(id); if (!def) throw new Error('No built-in material ' + id);
  const p = { ...procDefaults(def), ...params };
  const { d: g, relief } = trace(def, p);
  layout(g);
  const doc = newDoc(def.name); doc.graph = true; doc.seed = Number(p.seed) || 0; doc.relief = relief;
  const L = newLayer('graph', { name: 'Graph' }); L.p.graph = g; doc.layers.push(L);
  const xs = findParams(def, p, g, L.uid); if (xs.length) doc.exposed = xs;
  return doc;
}
