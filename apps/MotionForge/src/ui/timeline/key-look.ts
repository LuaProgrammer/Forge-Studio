// How keyframes are drawn (Preferences › Editing › Keyframes): size, ring and selected colors, center dot, outline and
// shadow, in the timeline, on the motion path and on the easing curve's handles. The default is a white ring around a
// black center, with a thin black outline, so it is easily seen on any background.
import { easeName } from '@forge/motion/core/easing';
import { Prefs } from '../../state/prefs';

export interface KeyLook { size: number; fill: string; selected: string; center: boolean; centerColor: string; centerSize: number; outline: boolean; outlineColor: string; outlineWidth: number; shadow: boolean }
export const KEY_LOOK: KeyLook = { size: 1, fill: '#ffffff', selected: '#ffcc33', center: true, centerColor: '#000000', centerSize: 0.62, outline: true, outlineColor: '#000000', outlineWidth: 1, shadow: false };
export const keyLook = (): KeyLook => ({ ...KEY_LOOK, ...(Prefs.keyLook ?? {}) });

/** Linear: a diamond. Ease: a circle. Flowing through: a wide pill. Hold (and the motion path's keys): a square. */
export type KeyShape = 'linear' | 'ease' | 'hold' | 'square' | 'flow';
/** The shape a keyframe shows. */
export const keyShape = (k: any): KeyShape => (k.flow ? 'flow' : k.e === 'hold' ? 'hold' : easeName(k.e) === 'linear' ? 'linear' : 'ease');

function outlinePath(x: CanvasRenderingContext2D, X: number, Y: number, R: number, shape: KeyShape) {
  x.beginPath();
  if (shape === 'hold') x.rect(X - R * 0.85, Y - R * 0.85, R * 1.7, R * 1.7);
  else if (shape === 'square') x.rect(X - R, Y - R, R * 2, R * 2);
  else if (shape === 'flow') x.roundRect(X - R * 1.35, Y - R * 0.72, R * 2.7, R * 1.44, R * 0.72);
  else if (shape === 'ease') x.arc(X, Y, R, 0, Math.PI * 2);
  else { x.moveTo(X, Y - R * 1.1); x.lineTo(X + R * 1.1, Y); x.lineTo(X, Y + R * 1.1); x.lineTo(X - R * 1.1, Y); x.closePath(); }
}

/** Draw one keyframe centred on (X, Y); `r` is its radius at 100 % size. */
export function drawKey(x: CanvasRenderingContext2D, X: number, Y: number, r: number, shape: KeyShape, selected: boolean, look = keyLook()) {
  const R = r * look.size;
  x.save();
  outlinePath(x, X, Y, R, shape);
  x.lineJoin = 'round';
  if (look.shadow) { x.shadowColor = 'rgba(0,0,0,.6)'; x.shadowBlur = 4; x.shadowOffsetY = 1.5; }
  // The outline goes under the fill, so all of its width shows outside the shape.
  if (look.outline) {
    x.strokeStyle = look.outlineColor; x.lineWidth = look.outlineWidth * 2; x.stroke();
    x.shadowColor = 'transparent';
  }
  x.fillStyle = selected ? look.selected : look.fill;
  x.fill();
  if (look.center) {
    // The center has the key's own shape, so linear, ease and hold stay easy to tell apart.
    x.shadowColor = 'transparent';
    outlinePath(x, X, Y, R * look.centerSize, shape);
    x.fillStyle = look.centerColor;
    x.fill();
  }
  x.restore();
}
