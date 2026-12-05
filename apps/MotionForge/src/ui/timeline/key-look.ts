// How keyframes are drawn (Preferences › Editing › Keyframes): size, fill, selected fill, outline and shadow, in the
// timeline and on the motion path. The default is a white keyframe with a black outline.
import { Prefs } from '../../state/prefs';

export interface KeyLook { size: number; fill: string; selected: string; outline: boolean; outlineColor: string; outlineWidth: number; shadow: boolean }
export const KEY_LOOK: KeyLook = { size: 1, fill: '#ffffff', selected: '#ffcc33', outline: true, outlineColor: '#000000', outlineWidth: 1.25, shadow: false };
export const keyLook = (): KeyLook => ({ ...KEY_LOOK, ...(Prefs.keyLook ?? {}) });

/** Linear: a diamond. Ease: a rounded diamond. Hold: a square. */
export type KeyShape = 'linear' | 'ease' | 'hold' | 'square';

/** Draw one keyframe centred on (X, Y); `r` is its radius at 100 % size. */
export function drawKey(x: CanvasRenderingContext2D, X: number, Y: number, r: number, shape: KeyShape, selected: boolean, look = keyLook()) {
  const R = r * look.size;
  x.save();
  x.beginPath();
  if (shape === 'hold') x.rect(X - R * 0.8, Y - R * 0.8, R * 1.6, R * 1.6);
  else if (shape === 'square') x.rect(X - R, Y - R, R * 2, R * 2);
  else if (shape === 'ease') { x.moveTo(X, Y - R); x.quadraticCurveTo(X + R, Y - R, X + R, Y); x.quadraticCurveTo(X + R, Y + R, X, Y + R); x.quadraticCurveTo(X - R, Y + R, X - R, Y); x.quadraticCurveTo(X - R, Y - R, X, Y - R); }
  else { x.moveTo(X, Y - R); x.lineTo(X + R, Y); x.lineTo(X, Y + R); x.lineTo(X - R, Y); x.closePath(); }
  x.lineJoin = 'round';
  if (look.shadow) { x.shadowColor = 'rgba(0,0,0,.6)'; x.shadowBlur = 4; x.shadowOffsetY = 1.5; }
  // The outline goes under the fill, so all of its width shows outside the shape.
  if (look.outline) {
    x.strokeStyle = look.outlineColor; x.lineWidth = look.outlineWidth * 2; x.stroke();
    x.shadowColor = 'transparent';
  }
  x.fillStyle = selected ? look.selected : look.fill;
  x.fill();
  x.restore();
}
