// Material Lab's materials: a stack of layers, bottom to top, like Substance Sampler. Each layer takes the whole
// material under it (base color, roughness, metallic, height, occlusion) and gives a new one:
//   - Material: a plain material, a Library material (its pictures, repeated) or a built-in procedural one
//   - Fill: a texture generator (tiles, weaves, noises…) written into chosen channels, as values or as a mask
//   - Filters: transform, channel switch, colorize, levels, hue / saturation, color variation, blur, warp
// Any layer can have a mask: a generator, the height under it (low or high spots), its edges or cavities, a
// channel, or another layer below (its shape, its pattern or a channel after it). Instances repeat a layer below and
// reuse what it built; references to a layer reuse its graph nodes, so one shape can feed many layers. The stack compiles into the procedural engine's graph, so it builds seamless tiles at any size, and a
// saved one is an ordinary material on fill layers.
import { Graph, ProcDef, ProcOut, EXTRA_DEFS, PROC_DEFS, procDefaults } from './engine';
import { getTex } from '../core/textures';
import { api } from '../io/api';
import { drawStrokes, type TileStroke } from './strokes';

export type Ch = 'color' | 'rough' | 'metal' | 'height' | 'ao';
export const CHS: Ch[] = ['color', 'rough', 'metal', 'height', 'ao'];
export const CH_LABEL: Record<Ch, string> = { color: 'Base color', rough: 'Roughness', metal: 'Metallic', height: 'Height', ao: 'Occlusion' };

// ---------------------------------------------------------------- settings description (drives the Properties panel)
export interface PSpec {
  k: string; label: string; kind: 'num' | 'int' | 'color' | 'bool' | 'select' | 'seg' | 'stops' | 'angle' | 'ref' | 'text';
  def: any; min?: number; max?: number; step?: number; opts?: { v: any; l: string }[]; title?: string;
  show?: (p: Record<string, any>) => boolean; group?: string;
  /** On an X setting: the key of its Y partner, which while unset (the pair's lock closed) is the same as X. */
  pairY?: string;
}
export const num = (k: string, label: string, def: number, min: number, max: number, o: Partial<PSpec> = {}): PSpec => ({ k, label, kind: 'num', def, min, max, step: 0.001, ...o });
export const int = (k: string, label: string, def: number, min: number, max: number, o: Partial<PSpec> = {}): PSpec => ({ k, label, kind: 'int', def, min, max, step: 1, ...o });
export const col = (k: string, label: string, def: string, o: Partial<PSpec> = {}): PSpec => ({ k, label, kind: 'color', def, ...o });
export const sel = (k: string, label: string, def: any, opts: { v: any; l: string }[], o: Partial<PSpec> = {}): PSpec => ({ k, label, kind: 'select', def, opts, ...o });
export const seed = (): PSpec => int('seed', 'Random seed', 0, 0, 999, { title: 'Another random variation' });
// a Y partner stays unset: it follows X until the pair's lock is opened
export const defaultsOf = (ps: PSpec[]) => { const ys = new Set(ps.map((p) => p.pairY).filter(Boolean)); return Object.fromEntries(ps.filter((p) => !ys.has(p.k)).map((p) => [p.k, structuredClone(p.def)])); };

// ---------------------------------------------------------------- texture generators (gray, 0–1)
export interface GenDef { id: string; name: string; cat: 'Patterns' | 'Noises'; desc: string; params: PSpec[]; build: (g: Graph, p: any) => number }
const look = (): PSpec[] => [num('bal', 'Balance', 0.5, 0, 1, { group: 'Look', title: 'Darker or brighter' }), num('con', 'Contrast', 1, 0.1, 10, { group: 'Look' }), { k: 'inv', label: 'Invert', kind: 'bool', def: false, group: 'Look' }];
const SHAPES = [{ v: 0, l: 'Square' }, { v: 1, l: 'Disc' }, { v: 2, l: 'Hexagon' }, { v: 3, l: 'Triangle' }, { v: 4, l: 'Polygon' }];
const tileParams = (shape: number, cx: number, cy: number, sx = 0.9, sy = 0.9): PSpec[] => [
  sel('shape', 'Shape', shape, SHAPES), int('sides', 'Sides', 5, 3, 12, { show: (p) => p.shape === 4 }),
  int('cx', 'Count X', cx, 1, 64, { title: 'How many shapes across the tile' }), int('cy', 'Count Y', cy, 1, 64),
  num('sx', 'Shape size X', sx, 0, 2), num('sy', 'Shape size Y', sy, 0, 2), num('round', 'Corner roundness', 0, 0, 1, { show: (p) => p.shape === 0 }),
  num('bevel', 'Bevel', 0, 0, 1, { title: 'A slope from the edge inwards (0: flat tops)' }),
  num('scale', 'Shape scale', 1, 0, 2), num('scaleRnd', 'Shape scale random', 0, 0, 1),
  num('sxr', 'Shape size random X', 0, 0, 1), num('syr', 'Shape size random Y', 0, 0, 1),
  sel('offMode', 'Position offset mode', 0, [{ v: 0, l: 'None' }, { v: 1, l: 'Rows' }, { v: 2, l: 'Columns' }]), num('off', 'Position offset', 0.5, 0, 1, { show: (p) => p.offMode > 0 }),
  num('posRnd', 'Position random', 0, 0, 1), { k: 'rot', label: 'Shape rotation', kind: 'angle', def: 0, min: -180, max: 180, step: 0.1 }, num('rotRnd', 'Shape rotation random', 0, 0, 1),
  num('lumRnd', 'Luminance random', 0, 0, 1), sel('patRot', 'Pattern rotation', 0, [{ v: 0, l: '0°' }, { v: 1, l: '90°' }, { v: 2, l: '180°' }, { v: 3, l: '270°' }]), seed(), ...look()];
const tileBuild = (g: Graph, p: any) => g.levels(g.tile({ cx: p.cx, cy: p.cy, shape: p.shape, sides: p.sides, sx: p.sx, sy: p.sy, sxr: p.sxr, syr: p.syr, scale: p.scale, scaleRnd: p.scaleRnd, rot: p.rot, rotRnd: p.rotRnd, posRnd: p.posRnd, offMode: p.offMode, off: p.off, lumRnd: p.lumRnd, bevel: p.bevel, round: p.round, patRot: p.patRot, seed: p.seed }), 0, 1, { ch: 0 });
const patParams = (count: number, ratio: number, gap = 0.03, bevel = 0.08, withRatio = true): PSpec[] => [int('count', 'Count', count, 1, 64), ...(withRatio ? [int('ratio', 'Strips / length', ratio, 1, 12)] : []), num('gap', 'Gap', gap, 0, 0.3), num('bevel', 'Bevel', bevel, 0, 0.5), seed(), ...look()];
/** Which of a pattern's channels it gives (or all of them, as they come: a color whose red, green, blue and alpha
 *  hold different things, for Channel extract nodes after it). */
const chOut = (names: string[]): PSpec => sel('ch', 'Output', 0, [...names.map((l, v) => ({ v, l })), ...(names.length < 4 ? [{ v: 3, l: 'Alpha' }] : []), { v: -1, l: 'All channels' }], { title: 'Which channel of the pattern comes out (All channels: the red, green, blue and alpha as they are, to pull apart with Channel extract)' });
const pickCh = (g: Graph, v: number, p: Record<string, any>) => (p.ch === -1 ? v : g.levels(v, 0, 1, { ch: p.ch ?? 0 }));
const scaleP = (d: number) => int('scale', 'Scale', d, 1, 128, { title: 'How many times it repeats across the tile' });
const noiseP = (scale: number, oct: number, gain = 0.5): PSpec[] => [scaleP(scale), int('oct', 'Detail', oct, 1, 10), num('gain', 'Roughness', gain, 0, 1), seed(), ...look()];

