import { BOX_SHAPES, boxProp, roundable } from '../geometry/live-shapes';
import { extraPropNames } from './layer-extras';
import { FX_SPECS } from '@forge/drawing/paint/imagefx';


/* ================= property schema ================= */
export const PD = {
  anchor: { label: 'Anchor', type: 'vec2', def: [0, 0] },
  position: { label: 'Position', type: 'vec2', def: [0, 0] },
  scale: { label: 'Scale', type: 'vec2', def: [100, 100], unit: '%', link: true },
  rotation: { label: 'Rotation', type: 'num', def: 0, unit: '°' },
  skew: { label: 'Skew', type: 'num', def: 0, min: -89, max: 89, unit: '°', tip: 'Slants the layer sideways. The side arrows do it on the canvas: click a selected layer again to see them' },
  opacity: { label: 'Opacity', type: 'num', def: 100, min: 0, max: 100, unit: '%' },
  size: { label: 'Size', type: 'vec2', def: [100, 100], min: 0 },
  radius: { label: 'Corner radius', type: 'num', def: 0, min: 0 },
  points: { label: 'Points', type: 'num', def: 5, min: 3, max: 64, int: true },
  cornerR: { label: 'Corners', type: 'list', def: [], hidden: true },
  rays: { label: 'Rays', type: 'num', def: 12, min: 2, max: 180, int: true },
  rayWidth: { label: 'Ray width', type: 'num', def: 50, min: 1, max: 100, unit: '%' },
  arcStart: { label: 'Arc start', type: 'num', def: 0, unit: '°', tip: 'Where a pie or arc begins, clockwise from 3 o’clock. Equal to the end: a whole ellipse' },
  arcEnd: { label: 'Arc end', type: 'num', def: 0, unit: '°', tip: 'Where a pie or arc ends, clockwise from 3 o’clock' },
  turns: { label: 'Turns', type: 'num', def: 3, min: 0.1, max: 40 },
  outer: { label: 'Outer radius', type: 'num', def: 50, min: 0 },
  inner: { label: 'Inner radius', type: 'num', def: 25, min: 0 },
  roundness: { label: 'Outer round', type: 'num', def: 0, min: 0 },
  iroundness: { label: 'Inner round', type: 'num', def: 0, min: 0 },
  width: { label: 'Width', type: 'num', def: 300, min: 1 },
  amplitude: { label: 'Amplitude', type: 'num', def: 8 },
  wavelength: { label: 'Wavelength', type: 'num', def: 80, min: 2 },
  phase: { label: 'Phase', type: 'num', def: 0, unit: '°' },
  depth: { label: 'Depth', type: 'num', def: 200 },
  path: { label: 'Path', type: 'path', def: [] },
  fill: { label: 'Fill', type: 'paint', def: { type: 'solid', color: [255, 255, 255, 1], stops: [[0, [255, 255, 255, 1]], [1, [0, 0, 0, 1]]], angle: 90 } },
  stroke: { label: 'Stroke', type: 'paint', def: { type: 'none', color: [0, 0, 0, 1], stops: [[0, [255, 255, 255, 1]], [1, [0, 0, 0, 1]]], angle: 90 } },
  strokeWidth: { label: 'Width', type: 'num', def: 4, min: 0 },
  dashOffset: { label: 'Dash offset', type: 'num', def: 0 },
  trimStart: { label: 'Trim start', type: 'num', def: 0, min: 0, max: 100, unit: '%' },
  trimEnd: { label: 'Trim end', type: 'num', def: 100, min: 0, max: 100, unit: '%' },
  trimOffset: { label: 'Trim offset', type: 'num', def: 0, unit: '°' },
  fontSize: { label: 'Font size', type: 'num', def: 48, min: 1 },
  taStart: { label: 'Range start', type: 'num', def: 0, min: -100, max: 200, unit: '%' },
  taEnd: { label: 'Range end', type: 'num', def: 100, min: -100, max: 200, unit: '%' },
  taOffset: { label: 'Range offset', type: 'num', def: 0, min: -200, max: 200, unit: '%' },
  taOpacity: { label: 'Char opacity', type: 'num', def: 100, min: 0, max: 100, unit: '%' },
  taPos: { label: 'Char offset', type: 'vec2', def: [0, 0] },
  taScale: { label: 'Char scale', type: 'num', def: 100, unit: '%' },
  taRot: { label: 'Char rotation', type: 'num', def: 0, unit: '°' },
  tracking: { label: 'Tracking', type: 'num', def: 0 },
};
/** How an ellipse that is not whole closes: as VectorForge (and Inkscape). */
export const ARC_TYPES: Record<string, string> = { slice: 'Slice (pie)', arc: 'Open arc', chord: 'Chord' };
export const SHAPE_KINDS: Record<string, string> = { rect: 'Rectangle', ellipse: 'Ellipse', polygon: 'Polygon', star: 'Star', burst: 'Burst', spiral: 'Spiral', wave: 'Wave' };
export const KIND_PROPS: Record<string, string[]> = {
  rect: ['size', 'radius', 'cornerR'], ellipse: ['size', 'arcStart', 'arcEnd'], polygon: ['points', 'outer', 'roundness', 'cornerR'], star: ['points', 'outer', 'inner', 'roundness', 'iroundness', 'cornerR'],
  burst: ['rays', 'inner', 'outer', 'rayWidth'], spiral: ['turns', 'inner', 'outer'],
  wave: ['width', 'amplitude', 'wavelength', 'phase', 'depth'], path: ['path'], text: ['fontSize', 'tracking'], image: [], null: [],
  model: ['rotX', 'rotY', 'modelSize', 'fov', 'lightYaw', 'lightPitch', 'light', 'ambient', 'lightColor', 'clayColor',
    'rimLight', 'reflect', 'exposure', 'modelShadow', 'modelWire', 'clayShine', 'clayMetal', 'clipOffset'],
};
/* 3D model layers: Rotation X / Y turn the model itself (any number of turns); Rotation is the layer's Z. */
Object.assign(PD, {
  rotX: { label: 'Rotation X', type: 'num', def: 0, unit: '°', tip: 'Tips the model toward or away from you' },
  rotY: { label: 'Rotation Y', type: 'num', def: 0, unit: '°', tip: 'Spins the model around its upright axis: 0 → 360 is one full turn' },
  modelSize: { label: 'Size', type: 'num', def: 300, min: 4, unit: 'px', tip: 'How big the model is drawn: it fits this square at any angle' },
  fov: { label: 'Perspective', type: 'num', def: 30, min: 0, max: 120, unit: '°', tip: 'Camera field of view; 0 is flat (orthographic)' },
  lightYaw: { label: 'Light around', type: 'num', def: -35, unit: '°' },
  lightPitch: { label: 'Light height', type: 'num', def: 40, min: -90, max: 90, unit: '°' },
  light: { label: 'Light', type: 'num', def: 100, min: 0, max: 400, unit: '%' },
  ambient: { label: 'Ambient', type: 'num', def: 100, min: 0, max: 400, unit: '%', tip: 'Soft light from all around' },
  lightColor: { label: 'Light color', type: 'color', def: [255, 255, 255, 1] },
  clayColor: { label: 'Clay color', type: 'color', def: [216, 216, 216, 1] },
  rimLight: { label: 'Back light', type: 'num', def: 0, min: 0, max: 400, unit: '%', tip: 'A second light from behind, opposite the main one: an outline of light around the model' },
  reflect: { label: 'Reflections', type: 'num', def: 100, min: 0, max: 400, unit: '%', tip: 'How much shiny and metal parts reflect the soft studio around the model' },
  exposure: { label: 'Exposure', type: 'num', def: 0, min: -5, max: 5, unit: 'EV', tip: 'Brightens or darkens the whole picture: +1 is twice as bright' },
  modelShadow: { label: 'Self shadows', type: 'num', def: 0, int: true, toggle: true, tip: 'The model shades itself from the main light' },
  modelWire: { label: 'Wireframe', type: 'num', def: 0, int: true, toggle: true, tip: 'Draw the model as the lines of its triangles' },
  clayShine: { label: 'Clay shine', type: 'num', def: 25, min: 0, max: 100, unit: '%' },
  clayMetal: { label: 'Clay metal', type: 'num', def: 0, min: 0, max: 100, unit: '%' },
  clipOffset: { label: 'Clip offset', type: 'num', def: 0, unit: 's', tip: 'Where in its animation the model is: keyframe it to scrub, hold or reverse the animation' },
});
/* Image layers: crop (each side, % of the picture) and VectorForge's picture adjustments, all animatable. */
export const IMAGE_CROP = ['imgCropL', 'imgCropT', 'imgCropR', 'imgCropB'];
export const IMAGE_ADJUST = FX_SPECS.map((s) => 'img' + s.key[0].toUpperCase() + s.key.slice(1));
Object.assign(PD, {
  imgCropL: { label: 'Crop left', type: 'num', def: 0, min: 0, max: 100, unit: '%' },
  imgCropT: { label: 'Crop top', type: 'num', def: 0, min: 0, max: 100, unit: '%' },
  imgCropR: { label: 'Crop right', type: 'num', def: 0, min: 0, max: 100, unit: '%' },
  imgCropB: { label: 'Crop bottom', type: 'num', def: 0, min: 0, max: 100, unit: '%' },
});
FX_SPECS.forEach((s, i) => { PD[IMAGE_ADJUST[i]] = { label: s.label, type: 'num', def: 0, min: s.min, max: s.max, ...(s.key === 'hue' ? { unit: '°' } : {}) }; });
KIND_PROPS.image = [...IMAGE_CROP, ...IMAGE_ADJUST];
/* The box shapes (VectorForge's Shapes tool and MotionForge's own): Size, their settings, corners. */
for (const [kind, shape] of Object.entries(BOX_SHAPES)) {
  SHAPE_KINDS[kind] = shape.name;
  const names = ['size'];
  for (const q of shape.params) {
    if (q.key === 'round') continue;
    const name = boxProp(kind, q.key);
    names.push(name);
    PD[name] = { label: q.label, type: 'num', def: q.def, min: q.min, max: q.max, tip: q.title, ...(q.step === 1 ? { int: true } : {}), ...(q.toggle ? { int: true, toggle: true } : {}), ...(q.suffix ? { unit: q.suffix } : {}) };
  }
  KIND_PROPS[kind] = roundable(kind) ? [...names, 'radius', 'cornerR'] : names;
}
export const TRANSFORM = ['anchor', 'position', 'scale', 'rotation', 'skew', 'opacity'];
export const TEXT_ANIM = ['taStart', 'taEnd', 'taOffset', 'taOpacity', 'taPos', 'taScale', 'taRot'];
export const STYLE = ['fill', 'stroke', 'strokeWidth', 'dashOffset', 'trimStart', 'trimEnd', 'trimOffset'];
/** Extra fills and strokes (see paints.ts) have numbered properties: give each its definition when it first appears. */
export function ensurePaintDef(name: string) {
  const m = !PD[name] && /^(fill|stroke|strokeWidth|trimStart|trimEnd|trimOffset)(\d+)$/.exec(name);
  if (m) PD[name] = { ...PD[m[1]], label: m[1] === 'fill' ? `Fill ${m[2]}` : m[1] === 'stroke' ? `Stroke ${m[2]}` : m[1] === 'strokeWidth' ? `Width ${m[2]}` : `${PD[m[1]].label} ${m[2]}` };
  return PD[name];
}
function paintNames(L) {
  const out: string[] = [];
  for (const x of L.fills || []) out.push(`fill${x.id}`);
  for (const x of L.strokes || []) out.push(`stroke${x.id}`, `strokeWidth${x.id}`, ...(x.trim && L.type !== 'text' ? ['trimStart', 'trimEnd', 'trimOffset'].map((n) => n + x.id) : []));
  out.forEach(ensurePaintDef);
  return out;
}
/** A sound layer (MotionForge's sound effects) has only these: it draws nothing, so it has no transform. */
export const SOUND_PROPS = ['volume', 'pan'];
export function layerPropNames(L) {
  if (L.type === 'sound') return SOUND_PROPS;
  const kp = KIND_PROPS[L.type === 'shape' ? L.kind : L.type] || [];
  const st = L.type === 'image' || L.type === 'null' || L.type === 'particles' || L.type === 'model' ? [] : L.type === 'text' ? ['fill', 'stroke', 'strokeWidth', ...paintNames(L), ...(L.textAnim ? TEXT_ANIM : [])] : [...STYLE, ...paintNames(L)];
  return [...TRANSFORM, ...kp, ...st, ...extraPropNames(L)];
}
export const BLENDS = {
  normal: 'source-over', add: 'lighter', screen: 'screen', multiply: 'multiply', overlay: 'overlay', darken: 'darken', lighten: 'lighten',
  'color-dodge': 'color-dodge', 'color-burn': 'color-burn', 'hard-light': 'hard-light', 'soft-light': 'soft-light', difference: 'difference',
  exclusion: 'exclusion', hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity',
};
/* ================= effects, repeater, motion helpers, particles ================= */
Object.assign(PD, {
  // motion blur
  mbAngle: { label: 'Shutter angle', type: 'num', def: 180, min: 0, max: 1440, unit: '°', tip: 'How long the shutter stays open: 180° is half a frame, as film cameras do, 360° a whole one. Higher smears more' },
  mbPhase: { label: 'Shutter phase', type: 'num', def: 0, min: -720, max: 720, unit: '°', tip: 'Moves the blur in time: 0 is even around the frame, plus shows where the layer is going, minus where it was' },
  mbMix: { label: 'Amount', type: 'num', def: 100, min: 0, max: 100, unit: '%', tip: 'Below 100 % the sharp layer shows through its own blur' },
  // effects
  glowColor: { label: 'Glow color', type: 'color', def: [255, 255, 255, 1] },
  glowSize: { label: 'Glow size', type: 'num', def: 12, min: 0 },
  glowStrength: { label: 'Glow strength', type: 'num', def: 100, min: 0, max: 400, unit: '%' },
  iglowColor: { label: 'Inner glow color', type: 'color', def: [255, 255, 255, 1] },
  iglowSize: { label: 'Inner glow size', type: 'num', def: 8, min: 0 },
  iglowStrength: { label: 'Inner glow strength', type: 'num', def: 80, min: 0, max: 400, unit: '%' },
  shColor: { label: 'Shadow color', type: 'color', def: [0, 0, 0, 0.6] },
  shOffset: { label: 'Shadow offset', type: 'vec2', def: [4, 6] },
  shBlur: { label: 'Shadow blur', type: 'num', def: 6, min: 0 },
  blurAmt: { label: 'Blur', type: 'num', def: 4, min: 0 },
  blurAspect: { label: 'Vertical', type: 'num', def: 100, min: 0, max: 1000, unit: '%', tip: 'The vertical blur as a share of the horizontal one (100 % = even).' },
  htRadius: { label: 'Dot size', type: 'num', def: 8, min: 1, max: 127, unit: 'px' },
  // turbulent displace, fractal noise and colors (render/glfx.ts), echo and motion blur (render/timefx.ts)
  dpAmt: { label: 'Displace amount', type: 'num', def: 12, unit: 'px', tip: 'How far the noise pushes' },
  dpScale: { label: 'Displace size', type: 'num', def: 60, min: 1, unit: 'px', tip: 'How big the swirls are' },
  dpSpeed: { label: 'Displace speed', type: 'num', def: 1, tip: 'How fast the noise changes shape' },
  dpDrift: { label: 'Displace drift', type: 'vec2', def: [0, 0], tip: 'Which way the noise travels, in px per second (Y −80 rises like fire)' },
  nzAmt: { label: 'Noise amount', type: 'num', def: 100, min: 0, max: 100, unit: '%' },
  nzScale: { label: 'Noise size', type: 'num', def: 60, min: 1, unit: 'px' },
  nzContrast: { label: 'Noise contrast', type: 'num', def: 120, min: 0, max: 800, unit: '%' },
  nzBright: { label: 'Noise brightness', type: 'num', def: 0, min: -100, max: 100, unit: '%' },
  nzSpeed: { label: 'Noise speed', type: 'num', def: 1, tip: 'How fast the noise changes shape' },
  nzDrift: { label: 'Noise drift', type: 'vec2', def: [0, 0], tip: 'Which way the noise travels, in px per second' },
  nzLevel: { label: 'Noise dissolved', type: 'num', def: 40, min: 0, max: 100, unit: '%', tip: 'Keyframe 0 → 100 % to burn the layer away' },
  nzSoft: { label: 'Noise softness', type: 'num', def: 10, min: 0, max: 100, unit: '%' },
  nzEdge: { label: 'Noise edge color', type: 'color', def: [255, 170, 60, 1], tip: 'The glowing edge while it dissolves (alpha 0: none)' },
  ecCount: { label: 'Echo copies', type: 'num', def: 8, min: 1, max: 100, int: true },
  ecGap: { label: 'Echo gap', type: 'num', def: 1, min: 0.05, unit: 'fr', tip: 'Frames between copies: below 1 makes a smooth, unbroken trail' },
  ecFade: { label: 'Echo fade', type: 'num', def: 75, min: 0, max: 100, unit: '%', tip: 'Each copy’s opacity next to the one before it' },
  ecColor: { label: 'Echo color', type: 'color', def: [255, 255, 255, 0], tip: 'Colors the trail; its alpha is how strongly (0: the layer’s own colors)' },
  chAmt: { label: 'Split amount', type: 'num', def: 4, unit: 'px' },
  chAngle: { label: 'Split angle', type: 'num', def: 0, unit: '°' },
  hsHue: { label: 'Adjust hue', type: 'num', def: 0, unit: '°' },
  hsSat: { label: 'Adjust saturation', type: 'num', def: 0, min: -100, max: 300, unit: '%' },
  hsBright: { label: 'Adjust brightness', type: 'num', def: 0, min: -100, max: 300, unit: '%' },
  hsContrast: { label: 'Adjust contrast', type: 'num', def: 0, min: -100, max: 300, unit: '%' },
  gmAmt: { label: 'Map amount', type: 'num', def: 100, min: 0, max: 100, unit: '%' },
  gmLow: { label: 'Map dark', type: 'color', def: [60, 0, 20, 0] },
  gmMid: { label: 'Map middle', type: 'color', def: [255, 90, 20, 1] },
  gmHigh: { label: 'Map bright', type: 'color', def: [255, 244, 190, 1] },
  tiAmt: { label: 'Tint amount', type: 'num', def: 100, min: 0, max: 100, unit: '%' },
  tiColor: { label: 'Tint color', type: 'color', def: [255, 255, 255, 1] },
  // repeater
  repCount: { label: 'Copies', type: 'num', def: 8, min: 1, max: 400, int: true },
  repOffset: { label: 'Spacing', type: 'vec2', def: [40, 0] },
  repRadius: { label: 'Ring radius', type: 'num', def: 60, min: 0 },
  repArc: { label: 'Arc', type: 'num', def: 360, min: 0, max: 360, unit: '°' },
  repRot: { label: 'Rotate each', type: 'num', def: 0, unit: '°' },
  repScale: { label: 'Last scale', type: 'num', def: 100, min: 0, unit: '%' },
  repFade: { label: 'Last opacity', type: 'num', def: 100, min: 0, max: 100, unit: '%' },
  // particles
  ptSpeed: { label: 'Speed', type: 'num', def: 160, min: 0, unit: 'px/s' },
  ptDir: { label: 'Direction', type: 'num', def: 0, unit: '°' },
  ptSpread: { label: 'Spread', type: 'num', def: 360, min: 0, max: 360, unit: '°' },
  ptGravity: { label: 'Gravity', type: 'num', def: 0, unit: 'px/s²' },
  ptLife: { label: 'Lifetime', type: 'num', def: 0.8, min: 0.02, unit: 's' },
  ptSize: { label: 'Start size', type: 'num', def: 8, min: 0 },
  ptSizeEnd: { label: 'End size', type: 'num', def: 2, min: 0 },
  ptColor: { label: 'Start color', type: 'color', def: [255, 224, 102, 1] },
  ptColorEnd: { label: 'End color', type: 'color', def: [255, 77, 109, 0] },
  ptSpin: { label: 'Spin', type: 'num', def: 0, unit: '°/s' },
  ptEmit: { label: 'Emitter size', type: 'num', def: 0, min: 0 },
  warp: { label: 'Perspective', type: 'list', def: [], hidden: true },
  // sound layers
  volume: { label: 'Volume', type: 'num', def: 100, min: 0, max: 400, unit: '%', tip: 'How loud the sound plays: 100 % as recorded, 0 % silent. Keyframe it to fade in or out' },
  pan: { label: 'Pan', type: 'num', def: 0, min: -100, max: 100, unit: '%', tip: 'Left or right: −100 % only the left speaker, 0 the middle, 100 % only the right' },
  // motion path (anim/follow-path.ts)
  pathProgress: { label: 'Path progress', type: 'num', def: 0, unit: '%', tip: 'How far along the path the layer is: 0 % at its start, 100 % at its end (a closed path goes round again past 100 %)' },
});
KIND_PROPS.particles = [];
KIND_PROPS.sound = [];
