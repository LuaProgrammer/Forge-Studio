// How a 3D model layer faces: its Rotation X and Y turn the model itself (Y first, then X), and its Rotation (Z) turns
// the drawn picture on the canvas. Together that is one turn in 3D, Rz(−rotation) · Rx(rotX) · Ry(rotY) in three.js's
// y-up space (the canvas turns clockwise, so Z goes the other way). These helpers go between that turn and the three
// angles while keeping full turns: a new turn is written as the angles nearest the old ones, never wrapped to ±180°.
import * as THREE from 'three';

const d2r = Math.PI / 180, r2d = 180 / Math.PI;

export interface Angles { rotX: number; rotY: number; rotZ: number }

/** The model's whole turn. `rotZ` is the turn on the canvas (its own Rotation plus any parent's). */
export function modelQuat(a: Angles, out = new THREE.Quaternion()) {
  return out.setFromEuler(new THREE.Euler(a.rotX * d2r, a.rotY * d2r, -a.rotZ * d2r, 'ZXY'));
}

/** `v` moved by whole turns to sit nearest `near`. */
export const nearTurn = (v: number, near: number) => v + Math.round((near - v) / 360) * 360;
const round = (v: number) => Math.round(v * 100) / 100;

/**
 * The angles of a turn, picked to be nearest `prev` (full turns kept). A turn has two sets of angles (X past ±90°
 * flips Y and Z by half a turn); the one closer to the old angles wins, so dragging over the top never jumps.
 */
export function anglesOf(q: THREE.Quaternion, prev: Angles): Angles {
  const e = new THREE.Euler().setFromQuaternion(q, 'ZXY');
  const x = e.x * r2d, y = e.y * r2d, z = -e.z * r2d;
  const pick = (cx: number, cy: number, cz: number): Angles => ({ rotX: nearTurn(cx, prev.rotX), rotY: nearTurn(cy, prev.rotY), rotZ: nearTurn(cz, prev.rotZ) });
  const cands = [pick(x, y, z), pick(180 - x, y + 180, z + 180)];
  // Straight up or down (X at ±90°) Y and Z turn around the same line and only their sum (or difference) counts:
  // try keeping Z where it was and giving the turn to Y (taken only if it is still the same turn).
  if (Math.abs(Math.cos(e.x)) < 0.05) {
    const lz = prev.rotZ, ly = x > 0 ? y - z + lz : y + z - lz;
    cands.push(pick(x, ly, lz), pick(180 - x, ly + 180, lz + 180));
  }
  const dist = (o: Angles) => Math.abs(o.rotX - prev.rotX) + Math.abs(o.rotY - prev.rotY) + Math.abs(o.rotZ - prev.rotZ);
  const ok = cands.filter((c) => Math.abs(modelQuat(c).dot(q)) > 0.999999);
  const best = (ok.length ? ok : cands.slice(0, 1)).reduce((a, b) => (dist(b) < dist(a) - 1e-6 ? b : a));
  return { rotX: round(best.rotX), rotY: round(best.rotY), rotZ: round(best.rotZ) };
}

/**
 * Face orientations for the dropdown: like VectorForge's view selector (which axis looks at you), plus the three-quarter
 * and isometric views it eases to. Each is Rotation X, Y and Z (the canvas one).
 */
export const FACES: { id: string; label: string; a: Angles }[] = [
  { id: 'front', label: 'Front', a: { rotX: 0, rotY: 0, rotZ: 0 } },
  { id: 'back', label: 'Back', a: { rotX: 0, rotY: 180, rotZ: 0 } },
  { id: 'left', label: 'Left side', a: { rotX: 0, rotY: 90, rotZ: 0 } },
  { id: 'right', label: 'Right side', a: { rotX: 0, rotY: -90, rotZ: 0 } },
  { id: 'top', label: 'Top', a: { rotX: 90, rotY: 0, rotZ: 0 } },
  { id: 'bottom', label: 'Bottom', a: { rotX: -90, rotY: 0, rotZ: 0 } },
  { id: 'q-fl', label: '¾ front left', a: { rotX: 15, rotY: 35, rotZ: 0 } },
  { id: 'q-fr', label: '¾ front right', a: { rotX: 15, rotY: -35, rotZ: 0 } },
  { id: 'q-bl', label: '¾ back left', a: { rotX: 15, rotY: 145, rotZ: 0 } },
  { id: 'q-br', label: '¾ back right', a: { rotX: 15, rotY: -145, rotZ: 0 } },
  { id: 'iso', label: 'Isometric', a: { rotX: 35.26, rotY: 45, rotZ: 0 } },
  { id: 'below', label: '¾ from below', a: { rotX: -20, rotY: 30, rotZ: 0 } },
];

/** The face orientation a turn shows (any number of full turns), or null for one of its own. */
export function faceOf(a: Angles): string | null {
  const q = modelQuat(a);
  for (const f of FACES) if (Math.abs(q.dot(modelQuat(f.a))) > 0.99995) return f.id;
  return null;
}

/** The angles that show face `id`, nearest the current ones (so a model on its third turn stays on its third turn). */
export function faceAngles(id: string, cur: Angles): Angles | null {
  const f = FACES.find((x) => x.id === id);
  return f ? { rotX: nearTurn(f.a.rotX, cur.rotX), rotY: nearTurn(f.a.rotY, cur.rotY), rotZ: nearTurn(f.a.rotZ, cur.rotZ) } : null;
}

/** For the axis selector: the face that looks along the model's axis k (0…2 +X +Y +Z, 3…5 the minus ones). */
export const AXIS_FACE = ['right', 'top', 'front', 'left', 'bottom', 'back'];
