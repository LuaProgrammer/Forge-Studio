// Mask generators: each one has its own controls (ranges, curves and wording that suit what it does) and packs
// them into the shader's parameter block uP[24]. Types keep their old numbers so saved projects still load.
export type CtlKind = 'slider' | 'select' | 'toggle' | 'seg' | 'sub' | 'note' | 'alpha' | 'color';
export interface Ctl {
  k: string; label: string; kind?: CtlKind;
  min?: number; max?: number; step?: number; def?: any; curve?: 'log' | number; fmt?: (v: number) => string;
  /** On an X slider: the setting (true / undefined = locked) that the X / Y pair's lock shows and sets. */
  lockKey?: string;
  opts?: { v: any; l: string }[]; title?: string;
  show?: (p: any) => boolean;
}
export interface GenDef {
  id: number; name: string; group: 'Noise & shape' | 'Mesh maps' | 'Wear & weather' | 'Lines' | 'Patterns';
  needs?: 'curvature' | 'ao' | 'thickness' | 'height'; micro?: boolean; help?: string;
  ctls: Ctl[];
  pack: (p: any) => number[];
}

const pct = (v: number) => Math.round(v * 100) + '%';
const pct1 = (v: number) => (v * 100).toFixed(v < 0.1 ? 2 : 1) + '%';
const deg = (v: number) => Math.round(v) + '°';
const x1 = (v: number) => v.toFixed(v < 10 ? 2 : 1);
const int = (v: number) => String(Math.round(v));
const DIRS = ['Up (+Y)', 'Down (−Y)', '+X', '−X', '+Z', '−Z', 'Custom angle'].map((l, i) => ({ v: i, l }));

// shared controls
const seed = (): Ctl => ({ k: 'seed', label: 'Seed', min: 0, max: 100, step: 1, def: 1, fmt: int, title: 'A different random variation' });
const level = (def = 0.5, label = 'Level', title = 'Where black turns to white'): Ctl => ({ k: 'bias', label, min: 0, max: 1, step: 0.001, def, fmt: pct1, title });
const sharp = (def = 1, label = 'Sharpness'): Ctl => ({ k: 'contrast', label, min: 0.25, max: 64, step: 0.01, def, curve: 'log', fmt: x1, title: 'Soft gradient (low) to a hard edge (high)' });
const gamma = (def = 1): Ctl => ({ k: 'gamma', label: 'Spread', min: 0.1, max: 10, step: 0.01, def, curve: 'log', fmt: x1, title: 'Below 1 grows the white areas, above 1 shrinks them' });
const breakup = (def = 0): Ctl => ({ k: 'breakup', label: 'Noise breakup', min: 0, max: 1, step: 0.001, def, fmt: pct1, curve: 1.6 });
const bscale = (def = 5, label = 'Breakup scale'): Ctl => ({ k: 'scale', label, min: 0.2, max: 120, step: 0.01, def, curve: 'log', fmt: x1, show: (p) => (p.breakup ?? 0) > 0 });
const dir = (label = 'Direction', def = 0): Ctl => ({ k: 'dir', label, kind: 'select', opts: DIRS, def });
/** With "Custom angle": the direction as a compass turn (around Y) and a height above the horizon. */
const dirAngles = (): Ctl[] => [
  { k: 'dAz', label: 'Turn', min: -180, max: 180, step: 0.1, def: 30, fmt: (v) => Math.round(v) + '°', title: 'Around the model, seen from above (0° is +Z)', show: (p) => n(p.dir, 0) === 6 },
  { k: 'dEl', label: 'Height', min: -90, max: 90, step: 0.1, def: 45, fmt: (v) => Math.round(v) + '°', title: 'Above (+) or below (−) the horizon', show: (p) => n(p.dir, 0) === 6 },
];
const aoInf = (def = 0.5): Ctl => ({ k: 'aoInf', label: 'Occlusion influence', min: 0, max: 1, step: 0.001, def, fmt: pct, title: 'Less in occluded corners (needs a baked AO map)' });
const n = (v: any, d: number) => (v == null || Number.isNaN(+v) ? d : +v);

export const NOISE_KINDS = ['Clouds', 'Billows', 'Ridges', 'Cells', 'Crystals', 'Fibres'];
export const TILE_SHAPES = ['Square', 'Disc', 'Hexagon', 'Diamond', 'Paraboloid', 'Bell', 'Gaussian', 'Thorn', 'Pyramid', 'Brick (bevelled)', 'Gradation', 'Capsule', 'Ring', 'Cross', 'Stripe', 'Image (alpha)'];
export const TILE_LAYOUTS = ['Grid', 'Rows offset (bricks)', 'Columns offset', 'Honeycomb', 'Checker'];
export const TILE_PROJ = ['Tri-planar (no UVs needed)', 'Follow the UVs', 'Planar, from the side (X)', 'Planar, from above (Y)', 'Planar, from the front (Z)', 'Cylindrical (around Y)', 'Spherical'];

