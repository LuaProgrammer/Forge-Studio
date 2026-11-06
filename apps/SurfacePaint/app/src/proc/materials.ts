// The built-in procedural materials. Each builds a graph from its settings (see ./engine); sizes are in the tile, so
// they look the same at any texture size. Colours are sRGB hex like everywhere else in the app.
import { PROC_DEFS, ProcDef, ProcParam } from './engine';

const seed: ProcParam = { id: 'seed', label: 'Random seed', type: 'int', def: 1, min: 0, max: 999, step: 1, title: 'Another variation of the same material' };
const relief = (def = 1): ProcParam => ({ id: 'relief', label: 'Relief', type: 'num', def, min: 0, max: 4, step: 0.01, title: 'How strongly the height shows in the normal map' });
const add = (d: ProcDef) => PROC_DEFS.push(d);

add({
  id: 'painted-metal', name: 'Painted Metal Worn', group: 'Metal', desc: 'Paint over steel, chipped and scratched where it wears',
  params: [
    { id: 'paint', label: 'Paint colour', type: 'color', def: '#3b6aa8' },
    { id: 'paintRough', label: 'Paint roughness', type: 'num', def: 0.45, min: 0, max: 1 },
    { id: 'wear', label: 'Wear', type: 'num', def: 0.35, min: 0, max: 1, title: 'How much of the paint has chipped off' },
    { id: 'chip', label: 'Chip size', type: 'num', def: 4, min: 1, max: 16, step: 1 },
    { id: 'scratches', label: 'Scratches', type: 'num', def: 0.5, min: 0, max: 1 },
    { id: 'dirt', label: 'Dirt', type: 'num', def: 0.3, min: 0, max: 1 },
    relief(1.2), seed,
  ],
  build: (p, g) => {
    const brushed = g.noise([2, 96], 3, 0.5, 1);
    const metalCol = g.gradmap(brushed, [[0, '#5d6066'], [1, '#a3a7ae']]);
    const n = g.noise(p.chip, 6, 0.55, 2); const wn = g.noise(p.chip * 2, 4, 0.5, 3); const shape = g.warp(n, wn, 0.06);
    const sc = g.scratches({ count: 70 * p.scratches, length: 0.12, width: 0.0025, seed: 4 });
    const chips0 = g.levels(shape, 0.78 - p.wear * 0.42, 0.82 - p.wear * 0.42);
    const chips = g.blend(chips0, g.levels(sc, 0.25, 0.6), 4, p.scratches);   // 1: bare metal
    const paintVar = g.noise(6, 5, 0.5, 5);
    const paint = g.vary(g.constant(p.paint), paintVar, 0.01, 0.15, 0.12);
    let col = g.mix(paint, metalCol, chips);
    const dirt = g.levels(g.noise(3, 6, 0.6, 6), 0.35, 0.95);
    col = g.blend(col, g.constant('#3a3127'), 1, p.dirt * 0.8, dirt);
    const height = g.blend(g.blur(g.invert(chips), 0.0025), g.noise(24, 4, 0.5, 7), 0, 0.08);
    const rough = g.mix(g.blend(g.constant(p.paintRough), paintVar, 0, 0.15), g.blend(g.constant(0.32), brushed, 0, 0.25), chips);
    return { color: col, rough: g.blend(rough, dirt, 4, p.dirt * 0.4), metal: chips, height, relief: p.relief };
  },
});