export const GENS: GenDef[] = [
  { id: 'tile', name: 'Square tile', cat: 'Patterns', desc: 'Shapes on a grid with random size, turn, position and brightness', params: tileParams(0, 8, 8), build: tileBuild },
  { id: 'circles', name: 'Circle tile', cat: 'Patterns', desc: 'Discs on a grid', params: tileParams(1, 8, 8, 0.8, 0.8), build: tileBuild },
  { id: 'hextile', name: 'Hexagon tile', cat: 'Patterns', desc: 'Hexagons in rows', params: (() => { const ps = tileParams(2, 8, 9, 0.98, 0.98); ps.find((x) => x.k === 'offMode')!.def = 1; return ps; })(), build: tileBuild },
  { id: 'triangles', name: 'Triangle tile', cat: 'Patterns', desc: 'Triangles on a grid', params: tileParams(3, 8, 8), build: tileBuild },
  { id: 'planks', name: 'Planks', cat: 'Patterns', desc: 'Long rectangles in offset rows (planks, slats, the base of a weave)', params: (() => { const ps = tileParams(0, 4, 16, 0.98, 0.8); ps.find((x) => x.k === 'offMode')!.def = 1; ps.find((x) => x.k === 'lumRnd')!.def = 0.3; return ps; })(), build: tileBuild },
  { id: 'bricks', name: 'Bricks', cat: 'Patterns', desc: 'Bricks in a running bond', params: [int('rows', 'Rows', 8, 1, 64), int('cols', 'Columns', 4, 1, 64), num('offset', 'Row offset', 0.5, 0, 1), num('mortar', 'Gap', 0.01, 0, 0.1), num('bevelB', 'Bevel', 0.01, 0, 0.1), num('jit', 'Offset random', 0, 0, 1), chOut(['Raised faces', 'Random gray per brick', 'Gaps', 'Distance to the edge']), seed(), ...look()],
    build: (g, p) => pickCh(g, g.bricks({ rows: p.rows, cols: p.cols, offset: p.offset, mortar: p.mortar, bevel: p.bevelB, jitterOffset: p.jit, seed: p.seed }), p) },
  { id: 'herring', name: 'Herringbone', cat: 'Patterns', desc: 'Planks in a zig-zag', params: patParams(2, 3, 0.04, 0.1), build: (g, p) => g.levels(g.pattern(1, p), 0, 1, { ch: 0 }) },
  { id: 'basket', name: 'Basket weave', cat: 'Patterns', desc: 'Blocks of parallel strips turning a quarter each time', params: patParams(6, 3), build: (g, p) => g.levels(g.pattern(2, p), 0, 1, { ch: 0 }) },
  { id: 'twill', name: 'Twill (carbon fiber)', cat: 'Patterns', desc: 'Strips over two and under two, each row one step along', params: patParams(16, 2, 0.04, 0.2, false), build: (g, p) => g.levels(g.pattern(5, p), 0, 1, { ch: 0 }) },
  { id: 'twilldir', name: 'Twill direction', cat: 'Patterns', desc: 'Which way the twill strip runs (white: across, black: up), for anisotropic looks', params: patParams(16, 2, 0.04, 0.2, false), build: (g, p) => g.levels(g.pattern(5, p), 0, 1, { ch: 1 }) },
  { id: 'weave', name: 'Weave', cat: 'Patterns', desc: 'Over-under threads (fabric)', params: [int('count', 'Threads', 32, 1, 256), num('width', 'Thread width', 0.9, 0.1, 1), chOut(['Thread height', 'Thread direction', 'Thread profile']), ...look()], build: (g, p) => pickCh(g, g.weave(p.count, p.width), p) },
  { id: 'dots', name: 'Dots', cat: 'Patterns', desc: 'Round or stretched dots on a grid (studs, perforations, rivets)', params: [int('count', 'Count', 8, 1, 128), num('radius', 'Radius', 0.3, 0.01, 1), num('stretch', 'Stretch', 1, 0.1, 8),
    { k: 'angle', label: 'Angle', kind: 'angle', def: 0, min: -180, max: 180 }, num('stagger', 'Row offset', 0, 0, 1), chOut(['Height', 'Random gray per dot']), ...look()],
    build: (g, p) => pickCh(g, g.dots({ count: p.count, radius: p.radius, stretch: p.stretch, rot: (p.angle * Math.PI) / 180, stagger: p.stagger }), p) },
  { id: 'hexcells', name: 'Hexagons', cat: 'Patterns', desc: 'A honeycomb', params: patParams(8, 1, 0.03, 0.1, false), build: (g, p) => g.levels(g.pattern(4, p), 0, 1, { ch: 0 }) },
  { id: 'checker', name: 'Checker', cat: 'Patterns', desc: 'A chessboard', params: [int('count', 'Count', 8, 1, 128), ...look()], build: (g, p) => g.checker(p.count) },
  { id: 'stripes', name: 'Stripes', cat: 'Patterns', desc: 'Soft stripes', params: [int('count', 'Count', 8, 1, 256), num('wav', 'Waviness', 0, 0, 1), seed(), ...look()], build: (g, p) => g.stripes(p.count, p.wav > 0 ? g.noise(3, 3, 0.5, p.seed) : undefined, p.wav * 0.3) },
  { id: 'finger', name: 'Fingerprint', cat: 'Patterns', desc: 'Warped rings', params: [int('count', 'Rings', 20, 1, 80), seed(), ...look()], build: (g, p) => g.levels(g.pattern(3, { count: p.count, seed: p.seed }), 0, 1, { ch: 0 }) },
  { id: 'scratch', name: 'Scratches', cat: 'Patterns', desc: 'Fine scratches', params: [int('count', 'Count', 40, 1, 96), num('length', 'Length', 0.15, 0.01, 0.5), num('width', 'Width', 0.002, 0.0002, 0.02), { k: 'angle', label: 'Angle', kind: 'angle', def: 20, min: -180, max: 180 }, num('spread', 'Angle spread', 0.6, 0, 3.14), seed(), ...look()],
    build: (g, p) => g.scratches({ count: p.count, length: p.length, width: p.width, angle: (p.angle * Math.PI) / 180, spread: p.spread, seed: p.seed }) },
  { id: 'clouds', name: 'Clouds', cat: 'Noises', desc: 'Soft cloudy noise', params: noiseP(4, 6, 0.55), build: (g, p) => g.noise(p.scale, p.oct, p.gain, p.seed) },
  { id: 'perlin', name: 'Perlin noise', cat: 'Noises', desc: 'Smooth gradient noise, one layer', params: noiseP(8, 1), build: (g, p) => g.noise(p.scale, p.oct, p.gain, p.seed) },
  { id: 'fractal', name: 'Fractal sum', cat: 'Noises', desc: 'Many layers of noise: rough, detailed', params: noiseP(4, 9, 0.65), build: (g, p) => g.noise(p.scale, p.oct, p.gain, p.seed) },
  { id: 'gauss', name: 'Gaussian spots', cat: 'Noises', desc: 'Soft round blobs', params: [scaleP(10), num('soft', 'Softness', 0.6, 0.05, 1), seed(), ...look()], build: (g, p) => g.levels(g.cells(p.scale, 1, p.seed), 0, p.soft * 0.8, { invert: true }) },
  { id: 'white', name: 'White noise', cat: 'Noises', desc: 'Random gray per cell (grain)', params: [int('count', 'Resolution', 256, 8, 1024), seed(), ...look()], build: (g, p) => g.levels(g.pattern(0, { count: p.count, seed: p.seed }), 0, 1, { ch: 0 }) },
  { id: 'aniso', name: 'Anisotropic noise', cat: 'Noises', desc: 'Streaks in one direction (brushed metal, grain)', params: [int('sx', 'Scale across', 64, 1, 512), int('sy', 'Scale along', 2, 1, 64), int('oct', 'Detail', 4, 1, 8), num('gain', 'Roughness', 0.5, 0, 1), seed(), ...look()],
    build: (g, p) => g.noise([p.sx, p.sy], p.oct, p.gain ?? 0.5, p.seed) },
  { id: 'cells', name: 'Cells', cat: 'Noises', desc: 'Voronoi: distance to random points', params: [scaleP(8), num('jit', 'Disorder', 1, 0, 1), chOut(['Distance to the point', 'Edges', 'Random gray per cell']), seed(), ...look()], build: (g, p) => pickCh(g, g.cells(p.scale, p.jit, p.seed), p) },
  { id: 'crystals', name: 'Crystals', cat: 'Noises', desc: 'Flat random gray per cell', params: [scaleP(8), num('jit', 'Disorder', 1, 0, 1), seed(), ...look()], build: (g, p) => g.levels(g.cells(p.scale, p.jit, p.seed), 0, 1, { ch: 2 }) },
  { id: 'cracks', name: 'Cracks', cat: 'Noises', desc: 'Lines between cells, warped', params: [scaleP(6), num('width', 'Width', 0.05, 0.005, 0.3), num('warp', 'Warp', 0.03, 0, 0.2), seed(), ...look()],
    build: (g, p) => g.warp(g.levels(g.cells(p.scale, 1, p.seed), 0, p.width, { ch: 1, invert: true }), g.noise(6, 4, 0.5, p.seed + 3), p.warp) },
  { id: 'grunge', name: 'Grunge', cat: 'Noises', desc: 'Blotchy dirt', params: [scaleP(4), num('warp', 'Warp', 0.08, 0, 0.3), seed(), ...look()], build: (g, p) => g.warp(g.noise(p.scale, 7, 0.6, p.seed), g.noise(p.scale, 3, 0.5, p.seed + 7), p.warp) },
  { id: 'stain', name: 'Stains', cat: 'Noises', desc: 'Soft-edged stains', params: [scaleP(5), seed(), ...look()], build: (g, p) => g.levels(g.warp(g.levels(g.cells(p.scale, 1, p.seed), 0, 0.5, { invert: true }), g.noise(p.scale * 2, 5, 0.6, p.seed + 1), 0.08), 0.2, 0.8) },
  { id: 'leaks', name: 'Leaks', cat: 'Noises', desc: 'Vertical runs', params: [int('sx', 'Count', 12, 1, 64), int('sy', 'Length', 1, 1, 8), seed(), ...look()], build: (g, p) => g.levels(g.noise([p.sx, p.sy], 5, 0.55, p.seed), 0.35, 0.75) },
  { id: 'concrete', name: 'Concrete', cat: 'Noises', desc: 'Pores and blotches', params: [scaleP(6), num('pores', 'Pores', 0.5, 0, 1), seed(), ...look()], build: (g, p) => g.blend(g.noise(p.scale, 7, 0.55, p.seed), g.levels(g.cells(p.scale * 12, 1, p.seed + 2), 0, 0.25), 1, p.pores) },
];
export const GEN_BY = new Map(GENS.map((x) => [x.id, x]));
export const genDefaults = (id: string) => defaultsOf(GEN_BY.get(id)!.params);
/** A generator, with Balance / Contrast / Invert applied. */
export function buildGen(g: Graph, ref: { id: string; p: Record<string, any> }): number {
  const d = GEN_BY.get(ref.id) || GENS[0]; const p = { ...defaultsOf(d.params), ...ref.p };
  let v = d.build(g, p);
  if (p.bal !== 0.5 || p.con !== 1 || p.inv) { const c = 1 - (p.bal ?? 0.5), w = 1 / Math.max(0.1, p.con ?? 1); v = g.levels(v, c - w / 2, c + w / 2, { invert: !!p.inv }); }
  return v;
}

