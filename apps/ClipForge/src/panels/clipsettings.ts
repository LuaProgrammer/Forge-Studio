// A clip's settings in Properties (spec step 6): Motion (position, zoom, rotation, crop), Opacity, Speed, the title's words,
// its transition, its effects, and its sound (volume, pan, fades). Values are DaVinci-like (the user's choice): position as
// a share of the frame (0.5 = the middle), zoom as a factor; volume and opacity whole percent. Every value with a ◆ takes
// keyframes at the playhead, as in Premiere: the first ◆ starts keyframing that value, then changing it at another moment
// adds a key there; ◀ ▶ go to the value's keys. A drag on a box is one undo step.
import { h } from '@forge/controls/dom';
import { Dropdown } from '@forge/controls/dropdown';
import { NumberBox } from '@forge/controls/numbox';
import { foldSection } from '@forge/controls/sections';
import { VERTICAL_FRAME } from '../vertical';
import { at, DEFS, fxDef, keyAt, setAt, toggleKey, TRANSITIONS, type Def, type Effect, type Prop } from '../clipprops';
import { cut, dur, endOf, sp, type Clip } from '../edit';
import { program } from '../transport';
import { seq, timecode } from '../sequence';

type Holder = () => { clip: Clip; p: Record<string, Prop> } | null;
export interface Settings { sections: HTMLElement[]; update: () => void }
/** A MotionForge clip's animation: its file (or preset), its text layers, and what the buttons do. */
export interface AnimInfo { name: string; path?: string; texts: { id: string; name: string; text: string }[]; edit: () => void; reveal?: () => void }

/** Change values as one undo step, or follow a drag (one step when it ends). */
function change(label: string, final: boolean, f: () => void) {
  if (final) { if (cut.dragging) { cut.live(f); cut.finish(label); } else cut.run(label, f); return; }
  if (!cut.dragging) cut.begin();
  cut.live(f);
}
const rel = (c: Clip) => Math.max(0, Math.min(dur(c), program.t - c.start));

/** A row of one or more values that take keyframes together (Position: X and Y). */
function keyRow(label: string, names: string[], defs: Def[], holder: Holder, undo: string, updaters: (() => void)[]): HTMLElement {
  const boxes = names.map((n, i) => {
    const d = defs[i];
    return new NumberBox({
      label: names.length > 1 ? d.label : undefined, title: d.tip, min: d.min, max: d.max, step: d.step, decimals: d.dec, integer: d.dec === 0, suffix: d.unit ? (d.unit === '°' ? '°' : ` ${d.unit}`) : '', prop: null, reset: d.def,
      get: () => { const x = holder(); return x ? at(x.p[n], d.def, rel(x.clip)) : d.def; },
      set: (v, final) => change(undo, final, () => { const x = holder(); if (x) setAt(x.p, n, d.def, rel(x.clip), v); }),
    });
  });
  const key = h('button', { type: 'button', class: 'kf', title: 'Keyframe at the playhead (click again to take it away). The first one starts keyframing this value.' }, '◆');
  key.onclick = () => cut.run(`Keyframe ${label}`, () => { const x = holder(); if (!x) return; const r = rel(x.clip); const on = !keyAt(x.p[names[0]], r); names.forEach((n, i) => { const has = !!keyAt(x.p[n], r); if (has !== on) toggleKey(x.p, n, defs[i].def, r); }); });
  const jump = (dir: 1 | -1) => { const x = holder(); if (!x) return; const r = rel(x.clip), ts = names.flatMap((n) => (x.p[n]?.k ?? []).map((k) => k.t)).filter((t) => (dir > 0 ? t > r + 1e-4 : t < r - 1e-4)).sort((a, b) => a - b); const t = dir > 0 ? ts[0] : ts.at(-1); if (t !== undefined) { program.stop(); program.seek(x.clip.start + t); } };
  const prev = h('button', { type: 'button', class: 'kf-go', title: 'Go to the keyframe before', onclick: () => jump(-1) }, '◀');
  const next = h('button', { type: 'button', class: 'kf-go', title: 'Go to the next keyframe', onclick: () => jump(1) }, '▶');
  const row = h('div', { class: 'prow kfrow', 'data-key': names.join(',') }, key, h('label', {}, label), ...boxes.map((b) => b.el), prev, next);
  const sync = () => {
    const x = holder(), anim = !!x && names.some((n) => x.p[n]?.k?.length), on = !!x && names.some((n) => keyAt(x.p[n], rel(x.clip)));
    key.classList.toggle('anim', anim); key.classList.toggle('on', on); prev.hidden = next.hidden = !anim;
    for (const b of boxes) b.sync();
  };
  updaters.push(sync); sync();
  return row;
}

