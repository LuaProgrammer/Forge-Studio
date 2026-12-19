// @name Cut the Silences
// Finds the quiet stretches in the selected clips' sound and takes them out, closing the gaps (a jump-cut edit for
// talking videos). The video linked to the sound is cut with it, so picture and sound stay in sync.
cf.register({
  id: 'cut-silences',
  name: 'Cut the Silences…',
  menu: 'Sound',
  description: 'Remove quiet parts of the selected clips and close the gaps',
  needsSelection: true,
  async run() {
    const step = 0.02; // seconds per loudness reading
    const picked = cf.selection().map((id) => cf.clip(id));
    // The sound clips among the selection (a selected video counts through the sound linked to it).
    const sounds = [];
    for (const c of picked) {
      const audio = c.kind === 'audio' ? [c] : cf.linked(c.id).map((id) => cf.clip(id)).filter((x) => x.kind === 'audio');
      for (const a of audio) if (!sounds.some((s) => s.id === a.id)) sounds.push(a);
    }
    if (!sounds.length) { cf.toast('Select a clip with sound first'); return; }

    cf.toast('Listening to the sound…');
    // Loudness per step for each clip, read once (the dialog's preview reuses it).
    const clips = [];
    for (const s of sounds) clips.push({ clip: s, levels: await cf.sound.levels(s.id, step) });

    /** The quiet stretches [a, b] (sequence seconds) of every clip, merged and padded, latest first. */
    function silences(v) {
      const spans = [];
      for (const { clip, levels } of clips) {
        let from = null;
        levels.forEach((db, i) => {
          const t = clip.start + i * step;
          if (db < v.threshold) { if (from === null) from = t; }
          else if (from !== null) { spans.push([from, t]); from = null; }
        });
        if (from !== null) spans.push([from, clip.end]);
      }
      // Only stretches longer than the minimum; keep `pad` seconds of quiet next to the speech on each side.
      const out = [];
      for (const [a, b] of spans.sort((x, y) => x[0] - y[0])) {
        if (b - a < v.minLength) continue;
        const s = [a + v.pad, b - v.pad];
        if (s[1] - s[0] < 0.05) continue;
        const last = out[out.length - 1];
        if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]); else out.push(s);
      }
      return out.reverse(); // cut from the end, so earlier times don't move
    }

    // Every track the chosen clips and their links are on: those are cut; others are left alone (and may limit how far a gap closes).
    const tracks = [...new Set(cf.linked(sounds.map((s) => s.id)).map((id) => cf.clip(id).track))];
    const fps = (cf.sequence() || { fps: 30 }).fps;
    const frame = (t) => Math.round(t * fps) / fps;

    cf.ui.dialog({
      title: 'Cut the Silences',
      okLabel: 'Cut',
      live: true,
      fields: [
        { key: 'threshold', label: 'Quieter than', type: 'slider', value: -40, min: -70, max: -10, step: 1, suffix: 'dB', title: 'Sound under this level counts as silence (talking is around −20 dB)' },
        { key: 'minLength', label: 'Longer than', type: 'slider', value: 0.5, min: 0.1, max: 5, step: 0.05, suffix: 's', title: 'Only silences at least this long are removed' },
        { key: 'pad', label: 'Keep around speech', type: 'slider', value: 0.12, min: 0, max: 1, step: 0.01, suffix: 's', title: 'This much quiet stays before and after each bit of speech, so words are not clipped' },
        { key: 'ripple', label: 'Close the gaps', type: 'checkbox', value: true, title: 'Move what follows to the left (off: leave gaps where the silences were)' },
        { type: 'note', value: 'The preview shows on the timeline; OK keeps it as one undo step.' },
      ],
      run(v) {
        const list = silences(v);
        let removed = 0;
        for (const [a, b] of list) {
          cf.removeRange(frame(a), frame(b), { tracks, ripple: v.ripple });
          removed += b - a;
        }
        cf.log(`${list.length} silences, ${removed.toFixed(2)} s`);
        cf.toast(list.length ? `${list.length} silence${list.length > 1 ? 's' : ''} removed (${removed.toFixed(1)} s)` : 'No silences that long and that quiet');
      },
    });
  },
});
