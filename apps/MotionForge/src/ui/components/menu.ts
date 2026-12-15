// MotionForge's menus, drawn by the shared context menu (ui/ctxmenu.ts, from VectorForge).
// Items are command ids, '-' (a separator) or objects with their own label and action.
import { contextMenu, closeContextMenu, type CtxItem } from '../ctxmenu';
import { glyphOf } from '../icons';
import { commandKeys } from '../../app/command-keys';
import { CMDS } from '../../app/commands';
import type { IconName } from '../glyphs';

export type MenuEntry = string | {
  label?: string;
  run?: () => void;
  key?: string;
  icon?: string;
  enabled?: () => boolean;
  checked?: () => boolean;
  sub?: MenuEntry[];
  header?: string;
};

export function toCtx(items: MenuEntry[]): CtxItem[] {
  return items.map((it): CtxItem | undefined => {
    if (it === '-') return null;
    if (typeof it === 'string') return commandKeys.actions.get(it) ? it : undefined;
    if (!it) return undefined;
    if (it.header !== undefined) return { head: it.header };
    return {
      label: it.label ?? '',
      run: it.run,
      key: it.key || undefined,
      icon: it.icon ? glyphOf(it.icon) : undefined,
      disabled: !!it.enabled && !it.enabled(),
      check: it.checked?.(),
      sub: it.sub ? toCtx(it.sub) : undefined,
    };
  }).filter((x): x is CtxItem => x !== undefined);
}

/** Where the pointer last went down: a safety net for menus whose button was rebuilt before it could be measured. */
let last = { x: 0, y: 0 };
if (typeof addEventListener === 'function') addEventListener('pointerdown', (e: PointerEvent) => { last = { x: e.clientX, y: e.clientY }; }, true);

export const Menu = {
  close() { closeContextMenu(); },
  /** A menu at (x, y). */
  build(items: MenuEntry[], x: number, y: number) {
    // Commands named by id keep their icons.
    const icons: Record<string, IconName> = {};
    for (const it of items) if (typeof it === 'string') { const g = glyphOf((CMDS as Record<string, any>)[it]?.icon ?? ''); if (g) icons[it] = g; }
    // A detached button measures as (0, 0): open by the pointer instead of in the window's corner.
    if (x <= 8 && y <= 8 && (last.x > 40 || last.y > 40)) { x = last.x; y = last.y; }
    contextMenu(x, y, toCtx(items), commandKeys, icons);
  },
  /** The right-click menu for an event. */
  context(items: MenuEntry[], e: MouseEvent) { e.preventDefault(); this.build(items, e.clientX, e.clientY); },
};
