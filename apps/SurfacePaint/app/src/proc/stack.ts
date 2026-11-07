// Material Lab's materials: a stack of layers, bottom to top, like Substance Sampler. Each layer takes the whole
// material under it (base colour, roughness, metallic, height, occlusion) and gives a new one:
//   - Material: a plain material, a Library material (its pictures, repeated) or a built-in procedural one
//   - Fill: a texture generator (tiles, weaves, noises…) written into chosen channels, as values or as a mask
//   - Filters: transform, channel switch, colorize, levels, hue / saturation, colour variation, blur, warp
// Any layer can have a mask: a generator, the height under it (low or high spots), its edges or cavities, or a
// channel. The stack compiles into the procedural engine's graph, so it builds seamless tiles at any size, and a
// saved one is an ordinary material on fill layers.
import { Graph, ProcDef, ProcOut, EXTRA_DEFS, PROC_DEFS, procDefaults } from './engine';
import { getTex } from '../core/textures';
import { api } from '../io/api';
import { drawStrokes, type TileStroke } from './strokes';

export type Ch = 'color' | 'rough' | 'metal' | 'height' | 'ao';
export const CHS: Ch[] = ['color', 'rough', 'metal', 'height', 'ao'];
export const CH_LABEL: Record<Ch, string> = { color: 'Base colour', rough: 'Roughness', metal: 'Metallic', height: 'Height', ao: 'Occlusion' };

// ---------------------------------------------------------------- settings description (drives the Properties panel)
export interface PSpec {
  k: string; label: string; kind: 'num' | 'int' | 'color' | 'bool' | 'select' | 'seg' | 'stops' | 'angle';
  def: any; min?: number; max?: number; step?: number; opts?: { v: any; l: string }[]; title?: string;
  show?: (p: Record<string, any>) => boolean; group?: string;
  /** On an X setting: the key of its Y partner, which while unset (the pair's lock closed) is the same as X. */
  pairY?: string;
}
const num = (k: string, label: string, def: number, min: number, max: number, o: Partial<PSpec> = {}): PSpec => ({ k, label, kind: 'num', def, min, max, step: 0.001, ...o });
const int = (k: string, label: string, def: number, min: number, max: number, o: Partial<PSpec> = {}): PSpec => ({ k, label, kind: 'int', def, min, max, step: 1, ...o });
const col = (k: string, label: string, def: string, o: Partial<PSpec> = {}): PSpec => ({ k, label, kind: 'color', def, ...o });
const sel = (k: string, label: string, def: any, opts: { v: any; l: string }[], o: Partial<PSpec> = {}): PSpec => ({ k, label, kind: 'select', def, opts, ...o });
const seed = (): PSpec => int('seed', 'Random seed', 0, 0, 999, { title: 'Another random variation' });
// a Y partner stays unset: it follows X until the pair's lock is opened
export const defaultsOf = (ps: PSpec[]) => { const ys = new Set(ps.map((p) => p.pairY).filter(Boolean)); return Object.fromEntries(ps.filter((p) => !ys.has(p.k)).map((p) => [p.k, structuredClone(p.def)])); };

// ---------------------------------------------------------------- texture generators (grey, 0–1)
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
const scaleP = (d: number) => int('scale', 'Scale', d, 1, 128, { title: 'How many times it repeats across the tile' });
const noiseP = (scale: number, oct: number, gain = 0.5): PSpec[] => [scaleP(scale), int('oct', 'Detail', oct, 1, 10), num('gain', 'Roughness', gain, 0, 1), seed(), ...look()];

