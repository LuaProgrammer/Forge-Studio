// Properties: what is selected. With no clip selected, the sequence: its name, size and frame rate, and saving those as a
// starter of your own. Sections are the suite's (help behind ?, the ⋯ menu, side by side when the panel is wide).
import { h } from '@forge/controls/dom';
import { Dropdown } from '@forge/controls/dropdown';
import { NumberBox } from '@forge/controls/numbox';
import { foldSection } from '@forge/controls/sections';
import { aspect, changed, onSequence, RATES, saveStarter, seq, timecode } from '../sequence';
import { CAPTION } from '../captions';
import { cut, endOf, onCut, type Clip } from '../edit';
import { clipSettings, verticalSettings, type Settings } from './clipsettings';
import { canBeVertical } from '../vertical';
import { keys } from '../keys';
import { program } from '../transport';
import { readerOf, type Media } from '../media';
import { native } from '@forge/desktop';

/** Save as starter: a name box opens in place (a browser prompt doesn't show in the exe). */
function saveRow(s: NonNullable<typeof seq.cur>, tell: (msg: string) => void) {
  const name = h('input', { type: 'text', class: 'cf-text', placeholder: 'Name', title: 'A name for this starter', 'data-own-keys': '', hidden: true }) as HTMLInputElement;
  const ok = h('button', { type: 'button', class: 'cf-btn primary', title: 'Save this size and frame rate under the name', hidden: true }, 'Save');
  const open = h('button', { type: 'button', class: 'cf-btn', title: 'Keep this size and frame rate as a starter with its own name (the start screen lists it)' }, 'Save as starter…');
  const toggle = (on: boolean) => { name.hidden = ok.hidden = !on; open.hidden = on; if (on) { name.value = `${s.w} × ${s.h} · ${s.fps} fps`; name.select(); } };
  const save = () => { const n = name.value.trim(); if (!n) return; saveStarter({ name: n, w: s.w, h: s.h, fps: s.fps, preset: s.preset }); toggle(false); tell(`Saved the starter “${n}”`); };
  name.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') save(); if (e.key === 'Escape') toggle(false); });
  open.onclick = () => toggle(true); ok.onclick = save;
  return h('div', { class: 'row end' }, name, ok, open);
}

/** The one caption selected (its settings show instead of the sequence's). */
const oneCaption = (): Clip | null => { const s = [...cut.sel].map((id) => cut.byId(id)).filter(Boolean) as Clip[]; return s.length === 1 && s[0].kind === 'caption' ? s[0] : null; };

/** The clips whose settings show: a picture or title, and its sound (or the sound clip selected). */
function selected() {
  const s = [...cut.sel].map((id) => cut.byId(id)).filter(Boolean) as Clip[];
  const main = s.find((c) => c.kind === 'video' || c.kind === 'title') ?? null;
  const sound = s.find((c) => c.kind === 'audio' && (!main || (main.link && c.link === main.link))) ?? (main ? null : s.find((c) => c.kind === 'audio') ?? null);
  return { main, sound };
}
/** What, if changed, needs the panel drawn again (rather than its values brought up to date). */
const shape = (c: Clip | null) => (c ? JSON.stringify([c.id, c.kind, c.style, (c.fx ?? []).map((e) => [e.id, e.on]), c.tin?.kind ?? '', c.tout?.kind ?? '']) : '');