add({
  id: 'rusted-steel', name: 'Rusted Steel', group: 'Metal', desc: 'Steel eaten by rust in patches, flaky and pitted',
  params: [
    { id: 'rust', label: 'Rust amount', type: 'num', def: 0.5, min: 0, max: 1 },
    { id: 'patch', label: 'Patch size', type: 'num', def: 3, min: 1, max: 12, step: 1 },
    { id: 'rustColor', label: 'Rust colour', type: 'color', def: '#7a3416' },
    { id: 'pitting', label: 'Pitting', type: 'num', def: 0.5, min: 0, max: 1 },
    relief(1.5), seed,
  ],
  build: (p, g) => {
    const brushed = g.noise([3, 80], 3, 0.5, 1);
    const steel = g.gradmap(brushed, [[0, '#55585d'], [1, '#8e9298']]);
    const big = g.warp(g.noise(p.patch, 7, 0.6, 2), g.noise(p.patch * 3, 4, 0.5, 3), 0.08);
    const rustM = g.levels(big, 0.95 - p.rust * 0.75, 1.02 - p.rust * 0.7);
    const flake = g.noise(32, 5, 0.6, 4); const pits = g.cells(28, 1, 5);
    const pitH = g.levels(pits, 0, 0.35, { gamma: 0.6 });
    const rustTone = g.blend(flake, pitH, 1, p.pitting);
    const rustCol = g.vary(g.gradmap(rustTone, [[0, '#2a130a'], [0.45, p.rustColor], [0.8, '#a4532a'], [1, '#c27a43']]), g.noise(5, 4, 0.5, 6), 0.02, 0.2, 0.2);
    const col = g.mix(steel, rustCol, rustM);
    const height = g.blend(g.blend(g.constant(0.5), rustM, 2, 0.15), g.blend(flake, pitH, 1, p.pitting), 0, 0.35, rustM);
    const rough = g.mix(g.blend(g.constant(0.3), brushed, 0, 0.2), g.blend(g.constant(0.9), flake, 0, 0.15), rustM);
    return { color: col, rough, metal: g.invert(rustM), height, relief: p.relief };
  },
});

add({
  id: 'brushed-metal', name: 'Brushed Metal', group: 'Metal', desc: 'Fine straight brushing, for aluminium, steel, gold',
  params: [
    { id: 'tint', label: 'Colour', type: 'color', def: '#c9ccd1' },
    { id: 'rough', label: 'Roughness', type: 'num', def: 0.32, min: 0, max: 1 },
    { id: 'grain', label: 'Grain', type: 'num', def: 128, min: 16, max: 512, step: 1, title: 'How fine the brushing is' },
    { id: 'angle', label: 'Circular', type: 'bool', def: false, title: 'Off: straight lines' },
    relief(0.4), seed,
  ],
  build: (p, g) => {
    const b = g.noise([2, p.grain], 4, 0.6, 1);
    const fine = g.scratches({ count: 90, length: 0.4, width: 0.0008, angle: 0, spread: 0.05, seed: 2 });
    const t = g.blend(b, fine, 4, 0.6);
    const col = g.vary(g.gradmap(t, [[0, '#7c7f84'], [1, '#ffffff']]), t, 0, 0, 0.15);
    return { color: g.blend(col, g.constant(p.tint), 1, 1), rough: g.blend(g.constant(p.rough), t, 0, 0.12), metal: g.constant(1), height: g.blend(g.constant(0.5), t, 0, 0.2), relief: p.relief };
  },
});

add({
  id: 'diamond-plate', name: 'Diamond Plate', group: 'Metal', desc: 'Tread plate with raised diamonds',
  params: [
    { id: 'count', label: 'Diamonds across', type: 'int', def: 10, min: 2, max: 40, step: 1 },
    { id: 'tint', label: 'Colour', type: 'color', def: '#a8acb3' },
    { id: 'wear', label: 'Wear', type: 'num', def: 0.4, min: 0, max: 1 },
    relief(2), seed,
  ],
  build: (p, g) => {
    const d = g.dots({ count: p.count, radius: 0.32, stretch: 3.2, rot: 0.785, stagger: 0 });
    const h = g.levels(d, 0.05, 0.6);
    const base = g.noise([4, 64], 3, 0.5, 1);
    const sc = g.scratches({ count: 60 * p.wear, length: 0.1, width: 0.002, seed: 3 });
    const col = g.blend(g.gradmap(base, [[0, '#6f7378'], [1, p.tint]]), g.blend(h, sc, 4), 7, 0.25 + p.wear * 0.3);
    return { color: col, rough: g.blend(g.blend(g.constant(0.42), base, 0, 0.15), g.blend(h, sc, 4), 3, 0.25 * p.wear + 0.1), metal: g.constant(1), height: g.blend(h, sc, 3, 0.1), relief: p.relief };
  },
});