export const GENS: GenDef[] = [
  { id: 'tile', name: 'Square tile', cat: 'Patterns', desc: 'Shapes on a grid with random size, turn, position and brightness', params: tileParams(0, 8, 8), build: tileBuild },
  { id: 'circles', name: 'Circle tile', cat: 'Patterns', desc: 'Discs on a grid', params: tileParams(1, 8, 8, 0.8, 0.8), build: tileBuild },
  { id: 'hextile', name: 'Hexagon tile', cat: 'Patterns', desc: 'Hexagons in rows', params: (() => { const ps = tileParams(2, 8, 9, 0.98, 0.98); ps.find((x) => x.k === 'offMode')!.def = 1; return ps; })(), build: tileBuild },
  { id: 'triangles', name: 'Triangle tile', cat: 'Patterns', desc: 'Triangles on a grid', params: tileParams(3, 8, 8), build: tileBuild },
  { id: 'planks', name: 'Planks', cat: 'Patterns', desc: 'Long rectangles in offset rows (planks, slats, the base of a weave)', params: (() => { const ps = tileParams(0, 4, 16, 0.98, 0.8); ps.find((x) => x.k === 'offMode')!.def = 1; ps.find((x) => x.k === 'lumRnd')!.def = 0.3; return ps; })(), build: tileBuild },
  { id: 'bricks', name: 'Bricks', cat: 'Patterns', desc: 'Bricks in a running bond', params: [int('rows', 'Rows', 8, 1, 64), int('cols', 'Columns', 4, 1, 64), num('offset', 'Row offset', 0.5, 0, 1), num('mortar', 'Gap', 0.01, 0, 0.1), num('bevelB', 'Bevel', 0.01, 0, 0.1), num('jit', 'Offset random', 0, 0, 1), seed(), ...look()],
    build: (g, p) => g.levels(g.bricks({ rows: p.rows, cols: p.cols, offset: p.offset, mortar: p.mortar, bevel: p.bevelB, jitterOffset: p.jit, seed: p.seed }), 0, 1, { ch: 0 }) },
  { id: 'herring', name: 'Herringbone', cat: 'Patterns', desc: 'Planks in a zig-zag', params: patParams(2, 3, 0.04, 0.1), build: (g, p) => g.levels(g.pattern(1, p), 0, 1, { ch: 0 }) },
  { id: 'basket', name: 'Basket weave', cat: 'Patterns', desc: 'Blocks of parallel strips turning a quarter each time', params: patParams(6, 3), build: (g, p) => g.levels(g.pattern(2, p), 0, 1, { ch: 0 }) },
  { id: 'twill', name: 'Twill (carbon fibre)', cat: 'Patterns', desc: 'Strips over two and under two, each row one step along', params: patParams(16, 2, 0.04, 0.2, false), build: (g, p) => g.levels(g.pattern(5, p), 0, 1, { ch: 0 }) },
  { id: 'twilldir', name: 'Twill direction', cat: 'Patterns', desc: 'Which way the twill strip runs (white: across, black: up), for anisotropic looks', params: patParams(16, 2, 0.04, 0.2, false), build: (g, p) => g.levels(g.pattern(5, p), 0, 1, { ch: 1 }) },
  { id: 'weave', name: 'Weave', cat: 'Patterns', desc: 'Over-under threads (fabric)', params: [int('count', 'Threads', 32, 1, 256), num('width', 'Thread width', 0.9, 0.1, 1), ...look()], build: (g, p) => g.levels(g.weave(p.count, p.width), 0, 1, { ch: 0 }) },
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
  { id: 'white', name: 'White noise', cat: 'Noises', desc: 'Random grey per cell (grain)', params: [int('count', 'Resolution', 256, 8, 1024), seed(), ...look()], build: (g, p) => g.levels(g.pattern(0, { count: p.count, seed: p.seed }), 0, 1, { ch: 0 }) },
  { id: 'aniso', name: 'Anisotropic noise', cat: 'Noises', desc: 'Streaks in one direction (brushed metal, grain)', params: [int('sx', 'Scale across', 64, 1, 512), int('sy', 'Scale along', 2, 1, 64), int('oct', 'Detail', 4, 1, 8), seed(), ...look()],
    build: (g, p) => g.noise([p.sx, p.sy], p.oct, 0.5, p.seed) },
  { id: 'cells', name: 'Cells', cat: 'Noises', desc: 'Voronoi: distance to random points', params: [scaleP(8), num('jit', 'Disorder', 1, 0, 1), seed(), ...look()], build: (g, p) => g.levels(g.cells(p.scale, p.jit, p.seed), 0, 1, { ch: 0 }) },
  { id: 'crystals', name: 'Crystals', cat: 'Noises', desc: 'Flat random grey per cell', params: [scaleP(8), num('jit', 'Disorder', 1, 0, 1), seed(), ...look()], build: (g, p) => g.levels(g.cells(p.scale, p.jit, p.seed), 0, 1, { ch: 2 }) },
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
export type LType = 'material' | 'image' | 'paint' | 'scatter' | 'fill' | 'transform' | 'chswitch' | 'colorize' | 'levels' | 'hsl' | 'variation' | 'blur' | 'warp' | 'slopeblur' | 'pertile' | 'grow' | 'bevel' | 'mirror';
export interface MaskDef { type: 'none' | 'gen' | 'height' | 'edges' | 'cavity' | 'channel'; gen?: { id: string; p: Record<string, any> }; ch?: Ch; lo: number; hi: number; invert: boolean; breakup: number; bscale: number; bseed: number }
export interface MLayer { uid: number; type: LType; name: string; on: boolean; opacity: number; blend: number; ch: Record<Ch, boolean>; p: Record<string, any>; mask: MaskDef }
export interface MatDoc { v: 1; kind: 'material-stack'; name: string; size: number; seed: number; relief: number; aoStr: number; layers: MLayer[] }

export const BLENDS = ['Normal', 'Multiply', 'Add', 'Subtract', 'Lighten', 'Darken', 'Overlay', 'Screen'].map((l, v) => ({ v, l }));
const CH_OPTS = [{ v: 'color', l: 'Base colour (brightness)' }, { v: 'color.r', l: 'Base colour red' }, { v: 'color.g', l: 'Base colour green' }, { v: 'color.b', l: 'Base colour blue' }, { v: 'rough', l: 'Roughness' }, { v: 'metal', l: 'Metallic' }, { v: 'height', l: 'Height' }, { v: 'ao', l: 'Occlusion' }];
const OUT_OPTS = CHS.map((c) => ({ v: c, l: CH_LABEL[c] }));

export interface LDef { type: LType; label: string; cat: 'Material' | 'Generator' | 'Filter' | 'Paint'; desc: string; icon: string; params: PSpec[]; channels: boolean; defCh: Ch[] }
export const LTYPES: LDef[] = [
  { type: 'material', label: 'Material', cat: 'Material', icon: 'sphere', desc: 'A material: plain values, a Library material or a built-in procedural one', channels: true, defCh: [...CHS],
    params: [sel('src', 'Source', 'plain', [{ v: 'plain', l: 'Plain' }, { v: 'lib', l: 'Library material' }, { v: 'proc', l: 'Built-in procedural' }]),
      col('color', 'Base colour', '#8a8a8a', { show: (p) => p.src === 'plain' }), num('rough', 'Roughness', 0.5, 0, 1, { show: (p) => p.src === 'plain' }), num('metal', 'Metallic', 0, 0, 1, { show: (p) => p.src === 'plain' }), num('height', 'Height', 0.5, 0, 1, { show: (p) => p.src === 'plain' }),
      int('rep', 'Tiling X', 1, 1, 16, { show: (p) => p.src !== 'plain', pairY: 'repY', title: 'How many times it repeats across the tile (whole numbers keep it seamless)' }),
      int('repY', 'Tiling Y', 1, 1, 16, { show: (p) => p.src !== 'plain' })] },
  { type: 'image', label: 'Image to material', cat: 'Material', icon: 'texture', desc: 'A material from a photo: its colour with the lighting evened out, height and roughness worked out from it, made to tile', channels: true, defCh: [...CHS],
    params: [int('rep', 'Tiling X', 1, 1, 16, { pairY: 'repY', title: 'How many times the picture repeats across the tile' }), int('repY', 'Tiling Y', 1, 1, 16),
      { k: 'tile', label: 'Make it tile', kind: 'bool', def: true, title: 'Blend the picture’s edges into a copy moved by half a tile, so it repeats without seams' },
      num('seamW', 'Seam width', 0.18, 0.02, 0.5, { show: (p) => !!p.tile, title: 'How far in from the edges the blend reaches' }), num('seamIrr', 'Seam irregularity', 0.6, 0, 1, { show: (p) => !!p.tile }),
      num('delight', 'Even out lighting', 0.7, 0, 1, { group: 'Colour', title: 'Takes out shadows and bright spots baked into the photo' }), num('dlRad', 'Lighting size', 0.12, 0.02, 0.4, { group: 'Colour', title: 'How large the light changes are that get evened out' }),
      num('hStr', 'Height strength', 0.6, 0, 1, { group: 'Height' }), num('hDetail', 'Detail size', 0.01, 0.002, 0.08, { group: 'Height', title: 'Smaller: only fine detail; larger: bigger shapes too' }),
      num('hLarge', 'Large shapes', 0.3, 0, 1, { group: 'Height', title: 'How much the overall brightness counts as height (light: high)' }), { k: 'hInv', label: 'Dark is high', kind: 'bool', def: false, group: 'Height' },
      num('rLo', 'Roughness in dark parts', 0.85, 0, 1, { group: 'Roughness' }), num('rHi', 'Roughness in light parts', 0.55, 0, 1, { group: 'Roughness' }), num('metal', 'Metallic', 0, 0, 1, { group: 'Roughness' })] },
  { type: 'paint', label: 'Paint', cat: 'Paint', icon: 'brush', desc: 'Paint on the tile with a brush (on the tile view or on the preview shape); strokes cross the edges seamlessly', channels: true, defCh: ['color', 'rough', 'height'],
    params: [col('color', 'Base colour', '#c03020'), num('rough', 'Roughness', 0.5, 0, 1), num('metal', 'Metallic', 0, 0, 1), num('height', 'Height', 0.7, 0, 1),
      num('bSize', 'Brush size', 0.03, 0.002, 0.3, { group: 'Brush', title: 'In tile widths' }), num('bHard', 'Hardness', 0.5, 0, 1, { group: 'Brush' }), num('bFlow', 'Flow', 1, 0.05, 1, { group: 'Brush' })] },
  { type: 'scatter', label: 'Scatter', cat: 'Generator', icon: 'particle', desc: 'Throw pictures or shapes over the tile (leaves, pebbles, rivets, decals), each a little different, optionally only in the low spots', channels: true, defCh: ['color', 'rough', 'height'],
    params: [sel('src', 'Scatter', 'shape', [{ v: 'shape', l: 'A shape' }, { v: 'pic', l: 'A picture from the Library' }]), sel('shape', 'Shape', 1, [{ v: 0, l: 'Disc / rivet' }, { v: 1, l: 'Leaf' }, { v: 2, l: 'Pebble' }], { show: (p) => p.src !== 'pic' }),
      int('count', 'Count across', 8, 1, 64, { title: 'Cells across the tile' }), int('per', 'Per cell', 2, 1, 4), num('size', 'Size', 0.9, 0.05, 3), num('sizeRnd', 'Size random', 0.4, 0, 1),
      num('rotRnd', 'Rotation random', 1, 0, 1), num('posRnd', 'Position random', 1, 0, 1), num('low', 'Only in low spots', 0, 0, 1, { title: 'Keeps them to the low parts of the material below (leaves in the gaps)' }),
      num('lumRnd', 'Brightness random', 0.3, 0, 1), seed(),
      col('tint', 'Colour', '#6b8a2c', { group: 'Look', show: (p) => p.src !== 'pic', title: 'A picture keeps its own colours' }), num('rough', 'Roughness', 0.7, 0, 1, { group: 'Look' }), num('metal', 'Metallic', 0, 0, 1, { group: 'Look' }),
      num('hAmt', 'Height', 0.3, 0, 1, { group: 'Look', title: 'How much they stand up from the surface' }), num('hRnd', 'Height random', 0.3, 0, 1, { group: 'Look' })] },
  { type: 'fill', label: 'Fill', cat: 'Generator', icon: 'fill', desc: 'A texture generator written into the channels you choose', channels: true, defCh: ['color', 'rough', 'height'],
    params: [sel('use', 'Use the pattern as', 'values', [{ v: 'values', l: 'Values (from low to high)' }, { v: 'mask', l: 'A mask for the high values' }]),
      col('colA', 'Colour low', '#1a1a1a', { group: 'Values' }), col('colB', 'Colour high', '#d8d8d8', { group: 'Values' }),
      num('roughA', 'Roughness low', 0.7, 0, 1, { group: 'Values' }), num('roughB', 'Roughness high', 0.3, 0, 1, { group: 'Values' }),
      num('metalA', 'Metallic low', 0, 0, 1, { group: 'Values' }), num('metalB', 'Metallic high', 0, 0, 1, { group: 'Values' }),
      num('hA', 'Height low', 0, 0, 1, { group: 'Values' }), num('hB', 'Height high', 1, 0, 1, { group: 'Values' }),
      num('aoA', 'Occlusion low', 1, 0, 1, { group: 'Values' }), num('aoB', 'Occlusion high', 1, 0, 1, { group: 'Values' })] },
  { type: 'transform', label: 'Transform', cat: 'Filter', icon: 'move', desc: 'Move, turn, scale and skew everything below', channels: true, defCh: [...CHS],
    params: [num('ox', 'Offset X', 0, -1, 1), num('oy', 'Offset Y', 0, -1, 1), { k: 'rot', label: 'Rotation', kind: 'angle', def: 0, min: -180, max: 180, step: 0.1, title: 'Quarter turns keep the tile seamless' },
      num('sx', 'Scale X', 1, 0.25, 16, { title: 'Whole numbers keep the tile seamless' }), num('sy', 'Scale Y', 1, 0.25, 16), num('kx', 'Skew horizontal', 0, -2, 2), num('ky', 'Skew vertical', 0, -2, 2)] },
  { type: 'chswitch', label: 'Channel switch', cat: 'Filter', icon: 'swap', desc: 'Copy one channel into another (base colour into height, height into roughness…)', channels: false, defCh: [],
    params: [sel('inCh', 'Input channel', 'color', CH_OPTS), sel('outCh', 'Output channel', 'height', OUT_OPTS), num('lo', 'Input black', 0, 0, 1), num('hi', 'Input white', 1, 0, 1), { k: 'inv', label: 'Invert', kind: 'bool', def: false }] },
  { type: 'colorize', label: 'Colorize', cat: 'Filter', icon: 'palette', desc: 'Colour the material from a channel through a gradient', channels: false, defCh: [],
    params: [sel('srcCh', 'From channel', 'height', CH_OPTS), { k: 'stops', label: 'Gradient', kind: 'stops', def: [[0, '#101010'], [1, '#e8e8e8']] }] },
  { type: 'levels', label: 'Levels', cat: 'Filter', icon: 'levels', desc: 'Black and white points of one channel', channels: false, defCh: [],
    params: [sel('chan', 'Channel', 'height', OUT_OPTS), num('lo', 'Input black', 0, 0, 1), num('hi', 'Input white', 1, 0, 1), num('gamma', 'Gamma', 1, 0.1, 5), num('outLo', 'Output black', 0, 0, 1), num('outHi', 'Output white', 1, 0, 1), { k: 'inv', label: 'Invert', kind: 'bool', def: false }] },
  { type: 'hsl', label: 'Hue / saturation', cat: 'Filter', icon: 'palette', desc: 'Shift the base colour', channels: false, defCh: [],
    params: [num('hue', 'Hue', 0, -0.5, 0.5), num('sat', 'Saturation', 0, -1, 1), num('val', 'Brightness', 0, -1, 1)] },
  { type: 'variation', label: 'Colour variation', cat: 'Filter', icon: 'noise', desc: 'Uneven colour and roughness, from a noise', channels: false, defCh: [],
    params: [int('scale', 'Scale', 4, 1, 64), num('hue', 'Hue', 0.03, 0, 0.5), num('sat', 'Saturation', 0.2, 0, 1), num('val', 'Brightness', 0.3, 0, 1), num('rough', 'Roughness variation', 0.2, 0, 1), seed()] },
  { type: 'blur', label: 'Blur', cat: 'Filter', icon: 'blur', desc: 'Soften the channels you choose', channels: true, defCh: ['height'], params: [num('radius', 'Radius', 0.005, 0, 0.05)] },
  { type: 'warp', label: 'Warp', cat: 'Filter', icon: 'warp', desc: 'Bend everything below with a noise', channels: true, defCh: [...CHS], params: [int('scale', 'Noise scale', 6, 1, 64), num('amount', 'Amount', 0.03, 0, 0.3), seed()] },
  // the shared filters (gl/tilefx, also in Texture Painting); distances are fractions of the tile
  { type: 'slopeblur', label: 'Slope blur', cat: 'Filter', icon: 'filter', desc: 'Smear the channels downhill along a slope: eroded edges, melted or dripping looks', channels: true, defCh: [...CHS],
    params: [sel('from', 'Slope from', 0, [{ v: 0, l: 'The height' }, { v: 1, l: 'Each channel itself' }, { v: 2, l: 'A noise' }]), num('dist', 'Distance', 0.02, 0.001, 0.2, { title: 'How far it smears' }),
      sel('mode', 'Mode', 0, [{ v: 0, l: 'Blur' }, { v: 1, l: 'Darkest (erode)' }, { v: 2, l: 'Lightest (grow)' }]), int('samples', 'Quality', 16, 2, 48, { title: 'Steps along the way: more is smoother and slower' }),
      int('scale', 'Noise scale', 4, 1, 32, { show: (p) => p.from === 2 }), int('seed', 'Seed', 0, 0, 999, { show: (p) => p.from === 2 })] },
  { type: 'pertile', label: 'Per-tile variation', cat: 'Filter', icon: 'gen', desc: 'Find every separate tile, plank or stone and give each its own brightness, colour or tilt (like Substance’s Flood fill)', channels: true, defCh: ['color', 'height'],
    params: [sel('shapes', 'Shapes from', 0, [{ v: 0, l: 'The height' }, { v: 1, l: 'Each channel itself' }]), num('level', 'Shapes above', 0.5, 0.01, 0.99, { title: 'What counts as inside a shape (lighter than this)' }),
      sel('mode', 'Output', 0, [{ v: 0, l: 'Vary each shape' }, { v: 1, l: 'Random grey per shape' }, { v: 2, l: 'Random gradient per shape' }]),
      num('bright', 'Brightness variation', 0.15, 0, 1, { show: (p) => !p.mode }), num('grad', 'Tilt variation', 0, 0, 1, { show: (p) => !p.mode, title: 'Each shape gets a slope in a random direction (tilted tiles in the height)' }),
      num('hue', 'Hue variation', 0.04, 0, 1, { show: (p) => !p.mode, title: 'Base colour only' }), seed()] },
  { type: 'grow', label: 'Grow / shrink', cat: 'Filter', icon: 'filter', desc: 'Make the light shapes thicker or thinner, or turn them into outlines', channels: true, defCh: ['height'],
    params: [num('amount', 'Grow (− shrinks)', 0.01, -0.1, 0.1), { k: 'outline', label: 'Outline instead', kind: 'bool', def: false }, num('width', 'Line width', 0.004, 0.0005, 0.05, { show: (p) => !!p.outline }),
      num('soft', 'Edge softness', 0.001, 0.0005, 0.02), num('level', 'Shapes above', 0.5, 0.01, 0.99)] },
  { type: 'bevel', label: 'Bevel', cat: 'Filter', icon: 'filter', desc: 'Round or chamfer the edges of the raised shapes in the height', channels: true, defCh: ['height'],
    params: [num('dist', 'Width', 0.02, 0.001, 0.2, { title: 'How far in from the edge the slope runs' }), num('round', 'Roundness', 0.6, 0, 1, { title: '0: a straight chamfer, 1: rounded' }),
      num('level', 'Shapes above', 0.5, 0.01, 0.99, { title: 'What counts as a raised shape (higher than this); the slope runs down to the height around it' })] },
  { type: 'mirror', label: 'Mirror', cat: 'Filter', icon: 'filter', desc: 'Mirror one half onto the other, four ways, or as a kaleidoscope', channels: true, defCh: [...CHS],
    params: [sel('mode', 'Mirror', 0, [{ v: 0, l: 'Left onto right' }, { v: 1, l: 'Top onto bottom' }, { v: 2, l: 'Four ways' }, { v: 3, l: 'Kaleidoscope' }]),
      { k: 'flip', label: 'Keep the other half', kind: 'bool', def: false, show: (p) => p.mode !== 3 }, int('seg', 'Segments', 6, 2, 24, { show: (p) => p.mode === 3 }), { k: 'rot', label: 'Rotation', kind: 'angle', def: 0, min: -180, max: 180, step: 0.5, show: (p) => p.mode === 3 }] },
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
type St = Record<Ch, number> & { nrm?: number };
let libIndexRef: () => any = () => null;
/** Where Library materials come from (set by io/library, which imports this file). */
export function setLibraryLookup(f: () => any) { libIndexRef = f; }
const findLib = (id: string) => libIndexRef()?.materials?.find((m: any) => m.id === id) || null;

/** The image urls a stack needs (Library materials), so they can be loaded before it builds. */
export function stackUrls(doc: MatDoc): string[] {
  const out: string[] = [];
  for (const L of doc.layers) if (L.on && (L.type === 'image' || L.type === 'scatter') && L.p.picUrl) out.push(L.p.picUrl);
  for (const L of doc.layers) if (L.on && L.type === 'material' && L.p.src === 'lib' && L.p.libId) {
    const m = findLib(L.p.libId); if (!m) continue;
    for (const rel of Object.values(m.maps || {})) out.push(api.libUrl(rel as string));
  }
  return out;
}
const chSel = (key: string) => (key.endsWith('.r') ? 0 : key.endsWith('.g') ? 1 : key.endsWith('.b') ? 2 : 4);
function readCh(g: Graph, s: St, key: string): number {
  const base = key.split('.')[0] as Ch; return g.levels(s[base], 0, 1, { ch: base === 'color' ? chSel(key) : 0 });
}
function maskOf(g: Graph, L: MLayer, s: St): number | undefined {
  const m = L.mask; if (!m || m.type === 'none') return undefined;
  let src: number;
  if (m.type === 'gen') src = buildGen(g, m.gen || { id: 'clouds', p: {} });
  else if (m.type === 'height') src = s.height;
  else if (m.type === 'edges') src = g.levels(g.curvature(s.height, 0.004, 1.5), 0.5, 1);
  else if (m.type === 'cavity') src = g.levels(g.curvature(s.height, 0.004, 1.5), 0, 0.5, { invert: true });
  else src = readCh(g, s, m.ch || 'height');
  if (m.breakup > 0) src = g.blend(src, g.noise(m.bscale || 6, 6, 0.55, m.bseed || 0), 6, m.breakup);
  return g.levels(src, m.lo ?? 0, m.hi ?? 1, { invert: !!m.invert });
}
/** One material from a layer's source (constant, Library pictures or a built-in procedural material). */
function sourceOf(g: Graph, L: MLayer): Partial<St> & { nrm?: number } {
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
function applyLayer(g: Graph, L: MLayer, s: St) {
  const p = L.p; const mask = maskOf(g, L, s); const op = L.opacity ?? 1;
  const put = (c: Ch, v: number | undefined, m = mask) => { if (v == null) return; s[c] = g.blend(s[c], v, L.blend || 0, op, m); };
  switch (L.type) {
    case 'material': {
      const src = sourceOf(g, L);
      for (const c of CHS) if (L.ch[c]) put(c, src[c]);
      if (src.nrm != null) s.nrm = s.nrm == null ? (mask == null && op >= 1 ? src.nrm : g.blend(g.constant('#8080ff'), src.nrm, 0, op, mask)) : g.blend(s.nrm, src.nrm, 0, op, mask);
      break;
    }
    case 'image': {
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
      const src: Partial<St> = { color: col, rough, metal: g.constant(+(p.metal ?? 0)), height: hgt };
      for (const c of CHS) if (L.ch[c]) put(c, src[c]);
      break;
    }
    case 'paint': {
      const strokes = (p.strokes || []) as TileStroke[];
      if (!strokes.length) break;
      const cov = g.custom((rt) => drawStrokes(strokes, rt));
      const m = mask == null ? cov : g.blend(mask, cov, 1, 1);
      const val: Record<Ch, any> = { color: p.color, rough: p.rough, metal: p.metal, height: p.height, ao: 1 };
      for (const c of CHS) if (L.ch[c]) put(c, g.constant(c === 'color' ? val.color : +val[c]), m);
      break;
    }
    case 'scatter': {
      const tex = p.src === 'pic' && p.picUrl ? getTex(p.picUrl) : null;
      const o = { tex, below: (p.low ?? 0) > 0 ? s.height : undefined, count: p.count, per: p.per, size: p.size, sizeRnd: p.sizeRnd, rotRnd: p.rotRnd, posRnd: p.posRnd, low: p.low, shape: p.shape, lumRnd: p.lumRnd, hRnd: p.hRnd, seed: p.seed };
      const a = g.scatter(o, 0); const cov = g.levels(a, 0, 1, { ch: 0 }); const hgt = g.levels(a, 0, 1, { ch: 1 });
      const m = mask == null ? cov : g.blend(mask, cov, 1, 1);
      const colr = tex ? g.scatter(o, 1) : g.blend(g.constant(p.tint || '#6b8a2c'), g.scatter({ ...o, tex: null }, 1), 1, 1);
      if (L.ch.color) put('color', colr, m);
      if (L.ch.rough) put('rough', g.constant(+(p.rough ?? 0.7)), m);
      if (L.ch.metal) put('metal', g.constant(+(p.metal ?? 0)), m);
      if (L.ch.ao) put('ao', g.constant(1), m);
      // they stand up from whatever is under them
      if (L.ch.height) s.height = g.blend(s.height, hgt, 2, (p.hAmt ?? 0.3) * op, m);
      break;
    }
    case 'fill': {
      const v = buildGen(g, p.gen || { id: 'tile', p: {} });
      const lo: Record<Ch, any> = { color: p.colA, rough: p.roughA, metal: p.metalA, height: p.hA, ao: p.aoA };
      const hi: Record<Ch, any> = { color: p.colB, rough: p.roughB, metal: p.metalB, height: p.hB, ao: p.aoB };
      if (p.use === 'mask') {
        const m = mask == null ? v : g.blend(mask, v, 1, 1);
        for (const c of CHS) if (L.ch[c]) put(c, g.constant(hi[c]), m);
      } else {
        for (const c of CHS) if (L.ch[c]) put(c, c === 'color' ? g.gradmap(v, [[0, lo.color], [1, hi.color]]) : g.mix(g.constant(+lo[c]), g.constant(+hi[c]), v));
      }
      break;
    }
    case 'transform': {
      const o = { ox: p.ox, oy: p.oy, rot: p.rot, sx: p.sx, sy: p.sy, kx: p.kx, ky: p.ky };
      for (const c of CHS) if (L.ch[c]) put(c, g.xform(s[c], o));
      if (s.nrm != null && L.ch.height) s.nrm = g.xform(s.nrm, o);
      break;
    }
    case 'chswitch': {
      let v = g.levels(readCh(g, s, p.inCh || 'color'), p.lo ?? 0, p.hi ?? 1, { invert: !!p.inv });
      put((p.outCh || 'height') as Ch, v); break;
    }
    case 'colorize': {
      const v = readCh(g, s, p.srcCh || 'height');
      put('color', g.gradmap(v, (p.stops || [[0, '#000000'], [1, '#ffffff']]).slice().sort((a: any, b: any) => a[0] - b[0]))); break;
    }
    case 'levels': {
      const c = (p.chan || 'height') as Ch; let v = g.levels(s[c], p.lo ?? 0, p.hi ?? 1, { gamma: p.gamma ?? 1, invert: !!p.inv, ch: c === 'color' ? 4 : 0 });
      if ((p.outLo ?? 0) !== 0 || (p.outHi ?? 1) !== 1) v = g.mix(g.constant(+p.outLo || 0), g.constant(p.outHi ?? 1), v);
      if (c === 'color') v = g.blend(s.color, v, 1, 1);   // brightness levels on colour: as a multiply of the shades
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
    case 'slopeblur': { const hs = p.from === 0 ? s.height : undefined; for (const c of CHS) if (L.ch[c]) put(c, g.tilefx('slopeblur', s[c], { ...p, from: p.from === 2 ? 1 : 0 }, { slope: c === 'height' ? undefined : hs })); break; }
    case 'pertile': { const hs = p.shapes === 0 ? s.height : undefined; for (const c of CHS) if (L.ch[c]) put(c, g.tilefx('pertile', s[c], p, { shapes: c === 'height' ? undefined : hs, color: c === 'color' })); break; }
    case 'grow': for (const c of CHS) if (L.ch[c]) put(c, g.tilefx('grow', s[c], p)); break;
    case 'bevel': for (const c of CHS) if (L.ch[c]) put(c, g.tilefx('bevelsdf', s[c], p)); break;
    case 'mirror': for (const c of CHS) if (L.ch[c]) put(c, g.tilefx('mirror', s[c], p)); break;
    case 'warp': { const n = g.noise(p.scale || 6, 4, 0.5, p.seed || 0); for (const c of CHS) if (L.ch[c]) put(c, g.warp(s[c], n, p.amount || 0.03)); if (s.nrm != null) s.nrm = g.warp(s.nrm, n, p.amount || 0.03); break; }
  }
}
/** Build a stack into the graph. `upTo` stops after that layer (solo), `skip` leaves one out (compare), `maskOf`
 *  shows that layer's mask as the base colour (mask view). */
export function buildStack(doc: MatDoc, g: Graph, o: { upTo?: number; skip?: number; maskOf?: number } = {}): ProcOut {
  const s: St = { color: g.constant('#808080'), rough: g.constant(0.5), metal: g.constant(0), height: g.constant(0.5), ao: g.constant(1) };
  let shown: number | null = null;
  doc.layers.forEach((L, i) => {
    if (i > (o.upTo ?? Infinity) || i === o.skip || !L.on) return;
    if (i === o.maskOf) { const m = maskOf(g, L, s); shown = m ?? g.constant(1); if (L.type === 'paint' && (L.p.strokes || []).length) { const st = L.p.strokes as TileStroke[]; const cov = g.custom((rt) => drawStrokes(st, rt)); shown = m == null ? cov : g.blend(m, cov, 1, 1); } }
    applyLayer(g, L, s);
  });
  if (shown != null) { const v = shown; return { color: v, rough: g.constant(1), metal: g.constant(0), height: g.constant(0.5), normal: g.constant('#8080ff'), ao: g.constant(1), relief: 0 }; }
  let normal = g.normal(s.height, doc.relief ?? 1);
  if (s.nrm != null) normal = g.nblend(s.nrm, normal);
  const ao = g.blend(g.ao(s.height, 0.012, doc.aoStr ?? 1), s.ao, 1, 1);
  return { color: s.color, rough: s.rough, metal: s.metal, height: s.height, normal, ao, relief: doc.relief ?? 1 };
}

// ---------------------------------------------------------------- as a procedural material (fill layers, projects)
function hash(s: string) { let a = 0x811c9dc5, b = 0x9e3779b1; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 13); } return (a >>> 0).toString(36) + (b >>> 0).toString(36); }
export const stackId = (d: MatDoc) => 'stack:' + hash(JSON.stringify([d.seed, d.relief, d.aoStr, d.layers.map((L) => [L.type, L.on, L.opacity, L.blend, L.ch, L.p, L.mask])]));
export function stackDef(doc: MatDoc): ProcDef & { stack: MatDoc; ready: () => boolean } {
  const id = stackId(doc); const have = EXTRA_DEFS.get(id) as any; if (have) return have;
  const d = JSON.parse(JSON.stringify(doc)) as MatDoc;
  const def = {
    id, name: d.name || 'Material', group: 'Material Lab', desc: 'Made in Material Lab', stack: d,
    params: [{ id: 'seed', label: 'Random seed', type: 'int' as const, def: d.seed ?? 0, min: 0, max: 999 }],
    build: (p: Record<string, any>, g: Graph) => buildStack({ ...d, seed: p.seed ?? d.seed }, g),
    /** Library pictures loaded (it builds only then, so a tile is never kept with grey stand-ins) */
    ready: () => stackUrls(d).every((u) => !!getTex(u)),
  };
  EXTRA_DEFS.set(id, def as any); return def;
}
