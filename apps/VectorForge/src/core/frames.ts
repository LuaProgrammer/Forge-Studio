// Frames (Figma's; a Roblox Frame): a group with a box of its own, `w` × `h` from its origin. The box is painted with
// the group's fill and stroke (rounded by `radius`) under the children, and clips them when `clip` is on. Resizing a
// frame doesn't stretch what's in it: each child keeps to its constraints (left, right, both, center or scale on
// each axis), and the same rules give its Roblox placement (AnchorPoint, Position and Size as scale + offset).
import type { Store } from './model/store';
import type { Constraints, FrameBox, GroupNode, HConstraint, PathData, VConstraint, VNode } from './model/types';
import { invert, multiply, type Mat, type Rect } from './math/matrix';
import { createNode, solid } from './model/factory';
import { childBounds, rectGeometry, selectionBounds } from './geometry/compute';
import { topLevelSelection } from './commands';

export const isFrame = (n: VNode | undefined): n is GroupNode & { frame: FrameBox } => !!n && n.type === 'group' && !!n.frame;

/** The frame's box as a path, in its own space. */
export function frameGeometry(f: FrameBox): PathData {
  const r = Math.max(0, Math.min(f.radius ?? 0, f.w / 2, f.h / 2));
  return rectGeometry(f.w, f.h, [r, r, r, r], ['round', 'round', 'round', 'round']);
}

/** Screen sizes to design for (Roblox's own reserved top bar is 58 px high on all of them). */
export interface Device { id: string; name: string; w: number; h: number; group: string }
export const DEVICES: Device[] = [
  { id: 'desktop', name: 'Desktop 1920 × 1080', w: 1920, h: 1080, group: 'Roblox' },
  { id: 'laptop', name: 'Laptop 1366 × 768', w: 1366, h: 768, group: 'Roblox' },
  { id: 'tablet', name: 'Tablet 1024 × 768', w: 1024, h: 768, group: 'Roblox' },
  { id: 'phone', name: 'Phone (landscape) 844 × 390', w: 844, h: 390, group: 'Roblox' },
  { id: 'phoneSmall', name: 'Small phone (landscape) 667 × 375', w: 667, h: 375, group: 'Roblox' },
  { id: 'console', name: 'Console 1920 × 1080', w: 1920, h: 1080, group: 'Roblox' },
  { id: 'phonePortrait', name: 'Phone (portrait) 390 × 844', w: 390, h: 844, group: 'Roblox' },
];
/** Height of Roblox's reserved top bar (GuiService's TopbarInset), in px. */
export const ROBLOX_TOPBAR = 58;

/**
 * Roblox's own UI, as areas to keep clear (shown on frames, never exported). Sizes in px at the screen's size; the
 * ones Roblox doesn't publish (chat window, touch controls) are measured approximations, kept here to edit.
 */