add({
  id: 'concrete', name: 'Concrete', group: 'Stone', desc: 'Cast concrete with pores, stains and colour drift',
  params: [
    { id: 'tint', label: 'Colour', type: 'color', def: '#9b9890' },
    { id: 'pores', label: 'Pores', type: 'num', def: 0.5, min: 0, max: 1 },
    { id: 'stains', label: 'Stains', type: 'num', def: 0.4, min: 0, max: 1 },
    { id: 'rough', label: 'Roughness', type: 'num', def: 0.86, min: 0, max: 1 },
    relief(1), seed,
  ],
  build: (p, g) => {
    const grain = g.noise(48, 5, 0.6, 1); const drift = g.noise(3, 6, 0.55, 2);
    const pores = g.levels(g.cells(40, 1, 3), 0, 0.22 * p.pores + 0.001, { invert: true });
    let col = g.vary(g.constant(p.tint), drift, 0.01, 0.2, 0.25);
    col = g.blend(col, g.gradmap(grain, [[0, '#7d7b76'], [1, '#c7c4bc']]), 6, 0.5);
    const stain = g.levels(g.warp(g.noise(4, 6, 0.6, 4), g.noise(10, 3, 0.5, 5), 0.05), 0.55, 0.9);
    col = g.blend(col, g.constant('#4d4a42'), 1, p.stains, stain);
    col = g.blend(col, g.constant('#3a3936'), 1, 0.8, pores);
    const height = g.blend(g.blend(g.constant(0.55), grain, 0, 0.25), pores, 3, 0.35);
    return { color: col, rough: g.blend(g.constant(p.rough), stain, 3, 0.1), height, relief: p.relief };
  },
});

add({
  id: 'brick-wall', name: 'Brick Wall', group: 'Stone', desc: 'Running-bond bricks with mortar and colour per brick',
  params: [
    { id: 'rows', label: 'Rows', type: 'int', def: 10, min: 2, max: 40, step: 1 },
    { id: 'cols', label: 'Bricks per row', type: 'int', def: 4, min: 1, max: 20, step: 1 },
    { id: 'brick', label: 'Brick colour', type: 'color', def: '#8a3e2b' },
    { id: 'mortar', label: 'Mortar colour', type: 'color', def: '#b6ada0' },
    { id: 'gap', label: 'Mortar width', type: 'num', def: 0.012, min: 0.002, max: 0.05, step: 0.001 },
    { id: 'variation', label: 'Colour variation', type: 'num', def: 0.5, min: 0, max: 1 },
    { id: 'chipped', label: 'Chipped edges', type: 'num', def: 0.4, min: 0, max: 1 },
    relief(2), seed,
  ],
  build: (p, g) => {
    const b = g.bricks({ rows: p.rows, cols: p.cols, offset: 0.5, mortar: p.gap, bevel: 0.006 });
    const edgeN = g.noise(40, 4, 0.5, 1);
    const face = g.levels(g.blend(b, edgeN, 3, p.chipped * 0.6), 0.2, 0.8);
    const per = g.channel(b, 1); const surf = g.noise(36, 5, 0.6, 2);
    let brick = g.vary(g.constant(p.brick), per, 0.03 * p.variation, 0.3 * p.variation, 0.45 * p.variation);
    brick = g.blend(brick, g.gradmap(surf, [[0, '#4c4c4c'], [1, '#d0d0d0']]), 6, 0.45);
    const mort = g.vary(g.constant(p.mortar), g.noise(60, 4, 0.5, 3), 0, 0, 0.3);
    const col = g.mix(mort, brick, face);
    const height = g.blend(g.blend(g.constant(0.25), face, 2, 0.55), surf, 0, 0.12, face);
    return { color: col, rough: g.mix(g.constant(0.95), g.blend(g.constant(0.8), surf, 0, 0.2), face), height, relief: p.relief };
  },
});