// ---------------------------------------------------------------- layers
export type LType = 'material' | 'image' | 'paint' | 'scatter' | 'fill' | 'graph' | 'instance' | 'transform' | 'chswitch' | 'colorize' | 'levels' | 'hsl' | 'variation' | 'blur' | 'warp' | 'slopeblur' | 'pertile' | 'grow' | 'bevel' | 'mirror';
/** What a layer passes on to the layers above that use it: where it shows ('shape'), its own pattern ('pattern':
 *  a fill's generator, a scatter's or paint layer's coverage, an image's brightness) or a channel of the material
 *  right after it. Only layers below can be used, so nothing loops. */
export type RefOut = 'shape' | 'pattern' | Ch;
export interface LayerRef { uid: number; out: RefOut }
export const REF_OUTS: { v: RefOut; l: string }[] = [{ v: 'shape', l: 'Where it shows (its shape)' }, { v: 'pattern', l: 'Its pattern' }, { v: 'color', l: 'Base color after it (brightness)' },
  { v: 'rough', l: 'Roughness after it' }, { v: 'metal', l: 'Metallic after it' }, { v: 'height', l: 'Height after it' }, { v: 'ao', l: 'Occlusion after it' }];
export interface MaskDef { type: 'none' | 'gen' | 'height' | 'edges' | 'cavity' | 'channel' | 'layer'; gen?: { id: string; p: Record<string, any> }; ch?: Ch; ref?: LayerRef; lo: number; hi: number; invert: boolean; breakup: number; bscale: number; bseed: number }
export interface MLayer { uid: number; type: LType; name: string; on: boolean; opacity: number; blend: number; ch: Record<Ch, boolean>; p: Record<string, any>; mask: MaskDef }
/** `graph`: made in Material Graph (one Graph layer over a base; it opens in that workspace). */
/** A setting shown in the Settings panel: which layer (and node, and its generator) it lives on, and its key. */
export interface Exposed { uid: number; node?: number; gen?: boolean; k: string; /** identifier (unique), shown name, group and description */ id?: string; name?: string; group?: string; desc?: string; /** a number's range and step as the parameter has them */ min?: number; max?: number; step?: number }
export interface MatDoc { v: 1; kind: 'material-stack'; name: string; size: number; seed: number; relief: number; aoStr: number; layers: MLayer[]; graph?: boolean; exposed?: Exposed[]; /** the Library description (Save to Library) */ desc?: string }

/** Every blend mode (the stored value is the index, so new ones only go on the end; the engine's `blendMode` in GLSL). */
export const BLEND_NAMES = ['Normal', 'Multiply', 'Add (linear dodge)', 'Subtract', 'Lighten (max)', 'Darken (min)', 'Overlay', 'Screen', 'Difference', 'Divide', 'Color dodge', 'Color burn', 'Soft light',
  'Linear light', 'Inverse divide', 'Inverse subtract', 'Exclusion', 'Add / sub (signed)', 'Linear burn', 'Hard light', 'Vivid light', 'Pin light', 'Hard mix', 'Tint (hue)', 'Saturation', 'Color', 'Value',
  'Replace', 'Disable', 'Normal map combine', 'Normal map detail', 'Normal map inverse detail', 'Darker color', 'Lighter color', 'Average', 'Luminous add', 'Negation by foreground', 'Negation', 'Reflect', 'Glow'];
/** Menu order, grouped like Substance (normal, darken, lighten, contrast, inversion, component, normal maps). */
const BLEND_ORDER = [0, 27, 28, 34, 1, 5, 11, 18, 32, 2, 4, 7, 10, 33, 35, 39, 6, 12, 19, 20, 13, 21, 22, 3, 15, 17, 8, 16, 9, 14, 36, 37, 38, 23, 24, 25, 26, 29, 30, 31];
export const BLENDS = BLEND_ORDER.map((v) => ({ v, l: BLEND_NAMES[v] }));
/** The same list for places that combine overlapping shapes, after their own first modes (the stored value is 3 + the mode). */
export const blendsAfter = (own: { v: number; l: string }[]) => [...own, ...BLENDS.filter((b) => b.v < 29).map((b) => ({ v: b.v + 3, l: b.l }))];
const CH_OPTS = [{ v: 'color', l: 'Base color (brightness)' }, { v: 'color.r', l: 'Base color red' }, { v: 'color.g', l: 'Base color green' }, { v: 'color.b', l: 'Base color blue' }, { v: 'rough', l: 'Roughness' }, { v: 'metal', l: 'Metallic' }, { v: 'height', l: 'Height' }, { v: 'ao', l: 'Occlusion' }];
const OUT_OPTS = CHS.map((c) => ({ v: c, l: CH_LABEL[c] }));

