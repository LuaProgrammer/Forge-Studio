// Extensions › Roblox › Icon Boxes…: get artwork ready for Roblox in one go (it also does what the Inkscape
// "Object Wrapper & Whiten" extension does). Each selected object (or the whole selection as one) is grouped with a
// size box behind it. By default each box fits its object: its current size plus a padding (0) on every side, so the
// artwork keeps its size; or every box gets one fixed size, the artwork centered and, if asked, scaled to fit. The
// artwork can keep its colors, go white where it has only a fill or only a stroke (the Inkscape rule), go all white
// (to tint in Roblox with ImageColor3) or grayscale. The box is red at 0 % opacity by default (an invisible size
// box), its color, opacity and corners are yours. Several icons go on a grid (4 across), or stay where they are.
//
// Shown live on the canvas; Apply keeps it (one undo step), Cancel puts everything back.
import type { Editor } from '../core/editor';
import { byPaintOrder, topLevelSelection, centerNewPivots } from '@forge/drawing/commands';
import { selectionBounds } from '@forge/drawing/geometry/compute';
import { createNode, uid } from '@forge/drawing/model/factory';
import type { GroupNode, Style, TextNode, VNode } from '@forge/drawing/model/types';
import { invert, matrixToTransform, multiply, type Mat } from '@forge/drawing/math/matrix';
import { hexToRgb, rgbToHex } from '@forge/drawing/renderer/paint';
import { mapPaint } from './recolor';
import { modal } from './dialogs';
import { selectField } from './fields';
import { NumberBox } from '@forge/controls/numbox';
import { ColorInput } from './components/colorinput';
import { colorHost } from './components/painthost';
import { h, toast } from './dom';

/** keep; gray; white; single = white only where a shape has just a fill or just a stroke (the Inkscape Object
 *  Wrapper & Whiten rule: shapes with both, or neither, are left alone). */
export type IconColor = 'keep' | 'gray' | 'white' | 'single';
export interface IconBoxSettings {
  /** One box per selected object, or the whole selection in one box. */
  each: boolean;
  /** Each box fits its own object (its current size plus the padding on every side); the artwork isn't scaled. */
  fit: boolean;
  /** With a fixed box size: scale the artwork to fit inside it (else it keeps its size, centered). */
  scale: boolean;
  w: number; h: number; pad: number; radius: number;
  box: string; boxAlpha: number;
  color: IconColor;
  /** Lay the icons out on a grid (else each stays where its object was, the box centered on it). */
  grid: boolean;
  cols: number; gap: number;
}
export const ICON_BOX_DEFAULT: IconBoxSettings = { each: true, fit: true, scale: false, w: 128, h: 128, pad: 0, radius: 0, box: '#ff0000', boxAlpha: 0, color: 'keep', grid: true, cols: 4, gap: 16 };
const saved: IconBoxSettings = { ...ICON_BOX_DEFAULT };

/** A color made gray (its luminance) or white; alpha is kept by the paint. */
export function iconColor(hex: string, mode: IconColor): string {
  if (mode === 'keep') return hex;
  if (mode === 'white' || mode === 'single') return '#ffffff';
  const [r, g, b] = hexToRgb(hex), y = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
  return rgbToHex(y, y, y);
}

/** Pictures turned gray or white (alpha kept), made once per dialog. */
async function treatImage(url: string, mode: IconColor): Promise<string> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, c.width, c.height), p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    const y = mode === 'white' ? 255 : Math.round(0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2]);
    p[i] = p[i + 1] = p[i + 2] = y;
  }
  ctx.putImageData(d, 0, 0);
  return c.toDataURL('image/png');
}

