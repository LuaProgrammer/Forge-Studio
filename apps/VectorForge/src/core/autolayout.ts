// Auto layout (Figma's, for game UI): a group whose children are kept stacked in a row or a column, with a gap
// between them, padding inside the frame and an alignment across. The children follow their Layers order; resizing
// one or adding / removing one re-lays the others out at the next commit. Copy Roblox Lua writes the same layout as a
// Frame with UIListLayout and UIPadding.
import type { Store } from './model/store';
import type { AutoLayout, GroupNode } from './model/types';
import { multiply } from './math/matrix';
import { worldBounds } from './geometry/compute';

export const LAYOUT_DEFAULT: AutoLayout = { dir: 'row', gap: 8, pad: [8, 8, 8, 8], align: 'center' };

/** Lay a group's children out; returns whether anything moved. */
export function applyLayout(s: Store, gid: string): boolean {
  const g = s.get(gid) as GroupNode | undefined;
  if (!g || g.type !== 'group' || !g.layout) return false;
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
    const off = L.align === 'start' ? 0 : L.align === 'end' ? cross - (row ? b.h : b.w) : (cross - (row ? b.h : b.w)) / 2;
    const x = row ? at : ox + L.pad[3] + off, y = row ? oy + L.pad[0] + off : at;
    const dx = x - b.x, dy = y - b.y;
    if (Math.abs(dx) > 1e-6 || Math.abs(dy) > 1e-6) { s.setWorldMatrix(kids[i], multiply([1, 0, 0, 1, dx, dy], s.worldMatrix(kids[i]))); moved = true; }
    at += (row ? b.w : b.h) + L.gap;
  });
  return moved;
}

/** The frame's box (children plus padding), for the overlay and Roblox sizes. */
export function layoutFrame(s: Store, gid: string) {
  const g = s.get(gid) as GroupNode | undefined;
  if (!g?.layout) return null;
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
/** The layout as Roblox Lua: a Frame with UIListLayout + UIPadding, one ImageLabel per child (sized like it). */
export function layoutLua(s: Store, gid: string): string {
  const g = s.get(gid) as GroupNode, L = g.layout!, f = layoutFrame(s, gid)!;
  const align = { start: 'Left', center: 'Center', end: 'Right' }[L.align], valign = { start: 'Top', center: 'Center', end: 'Bottom' }[L.align];
  const kids = g.children.map((c, i) => { const b = worldBounds(s, c)!; return `local ${lua(s.get(c)!.name)}_${i + 1} = Instance.new("ImageLabel")\n${lua(s.get(c)!.name)}_${i + 1}.Name = "${s.get(c)!.name.replace(/"/g, '\\"')}"\n${lua(s.get(c)!.name)}_${i + 1}.Size = UDim2.fromOffset(${Math.round(b.w)}, ${Math.round(b.h)})\n${lua(s.get(c)!.name)}_${i + 1}.BackgroundTransparency = 1\n${lua(s.get(c)!.name)}_${i + 1}.LayoutOrder = ${i + 1}\n${lua(s.get(c)!.name)}_${i + 1}.Parent = frame`; });
  return `-- ${g.name}: auto layout from VectorForge
local frame = Instance.new("Frame")
frame.Name = "${g.name.replace(/"/g, '\\"')}"
frame.Size = UDim2.fromOffset(${Math.round(f.w)}, ${Math.round(f.h)})
frame.BackgroundTransparency = 1

local list = Instance.new("UIListLayout")
list.FillDirection = Enum.FillDirection.${L.dir === 'row' ? 'Horizontal' : 'Vertical'}
list.Padding = UDim.new(0, ${Math.round(L.gap)})
list.SortOrder = Enum.SortOrder.LayoutOrder
list.${L.dir === 'row' ? `VerticalAlignment = Enum.VerticalAlignment.${valign}` : `HorizontalAlignment = Enum.HorizontalAlignment.${align}`}
list.Parent = frame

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