export interface LDef { type: LType; label: string; cat: 'Material' | 'Generator' | 'Filter' | 'Paint'; desc: string; icon: string; params: PSpec[]; channels: boolean; defCh: Ch[] }
export const LTYPES: LDef[] = [
  { type: 'material', label: 'Material', cat: 'Material', icon: 'sphere', desc: 'A material: plain values, a Library material or a built-in procedural one', channels: true, defCh: [...CHS],
    params: [sel('src', 'Source', 'plain', [{ v: 'plain', l: 'Plain' }, { v: 'lib', l: 'Library material' }, { v: 'proc', l: 'Built-in procedural' }]),
      col('color', 'Base color', '#8a8a8a', { show: (p) => p.src === 'plain' }), num('rough', 'Roughness', 0.5, 0, 1, { show: (p) => p.src === 'plain' }), num('metal', 'Metallic', 0, 0, 1, { show: (p) => p.src === 'plain' }), num('height', 'Height', 0.5, 0, 1, { show: (p) => p.src === 'plain' }),
      int('rep', 'Tiling X', 1, 1, 16, { show: (p) => p.src !== 'plain', pairY: 'repY', title: 'How many times it repeats across the tile (whole numbers keep it seamless)' }),
      int('repY', 'Tiling Y', 1, 1, 16, { show: (p) => p.src !== 'plain' })] },
  { type: 'image', label: 'Image to material', cat: 'Material', icon: 'texture', desc: 'A material from a photo: its color with the lighting evened out, height and roughness worked out from it, made to tile', channels: true, defCh: [...CHS],
    params: [int('rep', 'Tiling X', 1, 1, 16, { pairY: 'repY', title: 'How many times the picture repeats across the tile' }), int('repY', 'Tiling Y', 1, 1, 16),
      { k: 'tile', label: 'Make it tile', kind: 'bool', def: true, title: 'Blend the picture’s edges into a copy moved by half a tile, so it repeats without seams' },
      num('seamW', 'Seam width', 0.18, 0.02, 0.5, { show: (p) => !!p.tile, title: 'How far in from the edges the blend reaches' }), num('seamIrr', 'Seam irregularity', 0.6, 0, 1, { show: (p) => !!p.tile }),
      num('delight', 'Even out lighting', 0.7, 0, 1, { group: 'Color', title: 'Takes out shadows and bright spots baked into the photo' }), num('dlRad', 'Lighting size', 0.12, 0.02, 0.4, { group: 'Color', title: 'How large the light changes are that get evened out' }),
      num('hStr', 'Height strength', 0.6, 0, 1, { group: 'Height' }), num('hDetail', 'Detail size', 0.01, 0.002, 0.08, { group: 'Height', title: 'Smaller: only fine detail; larger: bigger shapes too' }),
      num('hLarge', 'Large shapes', 0.3, 0, 1, { group: 'Height', title: 'How much the overall brightness counts as height (light: high)' }), { k: 'hInv', label: 'Dark is high', kind: 'bool', def: false, group: 'Height' },
      num('rLo', 'Roughness in dark parts', 0.85, 0, 1, { group: 'Roughness' }), num('rHi', 'Roughness in light parts', 0.55, 0, 1, { group: 'Roughness' }), num('metal', 'Metallic', 0, 0, 1, { group: 'Roughness' })] },
  { type: 'paint', label: 'Paint', cat: 'Paint', icon: 'brush', desc: 'Paint on the tile with a brush (on the tile view or on the preview shape); strokes cross the edges seamlessly', channels: true, defCh: ['color', 'rough', 'height'],
    params: [col('color', 'Base color', '#c03020'), num('rough', 'Roughness', 0.5, 0, 1), num('metal', 'Metallic', 0, 0, 1), num('height', 'Height', 0.7, 0, 1),
      num('bSize', 'Brush size', 0.03, 0.002, 0.3, { group: 'Brush', title: 'In tile widths' }), num('bHard', 'Hardness', 0.5, 0, 1, { group: 'Brush' }), num('bFlow', 'Flow', 1, 0.05, 1, { group: 'Brush' })] },
  { type: 'scatter', label: 'Scatter', cat: 'Generator', icon: 'particle', desc: 'Throw pictures or shapes over the tile (leaves, pebbles, rivets, decals), each a little different, optionally only in the low spots', channels: true, defCh: ['color', 'rough', 'height'],
    params: [sel('src', 'Scatter', 'shape', [{ v: 'shape', l: 'A shape' }, { v: 'pic', l: 'A picture from the Library' }]), sel('shape', 'Shape', 1, [{ v: 0, l: 'Disc / rivet' }, { v: 1, l: 'Leaf' }, { v: 2, l: 'Pebble' }], { show: (p) => p.src !== 'pic' }),
      int('count', 'Count across', 8, 1, 64, { title: 'Cells across the tile' }), int('per', 'Per cell', 2, 1, 4), num('size', 'Size', 0.9, 0.05, 3), num('sizeRnd', 'Size random', 0.4, 0, 1),
      num('rotRnd', 'Rotation random', 1, 0, 1), num('posRnd', 'Position random', 1, 0, 1), num('low', 'Only in low spots', 0, 0, 1, { title: 'Keeps them to the low parts of the material below (leaves in the gaps)' }),
      num('lumRnd', 'Brightness random', 0.3, 0, 1), seed(),
      col('tint', 'Color', '#6b8a2c', { group: 'Look', show: (p) => p.src !== 'pic', title: 'A picture keeps its own colors' }), num('rough', 'Roughness', 0.7, 0, 1, { group: 'Look' }), num('metal', 'Metallic', 0, 0, 1, { group: 'Look' }),
      num('hAmt', 'Height', 0.3, 0, 1, { group: 'Look', title: 'How much they stand up from the surface' }), num('hRnd', 'Height random', 0.3, 0, 1, { group: 'Look' })] },
  { type: 'fill', label: 'Fill', cat: 'Generator', icon: 'fill', desc: 'A texture generator written into the channels you choose', channels: true, defCh: ['color', 'rough', 'height'],
    params: [sel('patFrom', 'Pattern from', 'gen', [{ v: 'gen', l: 'A generator' }, { v: 'layer', l: 'Another layer' }], { title: 'Make the pattern here, or use one from a layer below (it is built once and shared)' }),
      { k: 'ref', label: 'Layer', kind: 'ref', def: null, show: (p) => p.patFrom === 'layer' },
      sel('use', 'Use the pattern as', 'values', [{ v: 'values', l: 'Values (from low to high)' }, { v: 'mask', l: 'A mask for the high values' }]),
      col('colA', 'Color low', '#1a1a1a', { group: 'Values' }), col('colB', 'Color high', '#d8d8d8', { group: 'Values' }),
      num('roughA', 'Roughness low', 0.7, 0, 1, { group: 'Values' }), num('roughB', 'Roughness high', 0.3, 0, 1, { group: 'Values' }),
      num('metalA', 'Metallic low', 0, 0, 1, { group: 'Values' }), num('metalB', 'Metallic high', 0, 0, 1, { group: 'Values' }),
      num('hA', 'Height low', 0, 0, 1, { group: 'Values' }), num('hB', 'Height high', 1, 0, 1, { group: 'Values' }),
      num('aoA', 'Occlusion low', 1, 0, 1, { group: 'Values' }), num('aoB', 'Occlusion high', 1, 0, 1, { group: 'Values' })] },
  { type: 'graph', label: 'Graph', cat: 'Material', icon: 'nodes', desc: 'A node graph (like Substance Designer): nodes with big pictures, joined by wires, into a Material output. Edit graph opens it', channels: true, defCh: [...CHS], params: [] },
  { type: 'instance', label: 'Instance Link', cat: 'Material', icon: 'link', desc: 'Another layer repeated: it follows every change to the original, with its own channels, blending and mask', channels: true, defCh: [...CHS],
    params: [{ k: 'of', label: 'Linked to', kind: 'ref', def: null, title: 'The layer it repeats (a layer below)' },
      sel('maskFrom', 'Mask', 'orig', [{ v: 'orig', l: 'The original’s mask' }, { v: 'own', l: 'Its own (below)' }], { title: 'Use exactly the original’s mask, or give the Instance Link a mask of its own' })] },
  { type: 'transform', label: 'Transform', cat: 'Filter', icon: 'move', desc: 'Move, turn, scale and skew everything below', channels: true, defCh: [...CHS],
    params: [num('ox', 'Offset X', 0, -1, 1), num('oy', 'Offset Y', 0, -1, 1), { k: 'rot', label: 'Rotation', kind: 'angle', def: 0, min: -180, max: 180, step: 0.1, title: 'Quarter turns keep the tile seamless' },
      num('sx', 'Scale X', 1, 0.25, 16, { title: 'Whole numbers keep the tile seamless' }), num('sy', 'Scale Y', 1, 0.25, 16), num('kx', 'Skew horizontal', 0, -2, 2), num('ky', 'Skew vertical', 0, -2, 2)] },
  { type: 'chswitch', label: 'Channel switch', cat: 'Filter', icon: 'swap', desc: 'Copy one channel into another (base color into height, height into roughness…)', channels: false, defCh: [],
    params: [sel('inCh', 'Input channel', 'color', CH_OPTS), sel('outCh', 'Output channel', 'height', OUT_OPTS), num('lo', 'Input black', 0, 0, 1), num('hi', 'Input white', 1, 0, 1), { k: 'inv', label: 'Invert', kind: 'bool', def: false }] },
  { type: 'colorize', label: 'Colorize', cat: 'Filter', icon: 'palette', desc: 'Color the material from a channel through a gradient', channels: false, defCh: [],
    params: [sel('srcCh', 'From channel', 'height', CH_OPTS), { k: 'stops', label: 'Gradient', kind: 'stops', def: [[0, '#101010'], [1, '#e8e8e8']] }] },
  { type: 'levels', label: 'Levels', cat: 'Filter', icon: 'levels', desc: 'Black and white points of one channel', channels: false, defCh: [],
    params: [sel('chan', 'Channel', 'height', OUT_OPTS), num('lo', 'Input black', 0, 0, 1), num('hi', 'Input white', 1, 0, 1), num('gamma', 'Gamma', 1, 0.1, 5), num('outLo', 'Output black', 0, 0, 1), num('outHi', 'Output white', 1, 0, 1), { k: 'inv', label: 'Invert', kind: 'bool', def: false }] },
  { type: 'hsl', label: 'Hue / saturation', cat: 'Filter', icon: 'palette', desc: 'Shift the base color', channels: false, defCh: [],
    params: [num('hue', 'Hue', 0, -0.5, 0.5), num('sat', 'Saturation', 0, -1, 1), num('val', 'Brightness', 0, -1, 1)] },
  { type: 'variation', label: 'Color variation', cat: 'Filter', icon: 'noise', desc: 'Uneven color and roughness, from a noise', channels: false, defCh: [],
    params: [int('scale', 'Scale', 4, 1, 64), num('hue', 'Hue', 0.03, 0, 0.5), num('sat', 'Saturation', 0.2, 0, 1), num('val', 'Brightness', 0.3, 0, 1), num('rough', 'Roughness variation', 0.2, 0, 1), seed()] },
  { type: 'blur', label: 'Blur', cat: 'Filter', icon: 'blur', desc: 'Soften the channels you choose', channels: true, defCh: ['height'], params: [num('radius', 'Radius', 0.005, 0, 0.05)] },
  { type: 'warp', label: 'Warp', cat: 'Filter', icon: 'warp', desc: 'Bend everything below with a noise or with another layer', channels: true, defCh: [...CHS],
    params: [sel('drv', 'Bend by', 0, [{ v: 0, l: 'A noise' }, { v: 1, l: 'Another layer' }], { title: 'What drives the bending: its own noise, or something from a layer below' }),
      { k: 'ref', label: 'Layer', kind: 'ref', def: null, show: (p) => p.drv === 1 },
      int('scale', 'Noise scale', 6, 1, 64, { show: (p) => p.drv !== 1 }), num('amount', 'Amount', 0.03, 0, 0.3), int('seed', 'Random seed', 0, 0, 999, { show: (p) => p.drv !== 1, title: 'Another random variation' })] },
  // the shared filters (gl/tilefx, also in Texture Painting); distances are fractions of the tile
  { type: 'slopeblur', label: 'Slope blur', cat: 'Filter', icon: 'filter', desc: 'Smear the channels downhill along a slope: eroded edges, melted or dripping looks', channels: true, defCh: [...CHS],
    params: [sel('from', 'Slope from', 0, [{ v: 0, l: 'The height' }, { v: 1, l: 'Each channel itself' }, { v: 2, l: 'A noise' }, { v: 3, l: 'Another layer' }]),
      { k: 'ref', label: 'Layer', kind: 'ref', def: null, show: (p) => p.from === 3 }, num('dist', 'Distance', 0.02, 0.001, 0.2, { title: 'How far it smears' }),
      sel('mode', 'Mode', 0, [{ v: 0, l: 'Blur' }, { v: 1, l: 'Darkest (erode)' }, { v: 2, l: 'Lightest (grow)' }]), int('samples', 'Quality', 16, 2, 48, { title: 'Steps along the way: more is smoother and slower' }),
      int('scale', 'Noise scale', 4, 1, 32, { show: (p) => p.from === 2 }), int('seed', 'Seed', 0, 0, 999, { show: (p) => p.from === 2 })] },
  { type: 'pertile', label: 'Per-tile variation', cat: 'Filter', icon: 'gen', desc: 'Find every separate tile, plank or stone and give each its own brightness, color or tilt (like Substance’s Flood fill)', channels: true, defCh: ['color', 'height'],
    params: [sel('shapes', 'Shapes from', 0, [{ v: 0, l: 'The height' }, { v: 1, l: 'Each channel itself' }]), num('level', 'Shapes above', 0.5, 0.01, 0.99, { title: 'What counts as inside a shape (lighter than this)' }),
      sel('mode', 'Output', 0, [{ v: 0, l: 'Vary each shape' }, { v: 1, l: 'Random gray per shape' }, { v: 2, l: 'Random gradient per shape' }]),
      num('bright', 'Brightness variation', 0.15, 0, 1, { show: (p) => !p.mode }), num('grad', 'Tilt variation', 0, 0, 1, { show: (p) => !p.mode, title: 'Each shape gets a slope in a random direction (tilted tiles in the height)' }),
      num('hue', 'Hue variation', 0.04, 0, 1, { show: (p) => !p.mode, title: 'Base color only' }), seed()] },
  { type: 'grow', label: 'Grow / shrink', cat: 'Filter', icon: 'filter', desc: 'Make the light shapes thicker or thinner, or turn them into outlines', channels: true, defCh: ['height'],
    params: [num('amount', 'Grow (− shrinks)', 0.01, -0.1, 0.1), { k: 'outline', label: 'Outline instead', kind: 'bool', def: false }, num('width', 'Line width', 0.004, 0.0005, 0.05, { show: (p) => !!p.outline }),
      num('soft', 'Edge softness', 0.001, 0.0005, 0.02), num('level', 'Shapes above', 0.5, 0.01, 0.99)] },
  { type: 'bevel', label: 'Bevel', cat: 'Filter', icon: 'filter', desc: 'Round or chamfer the edges of the raised shapes in the height', channels: true, defCh: ['height'],
    params: [num('dist', 'Width', 0.02, 0.001, 0.2, { title: 'How far in from the edge the slope runs' }), num('round', 'Roundness', 0.6, 0, 1, { title: '0: a straight chamfer, 1: rounded' }),
      num('level', 'Shapes above', 0.5, 0.01, 0.99, { title: 'What counts as a raised shape (higher than this); the slope runs down to the height around it' })] },
  { type: 'mirror', label: 'Mirror', cat: 'Filter', icon: 'filter', desc: 'Mirror one half onto the other, four ways, or as a kaleidoscope', channels: true, defCh: [...CHS],
    params: [sel('mode', 'Mirror', 0, [{ v: 0, l: 'Left onto right' }, { v: 1, l: 'Top onto bottom' }, { v: 2, l: 'Four ways' }, { v: 3, l: 'Kaleidoscope' }]),
      { k: 'flip', label: 'Keep the other half', kind: 'bool', def: false, show: (p) => p.mode !== 3 }, int('seg', 'Segments', 6, 2, 24, { show: (p) => p.mode === 3 }), { k: 'seam', label: 'Seamless', kind: 'bool', def: true, show: (p) => p.mode === 3, title: 'Make the kaleidoscope repeat without a seam at the tile’s edges: an odd number of segments goes up to the next even one, and the rotation turns the picture inside' }, { k: 'rot', label: 'Rotation', kind: 'angle', def: 0, min: -180, max: 180, step: 0.5, show: (p) => p.mode === 3 }] },
];
export const LTYPE = new Map(LTYPES.map((x) => [x.type, x]));
export const noMask = (): MaskDef => ({ type: 'none', lo: 0, hi: 1, invert: false, breakup: 0, bscale: 6, bseed: 0 });
let uidN = 1;
export function newLayer(type: LType, over: Partial<MLayer> = {}): MLayer {
  const d = LTYPE.get(type)!;
  const ch = Object.fromEntries(CHS.map((c) => [c, d.defCh.includes(c)])) as Record<Ch, boolean>;
  const L: MLayer = { uid: Date.now() % 1e9 + uidN++, type, name: d.label, on: true, opacity: 1, blend: 0, ch, p: defaultsOf(d.params), mask: noMask(), ...over };
  if (type === 'fill' && !L.p.gen) L.p.gen = { id: 'tile', p: genDefaults('tile') };
  return L;
}
export function newDoc(name = 'New material'): MatDoc {
  return { v: 1, kind: 'material-stack', name, size: 2048, seed: 0, relief: 1, aoStr: 1, layers: [newLayer('material', { name: 'Base material' })] };
}