add({
  id: 'cobblestone', name: 'Cobblestone', group: 'Stone', desc: 'Rounded stones set in dirt',
  params: [
    { id: 'count', label: 'Stones across', type: 'int', def: 8, min: 2, max: 30, step: 1 },
    { id: 'stone', label: 'Stone colour', type: 'color', def: '#7f7b74' },
    { id: 'gap', label: 'Gaps', type: 'num', def: 0.4, min: 0, max: 1 },
    { id: 'variation', label: 'Colour variation', type: 'num', def: 0.6, min: 0, max: 1 },
    relief(2.5), seed,
  ],
  build: (p, g) => {
    const c = g.cells(p.count, 0.9, 1);
    const shape = g.levels(c, 0.02 + p.gap * 0.08, 0.2 + p.gap * 0.1, { ch: 1, gamma: 0.6 });
    const surf = g.noise(p.count * 6, 5, 0.55, 2);
    const stones = g.vary(g.blend(g.constant(p.stone), g.gradmap(surf, [[0, '#555555'], [1, '#bbbbbb']]), 6, 0.6), g.channel(c, 2), 0.04 * p.variation, 0.4 * p.variation, 0.4 * p.variation);
    const dirt = g.gradmap(g.noise(30, 4, 0.5, 3), [[0, '#2c241c'], [1, '#54473a']]);
    const col = g.mix(dirt, stones, shape);
    const height = g.blend(shape, surf, 0, 0.12, shape);
    return { color: col, rough: g.mix(g.constant(0.97), g.blend(g.constant(0.7), surf, 0, 0.25), shape), height, relief: p.relief };
  },
});

add({
  id: 'floor-tiles', name: 'Floor Tiles', group: 'Stone', desc: 'Square tiles with grout',
  params: [
    { id: 'count', label: 'Tiles across', type: 'int', def: 6, min: 1, max: 32, step: 1 },
    { id: 'tile', label: 'Tile colour', type: 'color', def: '#d9d4c8' },
    { id: 'grout', label: 'Grout colour', type: 'color', def: '#6f6a62' },
    { id: 'gap', label: 'Grout width', type: 'num', def: 0.008, min: 0.001, max: 0.04, step: 0.001 },
    { id: 'gloss', label: 'Tile roughness', type: 'num', def: 0.18, min: 0, max: 1 },
    { id: 'variation', label: 'Colour variation', type: 'num', def: 0.25, min: 0, max: 1 },
    { id: 'checker', label: 'Checkerboard', type: 'bool', def: false },
    { id: 'tile2', label: 'Second colour', type: 'color', def: '#262626' },
    relief(1.5), seed,
  ],
  build: (p, g) => {
    const b = g.bricks({ rows: p.count, cols: p.count, offset: 0, mortar: p.gap, bevel: 0.004 });
    const per = g.channel(b, 1);
    let tile = g.vary(g.constant(p.tile), per, 0.01 * p.variation, 0.2 * p.variation, 0.25 * p.variation);
    if (p.checker) tile = g.mix(tile, g.vary(g.constant(p.tile2), per, 0, 0, 0.2 * p.variation), g.checker(p.count));
    const col = g.mix(g.vary(g.constant(p.grout), g.noise(50, 4, 0.5, 2), 0, 0, 0.3), tile, b);
    const sc = g.scratches({ count: 30, length: 0.08, width: 0.0015, seed: 3 });
    return { color: col, rough: g.mix(g.constant(0.92), g.blend(g.constant(p.gloss), sc, 2, 0.2), b), height: g.blend(g.levels(b, 0, 1), sc, 3, 0.05), relief: p.relief };
  },
});