/** Build the icons (not committed). Returns the new groups' ids. */
export function buildIconBoxes(ed: Editor, ids: string[], st: IconBoxSettings, images: Map<string, string> = new Map()): string[] {
  const s = ed.store;
  ids = byPaintOrder(s, ids).filter((id) => s.get(id));
  if (!ids.length) return [];
  const all = selectionBounds(s, ids);
  if (!all) return [];
  const sets = st.each ? ids.map((id) => [id]) : [ids];
  const first = s.get(ids[ids.length - 1])!, parent = first.parent;
  let index = s.childrenOf(parent).indexOf(first.id) + 1;
  const out: string[] = [];
  const cols = Math.max(1, Math.round(st.cols)), pad = Math.max(0, st.pad);
  // Every icon's artwork box and its own box size, measured before anything changes.
  const plan = sets.map((set) => {
    const b = selectionBounds(s, set);
    if (!b) return null;
    const bw = st.fit ? b.w + pad * 2 : st.w, bh = st.fit ? b.h + pad * 2 : st.h;
    const k = !st.fit && st.scale ? Math.min(Math.max(1, st.w - pad * 2) / Math.max(b.w, 1e-6), Math.max(1, st.h - pad * 2) / Math.max(b.h, 1e-6)) : 1;
    return { set, b, bw, bh, k };
  });
  // Grid cells as big as the biggest box (boxes of different sizes sit centered in theirs).
  const cellW = Math.max(0, ...plan.map((p) => p?.bw ?? 0)), cellH = Math.max(0, ...plan.map((p) => p?.bh ?? 0));
  plan.forEach((p, i) => {
    if (!p) return;
    const { set, b, bw, bh, k } = p;
    let x: number, y: number;
    if (st.grid && sets.length > 1) {
      const col = i % cols, row = Math.floor(i / cols);
      x = all.x + col * (cellW + st.gap) + (cellW - bw) / 2;
      y = all.y + row * (cellH + st.gap) + (cellH - bh) / 2;
    } else { x = b.x + b.w / 2 - bw / 2; y = b.y + b.h / 2 - bh / 2; }
    // Colors first (the leaves under the set).
    if (st.color !== 'keep') {
      const walk = (id: string) => {
        const n = s.get(id) as VNode | undefined;
        if (!n) return;
        if (n.type === 'group' || n.type === 'layer' || n.type === 'boolean' || n.type === 'radial') n.children.forEach(walk);
        if (n.type === 'image') { if (st.color !== 'single') { const a = images.get(`${n.asset}|${st.color}`); if (a) s.update(id, { asset: a } as Partial<VNode>, true); } return; }
        if (n.type === 'group' || n.type === 'layer') return;
        const f = (c: string) => iconColor(c, st.color);
        let style: Style;
        if (st.color === 'single') {
          // Only a fill, or only a stroke: that one goes white. Both or neither: left alone.
          const hasF = n.style.fill.type !== 'none', hasS = n.style.stroke.type !== 'none' && n.style.strokeWidth > 0;
          if (hasF === hasS) return;
          style = hasF ? { ...n.style, fill: mapPaint(n.style.fill, f) } : { ...n.style, stroke: mapPaint(n.style.stroke, f) };
        } else style = { ...n.style, fill: mapPaint(n.style.fill, f), stroke: mapPaint(n.style.stroke, f) };
        const patch: Partial<VNode> = { style };
        if (n.type === 'text' && n.runs?.length && (st.color !== 'single' || n.style.fill.type !== 'none')) (patch as Partial<TextNode>).runs = n.runs.map((r) => (r.color ? { ...r, color: f(r.color) } : r));
        s.update(id, patch, true);
      };
      set.forEach(walk);
    }
    const name = set.length === 1 ? s.get(set[0])!.name : 'Icon';
    const icon = createNode({ type: 'group', name: `Icon: ${name}` }) as GroupNode;
    s.insert(icon, parent, index++);
    // The icon group sits in the original parent; work in that parent's space.
    const P = s.parentWorld(icon.id), Pi = invert(P);
    // The size box (kept even when see-through: it gives the icon its size for export).
    const box = createNode({ type: 'rect', name: 'Size Box', w: bw, h: bh, radius: [st.radius, st.radius, st.radius, st.radius] });
    box.style = { ...box.style, fill: { type: 'solid', color: st.box, alpha: st.boxAlpha }, stroke: { type: 'none' }, strokeWidth: 0 };
    s.insert(box, icon.id, 0);
    s.update(box.id, { transform: matrixToTransform(multiply(Pi, [1, 0, 0, 1, x, y]), bw / 2, bh / 2) }, true);
    // The artwork in its own group, centered on the box (scaled only when asked).
    const art = createNode({ type: 'group', name: 'Art' }) as GroupNode;
    s.insert(art, icon.id, 1);
    for (const id of set) s.move(id, art.id);
    const M: Mat = [k, 0, 0, k, x + bw / 2 - (b.x + b.w / 2) * k, y + bh / 2 - (b.y + b.h / 2) * k];
    // `M` acts in page space; the art group's own transform is that, seen from its parent (the icon group, whose
    // own transform is the identity in the original parent's space).
    s.update(art.id, { transform: matrixToTransform(multiply(Pi, multiply(M, P))) }, true);
    out.push(icon.id);
  });
  s.emit('structure'); s.emit('change');
  return out;
}

