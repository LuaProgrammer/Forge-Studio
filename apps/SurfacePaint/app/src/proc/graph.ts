// Material graphs: the Designer side of Material Lab. A graph is a stored document of nodes (with positions and
// settings) and links, compiled into the same engine graph (proc/engine.ts) the layer stack compiles into. Each node
// has one output; its inputs take another node's output. An Output node collects the channels. A Graph layer in
// the stack writes what its graph makes, so a graph can sit among layers, be instanced and be referenced.
import { svgTexture } from './svgdoc';
import { svgOf } from './svgedit';
import { SPLINE_NODES } from './splinenodes';
import { SIM_NODES, SIM_KIND } from './simnodes';
import { formula, compileFormula, FORMULA_DEF } from './formula';
import { isSpl, splOf, previewSplines } from './splines';
import { Graph } from './engine';
import { getTex } from '../core/textures';
import { GENS, GEN_BY, genDefaults, buildGen, LTYPE, BLENDS, blendsAfter, CHS, num, int, col, sel, seed, defaultsOf, sourceOf, newLayer, graphHook, type PSpec, type Ch } from './stack';

/** What flows along a wire: a gray value or a color. 'same': whatever comes into the node's first input. */
export type Sock = 'gray' | 'color' | 'spline';
export interface GIn { k: string; label: string; kind: Sock | 'any'; opt?: boolean }
export interface GNodeDef {
  type: string; label: string; cat: 'Inputs' | 'Generators' | 'Adjust' | 'Channels' | 'Filters' | 'Blend' | 'Output' | 'Sub' | 'Splines' | 'Sims'; icon: string; desc: string;
  /** The Nodes tab's sub-list for a generator (Shapes when not given). */
  sub?: string;
  ins: GIn[]; out: Sock | 'same' | null; params: PSpec[];
  /** Build into the engine graph: `i` holds the input nodes (undefined: not linked). */
  build: (g: Graph, i: Record<string, number | undefined>, p: Record<string, any>, ctx?: { color: boolean; ext?: Record<string, number | undefined> }) => number;
}
/** `mute`: the node is bypassed (its first linked input goes straight through, like Blender's M); `hide`: its picture is folded away (H). */
export interface GNode { id: number; type: string; x: number; y: number; p: Record<string, any>; name?: string; mute?: boolean; /** Collapsed to its title bar (H). */ hide?: boolean }
export interface GLink { from: number; to: number; in: string }
/** A frame (Designer's groups): a free rectangle in graph units, named and colored. What it holds is worked out
 *  live: every card, and every smaller frame, whose center is inside it (so dragging a card out takes it out).
 *  `nodes` is only in frames saved before frames had their own box (they are fitted round those nodes once). */
export interface GFrame { id: number; name: string; color: string; x?: number; y?: number; w?: number; h?: number; nodes?: number[] }
/** A zip tie: the wires of these links (keys `from>to.in`) run through one point, bundled ("Cable manage"). */
export interface GTie { id: number; x: number; y: number; links: string[] }
export interface GraphDoc { nodes: GNode[]; links: GLink[]; next: number; frames?: GFrame[]; ties?: GTie[] }
export const linkKey = (l: GLink) => `${l.from}>${l.to}.${l.in}`;
export type OutKey = Ch | 'normal' | 'emis' | 'opacity';
export const OUT_INS: { k: OutKey; label: string; kind: Sock }[] = [
  { k: 'color', label: 'Base color', kind: 'color' }, { k: 'rough', label: 'Roughness', kind: 'gray' }, { k: 'metal', label: 'Metallic', kind: 'gray' },
  { k: 'height', label: 'Height', kind: 'gray' }, { k: 'ao', label: 'Occlusion', kind: 'gray' }, { k: 'normal', label: 'Normal', kind: 'color' },
  { k: 'emis', label: 'Emission', kind: 'color' }, { k: 'opacity', label: 'Opacity', kind: 'gray' }];

/** The Material output node's settings (Designer's output Attributes, Usage and the graph's Normal format, for our one
 *  output): per map Enabled (off: the graph leaves it to the material under it, and it is not exported), what an
 *  unlinked map does (keep the material under it, or a value), the exported file's name; and Roughness's glossiness
 *  options and the Normal format (OpenGL / DirectX, for the linked normal and the exported one). */
