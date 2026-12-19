// The menu bar (ui/menubar.ts, from VectorForge) filled with MotionForge's commands.
import { BOX_SHAPES } from '@forge/motion/core/geometry/live-shapes';
import { commandKeys } from './command-keys';
import { openRecent } from './open';
import { clearRecents, listRecents } from '../io/recents';
import { CMDS } from './commands';
import { extMenu } from './extensions';
import { MASK_MENU } from '../core/mask';
import { FOLLOW_MENU } from '../anim/follow-path';
import { SAVE_MENU } from '../ui/library/panel';
import { $ } from '@forge/motion/core/util';
import { MenuBar, type MenuItem } from '../ui/menubar';
import { updates } from './updates';
import { glyphOf } from '../ui/icons';
import type { IconName } from '../ui/glyphs';

type Entry = string | { label: string; sub: Entry[] };

export const MENUS: [string, Entry[]][] = [
  ['File', ['file.new', 'file.open', 'file.recent', 'file.home', 'file.close', '-', 'file.save', 'file.saveAs', 'file.saveCopy', '-', 'file.import', 'file.import3d', '-', 'file.seq', 'file.video', 'file.frame', 'file.svg', 'file.vforge', 'file.sheet', '-', 'file.demos']],
  ['Edit', ['edit.undo', 'edit.redo', '-', 'edit.cut', 'edit.copy', 'edit.paste', 'edit.delete', '-', 'edit.allkeys', '-', 'edit.prefs']],
  ['Composition', ['comp.settings', 'comp.size', '-', 'comp.background', 'comp.transparent', 'comp.mblur', 'view.checkerColor']],
  ['Layer', [{ label: 'New', sub: ['new.rect', 'new.ellipse', 'new.polygon', 'new.star', 'new.burst', 'new.spiral', 'new.wave', { label: 'More shapes', sub: Object.keys(BOX_SHAPES).map((k) => 'new.' + k) }, '-', 'new.text', 'new.path', 'new.image', 'new.sound', '-', 'new.particles', 'new.null'] }, '-', 'node.edit', 'layer.toPath', 'text.outline', 'path.combine', 'path.break', '-', 'layer.dup', 'layer.dupRepeat', 'layer.del', '-', 'layer.up', 'layer.down', '-', 'layer.group', 'layer.ungroup', 'layer.unparent', '-', 'layer.lock', 'layer.unlockAll', '-', MASK_MENU, FOLLOW_MENU, 'layer.mblur', 'layer.solo', '-', SAVE_MENU, 'lib.unlink', '-', 'layer.center', 'layer.centerComp']],
  ['Animation', ['anim.rec', '-', 'anim.graph', '-', 'anim.smooth', 'anim.flow', 'anim.linear', 'anim.hold', '-', { label: 'Markers', sub: ['marker.add', '-', 'marker.prev', 'marker.next', '-', 'marker.clips', 'marker.clear'] }, '-', 'anim.even', 'anim.spread', 'anim.stretch', 'anim.reverse', 'anim.loopEnd', '-', 'layer.startHere', 'layer.endHere', 'layer.trimIn', 'layer.trimOut', 'layer.fullLength']],
  ['View', ['view.fit', 'view.100', 'view.zin', 'view.zout', '-', 'view.grid', 'view.gridSize', 'view.snap', 'view.snapSettings', '-', 'view.rulers', 'view.lockGuides', 'view.clearGuides', 'view.onion', '-', 'view.mode', '-', 'view.theme']],
  ['Extensions', ['ext.manage', 'ext.writeAI']],
  ['Window', ['window.nextDoc', 'window.prevDoc', '-', 'window.properties', 'window.easing', 'window.library', 'window.sheet', 'window.timeline', '-', 'window.reset']],
  ['Help', ['app.quick', 'app.actions', 'help.keys', 'help.updates', 'help.about']],
];

/** One entry of a command's own submenu (Demos, Size presets, Theme). */
const subItem = (s: { label: string; run: () => void; checked?: () => boolean; key?: string } | '-'): MenuItem => (s === '-' ? null : { label: s.label, run: s.run, check: s.checked, key: s.key });

/** File › Open Recent: filled when the menu opens (newest first), with a way to clear the list. */
const recentMenu: MenuItem = {
  label: 'Open Recent',
  get sub(): MenuItem[] {
    const list = listRecents().slice(0, 15);
    if (!list.length) return [{ label: '(No recent files)', run: () => {} }];
    return [...list.map((r) => ({ label: r.name, run: () => void openRecent(r) })), null, { label: 'Clear Recent Files', run: () => void clearRecents() }];
  },
};

function toItem(e: Entry): MenuItem {
  // (submenus may nest: Layer › New › More shapes)
  if (e === '-') return null;
  if (e === 'file.recent') return recentMenu;
  if (typeof e !== 'string') return { label: e.label, sub: e.sub.map(toItem) };
  const c = (CMDS as Record<string, any>)[e];
  return c?.sub ? { label: c.label, sub: c.sub.map(subItem) } : e;
}

export function buildMenus() {
  const icons: Record<string, IconName> = {};
  for (const id in CMDS) { const g = CMDS[id].icon ? glyphOf(CMDS[id].icon) : undefined; if (g) icons[id] = g; }
  // The Extensions menu is the live list from extensions.ts (its commands come and go).
  const bar = new MenuBar(commandKeys, MENUS.map(([title, items]) => [title, title === 'Extensions' ? (extMenu as MenuItem[]) : items.map(toItem)]), icons);
  $('#menus').replaceChildren(bar.el);
  $('#menubar').append(updates.el);
}
