// User preferences (Edit › Preferences), kept in this browser.
import { bus } from '../util';

export const PREFS = {
  polyColor: '#2f7dff', polyOpacity: 0.5, polyEraseColor: '#ff4040',
  pathColor: '#6aa7ff', wireOpacity: 0.38, decalColor: '#ffb547',
  loopAngle: 0,
  // symmetry display
  symColor: '#4f8fe6', symPlane: true, symInter: true, symAxis: true, symHandles: true, symHideCursors: false, symGizmo: 14,
};
export type Prefs = typeof PREFS;
const DEFAULTS = { ...PREFS };
export const PREFS_DEFAULT: Readonly<Prefs> = DEFAULTS;
try { Object.assign(PREFS, JSON.parse(localStorage.getItem('sp.prefs') || '{}')); } catch { /* */ }
export function setPrefs(p: Partial<Prefs>) {
  Object.assign(PREFS, p);
  try { localStorage.setItem('sp.prefs', JSON.stringify(PREFS)); } catch { /* */ }
  bus.emit('prefs');
}
export function resetPrefs() { setPrefs({ ...DEFAULTS }); }
