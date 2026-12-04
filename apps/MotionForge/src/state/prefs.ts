import { store } from '../core/util';


/* ================= app state ================= */
export const Prefs = Object.assign({ theme: 'dark', dockW: 300, tlH: 250, defaultEase: 'smooth', checker: [58, 58, 58, 1], snap: true, snapNodes: true, snapGrid: true, grid: false, gridSize: 16, lockComp: true }, store.get('prefs', {}));
export function savePrefs() { store.set('prefs', Prefs); }
