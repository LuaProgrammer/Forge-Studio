// Where the panels are (the workspaces saved by ui/workspace.ts).
import type { WorkspacePrefs } from './workspace';
import { store } from '@forge/motion/core/util';

/** Sheet mode's view: sheet and preview side by side, or one of them; where the divider is (0–1); one zoom for both. */
export interface SheetViewPrefs { mode: 'split' | 'sheet' | 'preview'; split: number; link?: boolean }
export interface UiPrefs { workspace?: WorkspacePrefs; sheetView?: SheetViewPrefs; /** The order of the sections, and which are folded, per panel (ui/sortsections.ts). */ sectionOrder?: Record<string, string[]>; folds?: Record<string, Record<string, boolean>> }
export const PREFS: UiPrefs = store.get('ui', {}) as UiPrefs;
export function setPrefs(p: Partial<UiPrefs>) { Object.assign(PREFS, p); store.set('ui', PREFS); }