export function propertiesPanel(tell: (msg: string) => void, find: (id: string) => Media | undefined = () => undefined, editMotion: (m: Media) => void = () => undefined, normalize?: (ids: string[]) => void): { el: HTMLElement; editCaption: () => void; editTitle: () => void } {
  const el = h('div', { class: 'props sec-cols-in' });
  let shown = '', words: HTMLTextAreaElement | null = null, settings: Settings | null = null, titleBox: HTMLTextAreaElement | null = null;
  /** A caption: its words (typed straight onto the picture), size and place. One undo step per change. */
  const drawCaption = (c: Clip) => {
    const id = c.id, get = () => cut.byId(id);
    const ta = h('textarea', { class: 'cf-text cap-words', rows: '3', title: 'The caption’s words (Enter: a new line; Esc: done)', 'data-own-keys': '', placeholder: 'Type the caption' }) as HTMLTextAreaElement;
    ta.value = c.text ?? '';
    ta.addEventListener('focus', () => cut.begin());
    ta.addEventListener('input', () => cut.live(() => { const k = get(); if (k) k.text = ta.value; }));
    ta.addEventListener('blur', () => cut.finish('Caption words'));
    ta.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') ta.blur(); });
    words = ta;
    const pct = (label: string, title: string, read: () => number, write: (k: Clip, v: number) => void, min: number, max: number) => new NumberBox({ label, title, get: () => Math.round(read() * 1000) / 10, set: (v, final) => { if (final) cut.run(`Caption ${label.toLowerCase()}`, () => { const k = get(); if (k) write(k, Math.max(min, Math.min(max, v)) / 100); }); }, min, max, step: 0.5, suffix: ' %', prop: null, live: false }).el;
    const pos = () => get()?.pos ?? CAPTION.pos;
    const row = (label: string, ...kids: HTMLElement[]) => h('div', { class: 'prow' }, h('label', {}, label), ...kids);
    el.replaceChildren(foldSection({
      key: 'props', sk: 'caption', title: 'Caption', help: 'Captions are clips on the Captions track: move, trim and cut them like any clip, drag them in Program to where they should be.',
      body: [
        ta,
        row('Size', pct('Size', 'How tall the letters are, as a share of the frame’s height', () => get()?.size ?? CAPTION.size, (k, v) => { k.size = v; }, 1, 30)),
        row('Place', pct('X', 'Its middle, from the left edge (50 %: centered)', () => pos()[0], (k, v) => { k.pos = [v, (k.pos ?? CAPTION.pos)[1]]; }, 2, 98), pct('Y', 'Its middle, from the top', () => pos()[1], (k, v) => { k.pos = [(k.pos ?? CAPTION.pos)[0], v]; }, 2, 98)),
        row('Time', h('span', { class: 'props-note', title: 'Where it starts on the sequence, and how long it shows' }, `${timecode(c.start, seq.cur?.fps ?? 30)} · ${(endOf(c) - c.start).toFixed(2)} s`)),
        h('div', { class: 'row end' },
          h('button', { type: 'button', class: 'cf-btn', title: 'Back to the usual place and size: centered, near the bottom', onclick: () => cut.run('Caption place', () => { const k = get(); if (k) { delete k.pos; delete k.size; } }) }, 'Usual place'),
          h('button', { type: 'button', class: 'cf-btn', title: 'Take this caption off the timeline', onclick: () => cut.run('Delete caption', () => cut.remove([id])) }, 'Delete')),
      ],
    }));
  };
  /** A MotionForge clip's file and words to change: when they change (saved, read again), the panel is drawn again. */
  const fileKey = (c: Clip | null) => { const m = c ? find(c.media) : undefined; return m?.kind === 'motion' ? `${m.path ?? ''}|${(readerOf(m)?.motion?.texts ?? []).map((x) => x.id).join()}` : ''; };
  const draw = () => {
    const cap = oneCaption(); words = null; settings = null; titleBox = null;
    if (cap) { shown = cap.id; drawCaption(cap); return; }
    const { main, sound } = selected();
    if (main || sound) {
      shown = shape(main) + shape(sound) + fileKey(main);
      const c = main ?? sound!, name = c.kind === 'title' ? (c.text?.split('\n')[0] || 'Title') : find(c.media)?.name ?? 'Clip';
      const m = main?.kind === 'video' ? find(main.media) : undefined, mo = m?.kind === 'motion' ? readerOf(m)?.motion : undefined;
      const anim = m && mo ? { name: m.name, path: m.path, texts: mo.texts, edit: () => editMotion(m), reveal: m.path && native() ? () => void native()!.os.reveal(m.path!) : undefined } : null;
      settings = clipSettings(main, sound, name, (ta) => { titleBox = ta; }, anim, normalize);
      el.replaceChildren(...settings.sections); return;
    }
    shown = '';
    const s = seq.cur;
    if (!s) { el.replaceChildren(h('div', { class: 'props-empty' }, 'Start a project to see its settings here.')); return; }
    const name = h('input', { type: 'text', class: 'cf-text', value: s.name, title: 'The sequence’s name', 'data-own-keys': '' }) as HTMLInputElement;
    name.addEventListener('keydown', (e) => e.stopPropagation());
    name.onchange = () => { s.name = name.value.trim() || s.name; changed(); };
    const num = (label: string, get: () => number, set: (v: number) => void, title: string) => new NumberBox({ label, title, get, set: (v, final) => { if (final) { set(Math.max(16, Math.min(8192, Math.round(v / 2) * 2))); changed(); } }, min: 16, max: 8192, step: 2, integer: true, suffix: ' px', prop: null, live: false }).el;
    const rate = new Dropdown({ options: RATES.map((r) => ({ value: String(r), label: `${r} fps` })), value: String(s.fps), editable: false, title: 'Frames per second (keep the rate the video was recorded at)', onChange: (v) => { s.fps = Number(v); changed(); } });
    const row = (label: string, ...kids: HTMLElement[]) => h('div', { class: 'prow' }, h('label', {}, label), ...kids);
    const vs = verticalSettings(() => keys.run('view.vertical'), () => keys.run('seq.removeVertical'));
    settings = vs; shown = `|v${!!cut.vertical}`;
    el.replaceChildren(foldSection({
      key: 'props', title: 'Sequence', help: 'The size and frame rate of what you are editing, and what Export makes. Keep the frame rate the footage was recorded at.',
      body: [
        row('Name', name),
        row('Size', num('W', () => s.w, (v) => { s.w = v; }, 'Width in pixels'), num('H', () => s.h, (v) => { s.h = v; }, 'Height in pixels'), h('span', { class: 'props-note', title: 'Aspect ratio' }, aspect(s))),
        row('Frame rate', rate.el),
        saveRow(s, tell),
        ...(canBeVertical() && !cut.vertical ? [h('div', { class: 'row end' }, h('button', { type: 'button', class: 'cf-btn', title: 'A 9:16 copy of this sequence for Shorts, TikTok and Reels: a frame cut out of it that you place and keyframe', onclick: () => keys.run('seq.makeVertical') }, 'Make vertical copy'))] : []),
      ],
    }), ...(vs?.sections ?? []));
  };
  onSequence(draw); draw();
  // A different selection draws again; the caption being typed in stays as it is.
  onCut(() => {
    const cap = oneCaption();
    if (cap) { if (cap.id !== shown || !el.contains(document.activeElement)) draw(); return; }
    const { main, sound } = selected(), key = main || sound ? shape(main) + shape(sound) + fileKey(main) : `|v${!!cut.vertical}`;
    // The same clips: their values are brought up to date (a box being dragged or typed in keeps going).
    if (key === shown && settings) { settings.update(); return; }
    if (cut.dragging && settings) return;
    draw();
  });
  // The playhead moved: keyframed values follow it (once a frame at most).
  let pending = 0;
  program.on(() => { if (settings && !pending) pending = requestAnimationFrame(() => { pending = 0; settings?.update(); }); });
  return { el, editCaption: () => { if (!words) draw(); words?.focus(); words?.select(); }, editTitle: () => { if (!titleBox) draw(); titleBox?.focus(); titleBox?.select(); } };
}
