// The vertical copy (spec step 9, "Make vertical copy"): a wide sequence also kept as a 9:16 one, for Shorts, TikTok and
// Reels. Nothing is copied: the same clips are laid out in the sequence's frame and a 9:16 frame is cut out of it, its
// place across (`x`: 0 left, 0.5 middle, 1 right) keyframed over the sequence's time, so it can follow who is talking.
// Program shows it with the Vertical button; exports to a vertical preset use it; captions are placed in the 9:16 frame.
import { at } from './clipprops';
import { cut, type Vertical } from './edit';
import { PREFS } from './prefs';
import { seq } from './sequence';

export const VERTICAL_FRAME = { label: 'Frame', def: 0.5, min: 0, max: 1, step: 0.001, dec: 3, unit: '', tip: 'Where the 9:16 frame sits across the wide picture: 0 at the left edge, 0.5 in the middle, 1 at the right edge. Click ◆ to keyframe it, so the frame follows the action' };
/** Where the vertical frame is at `t` (0…1 across). */
export const frameX = (v: Vertical, t: number) => at(v.x as never, 0.5, t);
/** Whether this sequence can have a vertical copy (it is wider than tall). */
export const canBeVertical = () => !!seq.cur && seq.cur.w > seq.cur.h;
/** Whether Program shows the vertical copy now. */
export const showingVertical = () => !!PREFS.showVertical && !!cut.vertical && canBeVertical();
/** The 9:16 frame's size for a sequence (its height, 9:16 wide; even numbers). */
export function verticalSize(s: { w: number; h: number }) { const h = s.h - (s.h & 1), w = Math.round((h * 9) / 16); return { w: w + (w & 1), h }; }
