// @name Hue Changer
// Changes the hue, saturation and brightness of every color in the selection, each color on its own, so the artwork
// keeps its shading: a darker red piece becomes a darker green one. Three ways: Shift (turn the hue wheel and move
// saturation / brightness), Match (pick one color of the art and the color it should become; the rest follow), and
// Colorize (one hue for everything, each color keeping its own saturation and brightness).
// It ships with VectorForge (Extensions › Color › Hue Changer…) and uses only the public `vf` API from the AI prompt,
// so an assistant given that prompt can write the same extension.

/** How far a relative step (−100…100) must go to move `from` to `to` (0…100), as vf.colors.shift moves it. */
function stepBetween(from, to) {
  if (Math.abs(to - from) < 1e-6) return 0;
  if (to > from) return from >= 100 ? 0 : ((to - from) / (100 - from)) * 100;
  return from <= 0 ? 0 : (to / from - 1) * 100;
}
/** A gray, black or white: no hue worth turning. */
const isGray = (hex) => { const c = vf.colors.hsv(hex); return c.s < 4 || c.v < 4; };

/** The change the dialog's values ask for, for one color. */
function changeColor(hex, v) {
  if (v.keepGrays && isGray(hex)) return hex;
  if (v.mode === 'colorize') return vf.colors.shift(hex, { h: v.hue, s: v.sat, v: v.val }, true);
  if (v.mode === 'match') {
    const a = vf.colors.hsv(v.key || hex), b = vf.colors.hsv(v.target.color ?? v.target);
    return vf.colors.shift(hex, { h: b.h - a.h, s: stepBetween(a.s, b.s), v: stepBetween(a.v, b.v) });
  }
  return vf.colors.shift(hex, { h: v.shift.h, s: v.shift.s, v: v.shift.v });
}

vf.register({
  id: 'hue-changer',
  name: 'Hue Changer…',
  menu: 'Color',
  description: 'Shift the hue, saturation and brightness of every color in the selection, keeping its shading',
  needsSelection: true,
  run() {
    const ids = vf.selection();
    if (!ids.length) { vf.toast('Select the artwork to recolor first'); return; }
    const used = vf.colors.list(ids).map((c) => c.color);
    if (!used.length) { vf.toast('The selection has no colors to change'); return; }
    // The key color: the most used color that has a hue (else the most used one).
    const key = used.find((c) => !isGray(c)) ?? used[0];
    const which = (v) => ({ fill: v.fill, stroke: v.stroke });
    // The colors as they are now (read once: the live preview changes the canvas while the dialog is open).
    const lists = {
      both: used,
      fill: vf.colors.list(ids, { stroke: false }).map((c) => c.color),
      stroke: vf.colors.list(ids, { fill: false }).map((c) => c.color),
    };
    const colorsIn = (v) => (v.fill && v.stroke ? lists.both : v.fill ? lists.fill : v.stroke ? lists.stroke : []);

    vf.ui.dialog({
      title: 'Hue Changer',
      icon: 'swatches',
      okLabel: 'Apply',
      live: true,
      wide: true,
      fields: [
        { key: 'mode', type: 'segmented', value: 'shift', options: [
          { value: 'shift', label: 'Shift', title: 'Turn the hue and move saturation / brightness of every color' },
          { value: 'match', label: 'Match a color', title: 'Pick a color of the art and the color it should become' },
          { value: 'colorize', label: 'Colorize', title: 'One hue for everything, each color keeping its shading' },
        ] },
        { key: 'key', label: 'Key color (the sliders show what happens to it)', type: 'swatches', value: key, pick: true, colors: () => used,
          title: 'Click one of the colors in the selection' },
        // Shift: relative sliders whose lines show the key color's result.
        { key: 'shift', label: 'Shift every color', type: 'hsv', relative: true, value: { h: 0, s: 0, v: 0 }, base: (v) => v.key,
          visible: (v) => v.mode === 'shift' },
        // Match: the key color goes to the target exactly; the others move by the same amounts.
        { key: 'target', label: 'Becomes', type: 'color', value: vf.colors.shift(key, { h: 120 }), visible: (v) => v.mode === 'match' },
        { type: 'note', text: 'The key color turns into this color; every other color moves by the same hue, saturation and brightness step.', visible: (v) => v.mode === 'match' },
        // Colorize: an absolute hue, relative saturation and brightness.
        { key: 'hue', label: 'Hue', type: 'colorslider', channel: 'hue', value: 120, base: (v) => v.key, visible: (v) => v.mode === 'colorize' },
        { key: 'sat', label: 'Saturation', type: 'colorslider', channel: 'saturation', relative: true, value: 0,
          base: (v) => vf.colors.shift(v.key, { h: v.hue }, true), visible: (v) => v.mode === 'colorize' },
        { key: 'val', label: 'Brightness', type: 'colorslider', channel: 'value', relative: true, value: 0,
          base: (v) => vf.colors.shift(v.key, { h: v.hue }, true), visible: (v) => v.mode === 'colorize' },
        { type: 'group', label: 'Apply to', icon: 'color', fields: [
          { type: 'row', fields: [
            { key: 'fill', label: 'Fills', type: 'check', value: true },
            { key: 'stroke', label: 'Strokes', type: 'check', value: true },
            { key: 'keepGrays', label: 'Keep grays, black and white', type: 'check', value: true,
              title: 'Colors without a hue stay as they are' },
          ] },
        ] },
        { key: 'before', label: 'Before', type: 'swatches', colors: (v) => colorsIn(v) },
        { key: 'after', label: 'After', type: 'swatches', colors: (v) => colorsIn(v).map((c) => changeColor(c, v)) },
      ],
      buttons: [
        { label: 'Reset', icon: 'undo', run(v, ui) { ui.set('shift', { h: 0, s: 0, v: 0 }); ui.set('hue', vf.colors.hsv(v.key).h); ui.set('sat', 0); ui.set('val', 0); ui.set('target', v.key); } },
      ],
      run(v) {
        for (const id of ids) vf.colors.map(id, (c) => changeColor(c, v), which(v));
      },
    });
  },
});
