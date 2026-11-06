// Starting points for Material Lab (start screen › Make a material): small layer stacks to learn from and change.
import { newDoc, newLayer, genDefaults, noMask, type MatDoc, type MLayer } from './stack';

const fill = (name: string, gen: string, gp: Record<string, any>, p: Record<string, any>, ch: Partial<MLayer['ch']>, o: Partial<MLayer> = {}): MLayer => {
  const L = newLayer('fill', { name, ...o }); L.p.gen = { id: gen, p: { ...genDefaults(gen), ...gp } }; Object.assign(L.p, p);
  L.ch = { color: false, rough: false, metal: false, height: false, ao: false, ...ch }; return L;
};
const base = (p: Record<string, any>): MLayer => { const L = newLayer('material', { name: 'Base material' }); Object.assign(L.p, p); return L; };
const doc = (name: string, layers: MLayer[], o: Partial<MatDoc> = {}): MatDoc => ({ ...newDoc(name), layers, ...o });

export interface Template { id: string; name: string; desc: string; make: () => MatDoc }
export const TEMPLATES: Template[] = [
  { id: 'blank', name: 'Blank', desc: 'One plain material layer to start from', make: () => newDoc('New material') },
  { id: 'carbon', name: 'Carbon fibre', desc: 'Twill weave, a sheen that changes with the strip direction, fine fibres', make: () => doc('Carbon fibre', [
    base({ color: '#0d0d0d', rough: 0.28, metal: 0 }),
    fill('Weave', 'twill', { count: 12, gap: 0.04, bevel: 0.3 }, { colA: '#070707', colB: '#1b1b1b', roughA: 0.45, roughB: 0.24, hA: 0.25, hB: 1 }, { color: true, rough: true, height: true }),
    fill('Strip direction', 'twilldir', { count: 12 }, { colA: '#000000', colB: '#262626' }, { color: true }, { blend: 4, opacity: 0.8 }),
    fill('Fibres', 'aniso', { sx: 384, sy: 6, oct: 3 }, { colA: '#b8b8b8', colB: '#ffffff', hA: 0.94, hB: 1 }, { color: true, height: true }, { blend: 1, opacity: 0.6 }),
  ], { relief: 1.4 }) },
  { id: 'brushed', name: 'Brushed metal', desc: 'Fine streaks in one direction', make: () => doc('Brushed metal', [
    base({ color: '#b4b4b4', rough: 0.3, metal: 1 }),
    fill('Brushing', 'aniso', { sx: 256, sy: 2, oct: 4 }, { colA: '#8f8f8f', colB: '#d4d4d4', roughA: 0.4, roughB: 0.2, hA: 0.48, hB: 0.52 }, { color: true, rough: true, height: true }),
    (() => { const L = newLayer('variation'); Object.assign(L.p, { scale: 3, hue: 0, sat: 0, val: 0.12, rough: 0.15 }); return L; })(),
  ], { relief: 0.6 }) },
  { id: 'painted', name: 'Worn painted metal', desc: 'Paint chipped off metal, scratches and dirt in the creases', make: () => {
    const paint = newLayer('material', { name: 'Paint' }); Object.assign(paint.p, { color: '#2f6a8f', rough: 0.55, metal: 0, height: 0.56 });
    paint.mask = { ...noMask(), type: 'gen', gen: { id: 'grunge', p: { ...genDefaults('grunge'), scale: 3 } }, lo: 0.33, hi: 0.37 };
    const dirt = newLayer('material', { name: 'Dirt' }); Object.assign(dirt.p, { color: '#2e261c', rough: 0.9, metal: 0 }); dirt.ch.height = false; dirt.opacity = 0.8;
    dirt.mask = { ...noMask(), type: 'cavity', lo: 0.05, hi: 0.5, breakup: 0.5, bscale: 6 };
    return doc('Worn painted metal', [base({ color: '#8c8c8c', rough: 0.35, metal: 1, height: 0.5 }), paint,
      fill('Scratches', 'scratch', { count: 70, length: 0.12, width: 0.0015 }, { use: 'mask', colB: '#a8a8a8', roughB: 0.3, metalB: 1, hB: 0.47 }, { color: true, rough: true, metal: true, height: true }), dirt]);
  } },
  { id: 'tiles', name: 'Floor tiles', desc: 'Square tiles with grout and a little colour variation', make: () => doc('Floor tiles', [
    base({ color: '#d9d4c7', rough: 0.35 }),
    fill('Tiles', 'tile', { cx: 4, cy: 4, sx: 0.96, sy: 0.96, round: 0.08, bevel: 0.06, lumRnd: 0.15 }, { colA: '#5d5952', colB: '#e2ddd0', roughA: 0.85, roughB: 0.25, hA: 0.2, hB: 0.6 }, { color: true, rough: true, height: true }),
    (() => { const L = newLayer('variation'); Object.assign(L.p, { scale: 6, hue: 0.01, sat: 0.1, val: 0.1, rough: 0.2 }); return L; })(),
  ], { relief: 1.2 }) },
  { id: 'herring', name: 'Herringbone parquet', desc: 'Wooden planks in a zig-zag', make: () => doc('Herringbone parquet', [
    base({ color: '#6b4428', rough: 0.45 }),
    fill('Planks', 'herring', { count: 2, ratio: 4, gap: 0.03, bevel: 0.08 }, { colA: '#2a1a0f', colB: '#9a6a40', roughA: 0.8, roughB: 0.4, hA: 0.2, hB: 0.55 }, { color: true, rough: true, height: true }),
    fill('Grain', 'aniso', { sx: 6, sy: 160, oct: 5 }, { colA: '#8a7a6a', colB: '#ffffff' }, { color: true }, { blend: 1, opacity: 0.5 }),
    (() => { const L = newLayer('variation'); Object.assign(L.p, { scale: 8, hue: 0.02, sat: 0.15, val: 0.2, rough: 0.1 }); return L; })(),
  ]) },
  { id: 'concrete', name: 'Cracked concrete', desc: 'Pores, blotches and cracks', make: () => doc('Cracked concrete', [
    base({ color: '#8f8b84', rough: 0.85 }),
    fill('Concrete', 'concrete', { scale: 5 }, { colA: '#6a665f', colB: '#aaa59c', roughA: 0.95, roughB: 0.8, hA: 0.4, hB: 0.6 }, { color: true, rough: true, height: true }),
    fill('Cracks', 'cracks', { scale: 3, width: 0.03 }, { use: 'mask', colB: '#3a3733', roughB: 0.95, hB: 0.15 }, { color: true, rough: true, height: true }, { opacity: 0.9 }),
  ]) },
];
