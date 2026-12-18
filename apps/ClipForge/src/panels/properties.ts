// Properties: what is selected. With no clip selected, the sequence: its name, size and frame rate, and saving those as a
// starter of your own. Sections are the suite's (help behind ?, the ⋯ menu, side by side when the panel is wide).
import { h } from '@forge/controls/dom';
import { Dropdown } from '@forge/controls/dropdown';
import { NumberBox } from '@forge/controls/numbox';
import { foldSection } from '@forge/controls/sections';
import { aspect, changed, onSequence, RATES, saveStarter, seq } from '../sequence';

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

export function propertiesPanel(tell: (msg: string) => void): { el: HTMLElement } {
  const el = h('div', { class: 'props sec-cols-in' });
  const draw = () => {
    const s = seq.cur;
    if (!s) { el.replaceChildren(h('div', { class: 'props-empty' }, 'Start a project to see its settings here.')); return; }
    const name = h('input', { type: 'text', class: 'cf-text', value: s.name, title: 'The sequence’s name', 'data-own-keys': '' }) as HTMLInputElement;
    name.addEventListener('keydown', (e) => e.stopPropagation());
    name.onchange = () => { s.name = name.value.trim() || s.name; changed(); };
    const num = (label: string, get: () => number, set: (v: number) => void, title: string) => new NumberBox({ label, title, get, set: (v, final) => { if (final) { set(Math.max(16, Math.min(8192, Math.round(v / 2) * 2))); changed(); } }, min: 16, max: 8192, step: 2, integer: true, suffix: ' px', prop: null, live: false }).el;
    const rate = new Dropdown({ options: RATES.map((r) => ({ value: String(r), label: `${r} fps` })), value: String(s.fps), editable: false, title: 'Frames per second (keep the rate the video was recorded at)', onChange: (v) => { s.fps = Number(v); changed(); } });
    const row = (label: string, ...kids: HTMLElement[]) => h('div', { class: 'prow' }, h('label', {}, label), ...kids);
    el.replaceChildren(foldSection({
      key: 'props', title: 'Sequence', help: 'The size and frame rate of what you are editing, and what Export makes. Keep the frame rate the footage was recorded at.',
      body: [
        row('Name', name),
        row('Size', num('W', () => s.w, (v) => { s.w = v; }, 'Width in pixels'), num('H', () => s.h, (v) => { s.h = v; }, 'Height in pixels'), h('span', { class: 'props-note', title: 'Aspect ratio' }, aspect(s))),
        row('Frame rate', rate.el),
        saveRow(s, tell),
      ],
    }));
  };
  onSequence(draw); draw();
  return { el };
}
