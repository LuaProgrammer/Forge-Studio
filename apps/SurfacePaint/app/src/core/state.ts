// Editor state and document types.
import { BASE as PARTICLE_BASE, type ParticleSettings } from '../painting/particlepresets';
import type * as THREE from 'three';
import type { RT } from '../gl/gpu';
import type { TextStyle } from '../decals/decals';

export interface PathMap { url: string; rel?: string; embedKey?: string; name: string }
export type PathMode = 'paint' | 'ribbon' | 'fill' | 'smudge' | 'text';
export const CH = ['color', 'rough', 'metal', 'normal', 'height', 'emis', 'opacity'] as const;
export type Ch = typeof CH[number];
export const PAINT_CH: Ch[] = ['color', 'rough', 'metal', 'height', 'emis', 'opacity'];
export const CH_LABEL: Record<Ch, string> = { color: 'Base color', rough: 'Roughness', metal: 'Metallic', normal: 'Normal', height: 'Height', emis: 'Emissive', opacity: 'Opacity' };
export const CH_SHORT: Record<Ch, string> = { color: 'Color', rough: 'Rough', metal: 'Metal', normal: 'Nrm', height: 'Height', emis: 'Emis', opacity: 'Opac' };
export const CH_DOT: Record<Ch, string> = { color: '#d8d2c6', rough: '#8792a6', metal: '#b9c3d0', normal: '#8b8fe8', height: '#a17dd0', emis: '#f0b34a', opacity: '#e6e6e6' };
export const CH_FORMAT: Record<Ch, string> = { color: 'sRGB8', rough: 'L8', metal: 'L8', normal: 'RGB16F', height: 'L16F', emis: 'L8', opacity: 'L8' };
export const BASE: Record<Ch, number[]> = { color: [0.5, 0.5, 0.5, 1], rough: [0.8, 0.8, 0.8, 1], metal: [0, 0, 0, 1], normal: [0.5, 0.5, 1, 1], height: [0.5, 0.5, 0.5, 1], emis: [0, 0, 0, 1], opacity: [1, 1, 1, 1] };
// Layer blend modes (the index is what projects store, so new modes only ever go on the end).
export const BLENDS = ['Normal', 'Multiply', 'Linear dodge (Add)', 'Screen', 'Overlay', 'Linear light', 'Subtract', 'Darken (Min)', 'Lighten (Max)', 'Replace',
  'Disable', 'Divide', 'Inverse divide', 'Inverse subtract', 'Difference', 'Exclusion', 'Signed addition (AddSub)', 'Linear burn', 'Color burn', 'Color dodge',
  'Soft light', 'Hard light', 'Vivid light', 'Pin light', 'Tint', 'Saturation', 'Color', 'Value', 'Normal map combine', 'Normal map detail', 'Normal map inverse detail',
  'Hard mix', 'Darker color', 'Lighter color', 'Average', 'Luminous add', 'Negation by layer', 'Negation', 'Reflect', 'Glow'];
export const BLEND_SHORT = ['Norm', 'Mul', 'Add', 'Scrn', 'Ovrl', 'LinL', 'Sub', 'Dark', 'Ligh', 'Repl',
  'Off', 'Div', 'IDiv', 'ISub', 'Diff', 'Excl', 'AdSb', 'LBrn', 'CBrn', 'CDdg', 'Soft', 'Hard', 'Vivd', 'Pin', 'Tint', 'Sat', 'Col', 'Val', 'NCmb', 'NDet', 'NInv', 'HMix', 'DkCl', 'LtCl', 'Avg', 'LAdd', 'NegL', 'Neg', 'Refl', 'Glow'];
