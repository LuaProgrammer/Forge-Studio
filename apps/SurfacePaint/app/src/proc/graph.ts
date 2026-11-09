// Material graphs: the Designer side of Material Lab. A graph is a stored document of nodes (with positions and
// settings) and links, compiled into the same engine graph (proc/engine.ts) the layer stack compiles into. Each node
// has one output; its inputs take another node's output. An Output node collects the channels. A Graph layer in
// the stack writes what its graph makes, so a graph can sit among layers, be instanced and be referenced.
import { Graph } from './engine';
import { getTex } from '../core/textures';
import { GENS, GEN_BY, genDefaults, buildGen, LTYPE, BLENDS, CHS, num, int, col, sel, seed, defaultsOf, sourceOf, newLayer, graphHook, type PSpec, type Ch } from './stack';

/** What flows along a wire: a gray value or a color. 'same': whatever comes into the node's first input. */
export type Sock = 'gray' | 'color';
export interface GIn { k: string; label: string; kind: Sock | 'any'; opt?: boolean }
export interface GNodeDef {
  type: string; label: string; cat: 'Inputs' | 'Generators' | 'Adjust' | 'Channels' | 'Filters' | 'Blend' | 'Output'; icon: string; desc: string;
  ins: GIn[]; out: Sock | 'same' | null; params: PSpec[];
  /** Build into the engine graph: `i` holds the input nodes (undefined: not linked). */
  build: (g: Graph, i: Record<string, number | undefined>, p: Record<string, any>, ctx?: { color: boolean }) => number;
}
/** `mute`: the node is bypassed (its first linked input goes straight through, like Blender's M); `hide`: its picture is folded away (H). */
export interface GNode { id: number; type: string; x: number; y: number; p: Record<string, any>; name?: string; mute?: boolean; /** Collapsed to its title bar (H). */ hide?: boolean }
export interface GLink { from: number; to: number; in: string }
/** A group of nodes (Designer's frames): drawn round its nodes, moved with them, named and colored. */
export interface GFrame { id: number; name: string; color: string; nodes: number[] }
/** A zip tie: the wires of these links (keys `from>to.in`) run through one point, bundled ("Cable manage"). */
export interface GTie { id: number; x: number; y: number; links: string[] }
export interface GraphDoc { nodes: GNode[]; links: GLink[]; next: number; frames?: GFrame[]; ties?: GTie[] }
export const linkKey = (l: GLink) => `${l.from}>${l.to}.${l.in}`;
export const OUT_INS: { k: Ch | 'normal'; label: string; kind: Sock }[] = [
  { k: 'color', label: 'Base color', kind: 'color' }, { k: 'rough', label: 'Roughness', kind: 'gray' }, { k: 'metal', label: 'Metallic', kind: 'gray' },
  { k: 'height', label: 'Height', kind: 'gray' }, { k: 'ao', label: 'Occlusion', kind: 'gray' }, { k: 'normal', label: 'Normal', kind: 'color' }];

const A: GIn = { k: 'a', label: 'In', kind: 'any' };
const G: GIn = { k: 'a', label: 'In', kind: 'gray' };
const C: GIn = { k: 'a', label: 'Color', kind: 'color' };
const grey = (g: Graph, x: number | undefined, def = 0.5) => x ?? g.constant(def);
/** Levels' mid point (older graphs kept a gamma instead). */
export const levelsMid = (p: Record<string, any>) => p.mid ?? (p.gamma ? Math.pow(0.5, 1 / p.gamma) : 0.5);
/** A filter layer's settings, for the node that does the same thing (less the ones about the stack). */
const lp = (t: string, drop: string[] = []) => (LTYPE.get(t as any)?.params || []).filter((s) => !drop.includes(s.k));

