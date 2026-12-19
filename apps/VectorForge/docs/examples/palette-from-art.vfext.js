// @name Color Palette from Art
// Collects the colors of the selected artwork into a palette: near-same colors merged, sorted, laid out as a row of
// labeled chips beside the art and/or added to the document's swatches.
vf.register({
  id: 'palette-from-art',
  name: 'Color Palette from Art…',
  menu: 'Color',
  description: 'Make a palette from the colors of the selection',
  needsSelection: true,
  run() {
    const ids = vf.selection();
    if (!ids.length) { vf.toast('Select some artwork first'); return; }

    /** Every color with how often it is used, for the fills / strokes asked for. */
    const gather = (v) => vf.colors.list(ids, { fill: v.fills, stroke: v.strokes });
    if (!gather({ fills: true, strokes: true }).length) { vf.toast('The selection has no colors (pictures don’t count)'); return; }

    /** How far apart two colors look (0…~441, plain RGB distance weighted a little for the eye). */
    const distance = (a, b) => {
      const x = vf.colors.rgb(a), y = vf.colors.rgb(b);
      return Math.sqrt(2 * (x.r - y.r) ** 2 + 4 * (x.g - y.g) ** 2 + 3 * (x.b - y.b) ** 2) / 3;
    };

    /** Merge colors closer than `tolerance` into the most used one of them, then sort and cut to `count`. */
    const palette = (v) => {
      const groups = [];
      for (const c of gather(v)) {              // most used first, so each group keeps its most used color
        const near = groups.find((g) => distance(g.color, c.color) <= v.tolerance);
        if (near) near.count += c.count; else groups.push({ color: c.color, count: c.count });
      }
      groups.sort((a, b) => b.count - a.count);  // the most used survive the cut
      const kept = groups.slice(0, v.count);
      // Hue from red: pinks and reds just under 360° count as just under 0°, so every red sorts first.
      const hsl = (c) => { const x = vf.colors.hsl(c.color); return { ...x, h: x.h >= 345 ? x.h - 360 : x.h }; };
      if (v.sort === 'hue') {
        // Grays (little saturation) go last, light to dark; colors by hue.
        kept.sort((a, b) => { const x = hsl(a), y = hsl(b), gx = x.s < 12, gy = y.s < 12;
          return gx !== gy ? (gx ? 1 : -1) : gx ? y.l - x.l : x.h - y.h || y.l - x.l; });
      } else if (v.sort === 'light') kept.sort((a, b) => hsl(b).l - hsl(a).l);
      return kept.map((g) => g.color);
    };

    /** Black or white text, whichever reads better on a color. */
    const ink = (hex) => (vf.colors.hsl(hex).l > 58 ? '#111111' : '#ffffff');

    vf.ui.dialog({
      title: 'Color Palette from Art',
      okLabel: 'Make Palette',
      live: true,
      absolute: true,
      fields: [
        { type: 'row', fields: [
          { key: 'fills', label: 'Fills', type: 'check', value: true, title: 'Take colors from fills (and text)' },
          { key: 'strokes', label: 'Strokes', type: 'check', value: true, title: 'Take colors from strokes' },
        ] },
        { key: 'count', label: 'Colors', type: 'slider', value: 12, min: 1, max: 48, integer: true, title: 'At most this many colors (the most used are kept)' },
        { key: 'tolerance', label: 'Merge similar', type: 'slider', value: 12, min: 0, max: 100, integer: true, title: 'Colors closer than this become one (0 = keep every color)' },
        { key: 'sort', label: 'Order', type: 'segmented', value: 'hue', options: [['hue', 'Hue'], ['light', 'Light to dark'], ['usage', 'Most used']], title: 'How the colors are ordered' },
        { key: 'preview', label: 'Palette', type: 'swatches', colors: (v) => palette(v), chip: 22 },
        { type: 'group', label: 'Output', fields: [
          { key: 'chips', label: 'Chips on the canvas', type: 'check', value: true, title: 'A row of labeled color chips under the artwork' },
          { key: 'size', label: 'Chip size', type: 'number', value: 48, min: 12, max: 400, suffix: 'px', visible: (v) => v.chips },
          { key: 'labels', label: 'Hex labels', type: 'check', value: true, visible: (v) => v.chips, title: 'Write each color’s hex code on its chip' },
          { key: 'swatches', label: 'Add to Swatches', type: 'check', value: false, title: 'Add the colors to the document’s swatches (on OK)' },
          { key: 'global', label: 'As global colors', type: 'check', value: false, visible: (v) => v.swatches, title: 'Global colors: paints linked to them change when they do' },
        ] },
      ],
      run(v) {
        const colors = palette(v);
        if (!colors.length) throw new Error('No colors left: turn on Fills or Strokes');
        if (v.chips) {
          const b = vf.bounds(ids), gap = Math.round(v.size / 6), made = [];
          colors.forEach((color, i) => {
            const x = b.x + i * (v.size + gap), y = b.y + b.h + v.size / 2;
            made.push(vf.create('rect', { name: color.toUpperCase(), w: v.size, h: v.size, x, y, radius: [6, 6, 6, 6],
              style: { fill: { type: 'solid', color, alpha: 1 }, stroke: { type: 'solid', color: '#000000', alpha: 0.15 }, strokeWidth: 1 } }));
            if (v.labels && v.size >= 32) {
              made.push(vf.create('text', { name: 'Label', text: color.slice(1).toUpperCase(), fontSize: Math.max(8, Math.round(v.size / 5)), align: 'middle',
                x: x + v.size / 2, y: y + v.size - Math.max(8, Math.round(v.size / 5)) * 0.6, style: { fill: { type: 'solid', color: ink(color), alpha: 1 }, stroke: { type: 'none' } } }));
            }
          });
          vf.group(made, 'Palette');
        }
        if (v.swatches) vf.swatches.add(colors, { global: v.global });
      },
    });
  },
});
