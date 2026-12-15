// Edit › Edit Colors › Recolor Artwork… (Illustrator's): change every color of the selection at once.
//  • Hue shifts all colors around the color wheel; Saturation and Lightness push them all the same way.
//  • Colorize: one hue for everything (each color keeps its own lightness), like Photoshop's.
//  • The artwork's colors are listed (most used first): change any of them on its own.
// Fills, strokes, gradient stops, mesh points, pattern preset colors and rich-text letter colors all follow.
// Live preview (on by default) shows the result on the canvas; Apply keeps it (one undo step), Cancel puts it back.
import { gradxColors, gradxMap, isGradX } from '@forge/drawing/paint/gradx';
import type { Editor } from '../core/editor';
import { topLevelSelection } from '@forge/drawing/commands';
import type { Paint, Style, TextNode, VNode } from '@forge/drawing/model/types';
import { hexToRgb, rgbToHex } from '@forge/drawing/renderer/paint';
import { hslToRgb, rgbToHsl } from './colormath';
import { ColorInput } from './components/colorinput';
import { colorHost } from './components/painthost';
import { Slider } from '@forge/controls/slider';
import { modal } from './dialogs';
import { h, toast } from './dom';

interface Adjust { hue: number; sat: number; light: number; colorize: boolean; colorHue: number }

/** One color through the adjustment (HSL; saturation and lightness move toward their end, never past it). */
export function adjustColor(hex: string, a: Adjust): string {
  const [r, g, b] = hexToRgb(hex);
  let [hh, s, l] = rgbToHsl(r, g, b);
  if (a.colorize) { hh = a.colorHue; s = Math.max(s, 35); }
  else hh = (((hh + a.hue) % 360) + 360) % 360;
  s = a.sat >= 0 ? s + (100 - s) * (a.sat / 100) : s * (1 + a.sat / 100);
  l = a.light >= 0 ? l + (100 - l) * (a.light / 100) : l * (1 + a.light / 100);
  return rgbToHex(...hslToRgb(hh, Math.max(0, Math.min(100, s)), Math.max(0, Math.min(100, l))));
}

/** Every color a paint uses, through `f`. */
export function mapPaint(p: Paint, f: (c: string) => string): Paint {
  switch (p.type) {
    case 'solid': return { ...p, color: f(p.color), cmyk: undefined };
    case 'linear': if (isGradX(p)) return gradxMap(p, f); return { ...p, stops: p.stops.map((s) => ({ ...s, color: f(s.color) })) };
    case 'radial': return { ...p, stops: p.stops.map((s) => ({ ...s, color: f(s.color) })) };
    case 'mesh': return { ...p, colors: p.colors.map(f) };
    case 'pattern': return p.preset ? { ...p, preset: { ...p.preset, fg: f(p.preset.fg), bg: f(p.preset.bg) } } : p;
    default: return p;
  }
}
export function paintColors(p: Paint, out: Map<string, number>) {
  const add = (c: string) => { const k = c.toLowerCase(); out.set(k, (out.get(k) ?? 0) + 1); };
  if (p.type === 'solid') add(p.color);
  else if (isGradX(p)) gradxColors(p).forEach(add);
  else if (p.type === 'linear' || p.type === 'radial') p.stops.forEach((s) => add(s.color));
  else if (p.type === 'mesh') p.colors.forEach(add);
  else if (p.type === 'pattern' && p.preset) { add(p.preset.fg); add(p.preset.bg); }
}

