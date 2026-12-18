// Edit › Preferences, laid out as in VectorForge: categories down the left with a search box over them.
// Add a pane to CATEGORIES, or a row to a pane (rows.ts).
import { h } from '@forge/motion/core/util';
import { Prefs, setPrefs } from '../../state/prefs';
import { Dialog } from '../components/dialog';
import { preferencesBody } from '@forge/controls/prefs';
import { shortcutsPane } from '../dialogs/shortcuts';
import { cachePane } from './cache';
import { canvasPane } from './canvas';
import { editingPane } from './editing';
import { filesPane } from './files';
import { interfacePane } from './interface';

/** Rows a search can match, one level each. */
const ROWS = '.pf-row, .gset-row, .gset-check, .pslider, label.chkl, .krow, .theme-sw';

const CATEGORIES: { id: string; name: string; build: () => HTMLElement[] }[] = [
  { id: 'interface', name: 'Interface', build: interfacePane },
  { id: 'canvas', name: 'Canvas', build: canvasPane },
  { id: 'editing', name: 'Editing', build: editingPane },
  { id: 'keyboard', name: 'Keyboard', build: () => [shortcutsPane()] },
  { id: 'files', name: 'Files', build: filesPane },
  { id: 'cache', name: 'Cache', build: cachePane },
];

export function prefsDialog(tab?: string) {
  // The window's inside is the suite's (packages/controls/src/prefs.ts); the pages are MotionForge's.
  const body = preferencesBody({ pages: CATEGORIES, start: tab ?? Prefs.prefsTab, remember: (id) => setPrefs({ prefsTab: id }), rows: ROWS });
  Dialog.open({ title: 'Preferences', width: 760, body: body.el, buttons: [] });
  body.focus();
}
export function keysDialog() { prefsDialog('keyboard'); }