export const NODES: GNodeDef[] = [
  // inputs
  { type: 'color', label: 'Color', cat: 'Inputs', icon: 'palette', desc: 'One color', ins: [], out: 'color', params: [col('c', 'Color', '#8a8a8a')], build: (g, _i, p) => g.constant(p.c || '#8a8a8a') },
  { type: 'value', label: 'Value', cat: 'Inputs', icon: 'levels', desc: 'One gray value', ins: [], out: 'gray', params: [num('v', 'Value', 0.5, 0, 1)], build: (g, _i, p) => g.constant(+(p.v ?? 0.5)) },
  { type: 'image', label: 'Picture', cat: 'Inputs', icon: 'texture', desc: 'A picture from the Library or your computer, repeated across the tile', ins: [], out: 'color',
    params: [int('rep', 'Repeat', 1, 1, 16), { k: 'tile', label: 'Hide the seams', kind: 'bool', def: false, title: 'Blend the picture across the tile edges so it repeats without a line' }],
    build: (g, _i, p) => { let im = g.image(p.picUrl ? getTex(p.picUrl) : null, [p.rep || 1, p.rep || 1]); if (p.tile) im = g.seam(im, 0.18, 0.6); return im; } },
  { type: 'material', label: 'Material channel', cat: 'Inputs', icon: 'sphere', desc: 'One channel of a procedural material', ins: [], out: 'same',
    params: [sel('procId', 'Material', 'bricks', []), sel('ch', 'Channel', 'color', CHS.map((c) => ({ v: c, l: ({ color: 'Base color', rough: 'Roughness', metal: 'Metallic', height: 'Height', ao: 'Occlusion' } as any)[c] }))), int('rep', 'Repeat', 1, 1, 16)],
    build: (g, _i, p) => { const L = newLayer('material'); Object.assign(L.p, { src: 'proc', procId: p.procId, rep: p.rep || 1 }); const o = sourceOf(g, L); return o[(p.ch || 'color') as Ch] ?? g.constant(p.ch === 'color' ? '#808080' : 0.5); } },
  // generators: one card per generator; they share this node type
  { type: 'gradient', label: 'Gradient', cat: 'Generators', icon: 'gen', desc: 'Linear, mirrored, axial, radial or circular gradients, turned and repeated', ins: [], out: 'gray',
    params: [sel('mode', 'Kind', 0, ['Linear', 'Linear, mirrored', 'Linear, edges', 'Axial', 'Radial', 'Circular'].map((l, v) => ({ v, l }))), num('rot', 'Rotation', 0, 0, 360), int('rep', 'Repeat', 1, 1, 16)],
    build: (g, _i, p) => g.gradient(p.mode || 0, p.rot ?? 0, p.rep ?? 1) },
  { type: 'shape', label: 'Shape', cat: 'Generators', icon: 'gen', desc: 'One shape (square, disc, bell, cone, pyramid…), or a grid of them', ins: [], out: 'gray',
    params: [sel('mode', 'Shape', 1, ['Square', 'Disc', 'Paraboloid', 'Bell', 'Gaussian', 'Cone', 'Pyramid', 'Thorn', 'Gradation', 'Waves', 'Capsule', 'Crescent'].map((l, v) => ({ v, l }))),
      int('tile', 'Tiling', 1, 1, 32), num('size', 'Size', 0.8, 0.05, 2), num('rot', 'Rotation', 0, 0, 360), int('waves', 'Waves', 4, 1, 16, { title: 'For Waves: how many' })],
    build: (g, _i, p) => g.shape(p.mode ?? 1, { tile: p.tile, size: p.size, rot: p.rot, v: p.waves }) },
  { type: 'gen', label: 'Generator', cat: 'Generators', icon: 'gen', desc: 'A pattern or noise', ins: [], out: 'gray', params: [], build: (g, _i, p) => buildGen(g, p.gen || { id: 'tile', p: {} }) },
  // adjust
  { type: 'levels', label: 'Levels', cat: 'Adjust', icon: 'levels', desc: 'Black, mid and white points in, black and white out (colors channel by channel)', ins: [A], out: 'same',
    params: [num('lo', 'In black', 0, 0, 1), num('mid', 'In mid', 0.5, 0.01, 0.99, { title: 'Where the mid gray sits between the black and white points' }), num('hi', 'In white', 1, 0, 1),
      num('outLo', 'Out black', 0, 0, 1), num('outHi', 'Out white', 1, 0, 1), { k: 'inv', label: 'Invert', kind: 'bool', def: false }],
    build: (g, i, p) => g.levels2(grey(g, i.a), { lo: p.lo ?? 0, hi: p.hi ?? 1, mid: levelsMid(p), outLo: p.outLo ?? 0, outHi: p.outHi ?? 1, inv: !!p.inv }) },
  { type: 'curve', label: 'Curve', cat: 'Adjust', icon: 'levels', desc: 'Reshape the values with a curve you draw (colors: all together, or red, green and blue each)', ins: [A], out: 'same',
    params: [], build: (g, i, p, ctx) => g.curve(grey(g, i.a), p.curve, !!ctx?.color) },
  { type: 'autolevels', label: 'Auto levels', cat: 'Adjust', icon: 'levels', desc: 'Stretch the darkest value to black and the lightest to white', ins: [A], out: 'same', params: [], build: (g, i) => g.autoLevels(grey(g, i.a)) },
  { type: 'hscan', label: 'Histogram scan', cat: 'Adjust', icon: 'levels', desc: 'A mask from a gray: where it cuts (position) and how hard (contrast)', ins: [G], out: 'gray',
    params: [num('pos', 'Position', 0.5, 0, 1), num('con', 'Contrast', 0.5, 0, 1)], build: (g, i, p) => g.adj(grey(g, i.a), 0, [p.pos ?? 0.5, p.con ?? 0.5]) },
  { type: 'hrange', label: 'Histogram range', cat: 'Adjust', icon: 'levels', desc: 'Squeeze the values into a narrower range, and move it', ins: [G], out: 'gray',
    params: [num('range', 'Range', 0.5, 0, 1), num('pos', 'Position', 0.5, 0, 1)], build: (g, i, p) => g.adj(grey(g, i.a), 1, [p.range ?? 0.5, p.pos ?? 0.5]) },
  { type: 'hshift', label: 'Histogram shift', cat: 'Adjust', icon: 'levels', desc: 'Shift every value, white wrapping round to black', ins: [G], out: 'gray',
    params: [num('pos', 'Position', 0.5, 0, 1)], build: (g, i, p) => g.adj(grey(g, i.a), 2, [p.pos ?? 0.5]) },
  { type: 'threshold', label: 'Threshold', cat: 'Adjust', icon: 'levels', desc: 'Black below a level, white above', ins: [G], out: 'gray',
    params: [num('t', 'Threshold', 0.5, 0, 1)], build: (g, i, p) => g.adj(grey(g, i.a), 3, [p.t ?? 0.5]) },
  { type: 'clamp', label: 'Clamp', cat: 'Adjust', icon: 'levels', desc: 'Keep the values between a minimum and a maximum', ins: [A], out: 'same',
    params: [num('min', 'Minimum', 0, 0, 1), num('max', 'Maximum', 1, 0, 1)], build: (g, i, p) => g.adj(grey(g, i.a), 4, [p.min ?? 0, p.max ?? 1]) },
  { type: 'quantize', label: 'Quantize', cat: 'Adjust', icon: 'levels', desc: 'Only a few steps of gray (or of each color channel)', ins: [A], out: 'same',
    params: [int('steps', 'Steps', 4, 2, 32)], build: (g, i, p) => g.adj(grey(g, i.a), 5, [p.steps ?? 4]) },
  { type: 'pow', label: 'Pow', cat: 'Adjust', icon: 'levels', desc: 'Raise the values to a power: above 1 darkens the mid tones, below 1 lightens them', ins: [A], out: 'same',
    params: [num('e', 'Exponent', 2, 0.1, 8)], build: (g, i, p) => g.adj(grey(g, i.a), 6, [p.e ?? 2]) },
  { type: 'contrast', label: 'Contrast / luminosity', cat: 'Adjust', icon: 'levels', desc: 'More or less contrast, lighter or darker', ins: [A], out: 'same',
    params: [num('con', 'Contrast', 0, -1, 1), num('lum', 'Luminosity', 0, -1, 1)], build: (g, i, p) => g.adj(grey(g, i.a), 7, [p.con ?? 0, p.lum ?? 0]) },
  { type: 'colormask', label: 'Color to mask', cat: 'Adjust', icon: 'palette', desc: 'White where the color is close to the one you pick', ins: [C], out: 'gray',
    params: [col('c', 'Color', '#808080'), num('range', 'Range', 0.15, 0, 1), num('soft', 'Softness', 0.1, 0, 1)], build: (g, i, p) => g.adj(i.a ?? g.constant('#808080'), 8, [p.range ?? 0.15, p.soft ?? 0.1], undefined, p.c || '#808080') },
  { type: 'highpass', label: 'Highpass', cat: 'Adjust', icon: 'levels', desc: 'Only the fine detail, round a mid gray', ins: [G], out: 'gray',
    params: [num('r', 'Radius', 0.02, 0.001, 0.2), num('k', 'Strength', 2, 0.1, 10)], build: (g, i, p) => { const a = grey(g, i.a); return g.hipass(a, g.blur(a, p.r ?? 0.02), p.k ?? 2); } },
  { type: 'invert', label: 'Invert', cat: 'Adjust', icon: 'invert', desc: 'Black becomes white', ins: [A], out: 'same', params: [], build: (g, i) => g.invert(grey(g, i.a)) },
  { type: 'grayscale', label: 'Grayscale', cat: 'Adjust', icon: 'levels', desc: 'The brightness of a color', ins: [C], out: 'gray', params: [], build: (g, i) => g.levels(i.a ?? g.constant('#808080'), 0, 1, { ch: 4 }) },
  { type: 'gradmap', label: 'Gradient map', cat: 'Adjust', icon: 'palette', desc: 'Color a gray value through a gradient', ins: [G], out: 'color',
    params: [{ k: 'stops', label: 'Gradient', kind: 'stops', def: [[0, '#2a2420'], [1, '#c8b8a0']] }],
    build: (g, i, p) => g.gradmap(grey(g, i.a), (p.stops || [[0, '#000000'], [1, '#ffffff']]).slice().sort((a: any, b: any) => a[0] - b[0]), p.stopsSmooth || 0) },
  { type: 'hsl', label: 'Hue / saturation', cat: 'Adjust', icon: 'palette', desc: 'Shift a color', ins: [C], out: 'color', params: lp('hsl'), build: (g, i, p) => g.vary(i.a ?? g.constant('#808080'), g.constant(1), (p.hue ?? 0) * 2, p.sat ?? 0, p.val ?? 0) },
  { type: 'vary', label: 'Color variation', cat: 'Adjust', icon: 'gen', desc: 'Uneven color, from a noise (or the gray you link into By)', ins: [C, { k: 'by', label: 'By', kind: 'gray', opt: true }], out: 'color',
    params: lp('variation', ['rough']), build: (g, i, p) => g.vary(i.a ?? g.constant('#808080'), i.by ?? g.noise(p.scale || 4, 6, 0.55, p.seed || 0), p.hue ?? 0, p.sat ?? 0, p.val ?? 0) },
  // channels
  { type: 'extract', label: 'Channel extract', cat: 'Channels', icon: 'palette', desc: 'One channel of a color as gray (red, green, blue or the brightness)', ins: [C], out: 'gray',
    params: [sel('ch', 'Channel', 0, [{ v: 0, l: 'Red' }, { v: 1, l: 'Green' }, { v: 2, l: 'Blue' }, { v: 4, l: 'Brightness' }])], build: (g, i, p) => g.levels(i.a ?? g.constant('#808080'), 0, 1, { ch: p.ch ?? 0 }) },
  { type: 'merge', label: 'RGB merge', cat: 'Channels', icon: 'palette', desc: 'Three grays into the red, green and blue of one color', ins: [{ k: 'r', label: 'Red', kind: 'gray' }, { k: 'g', label: 'Green', kind: 'gray' }, { k: 'b', label: 'Blue', kind: 'gray' }], out: 'color',
    params: [], build: (g, i) => g.merge(grey(g, i.r, 0), grey(g, i.g, 0), grey(g, i.b, 0)) },
  { type: 'switch', label: 'Switch', cat: 'Channels', icon: 'link', desc: 'Pass on one of two inputs', ins: [{ k: 'a', label: 'Input 1', kind: 'any' }, { k: 'b', label: 'Input 2', kind: 'any' }], out: 'same',
    params: [sel('pick', 'Use', 0, [{ v: 0, l: 'Input 1' }, { v: 1, l: 'Input 2' }])], build: (g, i, p) => (p.pick === 1 ? i.b : i.a) ?? i.a ?? i.b ?? g.constant(0.5) },
  // filters
  { type: 'dirblur', label: 'Directional blur', cat: 'Filters', icon: 'filter', desc: 'Smear along one direction', ins: [A], out: 'same',
    params: [num('angle', 'Angle', 0, 0, 360), num('dist', 'Distance', 0.03, 0, 0.3)], build: (g, i, p) => g.dirBlur(grey(g, i.a), p.angle ?? 0, p.dist ?? 0.03) },
  { type: 'dirwarp', label: 'Directional warp', cat: 'Filters', icon: 'filter', desc: 'Push along one direction, as far as a gray says (a noise, or the gray linked into By)', ins: [A, { k: 'by', label: 'By', kind: 'gray', opt: true }], out: 'same',
    params: [num('angle', 'Angle', 0, 0, 360), num('amount', 'Amount', 0.05, -0.3, 0.3), int('scale', 'Noise scale', 6, 1, 64), seed()],
    build: (g, i, p) => g.dirWarp(grey(g, i.a), i.by ?? g.noise(p.scale || 6, 4, 0.5, p.seed || 0), p.angle ?? 0, p.amount ?? 0.05) },
  { type: 'emboss', label: 'Emboss', cat: 'Filters', icon: 'raised', desc: 'Light a height from one side, over the input (or a mid gray)', ins: [{ k: 'a', label: 'In', kind: 'any', opt: true }, { k: 'h', label: 'Height', kind: 'gray' }], out: 'same',
    params: [num('angle', 'Light angle', 135, 0, 360), num('int', 'Intensity', 1, 0, 10), col('hi', 'Highlight', '#ffffff'), col('lo', 'Shadow', '#000000')],
    build: (g, i, p) => g.emboss(i.a, grey(g, i.h), { angle: p.angle, intensity: p.int, hi: p.hi, lo: p.lo }) },
  { type: 'edges', label: 'Edge detect', cat: 'Filters', icon: 'filter', desc: 'White where the input changes quickly', ins: [A], out: 'gray',
    params: [num('w', 'Width', 0.003, 0.0005, 0.03), num('k', 'Strength', 4, 0.5, 20)], build: (g, i, p) => g.edges(grey(g, i.a), p.w ?? 0.003, p.k ?? 4) },
  { type: 'swirl', label: 'Swirl', cat: 'Filters', icon: 'filter', desc: 'Twist round a point', ins: [A], out: 'same',
    params: [num('amount', 'Amount', 3, -12, 12), num('r', 'Radius', 0.5, 0.05, 1), num('cx', 'Center X', 0.5, 0, 1), num('cy', 'Center Y', 0.5, 0, 1)], build: (g, i, p) => g.swirl(grey(g, i.a), p.amount ?? 3, p.r ?? 0.5, p.cx ?? 0.5, p.cy ?? 0.5) },
  { type: 'sharpen', label: 'Sharpen', cat: 'Filters', icon: 'filter', desc: 'Crisper detail', ins: [A], out: 'same',
    params: [num('r', 'Radius', 0.004, 0.0005, 0.03), num('k', 'Amount', 1, 0, 5)], build: (g, i, p) => g.sharpen(grey(g, i.a), p.r ?? 0.004, p.k ?? 1) },
  { type: 'maketile', label: 'Make it tile', cat: 'Filters', icon: 'grid', desc: 'Blend across the edges so a picture repeats without a seam', ins: [A], out: 'same',
    params: [num('w', 'Blend width', 0.18, 0.02, 0.45), num('irr', 'Irregular edge', 0.6, 0, 1)], build: (g, i, p) => g.seam(grey(g, i.a), p.w ?? 0.18, p.irr ?? 0.6) },
  { type: 'blur', label: 'Blur', cat: 'Filters', icon: 'filter', desc: 'Soften', ins: [A], out: 'same', params: lp('blur'), build: (g, i, p) => g.blur(grey(g, i.a), p.radius || 0.005) },
  { type: 'warp', label: 'Warp', cat: 'Filters', icon: 'filter', desc: 'Bend with a noise, or with the gray you link into By', ins: [A, { k: 'by', label: 'By', kind: 'gray', opt: true }], out: 'same',
    params: [int('scale', 'Noise scale', 6, 1, 64), num('amount', 'Amount', 0.03, 0, 0.3), seed()], build: (g, i, p) => g.warp(grey(g, i.a), i.by ?? g.noise(p.scale || 6, 4, 0.5, p.seed || 0), p.amount || 0.03) },
  { type: 'slopeblur', label: 'Slope blur', cat: 'Filters', icon: 'filter', desc: 'Smear downhill along a slope (link one into Slope, or it uses its own)', ins: [A, { k: 'slope', label: 'Slope', kind: 'gray', opt: true }], out: 'same',
    params: lp('slopeblur', ['from', 'ref']), build: (g, i, p) => g.tilefx('slopeblur', grey(g, i.a), { ...p, from: 0 }, { slope: i.slope }) },
  { type: 'pertile', label: 'Per-tile variation', cat: 'Filters', icon: 'gen', desc: 'Every separate shape its own brightness, color or tilt (shapes from Shapes, or from itself)', ins: [A, { k: 'shapes', label: 'Shapes', kind: 'gray', opt: true }], out: 'same',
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
  { type: 'reroute', label: 'Reroute', cat: 'Channels', icon: 'dot', desc: 'A dot on a wire to bend it round other cards: what comes in goes out unchanged', ins: [{ k: 'a', label: 'In', kind: 'any' }], out: 'same', params: [], build: (g, i) => i.a ?? g.constant(0.5) },
  { type: 'normal', label: 'Normal from height', cat: 'Filters', icon: 'meshmaps', desc: 'A normal map from a height', ins: [{ k: 'a', label: 'Height', kind: 'gray' }], out: 'color',
    params: [num('str', 'Strength', 1, 0, 8)], build: (g, i, p) => g.normal(grey(g, i.a), p.str ?? 1) },
  { type: 'n2h', label: 'Height from normal', cat: 'Filters', icon: 'meshmaps', desc: 'A height worked out from a normal map: good for the shapes, the very large areas stay flat. Give it the strength the normal was made with', ins: [{ k: 'a', label: 'Normal', kind: 'color' }], out: 'gray',
    params: [num('str', 'Strength', 1, 0.05, 8), num('reach', 'Reach', 0.25, 0.02, 0.5, { title: 'How far it looks around each pixel (as a share of the tile)' })], build: (g, i, p) => g.n2h(i.a ?? g.constant('#8080ff'), p.str ?? 1, p.reach ?? 0.25) },
  // blend
  { type: 'blend', label: 'Blend', cat: 'Blend', icon: 'paintLayer', desc: 'Put one over another, through a mask if you link one', ins: [{ k: 'a', label: 'Background', kind: 'any' }, { k: 'b', label: 'Foreground', kind: 'any' }, { k: 'm', label: 'Mask', kind: 'gray', opt: true }], out: 'same',
    params: [sel('mode', 'Blend mode', 0, BLENDS), num('amount', 'Opacity', 1, 0, 1)],
    build: (g, i, p) => g.blend(grey(g, i.a), grey(g, i.b), p.mode || 0, p.amount ?? 1, i.m) },
  { type: 'hblend', label: 'Height blend', cat: 'Blend', icon: 'raised', desc: 'One height over another where it is higher (or the mask of where it is)', ins: [{ k: 'a', label: 'Top', kind: 'gray' }, { k: 'b', label: 'Bottom', kind: 'gray' }], out: 'gray',
    params: [num('off', 'Height offset', 0.5, 0, 1), num('con', 'Contrast', 0.9, 0, 1), sel('out', 'Gives', 0, [{ v: 0, l: 'Height' }, { v: 1, l: 'Mask' }])],
    build: (g, i, p) => g.heightBlend(grey(g, i.a), grey(g, i.b), p.off ?? 0.5, p.con ?? 0.9, p.out === 1) },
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
/** A new graph: a generator through a gradient into the base color, and into the height. */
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
/** A muted node passes its first linked input through (nothing to pass: it is not muted). */
export function muteLink(d: GraphDoc, n: GNode): GLink | undefined {
  const def = NODE_BY.get(n.type); if (!n.mute || !def || n.type === 'output') return undefined;
  for (const s of def.ins) { const l = linkInto(d, n.id, s.k); if (l) return l; }
  return undefined;
}
/** What a node puts out: gray or color ('same' nodes follow their first input). */
export function outKind(d: GraphDoc, id: number, seen = new Set<number>()): Sock {
  const n = d.nodes.find((x) => x.id === id); const def = n && NODE_BY.get(n.type); if (!n || !def) return 'gray';
  const ml = muteLink(d, n); if (ml) { if (seen.has(id)) return 'gray'; seen.add(id); return outKind(d, ml.from, seen); }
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
    const ml = muteLink(d, n); if (ml) { const r = build(ml.from); busy.delete(id); if (r != null) done.set(id, r); return r; }
    const ins: Record<string, number | undefined> = {};
    for (const s of def.ins) {
      const l = linkInto(d, id, s.k); let v = l ? build(l.from) : undefined;
      // a color into a gray input: its brightness
      if (v != null && s.kind === 'gray' && outKind(d, l!.from) === 'color') v = g.levels(v, 0, 1, { ch: 4 });
      ins[s.k] = v;
    }
    const first = def.ins[0] && linkInto(d, id, def.ins[0].k);
    const r = def.build(g, ins, n.p, { color: !!first && outKind(d, first.from) === 'color' }); busy.delete(id); done.set(id, r); return r;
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
graphHook.specs = (type: string) => NODE_BY.get(type)?.params;
graphHook.title = (n: GNode) => nodeTitle(n);
export { GENS };