// ---------------------------------------------------------------- compile
type St = Record<Ch, number> & { nrm?: number; /** emission and opacity: only Graph layers make them */ emis?: number; opac?: number };
let libIndexRef: () => any = () => null;
/** Where Library materials come from (set by io/library, which imports this file). */
export function setLibraryLookup(f: () => any) { libIndexRef = f; }
const findLib = (id: string) => libIndexRef()?.materials?.find((m: any) => m.id === id) || null;

/** The image urls a stack needs (Library materials), so they can be loaded before it builds. */
export function stackUrls(doc: MatDoc): string[] {
  const out: string[] = [];
  // hidden layers count when a layer that shows uses them
  const used = new Set(doc.layers.filter((L) => L.on).map((L) => L.uid));
  for (let k = 0; k < doc.layers.length; k++) for (const L of doc.layers) if (used.has(L.uid)) for (const r of layerRefs(L)) used.add(r.uid);
  for (const L of doc.layers) if (used.has(L.uid) && (L.type === 'image' || L.type === 'scatter') && L.p.picUrl) out.push(L.p.picUrl);
  // pictures in a graph, and in the sub-graphs inside it
  const walk = (gd: any) => { for (const n of gd?.nodes || []) { if (n.type === 'image' && n.p.picUrl) out.push(n.p.picUrl); if (n.type === 'sub') walk(n.p.graph); } };
  for (const L of doc.layers) if (used.has(L.uid) && L.type === 'graph') walk(L.p.graph);
  for (const L of doc.layers) if (used.has(L.uid) && L.type === 'material' && L.p.src === 'lib' && L.p.libId) {
    const m = findLib(L.p.libId); if (!m) continue;
    for (const rel of Object.values(m.maps || {})) out.push(api.libUrl(rel as string));
  }
  return out;
}
const chSel = (key: string) => (key.endsWith('.r') ? 0 : key.endsWith('.g') ? 1 : key.endsWith('.b') ? 2 : 4);
function readCh(g: Graph, s: St, key: string): number {
  const base = key.split('.')[0] as Ch; return g.levels(s[base], 0, 1, { ch: base === 'color' ? chSel(key) : 0 });
}
// ---------------------------------------------------------------- references between layers
// While the stack builds, every layer leaves a record: the material right after it, its mask, and (made only when
// something asks for them, since every node in the graph is built) its shape and pattern. Layers above use those
// nodes as they are, so a pattern used five times is built once. Hidden layers leave a record too, so a hidden
// layer can be a source that only feeds others.
type Lazy = () => number | undefined;
function lazy(f: () => number | undefined): Lazy { let done = false, v: number | undefined; return () => { if (!done) { done = true; v = f(); } return v; }; }
/** What a material, image, paint, scatter or fill layer writes (before blending), so an instance can write it again. */
interface Src { vals: Partial<Record<Ch, Lazy>>; cov?: Lazy; empty?: boolean; pattern?: Lazy; hAdd?: { v: Lazy; amt: number }; nrm?: Lazy; emis?: Lazy; opac?: Lazy }
interface Rec { i: number; L: MLayer; base: MLayer; src: Src | null; mask: Lazy; after: St; shape: Lazy; pattern: Lazy }
type Recs = Map<number, Rec>;
/** The node a reference points at (undefined: that layer is not below, or is gone). */
function refNode(g: Graph, ref: LayerRef | null | undefined, R: Recs, lim: number): number | undefined {
  if (!ref) return undefined; const r = R.get(ref.uid); if (!r || r.i >= lim) return undefined;
  if (ref.out === 'shape') return r.shape();
  if (ref.out === 'pattern') return r.pattern();
  const c = (CHS.includes(ref.out as Ch) ? ref.out : 'height') as Ch;
  return c === 'color' ? g.levels(r.after.color, 0, 1, { ch: 4 }) : r.after[c];
}
/** The layers a stack's references point at, by uid (for "Used by" and the missing-link warnings). */
export function layerRefs(L: MLayer): LayerRef[] {
  const out: LayerRef[] = [];
  if (L.mask?.type === 'layer' && L.mask.ref) out.push(L.mask.ref);
  if (L.type === 'instance' && L.p.of) out.push({ uid: L.p.of.uid ?? L.p.of, out: 'shape' });
  if (L.type === 'fill' && L.p.patFrom === 'layer' && L.p.ref) out.push(L.p.ref);
  if (L.type === 'warp' && L.p.drv === 1 && L.p.ref) out.push(L.p.ref);
  if (L.type === 'slopeblur' && L.p.from === 3 && L.p.ref) out.push(L.p.ref);
  return out;
}
/** A layer's references that point at nothing below it (deleted, or moved above it). */
export function brokenRefs(doc: MatDoc, L: MLayer): LayerRef[] {
  const i = doc.layers.indexOf(L); const below = new Set(doc.layers.slice(0, Math.max(0, i)).map((x) => x.uid));
  return layerRefs(L).filter((r) => !below.has(r.uid));
}
/** The layers that use `uid`. */
export function usersOf(doc: MatDoc, uid: number): MLayer[] { return doc.layers.filter((L) => layerRefs(L).some((r) => r.uid === uid)); }
/** The layer an instance repeats, following instances of instances. */
export function instanceBase(doc: MatDoc, L: MLayer): MLayer | null {
  let x: MLayer | undefined = L; const seen = new Set<number>();
  while (x && x.type === 'instance') { if (seen.has(x.uid)) return null; seen.add(x.uid); const id = x.p.of?.uid ?? x.p.of; x = doc.layers.find((y) => y.uid === id); }
  return x || null;
}
function maskOf(g: Graph, L: MLayer, s: St, R: Recs, lim: number): number | undefined {
  const m = L.mask; if (!m || m.type === 'none') return undefined;
  let src: number | undefined;
  if (m.type === 'gen') src = buildGen(g, m.gen || { id: 'clouds', p: {} });
  else if (m.type === 'height') src = s.height;
  else if (m.type === 'edges') src = g.levels(g.curvature(s.height, 0.004, 1.5), 0.5, 1);
  else if (m.type === 'cavity') src = g.levels(g.curvature(s.height, 0.004, 1.5), 0, 0.5, { invert: true });
  else if (m.type === 'layer') { src = refNode(g, m.ref, R, lim); if (src == null) return undefined; }
  else src = readCh(g, s, m.ch || 'height');
  if (m.breakup > 0) src = g.blend(src!, g.noise(m.bscale || 6, 6, 0.55, m.bseed || 0), 6, m.breakup);
  return g.levels(src!, m.lo ?? 0, m.hi ?? 1, { invert: !!m.invert });
}
/** One material from a layer's source (constant, Library pictures or a built-in procedural material). */
export function sourceOf(g: Graph, L: MLayer): Partial<St> & { nrm?: number } {
  const p = L.p; const rep: [number, number] = [p.rep || 1, p.repY ?? (p.rep || 1)];
  if (p.src === 'proc' && p.procId) {
    const def = PROC_DEFS.find((d) => d.id === p.procId);
    if (def) {
      const o = def.build({ ...procDefaults(def), ...(p.procParams || {}) }, g);
      const t = (i: number | undefined) => (i == null ? undefined : rep[0] > 1 || rep[1] > 1 ? g.xform(i, { sx: rep[0], sy: rep[1] }) : i);
      return { color: t(o.color), rough: t(o.rough), metal: t(o.metal), height: t(o.height), ao: t(o.ao) };
    }
  }
  if (p.src === 'lib' && p.libId) {
    const m = findLib(p.libId);
    if (m) {
      const tex = (k: string) => (m.maps?.[k] ? getTex(api.libUrl(m.maps[k])) : null);
      const out: Partial<St> & { nrm?: number } = {};
      if (m.maps.color) out.color = g.image(tex('color'), rep);
      if (m.maps.rough) out.rough = g.image(tex('rough'), rep, 1, 0); else if (m.maps.gloss) out.rough = g.invert(g.image(tex('gloss'), rep, 1, 0)); else if (m.maps.arm) out.rough = g.image(tex('arm'), rep, 1, 1);
      if (m.maps.metal) out.metal = g.image(tex('metal'), rep, 1, 0); else if (m.maps.arm) out.metal = g.image(tex('arm'), rep, 1, 2);
      if (m.maps.height) out.height = g.image(tex('height'), rep, 1, 0);
      if (m.maps.ao) out.ao = g.image(tex('ao'), rep, 1, 0); else if (m.maps.arm) out.ao = g.image(tex('arm'), rep, 1, 0);
      if (m.maps.normal) out.nrm = g.image(tex('normal'), rep, m.normalFormat === 'dx' ? 2 : 0);
      return out;
    }
  }
  return { color: g.constant(p.color || '#8a8a8a'), rough: g.constant(+(p.rough ?? 0.5)), metal: g.constant(+(p.metal ?? 0)), height: g.constant(+(p.height ?? 0.5)) };
}
/** Compiles a Graph layer's node graph (set by proc/graph.ts, which needs this module first). */
export const graphHook: { compile?: (doc: any, g: Graph) => { out: Partial<Record<Ch | 'normal' | 'emis' | 'opacity', number>> }; specs?: (type: string) => PSpec[] | undefined; title?: (n: any) => string } = {};
/** What a source layer writes, made only when asked for (null: a filter, which works on the material under it). */
function srcOf(g: Graph, L: MLayer, s: St, R: Recs, lim: number): Src | null {
  const p = L.p;
  switch (L.type) {
    case 'material': {
      let o: (Partial<St> & { nrm?: number }) | null = null; const get = () => (o ??= sourceOf(g, L));
      const vals: Src['vals'] = {}; for (const c of CHS) vals[c] = () => get()[c];
      return { vals, nrm: () => get().nrm, pattern: lazy(() => { const x = get(); return x.height ?? (x.color != null ? g.levels(x.color, 0, 1, { ch: 4 }) : undefined); }) };
    }
    case 'image': {
      let o: { src: Partial<St>; lum: number } | null = null;
      const get = () => {
        if (o) return o;
        const url = p.picUrl ? p.picUrl : null; const tex = url ? getTex(url) : null;
        let img = g.image(tex, [p.rep || 1, p.repY ?? (p.rep || 1)]);
        if (p.tile) img = g.seam(img, p.seamW ?? 0.18, p.seamIrr ?? 0.6);
        const lum = g.levels(img, 0, 1, { ch: 4 });
        const col = (p.delight ?? 0) > 0 ? g.delight(img, g.blur(lum, p.dlRad ?? 0.12), p.delight) : img;
        const lumD = (p.delight ?? 0) > 0 ? g.levels(col, 0, 1, { ch: 4 }) : lum;
        let hgt = g.hipass(lumD, g.blur(lumD, p.hDetail ?? 0.01), 1.5 + 4 * (p.hStr ?? 0.6));
        if ((p.hLarge ?? 0) > 0) hgt = g.blend(hgt, lumD, 6, p.hLarge);
        if (p.hInv) hgt = g.invert(hgt);
        hgt = g.mix(g.constant(0.5), hgt, g.constant(Math.min(1, (p.hStr ?? 0.6) * 1.5)));
        const rough = g.mix(g.constant(+(p.rLo ?? 0.85)), g.constant(+(p.rHi ?? 0.55)), lumD);
        return (o = { src: { color: col, rough, metal: g.constant(+(p.metal ?? 0)), height: hgt }, lum: lumD });
      };
      const vals: Src['vals'] = {}; for (const c of CHS) vals[c] = () => get().src[c];
      return { vals, pattern: () => get().lum };
    }
    case 'paint': {
      const strokes = (p.strokes || []) as TileStroke[];
      if (!strokes.length) return { vals: {}, empty: true };
      const cov = lazy(() => g.custom((rt) => drawStrokes(strokes, rt)));
      const val: Record<Ch, any> = { color: p.color, rough: p.rough, metal: p.metal, height: p.height, ao: 1 };
      const vals: Src['vals'] = {}; for (const c of CHS) vals[c] = lazy(() => g.constant(c === 'color' ? val.color : +val[c]));
      return { vals, cov, pattern: cov };
    }
    case 'scatter': {
      const tex = p.src === 'pic' && p.picUrl ? getTex(p.picUrl) : null;
      const o = { tex, below: (p.low ?? 0) > 0 ? s.height : undefined, count: p.count, per: p.per, size: p.size, sizeRnd: p.sizeRnd, rotRnd: p.rotRnd, posRnd: p.posRnd, low: p.low, shape: p.shape, lumRnd: p.lumRnd, hRnd: p.hRnd, seed: p.seed };
      const a = lazy(() => g.scatter(o, 0)); const cov = lazy(() => g.levels(a()!, 0, 1, { ch: 0 })); const hgt = lazy(() => g.levels(a()!, 0, 1, { ch: 1 }));
      const vals: Src['vals'] = {
        color: lazy(() => (tex ? g.scatter(o, 1) : g.blend(g.constant(p.tint || '#6b8a2c'), g.scatter({ ...o, tex: null }, 1), 1, 1))),
        rough: lazy(() => g.constant(+(p.rough ?? 0.7))), metal: lazy(() => g.constant(+(p.metal ?? 0))), ao: lazy(() => g.constant(1)),
      };
      // they stand up from whatever is under them
      return { vals, cov, pattern: cov, hAdd: { v: hgt, amt: p.hAmt ?? 0.3 } };
    }
    case 'graph': {
      let o: Partial<Record<Ch | 'normal' | 'emis' | 'opacity', number>> | null = null; const get = () => (o ??= p.graph && graphHook.compile ? graphHook.compile(p.graph, g).out : {});
      const vals: Src['vals'] = {}; for (const c of CHS) vals[c] = () => get()[c];
      return { vals, nrm: () => get().normal, emis: () => get().emis, opac: () => get().opacity, pattern: lazy(() => { const x = get(); return x.height ?? (x.color != null ? g.levels(x.color, 0, 1, { ch: 4 }) : undefined); }) };
    }
    case 'fill': {
      const v = lazy(() => (p.patFrom === 'layer' ? refNode(g, p.ref, R, lim) ?? g.constant(0) : buildGen(g, p.gen || { id: 'tile', p: {} })));
      const lo: Record<Ch, any> = { color: p.colA, rough: p.roughA, metal: p.metalA, height: p.hA, ao: p.aoA };
      const hi: Record<Ch, any> = { color: p.colB, rough: p.roughB, metal: p.metalB, height: p.hB, ao: p.aoB };
      const vals: Src['vals'] = {};
      if (p.use === 'mask') { for (const c of CHS) vals[c] = lazy(() => g.constant(hi[c])); return { vals, cov: v, pattern: v }; }
      for (const c of CHS) vals[c] = lazy(() => (c === 'color' ? g.gradmap(v()!, [[0, lo.color], [1, hi.color]]) : g.mix(g.constant(+lo[c]), g.constant(+hi[c]), v()!)));
      return { vals, pattern: v };
    }
  }
  return null;
}
/** Write a source into the material: `how` gives the channels, blending and opacity (the layer, or an instance). */
function writeSrc(g: Graph, src: Src, how: MLayer, mask: number | undefined, s: St) {
  if (src.empty) return;
  const op = how.opacity ?? 1;
  const c0 = src.cov?.(); const m = c0 == null ? mask : mask == null ? c0 : g.blend(mask, c0, 1, 1);
  for (const c of CHS) {
    if (!how.ch[c]) continue;
    if (c === 'height' && src.hAdd) { const h = src.hAdd.v(); if (h != null) s.height = g.blend(s.height, h, 2, src.hAdd.amt * op, m); continue; }
    const v = src.vals[c]?.(); if (v != null) s[c] = g.blend(s[c], v, how.blend || 0, op, m);
  }
  const n = src.nrm?.();
  if (n != null) s.nrm = s.nrm == null ? (m == null && op >= 1 ? n : g.blend(g.constant('#8080ff'), n, 0, op, m)) : g.blend(s.nrm, n, 0, op, m);
  const e = src.emis?.(); if (e != null) s.emis = g.blend(s.emis ?? g.constant('#000000'), e, 0, op, m);
  const a = src.opac?.(); if (a != null) s.opac = g.blend(s.opac ?? g.constant(1), a, 0, op, m);
}
/** A filter: works on the material under it. */
function applyFilter(g: Graph, L: MLayer, s: St, mask: number | undefined, R: Recs, lim: number) {
  const p = L.p; const op = L.opacity ?? 1;
  const put = (c: Ch, v: number | undefined, m = mask) => { if (v == null) return; s[c] = g.blend(s[c], v, L.blend || 0, op, m); };
  switch (L.type) {
    case 'transform': {
      const o = { ox: p.ox, oy: p.oy, rot: p.rot, sx: p.sx, sy: p.sy, kx: p.kx, ky: p.ky };
      for (const c of CHS) if (L.ch[c]) put(c, g.xform(s[c], o));
      if (s.nrm != null && L.ch.height) s.nrm = g.xform(s.nrm, o);
      if (s.emis != null) s.emis = g.xform(s.emis, o); if (s.opac != null) s.opac = g.xform(s.opac, o);
      break;
    }
    case 'chswitch': {
      let v = g.levels(readCh(g, s, p.inCh || 'color'), p.lo ?? 0, p.hi ?? 1, { invert: !!p.inv });
      put((p.outCh || 'height') as Ch, v); break;
    }
    case 'colorize': {
      const v = readCh(g, s, p.srcCh || 'height');
      put('color', g.gradmap(v, (p.stops || [[0, '#000000'], [1, '#ffffff']]).slice().sort((a: any, b: any) => a[0] - b[0]), p.stopsSmooth || 0)); break;
    }
    case 'levels': {
      const c = (p.chan || 'height') as Ch; let v = g.levels(s[c], p.lo ?? 0, p.hi ?? 1, { gamma: p.gamma ?? 1, invert: !!p.inv, ch: c === 'color' ? 4 : 0 });
      if ((p.outLo ?? 0) !== 0 || (p.outHi ?? 1) !== 1) v = g.mix(g.constant(+p.outLo || 0), g.constant(p.outHi ?? 1), v);
      if (c === 'color') v = g.blend(s.color, v, 1, 1);   // brightness levels on color: as a multiply of the shades
      put(c, v); break;
    }
    case 'hsl': put('color', g.vary(s.color, g.constant(1), p.hue * 2, p.sat, p.val)); break;
    case 'variation': {
      const n = g.noise(p.scale || 4, 6, 0.55, p.seed || 0);
      put('color', g.vary(s.color, n, p.hue, p.sat, p.val));
      if (p.rough > 0) put('rough', g.blend(s.rough, n, 6, p.rough));
      break;
    }
    case 'blur': for (const c of CHS) if (L.ch[c]) put(c, g.blur(s[c], p.radius || 0.005)); break;
    case 'slopeblur': {
      if (p.from === 3) { const by = refNode(g, p.ref, R, lim); for (const c of CHS) if (L.ch[c]) put(c, g.tilefx('slopeblur', s[c], { ...p, from: 0 }, { slope: by })); break; }
      const hs = p.from === 0 ? s.height : undefined; for (const c of CHS) if (L.ch[c]) put(c, g.tilefx('slopeblur', s[c], { ...p, from: p.from === 2 ? 1 : 0 }, { slope: c === 'height' ? undefined : hs })); break;
    }
    case 'pertile': { const hs = p.shapes === 0 ? s.height : undefined; for (const c of CHS) if (L.ch[c]) put(c, g.tilefx('pertile', s[c], p, { shapes: c === 'height' ? undefined : hs, color: c === 'color' })); break; }
    case 'grow': for (const c of CHS) if (L.ch[c]) put(c, g.tilefx('grow', s[c], p)); break;
    case 'bevel': for (const c of CHS) if (L.ch[c]) put(c, g.tilefx('bevelsdf', s[c], p)); break;
    case 'mirror': for (const c of CHS) if (L.ch[c]) put(c, g.tilefx('mirror', s[c], p)); break;
    case 'warp': { const n = (p.drv === 1 ? refNode(g, p.ref, R, lim) : undefined) ?? g.noise(p.scale || 6, 4, 0.5, p.seed || 0); for (const c of CHS) if (L.ch[c]) put(c, g.warp(s[c], n, p.amount || 0.03)); if (s.nrm != null) s.nrm = g.warp(s.nrm, n, p.amount || 0.03); if (s.emis != null) s.emis = g.warp(s.emis, n, p.amount || 0.03); if (s.opac != null) s.opac = g.warp(s.opac, n, p.amount || 0.03); break; }
  }
}
/** Build a stack into the graph. `upTo` stops after that layer (solo), `skip` leaves one out (compare), `maskOf`
 *  shows where that layer shows (its mask with its own coverage: strokes, scattered shapes, a fill used as a mask)
 *  as the base color (mask view). */