export const ROBLOX_UI = {
  /** Top bar buttons: 44 px squares, centered in the 58 px bar, 12 px from the left and 12 px apart. */
  button: 44, buttonPadX: 12, buttonGap: 12,
  /** Text chat window under the top bar (window + input bar) on a computer. */
  chat: { x: 12, y: 66, w: 400, h: 268 },
  /** On a phone with the chat open: the window, and the on-screen keyboard over the bottom part of the screen. */
  chatPhone: { x: 12, y: 66, wFrac: 0.5, maxW: 420, keyboardFrac: 0.5 },
  /** Touch controls: thumbstick and jump button, small screens (shorter side ≤ 500 px) and large. */
  touch: { smallMax: 500, jumpSmall: 70, jumpLarge: 120, stickSmall: 90, stickLarge: 120 },
  /** A phone's own safe insets (notch, rounded corners, home bar): landscape left / right, portrait top / bottom. */
  device: { side: 44, top: 47, bottom: 34 },
};
export interface SafeShape { kind: 'band' | 'button' | 'area' | 'circle'; x: number; y: number; w: number; h: number; label?: string }
export interface SafeZone { id: string; name: string; tip: string; shapes: (f: FrameBox) => SafeShape[] }
const small = (f: FrameBox) => Math.min(f.w, f.h) <= ROBLOX_UI.touch.smallMax;
export const SAFE_ZONES: SafeZone[] = [
  { id: 'topbar', name: 'Top bar', tip: `The ${ROBLOX_TOPBAR} px band Roblox keeps for its buttons (GuiService TopbarInset)`, shapes: (f) => [{ kind: 'band', x: 0, y: 0, w: f.w, h: ROBLOX_TOPBAR, label: `Roblox top bar · ${ROBLOX_TOPBAR} px` }] },
  { id: 'buttons', name: 'Top bar buttons', tip: 'The Roblox menu, chat and more buttons on the left of the top bar', shapes: () => {
    const { button: b, buttonPadX: px, buttonGap: g } = ROBLOX_UI, y = (ROBLOX_TOPBAR - b) / 2;
    return ['Menu', 'Chat', 'More'].map((label, i) => ({ kind: 'button' as const, x: px + i * (b + g), y, w: b, h: b, label }));
  } },
  { id: 'chat', name: 'Chat window (computer)', tip: 'The text chat window and its input bar under the top bar', shapes: () => [{ kind: 'area', ...ROBLOX_UI.chat, label: 'Chat' }] },
  { id: 'chatPhone', name: 'Chat open (phone)', tip: 'A phone with chat open: the chat window and the on-screen keyboard over the bottom of the screen', shapes: (f) => {
    const c = ROBLOX_UI.chatPhone, kh = Math.round(f.h * c.keyboardFrac);
    return [{ kind: 'area', x: c.x, y: c.y, w: Math.min(c.maxW, Math.round(f.w * c.wFrac)), h: Math.max(40, f.h - kh - c.y - 8), label: 'Chat' }, { kind: 'area', x: 0, y: f.h - kh, w: f.w, h: kh, label: 'Keyboard' }];
  } },
  { id: 'touch', name: 'Touch controls', tip: 'The thumbstick and the jump button on phones and tablets', shapes: (f) => {
    const t = ROBLOX_UI.touch, sm = small(f), j = sm ? t.jumpSmall : t.jumpLarge, st = sm ? t.stickSmall : t.stickLarge;
    const jy = sm ? f.h - j - 20 : f.h - j * 1.75, sy = sm ? f.h - st - 20 : f.h - st * 1.75;
    return [{ kind: 'circle', x: f.w - (j * 1.5 - 10), y: jy, w: j, h: j, label: 'Jump' }, { kind: 'circle', x: sm ? 20 : st / 2 - 10, y: sy, w: st, h: st, label: 'Move' }];
  } },
  { id: 'device', name: 'Device safe area', tip: 'A phone\'s notch, rounded corners and home bar (ScreenInsets.DeviceSafeInsets)', shapes: (f) => {
    const d = ROBLOX_UI.device;
    return f.w >= f.h ? [{ kind: 'area', x: 0, y: 0, w: d.side, h: f.h }, { kind: 'area', x: f.w - d.side, y: 0, w: d.side, h: f.h }]
      : [{ kind: 'area', x: 0, y: 0, w: f.w, h: d.top }, { kind: 'area', x: 0, y: f.h - d.bottom, w: f.w, h: d.bottom }];
  } },
];
/** The safe areas a frame shows (older files: the top bar on device frames unless it was turned off). */
export const zonesOf = (f: FrameBox): string[] => f.zones ?? (f.device && f.topbar !== false ? ['topbar', 'buttons'] : []);

export const DEFAULT_CONSTRAINTS: Constraints = { h: 'left', v: 'top' };
export const constraintsOf = (n: VNode): Constraints => n.constraints ?? DEFAULT_CONSTRAINTS;

/** One axis: where a child [a, a + w] goes when its frame's size goes from F0 to F1. */
export function constrainAxis(c: HConstraint | VConstraint, a: number, w: number, F0: number, F1: number): [number, number] {
  const d = F1 - F0;
  switch (c) {
    case 'right': case 'bottom': return [a + d, w];
    case 'leftRight': case 'topBottom': return [a, w + d];
    case 'center': return [a + d / 2, w];
    case 'scale': { const k = F0 > 1e-9 ? F1 / F0 : 1; return [a * k, w * k]; }
    default: return [a, w];
  }
}

/** Where a frame's child goes (its box in the frame's space) when the frame's size goes from f0 to f1. */
export function constrainBox(c: Constraints, b: Rect, f0: { w: number; h: number }, f1: { w: number; h: number }): Rect {
  const [x, w] = constrainAxis(c.h, b.x, b.w, f0.w, f1.w), [y, h] = constrainAxis(c.v, b.y, b.h, f0.h, f1.h);
  return { x, y, w, h };
}

/**
 * The matrix (in the frame's space) taking a child's old box to its new one. Text isn't stretched: it only moves
 * (its text box, if it has one, gets the new width; see `followFrame`).
 */
