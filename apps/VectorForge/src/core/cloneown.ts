import { Store } from './model/store';
import type { CloneNode, CloneProp, Style, VNode } from './model/types';
import { isContainer } from './model/types';

/**
 * Clone property exclusion (Inkscape's Clone Original path effect, done per property in the Properties panel): a
 * clone normally replicates every property of its original; a property in its `own` list is excluded from that, and
 * the clone draws its own value of it instead.
 *
 * - Fill and Stroke reach every shape of the original (a cloned group is recolored as a whole), the way a clone's
 *   fill reaches the unset fills of its original in Inkscape.
 * - Blur and Opacity are the original's own (its top object's), so the clone's value takes their place there.
 *
 * The overrides are applied by swapping styles for the length of one synchronous draw / export / hit test
 * (withCloneStyles), so geometry, caches and the original itself are never changed.
 */
export interface ClonePropDef { key: CloneProp; label: string; keys: (keyof Style)[]; top: boolean }

export const CLONE_PROPS: ClonePropDef[] = [
  { key: 'fill', label: 'Fill', keys: ['fill', 'fills', 'fillFx', 'fillRule'], top: false },
  {
    key: 'stroke', label: 'Stroke', top: false,
    keys: ['stroke', 'strokes', 'strokeFx', 'strokeWidth', 'lineCap', 'lineJoin', 'miterLimit', 'dash', 'strokeAlign', 'paintOrder', 'widthProfile', 'markerStart', 'markerMid', 'markerEnd', 'markerScale', 'markerAdjust'],
  },
  { key: 'blur', label: 'Blur', keys: ['blur', 'blurY'], top: true },
  { key: 'opacity', label: 'Opacity', keys: ['opacity'], top: true },
];

const PROP_OF_KEY = new Map<string, CloneProp>(CLONE_PROPS.flatMap((p) => p.keys.map((k) => [k, p.key] as [string, CloneProp])));
const def = (p: CloneProp) => CLONE_PROPS.find((d) => d.key === p)!;

const copy = <T>(v: T): T => (v === undefined || v === null || typeof v !== 'object' ? v : (JSON.parse(JSON.stringify(v)) as T));
/** The keys of a property group, taken from a style (keys it doesn't set come as undefined, so they clear). */
function pick(st: Style, keys: (keyof Style)[]): Partial<Style> {
  const o: Record<string, unknown> = {};
  for (const k of keys) o[k] = copy(st[k]);
  return o as Partial<Style>;
}

/** Is this property one the clone keeps for itself (excluded from the replication)? */
export function isOwn(n: VNode | undefined, p: CloneProp): boolean { return n?.type === 'clone' && !!n.own?.includes(p); }

/** Which style property group a style key belongs to (undefined: always the clone's own, such as its blend mode). */
export function clonePropOfKey(k: string): CloneProp | undefined { return PROP_OF_KEY.get(k); }

/** The clone's overrides: for every shape of its original (`leaf`) and for the original's top object (`top`). */
export function ownPatches(c: CloneNode): { leaf: Partial<Style>; top: Partial<Style> } {
  const leaf: Partial<Style> = {}, top: Partial<Style> = {};
  for (const d of CLONE_PROPS) if (c.own?.includes(d.key)) Object.assign(d.top ? top : leaf, pick(c.style, d.keys));
  return { leaf, top: { ...leaf, ...top } };
}

/**
 * The style the clone node itself is drawn with (around its original): its opacity and blur only while they are
 * replicated (a clone's own fade on top of its original's, as before), since an excluded one is drawn on the original.
 */
export function wrapperStyle(n: VNode): Style {
  if (n.type !== 'clone' || !n.own?.length) return n.style;
  const st = { ...n.style };
  if (n.own.includes('opacity')) st.opacity = 1;
  if (n.own.includes('blur')) { st.blur = 0; st.blurY = undefined; }
  return st;
}

