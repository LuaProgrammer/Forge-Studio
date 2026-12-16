// The snap compass shown while a panel is dragged: hover an option and let go to dock that way (SurfacePaint's idea).
// Left and right panels only offer left / right, top and bottom panels only top / bottom; the center floats the panel.
import { h } from './dom';
import { reach } from './dragflow';

export type CompassDir = 'l' | 'r' | 't' | 'b' | 'c';
const TITLES: Record<CompassDir, string> = { l: 'Dock left', r: 'Dock right', t: 'Dock top', b: 'Dock bottom', c: 'Float' };

export class Compass {
  private el: HTMLElement | null = null;
  /** Spacing between the buttons' centers and the button size (px). */
  static readonly STEP = 40;
  static readonly SIZE = 34;

  /** How close to its middle the pointer has to come for it to show (px). */
  static get NEAR() { return reach(90, 190); }
  private mid = { x: 0, y: 0 };

  /** Set the compass up in the middle of `rect` (the work area); it shows once the pointer comes close (`near`). */
  show(rect: { left: number; top: number; width: number; height: number }, dirs: CompassDir[]) {
    this.hide();
    this.mid = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    const el = h('div', { class: 'dcompass away' }, ...dirs.map((d) => h('div', { class: 'dc-b', 'data-dir': d, title: TITLES[d] }, h('i', { class: `dc-pane ${d}` }))));
    el.style.left = `${rect.left + rect.width / 2}px`;
    el.style.top = `${rect.top + rect.height / 2}px`;
    document.body.append(el);
    this.el = el;
  }
  hide() { this.el?.remove(); this.el = null; }
  /** Show it only while the pointer is close to it. */
  near(x: number, y: number) { this.el?.classList.toggle('away', Math.hypot(x - this.mid.x, y - this.mid.y) > Compass.NEAR); }

  /** Which option the pointer is over (and highlight it). */
  hover(x: number, y: number): CompassDir | null {
    let hit: CompassDir | null = null;
    if (this.el?.classList.contains('away')) return null;
    for (const b of this.el?.querySelectorAll<HTMLElement>('.dc-b') ?? []) {
      const r = b.getBoundingClientRect(), m = reach(0, 5), on = !hit && x >= r.left - m && x <= r.right + m && y >= r.top - m && y <= r.bottom + m;
      b.classList.toggle('on', on);
      if (on) hit = b.dataset.dir as CompassDir;
    }
    return hit;
  }
}

/** The options for a panel: the sides its orientation allows, plus the center (float). */
export function compassDirs(from: 'left' | 'right' | 'top' | 'bottom' | null): CompassDir[] {
  return from === 'top' || from === 'bottom' ? ['t', 'c', 'b'] : ['l', 'c', 'r'];
}
