// Hover cards for the tools panel (SurfacePaint): what each tool does and how to use it. The card stays open while
// the mouse is on the button or on the card, so it can be read at leisure.
import type { ToolId } from '../core/editor';
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import { onTop, tipHtml } from './tooltip';

interface Info { what: string; how: string[]; tip?: string }
export const TOOL_INFO: Record<ToolId, Info> = {
  select: { what: 'Selects, moves and transforms whole objects.', how: ['Click to select, Shift+click to add, drag on empty canvas for a box.', 'Drag the arrows to scale (Ctrl keeps proportions, Shift from the center).', 'Click the selection again for rotate and skew arrows; drag the center mark to move the rotation center.', 'Alt+click picks an item inside a group (again: what is underneath); double-click enters a group.'], tip: 'Arranging and sizing everything.' },
  direct: { what: 'Edits the nodes (anchor points) and handles of paths and shapes.', how: ['Click or box-select nodes; drag nodes or handles.', 'Double-click a segment to add a node; Del removes nodes.', 'Shift+C cusp, Shift+S smooth, Shift+J join, Shift+B break.'], tip: 'Reshaping outlines precisely.' },
  lasso: { what: 'Selects nodes by drawing a free-form loop around them.', how: ['Drag a loop around the nodes you want.', 'Shift adds to the selection.'] },
  pen: { what: 'Draws paths node by node with straight and curved segments.', how: ['Click for corners, drag for curves.', 'Click the first node to close; Enter or Esc to finish.', 'Shift or Ctrl snaps the angle to 15°.'], tip: 'Clean, exact outlines.' },
  curvature: { what: 'Draws smooth curves through the points you click.', how: ['Click points; the curve flows through them.', 'Alt+click (or double-click) for a corner.', 'Enter or Esc to finish.'], tip: 'Organic shapes without handle fiddling.' },
  pencil: { what: 'Draws freehand and turns your stroke into a smooth path.', how: ['Drag to draw; ending near the start closes the shape.', 'Smoothness is in the control bar.'] },
  line: { what: 'Draws straight line segments.', how: ['Drag from start to end.', 'Shift snaps the angle to 45°, Alt draws from the center.'] },
  arc: { what: 'Draws arcs (quarter-ellipse curves).', how: ['Drag the arc\'s box.', 'Closed and Concave are in the control bar.'] },
  spiral: { what: 'Draws spirals that stay editable.', how: ['Drag from the center outward.', 'Drag the outer handle to roll or unroll it (Shift: turn and scale).', 'Drag the inner handle for the inner radius (Alt: divergence).', 'Turns, divergence and inner radius are in the control bar.'] },
  rect: { what: 'Draws rectangles with live, per-corner rounding.', how: ['Drag a box; Ctrl makes a square, Shift draws from the center.', 'Click without dragging for an exact size.', 'Drag the circles in the corners to round them.'] },
  roundrect: { what: 'Draws rectangles that start rounded.', how: ['Drag a box; the radius is in the control bar.'] },
  ellipse: { what: 'Draws ellipses and circles.', how: ['Drag a box; Ctrl makes a circle, Shift draws from the center.', 'Click for an exact size.'] },
  polygon: { what: 'Draws live polygons.', how: ['Drag from the center; ↑/↓ while dragging changes the sides.', 'Sides and corners stay editable in Properties.'] },
  star: { what: 'Draws live stars.', how: ['Drag from the center; ↑/↓ while dragging changes the points.', 'Inner radius and corners stay editable.'] },
  shapes: { what: 'Draws live basic shapes: triangle, trapezoid, parallelogram, arrow, cross, heart, ring, crescent, gear, speech bubble and cloud.', how: ['Pick the shape in the control bar, then drag a box; Ctrl: equal sides, Shift: from the center.', 'Its settings (arrow head, teeth, tail, corners…) stay editable in the control bar and Properties.'], tip: 'Resizing rebuilds the shape, so heads, teeth and corners keep their size. Editing its nodes makes it a plain path.' },
  text: { what: 'Places and edits text.', how: ['Click to type; click existing text to edit it.', 'Font, size, tracking and leading are in Properties.'] },
  eraser: { what: 'Erases parts of shapes as you drag over them.', how: ['Drag over the art.', '[ and ] change the size.'] },
  scissors: { what: 'Cuts a path at the point you click.', how: ['Click on a path; closed paths open there.'] },
  knife: { what: 'Slices shapes in two along a line you drag.', how: ['Drag across shapes.'] },
  builder: { what: 'Builds shapes from overlapping regions.', how: ['Select overlapping shapes, lines, text or pictures first.', 'Drag across pieces to merge them (the color of the piece you start on); hold Shift, or use the Remove button, to remove them instead. Pieces you never touch are left out when you apply (Keep untouched in Preferences brings them along).', 'Ctrl+Z steps back inside the build; Enter, ✓ or another tool applies, Esc cancels.'], tip: 'Pictures come out as clipped copies, so you can cut a photo into shapes. Close small gaps with the Gaps box.' },
  bucket: { what: 'Makes a new shape of exactly the area you click, traced like the Shape Builder.', how: ['Click where objects overlap: a shape of that overlap, in the current fill.', 'With the grid on: click a grid cell to make it a shape, or drag over several to join them.', 'Click an empty area the objects close around: a shape of that area. Close gaps bridges small openings; Grow widens it.'], tip: 'The area under the pointer is outlined before you click; nothing is rasterized, so curves stay curves.' },
  tweak: { what: 'Brushes over selected objects to change them.', how: ['Select objects, pick a mode in the control bar and brush over them.', 'Shift reverses the mode; [ and ] change the width.'], tip: 'Push, Shrink and Roughen reshape paths; Paint and Jitter recolor.' },
  spray: { what: 'Sprays copies of the selection.', how: ['Select one or more objects, then drag.', 'Copies, clones, or everything merged into one path.'], tip: 'Rotation and scale variation make it look natural.' },
  calligraphy: { what: 'Draws calligraphic strokes as filled shapes.', how: ['Drag to draw: the nib has a width and an angle.', 'Thinning thins fast strokes, mass smooths the line.'], tip: 'Fixation 100 keeps a fixed pen angle; 0 makes an even line.' },
  gradient: { what: 'Draws and edits gradients of every kind on objects (linear, radial, conic, diamond, mesh, freeform, aurora…).', how: ['Drag across a selected object.', 'Drag the ends and stops; double-click the line to add a stop.', 'Point gradients: drag the color points, double-click to add one, drag the ring to set its reach.', 'Mesh: drag the points, click inside to add a row and column.'], tip: 'Pick the kind in the control bar or the Fill pop-up.' },
  pattern: { what: 'Moves, sizes, turns and spaces an object\'s pattern right on the canvas. Open it from a fill or stroke pop-up\'s Pattern mode: Edit on canvas.', how: ['Drag the four-arrow square, or inside the outlined tile, to move the tiles.', 'Drag the square at the tile\'s corner to size it (Ctrl keeps proportions), the circle to turn it (Ctrl: 15°), the diamond to space the tiles.', 'Alt+click a handle resets it; Esc or Enter is done.'] },
  eyedropper: { what: 'Picks colors: from the drawing, or from anywhere on the screen.', how: ['Click: the color under the pointer becomes the selection\'s fill (Shift: stroke).', 'Ctrl+click an object: copy its whole look.', 'Pick from screen (control bar): any color on any monitor, other apps too — nothing underneath is clicked.'], tip: 'Nothing selected: the color goes to new objects.' },
  measure: { what: 'Measures distances and angles.', how: ['Drag between two points.'] },
  mesh: { what: 'Fills an object with a mesh gradient: colors on a grid of points that blend smoothly.', how: ['Click inside a filled object to make a mesh with a point there.', 'Click inside a mesh to add a row and a column; drag points to bend the color flow.', 'Pick points (Shift adds) and set their color in the control bar or from a swatch.', 'Alt+click a point (or Delete) removes its row and column.'], tip: 'Soft, painterly shading for icons and buttons.' },
  envelope: { what: 'Bends the selection with a warp grid.', how: ['Select objects: a 4 × 4 grid covers them.', 'Drag the corners (their handles come along; Alt: alone), the handles or the inner points.', 'Or drag anywhere inside the grid to pull the surface there.', 'Pick a style (Arc, Bulge, Flag, Wave…) and Bend in the control bar.', 'The warp is live: Release removes it, Expand makes paths.'], tip: 'Arched titles, waving banners and bulging badges.' },
  perspgrid: { what: 'Draws in perspective: a 1-, 2- or 3-point grid with two walls and a floor.', how: ['Pick a plane with the cube at the top left of the canvas (or 1, 2, 3; 4 for none).', 'With any shape tool, rectangle, ellipse, polygon, star, line or text, draw: it lands on that plane.', 'Here, drag the grid’s handles: each one says what it does when you point at it.', 'Click an object to put it on the active plane; Shift+click takes it off. Objects on a plane stay on it when you move them or the grid.'], tip: 'Boxes, buildings, rooms, packaging, signs on walls. View › Perspective Grid (Ctrl+Shift+I) shows or hides it.' },
  perspective: { what: 'Tilts the selection in perspective by its four corners.', how: ['Select objects: four corners frame them.', 'Drag a corner (Shift: one axis), or a side’s middle handle to move the whole side.', 'Drag inside to slide; double-click a corner to reset it.', 'Straight lines stay straight. The warp is live: Reset, Release and Expand are in the control bar.'], tip: 'Signs on walls, screen mock-ups, floor lettering.' },
  liquify: { what: 'Liquify brushes in one tool: pick the mode in the control bar.', how: ['Warp: push outlines along, like a finger in clay.', 'Twirl: twist them around the brush (hold still to keep going).', 'Pucker / Bloat: pull them in / push them out.', 'Wrinkle: random small waves.', 'Alt+drag: brush size · [ ]: size.'], tip: 'Works on the selection, or on anything under the brush.' },
  width: { what: 'Makes a stroke thicker or thinner in places.', how: ['Drag on a stroke: a width point; away from the path widens it.', 'Drag a point\'s handle: its width · Alt+drag its middle: slide it along.', 'Click a point, Delete: remove it.', 'Profiles in the control bar: taper, bulge, brush…'], tip: 'Calligraphic outlines and tapered icon strokes.' },
  blend: { what: 'Shapes in between two objects: outline, color, width and opacity a step of the way each.', how: ['Click one object, then another.', 'Steps in the control bar (the blend rebuilds at once).', 'Update after editing its ends; Release keeps only the ends.'], tip: 'Stepped rings, speed lines, color fades.' },
  intertwine: { what: 'Weaves objects over and under each other, without changing them. Entered from Object › Intertwine › Make (or Edit).', how: ['Hover an overlap to light it, click it to swap which object is on top there.', 'Drag a loop around several overlaps (Shift: a rectangle) to swap them all.', 'Where three or more objects overlap, right-click the lit outline: Bring to Front, Forward, Backward, Send to Back.', 'Esc or Enter is done; Object › Intertwine › Release gives the objects back as they were.'], tip: 'Not for nested Intertwine groups, or objects already in one.' },
  symmetry: { what: 'Everything you draw is mirrored, or repeated around a center.', how: ['Click: the center · drag: turn the mirror line.', 'Mode in the control bar: left–right, top–bottom, both, or radial with a count (and kaleidoscope).', 'Then draw with any drawing tool.'], tip: 'The copies are clones: editing the drawing changes them too.' },
  pathEraser: { what: 'Erases parts of paths by dragging along them.', how: ['Select paths, then drag along the part to remove.', 'The path splits into pieces; [ and ] change the width.'] },
  hand: { what: 'Moves the view.', how: ['Drag the canvas. Space-drag or middle-drag works with any tool.'] },
  artboard: { what: 'Makes and edits artboards.', how: ['Drag on empty canvas for a new artboard; click one to pick it.', 'Drag it to move it with its artwork (Alt: a copy); drag its handles to resize.', 'Delete removes it, Ctrl+D duplicates it; name and size are in the tool controls bar.'] },
  zoom: { what: 'Zooms the view.', how: ['Click to zoom in, Shift or Alt+click to zoom out.', 'Drag a box to zoom to it; Ctrl+wheel anywhere.'] },
};

