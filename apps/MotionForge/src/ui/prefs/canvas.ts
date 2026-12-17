// Preferences › Canvas: the grid and the checkerboards compositions start with.
import { Prefs, setPrefs } from '../../state/prefs';
import { checksSettings, defaultGridSettings } from '../canvas-settings';
import { check, heading, hint } from './rows';

export function canvasPane(): HTMLElement[] {
  return [
    heading('Grid of new compositions'),
    hint('What a grid starts with. Each composition then keeps its own, in Properties with nothing selected or in Composition settings.'),
    defaultGridSettings(),
    heading('Checkerboard'),
    checksSettings(false),
    check('Theme gray around the composition matches the interface brightness', () => Prefs.pasteboardMatchesUI, (v) => setPrefs({ pasteboardMatchesUI: v })),
  ];
}
