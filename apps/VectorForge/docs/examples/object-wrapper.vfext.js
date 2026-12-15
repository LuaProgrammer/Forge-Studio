// @name Object Wrapper & Whiten
// A port of the Inkscape extension "Object Wrapper & Whiten" (object_wrapper.py + .inx) to a VectorForge extension.
// Wraps each selected object into a group with a square "Size Box" of a set size behind it, centered on the object,
// and can turn shapes that have only a fill or only a stroke pure white (shapes with both, or neither, are left
// alone). The built-in Extensions › Roblox › Icon Boxes… does all of this and more; this file shows how such an
// extension is written.
vf.register({
  id: 'object-wrapper',
  name: 'Object Wrapper & Whiten…',
  menu: "Lua's Extensions",
  description: 'Wrap each selected object in a group with a centered size box',
  needsSelection: true,
  run() {
    const ids = vf.selection();
    if (!ids.length) { vf.toast('Please select at least one object.'); return; }
    vf.ui.dialog({
      title: 'Object Wrapper & Whiten',
      live: true,
      fields: [
        { key: 'size', label: 'Box size', type: 'number', value: 100, min: 1, max: 5000, step: 1, suffix: 'px' },
        { key: 'color', label: 'Box color', type: 'color', value: '#622222' },
        { key: 'opacity', label: 'Box opacity', type: 'number', value: 50, min: 0, max: 100, suffix: '%' },
        { key: 'whiten', label: 'Make single fill/stroke pure white', type: 'check', value: false },
      ],
      run(v) {
        for (const id of ids) {
          if (v.whiten) whiten(id);
          // The box is centered on the object's bounding box.
          const b = vf.bounds(id);
          if (!b) continue;
          const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
          const node = vf.node(id);
          const box = vf.create('rect', {
            name: 'Size Box', w: v.size, h: v.size, x: cx - v.size / 2, y: cy - v.size / 2,
            style: { fill: { type: 'solid', color: v.color, alpha: v.opacity / 100 }, stroke: { type: 'none' }, strokeWidth: 0 },
          }, node.parent);
          // Group them where the object was, the box underneath.
          const g = vf.group([id, box], 'Wrapped Object');
          vf.move(box, g, 0);
        }
      },
    });
  },
});

/** The Inkscape rule: an object (or each one inside a group) with only a fill or only a stroke turns white. */
function whiten(id) {
  const n = vf.node(id);
  if (!n) return;
  for (const c of n.children ?? []) whiten(c);
  if (!n.style || n.type === 'group' || n.type === 'layer' || n.type === 'image') return;
  const hasFill = n.style.fill && n.style.fill.type !== 'none';
  const hasStroke = n.style.stroke && n.style.stroke.type !== 'none' && n.style.strokeWidth > 0;
  if (hasFill && !hasStroke) vf.update(id, { style: { fill: { type: 'solid', color: '#ffffff', alpha: n.style.fill.alpha ?? 1 } } });
  else if (hasStroke && !hasFill) vf.update(id, { style: { stroke: { type: 'solid', color: '#ffffff', alpha: n.style.stroke.alpha ?? 1 } } });
}
