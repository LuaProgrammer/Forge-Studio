// A click with a shape tool (no drag) asks for the exact size, as in VectorForge and Illustrator.
import { SHAPE_KINDS } from '@forge/motion/core/model/schema';
import { S } from '../state/app-state';
import { Dialog, frow } from '../ui/components/dialog';
import { numInput } from '../ui/components/number-input';

/** Shapes drawn from their center (a radius), not from a box. */
export const RADIAL_KINDS = ['polygon', 'star', 'burst', 'spiral'];
export interface ShapeExtra { rot?: number; points?: number }

/** The number of sides or points the next polygon or star gets (↑ / ↓ while dragging changes it). */
export const pointsFor = (kind: string) => (kind === 'polygon' ? S.polySides : kind === 'star' ? S.starPoints : undefined);
export function setPointsFor(kind: string, n: number) {
  const v = Math.max(3, Math.min(64, Math.round(n)));
  if (kind === 'polygon') S.polySides = v; else if (kind === 'star') S.starPoints = v;
  return v;
}

export function askShapeSize(kind: string, create: (r: { x: number; y: number; w: number; h: number }, extra: ShapeExtra) => void, at: number[]) {
  const radial = RADIAL_KINDS.includes(kind);
  const field = (value: number, min = 1) => numInput({ value, min, width: 90 });
  const w = field(100), h2 = field(100), radius = field(60), points = numInput({ value: pointsFor(kind) ?? 5, min: 3, max: 64, int: true, width: 90 });
  const counted = kind === 'polygon' || kind === 'star';
  const body = document.createElement('div');
  if (radial) body.append(frow('Radius', radius), ...(counted ? [frow(kind === 'star' ? 'Points' : 'Sides', points)] : []));
  else body.append(frow('Width', w), frow('Height', h2));
  const read = (i: { value: string }, d: number) => { const v = parseFloat(i.value); return v > 0 ? v : d; };
  Dialog.open({
    title: SHAPE_KINDS[kind], width: 280, body,
    buttons: [{ label: 'Cancel' }, {
      label: 'Create', primary: true, action: () => {
        if (radial) {
          const r = read(radius, 60);
          create({ x: at[0] - r, y: at[1] - r, w: 2 * r, h: 2 * r }, { points: counted ? setPointsFor(kind, read(points, 5)) : undefined });
        } else create({ x: at[0], y: at[1], w: read(w, 100), h: read(h2, 100) }, {});
      },
    }],
  });
}
