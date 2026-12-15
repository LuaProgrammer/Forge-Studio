// Blocks of settings with a heading (an effect, an extra fill or stroke): drag the heading to put the block elsewhere among
// the ones beside it; the others make room.
import { sortDrag } from '@forge/controls/dragflow';
import { svgIcon } from '../dom';
import { ICONS } from '../glyphs';

/** The pointerdown of a heading in a `.fxblock`. `drop` gets the place among the others, counted as shown. */
export function dragBlock(e: PointerEvent, title: string, drop: (to: number) => void) {
  const head = e.currentTarget as HTMLElement, el = head.closest<HTMLElement>('.fxblock');
  if (!el || e.button !== 0 || (e.target as HTMLElement).closest('.ibtn, button, input, .dd')) return;
  const items = [...el.parentElement!.children].filter((x): x is HTMLElement => x instanceof HTMLElement && x.classList.contains('fxblock') && x.dataset.k === el.dataset.k);
  if (items.length < 2) return;
  e.preventDefault();
  sortDrag(e, { el, items, maxHeight: 30, scroll: el.closest('.dock-body'), card: { title, icon: svgIcon(ICONS.grip, 14) }, drop, later: true });
}
