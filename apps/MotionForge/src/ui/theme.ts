import { THEMES } from '../core/presets';
import { clamp } from '../core/util';
import { Prefs, savePrefs } from '../state/prefs';
import { UI } from './ui';


export function applyTheme(t) { if (!THEMES.find(x => x[0] === t)) t = 'dark'; document.documentElement.dataset.theme = t; Prefs.theme = t; savePrefs(); UI.themeChanged(); }
export function cycleTheme(dir) { const i = THEMES.findIndex(x => x[0] === Prefs.theme); applyTheme(THEMES[clamp(i + dir, 0, 3)][0]); }
export const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue('--' + n).trim();
