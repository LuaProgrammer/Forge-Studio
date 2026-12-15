// Object properties that number boxes can refer to by name: `Rect.rotation`, `[Rect 2].w / 2`, `Star.points + 1`.
// Copying objects snapshots their properties, so pasting into a number box (Ctrl+V) writes the matching reference and
// the value is the one the object had when it was copied, even if it has been moved or deleted since. A name that
// isn't among the copied objects is looked up live in the open document.
import { setReferences } from '@forge/controls/host';
import type { Store } from '@forge/drawing/model/store';
import type { VNode } from '@forge/drawing/model/types';
import { localBounds, selectionBounds } from '@forge/drawing/geometry/compute';
import { deg360 } from '@forge/drawing/units';

export type PropKey = 'x' | 'y' | 'w' | 'h' | 'rotation' | 'opacity' | 'strokeWidth' | 'radius' | 'radiusTL' | 'radiusTR' | 'radiusBR' | 'radiusBL' | 'fontSize' | 'points' | 'blur';
/** How a value is shown: lengths follow the document unit; the rest are plain numbers. */
export type PropKind = 'len' | 'deg' | 'pct' | 'num';

interface PropDef { label: string; kind: PropKind; get: (s: Store, n: VNode) => number | null }
const corner = (i: number) => (_s: Store, n: VNode) => (n.type === 'rect' ? n.radius[i] : null);

export const PROPS: Record<PropKey, PropDef> = {
  x: { label: 'X', kind: 'len', get: (s, n) => selectionBounds(s, [n.id])?.x ?? null },
  y: { label: 'Y', kind: 'len', get: (s, n) => selectionBounds(s, [n.id])?.y ?? null },
  w: { label: 'Width', kind: 'len', get: (s, n) => { const b = localBounds(s, n.id); return b ? b.w * Math.abs(n.transform.scaleX) : null; } },
  h: { label: 'Height', kind: 'len', get: (s, n) => { const b = localBounds(s, n.id); return b ? b.h * Math.abs(n.transform.scaleY) : null; } },
  rotation: { label: 'Rotation', kind: 'deg', get: (_s, n) => deg360(n.transform.rotation) },
  opacity: { label: 'Opacity', kind: 'pct', get: (_s, n) => Math.round(n.style.opacity * 1000) / 10 },
  strokeWidth: { label: 'Stroke width', kind: 'len', get: (_s, n) => (n.style.stroke.type === 'none' ? 0 : n.style.strokeWidth) },
  radius: { label: 'Corner radius', kind: 'len', get: (_s, n) => (n.type === 'rect' ? n.radius[0] : n.type === 'star' ? n.corner : n.type === 'path' ? Math.max(0, ...n.d.flatMap((sp) => sp.nodes.map((a) => a.r ?? 0))) : null) },
  radiusTL: { label: 'Top left radius', kind: 'len', get: corner(0) },
  radiusTR: { label: 'Top right radius', kind: 'len', get: corner(1) },
  radiusBR: { label: 'Bottom right radius', kind: 'len', get: corner(2) },
  radiusBL: { label: 'Bottom left radius', kind: 'len', get: corner(3) },
  fontSize: { label: 'Font size', kind: 'num', get: (_s, n) => (n.type === 'text' ? n.fontSize : null) },
  points: { label: 'Points', kind: 'num', get: (_s, n) => (n.type === 'star' ? n.points : null) },
  blur: { label: 'Blur', kind: 'num', get: (_s, n) => n.style.blur },
};

/** Other spellings a reference may use (case doesn't matter). */
const ALIASES: Record<string, PropKey> = {
  x: 'x', y: 'y', w: 'w', width: 'w', h: 'h', height: 'h', rotation: 'rotation', rot: 'rotation', angle: 'rotation', r: 'radius',
  opacity: 'opacity', alpha: 'opacity', strokewidth: 'strokeWidth', stroke: 'strokeWidth', weight: 'strokeWidth', radius: 'radius', corner: 'radius',
  corners: 'radius', radiustl: 'radiusTL', radiustr: 'radiusTR', radiusbr: 'radiusBR', radiusbl: 'radiusBL', tl: 'radiusTL', tr: 'radiusTR', br: 'radiusBR', bl: 'radiusBL',
  fontsize: 'fontSize', size: 'fontSize', points: 'points', sides: 'points', blur: 'blur',
};
export const propKey = (name: string): PropKey | null => ALIASES[name.toLowerCase()] ?? null;