export function iconBoxesDialog(ed: Editor, then?: (ids: string[]) => void) {
  const s = ed.store, st = saved;
  const ids = topLevelSelection(s).filter((id) => !s.isLocked(id));
  if (!ids.length) { toast('Select the artwork to put in icon boxes'); return; }
  let kept = false, live = true;
  // Gray and white copies of the pictures used, made in the background.
  const images = new Map<string, string>();
  const assets = new Set<string>();
  const walk = (id: string) => { const n = s.get(id); if (!n) return; if ('children' in n) n.children.forEach(walk); if (n.type === 'image') assets.add(n.asset); };
  ids.forEach(walk);
  const prepare = async () => {
    for (const a of assets) for (const m of ['gray', 'white'] as const) {
      const url = s.doc.assets[a];
      if (!url) continue;
      try { const id = uid('img'); s.doc.assets[id] = await treatImage(url, m); images.set(`${a}|${m}`, id); } catch { /* left as is */ }
    }
    if (live) apply();
  };

  const apply = () => {
    s.revert();
    const out = buildIconBoxes(ed, ids, st, images);
    s.setSelection(out);
    ed.requestRender();
    const sizes = out.map((id) => { const b = s.get(id) as GroupNode; const r = s.get(b.children[0]) as unknown as { w: number; h: number }; return `${+r.w.toFixed(1)} × ${+r.h.toFixed(1)}`; });
    const one = sizes.every((x) => x === sizes[0]);
    info.textContent = `${out.length} icon${out.length === 1 ? '' : 's'} · ${one ? `${sizes[0] ?? '–'} px` : 'sizes fit each object'}${out.length > 1 && st.grid ? ` · ${Math.min(out.length, Math.max(1, st.cols))} across` : ''}`;
  };
  const changed = () => { if (live) apply(); };
  const num = (label: string, get: () => number, set: (v: number) => void, o: { min?: number; max?: number; suffix?: string; step?: number; title?: string; integer?: boolean } = {}) =>
    new NumberBox({ integer: o.integer, label, title: o.title ?? label, get, set: (v, f) => { set(Math.max(o.min ?? -Infinity, Math.min(o.max ?? Infinity, v))); if (f || live) changed(); }, min: o.min, max: o.max, suffix: o.suffix, step: o.step ?? 1, prop: null }).el;
  const info = h('div', { class: 'hint' });
  const boxColor = new ColorInput({ host: colorHost('Box color', () => ({ color: st.box, alpha: st.boxAlpha }), (c, a) => { st.box = c; st.boxAlpha = a; changed(); }, { ed }) });
  const check = (label: string, get: () => boolean, set: (v: boolean) => void) => { const i = h('input', { type: 'checkbox' }); i.checked = get(); i.onchange = () => set(i.checked); return h('label', { class: 'check' }, i, h('span', {}, label)); };
  // Fixed size rows: only used when boxes don't fit their objects.
  const sizeRow = h('div', { class: 'row' }, num('W', () => st.w, (v) => { st.w = v; }, { min: 1, suffix: 'px', title: 'Box width' }), num('H', () => st.h, (v) => { st.h = v; }, { min: 1, suffix: 'px', title: 'Box height' }));
  const scaleRow = check('Scale the artwork to fit the box', () => st.scale, (v) => { st.scale = v; changed(); });
  const gridRow = h('div', { class: 'row' }, num('Across', () => st.cols, (v) => { st.cols = Math.round(v); }, { min: 1, max: 64, integer: true, title: 'Icons per row' }), num('Gap', () => st.gap, (v) => { st.gap = v; }, { min: 0, suffix: 'px', title: 'Space between icons' }));
  const sync = () => { sizeRow.hidden = st.fit; scaleRow.hidden = st.fit; gridRow.hidden = !st.grid; };
  const body = h('div', { class: 'ib form' },
    h('div', { class: 'plabel' }, 'Box'),
    check('Fit each box to its object (its current size + padding)', () => st.fit, (v) => { st.fit = v; sync(); changed(); }),
    sizeRow, scaleRow,
    h('div', { class: 'row' }, num('Padding', () => st.pad, (v) => { st.pad = v; }, { min: 0, suffix: 'px', title: 'Space between the artwork and the box edge, on every side' }), num('Radius', () => st.radius, (v) => { st.radius = v; }, { min: 0, suffix: 'px', title: 'Corner radius' })),
    h('div', { class: 'row' }, h('span', { class: 'ib-lab' }, 'Color'), boxColor.el),
    h('div', { class: 'plabel' }, 'Artwork'),
    selectField('Colors', [['keep', 'Keep its colors'], ['single', 'White (only a fill or only a stroke)'], ['white', 'All white'], ['gray', 'Grayscale']], () => st.color, (v) => { st.color = v; changed(); }).el,
    selectField('Boxes', [['each', 'One per object'], ['one', 'All in one box']], () => (st.each ? 'each' : 'one'), (v) => { st.each = v === 'each'; changed(); }).el,
    h('div', { class: 'plabel' }, 'Place'),
    check('Arrange the icons on a grid (else each stays where it is)', () => st.grid, (v) => { st.grid = v; sync(); changed(); }),
    gridRow,
    info,
    h('div', { class: 'row' },
      check('Live preview', () => live, (v) => { live = v; if (v) apply(); else { s.revert(); ed.requestRender(); } }),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: () => { Object.assign(st, ICON_BOX_DEFAULT); close(); iconBoxesDialog(ed, then); } }, 'Defaults'),
      h('button', { class: 'btn', onclick: () => close() }, 'Cancel'),
      h('button', { class: 'btn', title: 'Apply, then pack the icons into a sprite sheet', onclick: () => { done(); then?.(s.selection.slice()); } }, 'Apply + Sprite Sheet…'),
      h('button', { class: 'btn primary', onclick: () => done() }, 'Apply')));
  const done = () => { apply(); kept = true; centerNewPivots(s, s.newSinceCommit()); s.commit('Icon boxes'); close(); };
  const close = modal(`Icon Boxes (Roblox) — ${ids.length} object${ids.length > 1 ? 's' : ''}`, body, { onClose: () => { if (!kept) { s.revert(); s.setSelection(ids); ed.requestRender(); } }, preview: { pause: () => { s.revert(); ed.requestRender(); }, resume: () => { if (live) apply(); } } });
  sync();
  apply();
  if (assets.size) void prepare();
}