add({
  id: 'wood-planks', name: 'Wood Planks', group: 'Wood', desc: 'Floor or wall planks with grain and per-plank tone',
  params: [
    { id: 'planks', label: 'Planks across', type: 'int', def: 6, min: 1, max: 24, step: 1 },
    { id: 'lengths', label: 'Planks along', type: 'int', def: 2, min: 1, max: 8, step: 1 },
    { id: 'light', label: 'Light wood', type: 'color', def: '#a8723f' },
    { id: 'dark', label: 'Dark wood', type: 'color', def: '#4f2c12' },
    { id: 'grain', label: 'Grain', type: 'num', def: 0.6, min: 0, max: 1 },
    { id: 'variation', label: 'Plank variation', type: 'num', def: 0.5, min: 0, max: 1 },
    { id: 'rough', label: 'Roughness', type: 'num', def: 0.55, min: 0, max: 1 },
    relief(1), seed,
  ],
  build: (p, g) => {
    // planks run along y: rows are the planks' ends, columns the planks side by side
    const b = g.bricks({ rows: p.lengths, cols: p.planks, offset: 0, mortar: 0.004, bevel: 0.002, jitterOffset: 0 });
    const grainN = g.warp(g.noise([p.planks * 10, 3], 5, 0.6, 2), g.noise([4, 2], 4, 0.5, 3), 0.15);
    const fibres = g.noise([p.planks * 60, 2], 3, 0.5, 4);
    const tone = g.blend(grainN, fibres, 6, 0.5 * p.grain);
    let col = g.gradmap(g.levels(tone, 0.3, 0.7), [[0, p.dark], [0.6, p.light], [1, p.dark]]);
    col = g.vary(col, g.channel(b, 1), 0.02 * p.variation, 0.25 * p.variation, 0.4 * p.variation);
    const face = g.levels(b, 0, 1);
    col = g.blend(col, g.constant('#1e140b'), 0, 0.85, g.invert(face));
    const height = g.blend(face, tone, 0, 0.1 * p.grain, face);
    return { color: col, rough: g.blend(g.constant(p.rough), tone, 0, 0.15), height, relief: p.relief };
  },
});

add({
  id: 'fabric', name: 'Woven Fabric', group: 'Fabric', desc: 'Cloth woven over and under, with fuzz',
  params: [
    { id: 'tint', label: 'Colour', type: 'color', def: '#3f5a7a' },
    { id: 'tint2', label: 'Cross thread colour', type: 'color', def: '#34495f' },
    { id: 'count', label: 'Threads across', type: 'int', def: 48, min: 8, max: 256, step: 1 },
    { id: 'fuzz', label: 'Fuzz', type: 'num', def: 0.4, min: 0, max: 1 },
    relief(1.2), seed,
  ],
  build: (p, g) => {
    const w = g.weave(p.count, 0.92); const which = g.channel(w, 1);
    const fz = g.noise(p.count * 3, 4, 0.6, 1);
    let col = g.mix(g.constant(p.tint), g.constant(p.tint2), which);
    col = g.blend(col, g.gradmap(g.levels(w, 0, 1), [[0, '#303030'], [1, '#d6d6d6']]), 1, 0.9);
    col = g.vary(col, fz, 0, 0.1 * p.fuzz, 0.3 * p.fuzz);
    return { color: col, rough: g.blend(g.constant(0.93), fz, 0, 0.05), height: g.blend(g.levels(w, 0, 1), fz, 0, 0.2 * p.fuzz), relief: p.relief };
  },
});

add({
  id: 'carbon-fiber', name: 'Carbon Fiber', group: 'Fabric', desc: 'Twill carbon weave under clear coat',
  params: [
    { id: 'count', label: 'Weave size', type: 'int', def: 24, min: 6, max: 128, step: 1 },
    { id: 'tint', label: 'Colour', type: 'color', def: '#1b1c1f' },
    { id: 'gloss', label: 'Coat roughness', type: 'num', def: 0.15, min: 0, max: 1 },
    relief(0.6), seed,
  ],
  build: (p, g) => {
    const w = g.weave(p.count, 1); const sheen = g.levels(w, 0.2, 1, { gamma: 1.6 });
    const col = g.blend(g.constant(p.tint), g.gradmap(sheen, [[0, '#000000'], [1, '#4a4c52']]), 2, 1);
    return { color: col, rough: g.blend(g.constant(p.gloss), w, 0, 0.08), height: g.blend(g.constant(0.5), w, 0, 0.3), relief: p.relief };
  },
});