export const OUT_VAL: Record<string, string | number> = { color: '#808080', rough: 0.5, metal: 0, height: 0.5, ao: 1, normal: '#8080ff', emis: '#000000', opacity: 1 };
export const OUT_FILE: Record<string, string> = { color: 'BaseColor', rough: 'Roughness', metal: 'Metallic', height: 'Height', ao: 'AO', normal: 'Normal', emis: 'Emissive', opacity: 'Opacity' };
export const outOn = (p: Record<string, any> | undefined, k: string) => p?.['on_' + k] !== false;
export const outFile = (p: Record<string, any> | undefined, k: string) => String(p?.['file_' + k] || '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || OUT_FILE[k];
function outParams(): PSpec[] {
  return OUT_INS.flatMap((o): PSpec[] => {
    const G = o.label; const k = o.k; const on = (p: any) => outOn(p, k);
    const xs: PSpec[] = [
      { k: 'on_' + k, label: 'Enabled', kind: 'bool', def: true, group: G, title: 'Off: the graph leaves this map to the material under the Graph layer, and Export skips it' },
      k === 'normal'
        ? sel('un_' + k, 'Not linked', 'keep', [{ v: 'keep', l: 'Keep the material under it' }, { v: 'value', l: 'Flat (no normal detail)' }], { group: G, show: on, title: 'What the map is while nothing is linked into it' })
        : sel('un_' + k, 'Not linked', 'keep', [{ v: 'keep', l: 'Keep the material under it' }, { v: 'value', l: 'Use a value' }], { group: G, show: on, title: 'What the map is while nothing is linked into it' }),
    ];
    if (k === 'color' || k === 'emis') xs.push(col('val_' + k, 'Value', OUT_VAL[k] as string, { group: G, show: (p) => on(p) && p['un_' + k] === 'value' }));
    else if (k !== 'normal') xs.push(num('val_' + k, 'Value', OUT_VAL[k] as number, 0, 1, { group: G, show: (p) => on(p) && p['un_' + k] === 'value' }));
    if (k === 'rough') xs.push({ k: 'glossIn', label: 'Linked map is glossiness', kind: 'bool', def: false, group: G, show: on, title: 'The linked map is glossiness (white: shiny): it is turned over into roughness' },
      { k: 'glossOut', label: 'Export as glossiness', kind: 'bool', def: false, group: G, show: on, title: 'Export writes glossiness (1 − roughness), for engines that want it' });
    if (k === 'normal') xs.push(sel('nfmt', 'Normal format', 'gl', [{ v: 'gl', l: 'OpenGL (Y+)' }, { v: 'dx', l: 'DirectX (Y−)' }], { group: G, show: on, title: 'How the linked normal map is read and how Normal is exported (DirectX: green points down)' }));
    if (k === 'emis') xs.push({ k: 'emMask', label: 'Export as a mask', kind: 'bool', def: false, group: G, show: on, title: 'Export writes the emission’s brightness as gray: Roblox’s EmissiveMask (set the glow color with EmissiveTint and its strength with EmissiveStrength)' });
    if (k === 'opacity') xs.push(sel('opPack', 'Export', 'both', [{ v: 'file', l: 'Its own file' }, { v: 'alpha', l: 'In the base color’s alpha (Roblox)' }, { v: 'both', l: 'Both' }], { group: G, show: on, title: 'Roblox reads opacity from the ColorMap’s alpha (AlphaMode: Transparency): the base color is then exported with it' }));
    xs.push({ k: 'file_' + k, label: 'File name', kind: 'text', def: OUT_FILE[k], group: G, show: on, title: 'The exported file is <material>_<this>.png' });
    return xs;
  });
}

/** Stretch X / Y: squash or widen each shape (Y follows X until the pair's lock is opened). */
export const STRETCH = (): PSpec[] => [num('sx', 'Stretch X', 1, 0.1, 4, { pairY: 'sy', title: 'Squash or widen each shape (1: as it is)' }), num('sy', 'Stretch Y', 1, 0.1, 4)];
const A: GIn = { k: 'a', label: 'In', kind: 'any' };
/** Transformation 2D's settings (the old Transform node's keys, plus tiling, matte, filtering and mirrors). */
const XFORM_PARAMS: PSpec[] = [
  { k: 'rot', label: 'Rotation', kind: 'angle', def: 0, min: -180, max: 180, step: 0.1, group: 'Transform', title: 'Quarter turns keep the tile seamless' },
  num('sx', 'Scale X', 1, 0.05, 4, { step: 0.0001, group: 'Transform', title: 'How many times it repeats across (1: as it is, 2: twice as many and half the size). Whole numbers keep the tile seamless' }), num('sy', 'Scale Y', 1, 0.05, 4, { step: 0.0001, group: 'Transform' }),
  num('ox', 'Offset X', 0, -1, 1, { group: 'Transform' }), num('oy', 'Offset Y', 0, -1, 1, { group: 'Transform' }),
  num('kx', 'Skew horizontal', 0, -2, 2, { group: 'Transform' }), num('ky', 'Skew vertical', 0, -2, 2, { group: 'Transform' }),
  { k: 'mx', label: 'Mirror horizontally', kind: 'bool', def: false, group: 'Transform' }, { k: 'my', label: 'Mirror vertically', kind: 'bool', def: false, group: 'Transform' },
  sel('tiling', 'Tiling mode', 3, [{ v: 0, l: 'No tiling' }, { v: 1, l: 'Horizontal tiling' }, { v: 2, l: 'Vertical tiling' }, { v: 3, l: 'Horizontal and vertical tiling' }], { group: 'Output', title: 'Where it does not tile, the Matte color shows around it' }),
  col('matte', 'Matte color', '#000000', { group: 'Output', show: (p) => (p.tiling ?? 3) !== 3 }),
  sel('filt', 'Filtering', 0, [{ v: 0, l: 'Bilinear' }, { v: 1, l: 'Nearest (sharp pixels)' }], { group: 'Output' }),
];
const G: GIn = { k: 'a', label: 'In', kind: 'gray' };
const C: GIn = { k: 'a', label: 'Color', kind: 'color' };
const grey = (g: Graph, x: number | undefined, def = 0.5) => x ?? g.constant(def);
/** Levels' mid point (older graphs kept a gamma instead). */
export const levelsMid = (p: Record<string, any>) => p.mid ?? (p.gamma ? Math.pow(0.5, 1 / p.gamma) : 0.5);
/** A filter layer's settings, for the node that does the same thing (less the ones about the stack). */
const lp = (t: string, drop: string[] = []) => (LTYPE.get(t as any)?.params || []).filter((s) => !drop.includes(s.k));


// ---- Tile Generator and Tile Sampler (Substance Designer's), sharing one engine pass (tilegen). Their settings, grouped
// as in Designer; the sampler adds the map inputs and what they drive.
const TILE_PATTERNS = ['Image input', 'Square', 'Disc', 'Paraboloid', 'Bell', 'Gaussian', 'Thorn', 'Pyramid', 'Brick', 'Gradation', 'Waves', 'Half bell', 'Ridged bell', 'Crescent', 'Capsule', 'Cone'];
const isImg = (p: Record<string, any>) => (p.pattern ?? -1) <= 0;
const tileParams = (sampler: boolean): PSpec[] => {
  const G = (g: string, xs: PSpec[]) => xs.map((x) => ({ ...x, group: g }));
  return [
    ...G('Tiling', [int('cx', 'Amount X', 10, 1, 64), int('cy', 'Amount Y', 10, 1, 64), int('seed', 'Random seed', 0, 0, 1000)]),
    ...G('Pattern', [
      sel('pattern', 'Pattern', -1, [{ v: -1, l: 'Auto (image input when one is linked)' }, ...TILE_PATTERNS.map((l, v) => ({ v, l }))], { title: 'The shape of every tile: a built-in one, or the node(s) linked to the Pattern inputs (Image input)' }),
      num('spec', 'Pattern specific', 0, 0, 1, { title: 'Depends on the pattern: the bevel of a square or brick, the softness of a disc, how sharp a bell or thorn is, the number of waves, a crescent\'s cut, a capsule\'s length' }),
      int('nIn', 'Pattern input number', 6, 1, 6, { title: 'How many of the linked Pattern inputs to use', show: isImg }),
      sel('dist', 'Pattern input distribution', 0, [{ v: 0, l: 'Random' }, { v: 1, l: 'By pattern number' }, ...(sampler ? [{ v: 2, l: 'Distribution map' }] : [])], { show: isImg }),
    ]),
    ...G('Size', [
      sel('sizeMode', 'Size mode', 0, [{ v: 0, l: 'Normal: interstice' }, { v: 1, l: 'Normal: size' }]),
      num('interX', 'Interstice X', 0.1, 0, 1, { show: (p) => !p.sizeMode, title: 'The gap between tiles across' }), num('interY', 'Interstice Y', 0.1, 0, 1, { show: (p) => !p.sizeMode }),
      num('sizeX', 'Size X', 0.9, 0, 2, { show: (p) => !!p.sizeMode }), num('sizeY', 'Size Y', 0.9, 0, 2, { show: (p) => !!p.sizeMode }),
      num('sizeRndX', 'Size random X', 0, 0, 1), num('sizeRndY', 'Size random Y', 0, 0, 1),
      num('midX', 'Middle size X', 0.5, 0, 1, { title: 'Every other column wider (above 0.5) or narrower' }), num('midY', 'Middle size Y', 0.5, 0, 1, { title: 'Every other row taller or shorter' }),
    ]),
    ...G('Scale', [
      num('scale', 'Scale', 1, 0, 2), num('scaleRnd', 'Scale random', 0, 0, 1), int('scaleSeed', 'Scale random seed', 0, 0, 1000),
      ...(sampler ? [num('scaleMapK', 'Scale map multiplier', 1, 0, 1, { title: 'How much the Scale map scales each tile' }), num('scaleVecK', 'Scale vector map multiplier', 0, 0, 1, { title: 'Vector map: red scales across, green up and down' }),
        sel('scaleAff', 'Scale map affects', 0, [{ v: 0, l: 'X and Y' }, { v: 1, l: 'X' }, { v: 2, l: 'Y' }])] : []),
    ]),
    ...G('Position', [
      num('offset', 'Offset', 0, 0, 1, { title: 'Each row moves along by this much more than the one before (0.5: bricks)' }), num('offsetRnd', 'Offset random', 0, 0, 1), int('offsetSeed', 'Offset random seed', 0, 0, 1000),
      { k: 'vertical', label: 'Vertical offset', kind: 'bool', def: false, title: 'Columns move up instead of rows moving along' } as PSpec,
      num('posRndX', 'Position random X', 0, 0, 1), num('posRndY', 'Position random Y', 0, 0, 1), num('gOffX', 'Global offset X', 0, 0, 1), num('gOffY', 'Global offset Y', 0, 0, 1),
      ...(sampler ? [num('dispK', 'Displacement map intensity', 0.5, 0, 2, { title: 'The Displacement map moves each tile along' }), num('vecK', 'Vector map displacement', 0.5, 0, 2, { title: 'The Vector map (red across, green up and down, 0.5 still) moves each tile' })] : []),
    ]),
    ...G('Rotation', [
      sel('rot90', 'Rotation', 0, [0, 90, 180, 270].map((v) => ({ v, l: v + '°' }))), num('rot90Rnd', 'Rotation random (90° steps)', 0, 0, 1),
      { k: 'quincunx', label: 'Quincunx flip', kind: 'bool', def: false, title: 'Every other tile turned a quarter (a basket weave)' } as PSpec,
      num('rot', 'Free rotation', 0, 0, 1, { title: 'In turns (1 = 360°)' }), num('rotRnd', 'Free rotation random', 0, 0, 1),
      ...(sampler ? [num('rotMapK', 'Rotation map multiplier', 1, 0, 1)] : []),
    ]),
    ...G('Symmetry', [num('symRnd', 'Symmetry random', 0, 0, 1, { title: 'How many tiles are mirrored' }), sel('symMode', 'Symmetry random mode', 0, ['Random', 'Horizontal', 'Vertical', 'Horizontal + vertical'].map((l, v) => ({ v, l })))]),
    ...G('Mask', [num('maskRnd', 'Mask random', 0, 0, 1, { title: 'Hides tiles at random' }), { k: 'maskInv', label: 'Invert mask', kind: 'bool', def: false } as PSpec,
      ...(sampler ? [num('maskThr', 'Mask map threshold', 0.5, 0, 1, { title: 'Tiles where the Mask map is darker than this are hidden' }), { k: 'maskMapInv', label: 'Mask map invert', kind: 'bool', def: false } as PSpec] : [])]),
    ...G('Color', [num('lum', 'Color (gray)', 1, 0, 1), num('lumRnd', 'Luminance random', 0, 0, 1),
      { k: 'lumNum', label: 'Luminance by number', kind: 'bool', def: false, title: 'Fades from dark to light over the tiles in order' } as PSpec, { k: 'lumScale', label: 'Luminance by scale', kind: 'bool', def: false, title: 'Smaller tiles are darker' } as PSpec,
      ...(sampler ? [sel('colMode', 'Color parametrization mode', 0, ['Random only', 'Color map', 'Scale', 'Row index', 'Column index', 'Pattern index'].map((l, v) => ({ v, l }))), num('colK', 'Color parametrization multiplier', 1, 0, 1)] : [])]),
    ...G('Blending', [sel('blend', 'Blending mode', 1, blendsAfter([{ v: 0, l: 'Add (sum)' }, { v: 1, l: 'Max' }, { v: 2, l: 'Add / sub' }]), { title: 'How overlapping tiles combine (with each other and the Background input)' })]),
  ];
};
const PAT_INS: GIn[] = [1, 2, 3, 4, 5, 6].map((n) => ({ k: 'p' + n, label: 'Pattern ' + n, kind: 'any', opt: true }));
const tileBuild = (sampler: boolean) => (g: Graph, i: Record<string, number | undefined>, p: Record<string, any>) => {
  const pats = PAT_INS.map((x) => i[x.k]).filter((x): x is number => x != null);
  const pattern = (p.pattern ?? -1) < 0 ? (pats.length ? 0 : 1) : p.pattern;
  const maps = sampler ? { bg: i.bg, scale: i.scale, rot: i.rot, disp: i.disp, vec: i.vec, mask: i.mask, col: i.col, dist: i.dist } : { bg: i.bg };
  return g.tileGen({ ...p, pattern, nIn: Math.min(p.nIn ?? 6, pats.length || 1), color: sampler }, pats, maps);
};
export const TILE_NODES: GNodeDef[] = [
  { type: 'tilegen', label: 'Tile generator', cat: 'Generators', sub: 'Patterns', icon: 'grid', desc: 'A grid of tiles, like Designer’s: a built-in shape or what you link into the Pattern inputs (a Shape, a Picture, any node), with random size, offset, rotation, mirroring, masking and luminance',
    ins: [...PAT_INS, { k: 'bg', label: 'Background', kind: 'gray', opt: true }], out: 'gray', params: tileParams(false), build: tileBuild(false) },
  { type: 'tilesampler', label: 'Tile sampler', cat: 'Generators', sub: 'Patterns', icon: 'grid', desc: 'The Tile generator plus maps that drive each tile, like Designer’s: scale, rotation, displacement, vector, mask, color and pattern distribution maps. In color: color patterns keep their colors and the Color map tints each tile (put a Grayscale node after it for gray)',
    ins: [...PAT_INS, { k: 'bg', label: 'Background', kind: 'any', opt: true }, { k: 'scale', label: 'Scale map', kind: 'gray', opt: true }, { k: 'rot', label: 'Rotation map', kind: 'gray', opt: true },
      { k: 'disp', label: 'Displacement map', kind: 'gray', opt: true }, { k: 'vec', label: 'Vector map', kind: 'color', opt: true }, { k: 'mask', label: 'Mask map', kind: 'gray', opt: true },
      { k: 'col', label: 'Color map', kind: 'any', opt: true }, { k: 'dist', label: 'Pattern distribution map', kind: 'gray', opt: true }],
    out: 'color', params: tileParams(true), build: tileBuild(true) },
];

// ---- Weave generator, Shape splatter, Creases and more patterns (Designer's and Material Maker's)
const outSel = (opts: string[], def = 0, title = 'What the node puts out') => sel('out', 'Output', def, opts.map((l, v) => ({ v, l })), { title });
const WEAVE_NODE: GNodeDef = { type: 'weavegen', label: 'Weave generator', cat: 'Generators', sub: 'Patterns', icon: 'grid',
  desc: 'Strips across and up crossing over and under, like Designer’s Weave generator: plain, twill, basket or satin, with gaps, round or flat strips and bends where they cross',
  ins: [], out: 'gray', params: [
    sel('kind', 'Weave', 0, ['Plain (over one, under one)', 'Twill (over n, under n)', 'Basket (n strips together)', 'Satin (long floats)', 'Herringbone twill', 'Diamond twill', 'Rib (each pass doubled)', 'Oxford (n strips up together)', 'Steep twill', 'Random over and under'].map((l, v) => ({ v, l }))),
    int('n', 'n', 2, 1, 8, { show: (p) => [1, 2, 4, 5, 6, 7, 8].includes(p.kind), title: 'Strips per step (twill) or per block (basket). Keep the amounts a multiple of it (2n for twill) so it tiles' }),
    int('cx', 'Amount X', 4, 1, 128, { title: 'Strips up and down' }), int('cy', 'Amount Y', 4, 1, 128, { title: 'Strips across' }),
    num('wx', 'Width X', 0.8, 0.05, 1, { title: 'How wide the strips going up are (1: no gap)' }), num('wy', 'Width Y', 0.8, 0.05, 1, { title: 'How wide the strips going across are' }),
    num('round', 'Roundness', 0, 0, 1, { title: '0: flat strips, 1: round threads' }), num('bend', 'Crossing bend', 0.3, 0, 1, { title: 'How far from a crossing a strip starts to dip under the next one' }),
    num('low', 'Under height', 0.5, 0, 1, { title: 'How high a strip is where it goes under' }), num('hRnd', 'Height random', 0, 0, 1, { title: 'Each strip a little lower at random' }), seed(),
    outSel(['Height', 'Strips across (mask)', 'Strips up (mask)', 'Random per strip', 'Mask (strips, not gaps)'], 0, 'Height, or masks for coloring: the strips that show going across or up, a random gray per strip, or every strip (for opacity: the gaps are see-through)')],
  build: (g, _i, p) => g.weaveGen({ cx: p.cx, cy: p.cy, wx: p.wx, wy: p.wy, kind: p.kind, n: p.n, round: p.round, bend: p.bend, low: p.low, hRnd: p.hRnd, out: p.out, seed: p.seed }) };
const SPL_INS: GIn[] = [1, 2, 3, 4].map((n) => ({ k: 'p' + n, label: 'Pattern ' + n, kind: 'any', opt: true }));
const SPLATTER_NODE: GNodeDef = { type: 'splatter', label: 'Shape splatter', cat: 'Generators', sub: 'Patterns', icon: 'gen',
  desc: 'Shapes thrown over the tile, like Designer’s Shape splatter: a built-in shape or what you link into the Pattern inputs (picked at random), each sized, turned, mirrored and layered at random. Stones, leaves, scales, rivets',
  ins: [...SPL_INS, { k: 'bg', label: 'Background', kind: 'gray', opt: true }, { k: 'mask', label: 'Mask map', kind: 'gray', opt: true }, { k: 'scale', label: 'Scale map', kind: 'gray', opt: true }], out: 'gray',
  params: [
    int('amount', 'Amount', 8, 1, 64, { title: 'Shapes across the tile (one per grid cell, so amount × amount in all)' }),
    sel('shape', 'Pattern', -1, [{ v: -1, l: 'Auto (pattern inputs when linked)' }, ...TILE_PATTERNS.slice(1).map((l, v) => ({ v: v + 1, l }))]),
    num('spec', 'Pattern specific', 0.2, 0, 1), num('size', 'Size', 0.6, 0.05, 2, { title: 'In grid cells: above 0.5 they overlap their neighbors' }), num('sizeRnd', 'Size random', 0.3, 0, 1), ...STRETCH(),
    num('posRnd', 'Position random', 0.5, 0, 1, { title: '0: on the grid; 1: anywhere within a cell either way' }),
    num('rot', 'Rotation', 0, 0, 1, { title: 'In turns' }), num('rotRnd', 'Rotation random', 1, 0, 1), { k: 'flip', label: 'Mirror at random', kind: 'bool', def: false } as PSpec,
    num('hRnd', 'Height random', 0.3, 0, 1), num('maskRnd', 'Mask random', 0, 0, 1, { title: 'Leaves out shapes at random' }), num('maskThr', 'Mask map threshold', 0.5, 0, 1, { title: 'Shapes are only placed where the Mask map is lighter than this' }),
    sel('blend', 'Blending', 1, blendsAfter([{ v: 0, l: 'Max (highest wins)' }, { v: 1, l: 'Layered (each over the ones under it)' }, { v: 2, l: 'Add (sum)' }])), seed(),
    outSel(['Height', 'Random per shape', 'Mask'])],
  build: (g, i, p) => { const pats = SPL_INS.map((x) => i[x.k]).filter((x): x is number => x != null); return g.splatter(p, pats, { bg: i.bg, mask: i.mask, scale: i.scale }); } };
const CREASES_NODE: GNodeDef = { type: 'creases', label: 'Creases', cat: 'Generators', sub: 'Noises', icon: 'gen',
  desc: 'Folded, ridged noise: sharp crease lines like crumpled paper, cloth folds, leather or rock (Designer’s Creased)', ins: [], out: 'gray',
  params: [int('scale', 'Scale', 4, 1, 64), int('oct', 'Detail', 4, 1, 8), num('sharp', 'Sharpness', 4, 0.5, 16, { title: 'How thin and sharp the creases are' }), num('warp', 'Warp', 0.1, 0, 0.5, { title: 'Bends the creases' }),
    { k: 'inv', label: 'Invert (creases down)', kind: 'bool', def: false } as PSpec, seed()],
  build: (g, _i, p) => g.creases(p.scale ?? 4, p.oct ?? 4, p.sharp ?? 4, p.warp ?? 0.1, !!p.inv, p.seed || 0) };
const NCOMBINE_NODE: GNodeDef = { type: 'ncombine', label: 'Normal combine', cat: 'Filters', icon: 'meshmaps',
  desc: 'Two normal maps into one (OpenGL): a detail normal over a base one', ins: [{ k: 'a', label: 'Base', kind: 'color' }, { k: 'b', label: 'Detail', kind: 'color' }], out: 'color',
  params: [sel('mode', 'Technique', 1, [{ v: 0, l: 'Whiteout' }, { v: 1, l: 'Detail oriented' }, { v: 2, l: 'Linear (UDN)' }], { title: 'Detail oriented (reoriented normal mapping) bends the detail along the base, the most accurate; Whiteout is close and cheaper; Linear flattens strong slopes' }),
    num('amt', 'Detail strength', 1, 0, 4)],
  build: (g, i, p) => g.normalCombine(i.a ?? g.constant('#8080ff'), i.b ?? g.constant('#8080ff'), p.mode ?? 1, p.amt ?? 1) };
const PX_OUT = outSel(['Height', 'Mask', 'Random per shape']);
const px = (type: string, label: string, mode: number, desc: string, params: PSpec[]): GNodeDef => ({ type, label, cat: 'Generators', sub: 'Patterns', icon: 'grid', desc, ins: [], out: 'gray',
  params: [int('count', 'Amount', 8, 1, 128), ...params, PX_OUT], build: (g, _i, p) => g.patx(mode, p) });
const PATX_NODES: GNodeDef[] = [
  px('scales', 'Scales (arc pavement)', 0, 'Round scales in rows, each row over the one above it: fish and dragon scales, roof shingles, arc pavement', [num('size', 'Size', 0.9, 0.3, 1.5), num('spec', 'Doming', 0.3, 0, 1, { title: 'How rounded each scale is' }), ...STRETCH()]),
  px('polygon', 'Polygon', 1, 'A grid of polygons (triangle to many sides)', [int('sides', 'Sides', 6, 3, 16), num('size', 'Size', 0.8, 0.05, 1.5), num('soft', 'Softness', 0.05, 0, 1), num('rot', 'Rotation', 0, 0, 360), ...STRETCH()]),
  px('star', 'Star', 2, 'A grid of stars', [int('sides', 'Points', 5, 3, 16), num('inner', 'Inner radius', 0.45, 0.05, 1), num('size', 'Size', 0.8, 0.05, 1.5), num('soft', 'Softness', 0.05, 0, 1), num('rot', 'Rotation', 0, 0, 360), ...STRETCH()]),
  px('trigrid', 'Triangle grid', 3, 'Triangles pointing up and down in rows, bevelled, with gaps (Designer’s Triangle grid). Rows come in pairs, so an odd amount rounds up', [num('size', 'Size', 0.85, 0, 1, { title: 'Below 1: gaps between the triangles' }), num('soft', 'Bevel', 0.1, 0, 1)]),
  px('chainlink', 'Chain-link mesh', 4, 'A wire fence: diagonal wires crossing over and under. Use its Mask output for Opacity', [num('size', 'Wire width', 0.25, 0.02, 1)]),
  px('starburst', 'Starburst', 5, 'Rays out from the middle of each cell', [int('sides', 'Rays', 12, 2, 64), num('spec', 'Sharpness', 0.15, 0, 1), num('size', 'Reach', 1, 0, 2), num('rot', 'Rotation', 0, 0, 360), ...STRETCH()]),
  px('chevron', 'Chevron', 6, 'Zigzag stripes (chevrons)', [num('spec', 'Steepness', 0.3, 0, 1), num('size', 'Width', 0.5, 0.02, 1), num('soft', 'Softness', 0.1, 0, 1)]),
];

// ---- Flood fill and its mappers, more generators (Designer, Material Maker), shape effects, more filters, and our own
const FF_OUTS = ['Random gray', 'Random color', 'Gradient', 'Box size', 'Box center (red / green)', 'Pattern in each shape'];
const ffParams = (def: number): PSpec[] => [sel('out', 'Gives', def, FF_OUTS.map((l, v) => ({ v, l }))),
  num('lumRnd', 'Luminance random', 1, 0, 1, { show: (p) => p.out === 0 || p.out === 5, title: 'How far the grays (or the pattern’s brightness) vary between shapes' }),
  num('ang', 'Angle', 0, 0, 360, { show: (p) => p.out === 2 }), num('angRnd', 'Angle random', 0, 0, 1, { show: (p) => p.out === 2 }),
  num('rotRnd', 'Rotation random', 0, 0, 1, { show: (p) => p.out === 5 }), num('scaleRnd', 'Scale random', 0, 0, 1, { show: (p) => p.out === 5 }),
  { k: 'keep', label: 'Keep the pattern’s proportions', kind: 'bool', def: true, show: (p) => p.out === 5, title: 'Off: the pattern is stretched to each shape’s box' } as PSpec, seed()];
const ffBuild = (g: Graph, i: Record<string, number | undefined>, p: Record<string, any>) => g.floodFill(grey(g, i.a, 0), p.out ?? 0, { ang: p.ang, angRnd: p.angRnd, rotRnd: p.rotRnd, scaleRnd: p.scaleRnd, keep: p.keep, lumRnd: p.lumRnd, seed: p.seed }, i.p);
const FF_DESC = 'Finds every separate light shape (as in Designer, the shapes must be apart: black between them) and gives each one its own ';
const FLOOD_NODES: GNodeDef[] = [
  { type: 'floodfill', label: 'Flood fill', cat: 'Filters', icon: 'gen', desc: FF_DESC + 'random gray, color, gradient, size or a pattern: the step that makes tiles, stones and planks each look different',
    ins: [{ k: 'a', label: 'Shapes', kind: 'gray' }, { k: 'p', label: 'Pattern', kind: 'any', opt: true }], out: 'same', params: ffParams(0), build: ffBuild },
  { type: 'ffgradient', label: 'Flood fill to gradient', cat: 'Filters', icon: 'gen', desc: FF_DESC + 'gradient, at an angle that can vary: for slopes of tiles and stones (into a height blend)',
    ins: [{ k: 'a', label: 'Shapes', kind: 'gray' }], out: 'gray', params: ffParams(2), build: ffBuild },
  { type: 'ffmapper', label: 'Flood fill mapper', cat: 'Filters', icon: 'gen', desc: FF_DESC + 'copy of the Pattern, fitted into its box, turned and sized at random',
    ins: [{ k: 'a', label: 'Shapes', kind: 'gray' }, { k: 'p', label: 'Pattern', kind: 'any', opt: true }], out: 'same', params: ffParams(5), build: ffBuild },
];
const gx = (type: string, label: string, mode: number, sub: string, desc: string, params: PSpec[], out: Sock = 'gray', colors?: (p: any) => string[]): GNodeDef => ({ type, label, cat: 'Generators', sub, icon: sub === 'Noises' ? 'gen' : 'grid', desc, ins: [], out,
  params: [...params, seed()], build: (g, _i, p) => g.genx(mode, p, colors?.(p)) });
const GENX_NODES: GNodeDef[] = [
  gx('fibers', 'Fibers', 0, 'Patterns', 'Thin curving fibers every way: paper, felt, hair, straw', [int('count', 'Density', 12, 1, 64), num('len', 'Length', 2, 0.3, 4, { title: 'In grid cells' }), num('size', 'Thickness', 0.4, 0.05, 2), num('spec', 'Curl', 0.3, 0, 1), num('spread', 'Directions', 0.75, 0, 0.75, { title: '0: mostly one way, up to every way' }), num('angle', 'Angle', 0, 0, 360)]),
  gx('fur', 'Fur', 1, 'Patterns', 'Short tapered strands lying one way: fur, grass, brushed strokes', [int('count', 'Density', 10, 1, 64), num('len', 'Length', 1.5, 0.3, 4), num('size', 'Thickness', 0.8, 0.05, 2), num('spec', 'Curl', 0.2, 0, 1), num('angle', 'Angle', 90, 0, 360), num('spread', 'Angle random', 0.6, 0, 3.14)]),
  gx('dirt', 'Dirt', 2, 'Noises', 'Blotches of dirt with fine specks', [int('count', 'Scale', 4, 1, 32), num('spec', 'Blotches', 0.3, 0, 1), num('size', 'Specks', 0.5, 0, 1)]),
  gx('fluid', 'Fluid', 3, 'Noises', 'Noise folded through itself: marble, swirling liquid, smoke', [int('count', 'Scale', 3, 1, 32), num('warp', 'Swirl', 0.5, 0, 2), num('spec', 'Veins', 0.3, 0, 1, { title: 'Towards thin vein lines' })]),
  gx('truchet', 'Truchet', 4, 'Patterns', 'Quarter circles in every cell, turned at random: winding maze-like lines', [int('count', 'Amount', 8, 1, 64), num('size', 'Width', 0.4, 0.02, 1), num('spec', 'Roundness', 0.5, 0, 1)]),
  gx('ubricks', 'Uneven bricks', 5, 'Patterns', 'Bricks of random lengths, rows can lean (Material Maker’s uneven and skewed bricks): stone walls, flagstones', [int('count', 'Rows', 8, 1, 64), num('rnd', 'Unevenness', 0.4, 0, 0.9, { title: 'How often bricks join into longer ones' }),
    num('angle', 'Skew', 0, -1, 1), num('size', 'Brick size', 0.6, 0, 1, { title: 'Below 1: mortar between' }), num('spec', 'Bevel', 0.3, 0, 1), outSel(['Height', 'Mask', 'Random per brick'])]),
  gx('studs', 'Studs', 6, 'Patterns', 'Round raised studs on a grid with a bevelled edge (the classic Roblox top surface)', [int('count', 'Amount', 4, 1, 64), num('size', 'Size', 0.6, 0.1, 0.98), num('spec', 'Bevel', 0.3, 0, 1), ...STRETCH()]),
  gx('inlets', 'Inlets', 7, 'Patterns', 'Round recesses with a tube in the middle (the classic Roblox bottom surface)', [int('count', 'Amount', 4, 1, 64), num('size', 'Size', 0.7, 0.1, 0.98), num('spec', 'Bevel', 0.2, 0, 1), ...STRETCH()]),
  gx('wiremesh', 'Wire mesh', 8, 'Patterns', 'Wires across and up, woven over and under (Designer’s Mesh): grilles, screens. Use its Mask output for Opacity', [int('count', 'Amount', 8, 1, 128), num('size', 'Wire width', 0.25, 0.02, 1), outSel(['Height', 'Mask'])]),
  gx('splattercirc', 'Splatter circular', 9, 'Patterns', 'Discs on rings round the middle (Designer’s Splatter circular): rosettes, bolt circles, dials', [int('count', 'Amount (outer ring)', 12, 1, 64), int('rings', 'Rings', 3, 1, 8), num('rad', 'Radius', 0.42, 0.02, 0.5),
    num('size', 'Size', 0.5, 0.05, 3), num('rnd', 'Size random', 0, 0, 1), num('spec', 'Spiral', 0, 0, 1), num('angle', 'Rotation', 0, 0, 360), ...STRETCH()]),
];
const LAVA_NODE: GNodeDef = gx('lava', 'Lava', 10, 'Noises', 'Cooled crust plates floating on glowing molten rock. Use one per output: Height, Heat (a mask), Base color, Emission and Roughness all line up',
  [int('count', 'Scale', 5, 1, 32), num('size', 'Crack width', 0.4, 0, 1), num('cool', 'Cooling', 0.5, 0, 1, { title: '0: mostly molten, 1: crusted over with thin glowing cracks' }), num('warp', 'Flow', 0.3, 0, 1),
    col('c1', 'Crust', '#1e1a17'), col('c2', 'Glow', '#e02a00'), col('c3', 'Hottest', '#ffc040'),
    sel('out', 'Output', 0, ['Height', 'Heat (mask)', 'Base color', 'Emission', 'Roughness'].map((l, v) => ({ v, l })))], 'gray', (p) => [p.c1, p.c2, p.c3]);
LAVA_NODE.out = 'same'; LAVA_NODE.cat = 'Generators';
const SHAPE_FX: GNodeDef[] = [
  { type: 'stroke', label: 'Shape stroke', cat: 'Filters', icon: 'filter', desc: 'An outline round the light shapes, inside or outside their edge (Designer’s Shape stroke)', ins: [G], out: 'gray',
    params: [num('width', 'Width', 0.005, 0.0005, 0.05), num('amount', 'Offset (− inside)', 0, -0.05, 0.05), num('soft', 'Softness', 0.001, 0.0005, 0.02), { k: 'keep', label: 'Keep the shapes', kind: 'bool', def: false } as PSpec],
    build: (g, i, p) => { const a = grey(g, i.a, 0); const o = g.tilefx('grow', a, { amount: p.amount ?? 0, outline: true, width: p.width ?? 0.005, soft: p.soft ?? 0.001, level: 0.5 }); return p.keep ? g.blend(a, o, 4) : o; } },
  { type: 'glow', label: 'Shape glow', cat: 'Filters', icon: 'filter', desc: 'A soft glow spreading out from the light shapes (Designer’s Shape glow): with Emission, neon and hot edges', ins: [A], out: 'same',
    params: [num('r', 'Size', 0.02, 0.001, 0.2), num('k', 'Intensity', 1.5, 0, 6), { k: 'only', label: 'Glow only', kind: 'bool', def: false } as PSpec],
    build: (g, i, p) => { const a = grey(g, i.a, 0); const gl = g.levels(g.blur(a, p.r ?? 0.02), 0, 1 / Math.max(0.05, p.k ?? 1.5)); return p.only ? gl : g.blend(gl, a, 4); } },
  { type: 'dropshadow', label: 'Shape drop shadow', cat: 'Filters', icon: 'filter', desc: 'The shapes over a soft shadow cast to one side, on the Background (white when nothing is linked)', ins: [{ k: 'a', label: 'Shapes', kind: 'gray' }, { k: 'bg', label: 'Background', kind: 'any', opt: true }], out: 'same',
    params: [num('angle', 'Angle', 315, 0, 360), num('dist', 'Distance', 0.02, 0, 0.2), num('r', 'Softness', 0.01, 0.001, 0.1), num('op', 'Opacity', 0.7, 0, 1)],
    build: (g, i, p) => { const a = grey(g, i.a, 0); const r = (p.angle ?? 315) * Math.PI / 180; const sh = g.xform(g.blur(a, p.r ?? 0.01), { ox: Math.cos(r) * (p.dist ?? 0.02), oy: Math.sin(r) * (p.dist ?? 0.02) });
      const bg = i.bg ?? g.constant(1); const dark = g.blend(bg, g.invert(sh), 1, p.op ?? 0.7); return g.blend(dark, a, 0, 1, a); } },
];
const FX2_NODES: GNodeDef[] = [
  { type: 'vwarp', label: 'Vector warp', cat: 'Filters', icon: 'filter', desc: 'Push each pixel by a vector map (red across, green up and down, 0.5 still), like Designer’s', ins: [A, { k: 'v', label: 'Vector map', kind: 'color' }], out: 'same',
    params: [num('amt', 'Intensity', 0.1, -1, 1)], build: (g, i, p) => g.fx2(0, grey(g, i.a), i.v ?? g.constant('#808080'), p) },
  { type: 'vmorph', label: 'Vector morph', cat: 'Filters', icon: 'filter', desc: 'Smear along a vector map in small steps, following it as it turns (Designer’s Vector morph): flowing streaks, fur flow', ins: [A, { k: 'v', label: 'Vector map', kind: 'color' }], out: 'same',
    params: [num('amt', 'Intensity', 0.1, -1, 1)], build: (g, i, p) => g.fx2(1, grey(g, i.a), i.v ?? g.constant('#808080'), p) },
  { type: 'pixelate', label: 'Pixelate', cat: 'Filters', icon: 'grid', desc: 'Big square pixels (Material Maker’s Pixelize)', ins: [A], out: 'same', params: [int('count', 'Pixels across', 32, 2, 512)], build: (g, i, p) => g.fx2(2, grey(g, i.a), undefined, p) },
  { type: 'folds', label: 'Fold creases', cat: 'Filters', icon: 'filter', desc: 'Adds straight fold lines across a height, ridges and valleys, like folded paper, cloth or a map (the filter twin of Creases)', ins: [{ k: 'a', label: 'Height', kind: 'gray', opt: true }], out: 'gray',
    params: [int('count', 'Folds', 5, 1, 12), num('amt', 'Depth', 0.4, 0, 2), num('size', 'Sharpness', 0.3, 0.02, 2, { title: 'How wide each fold is (lower: sharper)' }), num('angle', 'Angle', 0, 0, 360), num('spec', 'Angle random', 1, 0, 1), seed()],
    build: (g, i, p) => g.fx2(3, grey(g, i.a), undefined, p) },
  { type: 'settle', label: 'Dust / moss', cat: 'Filters', icon: 'gen', desc: 'Where dust, snow or moss settles on a height: on flat tops and slopes facing one way, and gathering in the hollows. Gives a mask', ins: [{ k: 'a', label: 'Height', kind: 'gray' }], out: 'gray',
    params: [num('amt', 'Amount', 0.25, 0, 1), num('angle', 'From', 90, 0, 360, { title: 'The way it comes from (90: from above, in the tile)' }), num('spec', 'In hollows', 0.5, 0, 1), num('size', 'Breakup', 0.4, 0, 1), int('count', 'Breakup scale', 6, 1, 64), seed()],
    build: (g, i, p) => { const h = grey(g, i.a); return g.fx2(4, h, g.ao(h, 0.015, 1.5), p); } },
  { type: 'edgewear', label: 'Edge wear', cat: 'Filters', icon: 'gen', desc: 'Chips and worn spots along the raised edges of a height, broken up by noise. Gives the wear mask, or the height with the chips cut in', ins: [{ k: 'a', label: 'Height', kind: 'gray' }], out: 'gray',
    params: [num('amt', 'Amount', 0.35, 0, 1), num('r', 'Edge width', 0.006, 0.001, 0.03), num('size', 'Softness', 0.3, 0, 1), int('count', 'Chip scale', 12, 1, 64), num('spec', 'Chip depth', 0.15, 0, 1, { show: (p) => p.out === 1 }),
      sel('out', 'Gives', 0, [{ v: 0, l: 'Wear mask' }, { v: 1, l: 'Chipped height' }]), seed()],
    build: (g, i, p) => { const h = grey(g, i.a); const e = g.levels(g.curvature(h, p.r ?? 0.006, 2), 0.5, 1); return g.fx2(5, e, h, p); } },
];

// ---- More Designer-style generators (engine pass gen3) and filters (fx3). Variations are their own cards with other defaults.
const outs3 = (l: string[]) => outSel(l);
const g3 = (type: string, label: string, mode: number, sub: string, desc: string, params: PSpec[]): GNodeDef => ({ type, label, cat: 'Generators', sub, icon: sub === 'Noises' ? 'gen' : 'grid', desc, ins: [], out: 'gray',
  params: [...params, seed()], build: (g, _i, p) => g.gen3(mode, p) });
/** Fibers: the same strands with other defaults (Designer's Fibers 1 and 2, and more). */
const fibers = (type: string, label: string, desc: string, d: { count: number; len: number; size: number; soft: number; angle: number; rnd: number; spec: number; n: number; out: number }) =>
  g3(type, label, 0, 'Patterns', desc, [int('count', 'Density', d.count, 1, 64), num('len', 'Length', d.len, 0.2, 4, { title: 'In grid cells' }), num('size', 'Width', d.size, 0.02, 4),
    num('soft', 'Softness', d.soft, 0, 1, { title: '0: crisp edges; up to soft, blurred strands' }), num('angle', 'Angle', d.angle, 0, 360), num('rnd', 'Angle random', d.rnd, 0, 1),
    num('spec', 'Waviness', d.spec, 0, 2), int('n', 'Layers', d.n, 1, 3), sel('out', 'Blending', d.out, [{ v: 0, l: 'Max (brightest wins)' }, { v: 1, l: 'Add (strands build up)' }])]);
const GEN3_NODES: GNodeDef[] = [
  fibers('fibers1', 'Fibers 1', 'Soft, blurred strands lying one way (Designer’s Fibers 1): brushed metal grain, soft fabric, wood figure', { count: 6, len: 2.2, size: 0.8, soft: 1, angle: 30, rnd: 0.08, spec: 0, n: 3, out: 1 }),
  fibers('fibers2', 'Fibers 2', 'Many thin crisp strands lying one way (Designer’s Fibers 2): straw, grass, hair, scratches on a brushed surface', { count: 20, len: 2, size: 0.3, soft: 0, angle: 90, rnd: 0.15, spec: 0.1, n: 3, out: 0 }),
  fibers('fibers3', 'Fibers: wavy hair', 'Long waving strands, soft edged: hair, fur flow, combed grass', { count: 14, len: 2, size: 0.3, soft: 0.3, angle: 80, rnd: 0.1, spec: 0.8, n: 3, out: 0 }),
  fibers('fibers4', 'Fibers: felt', 'Short strands every way, building up: felt, paper pulp, wool', { count: 20, len: 1.2, size: 0.25, soft: 0.5, angle: 0, rnd: 1, spec: 0.6, n: 3, out: 1 }),
  fibers('fibers5', 'Fibers: streaks', 'Long thin streaks in one direction, softly faded: brushed metal, rain streaks, wood grain lines', { count: 32, len: 3.5, size: 0.08, soft: 0.6, angle: 90, rnd: 0.02, spec: 0, n: 3, out: 1 }),
  g3('weave2', 'Weave 2 (cords)', 1, 'Patterns', 'Cords side by side, each a row of slanted strands (Designer’s Weave 2): rope, braid, knitted cords',
    [int('count', 'Cords', 8, 1, 64), num('len', 'Strands per cord length', 2, 0.5, 8), num('size', 'Cord width', 0.9, 0.1, 1), num('rnd', 'Slant', 0.6, 0, 2), { k: 'spec', label: 'Alternate direction', kind: 'bool', def: true } as PSpec, outs3(['Height', 'Mask', 'Random per strand'])]),
  g3('cube3d', 'Cube 3D', 2, 'Patterns', 'Stacked cubes seen from above at an angle (Designer’s Cube 3D): an isometric illusion, tiled floors',
    [int('count', 'Amount', 6, 1, 64), num('soft', 'Gap', 0.1, 0, 1), num('spec', 'Shading', 1, 0, 1, { title: 'How much darker the two sides are than the top' }), outs3(['Shading', 'Mask', 'Random per face'])]),
  g3('waveform', 'Waveform', 3, 'Patterns', 'Wavy lines across, each at its own phase (Designer’s Waveform): water lines, contour patterns, stylized wood',
    [int('count', 'Lines', 8, 1, 128), num('len', 'Waves across', 2, 1, 32), num('spec', 'Amplitude', 0.5, 0, 2), num('size', 'Thickness', 0.15, 0.01, 1), num('soft', 'Softness', 0, 0, 1), num('rnd', 'Phase random', 1, 0, 1), outs3(['Height', 'Mask', 'Random per line'])]),
  g3('spiral', 'Spiral', 4, 'Shapes', 'Spiral arms from the middle of each cell',
    [int('count', 'Tiling', 1, 1, 32), int('n', 'Arms', 2, 1, 16), num('len', 'Turns', 3, 0, 20), num('size', 'Thickness', 0.5, 0.02, 1), num('soft', 'Softness', 0.1, 0, 1), ...STRETCH()]),
  g3('crosshatch', 'Crosshatch', 5, 'Patterns', 'Sets of lines crossing (two diagonals, then across and up): engraving, sketchy shading, grille',
    [int('count', 'Lines', 16, 1, 128), int('n', 'Line sets', 2, 1, 4), num('size', 'Thickness', 0.3, 0.02, 1), num('soft', 'Softness', 0.2, 0, 1), num('rnd', 'Irregularity', 0.4, 0, 1)]),
  g3('bubbles', 'Bubbles', 6, 'Patterns', 'Round bubbles of random size, as rings or domes: foam, soap, cells, rust blisters',
    [int('count', 'Scale', 6, 1, 64), num('len', 'Size', 0.6, 0.05, 2), num('rnd', 'Size random', 0.6, 0, 1), { k: 'spec', label: 'Rings (not domes)', kind: 'bool', def: true } as PSpec, num('size', 'Ring width', 0.3, 0.02, 1, { show: (p) => !!p.spec }), ...STRETCH()]),
  g3('rings', 'Rings', 7, 'Shapes', 'Concentric rings in each cell: targets, tree rings, ripples',
    [int('count', 'Tiling', 1, 1, 32), int('n', 'Rings', 6, 1, 64), num('size', 'Width', 0.5, 0.02, 1), num('soft', 'Softness', 0.1, 0, 1), num('rnd', 'Brightness random', 0.3, 0, 1), ...STRETCH(), outs3(['Height', 'Mask', 'Random per ring'])]),
  g3('mosaic', 'Mosaic', 8, 'Patterns', 'Squares split in four at random, a few times over (quadtree tiles): sci-fi panels, mosaic floors, greebles',
    [int('count', 'Amount', 4, 1, 32), int('n', 'Splits', 3, 0, 5), num('rnd', 'Split chance', 0.6, 0, 1), num('size', 'Gap', 0.5, 0, 4), num('soft', 'Bevel', 0.5, 0, 4), outs3(['Height', 'Mask', 'Random per tile'])]),
  g3('knit', 'Knit', 9, 'Patterns', 'Columns of V stitches: knitted fabric, sweaters',
    [int('count', 'Columns', 12, 1, 64), num('len', 'Rows per column width', 1.2, 0.3, 4), num('size', 'Stitch width', 0.8, 0.1, 1.5), num('spec', 'V depth', 0.5, 0, 1.5), outs3(['Height', 'Mask', 'Random per stitch'])]),
];
const IN2 = (k: string, label: string, kind: 'gray' | 'color' | 'any' = 'gray', opt = true): GIn => ({ k, label, kind, opt });
const f3 = (type: string, label: string, mode: number, desc: string, ins: GIn[], params: PSpec[], out: Sock | 'same' = 'same', cat: GNodeDef['cat'] = 'Filters', pre?: (p: any) => any): GNodeDef => ({ type, label, cat, icon: 'filter', desc, ins, out, params,
  build: (g, i, p) => g.fx3(mode, grey(g, i.a, mode === 9 || mode === 10 || mode === 11 ? 0 : 0.5), i.b, pre ? pre(p) : p) });
const FX3_NODES: GNodeDef[] = [
  f3('mdwarp', 'Multi-directional warp', 0, 'Pushes the input along several directions at once by the Intensity input (Designer’s Multi-directional warp): grain, smears, stretched noise. Average, brightest, darkest, or one after another (Chain)',
    [A, IN2('b', 'Intensity')], [num('amt', 'Intensity', 0.05, -0.5, 0.5), int('n', 'Directions', 4, 1, 16), num('angle', 'Angle', 0, 0, 360), sel('out', 'Mode', 0, ['Average', 'Max', 'Min', 'Chain'].map((l, v) => ({ v, l }))),
      num('size', 'Smoothing', 0.3, 0, 1, { title: 'Samples along each push (not for Chain): smoother but slower' })]),
  f3('nudwarp', 'Non-uniform directional warp', 13, 'Pushes the input one way, the direction turned by the Angle map (black 0°, white a full turn)', [A, IN2('b', 'Angle map')], [num('amt', 'Intensity', 0.05, -0.5, 0.5), num('angle', 'Angle', 0, 0, 360)]),
  f3('nublur', 'Non-uniform blur', 1, 'A blur whose size follows the Blur map (white: the full size): depth of field, softening some parts only', [A, IN2('b', 'Blur map')], [num('amt', 'Size', 0.03, 0, 0.3), num('spec', 'Anisotropy', 0, 0, 0.95), num('angle', 'Angle', 0, 0, 360)]),
  f3('anisoblur', 'Anisotropic blur', 1, 'A blur stretched one way (Designer’s Anisotropic blur): brushed metal, streaks', [A], [num('amt', 'Size', 0.04, 0, 0.3), num('spec', 'Anisotropy', 0.85, 0, 0.98), num('angle', 'Angle', 0, 0, 360)]),
  f3('zoomblur', 'Radial blur (zoom)', 2, 'Streaks toward a point (it does not tile at the edges)', [A], [num('amt', 'Amount', 0.2, -1, 1), num('cx', 'Center X', 0.5, 0, 1), num('cy', 'Center Y', 0.5, 0, 1)]),
  f3('spinblur', 'Spin blur', 3, 'Smeared round a point', [A], [num('amt', 'Angle', 20, 0, 360), num('cx', 'Center X', 0.5, 0, 1), num('cy', 'Center Y', 0.5, 0, 1)], 'same', 'Filters', (p) => ({ ...p, amt: (p.amt ?? 20) * Math.PI / 180 })),
  f3('c2p', 'Cartesian to polar', 4, 'Wraps the tile round its middle: stripes become rays, a row becomes a ring (Designer’s Cartesian to polar)', [A], [num('angle', 'Rotation', 0, 0, 360)]),
  f3('p2c', 'Polar to cartesian', 5, 'Unwraps a round picture into rows (the opposite of Cartesian to polar)', [A], [num('angle', 'Rotation', 0, 0, 360)]),
  f3('distance', 'Distance', 6, 'How far each pixel is from the light shapes, out to a maximum (Designer’s Distance): glows, outlines, falloffs, fills between shapes', [{ k: 'a', label: 'Mask', kind: 'gray' }],
    [num('amt', 'Max distance', 0.08, 0.002, 0.5), sel('out', 'Gives', 0, [{ v: 0, l: 'Falloff (white at the shapes)' }, { v: 1, l: 'Distance (black at the shapes)' }])], 'gray'),
  f3('hselect', 'Histogram select', 7, 'Turns one band of grays white and the rest black (Designer’s Histogram select)', [A], [num('spec', 'Position', 0.5, 0, 1), num('size', 'Range', 0.2, 0, 1), num('soft', 'Contrast falloff', 0.1, 0, 1)], 'gray'),
  f3('replcolor', 'Replace color', 8, 'Shifts the colors near one color toward another, keeping their shading (Designer’s Replace color)', [C],
    [col('c1', 'Source color', '#808080'), col('c2', 'Target color', '#c03020'), num('size', 'Tolerance', 0.2, 0, 1.8), num('soft', 'Softness', 0.15, 0, 1)], 'color'),
  f3('ninvert', 'Normal invert', 9, 'Flips a normal map’s green (OpenGL ↔ DirectX), red, or both', [{ k: 'a', label: 'Normal', kind: 'color' }], [sel('out', 'Flip', 0, ['Green (Y)', 'Red (X)', 'Both'].map((l, v) => ({ v, l })))], 'color', 'Channels'),
  f3('nnorm', 'Normal normalize', 10, 'Makes every normal one long again (after blending or blurring normals)', [{ k: 'a', label: 'Normal', kind: 'color' }], [], 'color', 'Channels'),
  f3('nint', 'Normal intensity', 11, 'Makes a normal map’s slopes stronger or flatter', [{ k: 'a', label: 'Normal', kind: 'color' }], [num('amt', 'Intensity', 1, 0, 8)], 'color', 'Channels'),
  f3('graddyn', 'Gradient dynamic', 12, 'Colors a gray from a row of another picture used as the gradient (Designer’s Gradient map, dynamic)', [{ k: 'a', label: 'In', kind: 'gray' }, IN2('b', 'Gradient', 'color', false)], [num('spec', 'Row', 0.5, 0, 1, { title: 'Which row of the Gradient input to read' })], 'color'),
  f3('dissolve', 'Dissolve', 14, 'The Foreground over the Background in random specks, more as the opacity goes up', [{ k: 'a', label: 'Background', kind: 'any' }, IN2('b', 'Foreground', 'any')], [num('amt', 'Opacity', 0.5, 0, 1), num('size', 'Speck size', 0, 0, 1)], 'same', 'Blend'),
  f3('pinch', 'Pinch / bulge', 15, 'Pulls the middle in (pinch) or pushes it out (bulge) round a point', [A], [num('amt', 'Amount', 0.5, -1, 1, { title: 'Above 0: bulge; below 0: pinch' }), num('size', 'Radius', 0.4, 0.02, 1), num('cx', 'Center X', 0.5, 0, 1), num('cy', 'Center Y', 0.5, 0, 1)]),
  f3('ripple', 'Ripple', 16, 'Waves pushing the input back and forth (whole waves across keep the tile seamless)', [A], [num('amt', 'Amount', 0.01, 0, 0.2), int('n', 'Waves', 4, 1, 64), num('angle', 'Angle', 0, 0, 360)]),
  f3('tilerand', 'Tile random offset', 17, 'Cuts the input in tiles and moves each one at random (breaks up a repeat)', [A], [int('n', 'Tiles', 4, 1, 32), num('amt', 'Amount', 1, 0, 1), { k: 'out', label: 'Keep on the tile grid', kind: 'bool', def: false } as PSpec], 'same', 'Filters', (p) => ({ ...p, out: p.out ? 1 : 0 })),
];

// ---- Sub-graphs: a node that holds a graph of its own. Inside, Input nodes are what is linked into it (in1…in8) and
// Result nodes what it gives; the node gives its first Result, and a "Sub-graph result" node linked after it another.
export const SUB_SLOTS = ['in1', 'in2', 'in3', 'in4', 'in5', 'in6', 'in7', 'in8'];
export const subIns = (sg: GraphDoc | undefined): GNode[] => (sg?.nodes || []).filter((n) => n.type === 'subin').sort((a, b) => SUB_SLOTS.indexOf(a.p.k) - SUB_SLOTS.indexOf(b.p.k));
export const subOuts = (sg: GraphDoc | undefined): GNode[] => (sg?.nodes || []).filter((n) => n.type === 'subout').sort((a, b) => a.y - b.y || a.id - b.id);
/** An empty sub-graph: one input straight into one result. */
export function newSubGraph(): GraphDoc {
  const d: GraphDoc = { nodes: [], links: [], next: 1 };
  const a = newNode(d, 'subin', 0, 0, { k: 'in1' }); const o = newNode(d, 'subout', 320, 0); d.links.push({ from: a.id, to: o.id, in: 'a' }); return d;
}
const SUB_NODES: GNodeDef[] = [
  { type: 'sub', label: 'Sub-graph', cat: 'Sub', icon: 'nodes', desc: 'A graph inside a node: open it to edit what is inside. Its Input nodes are this node’s inputs, its Result nodes what it gives',
    ins: SUB_SLOTS.map((k, i) => ({ k, label: 'Input ' + (i + 1), kind: 'any' as Sock, opt: true })), out: 'same', params: [],
    build: (g, i, p) => { const sg = p.graph as GraphDoc | undefined; const outs = subOuts(sg); const o = outs[p.out || 0] || outs[0]; if (!sg || !o) return g.constant(0);
      return compileGraph(sg, g, [o.id], i).nodes.get(o.id) ?? g.constant(0); } },
  { type: 'subpick', label: 'Sub-graph result', cat: 'Sub', icon: 'nodes', desc: 'Another result of the sub-graph linked into it (a sub-graph node gives its first Result; this one picks any of them)',
    ins: [{ k: 'a', label: 'Sub-graph', kind: 'any' }], out: 'same', params: [], build: (g, i) => i.a ?? g.constant(0) },
  { type: 'subin', label: 'Input', cat: 'Sub', icon: 'chevron', desc: 'Inside a sub-graph: what is linked into the sub-graph node’s input. Not linked there, it gives the value set here',
    ins: [], out: 'same', params: [{ k: 'label', label: 'Name', kind: 'text', def: '' } as PSpec, sel('kind', 'Takes', 'gray', [{ v: 'gray', l: 'Gray' }, { v: 'color', l: 'Color' }]),
      num('def', 'Value when not linked', 0.5, 0, 1, { show: (p) => p.kind !== 'color' }), col('defc', 'Color when not linked', '#808080', { show: (p) => p.kind === 'color' })],
    build: (g, _i, p, ctx) => ctx?.ext?.[p.k] ?? (p.kind === 'color' ? g.constant(p.defc || '#808080') : g.constant(p.def ?? 0.5)) },
  { type: 'subout', label: 'Result', cat: 'Sub', icon: 'chevron', desc: 'Inside a sub-graph: what the sub-graph node gives. With several, the top one is the node’s own output',
    ins: [A], out: 'same', params: [{ k: 'label', label: 'Name', kind: 'text', def: '' } as PSpec], build: (g, i) => i.a ?? g.constant(0) },
];
/** A node's inputs as they are now: a sub-graph's are the Input nodes inside it. */
export function insOf(n: GNode): GIn[] {
  if (n.type !== 'sub') return NODE_BY.get(n.type)?.ins || [];
  return subIns(n.p.graph).map((x, i) => ({ k: x.p.k, label: x.name || x.p.label || 'Input ' + (i + 1), kind: (x.p.kind === 'color' ? 'color' : 'gray') as Sock, opt: true }));
}

const FORMULA_NODE: GNodeDef = { type: 'formula', label: 'Formula', cat: 'Adjust', icon: 'svCode', desc: 'Your own math for every pixel: type a formula from up to four inputs, the position and four sliders (like Designer’s Pixel processor). Combine heights, make masks, bend values, draw patterns',
  ins: ['a', 'b', 'c', 'd'].map((k) => ({ k, label: k, kind: 'any' as const, opt: true })), out: 'same', params: [
    ...[1, 2, 3, 4].map((x) => num('k' + x, 'k' + x, 0.5, 0, 1, { title: 'The slider k' + x + ' of the formula' })),
    { k: 'clamp', label: 'Keep within 0 to 1', kind: 'bool', def: true }, sel('kind', 'Gives', 'auto', [{ v: 'auto', l: 'Automatic' }, { v: 'gray', l: 'Gray' }, { v: 'color', l: 'Color' }], { title: 'Automatic: a color when an input is one, or the formula makes one with rgb( )' }), seed()],
  build: (g, i, p) => formula(g, i, p) };
const PICK_NODE: GNodeDef = { type: 'pick', label: 'Other output', cat: 'Channels', icon: 'sort', desc: 'Another output of the card linked into it, with the same settings: an Erosion’s flow map beside its height, a Water level’s color, height and roughness, a Flood fill’s color beside its gray',
  ins: [A], out: 'same', params: [], build: (g, i) => i.a ?? g.constant(0) };
export const NODES: GNodeDef[] = [
  // inputs
  { type: 'color', label: 'Color', cat: 'Inputs', icon: 'palette', desc: 'One color', ins: [], out: 'color', params: [col('c', 'Color', '#8a8a8a')], build: (g, _i, p) => g.constant(p.c || '#8a8a8a') },
  { type: 'value', label: 'Value', cat: 'Inputs', icon: 'levels', desc: 'One gray value', ins: [], out: 'gray', params: [num('v', 'Value', 0.5, 0, 1)], build: (g, _i, p) => g.constant(+(p.v ?? 0.5)) },
  { type: 'image', label: 'Image', cat: 'Inputs', icon: 'texture', desc: 'An image from the Library or your computer, repeated across the tile', ins: [], out: 'color',
    params: [int('rep', 'Repeat', 1, 1, 16), { k: 'tile', label: 'Hide the seams', kind: 'bool', def: false, title: 'Blend the image across the tile edges so it repeats without a line' }],
    build: (g, _i, p) => { let im = g.image(p.picUrl ? getTex(p.picUrl) : null, [p.rep || 1, p.rep || 1]); if (p.tile) im = g.seam(im, 0.18, 0.6); return im; } },
  { type: 'svg', label: 'SVG', cat: 'Inputs', icon: 'path', desc: 'An SVG drawing, drawn exactly as a browser draws it (fills, strokes, gradients, blur, text). Draw and edit it in the SVG editor window (Properties › SVG editor…: pen, shapes, live corners, shape builder, booleans), open its code, or load a file', ins: [], out: 'color',
    params: [sel('res', 'Resolution', 2048, [512, 1024, 2048, 4096].map((v) => ({ v, l: v + ' px' }))), sel('out', 'Gives', 0, [{ v: 0, l: 'Color' }, { v: 1, l: 'Alpha (coverage as gray)' }]),
      sel('fit', 'Fit', 'meet', [{ v: 'meet', l: 'Keep proportions' }, { v: 'stretch', l: 'Stretch to the tile' }]), { k: 'bgOn', label: 'Background color', kind: 'bool', def: false }, col('bg', 'Background', '#000000', { show: (p) => !!p.bgOn })],
    build: (g, _i, p) => g.image(svgTexture(svgOf({ type: 'svg', p }), { size: p.res || 2048, bg: p.bgOn ? p.bg || '#000000' : null, alpha: p.out === 1, fit: p.fit === 'stretch' ? 'stretch' : 'meet' })) },
  { type: 'material', label: 'Material channel', cat: 'Inputs', icon: 'sphere', desc: 'One channel of a procedural material', ins: [], out: 'same',
    params: [sel('procId', 'Material', 'bricks', []), sel('ch', 'Channel', 'color', CHS.map((c) => ({ v: c, l: ({ color: 'Base color', rough: 'Roughness', metal: 'Metallic', height: 'Height', ao: 'Occlusion' } as any)[c] }))), int('rep', 'Repeat', 1, 1, 16)],
    build: (g, _i, p) => { const L = newLayer('material'); Object.assign(L.p, { src: 'proc', procId: p.procId, rep: p.rep || 1 }); const o = sourceOf(g, L); return o[(p.ch || 'color') as Ch] ?? g.constant(p.ch === 'color' ? '#808080' : 0.5); } },
  // generators: one card per generator; they share this node type
  { type: 'gradient', label: 'Gradient', cat: 'Generators', icon: 'gen', desc: 'Linear, mirrored, axial, radial or circular gradients, turned and repeated', ins: [], out: 'gray',
    params: [sel('mode', 'Kind', 0, ['Linear', 'Linear, mirrored', 'Linear, edges', 'Axial', 'Radial', 'Circular (angle)', 'Square', 'Diamond', 'Spiral', 'Conical, mirrored', 'Smooth (S curve)', 'Sine waves', 'Steps'].map((l, v) => ({ v, l }))), num('rot', 'Rotation', 0, 0, 360), int('rep', 'Repeat', 1, 1, 16)],
    build: (g, _i, p) => g.gradient(p.mode || 0, p.rot ?? 0, p.rep ?? 1) },
  { type: 'shape', label: 'Shape', cat: 'Generators', icon: 'gen', desc: 'One shape (square, disc, bell, cone, pyramid…), or a grid of them', ins: [], out: 'gray',
    params: [sel('mode', 'Shape', 1, ['Square', 'Disc', 'Paraboloid', 'Bell', 'Gaussian', 'Cone', 'Pyramid', 'Thorn', 'Gradation', 'Waves', 'Capsule', 'Crescent', 'Ring', 'Star', 'Cross', 'Diamond', 'Polygon', 'Heart', 'Hemisphere', 'Rounded square', 'Triangle', 'Torus (round ring)', 'Dome square'].map((l, v) => ({ v, l }))),
      int('tile', 'Tiling', 1, 1, 32), num('size', 'Size', 0.8, 0.05, 2), ...STRETCH(), num('rot', 'Rotation', 0, 0, 360),
      int('waves', 'Waves / points / sides', 4, 1, 16, { show: (p) => [9, 13, 16].includes(p.mode ?? 1), title: 'Waves: how many; Star: points; Polygon: sides' }),
      num('thk', 'Thickness', 0.3, 0.02, 1, { show: (p) => [12, 14, 19, 21].includes(p.mode ?? 1), title: 'Ring and torus width, the cross’s arms, the rounded square’s corners' })],
    build: (g, _i, p) => g.shape(p.mode ?? 1, { tile: p.tile, size: p.size, rot: p.rot, v: p.waves, thk: p.thk, sx: p.sx, sy: p.sy }) },
  ...TILE_NODES, WEAVE_NODE, SPLATTER_NODE, ...PATX_NODES, CREASES_NODE, ...GENX_NODES, LAVA_NODE, ...GEN3_NODES,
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
    params: [sel('ch', 'Channel', 0, [{ v: 0, l: 'Red' }, { v: 1, l: 'Green' }, { v: 2, l: 'Blue' }, { v: 3, l: 'Alpha' }, { v: 4, l: 'Brightness' }])], build: (g, i, p) => g.levels(i.a ?? g.constant('#808080'), 0, 1, { ch: p.ch ?? 0 }) },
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
  { type: 'transform', label: 'Transformation 2D', cat: 'Filters', icon: 'gzMove', desc: 'Move, turn, stretch, skew and mirror, with tiling or a matte color around (Designer’s Transformation 2D). Edit it with the frame in the 2D view', ins: [A], out: 'same', params: XFORM_PARAMS,
    build: (g, i, p) => g.xform(grey(g, i.a), { ox: p.ox, oy: p.oy, rot: p.rot, sx: (p.sx || 1) * (p.mx ? -1 : 1), sy: (p.sy || 1) * (p.my ? -1 : 1), kx: p.kx, ky: p.ky, tiling: p.tiling ?? 3, near: p.filt === 1, matte: p.matte || '#000000' }) },
  { type: 'curv', label: 'Edges / cavities', cat: 'Filters', icon: 'filter', desc: 'Where a height bends up (edges) or down (cavities)', ins: [{ k: 'a', label: 'Height', kind: 'gray' }], out: 'gray',
    params: [sel('mode', 'Find', 0, [{ v: 0, l: 'Edges' }, { v: 1, l: 'Cavities' }]), num('r', 'Radius', 0.004, 0.0005, 0.03), num('str', 'Strength', 1.5, 0.1, 6)],
    build: (g, i, p) => { const c = g.curvature(grey(g, i.a), p.r ?? 0.004, p.str ?? 1.5); return p.mode === 1 ? g.levels(c, 0, 0.5, { invert: true }) : g.levels(c, 0.5, 1); } },
  { type: 'aonode', label: 'Occlusion from height', cat: 'Filters', icon: 'sphere', desc: 'Dark in the low, enclosed places of a height', ins: [{ k: 'a', label: 'Height', kind: 'gray' }], out: 'gray',
    params: [num('r', 'Radius', 0.012, 0.002, 0.05), num('str', 'Strength', 1, 0, 3)], build: (g, i, p) => g.ao(grey(g, i.a), p.r ?? 0.012, p.str ?? 1) },
  { type: 'reroute', label: 'Reroute', cat: 'Channels', icon: 'dot', desc: 'A dot on a wire to bend it round other cards: what comes in goes out unchanged', ins: [{ k: 'a', label: 'In', kind: 'any' }], out: 'same', params: [], build: (g, i) => i.a ?? g.constant(0.5) },
  { type: 'normal', label: 'Normal from height', cat: 'Filters', icon: 'meshmaps', desc: 'A normal map from a height', ins: [{ k: 'a', label: 'Height', kind: 'gray' }], out: 'color',
    params: [num('str', 'Strength', 1, 0, 8)], build: (g, i, p) => g.normal(grey(g, i.a), p.str ?? 1) },
  NCOMBINE_NODE, ...FLOOD_NODES, ...SHAPE_FX, ...FX2_NODES, ...FX3_NODES, ...SIM_NODES, FORMULA_NODE, PICK_NODE, ...SPLINE_NODES, ...SUB_NODES,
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
  { type: 'output', label: 'Material output', cat: 'Output', icon: 'sphere', desc: 'The channels the graph makes (the ones not linked keep the material under the Graph layer)', ins: OUT_INS.map((o) => ({ k: o.k, label: o.label, kind: o.kind, opt: true })), out: null, params: outParams(), build: (g) => g.constant(0) },
];
export const NODE_BY = new Map(NODES.map((d) => [d.type, d]));
// the material list for Material channel nodes (filled in when the procedural materials are known)
export function setMaterialChoices(opts: { v: string; l: string }[]) { const s = NODE_BY.get('material')!.params[0]; s.opts = opts; if (opts.length && !opts.some((o) => o.v === s.def)) s.def = opts[0].v; }

