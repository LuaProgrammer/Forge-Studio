// Preferences › Editing: how drawing and animating behave.
import { EASES, EASE_NAMES } from '../../core/easing';
import { Prefs, setPrefs } from '../../state/prefs';
import { View } from '../../view/viewport';
import { dd } from '../components/dropdown-field';
import { check, heading, row, sliderRow } from './rows';

export function editingPane(): HTMLElement[] {
  return [
    heading('Animation'),
    row('New keyframes', dd(Object.keys(EASES).map((k) => [k, EASE_NAMES[k]]), Prefs.defaultEase, (v) => setPrefs({ defaultEase: v }))),
    heading('Drawing'),
    row('Linked handles', dd([['both', 'Rotation + distance'], ['rotation', 'Rotation only'], ['distance', 'Distance only'], ['none', 'Off']], Prefs.linkHandles || 'both', (v) => setPrefs({ linkHandles: v }), { title: 'When several nodes are selected' })),
    sliderRow('Pencil smoothing', 0.5, 20, 0.5, () => Prefs.pencilSmooth ?? 3, (v) => setPrefs({ pencilSmooth: v }), { suffix: ' px', decimals: 1, def: 3 }),
    sliderRow('Grid size', 1, 128, 1, () => Prefs.gridSize, (v) => { setPrefs({ gridSize: Math.max(1, v) }); View.request(); }, { suffix: ' px', def: 16, hardMax: 512 }),
    check('Gradients bend with perspective warp / envelope', () => Prefs.warpGradients !== false, (v) => { setPrefs({ warpGradients: v }); View.request(); }),
    heading('Help'),
    check('Show rich tip cards on tools and buttons', () => Prefs.richTips !== false, (v) => setPrefs({ richTips: v })),
  ];
}