export function recolorDialog(ed: Editor) {
  const s = ed.store;
  const leaves: string[] = [];
  const walk = (id: string) => { const n = s.get(id) as VNode | undefined; if (!n || n.locked) return; if (n.type === 'group' || n.type === 'layer' || n.type === 'boolean' || n.type === 'radial') { if (n.type !== 'group' && n.type !== 'layer') leaves.push(id); n.children.forEach(walk); } else if (n.type !== 'clone' && n.type !== 'image') leaves.push(id); };
  topLevelSelection(s).forEach(walk);
  if (!leaves.length) { toast('Select the artwork to recolor'); return; }
  // The colors as they are now (most used first).
  const counts = new Map<string, number>();
  for (const id of leaves) {
    const n = s.get(id)!;
    paintColors(n.style.fill, counts); paintColors(n.style.stroke, counts);
    if (n.type === 'text') for (const r of n.runs ?? []) if (r.color) counts.set(r.color.toLowerCase(), (counts.get(r.color.toLowerCase()) ?? 0) + 1);
  }
  const colors = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const adj: Adjust = { hue: 0, sat: 0, light: 0, colorize: false, colorHue: 200 };
  /** Colors set by hand (original → new); they skip the sliders. */
  const own = new Map<string, string>();
  let live = true, kept = false;
  const color = (c: string) => own.get(c.toLowerCase()) ?? adjustColor(c, adj);

  const apply = () => {
    s.revert();
    for (const id of leaves) {
      const n = s.get(id)!;
      const style: Style = { ...n.style, fill: mapPaint(n.style.fill, color), stroke: mapPaint(n.style.stroke, color) };
      const patch: Partial<VNode> = { style };
      if (n.type === 'text' && n.runs?.length) (patch as Partial<TextNode>).runs = n.runs.map((r) => (r.color ? { ...r, color: color(r.color) } : r));
      s.update(id, patch, true);
    }
    s.emit('change');
    ed.requestRender();
  };
  const changed = () => { drawList(); if (live) apply(); };

  const slider = (label: string, min: number, max: number, get: () => number, set: (v: number) => void, suffix = '') =>
    new Slider({ integer: true, label, min, max, def: 0, get, set: (v) => { set(v); changed(); }, suffix, compact: true, prop: null });
  const hue = slider('Hue', -180, 180, () => adj.hue, (v) => { adj.hue = v; }, '°');
  const sat = slider('Saturation', -100, 100, () => adj.sat, (v) => { adj.sat = v; }, '%');
  const light = slider('Lightness', -100, 100, () => adj.light, (v) => { adj.light = v; }, '%');
  const tint = new Slider({ integer: true, label: 'Colorize hue', min: 0, max: 360, def: 200, get: () => adj.colorHue, set: (v) => { adj.colorHue = v; changed(); }, suffix: '°', compact: true, prop: null });
  hue.el.classList.add('rc-hue'); tint.el.classList.add('rc-hue');
  const check = (label: string, get: () => boolean, set: (v: boolean) => void, title = '') => { const i = h('input', { type: 'checkbox' }); i.checked = get(); i.onchange = () => set(i.checked); return h('label', { class: 'check', title }, i, h('span', {}, label)); };
  const colorize = check('Colorize (one hue for everything)', () => adj.colorize, (v) => { adj.colorize = v; tint.el.hidden = !v; hue.el.hidden = v; changed(); });
  tint.el.hidden = true;

  const list = h('div', { class: 'rc-list cg-list' });
  const drawList = () => {
    list.replaceChildren(...colors.map((c) => {
      const from = h('span', { class: 'rc-sw', title: `Now ${c.slice(1).toUpperCase()}` });
      from.style.background = c;
      const ci = new ColorInput({ host: colorHost(`New color for ${c.slice(1).toUpperCase()}`, () => ({ color: color(c), alpha: 1 }), (v, _a, f) => { own.set(c, v); if (live || f) apply(); }, { ed }), noOpacity: true, cls: 'rc-ci' });
      const reset = h('button', { class: 'icon-btn small', title: 'Back to the sliders for this color', onclick: () => { own.delete(c); changed(); } }, '↺');
      reset.hidden = !own.has(c);
      return h('div', { class: 'rc-row' }, from, h('span', { class: 'rc-arrow' }, '→'), ci.el, reset);
    }));
  };
  drawList();

  const body = h('div', { class: 'rc' },
    hue.el, tint.el, sat.el, light.el, colorize,
    h('div', { class: 'plabel' }, `Colors in the artwork (${colors.length})`),
    list,
    h('div', { class: 'row' },
      check('Live preview', () => live, (v) => { live = v; if (v) apply(); else { s.revert(); ed.requestRender(); } }),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: () => { adj.hue = adj.sat = adj.light = 0; adj.colorize = false; own.clear(); [hue, sat, light, tint].forEach((x) => x.sync()); hue.el.hidden = false; tint.el.hidden = true; changed(); } }, 'Reset'),
      h('button', { class: 'btn', onclick: () => close() }, 'Cancel'),
      h('button', { class: 'btn primary', onclick: () => { apply(); kept = true; s.commit('Recolor artwork'); close(); } }, 'Apply')));
  const close = modal(`Recolor Artwork — ${leaves.length} object${leaves.length > 1 ? 's' : ''}`, body, { onClose: () => { if (!kept) { s.revert(); ed.requestRender(); } }, preview: { pause: () => { s.revert(); ed.requestRender(); }, resume: () => { if (live) apply(); } } });
}
