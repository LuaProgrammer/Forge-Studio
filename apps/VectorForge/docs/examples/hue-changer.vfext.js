// @name Hue Changer
// Changes the hue, saturation and brightness of every color in the selection, each color on its own, so the artwork
// keeps its shading: a darker red piece becomes a darker green one.
//   Adjust     Shift (turn the hue wheel, move saturation / brightness), Set hue (one hue, each color keeping its own
//              shading) or Match a color (pick one color of the art and what it becomes; the rest follow); contrast
//              and vibrance on top.
//   Range      Only some colors, like Photoshop's Hue/Saturation: reds, yellows, … a custom hue range or the colors you
//              picked, with a soft edge; and only shadows, midtones or highlights (a brightness range).
//   Colors     Every color of the selection: leave one out, or give it a color of its own.
//   Spread     The same change for everything, or each selected object turned a step further (a rainbow); or make
//              variations: copies beside the original, each turned another step (item rarities, team colors…).
// A hue map shows where every hue goes (top: before, bottom: after); before / after swatches show the art's colors.
// It is a live effect: the settings and the original colors are kept on the artwork (vf.setData), so running Hue
// Changer on it again edits the same effect (or turns it off) instead of recoloring the result.
// It ships with VectorForge (Extensions › Color › Hue Changer…) and uses only the public `vf` API from the AI prompt.

