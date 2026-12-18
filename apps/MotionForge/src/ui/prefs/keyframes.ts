// Preferences › Editing › Keyframes: size, colors, center dot, outline and shadow, with a live preview.
import { hex2rgba, rgba2hex } from '@forge/motion/core/color';
import { cx, h } from '@forge/motion/core/util';
import { Prefs, savePrefs, setPrefs } from '../../state/prefs';
import { pickColor } from '../components/color-popup';
import { EaseUI } from '../easing/ease-panel';
import { cssVar } from '../theme';
import { KEY_LOOK, drawKey, keyLook, type KeyLook } from '../timeline/key-look';
import { Timeline } from '../timeline/timeline';
import { View } from '../../view/viewport';
import { check, heading, hint, row, sliderRow } from './rows';

export function keyframeRows(): HTMLElement[] {
  const canvas = h('canvas', { class: 'kf-preview', width: 520, height: 56 }) as HTMLCanvasElement;
  const preview = () => {
    const x = cx(canvas), look = keyLook();
    canvas.style.width = '260px'; canvas.style.height = '28px';
    x.setTransform(2, 0, 0, 2, 0, 0);
    x.fillStyle = `${cssVar('panel')}`; x.fillRect(0, 0, 260, 28);
    (['linear', 'ease', 'hold'] as const).forEach((shape, i) => {
      drawKey(x, 22 + i * 36, 14, 6, shape, false, look);
      drawKey(x, 158 + i * 36, 14, 6, shape, true, look);
    });
  };
  const redraw = () => { preview(); Timeline.draw(); View.request(); EaseUI.refresh(); };
  const put = (p: Partial<KeyLook>) => { setPrefs({ keyLook: { ...keyLook(), ...p } }); redraw(); };
  const swatches: (() => void)[] = [];
  const swatch = (label: string, key: 'fill' | 'selected' | 'centerColor' | 'outlineColor') => {
    const s = h('div', { class: 'cswatch', title: label }, h('i'));
    const paint = () => { (s.firstChild as HTMLElement).style.background = keyLook()[key]; };
    s.onclick = () => pickColor(hex2rgba(keyLook()[key]), (c) => { put({ [key]: rgba2hex(c) }); paint(); }, () => savePrefs());
    paint(); swatches.push(paint);
    return row(label, s);
  };
  const outline = check('Outline', () => keyLook().outline, (v) => put({ outline: v }));
  const center = check('Center dot', () => keyLook().center, (v) => put({ center: v }));
  const dot = sliderRow('Center size', 0.2, 0.85, 0.01, () => keyLook().centerSize, (v) => put({ centerSize: v }), { scale: 100, suffix: '%', def: KEY_LOOK.centerSize, hardMax: 0.85 });
  const shadow = check('Drop shadow', () => keyLook().shadow, (v) => put({ shadow: v }));
  const size = sliderRow('Keyframe size', 0.6, 2, 0.05, () => keyLook().size, (v) => put({ size: v }), { scale: 100, suffix: '%', def: KEY_LOOK.size, hardMax: 2 });
  const width = sliderRow('Outline width', 0.5, 3, 0.25, () => keyLook().outlineWidth, (v) => put({ outlineWidth: v }), { suffix: ' px', decimals: 2, def: KEY_LOOK.outlineWidth, hardMax: 3 });
  const reset = h('button', { class: 'btn sm', onclick: () => {
    setPrefs({ keyLook: null }); redraw();
    for (const paint of swatches) paint();
    // The sliders and checkboxes are rebuilt with the defaults.
    const fresh = keyframeRows(), parent = rows[0].parentElement!;
    for (const [i, old] of rows.entries()) parent.replaceChild(fresh[i], old);
  } }, 'Reset keyframe look');
  const rows: HTMLElement[] = [
    heading('Keyframes'),
    row('Preview', canvas, h('span', { class: 'unit' }, 'normal · selected')),
    size,
    swatch('Color', 'fill'),
    swatch('Selected color', 'selected'),
    center,
    swatch('Center color', 'centerColor'),
    dot,
    outline,
    swatch('Outline color', 'outlineColor'),
    width,
    shadow,
    row('Defaults', reset),
    hint('Used in the timeline, for the keyframes on the motion path and for the easing curve’s handles.'),
  ];
  requestAnimationFrame(preview);
  return rows;
}
