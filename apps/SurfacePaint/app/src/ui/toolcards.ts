// Hover cards for the tool strip: what each tool does and how to use it. The card stays open while the mouse is on
// the button or on the card itself, so it can be read (and its text selected) at leisure.
import { h } from '../util';
import { icon } from './icons';
import { rich } from './widgets';
import { onTop } from './tooltip';

interface Info { what: string; how: string[]; tip?: string }
export const TOOL_INFO: Record<string, Info> = {
  brush: { what: 'Paints the brush material (color, roughness, metallic, height, emissive, opacity) onto the selected paint layer, or into its mask.', how: ['Left drag paints. Shift+drag draws a straight line in 15° steps (add Ctrl for any angle); Shift+click continues from the last stroke.', '[ and ] change the size; the Alpha tab picks a brush shape.', 'Untick channels in the Material tab to leave them alone.'], tip: 'Use it for hand-painted details, dirt in corners, or touching up a fill layer through its mask.' },
  eraser: { what: 'Takes paint away from the selected layer (or paints black into its mask), using the same brush settings.', how: ['Left drag erases.', 'It also removes live path and decal paint on the layer until you bake them.'], tip: 'Good for cleaning edges and making worn-off paint.' },
  path: { what: 'Draws a stroke along a curve you place on the model: lines, seams, stitches, rows of rivets, or text along a path.', how: ['Click to add points; drag a point to move it.', 'Alt+click a point for a sharp corner; Ctrl+click deletes it.', 'Enter finishes. Click a path later to edit it.'], tip: 'With a rivet alpha and Dash, it makes an even row of bolts.' },
  poly: { what: 'Fills whole faces with the material in one click: triangles, polygons, edge loops, flat faces, UV islands, mesh pieces or parts.', how: ['Click or drag across faces; Shift erases.', 'Select: Rectangle or Lasso fills every face inside a shape you drag.', 'W shows the wireframe.'], tip: 'Perfect for hard-surface panels: put a library material on exactly the faces you want.' },
  decal: { what: 'Places images and text on the surface as movable decals: logos, stickers, signs, numbers.', how: ['Click the model to place one; drag inside to move it.', 'Drag a corner to scale, just outside a corner to rotate.', 'Drop a decal from the Assets panel straight onto the model.'], tip: 'Decals stay editable until you bake them into the layer.' },
  sun: { what: 'Aims the viewport sun: drag the little sun over the dome around the model, or click the model to light that spot.', how: ['Drag the sun gizmo; click or drag over the model to aim at a spot.', 'Shift + right-drag swings the sun from any tool.', 'Follow camera keeps the light over your shoulder while you orbit.'], tip: 'Light a detail from the side to judge its height and roughness.' },
  geo: { what: 'Limits the selected layer or folder to some mesh parts (the geometry mask).', how: ['Click a part to hide or show the layer there.', 'Shift+click keeps only that part.'], tip: 'Lets one material skip the glass or the tires without painting a mask.' },
  stencil: { what: 'Projection: an image laid over the view is painted onto the model wherever the brush goes, like a stencil.', how: ['Pick an image in Properties (decals, material color maps or any file).', 'Hold S: left drag moves it, right drag scales, middle drag turns it.', 'Paint over the model to transfer it.'], tip: 'Great for painting a photo texture across seams, or a logo that wraps around a curve.' },
  clone: { what: 'Copies what one part of the model looks like onto another part.', how: ['Ctrl+click where to copy from.', 'Paint where it should go.', 'Aligned keeps the same offset for every stroke.'], tip: 'Repairs seams or repeats a detail without repainting it.' },
  smudge: { what: 'Smears the paint of the selected layer along your stroke.', how: ['Left drag through the paint.', 'Strength in Properties; brush size and alpha shape the smear.'], tip: 'Softens hard edges, drags rust streaks or blends two colors.' },
  particle: { what: 'Particle brush: lets particles loose that fall, run and bounce over the model with gravity, leaving the brush material where they land or slide.', how: ['Pick a kind in Properties: rain, drips, dust, splatter or sparks.', 'Paint to emit; particles keep going after you release.', 'Gravity: World down, or Screen down to make drips run any way you turn the view.'], tip: 'Rust streaks under bolts, dirt collecting on ledges, paint drips and rain stains.' },
  picker: { what: 'Picks the material under the cursor into the brush.', how: ['Click the model; the brush takes that color, roughness and metal.'] },
};

let card: HTMLElement | null = null; let hideT: any = 0; let showT: any = 0; let owner: HTMLElement | null = null;
function hide() { clearTimeout(showT); hideT = setTimeout(() => { card?.remove(); card = null; owner = null; }, 160); }
function show(btn: HTMLElement, id: string, label: string, keys: string) {
  clearTimeout(hideT);
  if (owner === btn && card) return;
  card?.remove(); owner = btn;
  const inf = TOOL_INFO[id];
  card = h('div.toolcard', { role: 'tooltip' },
    h('div.tc-head', {}, h('span.tc-ic', { html: icon(btn.dataset.icon || id, 18) }), h('b', { text: label.split(':')[0] }), h('span.grow'), h('span.tc-keys', { html: keys.split(/ or /).map((k) => `<kbd>${k}</kbd>`).join(' or ') })),
    inf ? h('p.tc-what', { html: rich(inf.what) }) : '',
    inf?.how.length ? h('ul.tc-how', {}, ...inf.how.map((x) => h('li', { html: rich(x) }))) : '',
    inf?.tip ? h('p.tc-tip', { html: '<b>Use it for</b> ' + rich(inf.tip) }) : '');
  card.addEventListener('pointerenter', () => clearTimeout(hideT));
  card.addEventListener('pointerleave', hide);
  document.body.appendChild(card); onTop(card);
  const r = btn.getBoundingClientRect(); const cr = card.getBoundingClientRect();
  card.style.left = r.right + 8 + 'px';
  card.style.top = Math.max(6, Math.min(innerHeight - cr.height - 6, r.top - 6)) + 'px';
}
/** Give a tool button its hover card (instead of the plain browser tooltip). */
export function attachToolCard(btn: HTMLElement, id: string, label: string, keys: string, iconName: string) {
  btn.removeAttribute('title'); btn.dataset.icon = iconName;
  btn.addEventListener('pointerenter', () => { clearTimeout(hideT); clearTimeout(showT); showT = setTimeout(() => show(btn, id, label, keys), card ? 0 : 350); });
  btn.addEventListener('pointerleave', hide);
  btn.addEventListener('pointerdown', () => { clearTimeout(showT); });
}
