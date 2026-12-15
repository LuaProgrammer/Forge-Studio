// The Shapes tool's picker and settings, shared by the control bar and Properties: a button showing the shape that
// opens the shape gallery (pictures, search, tiles or list), and one field per setting of that shape. With live
// shapes selected they change those; otherwise they set what the tool draws next.
import type { Editor } from '../core/editor';
import { isCustomKind, liveShape, registerCustomShape, shapeDef, shapeKinds, shapeNode, shapeParams, unregisterCustomShape, type CustomShape, type ShapeKind } from '@forge/drawing/geometry/shapes';
import { nodeGeometry } from '@forge/drawing/geometry/compute';
import { transformPath } from '@forge/drawing/geometry/path';
import { topLevelSelection } from '@forge/drawing/commands';
import { uid } from '@forge/drawing/model/factory';
import { PREFS, setPrefs } from './prefs';
import { askText } from './dialogs';
import { applyLiveCorners } from '@forge/drawing/geometry/corners';
import { pathBounds, pathToSVG } from '@forge/drawing/geometry/path';
import { setShapeKind, setShapeParams } from '../core/tools/shapes-tool';
import { openGallery } from './components/gallery';
import { h, svgIcon } from './dom';
import { ICONS } from './icons';
import type { Panel } from './widgets';

const GROUP: Record<string, string> = {
  triangle: 'Basic', cross: 'Basic',
  arrow: 'Symbols', heart: 'Symbols', crescent: 'Symbols',
  ring: 'Rings & gears', gear: 'Rings & gears', bubble: 'Callouts',
};
const MINE = 'My shapes';
const groupOf = (k: ShapeKind) => (isCustomKind(k) ? MINE : GROUP[k] ?? 'Basic');

/** The user's shapes from Preferences, registered so the tool and the gallery know them (once, at start). */
let loaded = false;
export function loadCustomShapes() {
  if (loaded) return;
  loaded = true;
  for (const c of PREFS.customShapes ?? []) registerCustomShape(c);
}
/**
 * Save the selected objects' outline as one of the user's shapes (each object a subpath, in page space; the shape
 * is stretched to whatever box it is drawn in). Returns false when nothing in the selection has an outline.
 */
export function addCustomShape(ed: Editor, name: string): CustomShape | null {
  const s = ed.store, d = topLevelSelection(s).flatMap((id) => { const g = nodeGeometry(s, id); return g ? transformPath(g, s.worldMatrix(id)) : []; }).filter((sp) => sp.nodes.length >= 2);
  if (!d.length) return null;
  const c: CustomShape = { id: uid('shp'), name: name.trim() || 'My shape', d: JSON.parse(JSON.stringify(applyLiveCorners(d))) };
  setPrefs({ customShapes: [...(PREFS.customShapes ?? []), c] });
  registerCustomShape(c);
  thumbs.delete(`custom:${c.id}`);
  return c;
}
export function removeCustomShape(ed: Editor, id: string) {
  setPrefs({ customShapes: (PREFS.customShapes ?? []).filter((c) => c.id !== id) });
  unregisterCustomShape(id);
  thumbs.delete(`custom:${id}`);
  if (ed.options.shapeKind === `custom:${id}`) { ed.options.shapeKind = 'triangle'; ed.hooks.toolOptionsChanged?.(); }
}
const thumbs = new Map<string, string>();
/** A shape's picture in the icons' two tones (soft fill, full outline), drawn in currentColor. */
export function shapeThumb(kind: ShapeKind): string {
  const hit = thumbs.get(kind);
  if (hit) return hit;
  // At the shape's own proportions (wide ones wide), the triangle with slightly rounded corners.
  const ar = kind === 'arrow' || kind === 'bubble' ? 100 / 70 : shapeDef(kind)?.aspect?.(shapeParams(kind)) ?? 1;
  const d = applyLiveCorners(shapeNode(kind, ar >= 1 ? 100 : 100 * ar, ar >= 1 ? 100 / ar : 100, kind === 'triangle' ? { round: 4 } : {}).d);
  const b = pathBounds(d) ?? { x: 0, y: 0, w: 100, h: 100 }, side = Math.max(b.w, b.h) + 12;
  const vb = `${b.x + b.w / 2 - side / 2} ${b.y + b.h / 2 - side / 2} ${side} ${side}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" aria-hidden="true"><path d="${pathToSVG(d)}" fill="currentColor" fill-rule="evenodd" opacity=".45"/><path d="${pathToSVG(d)}" fill="none" stroke="currentColor" stroke-width="${(side / 100) * 4}" stroke-linejoin="round"/></svg>`;
  thumbs.set(kind, svg);
  return svg;
}