/** Which property a field shows, guessed from its label / tooltip when the field doesn't say (older fields). */
export function guessProp(label: string, title = ''): PropKey | null {
  const l = label.replace(/[:\s]/g, '').toLowerCase(), t = title.toLowerCase();
  const exact: Record<string, PropKey> = { x: 'x', y: 'y', w: 'w', h: 'h', '∠': 'rotation', 'α': 'opacity' };
  if (exact[l]) return exact[l];
  if (propKey(l)) return propKey(l);
  if (/rotation|angle/.test(t)) return 'rotation';
  if (/opacity/.test(t)) return 'opacity';
  if (/stroke weight|stroke width/.test(t)) return 'strokeWidth';
  if (/top left corner/.test(t)) return 'radiusTL';
  if (/top right corner/.test(t)) return 'radiusTR';
  if (/bottom right corner/.test(t)) return 'radiusBR';
  if (/bottom left corner/.test(t)) return 'radiusBL';
  if (/corner radius|radius/.test(t)) return 'radius';
  if (/points|sides/.test(t)) return 'points';
  return null;
}

// ───────────── what was copied ─────────────
export interface CopiedObject { name: string; values: Partial<Record<PropKey, number>> }
let copied: CopiedObject[] = [];
let copiedText = '';
let liveStore: (() => Store | null) = () => null;

/** Remember the properties of objects being copied; `clipText` is what went to the system clipboard with them. */
export function noteCopied(store: Store, ids: string[], clipText: string) {
  copied = ids.map((id) => store.get(id)).filter((n): n is VNode => !!n).map((n) => {
    const values: Partial<Record<PropKey, number>> = {};
    for (const k of Object.keys(PROPS) as PropKey[]) { try { const v = PROPS[k].get(store, n); if (v !== null && Number.isFinite(v)) values[k] = Math.round(v * 1e4) / 1e4; } catch { /* */ } }
    return { name: n.name, values };
  });
  copiedText = clipText;
}
/** The open document, for references to objects that weren't copied. */
export function setLiveStore(fn: () => Store | null) { liveStore = fn; }
export const lastCopied = () => copied;

/** True when a paste carries the objects last copied in the app (not some text from elsewhere). */
export function isObjectPaste(text: string) { return copied.length > 0 && (!text || text === copiedText || text.replace(/\r/g, '') === copiedText.replace(/\r/g, '')); }

/** How an object name is written in an expression: bare when it's a plain word, else in [brackets]. */
export const refName = (name: string) => (/^[A-Za-z_][\w]*$/.test(name) ? name : `[${name.replace(/]/g, '')}]`);

/** The reference a paste writes into a box showing `prop`: the first copied object that has it. */
export function pasteReference(prop: PropKey | null): string | null {
  if (!prop) return null;
  const o = copied.find((c) => c.values[prop] !== undefined);
  return o ? `${refName(o.name)}.${prop}` : null;
}

/** The value of `name.prop` (prop alone: the first copied object). Lengths in px. */
export function resolveRef(name: string | null, prop: string): { value: number; kind: PropKind } | null {
  const key = propKey(prop);
  if (!key) return null;
  const kind = PROPS[key].kind;
  const lower = name?.toLowerCase();
  const c = lower === null || lower === undefined ? copied.find((x) => x.values[key] !== undefined) : copied.find((x) => x.name.toLowerCase() === lower && x.values[key] !== undefined);
  if (c) return { value: c.values[key]!, kind };
  const s = liveStore();
  if (!s || lower === undefined || lower === null) return null;
  const n = Object.values(s.doc.nodes).find((x) => x.name.toLowerCase() === lower);
  if (!n) return null;
  try { const v = PROPS[key].get(s, n); return v === null ? null : { value: v, kind }; } catch { return null; }
}

/** Names of copied objects and their properties (for the box's hint). */
export function describeCopied() { return copied.map((c) => `${c.name}: ${Object.keys(c.values).join(', ')}`).join('\n'); }

/** The ends every box showing that property keeps to, unless its caller says otherwise. */
const ENDS: Partial<Record<PropKey, [number | undefined, number | undefined]>> = {
  strokeWidth: [0, undefined], radius: [0, undefined], radiusTL: [0, undefined], radiusTR: [0, undefined],
  radiusBR: [0, undefined], radiusBL: [0, undefined], fontSize: [0.1, undefined], points: [3, undefined], blur: [0, undefined], w: [0, undefined], h: [0, undefined],
};
// What the shared number boxes know of this app's objects.
setReferences({
  guess: guessProp, ends: (p) => ENDS[p as PropKey], isObjectPaste, paste: (p) => pasteReference(p as PropKey | null),
  resolve: (name, prop) => { const r = resolveRef(name, prop); return r && { value: r.value, length: r.kind === 'len' }; },
});
