// Auto layout (Figma's, for game UI). On a frame (`frameLayout`): a stack (row or column), rows that wrap, a grid of
// equal cells, or Windows 10 Start-menu tiles; padding inside the frame, gaps, spreading along the main axis and
// alignment across it; each child Fixed or Fill with limits and a locked aspect, or left out of the layout; the frame
// can hug its contents. On a plain group (older files) a stack sized to the children (`applyLayout`). The children
// follow their Layers order; the layout runs again at every commit. Copy Roblox Lua writes a Frame with UIListLayout
// / UIGridLayout and UIPadding.
import type { Store } from './model/store';
import type { AutoLayout, GroupNode, LayoutItem, VNode } from './model/types';
import { invert, multiply, type Mat, type Rect } from './math/matrix';
import { childBounds, worldBounds } from './geometry/compute';
import { scaleNodes } from './scale';

export const LAYOUT_DEFAULT: AutoLayout = { dir: 'row', gap: 8, pad: [8, 8, 8, 8], align: 'center' };
export const LAYOUT_KINDS: [NonNullable<AutoLayout['kind']>, string, string][] = [
  ['stack', 'Stack', 'A row or a column (Roblox UIListLayout)'],
  ['wrap', 'Wrap', 'Rows that wrap onto the next line when full (UIListLayout with Wraps)'],
  ['grid', 'Grid', 'Equal cells, a set number across (UIGridLayout)'],
  ['tiles', 'Tiles', 'Windows 10 Start-menu tiles: small, medium, wide and large tiles packed on a grid'],
];
/** Tile sizes in grid units (Windows 10: small 1×1, medium 2×2, wide 4×2, large 4×4). */
export const TILE_UNITS: Record<NonNullable<LayoutItem['tile']>, [number, number]> = { small: [1, 1], medium: [2, 2], wide: [4, 2], large: [4, 4] };

/** Lay a group's children out (a frame's by `frameLayout`); returns whether anything moved. */
export function applyLayout(s: Store, gid: string): boolean {
  const g = s.get(gid) as GroupNode | undefined;
  if (!g || g.type !== 'group' || !g.layout) return false;
  if (g.frame) return frameLayout(s, gid);
  const L = g.layout;
  const items = g.children.filter((c) => s.get(c)?.visible !== false).map((c) => ({ c, b: worldBounds(s, c) })).filter((p): p is { c: string; b: NonNullable<typeof p.b> } => !!p.b);
  if (!items.length) return false;
  const kids = items.map((p) => p.c), boxes = items.map((p) => p.b);
  // The frame stays where it is: its top-left is the children's top-left less the padding.
  const ox = Math.min(...boxes.map((b) => b.x)) - L.pad[3], oy = Math.min(...boxes.map((b) => b.y)) - L.pad[0];
  const row = L.dir === 'row';
  const cross = Math.max(...boxes.map((b) => (row ? b.h : b.w)));
  let at = row ? ox + L.pad[3] : oy + L.pad[0], moved = false;
  boxes.forEach((b, i) => {
    const off = L.align === 'start' || L.align === 'stretch' ? 0 : L.align === 'end' ? cross - (row ? b.h : b.w) : (cross - (row ? b.h : b.w)) / 2;
    const x = row ? at : ox + L.pad[3] + off, y = row ? oy + L.pad[0] + off : at;
    const dx = x - b.x, dy = y - b.y;
    if (Math.abs(dx) > 1e-6 || Math.abs(dy) > 1e-6) { s.setWorldMatrix(kids[i], multiply([1, 0, 0, 1, dx, dy], s.worldMatrix(kids[i]))); moved = true; }
    at += (row ? b.w : b.h) + L.gap;
  });
  return moved;
}

const clampTo = (v: number, lo?: number, hi?: number) => Math.min(hi ?? Infinity, Math.max(lo ?? 0, v));

/**
 * A frame's auto layout: every child (in Layers order, unless it's out of the layout) gets a box in the frame's
 * space, and is moved and sized to it (text only moves; a text box takes the new width). The frame takes its hugged
 * size. Returns whether anything changed.
 */
