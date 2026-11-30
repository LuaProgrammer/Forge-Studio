// The Shapes tool's picker and settings, shared by the control bar and Properties: a button showing the shape that
// opens the shape gallery (pictures, search, tiles or list), and one field per setting of that shape. With live
// shapes selected they change those; otherwise they set what the tool draws next.
import type { Editor } from '../core/editor';
import { liveShape, SHAPE_KINDS, shapeNode, shapeParams, SHAPES, type ShapeKind } from '../core/geometry/shapes';
import { applyLiveCorners } from '../core/geometry/corners';
import { pathBounds, pathToSVG } from '../core/geometry/path';
import { setShapeKind, setShapeParams } from '../core/tools/shapes-tool';
import { openGallery } from './components/gallery';
import { h, svgIcon } from './dom';
import { ICONS } from './icons';
import type { Panel } from './widgets';

const GROUP: Record<ShapeKind, string> = {
  triangle: 'Basic', trapezoid: 'Basic', parallelogram: 'Basic', cross: 'Basic',
  arrow: 'Symbols', heart: 'Symbols', crescent: 'Symbols', cloud: 'Symbols',
  ring: 'Rings & gears', gear: 'Rings & gears', bubble: 'Callouts',
};
const thumbs = new Map<ShapeKind, string>();
/** A shape's picture in the icons' two tones (soft fill, full outline), drawn in currentColor. */
export function shapeThumb(kind: ShapeKind): string {
  const hit = thumbs.get(kind);
  if (hit) return hit;
  const wide = kind === 'arrow' || kind === 'bubble' || kind === 'cloud' || kind === 'parallelogram';
  const d = applyLiveCorners(shapeNode(kind, 100, wide ? 70 : 100, kind === 'triangle' || kind === 'trapezoid' ? { round: 4 } : {}).d);
  const b = pathBounds(d) ?? { x: 0, y: 0, w: 100, h: 100 }, side = Math.max(b.w, b.h) + 12;
  const vb = `${b.x + b.w / 2 - side / 2} ${b.y + b.h / 2 - side / 2} ${side} ${side}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" aria-hidden="true"><path d="${pathToSVG(d)}" fill="currentColor" fill-rule="evenodd" opacity=".45"/><path d="${pathToSVG(d)}" fill="none" stroke="currentColor" stroke-width="${(side / 100) * 4}" stroke-linejoin="round"/></svg>`;
  thumbs.set(kind, svg);
  return svg;
}

/** The kind the fields show: the first selected live shape's, else the tool's. */
const kindOf = (ed: Editor, ids: string[]): ShapeKind => liveShape(ed.store.get(ids[0] ?? ''))?.kind ?? ed.options.shapeKind;

/** A button with the shape's picture and name; it opens the shape gallery. */
export function shapePicker(ed: Editor, ids: () => string[], after: () => void): HTMLElement {
  const k = kindOf(ed, ids());
  const pic = h('span', { class: 'shp-pic' });
  pic.innerHTML = shapeThumb(k);
  const b = h('button', { class: 'btn small shp-pick', type: 'button', title: 'Pick a shape' }, pic, h('span', {}, SHAPES[k].name), svgIcon(ICONS.chevronDown, 10));
  b.onclick = () => openGallery(b, {
    title: 'Shapes', key: 'shapes', groups: ['Basic', 'Symbols', 'Rings & gears', 'Callouts'], current: kindOf(ed, ids()),
    items: SHAPE_KINDS.map((kind) => ({ id: kind, name: SHAPES[kind].name, desc: SHAPES[kind].desc, group: GROUP[kind], thumb: () => shapeThumb(kind) })),
    onPick: (id) => { const kind = id as ShapeKind; ed.options.shapeKind = kind; setShapeKind(ed, ids(), kind); ed.hooks.toolOptionsChanged?.(); after(); },
  });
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
  return SHAPES[kind].params.map((q) => {
    if (q.toggle) return p.check(q.label, () => !!value(q.key), (v) => set(q.key, v ? 1 : 0, true), q.title);
    const clampV = (v: number) => Math.max(q.min, Math.min(q.max, q.step === 1 ? Math.round(v) : v));
    if (compact) return p.num(q.label, () => value(q.key), (v, f) => set(q.key, clampV(v), f), { min: q.min, max: q.max, step: q.step, suffix: q.suffix, title: q.title ?? q.label, width: Math.max(84, 46 + q.label.length * 6), reset: q.def });
    return p.slider(q.label, () => value(q.key), (v, f) => set(q.key, clampV(v), f), q.min, q.key === 'round' ? 100 : q.max, q.step ?? 1, q.suffix ?? '', { title: q.title });
  });
}