export function boxMap(b0: Rect, b1: Rect, stretch: boolean): Mat {
  if (!stretch) return [1, 0, 0, 1, b1.x - b0.x, b1.y - b0.y];
  const sx = b0.w > 1e-9 ? b1.w / b0.w : 1, sy = b0.h > 1e-9 ? b1.h / b0.h : 1;
  return [sx, 0, 0, sy, b1.x - b0.x * sx, b1.y - b0.y * sy];
}

/**
 * A frame is being resized by (sx, sy) (scale.ts's `place`): the box takes the new size, and the children are given
 * their new world matrices by their constraints. `Wnew` is the frame's world matrix after its own transform was
 * updated (no scale in it). Returns each child with the world matrix it should be placed at.
 */
export function followFrame(store: Store, id: string, sx: number, sy: number, Wnew: Mat): [string, Mat][] {
  const n = store.get(id);
  if (!isFrame(n)) return [];
  const f0 = { w: n.frame.w, h: n.frame.h }, f1 = { w: n.frame.w * sx, h: n.frame.h * sy };
  const out: [string, Mat][] = [];
  // With auto layout the layout places the children (scale.ts runs it next); a side you resize stops hugging.
  if (n.layout) {
    for (const c of n.children) out.push([c, multiply(Wnew, multiply(invert(store.worldMatrix(id)), store.worldMatrix(c)))]);
    const lay = { ...n.layout, hugW: Math.abs(sx - 1) > 1e-9 ? false : n.layout.hugW, hugH: Math.abs(sy - 1) > 1e-9 ? false : n.layout.hugH };
    store.update(id, { frame: { ...n.frame, w: f1.w, h: f1.h }, layout: lay } as Partial<VNode>, true);
    return out;
  }
  for (const c of n.children) {
    const child = store.get(c);
    if (!child) continue;
    const L = multiply(invert(store.worldMatrix(id)), store.worldMatrix(c));
    const bm = childBounds(store, c);
    if (!bm) { out.push([c, multiply(Wnew, L)]); continue; }
    // A size squeezed below 1 px is drawn 1 px wide but keeps its real (maybe negative) size, so it comes back.
    const v = child.frameSize, b0 = { ...bm, w: v?.w ?? bm.w, h: v?.h ?? bm.h };
    const t1 = constrainBox(constraintsOf(child), b0, f0, f1);
    const MIN = 1, shown = { ...t1, w: Math.max(MIN, t1.w), h: Math.max(MIN, t1.h) };
    const keep = { w: t1.w < MIN ? t1.w : undefined, h: t1.h < MIN ? t1.h : undefined };
    if (keep.w !== undefined || keep.h !== undefined || v) store.update(c, { frameSize: keep.w !== undefined || keep.h !== undefined ? keep : undefined } as Partial<VNode>, true);
    const b1 = shown;
    const text = child.type === 'text';
    if (text && child.boxWidth && Math.abs(b1.w - bm.w) > 1e-6) store.update(c, { boxWidth: Math.max(child.fontSize, child.boxWidth + (b1.w - bm.w)) } as Partial<VNode>, true);
    out.push([c, multiply(Wnew, multiply(boxMap(bm, b1, !text), L))]);
  }
  store.update(id, { frame: { ...n.frame, w: f1.w, h: f1.h } } as Partial<VNode>, true);
  return out;
}

// ───────────── Roblox placement ─────────────

/** UDim: scale (fraction of the parent) + offset (px). */
export type UDim = [number, number];
export interface RobloxPlace { anchor: [number, number]; pos: [UDim, UDim]; size: [UDim, UDim] }

/** One axis of a child's Roblox placement from its constraint (parent size F, child [a, a + w]). */
function robloxAxis(c: HConstraint | VConstraint, a: number, w: number, F: number): { anchor: number; pos: UDim; size: UDim } {
  switch (c) {
    case 'right': case 'bottom': return { anchor: 1, pos: [1, -(F - (a + w))], size: [0, w] };
    case 'leftRight': case 'topBottom': return { anchor: 0, pos: [0, a], size: [1, w - F] };
    case 'center': return { anchor: 0.5, pos: [0.5, a + w / 2 - F / 2], size: [0, w] };
    case 'scale': return { anchor: 0, pos: [F ? a / F : 0, 0], size: [F ? w / F : 0, 0] };
    default: return { anchor: 0, pos: [0, a], size: [0, w] };
  }
}
/** A frame child's Roblox AnchorPoint, Position and Size (UDim2s), from its constraints and where it is now. */
export function robloxPlacement(store: Store, id: string): RobloxPlace | null {
  const n = store.get(id), p = n?.parent ? store.get(n.parent) : undefined;
  if (!n || !isFrame(p)) return null;
  const bm = childBounds(store, id);
  if (!bm) return null;
  const b = { ...bm, w: n.frameSize?.w ?? bm.w, h: n.frameSize?.h ?? bm.h };
  const c = constraintsOf(n), X = robloxAxis(c.h, b.x, b.w, p.frame.w), Y = robloxAxis(c.v, b.y, b.h, p.frame.h);
  return { anchor: [X.anchor, Y.anchor], pos: [X.pos, Y.pos], size: [X.size, Y.size] };
}
const num = (v: number) => String(Math.round(v * 1000) / 1000);
export const udim2Text = (u: [UDim, UDim]) => `{${num(u[0][0])}, ${num(u[0][1])}}, {${num(u[1][0])}, ${num(u[1][1])}}`;