/** Blend menu order and groups, as in Substance Painter (-1 = separator). */
export const BLEND_MENU = [0, 10, 9, 34, -1, 1, 11, 12, 7, 17, 18, 32, -1, 8, 3, 19, 2, 33, 35, 39, -1, 4, 20, 21, 22, 5, 23, 31, -1, 6, 13, 14, 15, 16, 36, 37, 38, -1, 24, 25, 26, 27, -1, 28, 29, 30];
export const MASK_BLENDS = ['Normal', 'Multiply', 'Add', 'Subtract', 'Max (lighten)', 'Min (darken)'];
// Mask effects blend with every layer blend mode (but the normal-map ones). Old projects store 0–5 (MASK_BLENDS); the
// other modes are stored as 100 + the layer blend's index.
const MASK_LEGACY = [0, 1, 2, 6, 8, 7];
/** The layer blend a mask effect's stored blend stands for. */
export const maskBlendMode = (v: number) => (v >= 100 ? v - 100 : MASK_LEGACY[v] ?? 0);
/** What a mask effect stores for a layer blend mode. */
export const maskBlendValue = (mode: number) => { const i = MASK_LEGACY.indexOf(mode); return i >= 0 ? i : 100 + mode; };
export const maskBlendLabel = (v: number) => BLENDS[maskBlendMode(v)] || 'Normal';
export const maskBlendShort = (v: number) => BLEND_SHORT[maskBlendMode(v)] || 'Norm';
/** The mask blend menu: Substance's order, without Passthrough and the normal-map modes (-1 = separator). */
export const MASK_BLEND_MENU = BLEND_MENU.filter((i) => i < 28 || i > 30);

export interface ChanValue { on: boolean; v: any }
export type BrushMaterial = Record<Exclude<Ch, 'normal'>, ChanValue>;

/** Texture maps a fill can draw from. `arm` = Poly Haven packed AO/rough/metal. */
export type MapKey = 'color' | 'normal' | 'rough' | 'gloss' | 'metal' | 'height' | 'ao' | 'emissive' | 'arm' | 'opacity';
export interface MapRef { rel?: string; url: string; embedKey?: string; tex?: THREE.Texture | null; missing?: boolean }
export interface MaterialSource {
  kind: 'library' | 'image' | 'procedural';
  /** A procedural material's settings (its maps are "pmat:" tiles built from them). */
  proc?: { id: string; params: Record<string, any>; res: number };
  id?: string; name: string;
  maps: Partial<Record<MapKey, MapRef>>;
  normalFormat: 'gl' | 'dx'; source?: string;
}

/** One channel of a fill layer: a value, or a map (the material's, or any image picked for this channel), with levels. */
export interface FillChannel { on: boolean; v: any; useMap: boolean; /** reads an anchor point (layer id) instead of an image */ anchor?: number | null; img?: { url: string; rel?: string; name: string; embedKey?: string } | null; lv?: { lo: number; hi: number; inv: boolean } }
export interface FillParams {
  projection: 'uv' | 'tri' | 'planar' | 'spherical' | 'cylindrical'; projAxis?: 0 | 1 | 2;
  /** The projection turned in 3D (degrees about X, Y, Z) and, Cylindrical and Spherical only, moved (a share of the model's size). */
  projRot?: number[]; projPos?: number[];
  scale: number; rotation: number; offsetU: number; offsetV: number; sharpness: number;
  /** Tiling across Y when it differs from `scale` (the X / Y lock open); unset: the same as `scale`. */
  scaleY?: number;
  /** The picture turned over in every tile, where it is: left to right, top to bottom. */
  flipU?: boolean; flipV?: boolean;
  ch: Record<Ch, FillChannel>;
  adj: {
    tint: string; hue: number; sat: number; bright: number; contrast: number; ao: number;
    roughMul: number; roughAdd: number; roughInvert: boolean;
    metalMul: number; normalStrength: number; normalFlipY: boolean; heightStrength: number; heightInvert: boolean; emisMul: number;
  };
}

