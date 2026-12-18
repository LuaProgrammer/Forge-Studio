// Preferences › Keyboard: the shortcuts editor every app shares (packages/controls/src/shortcuts.ts), with MotionForge's
// commands. Tools may share a key (pressing it cycles through them); any other key belongs to one command.
import { displayKey, shortcutsEditor, type KeyRow } from '@forge/controls/shortcuts';
import { KeyMap, keySets } from '../../app/keymap';
import { buildMenus } from '../../app/menus';
import { MODK, h } from '@forge/motion/core/util';
import { UI } from '../ui';

const ORDER = ['Tools', 'Playback', 'File', 'Edit', 'Composition', 'Layer', 'Animation', 'View', 'Window', 'Help', 'Other'];

export function shortcutsPane() {
  const rows = (): KeyRow[] => Object.entries(KeyMap.actions() as Record<string, { label: string; group: string }>).map(([id, a]) => ({
    id, label: a.label, group: a.group, keys: () => KeyMap.get(id), set: (c) => KeyMap.set(id, c),
    changed: () => keySets.changed(id), reset: () => { keySets.reset(id); buildMenus(); UI.toolbar(); },
  }));
  const ed = shortcutsEditor({
    rows, groups: ORDER, sets: keySets,
    comboOf: (e) => KeyMap.combo(e),
    show: (c) => displayKey(c).replace(/Ctrl/g, MODK),
    canShare: (a, b) => a.id.startsWith('tool.') && b.id.startsWith('tool.'),
    resetAll: () => keySets.resetAll(),
    extra: () => [h('div', { class: 'unit', style: 'margin-top:8px;line-height:1.45' }, 'Fixed keys: Space (hold) pans · Enter / Esc finish the pen, node editor, shape builder and text · Esc deselects · Backspace removes the last pen node · in the node editor and Gradient tool the arrows move the picked nodes or stops · while dragging: ' + MODK + ' constrains (15° steps, proportions, one axis), Shift works from the center, Alt turns snapping off.')],
  });
  return h('div', { class: 'kedit' }, ed);
}