// ───────────── commands ─────────────

/** Resize a frame to w × h (its children follow their constraints). */
export function resizeFrame(store: Store, id: string, w: number, h: number, scaleNodes: (s: Store, ids: string[], M: Mat) => void) {
  const n = store.get(id);
  if (!isFrame(n) || w <= 0 || h <= 0) return;
  const W = store.worldMatrix(id), S: Mat = [w / n.frame.w, 0, 0, h / n.frame.h, 0, 0];
  scaleNodes(store, [id], multiply(W, multiply(S, invert(W))));
}

/** A new empty frame at a rectangle (world space), white like Figma's, inside `parent`. */
export function newFrame(store: Store, r: Rect, parent: string | null, device?: string): GroupNode {
  const g = createNode({ type: 'group', name: device ? DEVICES.find((d) => d.id === device)?.name.replace(/ \d.*$/, '') ?? 'Frame' : 'Frame' }) as GroupNode;
  g.frame = { w: Math.max(1, r.w), h: Math.max(1, r.h), clip: true, device };
  g.style = { ...g.style, fill: solid('#ffffff'), stroke: { type: 'none' }, strokeWidth: 1 };
  const P = store.worldMatrix(parent);
  const q = invert(P);
  g.transform = { ...g.transform, x: q[0] * r.x + q[2] * r.y + q[4], y: q[1] * r.x + q[3] * r.y + q[5], pivotX: r.w / 2, pivotY: r.h / 2 };
  store.insert(g, parent);
  return g;
}

/** Figma's Frame Selection (Ctrl+Alt+G): the selected objects go into a new frame that fits them. */
export function frameSelection(store: Store): string | null {
  const ids = topLevelSelection(store);
  if (!ids.length) return null;
  const b = selectionBounds(store, ids);
  if (!b) return null;
  const first = store.get(ids[0])!, parent = first.parent;
  const index = store.childrenOf(parent).indexOf(ids[0]);
  const g = newFrame(store, b, parent);
  // A frame round existing art is see-through and doesn't clip, so nothing changes until you say so.
  store.update(g.id, { style: { ...g.style, fill: { type: 'none' } }, frame: { ...g.frame!, clip: false } } as Partial<VNode>, true);
  const sib = store.childrenOf(parent);
  sib.splice(sib.indexOf(g.id), 1); sib.splice(Math.max(0, index), 0, g.id);
  for (const id of ids) store.move(id, g.id);
  store.setSelection([g.id]);
  store.commit('Frame selection');
  return g.id;
}

/** Turn a selected group into a frame (its box fits the children) or a frame back into a plain group. */
export function toggleFrame(store: Store, id: string, quiet = false) {
  const n = store.get(id);
  if (!n || n.type !== 'group') return;
  if (n.frame) { store.update(id, { frame: undefined } as Partial<VNode>, true); if (!quiet) store.commit('Remove frame'); return; }
  const b = selectionBounds(store, n.children);
  if (!b) return;
  // The group's origin moves to the box's top-left, so the box is (0, 0, w, h) in its space.
  const W = store.worldMatrix(id), inv = invert(W);
  const tl = { x: inv[0] * b.x + inv[2] * b.y + inv[4], y: inv[1] * b.x + inv[3] * b.y + inv[5] };
  const worlds = n.children.map((c) => [c, store.worldMatrix(c)] as const);
  store.setWorldMatrix(id, multiply(W, [1, 0, 0, 1, tl.x, tl.y]));
  for (const [c, m] of worlds) store.setWorldMatrix(c, m);
  store.update(id, { frame: { w: b.w, h: b.h, clip: false }, style: { ...n.style, fill: { type: 'none' }, stroke: { type: 'none' } } } as Partial<VNode>, true);
  if (!quiet) store.commit('Make frame');
}