/** The settings of the clips selected: `main` (a picture or title) and `sound` (its sound, or the sound clip selected). */
export function clipSettings(main: Clip | null, sound: Clip | null, name: string, editTitle: (ta: HTMLTextAreaElement) => void, anim: AnimInfo | null = null, normalize?: (ids: string[]) => void): Settings {
  const updaters: (() => void)[] = [], sections: HTMLElement[] = [];
  const own = (id: string): Holder => () => { const c = cut.byId(id); return c ? { clip: c, p: (c.p ??= {}) } : null; };
  const row = (label: string, ...kids: HTMLElement[]) => h('div', { class: 'prow' }, h('label', {}, label), ...kids);
  const fps = seq.cur?.fps ?? 30;
  if (main) {
    const id = main.id, mh = own(id), r = (label: string, names: string[]) => keyRow(label, names, names.map((n) => DEFS[n]), mh, label, updaters);
    if (main.kind === 'title') {
      const ta = h('textarea', { class: 'cf-text cap-words', rows: '3', title: 'The title’s words (Enter: a new line)', 'data-own-keys': '' }) as HTMLTextAreaElement;
      ta.value = main.text ?? '';
      ta.addEventListener('focus', () => cut.begin()); ta.addEventListener('input', () => cut.live(() => { const c = cut.byId(id); if (c) c.text = ta.value; })); ta.addEventListener('blur', () => cut.finish('Title words'));
      ta.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') ta.blur(); });
      const style = new Dropdown({ editable: false, title: 'How it looks', options: [{ value: 'title', label: 'Title (big, in the middle)' }, { value: 'lower', label: 'Lower third (a name on a band)' }], value: main.style ?? 'title', onChange: (v) => cut.run('Title look', () => { const c = cut.byId(id); if (c) { c.style = v as 'title' | 'lower'; delete c.pos; delete c.size; } }) });
      sections.push(foldSection({ key: 'props', sk: 'title', title: 'Title', help: 'A title is a clip on a video track: move and trim it like any clip; Motion and Opacity below place and fade it.', body: [ta, row('Look', style.el)] }));
      editTitle(ta);
    }
    if (anim) {
      // Its words, changed on this clip only (the animation itself stays as it is); then the file, to change the rest.
      const rows = anim.texts.map((tx) => {
        const box = h('input', { type: 'text', class: 'cf-text anim-words', value: main.words?.[tx.id] ?? tx.text, title: `The words of “${tx.name}” in this clip (the animation keeps its own)`, 'data-own-keys': '', 'data-layer': tx.id }) as HTMLInputElement;
        box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') box.blur(); });
        box.addEventListener('focus', () => cut.begin());
        box.addEventListener('input', () => cut.live(() => { const c = cut.byId(main.id); if (!c) return; const w = { ...(c.words ?? {}) }; if (box.value === tx.text) delete w[tx.id]; else w[tx.id] = box.value; if (Object.keys(w).length) c.words = w; else delete c.words; }));
        box.addEventListener('blur', () => cut.finish('Animation words'));
        return row(tx.name, box);
      });
      const where = h('div', { class: 'props-note anim-file', title: anim.path ?? 'Kept inside the project' }, anim.path ? `File: ${anim.path}` : 'Kept inside the project (no file on the disk). Edit in MotionForge saves it as a .mfproj first.');
      sections.push(foldSection({ key: 'props', sk: 'anim', title: 'Animation', help: 'A MotionForge animation, drawn as vectors at the size it shows. Its words change here for this clip; Edit in MotionForge changes the animation itself, and every clip of it follows when it is saved there.', body: [
        ...(rows.length ? rows : [h('div', { class: 'props-note' }, 'No words in it to change here.')]), where,
        h('div', { class: 'row end' },
          anim.reveal ? h('button', { type: 'button', class: 'cf-btn', title: 'Show the .mfproj file in its folder', onclick: anim.reveal }, 'Show file') : null,
          h('button', { type: 'button', class: 'cf-btn primary', title: 'Open it in MotionForge to change it (clips here follow when you save it there)', onclick: anim.edit }, 'Edit in MotionForge')),
      ] }));
    }
    sections.push(foldSection({ key: 'props', sk: 'motion', title: 'Motion', help: 'Where the picture is and how big. Position is a share of the frame (0.5 is the middle); Zoom 1 fits the frame. Every ◆ keyframes its value at the playhead.', body: [
      r('Position', ['posX', 'posY']), r('Zoom', ['zoom']), r('Rotation', ['rot']),
      h('div', { class: 'sub' }, 'Crop'), r('Left', ['cropL']), r('Right', ['cropR']), r('Top', ['cropT']), r('Bottom', ['cropB']),
    ] }));
    sections.push(foldSection({ key: 'props', sk: 'opacity', title: 'Opacity', help: 'How see-through the clip is: what is on the tracks under it shows through.', body: [r('Opacity', ['opacity'])] }));
    if (main.kind === 'video') {
      const speed = new NumberBox({ title: 'How fast it plays: 200 % twice as fast (half as long), 50 % in slow motion. What comes after it moves with its new length.', min: 5, max: 2000, step: 1, decimals: 0, integer: true, suffix: ' %', prop: null, reset: 100,
        get: () => Math.round(sp(cut.byId(id) ?? main) * 100), set: (v, final) => { if (final) cut.run('Speed', () => cut.setSpeed([id], v / 100, true)); } });
      const length = h('span', { class: 'props-note', title: 'How long it lasts on the sequence' });
      updaters.push(() => { speed.sync(); const c = cut.byId(id); if (c) length.textContent = timecode(dur(c), fps); });
      sections.push(foldSection({ key: 'props', sk: 'speed', title: 'Speed', help: 'Faster or slower playback; its sound follows (its pitch too).', body: [row('Speed', speed.el, length)] }));
    }
    // The transition into this clip (or out of it at its end).
    for (const which of ['tin', 'tout'] as const) {
      if (!main[which]) continue;
      const kind = new Dropdown({ editable: false, title: 'The kind of transition', options: Object.entries(TRANSITIONS).map(([v, t]) => ({ value: v, label: t.label })), value: main[which]!.kind, onChange: (v) => cut.run('Transition', () => { const c = cut.byId(id); if (c?.[which]) c[which]!.kind = v; }) });
      const d = new NumberBox({ title: 'How long it lasts, in seconds (centered on the cut)', min: 0.04, max: 10, step: 0.05, decimals: 2, suffix: ' s', prop: null, reset: 1, get: () => cut.byId(id)?.[which]?.dur ?? 1, set: (v, final) => change('Transition length', final, () => { const c = cut.byId(id); if (c?.[which]) c[which]!.dur = v; }) });
      updaters.push(() => d.sync());
      sections.push(foldSection({ key: 'props', sk: `tr-${which}`, title: which === 'tin' ? 'Transition in' : 'Transition out', help: 'Drag another transition from Effects onto the cut to swap it.', body: [row('Kind', kind.el), row('Length', d.el),
        h('div', { class: 'row end' }, h('button', { type: 'button', class: 'cf-btn', title: 'Take the transition away', onclick: () => cut.run('Remove transition', () => { const c = cut.byId(id); if (c) delete c[which]; }) }, 'Remove'))] }));
    }
    // Effects, in their order.
    fxSections(id, main.fx ?? []);
  }
  /** The effects on a clip (picture or sound), each a section: On, ×, its values. */
  function fxSections(id: string, list: Effect[]) {
    for (const e of list) {
      const def = fxDef(e.kind); if (!def) continue;
      const eh: Holder = () => { const c = cut.byId(id), x = c?.fx?.find((f) => f.id === e.id); return c && x ? { clip: c, p: x.p } : null; };
      const on = h('input', { type: 'checkbox', title: 'On or off (off: the clip plays without it)' }) as HTMLInputElement; on.checked = e.on;
      on.onchange = () => cut.run(`${def.label} ${on.checked ? 'on' : 'off'}`, () => { const x = cut.byId(id)?.fx?.find((f) => f.id === e.id); if (x) x.on = on.checked; });
      const del = h('button', { type: 'button', class: 'cf-x', title: `Take ${def.label} off this clip` }, '×');
      del.onclick = (ev) => { ev.stopPropagation(); cut.run(`Remove ${def.label}`, () => { const c = cut.byId(id); if (c?.fx) c.fx = c.fx.filter((f) => f.id !== e.id); }); };
      const rows = Object.entries(def.params).map(([n, d]) => d.toggle
        ? (() => { const b = h('input', { type: 'checkbox', title: d.tip }) as HTMLInputElement; b.checked = (e.p[n]?.v ?? d.def) > 0.5; b.onchange = () => cut.run(d.label, () => { const x = eh(); if (x) x.p[n] = { v: b.checked ? 1 : 0 }; }); return h('label', { class: 'check', title: d.tip }, b, h('span', {}, d.label)); })()
        : keyRow(d.label, [n], [d], eh, `${def.label} ${d.label.toLowerCase()}`, updaters));
      const extra = e.kind === 'denoise' ? [h('div', { class: 'props-note', title: 'What noise removal listens for' }, 'It learns the noise from the clip’s quietest moments: best with a second or two of just the background somewhere in the file.')] : [];
      sections.push(foldSection({ key: 'props', sk: `fx-${e.id}`, title: def.label, help: def.tip, body: [h('div', { class: 'row fx-head' }, h('label', { class: 'check' }, on, h('span', {}, 'On')), del), ...rows, ...extra] }));
    }
  }
  if (sound) {
    const id = sound.id, sh = own(id), r = (label: string, names: string[]) => keyRow(label, names, names.map((n) => DEFS[n]), sh, label, updaters);
    const fade = (k: 'fadeIn' | 'fadeOut', label: string, tip: string) => { const b = new NumberBox({ title: tip, min: 0, max: 30, step: 0.05, decimals: 2, suffix: ' s', prop: null, reset: 0, get: () => cut.byId(id)?.[k] ?? 0, set: (v, final) => change(label, final, () => { const c = cut.byId(id); if (c) { if (v > 0) c[k] = Math.min(v, dur(c)); else delete c[k]; } }) }); updaters.push(() => b.sync()); return row(label, b.el); };
    sections.push(foldSection({ key: 'props', sk: 'audio', title: 'Sound', help: 'How loud (whole percent) and where; both take keyframes. Fades in and out at the clip’s ends.', body: [
      r('Volume', ['volume']), r('Pan', ['pan']), fade('fadeIn', 'Fade in', 'How long it takes to come up at the start, in seconds (0: none)'), fade('fadeOut', 'Fade out', 'How long it takes to go quiet at the end'),
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'cf-btn', title: 'Set Volume so the loudest moment of this clip reaches −1 dB (as loud as it can be without distorting)', onclick: () => normalize?.([id]) }, 'Normalize')),
    ] }));
    fxSections(id, sound.fx ?? []);
  }
  const header = main ?? sound!;
  sections.unshift(h('div', { class: 'props-clip', title: 'The clip selected' }, h('b', {}, name), h('span', { class: 'props-note' }, ` ${timecode(header.start, fps)} – ${timecode(endOf(header), fps)}`)));
  return { sections, update: () => { for (const f of updaters) f(); } };
}
export type { Effect };

/** The vertical copy's section (Properties with nothing selected): its frame's place across, keyframed over the sequence. */
export function verticalSettings(show: () => void, remove: () => void): Settings | null {
  if (!cut.vertical) return null;
  const updaters: (() => void)[] = [];
  const holder: Holder = () => (cut.vertical ? { clip: { start: 0 } as Clip, p: cut.vertical as unknown as Record<string, Prop> } : null);
  const sec = foldSection({ key: 'props', sk: 'vertical', title: 'Vertical copy', help: 'A 9:16 frame cut out of this wide sequence for Shorts, TikTok and Reels. Drag across Program (with the Vertical button on) to move it, and click ◆ to keyframe it so it follows the action. Exports to a vertical preset use it.', body: [
    keyRow('Frame', ['x'], [VERTICAL_FRAME], holder, 'Vertical frame', updaters),
    h('div', { class: 'row end' },
      h('button', { type: 'button', class: 'cf-btn', title: 'Remove the vertical copy (its keyframes too)', onclick: remove }, 'Remove'),
      h('button', { type: 'button', class: 'cf-btn primary', title: 'Show it in Program', onclick: show }, 'Show in Program')),
  ] });
  return { sections: [sec], update: () => { for (const f of updaters) f(); } };
}