add({
  id: 'leather', name: 'Leather', group: 'Organic', desc: 'Grained hide with creases',
  params: [
    { id: 'tint', label: 'Colour', type: 'color', def: '#5a3420' },
    { id: 'grain', label: 'Grain size', type: 'int', def: 36, min: 8, max: 120, step: 1 },
    { id: 'creases', label: 'Creases', type: 'num', def: 0.5, min: 0, max: 1 },
    { id: 'rough', label: 'Roughness', type: 'num', def: 0.55, min: 0, max: 1 },
    relief(1.4), seed,
  ],
  build: (p, g) => {
    const c = g.cells(p.grain, 1, 1); const edges = g.levels(c, 0, 0.12, { ch: 1, gamma: 0.7 });
    const big = g.levels(g.cells(5, 1, 2), 0, 0.06, { ch: 1, invert: true });
    const height = g.blend(g.blend(edges, g.noise(p.grain * 2, 3, 0.5, 3), 0, 0.15), big, 3, 0.35 * p.creases);
    const col = g.vary(g.blend(g.constant(p.tint), g.gradmap(height, [[0, '#4a4a4a'], [1, '#c8c8c8']]), 6, 0.5), g.noise(4, 5, 0.5, 4), 0.01, 0.2, 0.25);
    return { color: col, rough: g.blend(g.constant(p.rough), height, 3, 0.15), height, relief: p.relief };
  },
});

add({
  id: 'plastic', name: 'Textured Plastic', group: 'Synthetic', desc: 'Moulded plastic with a fine bump or a sand finish',
  params: [
    { id: 'tint', label: 'Colour', type: 'color', def: '#d24d3c' },
    { id: 'rough', label: 'Roughness', type: 'num', def: 0.45, min: 0, max: 1 },
    { id: 'bump', label: 'Bump size', type: 'int', def: 120, min: 16, max: 512, step: 1 },
    { id: 'bumpAmt', label: 'Bumps', type: 'num', def: 0.5, min: 0, max: 1 },
    { id: 'scuffs', label: 'Scuffs', type: 'num', def: 0.2, min: 0, max: 1 },
    relief(0.8), seed,
  ],
  build: (p, g) => {
    const b = g.noise(p.bump, 3, 0.5, 1);
    const sc = g.scratches({ count: 50 * p.scuffs, length: 0.06, width: 0.003, seed: 2 });
    const col = g.blend(g.vary(g.constant(p.tint), g.noise(3, 4, 0.5, 3), 0, 0.05, 0.06), g.constant('#ffffff'), 7, 0.25 * p.scuffs, sc);
    return { color: col, rough: g.blend(g.blend(g.constant(p.rough), b, 0, 0.12 * p.bumpAmt), sc, 2, 0.25 * p.scuffs), height: g.blend(g.constant(0.5), b, 0, 0.5 * p.bumpAmt), relief: p.relief };
  },
});

add({
  id: 'powder-coated', name: 'MatFinish Powder Coated', group: 'Synthetic', desc: 'Powder-coated paint: a satin finish with a fine orange-peel bump, plain or with a metallic flake',
  params: [
    { id: 'tint', label: 'Colour', type: 'color', def: '#2f5d8a' },
    { id: 'rough', label: 'Roughness', type: 'num', def: 0.42, min: 0, max: 1, title: 'Gloss (low) to matt (high); powder coats are usually satin' },
    { id: 'peel', label: 'Orange peel size', type: 'int', def: 90, min: 16, max: 512, step: 1, title: 'How many bumps fit across a tile (higher: finer)' },
    { id: 'peelAmt', label: 'Orange peel', type: 'num', def: 0.6, min: 0, max: 1 },
    { id: 'flake', label: 'Metallic flake', type: 'num', def: 0, min: 0, max: 1, title: 'Metal flakes in the powder (metallic powder coat)' },
    { id: 'vary', label: 'Colour variation', type: 'num', def: 0.15, min: 0, max: 1 },
    relief(0.6), seed,
  ],
  build: (p, g) => {
    // orange peel: soft round cells blurred into gentle dimples, with a little noise so it is not a pattern
    const cells = g.levels(g.invert(g.cells(p.peel, 0.9)), 0.25, 1, { gamma: 0.7 });
    const peel = g.blur(g.blend(cells, g.noise(p.peel * 1.5, 2, 0.5, 4), 0, 0.3), 1.5);
    const flake = g.levels(g.noise(Math.min(1024, p.peel * 6), 1, 0.5, 9), 0.62, 0.8);
    const col = g.blend(g.vary(g.constant(p.tint), g.noise(4, 4, 0.5, 3), 0.01, 0.04 * p.vary, 0.08 * p.vary), g.constant('#ffffff'), 0, 0.18 * p.flake, flake);
    return { color: col, rough: g.blend(g.blend(g.constant(p.rough), peel, 0, 0.06 * p.peelAmt), g.constant(Math.max(0, p.rough - 0.2)), 0, p.flake, flake),
      metal: g.blend(g.constant(0), flake, 0, p.flake), height: g.blend(g.constant(0.5), peel, 0, 0.6 * p.peelAmt), relief: p.relief };
  },
});

