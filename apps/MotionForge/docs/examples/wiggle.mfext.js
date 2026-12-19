// @name Wiggle / Shake
// Random jitter on a property of the selected layers, made of real keyframes you can edit afterwards: a steady wiggle,
// or a shake that dies down (a hit, an earthquake, a notification buzz). It is added to the animation already there.
mf.register({
  id: 'wiggle',
  name: 'Wiggle / Shake…',
  menu: 'Animate',
  description: 'Random jitter keyframes on position, rotation, scale or opacity',
  needsSelection: true,
  run() {
    const ids = mf.selection().filter((id) => mf.props(id).includes('position'));
    if (!ids.length) { mf.toast('Select a layer to wiggle first (not a sound layer)'); return; }
    const comp = mf.comp(), fps = comp.fps;
    const frame = (t) => Math.round(t * fps) / fps;

    /** A random number generator that gives the same numbers for the same seed (mulberry32). */
    function seeded(seed) {
      let a = seed >>> 0;
      return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    }
    /** How much the amount is at 0…1 of the way through: steady, or dying down for a shake. */
    const envelope = (mode, x) => (mode === 'shake' ? Math.pow(1 - x, 2) : 1);

    // Where it starts: the playhead, or each layer's start when the playhead is outside it.
    const t0 = frame(mf.time());

    mf.ui.dialog({
      title: 'Wiggle / Shake',
      okLabel: 'Add Keyframes',
      live: true,
      fields: [
        { key: 'mode', label: 'Kind', type: 'select', value: 'wiggle', options: [['wiggle', 'Wiggle (steady)'], ['shake', 'Shake (dies down)']], title: 'Wiggle keeps the same strength; Shake starts strong and settles' },
        { key: 'prop', label: 'Property', type: 'select', value: 'position', options: [['position', 'Position'], ['rotation', 'Rotation'], ['scale', 'Scale'], ['opacity', 'Opacity']], title: 'What jitters' },
        { key: 'amount', label: 'Amount', type: 'slider', value: 12, min: 0, max: 200, step: 0.5, title: 'How far it moves: pixels for Position, degrees for Rotation, percent for Scale and Opacity' },
        { key: 'freq', label: 'Wiggles a second', type: 'slider', value: 8, min: 0.5, max: 30, step: 0.5, title: 'How often it changes direction' },
        { key: 'length', label: 'Length', type: 'number', value: 1, min: 0.1, max: 600, step: 0.1, suffix: 's', title: 'How long it lasts, from the playhead' },
        { key: 'together', label: 'X and Y together', type: 'checkbox', value: false, title: 'Position and Scale: move both directions by the same amount (a pulse instead of a jitter)' },
        { key: 'seed', label: 'Seed', type: 'number', value: 1, min: 1, max: 9999, integer: true, title: 'Another number gives another random pattern' },
      ],
      run(v) {
        const step = 1 / v.freq;
        ids.forEach((id, n) => {
          const L = mf.layer(id);
          const start = Math.max(L.start, Math.min(t0, L.end - step));
          const end = Math.min(L.end, comp.duration, start + v.length);
          if (end - start < step / 2) return;
          const rand = seeded(v.seed * 7919 + n * 104729);
          const offset = () => (rand() * 2 - 1) * v.amount;
          // Keyframe times: every `step` seconds, on frames, without two on the same frame.
          const times = [];
          for (let t = start; t < end - 1e-6; t += step) { const f = frame(t); if (!times.length || f > times[times.length - 1]) times.push(f); }
          const last = frame(end); if (last > times[times.length - 1]) times.push(last);
          // What the property does without the wiggle, read first (keys below change it).
          const base = times.map((t) => mf.get(id, v.prop, t));
          times.forEach((t, i) => {
            const b = base[i];
            const edge = i === 0 || i === times.length - 1; // start and end where the layer already is
            const k = edge ? 0 : envelope(v.mode, (t - start) / (end - start));
            let val;
            if (Array.isArray(b)) { const dx = offset() * k, dy = v.together ? dx : offset() * k; val = [b[0] + dx, b[1] + dy]; }
            else { val = b + offset() * k; if (v.prop === 'opacity') val = Math.max(0, Math.min(100, val)); }
            mf.key(id, v.prop, t, val, 'smooth');
          });
        });
      },
    });
  },
});
