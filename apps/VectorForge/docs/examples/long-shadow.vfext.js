// @name Long Shadow / Extrude
// Flat-design long shadows (fading or solid) and stepped 3D extrusions for icons and thumbnails: the artwork slides
// along an angle and everything it covers becomes one shape behind it (vf.path.sweep).
// It ships with VectorForge (Extensions › Stylize › Long Shadow / Extrude…) and uses only the public `vf` API.
vf.register({
  id: 'long-shadow',
  name: 'Long Shadow / Extrude…',
  menu: 'Stylize',
  description: 'A long shadow or a 3D extrusion behind the selection',
  needsSelection: true,
  run() {
    const ids = vf.order(vf.selection());
    if (!ids.length) { vf.toast('Select the artwork first'); return; }
    // The art's main color, for an extrusion's sides (made darker).
    const used = vf.colors.list(ids, { stroke: false }).map((c) => c.color);
    const main = used.find((c) => vf.colors.hsv(c).s > 8) ?? used[0] ?? '#4c8dff';
    vf.ui.dialog({
      title: 'Long Shadow / Extrude',
      icon: 'outset',
      okLabel: 'Make',
      live: true,
      absolute: true,
      fields: [
        { key: 'mode', type: 'segmented', value: 'shadow', options: [
          { value: 'shadow', label: 'Long shadow', title: 'A flat shadow running off at an angle' },
          { value: 'extrude', label: 'Extrude', title: 'Solid sides, like a block pushed back' },
        ] },
        { key: 'each', label: 'Make', type: 'segmented', value: 'one', visible: () => ids.length > 1, options: [
          { value: 'one', label: 'One for the selection' }, { value: 'each', label: 'One for each object' },
        ] },
        { type: 'row', fields: [
          { key: 'angle', label: 'Angle', type: 'angle', value: 45, title: '0° is to the right, 90° straight down' },
          { key: 'len', label: 'Length', type: 'number', value: 120, min: 1, max: 4000, suffix: 'px', visible: (v) => v.mode === 'shadow' },
          { key: 'depth', label: 'Depth', type: 'number', value: 16, min: 1, max: 400, suffix: 'px', visible: (v) => v.mode === 'extrude' },
        ] },
        { type: 'group', label: 'Shadow', icon: 'transparency', visible: (v) => v.mode === 'shadow', fields: [
          { key: 'color', label: 'Color', type: 'color', alpha: true, value: { color: '#000000', alpha: 0.35 } },
          { key: 'fade', label: 'Fade out along its length', type: 'toggle', value: true },
        ] },
        { type: 'group', label: 'Sides', icon: 'color', visible: (v) => v.mode === 'extrude', fields: [
          { key: 'auto', label: 'From the artwork’s color', type: 'toggle', value: true },
          { key: 'darken', label: 'Darker by', type: 'slider', value: 35, min: 0, max: 100, suffix: '%', visible: (v) => v.auto },
          { key: 'side', label: 'Side color', type: 'color', value: '#2b4d99', visible: (v) => !v.auto },
          { key: 'edge', label: 'Edge line', type: 'color', alpha: true, value: { color: '#000000', alpha: 0 }, title: 'A line around the sides (transparent: none)' },
        ] },
        { type: 'row', fields: [
          { key: 'strokes', label: 'Strokes count as artwork', type: 'check', value: true },
          { key: 'group', label: 'Group with the artwork', type: 'check', value: true },
        ] },
        { type: 'note', text: (v) => (v.mode === 'shadow' ? 'Tip: 45° and a length past the icon’s edge give the classic flat long shadow; clip it with a badge shape.' : 'The sides take the artwork’s main color, darker; one solid shape behind the artwork.') },
      ],
      run(v) {
        const a = (v.angle * Math.PI) / 180, L = v.mode === 'shadow' ? v.len : v.depth;
        const dx = Math.cos(a) * L, dy = Math.sin(a) * L;
        const targets = v.each === 'each' ? ids.map((id) => [id]) : [ids];
        for (const t of targets) {
          let style;
          if (v.mode === 'shadow') {
            // With Fade, a gradient replaces this once the path exists (it is in the path's own coordinates).
            style = { fill: { type: 'solid', color: v.color.color, alpha: v.color.alpha } };
          } else {
            const side = v.auto ? vf.colors.shift(main, { v: -v.darken }) : v.side;
            style = { fill: { type: 'solid', color: side, alpha: 1 }, stroke: v.edge.alpha > 0 ? { type: 'solid', color: v.edge.color, alpha: v.edge.alpha } : { type: 'none' }, strokeWidth: 1.5, lineJoin: 'round' };
          }
          const id = vf.path.sweep(t, dx, dy, { stroke: v.strokes, style, name: v.mode === 'shadow' ? 'Long shadow' : 'Extrusion' });
          if (!id) continue;
          if (v.mode === 'shadow' && v.fade) {
            const b = vf.bounds(t), n = vf.node(id), ox = n.transform.x, oy = n.transform.y;
            const cx = b.x + b.w / 2 - ox, cy = b.y + b.h / 2 - oy;
            // From the artwork's middle to as far as the shadow reaches (its half size more), solid to clear.
            const reach = L + Math.abs(Math.cos(a)) * b.w / 2 + Math.abs(Math.sin(a)) * b.h / 2;
            vf.update(id, { style: { fill: { type: 'linear', x1: cx, y1: cy, x2: cx + Math.cos(a) * reach, y2: cy + Math.sin(a) * reach,
              stops: [{ offset: 0, color: v.color.color, alpha: v.color.alpha }, { offset: 1, color: v.color.color, alpha: 0 }] } } });
          }
          if (v.group) vf.group([id, ...t], v.mode === 'shadow' ? 'Long shadow' : 'Extruded');
        }
      },
    });
  },
});
