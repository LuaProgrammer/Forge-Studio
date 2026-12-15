// Drop zones for objects: places in the UI (besides the Libraries panel) that take objects dragged off the canvas or
// items dragged out of a library. A zone is any element made with `objectDropZone`; the canvas and the Libraries
// panel ask `objectZoneAt` whether the pointer is over one when a drag ends.
import type { LibItem } from '../io/library';

export interface ObjectZone {
  /** Objects dragged from the canvas: their ids (still in the document while this runs). */
  objects?: (ids: string[]) => void;
  /** An item dragged out of a library. */
  libItem?: (it: LibItem) => void;
}

const ZONES = new WeakMap<HTMLElement, ObjectZone>();

/** Make `el` take objects dropped on it (it gets the `obj-drop` class; `drop` while something is over it). */
export function objectDropZone(el: HTMLElement, zone: ObjectZone) {
  el.classList.add('obj-drop');
  ZONES.set(el, zone);
  return el;
}

/** The drop zone under a screen point, if any. */
export function objectZoneAt(x: number, y: number): { el: HTMLElement; zone: ObjectZone } | null {
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('.obj-drop') ?? null;
  const zone = el ? ZONES.get(el) : undefined;
  return el && zone ? { el, zone } : null;
}

/** Light up the zone under the pointer (x < 0: none) while something is dragged. */
export function hoverObjectZone(x: number, y: number, kind: 'objects' | 'libItem') {
  const hit = x >= 0 ? objectZoneAt(x, y) : null;
  const over = hit && hit.zone[kind] ? hit.el : null;
  document.querySelectorAll('.obj-drop.drop').forEach((e) => e !== over && e.classList.remove('drop'));
  over?.classList.add('drop');
}
