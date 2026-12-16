// Preferences › Editing: how drawing and animating behave.
import { EASES, EASE_NAMES, FLOW_NAME } from '../../core/easing';
import { Prefs, setPrefs } from '../../state/prefs';
import { View } from '../../view/viewport';
import { dd } from '../components/dropdown-field';
import { keyframeRows } from './keyframes';
import { COLOR_FORMATS, PICKER_MENU } from '@forge/controls/colorformat';
import { check, heading, row, sliderRow } from './rows';

const PICKER_SHAPES = PICKER_MENU.map((m) => [m.shape, m.label] as [string, string]);

export function editingPane(): HTMLElement[] {
  return [
    heading('Animation'),
    row('New keyframes', dd([...Object.keys(EASES).map((k) => [k, EASE_NAMES[k]]), ['flow', FLOW_NAME]], Prefs.defaultEase, (v) => setPrefs({ defaultEase: v }))),
    heading('Drawing'),
    row('Selection box', dd([['up', 'Always upright'], ['turn', 'Turned with the layer']], Prefs.boxTurns ? 'turn' : 'up', (v) => { setPrefs({ boxTurns: v === 'turn' }); View.request(); }, { title: 'The box with the scale and rotate arrows around one selected layer. Upright is how VectorForge and Inkscape do it' })),
    row('Linked handles', dd([['both', 'Rotation + distance'], ['rotation', 'Rotation only'], ['distance', 'Distance only'], ['none', 'Off']], Prefs.linkHandles || 'both', (v) => setPrefs({ linkHandles: v }), { title: 'When several nodes are selected' })),
    sliderRow('Pencil smoothness', 0, 100, 1, () => Prefs.pencilSmoothness ?? 50, (v) => setPrefs({ pencilSmoothness: v }), { suffix: ' %', def: 50 }),
    sliderRow('Nudge distance (arrow keys)', 0.1, 50, 0.1, () => Prefs.nudge, (v) => setPrefs({ nudge: Math.max(0.1, v) }), { suffix: ' px', decimals: 1, def: 2, hardMax: 500 }),
    row('Mouse wheel on the canvas', dd([['scroll', 'Scrolls (Ctrl zooms)'], ['zoom', 'Zooms']], Prefs.wheel, (v) => setPrefs({ wheel: v as 'scroll' | 'zoom' }))),
    sliderRow('Grid size', 1, 128, 1, () => Prefs.gridSize, (v) => { setPrefs({ gridSize: Math.max(1, v) }); View.request(); }, { suffix: ' px', def: 16, hardMax: 512 }),
    check('Gradients bend with perspective warp / envelope', () => Prefs.warpGradients !== false, (v) => { setPrefs({ warpGradients: v }); View.request(); }),
    ...keyframeRows(),
    heading('Colors'),
    row('Color picker', dd(PICKER_SHAPES, Prefs.colorPicker, (v) => setPrefs({ colorPicker: v }), { title: 'The shape of the color pop-up\'s picker (it can also be changed from the picker\'s own menu)' })),
    row('Color format', dd(COLOR_FORMATS, Prefs.colorFormat, (v) => setPrefs({ colorFormat: v }), { title: 'How the picker\'s boxes write a color. ' + PICKER_MENU.filter((m) => m.shape !== 'square').map((m) => `${m.label}: ${m.formats.map((f) => f.toUpperCase()).join(', ')}`).join(' · ') + ' (other formats use the square).' })),
    heading('Help'),
    check('Show rich tip cards on tools and buttons', () => Prefs.richTips !== false, (v) => setPrefs({ richTips: v })),
  ];
}