// ---------------------------------------------------------------- masks
export type EffectType = 'paint' | 'fill' | 'generator' | 'levels' | 'filter' | 'colorsel' | 'compare' | 'anchor';
export const EFFECT_LABEL: Record<EffectType, string> = { paint: 'Paint', fill: 'Fill', generator: 'Generator', levels: 'Levels', filter: 'Filter', colorsel: 'Color selection', compare: 'Compare mask', anchor: 'Anchor reference' };
export interface MaskEffect {
  id: number; type: EffectType; name: string; visible: boolean; opacity: number; blend: number;
  p: Record<string, any>; _rev?: number; _anchVer?: number;
  rts: { m?: RT };          // paint effects keep their pixels here (value in R, coverage in A)
  src?: RT | null; srcDirty?: boolean; thumb?: HTMLCanvasElement; thumbDirty?: boolean;
}
export interface Mask { enabled: boolean; base: 0 | 1; invert?: boolean; effects: MaskEffect[]; rt: RT; dirty: boolean; thumb?: HTMLCanvasElement }

interface LayerBase {
  id: number; name: string; visible: boolean;
  chb: Record<Ch, number>;   // blend mode per channel
  cho: Record<Ch, number>;   // opacity per channel
  mask: Mask | null;
  thumbDirty?: boolean; thumb?: HTMLCanvasElement;
  /** Anchor point: the stack up to and including this layer is captured so masks above can read it. */
  anchor?: boolean; anchorRT?: Partial<Record<Ch, RT>>;
  /** Geometry mask: which mesh parts (by name) this layer or folder reaches. Missing parts count as on. */
  geo?: GeometryMaskState; geoRT?: RT; geoKey?: string;
}
export type GeometryMaskState = Record<string, boolean>;
/** A live path stroke kept in a paint layer: re-painted whenever it is edited. */
export type PathCap = 'none' | 'arrow' | 'round' | 'bar';
export interface PathStroke {
  id: number; anchors: { p: THREE.Vector3; n: THREE.Vector3; sharp: boolean }[]; visible: boolean;
  brush: Record<string, any>; ch: BrushMaterial;
  opts: { closed: boolean; dash: number; gap: number; taperStart: number; taperEnd: number; erase?: boolean; fill?: boolean; outline?: boolean;
    mode?: PathMode; stampGap?: number; fillStroke?: boolean; strokeOffset?: number; mapTile?: number;
    ribbon?: 'stamps' | 'tile' | 'stretch' | 'crack'; orient?: number; flipImg?: boolean; tileScale?: number; crack?: any;
    combine?: 'add' | 'subtract' | 'intersect' | 'exclude'; feather?: number; expand?: number; invert?: boolean;
    strokeStyle?: 'solid' | 'dash' | 'dots'; dashLen?: number; dashGap?: number; profile?: 'none' | 'bulge' | 'pinch' | 'wave'; capStart?: PathCap; capEnd?: PathCap };
  radius: number; alpha: BrushAlpha | null;
  /** Pictures the path paints into channels instead of their plain value (tiled over the UV square). */
  maps?: Partial<Record<Ch, PathMap>>;
}
export interface PaintLayer extends LayerBase { type: 'paint'; rt: Partial<Record<Ch, RT>>; paths?: PathStroke[]; prt?: Partial<Record<Ch, RT>> }
export interface FillLayer extends LayerBase {
  type: 'fill'; fill: FillParams; mat: MaterialSource | null;
  fillRT: Partial<Record<Ch, RT>>; fillDirty: boolean;
}
export interface FolderLayer extends LayerBase { type: 'folder'; children: Layer[]; open: boolean; passthrough: boolean }
export type Layer = PaintLayer | FillLayer | FolderLayer;

export type GradStyle = 'none' | 'halftone' | 'hatch' | 'dither' | 'stipple' | 'grain';
export type HalftoneShape = 'circle' | 'square' | 'diamond' | 'line' | 'cross' | 'ring' | 'custom';
export type Bg2D = 'default' | 'dark' | 'light' | 'gray' | 'white' | 'env';
export type ToolId = 'select' | 'brush' | 'eraser' | 'path' | 'poly' | 'gradient' | 'cfill' | 'hide' | 'picker' | 'decal' | 'sun' | 'geo' | 'stencil' | 'clone' | 'smudge' | 'particle';
export interface BrushAlpha { id: string; name: string; url: string; tex: THREE.Texture | null; useAlphaChannel: boolean; /** A procedural brush's settings (its url is "proc:…"). */ proc?: import('../painting/procbrush').ProcBrush }

