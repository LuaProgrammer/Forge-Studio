// @name Sticker Outline
// Stacked outlines around artwork — white, then black, then a soft drop shadow — rounded and merged into single
// shapes, for Roblox-style badges, sticker icons and thumbnails. Strokes and text count as part of the artwork.
// It ships with VectorForge (Extensions › Stylize › Sticker Outline…) and uses only the public `vf` API
// (vf.path.offset makes each outline).
vf.register({
  id: 'sticker-outline',
  name: 'Sticker Outline…',
  menu: 'Stylize',
  description: 'Stacked outlines and a drop shadow around the selection',
  needsSelection: true,
  run() {
    const ids = vf.order(vf.selection());
    if (!ids.length) { vf.toast('Select the artwork first'); return; }
    const ring = (k, on, width, color) => ({ type: 'group', label: `Outline ${k}`, icon: 'outset', collapsed: k > 2, fields: [
      { type: 'row', fields: [
        { key: `on${k}`, label: 'On', type: 'toggle', value: on },
        { key: `w${k}`, label: 'Width', type: 'number', value: width, min: 0.5, max: 200, step: 0.5, suffix: 'px', enabled: (v) => v[`on${k}`] },
        { key: `c${k}`, label: 'Color', type: 'color', alpha: true, value: { color, alpha: 1 }, enabled: (v) => v[`on${k}`] },
      ] },
    ] });
    vf.ui.dialog({
      title: 'Sticker Outline',
      icon: 'outset',
      okLabel: 'Make',
      live: true,
      absolute: true,
      fields: [
        { key: 'each', label: 'Make', type: 'segmented', value: ids.length > 1 ? 'one' : 'each', visible: () => ids.length > 1, options: [
          { value: 'one', label: 'One sticker for the selection' }, { value: 'each', label: 'A sticker for each object' },
        ] },
        ring(1, true, 8, '#ffffff'),
        ring(2, true, 4, '#111111'),
        ring(3, false, 6, '#4c8dff'),
        { type: 'group', label: 'Drop shadow', icon: 'transparency', fields: [
          { type: 'row', fields: [
            { key: 'shadow', label: 'On', type: 'toggle', value: true },
            { key: 'sc', label: 'Color', type: 'color', alpha: true, value: { color: '#000000', alpha: 0.35 }, enabled: (v) => v.shadow },
          ] },
          { key: 'so', label: 'Offset', type: 'point', value: { x: 0, y: 6 }, suffix: 'px', enabled: (v) => v.shadow },
          { key: 'sb', label: 'Blur', type: 'slider', value: 6, min: 0, max: 60, suffix: 'px', enabled: (v) => v.shadow },
        ] },
        { type: 'row', fields: [
          { key: 'strokes', label: 'Strokes count as artwork', type: 'check', value: true },
          { key: 'group', label: 'Group with the artwork', type: 'check', value: true },
        ] },
      ],
      run(v) {
        const targets = v.each === 'each' ? ids.map((id) => [id]) : [ids];
        for (const t of targets) {
          // Each outline grows from the artwork by the widths inside it; the biggest goes behind, so make it first.
          let total = 0;
          const rings = [1, 2, 3].filter((k) => v[`on${k}`]).map((k) => { total += v[`w${k}`]; return { k, d: total, c: v[`c${k}`] }; });
          const made = [];
          if (v.shadow) {
            const sh = vf.path.offset(t, total, { stroke: v.strokes, name: 'Sticker shadow', style: { fill: { type: 'solid', color: v.sc.color, alpha: v.sc.alpha }, blur: v.sb } });
            if (sh) { vf.translate(sh, v.so.x, v.so.y); made.push(sh); }
          }
          for (const r of rings.reverse()) {
            const id = vf.path.offset(t, r.d, { stroke: v.strokes, name: `Sticker outline ${r.k}`, style: { fill: { type: 'solid', color: r.c.color, alpha: r.c.alpha } } });
            if (id) made.push(id);
          }
          if (v.group && made.length) vf.group([...made, ...t], 'Sticker');
        }
      },
    });
  },
});