export function buildStack(doc: MatDoc, g: Graph, o: { upTo?: number; skip?: number; maskOf?: number } = {}): ProcOut {
  const s: St = { color: g.constant('#808080'), rough: g.constant(0.5), metal: g.constant(0), height: g.constant(0.5), ao: g.constant(1) };
  const R: Recs = new Map();
  const t0 = (L: MLayer, i: number) => { const r = R.get(L.p.of?.uid ?? L.p.of); return !!r && r.i < i; };
  let shown: number | null = null;
  doc.layers.forEach((L, i) => {
    if (i > (o.upTo ?? Infinity)) return;
    const below: St = { ...s };
    let base = L, src: Src | null, mask: Lazy;
    if (L.type === 'instance') {
      const tr = R.get(L.p.of?.uid ?? L.p.of); const t = tr && tr.i < i ? tr : undefined;
      if (!t) { src = null; base = L; mask = () => undefined; }
      else { base = t.base; src = t.src; mask = L.p.maskFrom === 'own' ? lazy(() => maskOf(g, L, below, R, i)) : t.mask; }
    } else { src = srcOf(g, L, below, R, i); mask = lazy(() => maskOf(g, L, below, R, i)); }
    const live = L.on && i !== o.skip && !(L.type === 'instance' && !t0(L, i));
    if (live) {
      if (src) writeSrc(g, src, L, mask(), s);
      else if (base.type !== 'instance') applyFilter(g, L === base ? L : { ...base, uid: L.uid, on: true, ch: L.ch, blend: L.blend, opacity: L.opacity }, s, mask(), R, i);
    }
    const shape = lazy(() => {
      if (src?.empty) return g.constant(0);
      const m = mask(); const c = src?.cov?.();
      return c == null ? m ?? g.constant(1) : m == null ? c : g.blend(m, c, 1, 1);
    });
    R.set(L.uid, { i, L, base, src, mask, after: { ...s }, shape, pattern: lazy(() => src?.pattern?.() ?? shape()) });
    if (i === o.maskOf) shown = shape()!;
  });
  if (shown != null) { const v = shown; return { color: v, rough: g.constant(1), metal: g.constant(0), height: g.constant(0.5), normal: g.constant('#8080ff'), ao: g.constant(1), relief: 0 }; }
  let normal = g.normal(s.height, doc.relief ?? 1);
  if (s.nrm != null) normal = g.nblend(s.nrm, normal);
  const ao = g.blend(g.ao(s.height, 0.012, doc.aoStr ?? 1), s.ao, 1, 1);
  return { color: s.color, rough: s.rough, metal: s.metal, height: s.height, normal, ao, relief: doc.relief ?? 1, emissive: s.emis, opacity: s.opac };
}

