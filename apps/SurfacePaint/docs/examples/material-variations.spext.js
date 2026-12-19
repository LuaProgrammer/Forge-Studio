// @name Material Variations
// Makes colorways of the selected layers as variants: each one turns their hue a step further (and can shift
// saturation, brightness and, for fill layers, roughness), so a texture comes in red, green, blue… versions to export.
sp.register({
  id: 'material-variations',
  name: 'Material Variations…',
  menu: 'Variants',
  description: 'Hue (and roughness) versions of the selected layers, saved as variants',
  needsSelection: true,
  run() {
    const ids = sp.selection().filter((id) => sp.layer(id).type !== 'folder');
    if (!ids.length) { sp.toast('Select the paint or fill layers to vary (not a folder)'); return; }
    // How the layers are now: every variation starts from this.
    const start = new Map(ids.map((id) => [id, { tone: sp.tone(id), fill: sp.layer(id).type === 'fill' ? sp.fill(id) : null }]));
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    /** Hue wrapped into −180…180. */
    const wrap = (h) => ((((h + 180) % 360) + 360) % 360) - 180;

    /** Make layer `id` look like variation `i` of `count` (i = 0 is the original). */
    function vary(id, i, v) {
      const s = start.get(id), k = v.count > 1 ? i / (v.count - 1) : 0;     // 0…1 across the variations
      const sway = i === 0 ? 0 : (i % 2 ? 1 : -1);                            // alternate darker / brighter
      sp.setTone(id, {
        hue: wrap(s.tone.hue + i * v.step),
        sat: clamp(s.tone.sat + (i === 0 ? 0 : v.sat / 100), 0, 2),
        val: clamp(s.tone.val + sway * v.val / 100, -1, 1),
      });
      if (s.fill && v.rough) {
        // Roughness from smoother to rougher across the variations, around where it was.
        const d = (k - 0.5) * 2 * (v.rough / 100);
        if (s.fill.fromMaterial) sp.setFill(id, { adj: { roughAdd: clamp(s.fill.adj.roughAdd + d, -1, 1) } });
        else sp.setFill(id, { roughness: clamp(s.fill.roughness + d, 0, 1) });
      }
    }

    sp.ui.dialog({
      title: 'Material Variations',
      okLabel: 'Make Variants',
      live: true,
      fields: [
        { key: 'name', label: 'Name', type: 'text', value: 'Variant', title: 'Variants are called this, numbered (the first is the original)' },
        { key: 'count', label: 'How many', type: 'slider', value: 6, min: 2, max: 24, integer: true, title: 'Variants to make, the original included' },
        { key: 'step', label: 'Hue step', type: 'slider', value: 60, min: -180, max: 180, suffix: '°', title: 'How far the hue turns from one variant to the next' },
        { key: 'sat', label: 'Saturation', type: 'slider', value: 0, min: -100, max: 100, suffix: '%', title: 'More or less colorful than the original (all but the first)' },
        { key: 'val', label: 'Brightness swing', type: 'slider', value: 0, min: 0, max: 60, suffix: '%', title: 'Every other variant this much darker, the others brighter' },
        { key: 'rough', label: 'Roughness spread', type: 'slider', value: 0, min: 0, max: 100, suffix: '%', title: 'Fill layers: from smoother (first) to rougher (last)' },
        { key: 'preview', label: 'Preview variant', type: 'slider', value: 1, min: 0, max: 23, integer: true, title: 'Which one the model shows while you choose (0 = the original)' },
        { type: 'note', value: 'OK saves them all (Variants panel; File › Export all variants) and keeps the previewed one showing. Variant 1 is the original.' },
      ],
      run(v) {
        const name = (i) => `${v.name.trim() || 'Variant'} ${i + 1}`;
        for (let i = 0; i < v.count; i++) {
          for (const id of ids) vary(id, i, v);
          sp.variants.save(name(i));
        }
        // Show the one picked under Preview (switch in the Variants panel later).
        const show = Math.min(v.preview, v.count - 1);
        for (const id of ids) vary(id, show, v);
        sp.variants.save(name(show));
        sp.log(`${v.count} variants, showing ${name(show)}`);
      },
    });
  },
});