// ---------------------------------------------------------------- baking
export const MESH_MAPS = ['normal', 'wsnormal', 'id', 'ao', 'curvature', 'position', 'thickness', 'height', 'bent', 'opacity'] as const;
export type MeshMap = typeof MESH_MAPS[number];
export const MESH_MAP_LABEL: Record<MeshMap, string> = {
  normal: 'Normal', wsnormal: 'World space normal', id: 'ID', ao: 'Ambient occlusion', curvature: 'Curvature',
  position: 'Position', thickness: 'Thickness', height: 'Height', bent: 'Bent normals', opacity: 'Opacity',
};

export const S = {
  tool: 'brush' as ToolId,
  brush: {
    size: 40, hardness: 0.6, flow: 0.9, opacity: 1, spacing: 0.12, smoothing: 0,
    pressureSize: true, pressureFlow: false, occlusion: true, wrap: 115, minSize: 0.08, minFlow: 0.05,
    angle: 0, stretch: 1, skew: 0, angleJitter: 0, followPath: false, sizeJitter: 0, flowJitter: 0, posJitter: 0,
    /** Lazy mouse (D): the brush trails the cursor on a string this many pixels long. */
    lazy: false, lazyDist: 40,
    /** Edge brush: paint only lands on edges / cavities of the baked curvature (level and softness in %). */
    edge: { on: false, mode: 'edges' as 'edges' | 'cavities' | 'both', level: 10, soft: 20 },
    /** 2D view: which UV islands a stroke may paint (each: the one under each dab, carried across seams; start: only
     *  the one the stroke began on; free: anywhere in the square). */
    islands: 'each' as 'each' | 'start' | 'free',
    /** Pixel brush: hard-edged stamps covering whole texels (2D strokes also sit on texel centers). */
    pixel: false,
    /** Stamp mode: one stamp per click (drag while pressed to size and turn it), for rivets, bolts and decals. */
    stamp: false,
    /** Height stamps: raised or sunk, and how deep (the height value they paint is 0.5 ± depth / 2). */
    stampSunk: false, stampDepth: 0.6,
    /** The brush's Normal channel: real normal detail (rivets, seams, stitches) painted into a paint layer's normals.
     *  mode 'shape': the stamp's alpha (or the round brush) as a raised / sunk bevel; 'image': a normal-map picture laid
     *  over each stamp, turned with it. */
    nrm: { on: false, mode: 'shape' as 'shape' | 'image', strength: 1, sunk: false, url: null as string | null, rel: null as string | null, name: '', flipG: false },
    alpha: null as BrushAlpha | null,
    maskValue: 1,     // gray the brush paints when it paints a mask
    /** Pen pressure curve: the two inner points of a curve from (0,0) to (1,1). */
    pCurve: [0.25, 0.25, 0.75, 0.75] as number[],
    /** Paint a little past UV island borders so seams never show a gap. */
    seamPad: true,
    /** Screen stencil: an image tiled over the view that the brush paints through (spray-paint stencil). */
    screen: { on: false, url: null as string | null, id: null as string | null, name: '', scale: 4, invert: false, show: 0.35 },
  },
  ch: {
    color: { on: true, v: '#c4281c' }, rough: { on: true, v: 0.45 }, metal: { on: true, v: 0 },
    height: { on: false, v: 0.7 }, emis: { on: true, v: 0 }, opacity: { on: false, v: 1 },
  } as BrushMaterial,
  /** Snapping (magnet in the top bar, Shift+Tab): brush starts and line ends, path points and decals land on mesh
   *  vertices or wireframe edges (3D view) or UV island borders and corners (2D view) within `px` screen pixels. */
  snap: { on: false, verts: true, edges: true, uv: true, px: 14 },
  sym: { on: false, x: true, y: false, z: false, off: [0, 0, 0] as number[], radial: false, rAxis: 'y' as 'x' | 'y' | 'z', rCount: 6, rSpan: 360, rOff: [0, 0, 0] as number[] },
  /** Path tool. `mode` is what the selected path does (one at a time, like Substance's path types): paint along it,
   *  stamp its alpha along it (ribbon), fill its inside (with an optional line pushed outwards), smudge along it,
   *  or write text along it. */
  path: { mode: 'paint' as PathMode, closed: false, dash: 0, gap: 1, taperStart: 0, taperEnd: 0, keep: true, erase: false, fill: false, outline: true,
    stampGap: 1, fillStroke: false, strokeOffset: 0, mapTile: 1, ribbon: 'stamps' as 'stamps' | 'tile' | 'stretch' | 'crack', orient: 0, rot: 0,
    crack: { type: 0, thick: 0.6, irr: 0.6, irrScale: 0.5, strat: 0.5, stratShift: 0, seed: 1 }, flipImg: false, tileScale: 1, maps: {} as Partial<Record<Ch, PathMap>>,
    /** vector extras: how a path combines with the paths below it, the mask-style edge (feather px, expand × size, invert),
     *  stroke styles (dashes / dots, width profile, end caps) and the offset-copy distance (× size) */
    combine: 'add' as 'add' | 'subtract' | 'intersect' | 'exclude', feather: 0, expand: 0, invert: false,
    strokeStyle: 'solid' as 'solid' | 'dash' | 'dots', dashLen: 2, dashGap: 1, profile: 'none' as 'none' | 'bulge' | 'pinch' | 'wave', capStart: 'none' as PathCap, capEnd: 'none' as PathCap, offAmt: 1,
    textOn: false, textStyle: { text: 'Text along a path', font: 'system-ui', bold: true, italic: false, color: '#ffffff', outline: 0, outlineColor: '#000000', spacing: 0, lineHeight: 1, align: 'center', arc: 0, offset: 0, flip: false, size: 4, fit: true } as TextStyle },
  /** Select tool: how a selection is made, and the magic wand's tolerance (percent) and connected-only. */
  select: { mode: 'rect' as 'rect' | 'lasso' | 'island' | 'wand', tol: 15, contig: true },
  /** Gradient tool: the brush material (or mask value) fading out along a dragged line. */
  /** Fill by color: tolerance and softness in %, what is compared, contiguous (connected in the texture) or everywhere. */
  cfill: { tol: 8, soft: 4, src: 'visible' as 'visible' | 'layer', ch: 'color' as 'color' | 'rough' | 'metal', contig: false },
  grad: { shape: 'linear' as 'linear' | 'radial' | 'reflected', reverse: false, smooth: false, from: 100, to: 100, colors: 'stops' as 'stops' | 'material', stops: [[0, '#000000'], [1, '#ffffff']] as [number, string][], stopsSmooth: 0,
    steps: 0,   // hard bands (0 = smooth)
    snapDeg: 15,   // Shift turns the gradient in steps of this many degrees
    // texture style: the gradient's value becomes coverage (halftone dots, hatching, dither, stipple or grain)
    pat: { style: 'none' as GradStyle, shape: 'circle' as HalftoneShape, image: '', scale: 48, angle: 45, soft: 0.1, width: 0.12, invert: false, solid: false, map: 'uv' as 'uv' | 'model' } },
  poly: { angle: 20, mode: 'face' as 'tri' | 'polygon' | 'loop' | 'face' | 'island' | 'element' | 'part', shape: 'click' as 'click' | 'rect' | 'lasso', visibleOnly: true },
  /** Projection tool: an image laid over the 3D view (center and size in view units, height = 1) and painted through. */
  stencil: { url: null as string | null, id: null as string | null, name: '', x: 0.5, y: 0.5, scale: 0.6, rot: 0, show: 0.5, hidden: false },
  clone: { aligned: true },
  smudge: { strength: 0.6 },
  particle: { ...PARTICLE_BASE } as ParticleSettings,
  disp: {
    /** 2D view extras: the blue ring linking the 2D and 3D cursors, crisp texels when zoomed (pixel view) and the
     *  texel grid it draws. */
    cursorLink: true, pixelView: false, pixelGrid: true,
    /** The 2D view's background (around the square and between the islands): the usual dark, checkers, a flat color or
     *  the environment. */
    bg2d: 'default' as Bg2D,
    view: 'pbr', view2d: 'color', viewMode: 'split' as '3d' | 'split' | '2d', swap: true, // 3D left, 2D right (like Substance) ortho: false,
    envId: 'studio', exposure: 1, envRot: 0, envIntensity: 0.8, bg: 'solid' as 'solid' | 'env', bgBlur: 0.6, bgColor: '#2a2a2a',
    tone: 'neutral', glowCover: true as boolean, bloom: true, bloomStrength: 0.45, light: 3.2, sunAz: 0.6, sunEl: 51.3, sunFollowEnv: true, sunCam: false, sunCamAz: 35, sunCamEl: 30, sunGizmo: true, wire: false, uvWire: false,
    tint: '#ffffff', strength: 1.5, colorTint: '#ffffff', normalStrength: 1, normalFormat: 'gl' as 'gl' | 'dx', aoToColor: 0,
    /** The lighting (gl/lighting.ts, shared by every 3D view): the sun casts soft shadows (softness 0–1); a sky is
     *  brought to the studio's brightness (balance); the sun takes the sky's sun color, and moves to the sky's sun
     *  when a sky is picked. `lightV` 2: projects saved before these get the brighter defaults once. */
    shadows: true, shadowSoft: 0.45, envBalance: true, sunSkyColor: true, sunFromSky: true, lightV: 2,
    /** Flat outdoor light from all around (Roblox's OutdoorAmbient), off unless the Roblox preview is on. */
    ambient: 0,
    /** Preview like Roblox: on, its time of day (like Lighting.ClockTime) and the settings it replaced (put back when off). */
    roblox: false, clock: 14.5, /** Export-size preview in the 3D view (0: off, else the texture size shown). */ texPrev: 0, robloxPrev: null as Record<string, any> | null,
    /** Roblox SurfaceAppearance.AlphaMode: the opacity channel goes into the ColorMap alpha unless off. */
    alphaMode: 'off' as 'off' | 'transparency' | 'overlay',
    /** Opacity below this is cut away in the viewport (alpha clip). */
    alphaClip: 0.5,
    /** How the viewport draws partial opacity: clip (sharp holes) or blend (soft edges). */
    alphaPreview: 'blend' as 'clip' | 'blend',   // blend fades gradually, like Roblox's Transparency mode; clip cuts at a threshold
    /** Viewport post effects (screenshots only; never exported). */
    post: { dof: false, focus: 0, aperture: 0.6, grade: false, saturation: 1, contrast: 1, temperature: 0, tintGM: 0, lift: 0, vignette: 0, vigSoft: 0.5 },
  },
  bake: {
    size: 1024, aa: 1, dilation: 8, useLP: true, front: 0.01, rear: 0.01, relative: true, ignoreBackface: true, avgNormals: true,
    hp: [] as { name: string; path?: string | null; tris: number }[],
    on: { normal: true, wsnormal: false, id: true, ao: true, curvature: true, position: false, thickness: true, height: false, bent: false, opacity: false } as Record<MeshMap, boolean>,
    ao: { samples: 64, distance: 0.25, spread: 180 }, thickness: { samples: 32, distance: 0.3 }, curvature: { strength: 1, smooth: 1, radius: 0.015, fromNormal: 0 },
    id: { source: 'mesh' as 'mesh' | 'island' | 'vcolor' }, normalFormat: 'gl' as 'gl' | 'dx', skipSets: {} as Record<string, boolean>,
    /** Each low poly part only takes rays from the high poly objects with the same name (_low / _high suffixes ignored). */
    matchByName: false,
  },
  texset: { name: 'Main', description: '' },
  layerCh: 'all' as Ch | 'all',
  exportSize: 1024,
  layers: [] as Layer[],
  active: null as number | null,
  target: 'content' as 'content' | 'mask',
  effect: null as number | null,
  name: 'Untitled',
  projectName: null as string | null,
  /** Where the project file is when it was saved or opened outside the Projects folder (desktop app). */
  projectPath: null as string | null,
  dirty: false,
  lastSaved: 0,
  mode: 'paint' as 'paint' | 'bake',
};
/** The settings as they start out: the defaults the reset arrows next to changed values go back to. */
export const S0 = JSON.parse(JSON.stringify({ brush: { ...S.brush, alpha: null }, ch: S.ch, sym: S.sym, path: S.path, poly: S.poly, grad: S.grad, cfill: S.cfill, disp: S.disp, bake: { ...S.bake, hp: [] }, stencil: S.stencil, smudge: S.smudge, particle: S.particle })) as {
  brush: typeof S.brush; ch: typeof S.ch; sym: typeof S.sym; path: typeof S.path; poly: typeof S.poly; grad: typeof S.grad; cfill: typeof S.cfill; disp: typeof S.disp; bake: typeof S.bake; stencil: typeof S.stencil; smudge: typeof S.smudge; particle: typeof S.particle;
};