// ---------------------------------------------------------------- as a procedural material (fill layers, projects)
function hash(s: string) { let a = 0x811c9dc5, b = 0x9e3779b1; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 13); } return (a >>> 0).toString(36) + (b >>> 0).toString(36); }
export const stackId = (d: MatDoc) => 'stack:' + hash(JSON.stringify([d.seed, d.relief, d.aoStr, d.layers.map((L) => [L.type, L.on, L.opacity, L.blend, L.ch, L.p, L.mask]), d.exposed || 0]));
/** The object, spec and owner name an exposed setting points at (null when its layer, node or generator setting is gone). */
export function resolveExposed(d: MatDoc, x: Exposed): { obj: Record<string, any>; spec: PSpec; owner: string } | null {
  const L = d.layers.find((l) => l.uid === x.uid); if (!L) return null;
  let obj: Record<string, any>, specs: PSpec[], owner: string;
  if (x.node != null) {
    const n = (L.p.graph as { nodes: any[] } | undefined)?.nodes.find((q) => q.id === x.node); const ns = n && graphHook.specs?.(n.type); if (!n || !ns) return null;
    owner = graphHook.title ? graphHook.title(n) : n.type;
    if (x.gen) { if (!n.p.gen) return null; obj = n.p.gen.p; specs = (GEN_BY.get(n.p.gen.id) || GENS[0]).params; } else { obj = n.p; specs = ns; }
  } else {
    owner = L.name;
    if (x.gen) { if (!L.p.gen) return null; obj = L.p.gen.p; specs = (GEN_BY.get(L.p.gen.id) || GENS[0]).params; } else { obj = L.p; specs = LTYPE.get(L.type)?.params || []; }
  }
  const spec = specs.find((q) => q.k === x.k && q.kind !== 'stops' && q.kind !== 'ref'); return spec ? { obj, spec, owner } : null;
}
/** What an exposed setting is called: the name it was given, or the setting's own. */
export const exposedLabel = (x: Exposed, spec: PSpec) => (x.name && x.name.trim()) || spec.label;
/** The maps beyond the usual six that a material makes: emission and opacity, from Graph layers whose output gives them. */
export function extraMaps(d: MatDoc): ('emissive' | 'opacity')[] {
  const out = new Set<'emissive' | 'opacity'>();
  for (const L of d.layers) {
    if (L.type !== 'graph' || !L.on) continue; const gd = L.p.graph as { nodes: any[]; links: any[] } | undefined; const o = gd?.nodes.find((n) => n.type === 'output'); if (!o) continue;
    for (const [k, m] of [['emis', 'emissive'], ['opacity', 'opacity']] as const) if (o.p?.['on_' + k] !== false && (gd!.links.some((l) => l.to === o.id && l.in === k) || o.p?.['un_' + k] === 'value')) out.add(m);
  }
  return [...out];
}
export function stackDef(doc: MatDoc): ProcDef & { stack: MatDoc; ready: () => boolean } {
  const id = stackId(doc); const have = EXTRA_DEFS.get(id) as any; if (have) return have;
  const d = JSON.parse(JSON.stringify(doc)) as MatDoc;
  // the exposed settings are the material's parameters (x0, x1…), next to the seed: Texture Painting shows them as controls
  const xs: { id: string; x: Exposed }[] = []; const params: ProcDef['params'] = [{ id: 'seed', label: 'Random seed', type: 'int' as const, def: d.seed ?? 0, min: 0, max: 999 }];
  (d.exposed || []).forEach((x, i) => {
    const r = resolveExposed(d, x); if (!r) return; const sp = r.spec; const pid = x.id || 'x' + i; xs.push({ id: pid, x });
    const base = { id: pid, label: exposedLabel(x, sp), def: r.obj[sp.k] ?? sp.def, title: x.desc || sp.title, group: (x.group && x.group.trim()) || r.owner };
    if (sp.kind === 'color') params.push({ ...base, type: 'color' });
    else if (sp.kind === 'bool') params.push({ ...base, type: 'bool' });
    else if (sp.kind === 'select' || sp.kind === 'seg') params.push({ ...base, type: 'select', opts: sp.opts || [] });
    else if (sp.kind === 'int') params.push({ ...base, type: 'int', min: x.min ?? sp.min ?? 0, max: x.max ?? sp.max ?? 100, step: 1 });
    else params.push({ ...base, type: 'num', min: x.min ?? sp.min ?? 0, max: x.max ?? sp.max ?? (sp.kind === 'angle' ? 360 : 1), step: x.step ?? sp.step });
  });
  const def = {
    extra: extraMaps(d),
    id, name: d.name || 'Material', group: d.graph ? 'Material Graph' : 'Material Lab', desc: d.desc || (d.graph ? 'Made in the Material Graph Editor' : 'Made in Material Lab'), stack: d, params,
    build: (p: Record<string, any>, g: Graph) => {
      let dd: MatDoc = { ...d, seed: p.seed ?? d.seed };
      if (xs.some((q) => p[q.id] !== undefined)) { dd = JSON.parse(JSON.stringify(dd)); for (const q of xs) { if (p[q.id] === undefined) continue; const r = resolveExposed(dd, q.x); if (r) r.obj[r.spec.k] = p[q.id]; } }
      return buildStack(dd, g);
    },
    /** Library pictures loaded (it builds only then, so a tile is never kept with gray stand-ins) */
    ready: () => stackUrls(d).every((u) => !!getTex(u)),
  };
  EXTRA_DEFS.set(id, def as any); return def;
}
