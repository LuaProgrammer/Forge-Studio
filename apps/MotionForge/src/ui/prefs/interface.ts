// Preferences › Interface: themes (and your own), brightness, corner radius, scale and the checkerboard, as in
// VectorForge.
import { hex2rgba, rgba2hex } from '../../core/color';
import { h, uid } from '../../core/util';
import { checkerColors } from '../../render/backdrop';
import { Sheet } from '../../sheet/sheet';
import { Prefs, savePrefs, setPrefs } from '../../state/prefs';
import { View } from '../../view/viewport';
import { buildMenus } from '../../app/menus';
import { pickColor } from '../components/color-popup';
import { DROP_SNAP_DEFAULT } from '@forge/controls/dragflow';
import { icon } from '../icons';
import { allThemes, themeSwatch, type Theme } from '../theme';
import { UI } from '../ui';
import { applyUIScale } from '../uiscale';
import { check, heading, hint, row, sliderRow } from './rows';

export function interfacePane(): HTMLElement[] {
  const grid = h('div', { class: 'theme-grid' }), editorBox = h('div', { class: 'theme-editor' });
  const draw = () => grid.replaceChildren(...allThemes().map((t) => {
    const c = themeSwatch(t);
    const card = h('button', { class: 'theme-sw' + (Prefs.theme === t.id ? ' on' : ''), title: t.name, onclick: () => { setPrefs({ theme: t.id }); draw(); } },
      h('span', { class: 'theme-pv', style: `background:${c.win}` }, h('span', { style: `background:${c.panel}` }, h('i', { style: `background:${c.text}` }), h('i', { style: `background:${c.text};width:50%` }), h('b', { style: `background:${c.accent}` }))),
      h('span', { class: 'theme-nm' }, t.name));
    if (t.custom) card.append(h('span', { class: 'theme-edit', title: 'Edit', html: icon('edit', 12), onclick: (e: Event) => { e.stopPropagation(); editor(t); } }));
    return card;
  }), h('button', { class: 'theme-sw', title: 'New custom theme', onclick: () => editor(null) }, h('span', { class: 'theme-pv plus', html: icon('plus', 18) }), h('span', { class: 'theme-nm' }, 'Custom…')));

  const others = () => (Prefs.customThemes ?? []) as Theme[];
  const editor = (theme: Theme | null) => {
    const cur: Theme = { ...(theme ?? { id: uid('t'), name: 'My theme', hue: 210, sat: 0.15, lift: -0.06, accent: '#7b61ff', light: false }), custom: true };
    const save = () => { setPrefs({ customThemes: [...others().filter((x) => x.id !== cur.id), { ...cur }], theme: cur.id }); draw(); };
    const name = h('input', { class: 'inp', type: 'text', value: cur.name, spellcheck: 'true' }) as HTMLInputElement;
    name.oninput = () => { cur.name = name.value || 'Custom'; save(); };
    name.onkeydown = (e) => e.stopPropagation();
    const accent = h('div', { class: 'cswatch', title: 'Accent color' }, h('i', { style: `background:${cur.accent}` }));
    accent.onclick = () => pickColor(hex2rgba(cur.accent), (c) => { cur.accent = rgba2hex(c); (accent.firstChild as HTMLElement).style.background = cur.accent; save(); }, () => {});
    const remove = () => { setPrefs({ customThemes: others().filter((x) => x.id !== cur.id), theme: 'motion-dark' }); editorBox.replaceChildren(); draw(); buildMenus(); };
    editorBox.replaceChildren(
      h('h4', null, theme ? 'Edit theme' : 'New theme'),
      row('Name', name),
      sliderRow('Tint hue', 0, 360, 1, () => cur.hue ?? 0, (v) => { cur.hue = v; save(); }, { suffix: '°' }),
      sliderRow('Tint strength', 0, 0.5, 0.01, () => cur.sat ?? 0, (v) => { cur.sat = v; save(); }, { scale: 200, suffix: '%' }),
      sliderRow('Lightness', -0.2, 0.2, 0.005, () => cur.lift ?? 0, (v) => { cur.lift = v; save(); }, { scale: 500 }),
      row('Accent', accent),
      check('Light theme (dark text on light panels)', () => !!cur.light, (v) => { cur.light = v; save(); }),
      h('div', { class: 'pf-end' },
        theme ? h('button', { class: 'btn sm', onclick: remove }, 'Delete theme') : null,
        h('button', { class: 'btn sm primary', onclick: () => { save(); editorBox.replaceChildren(); buildMenus(); } }, 'Done')));
    save();
  };
  draw();

  const checker = h('div', { class: 'cswatch', title: 'Checkerboard color' }, h('i', { style: `background:${checkerColors()[0]}` }));
  const redrawChecks = () => { (checker.firstChild as HTMLElement).style.background = checkerColors()[0]; View.request(); Sheet.draw(); UI.statusChips(); };
  checker.onclick = () => pickColor(Prefs.checker, (c) => { Prefs.checker = c; redrawChecks(); }, () => savePrefs());

  return [
    heading('Theme'), grid, editorBox,
    sliderRow('Brightness', -1, 1, 0.01, () => Prefs.uiBrightness, (v) => setPrefs({ uiBrightness: Math.abs(v) < 0.02 ? 0 : v }), { scale: 100, def: 0 }),
    sliderRow('Corner radius', 0, 8, 0.5, () => Prefs.uiRadius, (v) => setPrefs({ uiRadius: v }), { suffix: ' px', decimals: 1, def: 3 }),
    sliderRow('Interface scale', 0.8, 1.5, 0.05, () => Prefs.uiScale, (v) => { setPrefs({ uiScale: v }); applyUIScale(); }, { scale: 100, suffix: '%', def: 1 }),
    sliderRow('Drop snapping', 0, 100, 5, () => Prefs.dropSnap, (v) => setPrefs({ dropSnap: v }), { suffix: '%', decimals: 0, def: DROP_SNAP_DEFAULT }),
    hint('How strongly dragged panels, tools and layers snap into place: higher, and places catch them from farther away and hold on longer.'),
    check('Look for new versions (reads a list on GitHub; nothing is sent or downloaded)', () => Prefs.updateCheck, (v) => setPrefs({ updateCheck: v })),
    check('Canvas around the composition matches the interface brightness', () => Prefs.pasteboardMatchesUI, (v) => setPrefs({ pasteboardMatchesUI: v })),
    heading('Checkerboard'),
    row('Color', checker, h('span', { class: 'unit' }, 'behind a transparent composition (preview only)')),
    hint('Shift+F1 / Shift+F2 also step through the themes.'),
  ];
}