const RANGES = { reds: 0, yellows: 60, greens: 120, cyans: 180, blues: 240, magentas: 300 };
const wrap = (h) => ((h % 360) + 360) % 360;
/** Shortest turn from hue a to hue b (−180…180). */
const turn = (a, b) => { const d = wrap(b - a); return d > 180 ? d - 360 : d; };
/** How far a relative step (−100…100) must go to move `from` to `to` (0…100), as vf.colors.shift moves it. */
function stepBetween(from, to) {
  if (Math.abs(to - from) < 1e-6) return 0;
  if (to > from) return from >= 100 ? 0 : ((to - from) / (100 - from)) * 100;
  return from <= 0 ? 0 : (to / from - 1) * 100;
}
const isGray = (c) => c.s < 4 || c.v < 4;
const KEY = 'hueChanger';
/** An object's colors as they are kept and put back: fill, stroke, extra strokes, text letter colors. */
const lookOf = (id) => { const n = vf.node(id); return { fill: n.style.fill, stroke: n.style.stroke, strokes: n.style.strokes ?? null, runs: n.type === 'text' ? n.runs ?? null : null }; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function putLook(id, l) {
  const patch = { style: { fill: l.fill, stroke: l.stroke, strokes: l.strokes ?? undefined } };
  if (l.runs) patch.runs = l.runs;
  vf.update(id, patch);
}
/** Every object at and inside the given ones that has its own colors (not groups or layers). */
function leavesOf(ids) {
  const out = [];
  const walk = (id) => { const n = vf.node(id); if (!n) return; const kids = vf.children(id); if (kids.length) kids.forEach(walk); if (n.type !== 'group' && n.type !== 'layer') out.push(id); };
  ids.forEach(walk);
  return out;
}

/** How much a color takes part (0…1): its hue in the range (soft edge) and its brightness in the brightness range. */
function weight(c, v) {
  let w = 1;
  if (v.range !== 'all') {
    if (isGray(c)) return 0;
    const centers = v.range === 'picked' ? v.picked.map((p) => vf.colors.hsv(p).h) : [v.range === 'custom' ? v.center : RANGES[v.range]];
    const half = v.width / 2, soft = Math.max(0.001, v.feather);
    w = Math.max(0, ...centers.map((h) => { const d = Math.abs(turn(h, c.h)); return d <= half ? 1 : d >= half + soft ? 0 : 1 - (d - half) / soft; }));
  }
  const [lo, hi] = v.bright, soft = Math.max(0.001, v.brightSoft);
  const below = lo - c.v, above = c.v - hi;
  if (below > 0) w *= Math.max(0, 1 - below / soft);
  if (above > 0) w *= Math.max(0, 1 - above / soft);
  return w;
}

/**
 * The change for one color. `extra`: the hue turned further (the spread across objects, or a variation's step).
 * Returns the color unchanged when it's left out.
 */
function changeColor(hex, v, extra = 0) {
  const key = hex.toLowerCase();
  if (v.excluded.includes(key)) return hex;
  if (v.overrides[key]) return v.overrides[key];
  const c = vf.colors.hsv(hex);
  // Grays have no hue to turn: Shift and Match leave them (when asked to); Set hue tints them (Photoshop's Colorize).
  if (v.keepGrays && isGray(c) && v.mode !== 'set') return hex;
  const w = weight(c, v);
  if (w <= 0) return hex;
  let out;
  if (v.mode === 'set' && isGray(c)) {
    if (!v.tint) return hex;
    // The new hue at the tint's saturation, the gray's own lightness kept: light grays turn light, dark ones dark.
    out = vf.colors.fromHsl(v.hue, v.tint * w, vf.colors.hsl(hex).l);
    if (v.val) out = vf.colors.shift(out, { v: v.val * w });
  } else if (v.mode === 'set') {
    // Turn towards the new hue (all the way where the range is whole), each color keeping its own shading.
    out = vf.colors.shift(hex, { h: (turn(c.h, v.hue) + extra) * w, s: v.sat * w, v: v.val * w });
  } else if (v.mode === 'match') {
    const a = vf.colors.hsv(v.key || hex), b = vf.colors.hsv(v.target);
    out = vf.colors.shift(hex, { h: (turn(a.h, b.h) + extra) * w, s: stepBetween(a.s, b.s) * w, v: stepBetween(a.v, b.v) * w });
  } else {
    out = vf.colors.shift(hex, { h: (v.shift.h + extra) * w, s: v.shift.s * w, v: v.shift.v * w });
  }
  if (v.vibrance || v.contrast) {
    const o = vf.colors.hsv(out);
    // Vibrance lifts dull colors more than vivid ones; contrast pushes brightness away from (or towards) the middle.
    const s = v.vibrance ? Math.min(100, Math.max(0, o.s + (v.vibrance >= 0 ? (100 - o.s) * (1 - o.s / 100) : o.s) * (v.vibrance / 100) * w)) : o.s;
    const val = v.contrast ? Math.min(100, Math.max(0, 50 + (o.v - 50) * (1 + (v.contrast / 100) * w))) : o.v;
    out = vf.colors.fromHsv(o.h, s, val);
  }
  return out;
}

vf.register({
  id: 'hue-changer',
  name: 'Hue Changer…',
  menu: 'Color',
  description: 'Shift the hue, saturation and brightness of every color in the selection, keeping its shading',
  needsSelection: true,
  run() {
    const ids = vf.order(vf.selection());
    if (!ids.length) { vf.toast('Select the artwork to recolor first'); return; }
    // An effect already on the artwork: its settings, and each object's colors from before it (unless the object was
    // recolored by hand since — then its colors now are the starting point).
    const saved = ids.map((id) => vf.data(id, KEY)).find(Boolean)?.settings ?? null;
    const leaves = leavesOf(ids);
    const original = new Map(leaves.map((id) => { const d = vf.data(id, KEY), now = lookOf(id); return [id, d && same(now, d.after) ? d.before : now]; }));
    const restore = () => { for (const [id, l] of original) if (!same(lookOf(id), l)) putLook(id, l); };
    // The colors to work from (read once, from the originals: the live preview changes the canvas meanwhile).
    restore();
    const lists = {
      both: vf.colors.list(ids).map((c) => c.color),
      fill: vf.colors.list(ids, { stroke: false }).map((c) => c.color),
      stroke: vf.colors.list(ids, { fill: false }).map((c) => c.color),
    };
    if (!lists.both.length) { vf.toast('The selection has no colors to change'); return; }
    const key = lists.both.find((c) => !isGray(vf.colors.hsv(c))) ?? lists.both[0];
    // Gray art (a clay 3D render, a sketch) has no hue to shift: it starts in Set hue, which tints grays.
    const allGray = lists.both.every((c) => isGray(vf.colors.hsv(c)));
    const which = (v) => ({ fill: v.fill, stroke: v.stroke });
    const colorsIn = (v) => (v.fill && v.stroke ? lists.both : v.fill ? lists.fill : v.stroke ? lists.stroke : []);
    const box = vf.bounds(ids);
    vf.revert(); // the originals were only put back to read their colors
    // Settings to keep on the artwork (everything but the read-outs).
    const settingsOf = (v) => { const o = { ...v }; delete o.before; delete o.after; return o; };
    /** Start each field at the effect's saved value. */
    const seed = (list) => { for (const f of list) { if (saved && f.key && f.key in saved) f.value = saved[f.key]; if (f.fields) seed(f.fields); if (f.tabs) f.tabs.forEach((t) => seed(t.fields)); } return list; };

    vf.ui.dialog({
      title: 'Hue Changer',
      icon: 'swatches',
      okLabel: 'Apply',
      live: true,
      // run always starts from the original colors, so it can run again on its own result.
      absolute: true,
      wide: true,
      fields: seed([
        { type: 'row', visible: () => !!saved, fields: [
          { key: 'on', label: 'Effect on', type: 'toggle', value: true, title: 'Off puts the original colors back and removes the effect' },
          { type: 'note', text: (v) => (v.on ? 'Editing the Hue Changer effect already on this artwork: the original colors are kept, so nothing is recolored twice.' : 'The original colors come back and the effect is removed.') },
        ] },
        { type: 'tabs', tabs: [
          { label: 'Adjust', icon: 'color', fields: [
            { key: 'mode', type: 'segmented', value: allGray ? 'set' : 'shift', options: [
              { value: 'shift', label: 'Shift', title: 'Turn the hue and move saturation / brightness of every color' },
              { value: 'set', label: 'Set hue', title: 'One hue for everything, each color keeping its own shading' },
              { value: 'match', label: 'Match a color', title: 'Pick a color of the art and the color it should become' },
            ] },
            { type: 'note', visible: (v) => allGray && v.mode !== 'set', text: 'This artwork is all grays, which have no hue to turn: use Set hue to tint it.' },
            { key: 'key', label: 'Key color (the sliders show what happens to it)', type: 'swatches', value: key, pick: true, colors: () => lists.both },
            { key: 'shift', label: 'Shift every color', type: 'hsv', relative: true, value: { h: 0, s: 0, v: 0 }, base: (v) => v.key, visible: (v) => v.mode === 'shift' },
            { key: 'hue', label: 'Hue', type: 'colorslider', channel: 'hue', value: 120, base: (v) => v.key, visible: (v) => v.mode === 'set' },
            { key: 'sat', label: 'Saturation', type: 'colorslider', channel: 'saturation', relative: true, value: 0,
              base: (v) => vf.colors.shift(v.key, { h: v.hue }, true), visible: (v) => v.mode === 'set' },
            { key: 'val', label: 'Brightness', type: 'colorslider', channel: 'value', relative: true, value: 0,
              base: (v) => vf.colors.shift(v.key, { h: v.hue }, true), visible: (v) => v.mode === 'set' },
            { key: 'tint', label: 'Grays, white and black get this saturation', type: 'colorslider', channel: 'saturation', value: 60,
              base: (v) => vf.colors.fromHsv(v.hue, 100, 100), visible: (v) => v.mode === 'set', title: 'Gray parts have no hue of their own: they are tinted this strongly (0 leaves them gray), keeping their lightness' },
            { key: 'target', label: 'Becomes', type: 'color', value: vf.colors.shift(key, { h: 120 }), visible: (v) => v.mode === 'match' },
            { type: 'note', visible: (v) => v.mode === 'match', text: 'The key color turns into this color; every other color moves by the same hue, saturation and brightness step.' },
            { type: 'row', fields: [
              { key: 'contrast', label: 'Contrast', type: 'slider', value: 0, min: -100, max: 100, suffix: '%', title: 'Push brightness away from the middle (or towards it)' },
              { key: 'vibrance', label: 'Vibrance', type: 'slider', value: 0, min: -100, max: 100, suffix: '%', title: 'Saturate dull colors more than vivid ones' },
            ] },
          ] },
          { label: 'Range', icon: 'filter', fields: [
            { key: 'range', label: 'Colors to change', type: 'select', value: 'all', options: [
              ['all', 'All colors'], ['reds', 'Reds'], ['yellows', 'Yellows'], ['greens', 'Greens'], ['cyans', 'Cyans'], ['blues', 'Blues'], ['magentas', 'Magentas'],
              ['custom', 'Custom hue range'], ['picked', 'Picked colors (Colors tab)'],
            ] },
            { key: 'center', label: 'Center hue', type: 'colorslider', channel: 'hue', value: 0, base: '#ff0000', visible: (v) => v.range === 'custom' },
            { type: 'row', visible: (v) => v.range !== 'all', fields: [
              { key: 'width', label: 'Width', type: 'slider', value: 60, min: 1, max: 360, suffix: '°', title: 'How wide the fully changed range is' },
              { key: 'feather', label: 'Soft edge', type: 'slider', value: 30, min: 0, max: 180, suffix: '°', title: 'Colors just outside it change partly' },
            ] },
            { key: 'bright', label: 'Brightness range (shadows … highlights)', type: 'pair', labels: ['From', 'To'], value: [0, 100], min: 0, max: 100, suffix: '%',
              title: 'Only colors this bright change: e.g. 0–40 for the shadows, 60–100 for the highlights' },
            { key: 'brightSoft', label: 'Brightness soft edge', type: 'slider', value: 10, min: 0, max: 50, suffix: '%' },
            { key: 'keepGrays', label: 'Keep grays, black and white (Shift and Match)', type: 'check', value: true, title: 'Colors without a hue stay as they are; Set hue tints them instead (Adjust tab)' },
            { type: 'note', text: (v) => { const all = colorsIn(v), n = all.filter((c) => { const h = vf.colors.hsv(c); return weight(h, v) > 0 && !(v.keepGrays && isGray(h) && v.mode !== 'set'); }).length; return `${n} of ${all.length} colors take part.`; } },
          ] },
          { label: 'Colors', icon: 'swatches', fields: [
            { key: 'pick', label: 'The selection’s colors (click one)', type: 'swatches', pick: true, value: key, colors: () => lists.both },
            { type: 'row', fields: [
              { type: 'button', label: 'Leave out', icon: 'eyeOff', title: 'This color stays as it is', onClick: (v, ui) => { const k = String(v.pick).toLowerCase(); ui.set('excluded', [...new Set([...v.excluded, k])]); } },
              { type: 'button', label: 'Include again', icon: 'eye', title: 'This color takes part again', onClick: (v, ui) => { const k = String(v.pick).toLowerCase(); const o = { ...v.overrides }; delete o[k]; ui.set('overrides', o); ui.set('excluded', v.excluded.filter((x) => x !== k)); } },
              { type: 'button', label: 'Add to Picked range', icon: 'plus', title: 'Use its hue on the Range tab (Picked colors)', onClick: (v, ui) => { ui.set('picked', [...new Set([...v.picked, String(v.pick).toLowerCase()])]); ui.set('range', 'picked'); } },
            ] },
            { type: 'row', fields: [
              { key: 'own', label: 'Its own color', type: 'color', value: '#ffffff' },
              { type: 'button', label: 'Use for this color', icon: 'check', onClick: (v, ui) => ui.set('overrides', { ...v.overrides, [String(v.pick).toLowerCase()]: v.own }) },
            ] },
            { key: 'excluded', label: 'Left out', type: 'swatches', value: [], colors: (v) => v.excluded },
            { key: 'overrides', label: 'Own colors (before, after, …)', type: 'swatches', value: {}, colors: (v) => Object.entries(v.overrides).flat() },
            { key: 'picked', label: 'Picked colors', type: 'swatches', value: [], colors: (v) => v.picked },
            { type: 'button', label: 'Clear all', icon: 'trash', onClick: (v, ui) => { ui.set('excluded', []); ui.set('overrides', {}); ui.set('picked', []); } },
          ] },
          { label: 'Spread', icon: 'radial', fields: [
            { key: 'spread', label: 'Across the selected objects', type: 'segmented', value: 'same', visible: () => ids.length > 1, options: [
              { value: 'same', label: 'Same change' }, { value: 'rainbow', label: 'Each a step further', title: 'Object 1 gets the change, object 2 that and one step more, …' },
            ] },
            { key: 'variations', label: 'Make variations (copies beside the original)', type: 'toggle', value: false },
            { key: 'step', label: 'Step', type: 'slider', value: 45, min: -180, max: 180, suffix: '°', visible: (v) => v.spread === 'rainbow' || v.variations },
            { type: 'row', visible: (v) => v.variations, fields: [
              { key: 'count', label: 'Copies', type: 'number', value: 4, min: 1, max: 24, integer: true },
              { key: 'gapV', label: 'Spacing', type: 'number', value: 24, min: 0, suffix: 'px' },
              { key: 'dir', label: 'Place', type: 'segmented', value: 'right', options: [{ value: 'right', label: 'Right' }, { value: 'below', label: 'Below' }] },
            ] },
            { type: 'note', visible: (v) => v.variations, text: (v) => `The original stays; copy n gets the change with the hue turned n × ${v.step}° further.` },
          ] },
        ] },
        { type: 'group', label: 'Apply to', icon: 'color', fields: [
          { type: 'row', fields: [
            { key: 'fill', label: 'Fills', type: 'check', value: true },
            { key: 'stroke', label: 'Strokes', type: 'check', value: true },
          ] },
        ] },
        // Where each hue goes: the top band is the hue wheel, the bottom band the same hues after the change.
        { type: 'preview', label: 'Hue map (before / after)', height: 36, draw(ctx, v, w, h) {
          const n = Math.max(2, Math.floor(w / 3));
          for (let i = 0; i < n; i++) {
            const hex = vf.colors.fromHsv((i / n) * 360, 85, 90);
            ctx.fillStyle = hex; ctx.fillRect((i / n) * w, 0, w / n + 1, h / 2 - 1);
            ctx.fillStyle = changeColor(hex, v); ctx.fillRect((i / n) * w, h / 2 + 1, w / n + 1, h / 2 - 1);
          }
        } },
        { key: 'before', label: 'Before', type: 'swatches', colors: (v) => colorsIn(v) },
        { key: 'after', label: 'After', type: 'swatches', colors: (v) => colorsIn(v).map((c) => changeColor(c, v)) },
      ]),
      buttons: [
        { label: 'Reset', icon: 'undo', run(v, ui) {
          ui.set('shift', { h: 0, s: 0, v: 0 }); ui.set('hue', vf.colors.hsv(v.key).h); ui.set('sat', 0); ui.set('val', 0); ui.set('target', v.key);
          ui.set('contrast', 0); ui.set('vibrance', 0); ui.set('range', 'all'); ui.set('bright', [0, 100]);
        } },
      ],
      run(v) {
        // Always from the original colors (an effect already on the art is changed, not stacked).
        restore();
        if (v.on === false) {
          for (const id of [...ids, ...leaves]) vf.setData(id, KEY, undefined);
          return;
        }
        if (v.variations) {
          // Copies beside the original, each turned one more step; the original stays as it is.
          for (let k = 1; k <= v.count; k++) {
            const dx = v.dir === 'right' ? k * (box.w + v.gapV) : 0, dy = v.dir === 'below' ? k * (box.h + v.gapV) : 0;
            const copies = ids.map((id) => vf.duplicate(id));
            const g = copies.length > 1 ? vf.group(copies, `Variation ${k}`) : copies[0];
            vf.translate(g, dx, dy);
            copies.forEach((c) => vf.colors.map(c, (hex) => changeColor(hex, v, k * v.step), which(v)));
            // Copies are plain recolors (no effect to edit on them).
            for (const c of [...copies, ...leavesOf(copies)]) vf.setData(c, KEY, undefined);
          }
          return;
        }
        ids.forEach((id, i) => vf.colors.map(id, (c) => changeColor(c, v, v.spread === 'rainbow' ? i * v.step : 0), which(v)));
        // Keep the effect on the artwork: the settings on the selected objects, before / after on each colored one.
        for (const id of leaves) vf.setData(id, KEY, { before: original.get(id), after: lookOf(id) });
        for (const id of ids) vf.setData(id, KEY, { ...(vf.data(id, KEY) ?? {}), settings: settingsOf(v) });
      },
    });
  },
});