let card: HTMLElement | null = null, owner: HTMLElement | null = null, hideT = 0, showT = 0;
function hide() { clearTimeout(showT); hideT = window.setTimeout(() => { card?.remove(); card = null; owner = null; }, 160); }
function show(btn: HTMLElement) {
  clearTimeout(hideT);
  if (!btn.isConnected) return; // the panel was redrawn meanwhile
  if (owner === btn && card) return;
  card?.remove(); owner = btn;
  const id = btn.dataset.tool as ToolId, inf = TOOL_INFO[id];
  const keys = (btn.dataset.keys ?? '').split(' ').filter(Boolean);
  card = h('div', { class: 'toolcard', role: 'tooltip' },
    h('div', { class: 'tc-head' }, h('span', { class: 'tc-ic' }, svgIcon(ICONS[btn.dataset.icon as IconName], 18)), h('b', {}, btn.dataset.name ?? id), h('span', { class: 'spacer' }),
      h('span', { class: 'tc-keys' }, ...keys.map((k) => h('kbd', {}, k)))),
    inf ? h('p', { class: 'tc-what' }, inf.what) : null,
    inf?.how.length ? h('ul', { class: 'tc-how' }, ...inf.how.map((x) => { const li = h('li'); li.innerHTML = tipHtml(x); return li; })) : null,
    inf?.tip ? h('p', { class: 'tc-tip' }, h('b', {}, 'Use it for '), inf.tip) : null,
    btn.classList.contains('has-more') ? h('p', { class: 'tc-more' }, 'Hold or right-click for more tools in this group.') : null);
  card.addEventListener('pointerenter', () => clearTimeout(hideT));
  card.addEventListener('pointerleave', hide);
  document.body.append(card); onTop(card);
  const r = btn.getBoundingClientRect(), cr = card.getBoundingClientRect();
  // Beside the button, on whichever side has room (the Tools panel can be on the right).
  card.style.left = `${r.right + 8 + cr.width > window.innerWidth ? r.left - cr.width - 8 : r.right + 8}px`;
  card.style.top = `${Math.max(6, Math.min(window.innerHeight - cr.height - 6, r.top - 6))}px`;
}
// A card whose button was redrawn away never gets its pointerleave: drop it on the next move.
if (typeof window !== 'undefined') window.addEventListener('pointermove', () => { if (card && owner && !owner.isConnected) { card.remove(); card = null; owner = null; } }, true);

/** Give a tool button its hover card instead of a plain tooltip. */
export function attachToolCard(btn: HTMLElement) {
  btn.addEventListener('pointerenter', () => { clearTimeout(hideT); clearTimeout(showT); showT = window.setTimeout(() => show(btn), card ? 0 : 380); });
  btn.addEventListener('pointerleave', hide);
  btn.addEventListener('pointerdown', () => { clearTimeout(showT); card?.remove(); card = null; owner = null; });
}