/** The first shape's style in a subtree (what a cloned group "looks like" in the Properties panel). */
function leafStyle(store: Store, id: string, depth: number): Style {
  const n = store.get(id)!;
  if (n.type === 'clone') return effectiveStyle(store, id, depth + 1);
  if (isContainer(n) && (n.type === 'group' || n.type === 'layer')) {
    for (const c of n.children) { const k = store.get(c); if (k) return leafStyle(store, c, depth); }
  }
  return n.style;
}

/** The style a clone shows: its original's, with the properties it keeps for itself taken from its own. */
export function effectiveStyle(store: Store, cloneId: string, depth = 0): Style {
  const c = store.get(cloneId);
  if (c?.type !== 'clone') return c?.style as Style;
  const o = store.get(c.ref);
  if (!o || depth > 16) return c.style;
  const top = o.type === 'clone' ? effectiveStyle(store, o.id, depth + 1) : o.style;
  const st: Style = { ...leafStyle(store, c.ref, depth), blur: top.blur, blurY: top.blurY, opacity: top.opacity * c.style.opacity };
  for (const d of CLONE_PROPS) if (c.own?.includes(d.key)) Object.assign(st, pick(c.style, d.keys));
  return st;
}

/**
 * Run `fn` (a synchronous draw, export or hit test of the clone's original) with the clone's own properties put on
 * the original's subtree, then put the original's styles back.
 */
export function withCloneStyles<T>(store: Store, c: CloneNode, fn: () => T): T {
  if (!c.own?.length || !store.get(c.ref)) return fn();
  const { leaf, top } = ownPatches(c);
  const saved: [VNode, Style][] = [];
  for (const id of [c.ref, ...store.descendants(c.ref)]) {
    const n = store.get(id);
    if (!n) continue;
    saved.push([n, n.style]);
    n.style = { ...n.style, ...(id === c.ref ? top : leaf) };
  }
  try { return fn(); } finally { for (let i = saved.length - 1; i >= 0; i--) saved[i][0].style = saved[i][1]; }
}

/**
 * Exclude a property from the replication (on) or replicate it again (off). Excluding starts from what the clone
 * shows now, so nothing jumps; replicating again drops the clone's own opacity / blur back to none.
 */
export function setCloneOwn(store: Store, id: string, p: CloneProp, on: boolean) {
  const c = store.get(id);
  if (c?.type !== 'clone' || isOwn(c, p) === on) return;
  if (on) {
    const eff = effectiveStyle(store, id);
    c.style = { ...c.style, ...pick(eff, def(p).keys) };
    c.own = [...(c.own ?? []), p];
  } else {
    c.own = c.own!.filter((x) => x !== p);
    if (!c.own.length) c.own = undefined;
    if (p === 'opacity') c.style = { ...c.style, opacity: 1 };
    if (p === 'blur') c.style = { ...c.style, blur: 0, blurY: undefined };
  }
  store.changed(id);
}

/** Exclude several properties at once, or replicate every property again (Properties › Clone). */
export function setAllCloneOwn(store: Store, id: string, on: boolean) {
  for (const d of CLONE_PROPS) setCloneOwn(store, id, d.key, on);
}

// Setting a replicated property on a clone (a swatch, the Color panel, the Layers opacity…) makes it the clone's
// own first, so the change shows instead of being hidden under the original's value.
Store.beforeStyle = (store, id, patch) => {
  const n = store.get(id);
  if (n?.type !== 'clone' || !store.get(n.ref)) return;
  // Only what really changes (a whole style written back unchanged, such as a gradient refit, detaches nothing).
  const need = new Set<CloneProp>();
  let eff: Style | null = null;
  for (const [k, v] of Object.entries(patch)) {
    const p = PROP_OF_KEY.get(k);
    if (!p || n.own?.includes(p) || need.has(p)) continue;
    eff ??= effectiveStyle(store, id);
    if (JSON.stringify(v) !== JSON.stringify(eff[k as keyof Style])) need.add(p);
  }
  if (!need.size || !eff) return;
  for (const p of need) n.style = { ...n.style, ...pick(eff, def(p).keys) };
  n.own = [...(n.own ?? []), ...need];
};
