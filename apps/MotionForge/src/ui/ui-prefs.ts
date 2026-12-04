// Where the panels are (the workspaces saved by ui/workspace.ts).
import type { WorkspacePrefs } from './workspace';
import { store } from '../core/util';

export interface UiPrefs { workspace?: WorkspacePrefs }
export const PREFS: UiPrefs = store.get('ui', {}) as UiPrefs;
export function setPrefs(p: Partial<UiPrefs>) { Object.assign(PREFS, p); store.set('ui', PREFS); }
