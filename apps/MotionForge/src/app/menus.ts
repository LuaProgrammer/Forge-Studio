// The menu bar (ui/menubar.ts, from VectorForge) filled with MotionForge's commands.
import { commandKeys } from './command-keys';
import { CMDS } from './commands';
import { $ } from '../core/util';
import { MenuBar, type MenuItem } from '../ui/menubar';
import { glyphOf } from '../ui/icons';
import type { IconName } from '../ui/glyphs';

type Entry = string | { label: string; sub: string[] };

export const MENUS: [string, Entry[]][] = [
  ['File', ['file.new', 'file.open', 'file.save', 'file.close', '-', 'file.import', '-', 'file.seq', 'file.frame', 'file.sheet', '-', 'file.demos']],
  ['Edit', ['edit.undo', 'edit.redo', '-', 'edit.copy', 'edit.paste', 'edit.delete', '-', 'edit.allkeys', '-', 'edit.prefs']],
  ['Composition', ['comp.settings', 'comp.size', '-', 'comp.transparent', 'view.checkerColor']],
  ['Layer', [{ label: 'New', sub: ['new.rect', 'new.ellipse', 'new.polygon', 'new.star', 'new.burst', 'new.spiral', 'new.wave', 'new.text', 'new.path', '-', 'new.particles', 'new.null'] }, '-', 'node.edit', 'layer.toPath', 'text.outline', '-', 'layer.dup', 'layer.del', '-', 'layer.up', 'layer.down', '-', 'layer.group', 'layer.ungroup', 'layer.unparent', '-', 'layer.center', 'layer.centerComp']],
  ['Animation', ['anim.rec', '-', 'anim.smooth', 'anim.linear', 'anim.hold', '-', 'anim.reverse', 'anim.loopEnd']],
  ['View', ['view.fit', 'view.100', 'view.zin', 'view.zout', '-', 'view.grid', 'view.gridSize', 'view.snap', 'view.snapSettings', '-', 'view.rulers', 'view.lockGuides', 'view.clearGuides', 'view.onion', '-', 'view.mode', '-', 'view.theme']],
  ['Window', ['window.properties', 'window.easing', 'window.sheet', 'window.timeline', '-', 'window.reset']],
  ['Help', ['help.keys', 'help.about']],
];

/** One entry of a command's own submenu (Demos, Size presets, Theme). */
const subItem = (s: { label: string; run: () => void; checked?: () => boolean; key?: string } | '-'): MenuItem => (s === '-' ? null : { label: s.label, run: s.run, check: s.checked, key: s.key });

function toItem(e: Entry): MenuItem {
  if (e === '-') return null;
  if (typeof e !== 'string') return { label: e.label, sub: e.sub.map(toItem) };
  const c = (CMDS as Record<string, any>)[e];
  return c?.sub ? { label: c.label, sub: c.sub.map(subItem) } : e;
}

export function buildMenus() {
  const icons: Record<string, IconName> = {};
  for (const id in CMDS) { const g = CMDS[id].icon ? glyphOf(CMDS[id].icon) : undefined; if (g) icons[id] = g; }
  const bar = new MenuBar(commandKeys, MENUS.map(([title, items]) => [title, items.map(toItem)]), icons);
  $('#menus').replaceChildren(bar.el);
}