export const GEN_DEFS: GenDef[] = [
  { id: 1, name: 'Noise', group: 'Noise & shape', help: 'Procedural noise in 3D: no seams and no UVs needed.',
    ctls: [
      { k: 'nKind', label: 'Kind', kind: 'select', opts: NOISE_KINDS.map((l, i) => ({ v: i, l })), def: 0 },
      { k: 'scale', label: 'Scale', min: 0.2, max: 200, step: 0.01, def: 6, curve: 'log', fmt: x1, title: 'How many noise blobs fit across the model' },
      { k: 'nOct', label: 'Detail', min: 1, max: 8, step: 1, def: 5, fmt: int, title: 'Layers of finer noise on top', show: (p) => n(p.nKind, 0) !== 3 && n(p.nKind, 0) !== 4 },
      { k: 'nRough', label: 'Roughness', min: 0, max: 1, step: 0.001, def: 0.5, fmt: pct, title: 'How strong the finer layers are', show: (p) => n(p.nKind, 0) !== 3 && n(p.nKind, 0) !== 4 },
      { k: 'nWarp', label: 'Warp', min: 0, max: 3, step: 0.001, def: 0, curve: 2, fmt: x1, title: 'Swirls the noise with itself' },
      { k: 'nStretch', label: 'Stretch', min: -0.95, max: 0.95, step: 0.001, def: 0, fmt: pct, title: 'Squash along the axis below: streaky (−) or layered (+)' },
      { k: 'axis', label: 'Stretch axis', kind: 'seg', opts: [{ v: 0, l: 'X' }, { v: 1, l: 'Y' }, { v: 2, l: 'Z' }], def: 1, show: (p) => Math.abs(n(p.nStretch, 0)) > 0.001 },
      level(0.5, 'Balance', 'Shifts the noise darker or brighter'), sharp(1, 'Contrast'), seed()],
    pack: (p) => [n(p.nKind, 0), n(p.nOct, 5), n(p.nRough, 0.5), n(p.nWarp, 0), n(p.nStretch, 0), n(p.bias, 0.5), n(p.contrast, 1)] },
  { id: 2, name: 'Position gradient', group: 'Noise & shape', help: 'Black to white along one axis of the model.',
    ctls: [
      { k: 'axis', label: 'Axis', kind: 'seg', opts: [{ v: 0, l: 'X' }, { v: 1, l: 'Y' }, { v: 2, l: 'Z' }], def: 1 },
      { k: 'gStart', label: 'Start', min: 0, max: 1, step: 0.001, def: 0, fmt: pct1, title: 'Where the gradient is black' },
      { k: 'gEnd', label: 'End', min: 0, max: 1, step: 0.001, def: 1, fmt: pct1, title: 'Where it reaches white' },
      gamma(1), { k: 'gMirror', label: 'Mirror (white at both ends)', kind: 'toggle', def: false },
      { k: 'gWob', label: 'Wobble', min: 0, max: 0.5, step: 0.001, def: 0, curve: 2, fmt: pct1, title: 'Noise on the edge of the gradient' },
      { k: 'scale', label: 'Wobble scale', min: 0.2, max: 120, step: 0.01, def: 6, curve: 'log', fmt: x1, show: (p) => n(p.gWob, 0) > 0 }, seed()],
    pack: (p) => [n(p.gStart, 0), n(p.gEnd, 1), n(p.gamma, 1), p.gMirror ? 1 : 0, n(p.gWob, 0)] },
  { id: 3, name: 'Facing direction', group: 'Noise & shape', help: 'Faces turned towards a direction: dust and snow on top, grime underneath.',
    ctls: [dir('Faces turned'), ...dirAngles(),
      { k: 'fAngle', label: 'Angle', min: 0, max: 180, step: 0.1, def: 60, fmt: deg, title: 'How far a face may turn away and still count' },
      { k: 'fSoft', label: 'Softness', min: 0, max: 90, step: 0.1, def: 25, curve: 1.6, fmt: deg },
      breakup(0), bscale(5), seed()],
    pack: (p) => [n(p.fAngle, 60) * Math.PI / 180, n(p.fSoft, 25) * Math.PI / 180, n(p.breakup, 0)] },
  { id: 4, name: 'Edges (curvature)', group: 'Mesh maps', needs: 'curvature', micro: true, help: 'Convex edges from the baked curvature.',
    ctls: [{ k: 'widen', label: 'Edge width', min: 0, max: 1, step: 0.001, def: 0.3, fmt: pct1 }, level(0.3), sharp(3), breakup(0.3), bscale(5), seed()],
    pack: (p) => [n(p.widen, 0.3), n(p.bias, 0.3), n(p.contrast, 3), n(p.breakup, 0)] },
  { id: 5, name: 'Cavities (curvature)', group: 'Mesh maps', needs: 'curvature', micro: true, help: 'Concave creases and holes from the baked curvature.',
    ctls: [{ k: 'widen', label: 'Cavity width', min: 0, max: 1, step: 0.001, def: 0.3, fmt: pct1 }, level(0.3, 'Depth level'), sharp(3), breakup(0.3), bscale(5), seed()],
    pack: (p) => [n(p.widen, 0.3), n(p.bias, 0.3), n(p.contrast, 3), n(p.breakup, 0)] },
  { id: 6, name: 'Ambient occlusion', group: 'Mesh maps', needs: 'ao', help: 'Occluded corners and gaps.',
    ctls: [gamma(1), level(0.5), sharp(1), breakup(0), bscale(5), seed()],
    pack: (p) => [n(p.gamma, 1), n(p.bias, 0.5), n(p.contrast, 1), n(p.breakup, 0)] },
  { id: 7, name: 'Thickness', group: 'Mesh maps', needs: 'thickness', help: 'Thin parts are white: ears, leaves, cloth edges.',
    ctls: [gamma(1), level(0.5), sharp(1), breakup(0), bscale(5), seed()],
    pack: (p) => [n(p.gamma, 1), n(p.bias, 0.5), n(p.contrast, 1), n(p.breakup, 0)] },
  { id: 10, name: 'Height (baked)', group: 'Mesh maps', needs: 'height', help: 'The baked height of the high-poly detail.',
    ctls: [gamma(1), level(0.5), sharp(1), breakup(0), bscale(5), seed()],
    pack: (p) => [n(p.gamma, 1), n(p.bias, 0.5), n(p.contrast, 1), n(p.breakup, 0)] },
  { id: 11, name: 'Light', group: 'Noise & shape', help: 'Where a light falls: from a side, or any angle. Brighter on edges that catch it, darker in occluded corners. Good for sun-faded paint, highlights and dust on the lit side.',
    ctls: [dir('Light from', 6), ...dirAngles(),
      { k: 'lWrap', label: 'Wrap', min: 0, max: 1, step: 0.001, def: 0, fmt: pct, title: 'How far the light reaches round the sides' },
      { k: 'lFall', label: 'Falloff', min: 0.1, max: 16, step: 0.01, def: 1.4, curve: 'log', fmt: x1, title: 'How quickly it fades away from the side facing the light' },
      aoInf(0.7),
      { k: 'lCurv', label: 'Edge highlights', min: 0, max: 1, step: 0.001, def: 0, fmt: pct, title: 'Convex edges catch more light, creases less (uses the baked curvature)' },
      breakup(0), bscale(5), level(0.5), sharp(1), seed()],
    pack: (p) => [n(p.lWrap, 0), n(p.lFall, 1.4), n(p.aoInf, 0.7), n(p.bias, 0.5), n(p.contrast, 1), n(p.lCurv, 0), n(p.breakup, 0)] },
  { id: 8, name: 'Edge wear', group: 'Wear & weather', needs: 'curvature', micro: true, help: 'Paint rubbed off the edges, broken up by noise.',
    ctls: [{ k: 'bias', label: 'Wear', min: 0, max: 1, step: 0.001, def: 0.5, fmt: pct1, title: 'More wear to the right' },
      { k: 'widen', label: 'Edge width', min: 0, max: 1, step: 0.001, def: 0.3, fmt: pct1 },
      { k: 'breakup', label: 'Edge roughness', min: 0, max: 1, step: 0.001, def: 0.6, fmt: pct1 },
      { k: 'scale', label: 'Breakup scale', min: 0.2, max: 120, step: 0.01, def: 8, curve: 'log', fmt: x1 }, sharp(4), seed()],
    pack: (p) => [n(p.widen, 0.3), 1 - n(p.bias, 0.5), n(p.contrast, 4), n(p.breakup, 0.6)] },
  { id: 12, name: 'Edge wear: chipped', group: 'Wear & weather', needs: 'curvature', help: 'Hard-edged chips knocked out of the edges.',
    ctls: [{ k: 'bias', label: 'Amount', min: 0, max: 1, step: 0.001, def: 0.5, fmt: pct1 },
      { k: 'widen', label: 'Edge width', min: 0, max: 1, step: 0.001, def: 0.3, fmt: pct1 },
      { k: 'scale', label: 'Chip size', min: 0.5, max: 200, step: 0.01, def: 8, curve: 'log', fmt: x1, title: 'Higher makes smaller, busier chips' },
      { k: 'cHard', label: 'Chip edge hardness', min: 0, max: 1, step: 0.001, def: 0.85, fmt: pct }, seed()],
    pack: (p) => [n(p.widen, 0.3), n(p.bias, 0.5), n(p.cHard, 0.85)] },
  { id: 13, name: 'Edge wear: soft', group: 'Wear & weather', needs: 'curvature', help: 'A soft, wide rub along the edges.',
    ctls: [{ k: 'sRad', label: 'Radius', min: 1, max: 60, step: 0.1, def: 6, curve: 'log', fmt: (v) => v.toFixed(1) + ' px' }, level(0.5), sharp(2.4)],
    pack: (p) => [n(p.sRad, 6), n(p.bias, 0.5), n(p.contrast, 2.4)] },
  { id: 9, name: 'Dirt', group: 'Wear & weather', needs: 'ao', micro: true, help: 'Grime collecting in occluded corners and creases, broken up by grunge at two sizes, gathering on the faces you choose and wiped off the edges.',
    ctls: [{ k: 'bias', label: 'Amount', min: 0, max: 1, step: 0.001, def: 0.5, fmt: pct1, title: 'More dirt to the right' }, gamma(1),
      { kind: 'sub', k: '', label: 'Where it gathers' },
      { k: 'dCav', label: 'In creases', min: 0, max: 1, step: 0.001, def: 0.5, fmt: pct, title: 'Also fills creases and cavities (uses the baked curvature)' },
      { k: 'dEdge', label: 'Clean edges', min: 0, max: 1, step: 0.001, def: 0.4, fmt: pct, title: 'Wipes it off convex edges that get touched (uses the baked curvature)' },
      { k: 'dDirOn', label: 'Gathers on', kind: 'select', opts: [{ v: 0, l: 'Every face' }, { v: 1, l: 'Faces turned a direction' }], def: 0 },
      { ...dir('Faces turned', 0), show: (p) => n(p.dDirOn, 0) === 1 }, ...dirAngles().map((c) => ({ ...c, show: (p: any) => n(p.dDirOn, 0) === 1 && n(p.dir, 0) === 6 })),
      { k: 'dDir', label: 'Direction influence', min: 0, max: 1, step: 0.001, def: 0.6, fmt: pct, show: (p) => n(p.dDirOn, 0) === 1 },
      { kind: 'sub', k: '', label: 'Grunge' },
      { k: 'breakup', label: 'Grunge', min: 0, max: 1, step: 0.001, def: 0.6, fmt: pct1 },
      { k: 'scale', label: 'Grunge scale', min: 0.2, max: 120, step: 0.01, def: 6, curve: 'log', fmt: x1 },
      { k: 'dFine', label: 'Fine grunge', min: 0, max: 1, step: 0.001, def: 0.4, fmt: pct, title: 'A second, smaller grunge on top: specks and stains' },
      { k: 'dFineS', label: 'Fine scale', min: 1.5, max: 20, step: 0.01, def: 5, curve: 'log', fmt: (v) => v.toFixed(1) + '×', title: 'How much smaller than the main grunge', show: (p) => n(p.dFine, 0.4) > 0 },
      sharp(2), seed()],
    pack: (p) => [n(p.gamma, 1), 1 - n(p.bias, 0.5), n(p.contrast, 2), n(p.breakup, 0.6), n(p.dCav, 0.5), n(p.dEdge, 0.4), n(p.dDirOn, 0) === 1 ? n(p.dDir, 0.6) : 0, n(p.dFine, 0.4), n(p.dFineS, 5)] },
  { id: 14, name: 'Sun bleach', group: 'Wear & weather', help: 'Faded where the sun hits.',
    ctls: [dir('Sun from'), ...dirAngles(),
      { k: 'fAngle', label: 'Reach', min: 0, max: 180, step: 0.1, def: 90, fmt: deg },
      { k: 'fSoft', label: 'Softness', min: 0, max: 120, step: 0.1, def: 60, curve: 1.4, fmt: deg },
      { k: 'breakup', label: 'Variation', min: 0, max: 1, step: 0.001, def: 0.25, fmt: pct },
      { k: 'scale', label: 'Variation scale', min: 0.2, max: 120, step: 0.01, def: 4, curve: 'log', fmt: x1 }, aoInf(0.5), seed()],
    pack: (p) => [n(p.fAngle, 90) * Math.PI / 180, n(p.fSoft, 60) * Math.PI / 180, n(p.breakup, 0.25), n(p.aoInf, 0.5)] },
  { id: 15, name: 'Grime streaks', group: 'Wear & weather', help: 'Long rain and grime streaks running down the sides.',
    ctls: [dir('Streaks run along'), ...dirAngles(),
      { k: 'bias', label: 'Amount', min: 0, max: 1, step: 0.001, def: 0.5, fmt: pct1 },
      { k: 'stLen', label: 'Length', min: 1, max: 80, step: 0.01, def: 20, curve: 'log', fmt: x1, title: 'How stretched the streaks are' },
      { k: 'scale', label: 'Streak density', min: 0.5, max: 120, step: 0.01, def: 8, curve: 'log', fmt: x1 },
      sharp(4), aoInf(0.4), seed()],
    pack: (p) => [n(p.stLen, 20), 1 - n(p.bias, 0.5), n(p.contrast, 4), n(p.aoInf, 0.4)] },
  { id: 16, name: 'Ink lines (toon outline)', group: 'Lines', help: 'Clean outlines found on the mesh itself: sharp creases, open borders and where parts meet. No bake needed.',
    ctls: [
      { k: 'inkW', label: 'Line width', min: 0.0002, max: 0.05, step: 0.00001, def: 0.003, curve: 'log', fmt: pct1, title: 'Share of the model’s size, so lines stay even across UV islands' },
      { k: 'inkAngle', label: 'Crease angle', min: 1, max: 179, step: 0.1, def: 20, curve: 1.5, fmt: deg, title: 'Edges folded more than this get a line' },
      { kind: 'sub', k: '', label: 'Which edges' },
      { k: 'inkConvex', label: 'Outer edges (convex)', kind: 'toggle', def: true },
      { k: 'inkConcave', label: 'Inner creases (concave)', kind: 'toggle', def: true },
      { k: 'inkBorder', label: 'Open borders', kind: 'toggle', def: true, title: 'Edges with only one face: holes, cut-offs, single planes' },
      { k: 'partLines', label: 'Where parts / materials meet', kind: 'toggle', def: true },
      { k: 'inkSeam', label: 'UV seams', kind: 'toggle', def: false },
      { kind: 'sub', k: '', label: 'Style' },
      { k: 'inkTaper', label: 'Thinner on soft folds', min: 0, max: 1, step: 0.001, def: 0.5, fmt: pct, title: 'Sharp corners get the full width, gentle folds thinner lines' },
      { k: 'inkSoft', label: 'Softness', min: 0, max: 1, step: 0.001, def: 0.1, curve: 2, fmt: pct },
      { k: 'inkWob', label: 'Hand-drawn wobble', min: 0, max: 1, step: 0.001, def: 0, curve: 1.5, fmt: pct },
      { k: 'inkGap', label: 'Breaks in the line', min: 0, max: 1, step: 0.001, def: 0, curve: 1.5, fmt: pct },
      { k: 'scale', label: 'Wobble / break scale', min: 0.5, max: 200, step: 0.01, def: 20, curve: 'log', fmt: x1, show: (p) => n(p.inkWob, 0) > 0 || n(p.inkGap, 0) > 0 },
      { kind: 'sub', k: '', label: 'Detail from baked maps' },
      { k: 'inkDetail', label: 'Detail lines', min: 0, max: 1, step: 0.001, def: 0, fmt: pct, title: 'Also trace creases from the baked curvature and normal maps: bevelled or smooth edges, and high-poly detail' },
      { k: 'inkDetThr', label: 'Detail threshold', min: 0.01, max: 1, step: 0.001, def: 0.25, curve: 'log', fmt: pct1, show: (p) => n(p.inkDetail, 0) > 0 },
      seed()],
    pack: () => [] },
  { id: 17, name: 'Tile generator', group: 'Patterns', help: 'Tiles of any shape in a grid, bricks or honeycomb, with random size, rotation, brightness and gaps. Tri-planar needs no UVs.',
    ctls: [
      { k: 'tShape', label: 'Pattern', kind: 'select', opts: TILE_SHAPES.map((l, i) => ({ v: i, l })), def: 0 },
      { k: 'tImg', label: 'Image', kind: 'alpha', show: (p) => n(p.tShape, 0) === 15 },
      { k: 'tLayout', label: 'Layout', kind: 'select', opts: TILE_LAYOUTS.map((l, i) => ({ v: i, l })), def: 0 },
      { k: 'tProj', label: 'Projection', kind: 'select', opts: TILE_PROJ.map((l, i) => ({ v: i, l })), def: 0, title: 'Tri-planar projects from the three axes and blends at the corners, so any model works without UVs' },
      { k: 'tTri', label: 'Corner blend', min: 1, max: 64, step: 0.01, def: 12, curve: 'log', fmt: x1, title: 'How sharply the three projections meet (higher = crisper corners)', show: (p) => n(p.tProj, 0) === 0 },
      { kind: 'sub', k: '', label: 'Tiling' },
      { k: 'tX', label: 'Tiles X', min: 1, max: 256, step: 0.01, def: 8, curve: 'log', fmt: x1, lockKey: 'tLock', title: 'Tiles across the longest side of the model (or across the UVs). With the lock closed Y follows X, and honeycomb keeps its hexagons regular' },
      { k: 'tY', label: 'Tiles Y', min: 1, max: 256, step: 0.01, def: 8, curve: 'log', fmt: x1 },
      { k: 'tSpace', label: 'Spacing', min: 0.2, max: 5, step: 0.001, def: 1, curve: 'log', fmt: (v) => v.toFixed(2) + '×', title: 'Spreads the tiles apart (above 1) or packs them closer (below 1); the tiles keep their size' },
      { k: 'tSpaceY', label: 'Spacing Y', min: 0.2, max: 5, step: 0.001, def: 1, curve: 'log', fmt: (v) => v.toFixed(2) + '×', title: 'Extra spacing between rows only', show: (p) => p.tLock === false },
      { k: 'tOff', label: 'Offset', min: 0, max: 1, step: 0.001, def: 0.5, fmt: pct, show: (p) => n(p.tLayout, 0) === 1 || n(p.tLayout, 0) === 2 },
      { kind: 'sub', k: '', label: 'Tile' },
      { k: 'tSX', label: 'Size X', min: 0.01, max: 2, step: 0.001, def: 0.85, curve: 1.5, fmt: pct },
      { k: 'tSY', label: 'Size Y', min: 0.01, max: 2, step: 0.001, def: 0.85, curve: 1.5, fmt: pct },
      { k: 'tRound', label: 'Corner rounding', min: 0, max: 1, step: 0.001, def: 0.15, fmt: pct, show: (p) => [0, 9].includes(n(p.tShape, 0)) },
      { k: 'tSoft', label: 'Edge softness', min: 0, max: 1, step: 0.001, def: 0.03, curve: 2.2, fmt: pct1, title: 'A bevel on hard shapes' },
      { k: 'tRot', label: 'Rotation', min: -180, max: 180, step: 0.1, def: 0, fmt: deg },
      { k: 'tLum', label: 'Brightness', min: 0, max: 1, step: 0.001, def: 1, fmt: pct },
      { kind: 'sub', k: '', label: 'Stroke' },
      { k: 'tStroke', label: 'Stroke around each tile', kind: 'toggle', def: false, title: 'Adds a layer above this one with an outline round every tile, in its own colour' },
      { k: 'tStrokeCol', label: 'Stroke colour', kind: 'color', def: '#1a1a1a', show: (p) => !!p.tStroke },
      { k: 'tStrokeW', label: 'Stroke width', min: 0.005, max: 1, step: 0.001, def: 0.12, curve: 'log', fmt: pct1, title: 'Share of the tile size', show: (p) => !!p.tStroke },
      { k: 'tStrokePos', label: 'Stroke position', kind: 'seg', opts: [{ v: 1, l: 'Outside' }, { v: 0, l: 'Centre' }, { v: -1, l: 'Inside' }], def: 0, show: (p) => !!p.tStroke },
      { kind: 'sub', k: '', label: 'Random' },
      { k: 'tPosR', label: 'Position', min: 0, max: 1, step: 0.001, def: 0, curve: 2, fmt: pct },
      { k: 'tSizeR', label: 'Size', min: 0, max: 1, step: 0.001, def: 0, curve: 1.5, fmt: pct },
      { k: 'tRotR', label: 'Rotation', min: 0, max: 180, step: 0.1, def: 0, curve: 1.5, fmt: deg },
      { k: 'tRot90', label: 'Rotate in 90° steps only', kind: 'toggle', def: false, show: (p) => n(p.tRotR, 0) > 0 },
      { k: 'tLumR', label: 'Brightness', min: 0, max: 1, step: 0.001, def: 0, fmt: pct },
      { k: 'tMaskR', label: 'Missing tiles', min: 0, max: 1, step: 0.001, def: 0, curve: 1.5, fmt: pct },
      { k: 'tBlend', label: 'Overlaps', kind: 'seg', opts: [{ v: 0, l: 'Max' }, { v: 1, l: 'Add' }, { v: 2, l: 'Stack' }], def: 0, title: 'When random position or size make tiles overlap' },
      seed(),
      { kind: 'sub', k: '', label: 'Pattern transform' },
      { k: 'tGRot', label: 'Rotate pattern', min: -180, max: 180, step: 0.1, def: 0, fmt: deg },
      { k: 'tOX', label: 'Move X', min: -1, max: 1, step: 0.001, def: 0, fmt: pct },
      { k: 'tOY', label: 'Move Y', min: -1, max: 1, step: 0.001, def: 0, fmt: pct },
      { kind: 'note', k: '', label: 'White is the tile, black the gap. Put it in the mask of a fill layer, or on an <b>Opacity</b> fill to cut a grille or perforated holes.' }],
    pack: (p) => {
      const lay = n(p.tLayout, 0); const sx = Math.max(0.05, n(p.tSpace, 1)); const sy = sx * (p.tLock === false ? Math.max(0.05, n(p.tSpaceY, 1)) : 1);
      // spacing makes the cells bigger and the tiles a smaller share of them, so tiles keep their size and move apart
      const tx = n(p.tX, 8) / sx;
      const ty = (p.tLock === false ? n(p.tY, 8) : lay === 3 ? n(p.tX, 8) / 0.8660254 : n(p.tX, 8)) / sy;
      return [n(p.tShape, 0), lay, n(p.tProj, 0), n(p.tTri, 12), tx, ty, lay === 3 ? 0.5 : n(p.tOff, 0.5), n(p.tSX, 0.85) / sx, n(p.tSY, 0.85) / sy, n(p.tRound, 0.15), n(p.tSoft, 0.03),
        n(p.tRot, 0) * Math.PI / 180, n(p.tLum, 1), n(p.tPosR, 0), n(p.tSizeR, 0), n(p.tRotR, 0) * Math.PI / 180, p.tRot90 ? 1 : 0, n(p.tLumR, 0), n(p.tMaskR, 0), n(p.tBlend, 0),
        n(p.tGRot, 0) * Math.PI / 180, n(p.tOX, 0), n(p.tOY, 0), p.tOut === 1 ? 1 : 0, n(p.tStrokeW, 0.12) * 2, n(p.tStrokePos, 0)];
    } },
  // ---------------- added later: ids 23+
  { id: 23, name: 'Auto stitch', group: 'Lines', help: 'Rows of stitches along the seams of the mesh: where parts meet, UV seams, open borders and creases. No bake needed. Put it on the height of a fill layer for raised thread.',
    ctls: [
      { kind: 'sub', k: '', label: 'Stitch along' },
      { k: 'stParts', label: 'Where parts / materials meet', kind: 'toggle', def: true },
      { k: 'stSeams', label: 'UV seams', kind: 'toggle', def: true },
      { k: 'stBorder', label: 'Open borders', kind: 'toggle', def: true, title: 'Edges with only one face: hems, cut-offs' },
      { k: 'stConcave', label: 'Inner creases', kind: 'toggle', def: true },
      { k: 'stConvex', label: 'Outer edges', kind: 'toggle', def: false },
      { k: 'stAngle', label: 'Crease angle', min: 1, max: 179, step: 0.1, def: 30, curve: 1.5, fmt: deg, show: (p) => p.stConcave !== false || !!p.stConvex },
      { kind: 'sub', k: '', label: 'Stitches' },
      { k: 'stSize', label: 'Stitch size', min: 0.1, max: 5, step: 0.001, def: 1, curve: 'log', fmt: (v) => v.toFixed(2) + '×', title: 'Scales the whole stitch pattern: spacing, length, width and distance from the seam' },
      { k: 'stPos', label: 'Path position', min: 0, max: 1, step: 0.001, def: 0, fmt: pct, title: 'Slides the stitches along the seam' },
      { k: 'stOff', label: 'Distance from the seam', min: 0, max: 0.05, step: 0.00001, def: 0.008, curve: 1.6, fmt: pct1, title: 'Share of the model’s size; one row on each side of the seam (0: on the seam)' },
      { k: 'stLen', label: 'Stitch spacing', min: 0.001, max: 0.06, step: 0.00001, def: 0.012, curve: 'log', fmt: pct1 },
      { k: 'stDuty', label: 'Stitch length', min: 0.1, max: 1, step: 0.001, def: 0.65, fmt: pct, title: 'How much of the spacing each stitch fills' },
      { k: 'stW', label: 'Thread width', min: 0.0003, max: 0.02, step: 0.00001, def: 0.003, curve: 'log', fmt: pct1 },
      { k: 'stRound', label: 'Stitch roundness', min: 0, max: 1, step: 0.001, def: 1, fmt: pct, title: 'Square ends (0) to fully rounded (100)' },
      { k: 'stPuff', label: 'Puffiness', min: 0, max: 1, step: 0.001, def: 0.5, fmt: pct, title: 'Height profile of the thread: flat to puffy' },
      { k: 'stJit', label: 'Jitter', min: 0, max: 1, step: 0.001, def: 0, fmt: pct, title: 'Each stitch a little out of line: position, length and lean' },
      { k: 'stSlant', label: 'Slant', min: -70, max: 70, step: 0.1, def: 0, fmt: deg },
      { k: 'stSeam', label: 'Seam groove', min: 0, max: 1, step: 0.001, def: 0, fmt: pct, title: 'Also a thin line on the seam itself' }, seed()],
    pack: () => [] },
  { id: 24, name: 'Peel paint', group: 'Wear & weather', needs: 'curvature', micro: true, help: 'Flakes of paint peeling away in patches, starting at the edges. Choose whether it gives the bare patches, their lifted rims or the paint that is left.',
    ctls: [{ k: 'bias', label: 'Peeled', min: 0, max: 1, step: 0.001, def: 0.45, fmt: pct1, title: 'How much has peeled off' },
      { k: 'peOut', label: 'Output', kind: 'select', opts: [{ v: 0, l: 'Bare patches' }, { v: 1, l: 'Lifted rims (edges of the paint)' }, { v: 2, l: 'Paint that is left' }], def: 0 },
      { k: 'peRim', label: 'Rim width', min: 0.002, max: 0.2, step: 0.0005, def: 0.03, curve: 'log', fmt: pct1, show: (p) => n(p.peOut, 0) === 1 },
      { k: 'widen', label: 'Start at edges', min: 0, max: 1, step: 0.001, def: 0.5, fmt: pct, title: 'How much the peeling follows the edges' },
      { k: 'scale', label: 'Patch scale', min: 0.2, max: 60, step: 0.01, def: 4, curve: 'log', fmt: x1 },
      { k: 'peFlake', label: 'Flake size', min: 1, max: 40, step: 0.01, def: 8, curve: 'log', fmt: x1, title: 'Cracks between flakes along the peel (higher: smaller flakes)' },
      { k: 'peJag', label: 'Jagged edge', min: 0, max: 1, step: 0.001, def: 0.6, fmt: pct }, seed()],
    pack: (p) => [1 - n(p.bias, 0.45), n(p.widen, 0.5), n(p.peFlake, 8), n(p.peJag, 0.6), n(p.peOut, 0), n(p.peRim, 0.03)] },
  { id: 25, name: '3D linear gradient', group: 'Noise & shape', help: 'Black to white between two points anywhere in the model’s box, in any direction. Mirror it, repeat it as bands or wobble its edge.',
    ctls: [
      { kind: 'sub', k: '', label: 'Start (black)' },
      { k: 'g3ax', label: 'X', min: -0.5, max: 1.5, step: 0.001, def: 0.5, fmt: pct }, { k: 'g3ay', label: 'Y', min: -0.5, max: 1.5, step: 0.001, def: 0, fmt: pct }, { k: 'g3az', label: 'Z', min: -0.5, max: 1.5, step: 0.001, def: 0.5, fmt: pct },
      { kind: 'sub', k: '', label: 'End (white)' },
      { k: 'g3bx', label: 'X', min: -0.5, max: 1.5, step: 0.001, def: 0.5, fmt: pct }, { k: 'g3by', label: 'Y', min: -0.5, max: 1.5, step: 0.001, def: 1, fmt: pct }, { k: 'g3bz', label: 'Z', min: -0.5, max: 1.5, step: 0.001, def: 0.5, fmt: pct },
      { kind: 'note', k: '', label: 'Positions are shares of the model’s box: 0% is one side, 100% the other.' },
      { kind: 'sub', k: '', label: 'Shape' },
      { k: 'g3Mode', label: 'Mode', kind: 'seg', opts: [{ v: 0, l: 'Linear' }, { v: 1, l: 'Mirrored' }, { v: 2, l: 'Repeat' }], def: 0 },
      { k: 'g3Rep', label: 'Bands', min: 1, max: 64, step: 0.1, def: 4, curve: 'log', fmt: x1, show: (p) => n(p.g3Mode, 0) === 2 }, gamma(1),
      { k: 'gWob', label: 'Wobble', min: 0, max: 0.5, step: 0.001, def: 0, curve: 2, fmt: pct1 },
      { k: 'scale', label: 'Wobble scale', min: 0.2, max: 120, step: 0.01, def: 6, curve: 'log', fmt: x1, show: (p) => n(p.gWob, 0) > 0 }, seed()],
    pack: (p) => [n(p.g3ax, 0.5), n(p.g3ay, 0), n(p.g3az, 0.5), n(p.g3bx, 0.5), n(p.g3by, 1), n(p.g3bz, 0.5), n(p.gamma, 1), n(p.g3Mode, 0), n(p.g3Rep, 4), n(p.gWob, 0)] },
  { id: 26, name: 'Dripping rust', group: 'Wear & weather', help: 'Rust running down the sides in drips, starting from creases, corners and edges, with stains where it gathers.',
    ctls: [dir('Drips run towards', 1), ...dirAngles(),
      { k: 'bias', label: 'Amount', min: 0, max: 1, step: 0.001, def: 0.5, fmt: pct1 },
      { k: 'drLen', label: 'Drip length', min: 0.01, max: 1, step: 0.001, def: 0.25, curve: 1.6, fmt: pct, title: 'Share of the model’s height' },
      { k: 'scale', label: 'Drips across', min: 2, max: 400, step: 0.1, def: 40, curve: 'log', fmt: x1 },
      { k: 'drW', label: 'Drip width', min: 0.05, max: 0.9, step: 0.001, def: 0.3, fmt: pct },
      { k: 'drTaper', label: 'Taper', min: 0, max: 1, step: 0.001, def: 0, fmt: pct, title: 'Wide at the source and narrowing to a point at the tip, like dripstone' },
      { k: 'drBulb', label: 'Drop at the end', min: 0, max: 1, step: 0.001, def: 0.5, fmt: pct },
      { k: 'drSrc', label: 'Start from creases', min: 0, max: 1, step: 0.001, def: 0.6, fmt: pct, title: 'Drips start where rust gathers (cavities and occlusion); 0 starts them anywhere' },
      { k: 'drStain', label: 'Stains at the source', min: 0, max: 1, step: 0.001, def: 0.5, fmt: pct }, seed()],
    pack: (p) => [1 - n(p.bias, 0.5), n(p.drLen, 0.25), n(p.drW, 0.3), n(p.drBulb, 0.5), n(p.drSrc, 0.6), n(p.drStain, 0.5), n(p.drTaper, 0)] },
  { id: 27, name: 'Mask editor', group: 'Mesh maps', micro: true, help: 'One mask from several sources at once, each with its own amount: edges, cavities, occlusion, faces turned a direction, a position gradient and noise. Edges and cavities use the baked curvature, occlusion the baked AO.',
    ctls: [
      { k: 'meComb', label: 'Combine', kind: 'seg', opts: [{ v: 0, l: 'Add' }, { v: 1, l: 'Max' }, { v: 2, l: 'Multiply' }], def: 0 },
      { kind: 'sub', k: '', label: 'Edges' }, { k: 'meE', label: 'Amount', min: 0, max: 1, step: 0.001, def: 1, fmt: pct }, { k: 'meEL', label: 'Width', min: 0, max: 1, step: 0.001, def: 0.4, fmt: pct, show: (p) => n(p.meE, 1) > 0 },
      { kind: 'sub', k: '', label: 'Cavities' }, { k: 'meC', label: 'Amount', min: 0, max: 1, step: 0.001, def: 0, fmt: pct }, { k: 'meCL', label: 'Width', min: 0, max: 1, step: 0.001, def: 0.4, fmt: pct, show: (p) => n(p.meC, 0) > 0 },
      { kind: 'sub', k: '', label: 'Occlusion' }, { k: 'meA', label: 'Amount', min: 0, max: 1, step: 0.001, def: 0, fmt: pct }, { k: 'meAL', label: 'Spread', min: 0.1, max: 10, step: 0.01, def: 1, curve: 'log', fmt: x1, show: (p) => n(p.meA, 0) > 0 },
      { kind: 'sub', k: '', label: 'Direction' }, { k: 'meD', label: 'Amount', min: 0, max: 1, step: 0.001, def: 0, fmt: pct },
      { ...dir('Faces turned', 0), show: (p) => n(p.meD, 0) > 0 }, ...dirAngles().map((c) => ({ ...c, show: (p: any) => n(p.meD, 0) > 0 && n(p.dir, 0) === 6 })),
      { k: 'meDA', label: 'Angle', min: 0, max: 180, step: 0.1, def: 70, fmt: deg, show: (p) => n(p.meD, 0) > 0 },
      { kind: 'sub', k: '', label: 'Gradient' }, { k: 'meG', label: 'Amount', min: 0, max: 1, step: 0.001, def: 0, fmt: pct },
      { k: 'axis', label: 'Axis', kind: 'seg', opts: [{ v: 0, l: 'X' }, { v: 1, l: 'Y' }, { v: 2, l: 'Z' }], def: 1, show: (p) => n(p.meG, 0) > 0 },
      { k: 'meGS', label: 'Start', min: 0, max: 1, step: 0.001, def: 0, fmt: pct, show: (p) => n(p.meG, 0) > 0 }, { k: 'meGE', label: 'End', min: 0, max: 1, step: 0.001, def: 1, fmt: pct, show: (p) => n(p.meG, 0) > 0 },
      { kind: 'sub', k: '', label: 'Noise' }, { k: 'meN', label: 'Amount', min: 0, max: 1, step: 0.001, def: 0, fmt: pct, title: 'Adds noise; with Multiply it breaks the mask up instead' },
      { k: 'scale', label: 'Noise scale', min: 0.2, max: 120, step: 0.01, def: 6, curve: 'log', fmt: x1, show: (p) => n(p.meN, 0) > 0 },
      { kind: 'sub', k: '', label: 'Result' }, level(0.5, 'Balance', 'Shifts the whole mask darker or brighter'), sharp(1, 'Contrast'), seed()],
    pack: (p) => [n(p.meComb, 0), n(p.meE, 1), n(p.meEL, 0.4), n(p.meC, 0), n(p.meCL, 0.4), n(p.meA, 0), n(p.meAL, 1), n(p.meD, 0), n(p.meDA, 70) * Math.PI / 180, n(p.meG, 0), n(p.meGS, 0), n(p.meGE, 1), n(p.meN, 0), n(p.bias, 0.5), n(p.contrast, 1)] },
  { id: 28, name: 'Perlin noise', group: 'Noise & shape', help: 'Smooth gradient noise in 3D. Turn on Fractal for a sum of finer layers (fractal sum).',
    ctls: [{ k: 'scale', label: 'Scale', min: 0.2, max: 200, step: 0.01, def: 6, curve: 'log', fmt: x1 },
      { k: 'pnFrac', label: 'Fractal', kind: 'toggle', def: false, title: 'Add finer layers of the same noise' },
      { k: 'nOct', label: 'Octaves', min: 2, max: 10, step: 1, def: 6, fmt: int, show: (p) => !!p.pnFrac },
      { k: 'nRough', label: 'Roughness', min: 0, max: 1, step: 0.001, def: 0.5, fmt: pct, title: 'How strong each finer layer is', show: (p) => !!p.pnFrac },
      { k: 'nWarp', label: 'Disorder', min: 0, max: 3, step: 0.001, def: 0, curve: 2, fmt: x1, title: 'Swirls the noise with itself' },
      level(0.5, 'Balance', 'Shifts the noise darker or brighter'), sharp(1, 'Contrast'), seed()],
    pack: (p) => [p.pnFrac ? 1 : 0, n(p.nOct, 6), n(p.nRough, 0.5), n(p.nWarp, 0), n(p.bias, 0.5), n(p.contrast, 1)] },
  { id: 29, name: 'Voronoi', group: 'Noise & shape', help: 'Cells around random points: the distance to them, their borders, flat cells or the distance to the borders. Fractal adds finer cells.',
    ctls: [{ k: 'voMode', label: 'Output', kind: 'select', opts: [{ v: 0, l: 'Distance (round blobs)' }, { v: 1, l: 'Borders (lines)' }, { v: 2, l: 'Cells (flat random grey)' }, { v: 3, l: 'Distance to borders (stones)' }], def: 0 },
      { k: 'scale', label: 'Scale', min: 0.2, max: 200, step: 0.01, def: 8, curve: 'log', fmt: x1 },
      { k: 'voJit', label: 'Disorder', min: 0, max: 1, step: 0.001, def: 1, fmt: pct, title: '0: a regular grid; 100: fully random points' },
      { k: 'voEdge', label: 'Border width', min: 0.005, max: 0.5, step: 0.001, def: 0.05, curve: 'log', fmt: pct1, show: (p) => n(p.voMode, 0) === 1 },
      { k: 'voFrac', label: 'Fractal', kind: 'toggle', def: false, title: 'Add finer layers of cells' },
      { k: 'nOct', label: 'Octaves', min: 2, max: 8, step: 1, def: 4, fmt: int, show: (p) => !!p.voFrac },
      { k: 'nRough', label: 'Roughness', min: 0, max: 1, step: 0.001, def: 0.5, fmt: pct, show: (p) => !!p.voFrac },
      level(0.5, 'Balance', 'Shifts it darker or brighter'), sharp(1, 'Contrast'), seed()],
    pack: (p) => [n(p.voMode, 0), p.voFrac ? 1 : 0, n(p.nOct, 4), n(p.nRough, 0.5), n(p.voJit, 1), n(p.bias, 0.5), n(p.contrast, 1), n(p.voEdge, 0.05)] },
  { id: 30, name: 'Anisotropic noise', group: 'Noise & shape', help: 'Thin streaks along one direction: brushed metal, grain, scratched plastic. Radial makes them rays from the centre or rings around it (turned metal).',
    ctls: [dir('Streaks run along', 2), ...dirAngles(),
      { k: 'anRad', label: 'Radial', kind: 'toggle', def: false, title: 'Around the direction instead of along it' },
      { k: 'anRing', label: 'Pattern', kind: 'seg', opts: [{ v: 0, l: 'Rays' }, { v: 1, l: 'Rings' }], def: 1, show: (p) => !!p.anRad },
      { k: 'scale', label: 'Scale', min: 0.2, max: 200, step: 0.01, def: 12, curve: 'log', fmt: x1, title: 'How many streaks fit across' },
      { k: 'anSt', label: 'Stretch', min: 1, max: 400, step: 0.1, def: 60, curve: 'log', fmt: (v) => Math.round(v) + '×', title: 'How much longer the streaks are than they are wide' },
      { k: 'nOct', label: 'Detail', min: 1, max: 8, step: 1, def: 4, fmt: int },
      level(0.5, 'Balance', 'Shifts it darker or brighter'), sharp(2, 'Contrast'), seed()],
    pack: (p) => [p.anRad ? 1 : 0, n(p.anSt, 60), n(p.nOct, 4), n(p.contrast, 2), n(p.bias, 0.5), n(p.anRing, 1)] },
  { id: 31, name: 'Clouds', group: 'Noise & shape', help: 'Large soft cloudy noise: soft, puffy or wispy. Good for colour variation and grunge.',
    ctls: [{ k: 'clSt', label: 'Style', kind: 'seg', opts: [{ v: 0, l: 'Soft' }, { v: 1, l: 'Puffy' }, { v: 2, l: 'Wispy' }], def: 0 },
      { k: 'scale', label: 'Scale', min: 0.2, max: 100, step: 0.01, def: 3, curve: 'log', fmt: x1 },
      { k: 'nOct', label: 'Detail', min: 1, max: 8, step: 1, def: 6, fmt: int },
      { k: 'nRough', label: 'Roughness', min: 0, max: 1, step: 0.001, def: 0.55, fmt: pct },
      level(0.5, 'Balance', 'Shifts it darker or brighter'), sharp(1.4, 'Contrast'), seed()],
    pack: (p) => [n(p.clSt, 0), n(p.nOct, 6), n(p.nRough, 0.55), n(p.bias, 0.5), n(p.contrast, 1.4)] },
  { id: 32, name: 'Directional noise', group: 'Noise & shape', help: 'Soft noise smeared along a direction: wind-blown dirt, streaky grunge, fabric and wood tones.',
    ctls: [dir('Smeared along', 0), ...dirAngles(),
      { k: 'scale', label: 'Scale', min: 0.2, max: 200, step: 0.01, def: 8, curve: 'log', fmt: x1 },
      { k: 'dnSt', label: 'Stretch', min: 1, max: 60, step: 0.1, def: 8, curve: 'log', fmt: (v) => v.toFixed(1) + '×' },
      { k: 'dnWav', label: 'Waviness', min: 0, max: 2, step: 0.001, def: 0.3, fmt: x1, title: 'Bends the streaks sideways' },
      { k: 'nOct', label: 'Detail', min: 1, max: 8, step: 1, def: 5, fmt: int },
      { k: 'nRough', label: 'Roughness', min: 0, max: 1, step: 0.001, def: 0.5, fmt: pct },
      level(0.5, 'Balance', 'Shifts it darker or brighter'), sharp(1.4, 'Contrast'), seed()],
    pack: (p) => [n(p.dnSt, 8), n(p.nOct, 5), n(p.nRough, 0.5), n(p.bias, 0.5), n(p.contrast, 1.4), n(p.dnWav, 0.3)] },
  { id: 33, name: 'Fibreglass edge wear', group: 'Wear & weather', needs: 'curvature', micro: true, help: 'Worn edges that fray into glass fibres, for fibreglass, carbon and composite parts.',
    ctls: [{ k: 'bias', label: 'Wear', min: 0, max: 1, step: 0.001, def: 0.5, fmt: pct1, title: 'More wear to the right' },
      { k: 'widen', label: 'Edge width', min: 0, max: 1, step: 0.001, def: 0.35, fmt: pct1 },
      { k: 'fbAmt', label: 'Fibres', min: 0, max: 1, step: 0.001, def: 0.7, fmt: pct, title: 'How much the edge frays into fibres' },
      { k: 'fbScale', label: 'Fibre scale', min: 1, max: 200, step: 0.01, def: 30, curve: 'log', fmt: x1 },
      { k: 'breakup', label: 'Edge roughness', min: 0, max: 1, step: 0.001, def: 0.5, fmt: pct1 },
      { k: 'scale', label: 'Breakup scale', min: 0.2, max: 120, step: 0.01, def: 8, curve: 'log', fmt: x1 }, sharp(4), seed()],
    pack: (p) => [n(p.widen, 0.35), 1 - n(p.bias, 0.5), n(p.contrast, 4), n(p.fbAmt, 0.7), n(p.fbScale, 30), n(p.breakup, 0.5)] },
  { id: 34, name: 'Metal edge wear', group: 'Wear & weather', needs: 'curvature', micro: true, help: 'Thin, bright worn edges on metal, nicked by fine scratches and kept out of occluded corners.',
    ctls: [{ k: 'bias', label: 'Wear', min: 0, max: 1, step: 0.001, def: 0.45, fmt: pct1, title: 'More wear to the right' },
      { k: 'widen', label: 'Edge width', min: 0, max: 1, step: 0.001, def: 0.2, fmt: pct1 },
      { k: 'breakup', label: 'Edge roughness', min: 0, max: 1, step: 0.001, def: 0.7, fmt: pct1 },
      { k: 'scale', label: 'Breakup scale', min: 0.2, max: 120, step: 0.01, def: 14, curve: 'log', fmt: x1 },
      { k: 'mwScr', label: 'Scratches', min: 0, max: 1, step: 0.001, def: 0.4, fmt: pct, title: 'Fine scratches near the edges' },
      { k: 'mwScS', label: 'Scratch scale', min: 1, max: 200, step: 0.01, def: 20, curve: 'log', fmt: x1, show: (p) => n(p.mwScr, 0.4) > 0 },
      aoInf(0.4), sharp(6), seed()],
    pack: (p) => [n(p.widen, 0.2), 1 - n(p.bias, 0.45), n(p.contrast, 6), n(p.breakup, 0.7), n(p.mwScr, 0.4), n(p.mwScS, 20), n(p.aoInf, 0.4)] },
];
export const GEN_BY_ID = new Map(GEN_DEFS.map((d) => [d.id, d]));
export const genName = (t: number) => GEN_BY_ID.get(t)?.name || 'Generator';