export function frameLayout(s: Store, id: string): boolean {
  const g = s.get(id) as GroupNode | undefined;
  if (!g || g.type !== 'group' || !g.layout || !g.frame) return false;
  const L = g.layout, F = g.frame, kind = L.kind ?? 'stack';
  const [pt, pr, pb, pl] = L.pad, gap = L.gap, gapX = L.gapCross ?? L.gap;
  const items = g.children.map((c) => s.get(c)).filter((n): n is VNode => !!n && n.visible !== false && !n.layoutItem?.absolute)
    .map((n) => ({ n, b: childBounds(s, n.id) })).filter((p): p is { n: VNode; b: Rect } => !!p.b);
  if (!items.length) return false;
  let fw = F.w, fh = F.h;
  const out: Rect[] = [];
  const row = L.dir === 'row';
  if (kind === 'stack' || kind === 'wrap') {
    // Main axis = along the row / column; cross = across it.
    const mainOf = (r: { w: number; h: number }) => (row ? r.w : r.h), crossOf = (r: { w: number; h: number }) => (row ? r.h : r.w);
    const hugMain = row ? L.hugW : L.hugH, hugCross = row ? L.hugH : L.hugW;
    const avMain = (row ? fw - pl - pr : fh - pt - pb), avCross = (row ? fh - pt - pb : fw - pl - pr);
    const it = (n: VNode) => n.layoutItem ?? {};
    const fillMain = (n: VNode) => !hugMain && (row ? it(n).w : it(n).h) === 'fill';
    const fillCross = (n: VNode) => (row ? it(n).h : it(n).w) === 'fill' || L.align === 'stretch';
    const lim = (n: VNode, w: number, h: number) => {
      const o = it(n);
      let W = clampTo(w, o.minW, o.maxW), H = clampTo(h, o.minH, o.maxH);
      // A locked aspect: the side that Fill (or nothing) sets leads, the other follows.
      if (o.aspect && o.aspect > 0) { if (o.h === 'fill' && o.w !== 'fill') W = H * o.aspect; else H = W / o.aspect; }
      return { w: Math.max(0, W), h: Math.max(0, H) };
    };
    // Lines: one for a stack; a wrap breaks when the next one wouldn't fit.
    const lines: (typeof items)[] = [];
    let cur: typeof items = [], used = 0;
    for (const p of items) {
      const m = fillMain(p.n) ? (row ? it(p.n).minW : it(p.n).minH) ?? 0 : mainOf(p.b);
      if (kind === 'wrap' && !hugMain && cur.length && used + gap + m > avMain + 1e-6) { lines.push(cur); cur = []; used = 0; }
      used += (cur.length ? gap : 0) + m; cur.push(p);
    }
    if (cur.length) lines.push(cur);
    // Sizes per line.
    const sized = lines.map((ln) => {
      const fixed = ln.reduce((a, p) => a + (fillMain(p.n) ? 0 : mainOf(p.b)), 0) + gap * (ln.length - 1);
      const grow = ln.reduce((a, p) => a + (fillMain(p.n) ? Math.max(0, it(p.n).grow ?? 1) : 0), 0);
      const left = Math.max(0, avMain - fixed);
      const lineCross0 = Math.max(...ln.map((p) => (fillCross(p.n) ? 0 : crossOf(p.b))));
      return ln.map((p) => {
        const mn = fillMain(p.n) ? (grow > 0 ? (left * Math.max(0, it(p.n).grow ?? 1)) / grow : 0) : mainOf(p.b);
        const cr = fillCross(p.n) ? (kind === 'stack' && !hugCross ? avCross : lineCross0 || crossOf(p.b)) : crossOf(p.b);
        return lim(p.n, row ? mn : cr, row ? cr : mn);
      });
    });
    const lineCross = sized.map((ln) => Math.max(...ln.map((r) => crossOf(r))));
    const totalCross = lineCross.reduce((a, c) => a + c, 0) + gapX * (lines.length - 1);
    const contentMain = Math.max(...sized.map((ln) => ln.reduce((a, r) => a + mainOf(r), 0) + gap * (ln.length - 1)));
    // Hugging: the frame fits its contents.
    if (hugMain) { if (row) fw = contentMain + pl + pr; else fh = contentMain + pt + pb; }
    if (hugCross) { if (row) fh = totalCross + pt + pb; else fw = totalCross + pl + pr; }
    const M0 = row ? pl : pt, C0 = row ? pt : pl, MA = row ? fw - pl - pr : fh - pt - pb, CA = row ? fh - pt - pb : fw - pl - pr;
    // Lines stacked across; a single stack line takes the whole cross room for its alignment.
    let c = C0;
    sized.forEach((ln, li) => {
      const lc = kind === 'stack' ? CA : lineCross[li];
      const content = ln.reduce((a, r) => a + mainOf(r), 0), n = ln.length;
      const free = MA - content - gap * (n - 1);
      const j = L.justify ?? 'start';
      let m = M0 + (j === 'center' ? free / 2 : j === 'end' ? free : 0);
      const step = j === 'between' && n > 1 ? gap + Math.max(0, free) / (n - 1) : gap;
      if (j === 'between' && n === 1) m = M0;
      for (const r of ln) {
        const off = L.align === 'end' ? lc - crossOf(r) : L.align === 'center' ? (lc - crossOf(r)) / 2 : 0;
        out.push(row ? { x: m, y: c + off, w: r.w, h: r.h } : { x: c + off, y: m, w: r.w, h: r.h });
        m += mainOf(r) + step;
      }
      c += lc + gapX;
    });
  } else if (kind === 'grid') {
    const cols = Math.max(1, Math.round(L.cols ?? 3));
    const cw = L.hugW ? Math.max(...items.map((p) => p.b.w)) : Math.max(1, (fw - pl - pr - gap * (cols - 1)) / cols);
    const ch = L.cellH && L.cellH > 0 ? L.cellH : cw;
    const rows = Math.ceil(items.length / cols);
    items.forEach((_, i) => {
      // Row by row; a column layout fills down the columns.
      const r = row ? Math.floor(i / cols) : i % rows, k = row ? i % cols : Math.floor(i / rows);
      out.push({ x: pl + k * (cw + gap), y: pt + r * (ch + gapX), w: cw, h: ch });
    });
    if (L.hugW) fw = pl + pr + cols * cw + gap * (cols - 1);
    if (L.hugH ?? true) fh = pt + pb + rows * ch + gapX * (rows - 1);
  } else {
    // Tiles: first-fit packing on a grid `cols` units wide, row by row.
    const cols = Math.max(1, Math.round(L.cols ?? 6));
    const u = Math.max(1, (fw - pl - pr - gap * (cols - 1)) / cols);
    const used: boolean[][] = [];
    const free = (x: number, y: number, w: number, h: number) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (used[j]?.[i]) return false; return true; };
    let rowsUsed = 0;
    for (const p of items) {
      const [w0, h0] = TILE_UNITS[p.n.layoutItem?.tile ?? 'medium'], w = Math.min(cols, w0), h = h0;
      let at: [number, number] | null = null;
      for (let y = 0; !at && y < 4000; y++) for (let x = 0; x + w <= cols; x++) if (free(x, y, w, h)) { at = [x, y]; break; }
      const [x, y] = at!;
      for (let j = y; j < y + h; j++) { used[j] ??= []; for (let i = x; i < x + w; i++) used[j][i] = true; }
      rowsUsed = Math.max(rowsUsed, y + h);
      out.push({ x: pl + x * (u + gap), y: pt + y * (u + gapX), w: w * u + (w - 1) * gap, h: h * u + (h - 1) * gapX });
    }
    if (L.hugH ?? true) fh = pt + pb + rowsUsed * u + Math.max(0, rowsUsed - 1) * gapX;
  }
  // Place each child: old box → new box in the frame's space.
  let moved = false;
  if (Math.abs(fw - F.w) > 1e-6 || Math.abs(fh - F.h) > 1e-6) { s.update(id, { frame: { ...F, w: Math.max(1, fw), h: Math.max(1, fh) } } as Partial<VNode>, true); moved = true; }
  const W = s.worldMatrix(id);
  items.forEach((p, i) => {
    const b0 = p.b, b1 = out[i];
    if (!b1 || (Math.abs(b0.x - b1.x) < 1e-6 && Math.abs(b0.y - b1.y) < 1e-6 && Math.abs(b0.w - b1.w) < 1e-6 && Math.abs(b0.h - b1.h) < 1e-6)) return;
    moved = true;
    const text = p.n.type === 'text';
    if (p.n.type === 'text' && p.n.boxWidth && Math.abs(b1.w - b0.w) > 1e-6) s.update(p.n.id, { boxWidth: Math.max(p.n.fontSize, b1.w) } as Partial<VNode>, true);
    const sx = text || b0.w < 1e-9 ? 1 : b1.w / b0.w, sy = text || b0.h < 1e-9 ? 1 : b1.h / b0.h;
    const B: Mat = [sx, 0, 0, sy, b1.x - b0.x * sx, b1.y - b0.y * sy];
    // In world space: W · B · W⁻¹ applied to the child.
    scaleNodes(s, [p.n.id], multiply(W, multiply(B, invert(W))), { stroke: false, corners: false });
  });
  return moved;
}

