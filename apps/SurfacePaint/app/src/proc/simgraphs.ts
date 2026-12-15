// Material Graph's starting points made with the simulation nodes (simnodes.ts): coral, canyon rock, sand dunes, dragon
// skin, dried mud and a swamp. Each fills a new graph; `relief` is the material's normal strength.
import { newNode, type GraphDoc } from './graph';
import { genDefaults } from './stack';

type P = Record<string, any>;
/** `n(type, column, row, settings, links)`: a card on a grid of columns and rows, with its inputs. */
function maker(g: GraphDoc) {
  return (type: string, x: number, y: number, p: P = {}, ins: Record<string, { id: number }> = {}, name?: string) => {
    const k = newNode(g, type, x * 250, y * 310, p); if (name) k.name = name; for (const [i, s] of Object.entries(ins)) g.links.push({ from: s.id, to: k.id, in: i }); return k;
  };
}
const gen = (id: string, p: P = {}) => ({ gen: { id, p: { ...genDefaults(id), ...p } } });
export const SIM_GRAPHS: { id: string; name: string; desc: string; relief: number; make: (g: GraphDoc) => void }[] = [
  { id: 'coral', name: 'Brain coral', desc: 'Reaction diffusion grows the walls, small polyps sit on them, and the color follows the height', relief: 2.2, make: (g) => {
    const n = maker(g); const rd = n('reaction', 0, 0, { kind: 1, scale: 13, soft: 1.1, pos: 0.45 });
    const bend = n('gen', 0, 1, gen('clouds', {})); const w = n('warp', 1, 0, { amount: 0.03 }, { a: rd, by: bend });
    const pol = n('voronoi', 1, 1, { out: 4, sx: 70, gap: 0.22, bevel: 0.9, dome: 1, hRnd: 0.3 }, {}, 'Polyps');
    const h = n('formula', 2, 0, { f: '# big walls, polyps strongest on top\na * 0.85 + b * (0.012 + 0.11 * a)', kind: 'gray' }, { a: w, b: pol }, 'Walls and polyps');
    const c = n('gradmap', 3, -1, { stops: [[0, '#3a1420'], [0.3, '#8e2f3c'], [0.62, '#d9694f'], [0.86, '#f2a97c'], [1, '#fbe3c4']] }, { a: h });
    const col = n('vary', 4, -1, { hue: 0.04, sat: 0.1, val: 0.12 }, { a: c, by: bend });
    const r = n('levels', 3, 1, { outLo: 0.45, outHi: 0.8 }, { a: h });
    n('output', 5, 0, {}, { color: col, rough: r, height: h });
  } },
  { id: 'canyon', name: 'Canyon rock', desc: 'Layers of rock cut into terraces by a Formula, then worn down by Erosion; its flow and settled rock maps color the gullies and the sand', relief: 4, make: (g) => {
    const n = maker(g); const base = n('gen', 0, 0, gen('clouds', { scale: 2, oct: 5 })); const lay = n('formula', 1, 0, { f: '# layers with steep sides (k1: how many, k2: softness)\nh = smoothstep(0.2, 0.8, a) + (noise(9) - 0.5) * 0.08\nn = floor(k1 * 10) + 2\ns = h * n\n(floor(s) + smoothstep(0.5 - k2 * 0.5, 0.5 + k2 * 0.5, fract(s))) / n * 0.88 + a * 0.12', k1: 0.62, k2: 0.34 }, { a: base }, 'Rock layers');
    const er = n('erosion', 2, 0, { rain: 0.45, gully: 0.3, wear: 0.6, slump: 0, relief: 1.2 }, { a: lay });
    const flow = n('pick', 3, 1, { out: 1 }, { a: er }, 'Water flow'); const sand = n('pick', 3, 2, { out: 2 }, { a: er }, 'Settled sand');
    const grit = n('gen', 2, -1, gen('fractal', { scale: 12 })); const h = n('formula', 3, 0, { f: 'a + (b - 0.5) * 0.07 * (1 - c)', kind: 'gray' }, { a: er, b: grit, c: sand }, 'Rock grain');
    const bands = n('gradmap', 4, -1, { stops: [[0, '#5d2a1a'], [0.18, '#8a4125'], [0.3, '#b8653a'], [0.38, '#8f4a2c'], [0.5, '#c97f4e'], [0.58, '#e0b083'], [0.66, '#b5623a'], [0.8, '#d99a68'], [1, '#efcfa6']] }, { a: h }, 'Layer colors');
    const c1 = n('blend', 5, -1, { mode: 1, amount: 0.6 }, { a: bands, b: n('gradmap', 4, 1, { stops: [[0, '#ffffff'], [1, '#8a5a3c']] }, { a: flow }) });
    const c2 = n('blend', 6, -1, { mode: 0, amount: 0.4 }, { a: c1, b: n('color', 5, 1, { c: '#d8ab7c' }), m: sand });
    const r = n('levels', 4, 2, { outLo: 0.95, outHi: 0.75 }, { a: flow });
    n('output', 7, 0, {}, { color: c2, rough: r, height: h });
  } },
  { id: 'dunes', name: 'Sand dunes', desc: 'Two Phasor noises, wide dunes and fine wind ripples, bent by the same cloud noise', relief: 1.6, make: (g) => {
    const n = maker(g); const wind = n('gen', 0, 0, gen('clouds', { scale: 2, oct: 2 }), {}, 'Wind'); const soft = n('blur', 1, 0, { radius: 0.04 }, { a: wind });
    const big = n('phasor', 2, -1, { freq: 4, angle: 80, spread: 0.12, reg: 0.35, turn: 0.18, profile: 1, sharp: 0.45 }, { dir: soft }, 'Dunes'); const bigS = n('blur', 3, -1, { radius: 0.006 }, { a: big });
    const fine = n('phasor', 2, 1, { freq: 34, angle: 74, spread: 0.08, reg: 0.55, turn: 0.3, profile: 1, sharp: 0.3 }, { dir: soft }, 'Wind ripples'); const grain = n('gen', 3, 2, gen('white', { scale: 512 }));
    const h = n('formula', 4, 0, { f: '# ripples fade on the steep sides\na * 0.62 + b * 0.13 * (0.35 + 0.65 * a) + (c - 0.5) * 0.012 + 0.1', kind: 'gray' }, { a: bigS, b: fine, c: grain }, 'Dunes and ripples');
    const c = n('gradmap', 5, -1, { stops: [[0, '#9c6b3c'], [0.4, '#c99759'], [0.75, '#e3bd82'], [1, '#f4dcae']] }, { a: h }); const gc = n('vary', 6, -1, { hue: 0.01, sat: 0.08, val: 0.14 }, { a: c, by: grain });
    const r = n('value', 5, 1, { v: 0.92 }); n('output', 7, 0, {}, { color: gc, rough: r, height: h });
  } },
  { id: 'dragon', name: 'Dragon skin', desc: 'Voronoi pro makes the scales, each with its own height and tone, with fine Phasor ridges and a dark gap between', relief: 2.4, make: (g) => {
    const n = maker(g); const s = n('voronoi', 0, 0, { out: 4, sx: 12, sy: 9, jitter: 0.72, sizeRnd: 0.45, gap: 0.05, bevel: 1, dome: 1, hRnd: 0.2 }, {}, 'Scales'); const id = n('pick', 1, 1, { out: 5 }, { a: s }, 'Random gray per scale');
    const rid = n('phasor', 0, 2, { freq: 60, spread: 0.1, reg: 0.3, turn: 1, profile: 0 }, { dir: id }, 'Ridges on the scales'); const pores = n('gen', 1, 2, gen('fractal', { scale: 20 }));
    const h = n('formula', 2, 0, { f: '# ridges and pores only on the scales\non = smoothstep(0.05, 0.5, a)\na * 0.86 + on * ((b - 0.5) * 0.02 + (c - 0.5) * 0.1)', kind: 'gray' }, { a: s, b: rid, c: pores }, 'Scale surface');
    const edge = n('curv', 3, 1, {}, { a: h }, 'Worn rims'); const tone = n('gradmap', 2, 1, { stops: [[0, '#1d4a30'], [0.4, '#2b6a40'], [0.75, '#4a8744'], [1, '#93a046']] }, { a: id });
    const shade = n('gradmap', 3, -1, { stops: [[0, '#0c0a08'], [0.35, '#6e6459'], [0.7, '#ffffff'], [1, '#ffffff']] }, { a: s }); const c = n('blend', 4, 0, { mode: 1, amount: 1 }, { a: tone, b: shade });
    const pat = n('reaction', 2, 2, { kind: 0, scale: 5, soft: 1 }, {}, 'Markings'); const c2 = n('blend', 5, 0, { mode: 0, amount: 0.5 }, { a: c, b: n('blend', 4, 1, { mode: 1, amount: 1 }, { a: n('color', 3, 2, { c: '#5c1f14' }), b: shade }), m: pat });
    const r = n('formula', 5, 1, { f: '0.72 - 0.26 * smoothstep(0.3, 0.95, a) + (b - 0.5) * 0.4 - c * 0.08', kind: 'gray' }, { a: s, b: pores, c: edge }, 'Roughness'); n('output', 6, 0, {}, { color: c2, rough: r, height: h });
  } },
  { id: 'mud', name: 'Dried mud', desc: 'Crack growth splits the ground into plates with curled edges; Flood fill gives every plate its own tone', relief: 2, make: (g) => {
    const n = maker(g); const bump = n('gen', 0, 0, gen('clouds', { scale: 4 })); const g0 = n('levels', 1, 0, { outLo: 0.5, outHi: 0.68 }, { a: bump });
    const ck = n('cracks', 2, 0, { style: 0, count: 85, even: 0.7, width: 0.62, taper: 0.75, wobble: 0.4, rough: 0.35, out: 1, depth: 0.55, curl: 0.14, edge: 0.035 }, { a: g0 }); const pl = n('pick', 3, 1, { out: 3 }, { a: ck }, 'Plates'); const far = n('pick', 3, 2, { out: 2 }, { a: ck }, 'Distance to a crack');
    const id = n('floodfill', 4, 1, { out: 0 }, { a: pl }); const tilt = n('ffgradient', 4, 2, { angRnd: 1 }, { a: pl }); const grain = n('gen', 3, -1, gen('fractal', { scale: 16 }));
    const h = n('formula', 5, 0, { f: '# each plate a little tilted, with grain\na + (b - 0.5) * 0.09 * smoothstep(0, 0.3, d) + (c - 0.5) * 0.06', kind: 'gray' }, { a: ck, b: tilt, c: grain, d: far }, 'Tilt and grain');
    const tone = n('formula', 5, 1, { f: 'a * 0.35 + b * 0.35 + c * 0.3', kind: 'gray' }, { a: id, b: grain, c: far }, 'Tone'); const c = n('gradmap', 6, 1, { stops: [[0, '#5b4632'], [0.45, '#8f7556'], [0.75, '#b59a77'], [1, '#d3bd9b']] }, { a: tone });
    const c2 = n('blend', 7, 1, { mode: 1, amount: 1 }, { a: c, b: n('gradmap', 6, 2, { stops: [[0, '#2a1d13'], [0.5, '#ffffff'], [1, '#ffffff']] }, { a: pl }) }); const r = n('value', 7, 2, { v: 0.94 }); n('output', 8, 0, {}, { color: c2, rough: r, height: h });
  } },
  { id: 'swamp', name: 'Swamp', desc: 'Mossy ground flooded by Water level: its other outputs give the color, height and roughness, and algae drifts on top', relief: 1.8, make: (g) => {
    const n = maker(g); const base = n('gen', 0, 0, gen('clouds', { scale: 3 })); const er = n('erosion', 1, 0, { rain: 0.5, gully: 0.5, wear: 0.5, slump: 0.3 }, { a: base }); const grit = n('gen', 0, 1, gen('fractal', { scale: 14 }));
    const gr = n('formula', 2, 0, { f: 'smoothstep(0.15, 0.85, a) * 0.85 + b * 0.15', kind: 'gray' }, { a: er, b: grit }, 'Ground'); const mud = n('gradmap', 3, -1, { stops: [[0, '#2b2117'], [0.5, '#4d3d29'], [1, '#756142']] }, { a: gr });
    const moss = n('settle', 2, 1, { amt: 0.42, size: 0.8, count: 5, spec: 0.2 }, { a: gr }, 'Moss'); const mc = n('gradmap', 3, 1, { stops: [[0, '#25330f'], [0.6, '#4c6420'], [1, '#86963a']] }, { a: grit }); const land = n('blend', 4, 0, { mode: 0, amount: 0.9 }, { a: mud, b: mc, m: moss });
    const wt = n('water', 5, 0, { out: 4, level: 0.47, wet: 0.12, wetD: 0.5, clear: 0.28, brk: 0.15, shal: '#5a6238', deep: '#12190f', rip: 0.25, wr: 0.06 }, { a: gr, c: land }); const wm = n('pick', 6, 1, { out: 1 }, { a: wt }, 'Water'); const wh = n('pick', 6, 2, { out: 0 }, { a: wt }, 'Height'); const wr = n('pick', 6, 3, { out: 5 }, { a: wt }, 'Roughness');
    const weed = n('voronoi', 4, 2, { out: 4, sx: 80, gap: 0.12, bevel: 0.5, dome: 1, hRnd: 0.5, sizeRnd: 0.6 }, {}, 'Duckweed'); const where = n('gen', 4, 3, gen('clouds', { scale: 4, seed: 9 }));
    const al = n('formula', 7, 1, { f: '# duckweed only on the water, in drifts (k1: how much)\na * smoothstep(1 - k1, 1.12 - k1, c) * smoothstep(0.1, 0.35, b)', k1: 0.46, kind: 'gray' }, { a: wm, b: weed, c: where }, 'Floating weed');
    const c = n('blend', 8, 0, { mode: 0, amount: 1 }, { a: wt, b: n('gradmap', 7, 0, { stops: [[0, '#3c5414'], [1, '#93a83c']] }, { a: weed }), m: al }); const h = n('formula', 8, 2, { f: 'a + b * (0.015 + c * 0.03)', kind: 'gray' }, { a: wh, b: al, c: weed }); const r = n('formula', 8, 3, { f: 'mix(a, 0.6, b)', kind: 'gray' }, { a: wr, b: al });
    n('output', 9, 1, {}, { color: c, rough: r, height: h });
  } },
];
