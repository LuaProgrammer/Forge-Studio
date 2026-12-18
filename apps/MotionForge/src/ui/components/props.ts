// Layer properties that number boxes can refer to by name, as in VectorForge: `Rect.rotation`, `[Rect 2].w / 2`,
// `Star.points + 1`. Any numeric property works (`Wave.amplitude`), two-sided ones by side (`Rect.scaleX`).
// Copying layers snapshots their values, so pasting into a number box (Ctrl+V) writes the matching reference, with the
// value the layer had when it was copied. A name that wasn't copied is looked up in the open composition.
import { setReferences } from '@forge/controls/host';
import { evalProp } from '@forge/motion/core/model/motion';
import { P } from '@forge/motion/core/model/project';
import { PD, layerPropNames } from '@forge/motion/core/model/schema';
import { S } from '../../state/app-state';

/** A property's name in an expression: `rotation`, or `scaleX` / `scaleY` for a two-sided one. */
export type PropKey = string;
/** Short names (case doesn't matter), the ones VectorForge takes. */
const ALIASES: Record<string, PropKey> = {
  x: 'positionX', y: 'positionY', w: 'sizeX', width: 'sizeX', h: 'sizeY', height: 'sizeY', rot: 'rotation', angle: 'rotation', alpha: 'opacity', r: 'radius', corner: 'radius', corners: 'radius',
  stroke: 'strokeWidth', weight: 'strokeWidth', sides: 'points', blur: 'blurAmt',
};
/** Split a key into the stored property and its side. */
function split(key: string): { name: string; i: number } | null {
  if (PD[key]?.type === 'num') return { name: key, i: -1 };
  const m = /^(.+)([XY])$/.exec(key);
  return m && PD[m[1]]?.type === 'vec2' ? { name: m[1], i: m[2] === 'X' ? 0 : 1 } : null;
}
let keys: Map<string, PropKey> | null = null;
export function propKey(name: string): PropKey | null {
  if (!keys) { keys = new Map(); for (const n in PD) { if (PD[n].type === 'num') keys.set(n.toLowerCase(), n); if (PD[n].type === 'vec2') for (const c of 'XY') keys.set((n + c).toLowerCase(), n + c); } }
  const l = name.toLowerCase();
  return keys.get(l) ?? ALIASES[l] ?? null;
}
function read(L: any, key: PropKey): number | null {
  // Width and height of a shape that has its own `width` (a wave) or radius.
  if ((key === 'sizeX' || key === 'sizeY') && !L.props.size) { if (key === 'sizeX' && L.props.width) return evalProp(L, 'width', S.t); if (L.props.outer) return evalProp(L, 'outer', S.t) * 2; }
  const s = split(key); if (!s || !layerPropNames(L).includes(s.name)) return null;
  const v = evalProp(L, s.name, S.t), n = s.i < 0 ? v : v?.[s.i];
  return typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 1e4) / 1e4 : null;
}

/** Which property a box shows, guessed from its label or tip when it doesn't say. */
export function guessProp(label: string, title = ''): PropKey | null {
  const l = label.replace(/[:\s]/g, ''), t = title.toLowerCase();
  if (l && propKey(l)) return propKey(l);
  if (/^rotation/.test(t)) return 'rotation';
  if (/^opacity/.test(t)) return 'opacity';
  if (/^corner radius/.test(t)) return 'radius';
  if (/stroke width/.test(t)) return 'strokeWidth';
  return null;
}

let copied: { name: string; L: any; values: Record<string, number | null> }[] = [];
let copiedText = '';
/** Remember the layers being copied, as they are now. */
export function noteCopied(layers: any[]) {
  const aliased = [...new Set(Object.values(ALIASES))];
  copied = layers.map((L) => {
    const values: Record<string, number | null> = {};
    for (const n of layerPropNames(L)) if (PD[n].type === 'num') values[n] = read(L, n); else if (PD[n].type === 'vec2') for (const c of 'XY') values[n + c] = read(L, n + c);
    for (const k of aliased) values[k] ??= read(L, k);
    return { name: L.name, L, values };
  });
}
/** What went to the system clipboard with them. */
export function noteClipText(text: string) { copiedText = text; }
/** True when a paste carries the layers last copied in the app (not some text from elsewhere). */
export const isObjectPaste = (text: string) => copied.length > 0 && !!copiedText && text === copiedText;
/** A layer's name in an expression: bare when it's a plain word, else in [brackets]. */
export const refName = (name: string) => (/^[A-Za-z_][\w]*$/.test(name) ? name : `[${name.replace(/]/g, '')}]`);
const short: Record<string, string> = { positionX: 'x', positionY: 'y', sizeX: 'w', sizeY: 'h', blurAmt: 'blur' };
/** The reference a paste writes into a box showing `prop`: the first copied layer that has it. */
export function pasteReference(prop: PropKey | null): string | null {
  if (!prop) return null;
  const o = copied.find((c) => c.values[prop] != null);
  return o ? `${refName(o.name)}.${short[prop] ?? prop}` : null;
}
/** The value of `name.prop` (prop alone: the first copied layer). */
export function resolveRef(name: string | null, prop: string): { value: number; key: PropKey } | null {
  const key = propKey(prop); if (!key) return null;
  const low = name?.toLowerCase(), c = copied.find((x) => (low === undefined || x.name.toLowerCase() === low) && x.values[key] != null);
  if (c) return { value: c.values[key]!, key };
  if (low === undefined) return null;
  const L = P.layers.find((l) => l.name.toLowerCase() === low), v = L ? read(L, key) : null;
  return v == null ? null : { value: v, key };
}

/** The ends every box showing that property keeps to, unless its caller says otherwise. */
const ENDS: Record<string, [number | undefined, number | undefined]> = {
  strokeWidth: [0, undefined], radius: [0, undefined], fontSize: [0.1, undefined], points: [3, undefined], blurAmt: [0, undefined], sizeX: [0, undefined], sizeY: [0, undefined],
};
// What the shared number boxes know of this app's layers.
setReferences({ guess: guessProp, ends: (p) => ENDS[p], isObjectPaste, paste: pasteReference, resolve: resolveRef });