/** The frame's box (children plus padding), for the overlay and Roblox sizes. */
export function layoutFrame(s: Store, gid: string) {
  const g = s.get(gid) as GroupNode | undefined;
  if (!g?.layout) return null;
  if (g.frame) return worldBounds(s, gid);
  const bs = g.children.map((c) => worldBounds(s, c)).filter((b): b is NonNullable<typeof b> => !!b);
  if (!bs.length) return null;
  const x0 = Math.min(...bs.map((b) => b.x)), y0 = Math.min(...bs.map((b) => b.y)), x1 = Math.max(...bs.map((b) => b.x + b.w)), y1 = Math.max(...bs.map((b) => b.y + b.h));
  const p = g.layout.pad;
  return { x: x0 - p[3], y: y0 - p[0], w: x1 - x0 + p[1] + p[3], h: y1 - y0 + p[0] + p[2] };
}

/** Keep every auto-layout group laid out (at each commit, before the state is taken). */
export function installAutoLayout(s: Store) {
  s.beforeCommit.push(() => {
    // Innermost first, so a nested layout's size is settled before its parent lays it out.
    const groups = Object.values(s.doc.nodes).filter((n): n is GroupNode => n.type === 'group' && !!n.layout);
    const depth = (id: string) => { let d = 0, p = s.get(id)?.parent; while (p) { d++; p = s.get(p)?.parent; } return d; };
    groups.sort((a, b) => depth(b.id) - depth(a.id));
    for (const g of groups) applyLayout(s, g.id);
  });
}