// ---------------------------------------------------------------- tree helpers
export function* walk(list: Layer[] = S.layers, parent: Layer[] = S.layers): Generator<{ L: Layer; list: Layer[] }> {
  for (const L of list) { yield { L, list }; if (L.type === 'folder') yield* walk(L.children, L.children); }
  void parent;
}
export function findLayer(id: number | null): { L: Layer; list: Layer[]; index: number; parent: Layer | null } | null {
  if (id == null) return null;
  const rec = (list: Layer[], parent: Layer | null): any => {
    for (let i = 0; i < list.length; i++) {
      const L = list[i]; if (L.id === id) return { L, list, index: i, parent };
      if (L.type === 'folder') { const r = rec(L.children, L); if (r) return r; }
    }
    return null;
  };
  return rec(S.layers, null);
}
export const activeLayer = (): Layer | null => findLayer(S.active)?.L || null;
/** Something heavy is going on (a project opening): background work such as Library thumbnails waits. */
export const appBusy = { opening: 0 };
/** A painting project set aside by the workspace tabs (ui/wstabs.ts): packed in memory, its GPU memory freed. */
export const ASIDE = { painting: null as null | { blob: Blob; name: string; path: string | null; dirty: boolean; saved: number | null; label: string } };
export const allLayers = () => [...walk()].map((x) => x.L);
/** Something kept open on the layer (the Gradient tool's live gradient): settled (applied) before anything else changes the stack. */
/** Modes that take the mouse away from painting (the UV editor): tools can't be picked and the brush cursor hides. */
export const toolLock = { on: false, why: '' };
/** What Properties shows: the last thing picked wins. `tool`: a tool with settings of its own that have nothing to do with the
 *  selected layer (Sun light, Hide parts, the next decal…) was picked after the layer. `fresh`: picked just now, along with
 *  whatever selection it makes. */
export const pick = { tool: false, fresh: false };
const OWN_TOOLS = new Set(['decal', 'select', 'hide', 'geo', 'sun', 'picker']);
export const ownTool = () => OWN_TOOLS.has(S.tool);
export const pickTool = () => { pick.tool = ownTool(); pick.fresh = true; };
/** Set by the decal module: painting on a decal layer goes onto a paint layer of its own just above (returns true when it made or picked one). */
export const decalPaintHook = { fn: null as null | ((L: Layer) => boolean) };
/** Texture sets (layers/sets.ts): a layer waiting to be drawn belongs to a set that isn't the active one; that set is noted as stale. */
export const setHooks = { elsewhere: (_L: Layer): boolean => false };
export const liveHooks = { settle: () => {}, undo: (): boolean => false, redo: (): boolean => false };
export function activeEffect(): MaskEffect | null {
  const L = activeLayer(); if (!L || !L.mask || S.effect == null) return null;
  return L.mask.effects.find((e) => e.id === S.effect) || null;
}
export function markDocDirty() { S.dirty = true; }