/** The settings behind an Other output node: the card it reads (through Reroute dots) and that card's "Gives" / "Output"
 *  setting; undefined when nothing fitting is linked. */
export function pickSource(d: GraphDoc, n: GNode): { src: GNode; spec: PSpec } | undefined {
  let l = linkInto(d, n.id, 'a'); let src = l && d.nodes.find((x) => x.id === l!.from); let hops = 0;
  while (src && (src.type === 'reroute' || muteLink(d, src)) && hops++ < 100) { l = muteLink(d, src) || linkInto(d, src.id, 'a'); src = l && d.nodes.find((x) => x.id === l!.from); }
  const def = src && NODE_BY.get(src.type); const spec = def?.params.find((s) => s.k === 'out' && s.kind === 'select'); return src && spec && def!.out && def!.out !== 'spline' ? { src, spec } : undefined;
}
/** Has the card several outputs to choose from (so an Other output card can read it)? */
export const canPick = (d: GraphDoc, n: GNode) => { if (n.type === 'pick') return !!pickSource(d, n); const def = NODE_BY.get(n.type); return !!def && !!def.out && def.out !== 'spline' && def.params.some((s) => s.k === 'out' && s.kind === 'select'); };
/** The source as if its own output setting were the one picked. */
const pickedNode = (n: GNode, s: { src: GNode; spec: PSpec }): GNode => ({ ...s.src, p: { ...s.src.p, out: s.spec.opts!.some((o) => o.v === n.p.out) ? n.p.out : s.spec.opts![Math.min(1, s.spec.opts!.length - 1)].v } });
/** A node's title: its own name, a generator's name, or its type. */
export function nodeTitle(n: GNode) { return n.name || ((n.type === 'subin' || n.type === 'subout') && n.p.label ? n.p.label : '') || (n.type === 'gen' ? GEN_BY.get(n.p.gen?.id)?.name || 'Generator' : NODE_BY.get(n.type)?.label || n.type); }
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
  let n = d.nodes.find((x) => x.id === id); let def = n && NODE_BY.get(n.type); if (!n || !def) return 'gray';
  const ml = muteLink(d, n); if (ml) { if (seen.has(id)) return 'gray'; seen.add(id); return outKind(d, ml.from, seen); }
  if (n.type === 'pick') { const s = pickSource(d, n); if (s) { n = pickedNode(n, s); id = n.id; def = NODE_BY.get(n.type)!; } }
  if (def.out === 'gray' || def.out === 'color' || def.out === 'spline') return def.out;
  if (SIM_KIND[n.type]) { const k = SIM_KIND[n.type](n.p.out ?? 0); if (k !== 'in') return k; const l = linkInto(d, id, 'a'); return l ? outKind(d, l.from, new Set([...seen, id])) : 'gray'; }
  if (n.type === 'formula') { if (n.p.kind === 'gray' || n.p.kind === 'color') return n.p.kind; const c = compileFormula(String(n.p.f ?? FORMULA_DEF)); if ('rgb' in c && c.rgb) return 'color'; if (seen.has(id)) return 'gray'; const s2 = new Set([...seen, id]); return def.ins.some((x) => { const l = linkInto(d, id, x.k); return l && outKind(d, l.from, s2) === 'color'; }) ? 'color' : 'gray'; }
  if (n.type === 'material') return n.p.ch === 'color' ? 'color' : 'gray';
  if (n.type === 'lava') return n.p.out === 2 || n.p.out === 3 ? 'color' : 'gray';
  if (n.type === 'subin') return n.p.kind === 'color' ? 'color' : 'gray';
  if (n.type === 'sub') { const sg = n.p.graph as GraphDoc | undefined; const outs = subOuts(sg); const o = outs[n.p.out || 0] || outs[0]; return sg && o ? outKind(sg, o.id) : 'gray'; }
  if (n.type === 'subpick') { const l = linkInto(d, id, 'a'); const src = l && d.nodes.find((x) => x.id === l.from); if (src?.type !== 'sub') return l ? outKind(d, l.from, seen) : 'gray'; const sg = src.p.graph as GraphDoc; const outs = subOuts(sg); const o = outs[n.p.out || 0] || outs[0]; return o ? outKind(sg, o.id) : 'gray'; }
  if (n.type === 'floodfill' || n.type === 'ffmapper') { const o = n.p.out ?? (n.type === 'ffmapper' ? 5 : 0); if (o === 1 || o === 4) return 'color'; if (o !== 5) return 'gray'; const l = linkInto(d, id, 'p'); return l ? outKind(d, l.from, seen) : 'gray'; }
  if (seen.has(id)) return 'gray'; seen.add(id);
  const first = def.ins.find((x) => x.kind === 'any') || def.ins[0];
  const l = first && linkInto(d, id, first.k); if (!l) return 'gray';
  if (n.type === 'blend') { const b = linkInto(d, id, 'b'); const ka = outKind(d, l.from, seen); return ka === 'color' || (b && outKind(d, b.from, seen) === 'color') ? 'color' : 'gray'; }
  return outKind(d, l.from, seen);
}