const lua = (s: string) => s.replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1') || 'Item';
/** The layout as Roblox Lua: a Frame with its layout objects (UIListLayout, wrapping and spreading; UIGridLayout;
 *  tiles as fixed places) and UIPadding, and one ImageLabel per child (sized like it). */
export function layoutLua(s: Store, gid: string): string {
  const g = s.get(gid) as GroupNode, L = g.layout!, f = layoutFrame(s, gid)!, kind = g.frame ? L.kind ?? 'stack' : 'stack';
  const q = (t: string) => t.replace(/"/g, '\\"');
  const align = { start: 'Left', center: 'Center', end: 'Right', stretch: 'Left' }[L.align], valign = { start: 'Top', center: 'Center', end: 'Bottom', stretch: 'Top' }[L.align];
  const flex = { start: 'None', center: 'None', end: 'None', between: 'SpaceBetween' }[L.justify ?? 'start'];
  const just = { start: L.dir === 'row' ? 'Left' : 'Top', center: 'Center', end: L.dir === 'row' ? 'Right' : 'Bottom', between: L.dir === 'row' ? 'Left' : 'Top' }[L.justify ?? 'start'];
  const kids = g.children.filter((c) => s.get(c)?.visible !== false).map((c, i) => {
    const n = s.get(c)!, b = g.frame ? childBounds(s, c)! : worldBounds(s, c)!, v = `${lua(n.name)}_${i + 1}`;
    // (UIPadding moves the children too, so fixed places are counted from inside it.)
    const placed = kind === 'tiles' || n.layoutItem?.absolute ? `\n${v}.Position = UDim2.fromOffset(${Math.round(b.x - L.pad[3])}, ${Math.round(b.y - L.pad[0])})` : '';
    const fill = n.layoutItem && (n.layoutItem.w === 'fill' || n.layoutItem.h === 'fill') && kind !== 'grid' && kind !== 'tiles' ? `\nlocal ${v}_flex = Instance.new("UIFlexItem")\n${v}_flex.FlexMode = Enum.UIFlexMode.${n.layoutItem.grow && n.layoutItem.grow !== 1 ? 'Custom' : 'Fill'}${n.layoutItem.grow && n.layoutItem.grow !== 1 ? `\n${v}_flex.GrowRatio = ${n.layoutItem.grow}` : ''}\n${v}_flex.Parent = ${v}` : '';
    const aspect = n.layoutItem?.aspect ? `\nlocal ${v}_ar = Instance.new("UIAspectRatioConstraint")\n${v}_ar.AspectRatio = ${Math.round(n.layoutItem.aspect * 1000) / 1000}\n${v}_ar.Parent = ${v}` : '';
    return `local ${v} = Instance.new("ImageLabel")\n${v}.Name = "${q(n.name)}"\n${v}.Size = UDim2.fromOffset(${Math.round(b.w)}, ${Math.round(b.h)})${placed}\n${v}.BackgroundTransparency = 1\n${v}.LayoutOrder = ${i + 1}\n${v}.Parent = frame${fill}${aspect}`;
  });
  let layoutObj = '';
  if (kind === 'grid') {
    const first = g.children.map((c) => childBounds(s, c)).find((b) => b);
    layoutObj = `local grid = Instance.new("UIGridLayout")
grid.CellSize = UDim2.fromOffset(${Math.round(first?.w ?? 100)}, ${Math.round(first?.h ?? 100)})
grid.CellPadding = UDim2.fromOffset(${Math.round(L.gap)}, ${Math.round(L.gapCross ?? L.gap)})
grid.FillDirection = Enum.FillDirection.${L.dir === 'row' ? 'Horizontal' : 'Vertical'}
grid.SortOrder = Enum.SortOrder.LayoutOrder
grid.Parent = frame`;
  } else if (kind !== 'tiles') {
    layoutObj = `local list = Instance.new("UIListLayout")
list.FillDirection = Enum.FillDirection.${L.dir === 'row' ? 'Horizontal' : 'Vertical'}
list.Padding = UDim.new(0, ${Math.round(L.gap)})
list.SortOrder = Enum.SortOrder.LayoutOrder
list.${L.dir === 'row' ? `VerticalAlignment = Enum.VerticalAlignment.${valign}` : `HorizontalAlignment = Enum.HorizontalAlignment.${align}`}
list.${L.dir === 'row' ? `HorizontalAlignment = Enum.HorizontalAlignment.${just}` : `VerticalAlignment = Enum.VerticalAlignment.${just}`}${flex !== 'None' ? `\nlist.${L.dir === 'row' ? 'HorizontalFlex' : 'VerticalFlex'} = Enum.UIFlexAlignment.${flex}` : ''}${kind === 'wrap' ? '\nlist.Wraps = true' : ''}${L.align === 'stretch' ? '\nlist.ItemLineAlignment = Enum.ItemLineAlignment.Stretch' : ''}
list.Parent = frame`;
  }
  return `-- ${g.name}: ${kind === 'tiles' ? 'tiles (fixed places)' : 'auto layout'} from VectorForge
local frame = Instance.new("Frame")
frame.Name = "${q(g.name)}"
frame.Size = UDim2.fromOffset(${Math.round(f.w)}, ${Math.round(f.h)})${g.frame?.clip ? '\nframe.ClipsDescendants = true' : ''}
frame.BackgroundTransparency = 1
${layoutObj ? `\n${layoutObj}\n` : ''}
local pad = Instance.new("UIPadding")
pad.PaddingTop = UDim.new(0, ${Math.round(L.pad[0])})
pad.PaddingRight = UDim.new(0, ${Math.round(L.pad[1])})
pad.PaddingBottom = UDim.new(0, ${Math.round(L.pad[2])})
pad.PaddingLeft = UDim.new(0, ${Math.round(L.pad[3])})
pad.Parent = frame

${kids.join('\n\n')}

return frame
`;
}
