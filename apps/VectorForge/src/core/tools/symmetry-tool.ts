// Symmetry tool: turns symmetry drawing on and sets it up. Click to put the center, drag to turn the mirror line
// (Shift: 15° steps); the mode (mirror left–right, top–bottom, both, radial), the radial count and the kaleidoscope
// are in the control bar. Then draw with any drawing tool: the copies appear across the line(s). The lines stay on
// the canvas while symmetry is on, with every tool.
import { held } from '../bindings';
import type { Editor, PointerInfo, Tool } from '../editor';
import { symmetryCenter } from '../symmetry';

export class SymmetryTool implements Tool {
  id = 'symmetry' as const;
  cursor = 'crosshair';
  hint = 'Click: the symmetry center · drag: turn the mirror line (Shift 15°) · then draw with any drawing tool';
  private press: { x: number; y: number } | null = null;
  constructor(private ed: Editor) {}
  activate() { if (this.ed.symmetry.mode === 'off') { this.ed.symmetry.mode = 'vertical'; this.ed.hooks.toolOptionsChanged?.(); this.ed.requestRender(); } }
  down(e: PointerInfo) {
    if (e.button !== 0) return;
    const p = this.ed.snapper.snapPoint(e.world, this.ed.viewport.zoom, !!e.free).p;
    this.ed.symmetry.center = p;
    this.press = p;
    this.ed.requestRender();
    this.ed.hooks.toolOptionsChanged?.();
  }
  move(e: PointerInfo, dragging: boolean) {
    if (!dragging || !this.press) return;
    const dx = e.world.x - this.press.x, dy = e.world.y - this.press.y;
    if (Math.hypot(dx, dy) * this.ed.viewport.zoom < 6) return;
    // The line runs along the drag; 0° is vertical.
    let a = (Math.atan2(dx, -dy) * 180) / Math.PI;
    if (held('line.angle', e)) a = Math.round(a / 15) * 15;
    this.ed.symmetry.angle = Math.round(a * 10) / 10;
    this.ed.status(`Symmetry line ${this.ed.symmetry.angle}°`);
    this.ed.requestRender();
  }
  up() { if (this.press) this.ed.hooks.toolOptionsChanged?.(); this.press = null; }
  /** Back to the middle of the page. */
  center() { this.ed.symmetry.center = null; this.ed.requestRender(); this.ed.hooks.toolOptionsChanged?.(); void symmetryCenter; }
}