/** Compile a graph into the engine graph. Returns each node's engine node (built only for what reaches the output,
 *  or for `want`, such as the nodes whose pictures are shown) and the output channels. */
export function compileGraph(d: GraphDoc, g: Graph, want: number[] = [], ext?: Record<string, number | undefined>) {
  const done = new Map<number, number>(); const busy = new Set<number>();
  // a spline where a picture is wanted: its Preview (thin lines and points), made once per spline
  const prevs = new Map<number, number>();
  const img = (v: number | undefined) => { if (!isSpl(v)) return v; let r = prevs.get(v); if (r == null) { const sv = splOf(v); r = previewSplines(g, sv, (sv as any).pv || {}); prevs.set(v, r); } return r; };
  /** the engine passes each card adds itself (first, one past the last): for the per-card timing */
  const own = new Map<number, [number, number]>();
  // a sub-graph is compiled once, with all its results (the node gives one, Sub-graph result nodes the others)
  const subs = new Map<number, Map<number, number>>();
  const subResult = (n: GNode, out: number): number | undefined => {
    const sg = n.p.graph as GraphDoc | undefined; const outs = subOuts(sg); const o = outs[out] || outs[0]; if (!sg || !o) return g.constant(0);
    let got = subs.get(n.id);
    if (!got) {
      const ins: Record<string, number | undefined> = {};
      for (const s of insOf(n)) { const l = linkInto(d, n.id, s.k); let v = img(l ? build(l.from) : undefined); if (v != null && s.kind === 'gray' && outKind(d, l!.from) === 'color') v = g.levels(v, 0, 1, { ch: 4 }); ins[s.k] = v; }
      const g0 = g.nodes.length; got = compileGraph(sg, g, outs.map((x) => x.id), ins).nodes; subs.set(n.id, got); own.set(n.id, [g0, g.nodes.length]);
    }
    return got.get(o.id);
  };
  const inputs = (n: GNode) => {
    const ins: Record<string, number | undefined> = {};
    for (const s of insOf(n)) {
      const l = linkInto(d, n.id, s.k); let v = l ? build(l.from) : undefined;
      // splines only into spline inputs (anything else gets the spline's preview picture)
      if (s.kind === 'spline') { if (!isSpl(v)) v = undefined; } else v = img(v);
      // a color into a gray input: its brightness
      if (v != null && s.kind === 'gray' && outKind(d, l!.from) === 'color') v = g.levels(v, 0, 1, { ch: 4 });
      ins[s.k] = v;
    }
    return ins;
  };
  const build = (id: number): number | undefined => {
    if (done.has(id)) return done.get(id); if (busy.has(id)) return undefined;   // a loop (should not happen)
    const n = d.nodes.find((x) => x.id === id); const def = n && NODE_BY.get(n.type); if (!n || !def || !def.out) return undefined;
    busy.add(id);
    const ml = muteLink(d, n); if (ml) { const r = build(ml.from); busy.delete(id); if (r != null) done.set(id, r); return r; }
    // another output of the card linked into it: that card's inputs, built once more with the other output chosen
    if (n.type === 'pick') { const s = pickSource(d, n); if (s) { const sd = NODE_BY.get(s.src.type)!; const ins = inputs(s.src); const f0 = sd.ins[0] && linkInto(d, s.src.id, sd.ins[0].k); const g0 = g.nodes.length;
      const r = sd.build(g, ins, pickedNode(n, s).p, { color: !!f0 && outKind(d, f0.from) === 'color', ext }); busy.delete(id); done.set(id, r); own.set(id, [g0, g.nodes.length]); return r; } }
    // another result of a sub-graph: built from that sub-graph with the same inputs
    if (n.type === 'subpick') { const l = linkInto(d, id, 'a'); const src = l && d.nodes.find((x) => x.id === l.from);
      if (src?.type === 'sub' && !muteLink(d, src)) { const r = subResult(src, n.p.out || 0); busy.delete(id); if (r != null) done.set(id, r); return r; } }
    if (n.type === 'sub') { const r = subResult(n, n.p.out || 0); busy.delete(id); if (r != null) done.set(id, r); return r; }
    const ins = inputs(n);
    const first = def.ins[0] && linkInto(d, id, def.ins[0].k);
    const g0 = g.nodes.length;
    const r = def.build(g, ins, n.p, { color: !!first && outKind(d, first.from) === 'color', ext }); busy.delete(id); done.set(id, r); own.set(id, [g0, g.nodes.length]); return r;
  };
  const out: Partial<Record<OutKey, number>> = {};
  const o = d.nodes.find((x) => x.type === 'output');
  if (o) for (const s of OUT_INS) {
    const P = o.p; if (!outOn(P, s.k)) continue;
    const l = linkInto(d, o.id, s.k);
    if (!l) { if (P?.['un_' + s.k] === 'value') out[s.k] = s.k === 'normal' ? g.constant(OUT_VAL.normal) : g.constant(P['val_' + s.k] ?? OUT_VAL[s.k]); continue; }
    let v = img(build(l.from)); if (v == null) continue;
    if (s.kind === 'gray' && outKind(d, l.from) === 'color') v = g.levels(v, 0, 1, { ch: 4 });
    if (s.k === 'rough' && P?.glossIn) v = g.invert(v);
    if (s.k === 'normal' && P?.nfmt === 'dx') v = g.chInvert(v, [0, 1, 0]);
    out[s.k] = v;
  }
  for (const id of want) build(id);
  const nodes = new Map<number, number>(); for (const [k, v] of done) { const x = img(v); if (x != null) nodes.set(k, x); }
  return { out, nodes, own };
}
/** The graph at `path` (sub-graph node ids from the root down) and, built into `g`, what feeds its Input nodes there. */
export function graphAt(root: GraphDoc, path: number[], g?: Graph): { doc: GraphDoc; ext?: Record<string, number | undefined> } | null {
  let d = root; let ext: Record<string, number | undefined> | undefined;
  for (const id of path) {
    const n = d.nodes.find((x) => x.id === id); if (!n || n.type !== 'sub' || !n.p.graph) return null;
    if (g) {
      const e: Record<string, number | undefined> = {}; const ins = insOf(n); const b = compileGraph(d, g, ins.map((s) => linkInto(d, n.id, s.k)?.from).filter((x): x is number => x != null), ext);
      for (const s of ins) { const l = linkInto(d, n.id, s.k); let v = l ? b.nodes.get(l.from) : undefined; if (v != null && s.kind === 'gray' && outKind(d, l!.from) === 'color') v = g.levels(v, 0, 1, { ch: 4 }); e[s.k] = v; }
      ext = e;
    }
    d = n.p.graph as GraphDoc;
  }
  return { doc: d, ext };
}
graphHook.compile = (doc: GraphDoc, g: Graph) => compileGraph(doc, g);
graphHook.specs = (type: string) => NODE_BY.get(type)?.params;
graphHook.title = (n: GNode) => nodeTitle(n);
export { GENS };