/** Old pattern generators (one per shape) become the tile generator. */
export function migrateGen(p: any) {
  // the old pattern generators (17 square tiles, 18 hexagons, 19 stripes, 20 dots, 21 bricks, 22 checker) had no tShape
  if (p.type >= 17 && p.type <= 22 && p.tShape == null) {
    const t = p.type; const gap = p.gap ?? 0.15; const proj = p.pproj ?? 1;
    p.type = 17;
    p.tShape = t === 18 ? 2 : t === 19 ? 14 : t === 20 ? 1 : 0; p.tLayout = t === 18 ? 3 : t === 20 || t === 21 ? 1 : t === 22 ? 4 : 0;
    p.tX = p.scale ?? 10; p.tLock = t !== 21; p.tY = t === 21 ? (p.scale ?? 10) * 2 : p.scale ?? 10;
    p.tSX = t === 19 ? 2 : 1 - gap; p.tSY = 1 - gap; p.tSoft = Math.min(1, (p.soft ?? 0.02) * 2); p.tGRot = p.rot ?? 0; p.tRound = 0;
    // planar projections become tri-planar (the same on faces turned to that axis, no streaks on the others)
    p.tProj = proj === 3 ? 1 : 0;
    if (t === 22) { p.tSX = 1; p.tSY = 1; p.tSoft = 0; }
  }
  return p;
}
/** Fill in the defaults of a generator's own controls (keeps values the user already set). */
export function genDefaults(p: any) {
  const d = GEN_BY_ID.get(p.type); if (!d) return p;
  for (const c of d.ctls) if (c.k && c.def !== undefined && p[c.k] === undefined) p[c.k] = c.def;
  return p;
}