add({
  id: 'scifi-panels', name: 'Sci-fi Panels', group: 'Synthetic', desc: 'Hull panels with seams, rivets and wear',
  params: [
    { id: 'rows', label: 'Panels down', type: 'int', def: 4, min: 1, max: 16, step: 1 },
    { id: 'cols', label: 'Panels across', type: 'int', def: 3, min: 1, max: 16, step: 1 },
    { id: 'tint', label: 'Colour', type: 'color', def: '#c3c7cc' },
    { id: 'rivets', label: 'Rivets', type: 'num', def: 0.6, min: 0, max: 1 },
    { id: 'wear', label: 'Wear', type: 'num', def: 0.3, min: 0, max: 1 },
    { id: 'metal', label: 'Metallic', type: 'num', def: 1, min: 0, max: 1 },
    relief(1.8), seed,
  ],
  build: (p, g) => {
    const b = g.bricks({ rows: p.rows, cols: p.cols, offset: 0.25, mortar: 0.004, bevel: 0.003, jitterOffset: 0.4 });
    const face = g.levels(b, 0, 1);
    const near = g.levels(g.blur(g.invert(face), 0.01), 0.04, 0.12);   // close to a seam
    const riv = g.levels(g.blend(g.dots({ count: Math.max(p.rows, p.cols) * 8, radius: 0.22 }), near, 1, 1), 0.05, 0.7);
    const per = g.channel(b, 1);
    const sc = g.scratches({ count: 50 * p.wear, length: 0.08, width: 0.002, seed: 2 });
    let col = g.vary(g.constant(p.tint), per, 0, 0.1, 0.18);
    col = g.blend(col, g.constant('#2a2c30'), 0, 0.85, g.invert(face));
    col = g.blend(col, g.constant('#ffffff'), 7, 0.4 * p.wear, sc);
    const height = g.blend(g.blend(face, riv, 4, p.rivets), sc, 3, 0.08);
    return { color: col, rough: g.blend(g.blend(g.constant(0.38), per, 0, 0.2), sc, 2, 0.3 * p.wear), metal: g.constant(p.metal), height, relief: p.relief };
  },
});

add({
  id: 'ground', name: 'Dirt Ground', group: 'Organic', desc: 'Earth with pebbles and damp patches',
  params: [
    { id: 'tint', label: 'Colour', type: 'color', def: '#6b5236' },
    { id: 'pebbles', label: 'Pebbles', type: 'num', def: 0.5, min: 0, max: 1 },
    { id: 'damp', label: 'Damp patches', type: 'num', def: 0.3, min: 0, max: 1 },
    relief(2), seed,
  ],
  build: (p, g) => {
    const soil = g.noise(24, 6, 0.6, 1);
    const peb = g.levels(g.cells(36, 1, 2), 0.2 - p.pebbles * 0.15, 0.35 - p.pebbles * 0.15, { invert: true, gamma: 0.5 });
    const damp = g.levels(g.noise(3, 5, 0.55, 3), 0.75 - p.damp * 0.4, 0.95 - p.damp * 0.4);
    let col = g.vary(g.blend(g.constant(p.tint), g.gradmap(soil, [[0, '#3a3a3a'], [1, '#c4c4c4']]), 6, 0.6), g.noise(6, 4, 0.5, 4), 0.02, 0.2, 0.3);
    col = g.mix(col, g.gradmap(g.cells(36, 1, 2), [[0, '#8f8a80'], [1, '#5f5a52']]), peb);
    col = g.blend(col, g.constant('#000000'), 1, 0.45, damp);
    const height = g.blend(g.blend(g.constant(0.45), soil, 0, 0.35), peb, 4, 1);
    return { color: col, rough: g.blend(g.blend(g.constant(0.95), peb, 3, 0.2), damp, 3, 0.5), height, relief: p.relief };
  },
});