/** The kind the fields show: the first selected live shape's, else the tool's. */
const kindOf = (ed: Editor, ids: string[]): ShapeKind => { const k = liveShape(ed.store.get(ids[0] ?? ''))?.kind ?? ed.options.shapeKind; return shapeDef(k) ? k : 'triangle'; };

/** A button with the shape's picture and name; it opens the shape gallery. */
export function shapePicker(ed: Editor, ids: () => string[], after: () => void): HTMLElement {
  const k = kindOf(ed, ids());
  const pic = h('span', { class: 'shp-pic' });
  pic.innerHTML = shapeThumb(k);
  const b = h('button', { class: 'btn small shp-pick', type: 'button', title: 'Pick a shape' }, pic, h('span', {}, shapeDef(k)?.name ?? 'Shape'), svgIcon(ICONS.chevronDown, 10));
  const items = () => shapeKinds().map((kind) => ({
    id: kind, name: shapeDef(kind)!.name, desc: shapeDef(kind)!.desc, group: groupOf(kind), thumb: () => shapeThumb(kind),
    ...(isCustomKind(kind) ? { onRemove: () => removeCustomShape(ed, kind.slice(7)) } : {}),
  }));
  b.onclick = () => {
    const hasSel = topLevelSelection(ed.store).some((id) => !!nodeGeometry(ed.store, id));
    const g = openGallery(b, {
      title: 'Shapes', key: 'shapes', groups: ['Basic', 'Symbols', 'Rings & gears', 'Callouts', MINE], current: kindOf(ed, ids()),
      items: items(), reload: items,
      actions: [{ label: 'Add selection', icon: 'plus', disabled: !hasSel, title: hasSel ? 'Save the selected objects’ outline as one of your shapes (My shapes)' : 'Select a path or shape first: its outline becomes one of your shapes', run: () => {
        g?.close();
        askText('New shape', 'Name', 'My shape', (name) => { const c = addCustomShape(ed, name); ed.status(c ? `Shapes: “${c.name}” added to My shapes` : 'Shapes: the selection has no outline to save'); });
      } }],
      onPick: (id) => { const kind = id as ShapeKind; ed.options.shapeKind = kind; setShapeKind(ed, ids(), kind); ed.hooks.toolOptionsChanged?.(); after(); },
    });
  };
  return b;
}

/** One field per setting of the shape (numbers as number boxes in the bar, sliders in Properties; on / off as checks). */
export function shapeFields(p: Panel, ed: Editor, ids: () => string[], compact: boolean): HTMLElement[] {
  const kind = kindOf(ed, ids());
  const value = (key: string) => {
    const ls = liveShape(ed.store.get(ids()[0] ?? ''));
    return ls ? ls.p[key] : shapeParams(kind, ed.options.shapeParams[kind])[key];
  };
  const set = (key: string, v: number, final: boolean) => setShapeParams(ed, ids(), { [key]: v }, final, kind);
  return (shapeDef(kind)?.params ?? []).map((q) => {
    if (q.toggle) return p.check(q.label, () => !!value(q.key), (v) => set(q.key, v ? 1 : 0, true), q.title);
    // Counts and percentages are whole numbers; lengths and angles may be fractions.
    const integer = !q.suffix || q.suffix === '%';
    const clampV = (v: number) => Math.max(q.min, Math.min(q.max, integer ? Math.round(v) : v));
    if (compact) return p.num(q.label, () => value(q.key), (v, f) => set(q.key, clampV(v), f), { min: q.min, max: q.max, step: q.step, suffix: q.suffix, title: q.title ?? q.label, width: Math.max(84, 46 + q.label.length * 6), reset: q.def, integer });
    return p.slider(q.label, () => value(q.key), (v, f) => set(q.key, clampV(v), f), q.min, q.key === 'round' ? 100 : q.max, q.step ?? 1, q.suffix ?? '', { title: q.title, integer });
  });
}
