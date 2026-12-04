import { LAYER_COLORS } from './layers';
import { defaultTransform } from '../math/matrix';
import type { GradientStop, Paint, RadialParams, Style, VDocument, VNode } from './types';

let idCounter = 0;
export function uid(prefix = 'n'): string {
  idCounter = (idCounter + 1) % 1679616;
  return `${prefix}${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

let revCounter = 1;
export const nextRev = () => ++revCounter;
/** A new text object's character settings (Properties › Character resets to these). */
export const TEXT_DEFAULTS = { fontSize: 32, fontFamily: 'Inter, system-ui, sans-serif', fontWeight: 600, fontStyle: 'normal' as const, align: 'start' as const, lineHeight: 1.2, letterSpacing: 0 };
export function syncRevCounter(doc: VDocument) {
  for (const n of Object.values(doc.nodes)) if (n.rev >= revCounter) revCounter = n.rev + 1;
}

export const solid = (color: string, alpha = 1): Paint => ({ type: 'solid', color, alpha });
export const none = (): Paint => ({ type: 'none' });
export const stop = (offset: number, color: string, alpha = 1): GradientStop => ({ offset, color, alpha });

export function defaultStyle(over: Partial<Style> = {}): Style {
  return {
    fill: solid('#4c8dff'),
    stroke: none(),
    strokeWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    miterLimit: 4,
    dash: [],
    fillRule: 'nonzero',
    opacity: 1,
    blendMode: 'normal',
    blur: 0,
    ...over,
  };
}

/**
 * Only the two paints of `st`: everything else (blur, effects, opacity, extra paints, markers, dashes…) is the
 * default. What new objects start with, and what "Default fill and stroke" leaves. The stroke is 1 px unless
 * `keepWidth` (the “Keep the stroke width” preference).
 */
export function colorsOnly(st: Pick<Style, 'fill' | 'stroke'> & { strokeWidth?: number }, keepWidth = false): Style {
  return defaultStyle({ fill: st.fill, stroke: st.stroke, strokeWidth: keepWidth ? st.strokeWidth ?? 1 : 1 });
}

export const containerStyle = () => defaultStyle({ fill: none() });

export const defaultRadial = (over: Partial<RadialParams> = {}): RadialParams => ({
  mode: 'wedge', count: 8, radius: 120, startAngle: 0, sweep: 360, innerRadius: 60, outerRadius: 160, gap: 6, autoRotate: true, ...over,
});

type Init<T extends VNode['type']> = Partial<Extract<VNode, { type: T }>> & { type: T };

export function createNode<T extends VNode['type']>(init: Init<T>): Extract<VNode, { type: T }> {
  const base = {
    id: uid(),
    name: defaultName(init.type),
    parent: null,
    visible: true,
    locked: false,
    transform: defaultTransform(),
    style: init.type === 'layer' || init.type === 'group' || init.type === 'clone' || init.type === 'radial' && (init as { params?: RadialParams }).params?.mode === 'clone' ? containerStyle() : defaultStyle(),
    rev: nextRev(),
  };
  const extra: Record<string, unknown> = {};
  switch (init.type) {
    case 'layer': case 'group': case 'boolean': extra.children = []; extra.expanded = true; break;
    case 'radial': extra.children = []; extra.expanded = true; extra.params = defaultRadial(); break;
    case 'path': extra.d = []; break;
    case 'offset': extra.d = []; extra.distance = 0; break;
    case 'rect': extra.w = 100; extra.h = 100; extra.radius = [0, 0, 0, 0]; break;
    case 'star': Object.assign(extra, { points: 5, outer: 50, inner: 25, star: true, corner: 0 }); break;
    case 'ellipse': extra.w = 100; extra.h = 100; break;
    case 'image': extra.w = 100; extra.h = 100; extra.asset = ''; extra.smoothing = true; break;
    case 'text': Object.assign(extra, { text: 'Text', ...TEXT_DEFAULTS }); break;
  }
  if (init.type === 'boolean') (extra as { op: string }).op = 'union';
  return { ...base, ...extra, ...init } as unknown as Extract<VNode, { type: T }>;
}

const names: Record<string, string> = {
  layer: 'Layer', group: 'Group', path: 'Path', rect: 'Rectangle', star: 'Star', ellipse: 'Ellipse', image: 'Image', text: 'Text', boolean: 'Boolean', radial: 'Radial Array', offset: 'Offset', clone: 'Clone',
};
export const defaultName = (t: string) => names[t] ?? t;

export function createDocument(name = 'Untitled'): VDocument {
  const layer = createNode({ type: 'layer', name: 'Layer 1' });
  layer.tag = LAYER_COLORS[0];
  return {
    format: 'vectorforge',
    version: 1,
    name,
    width: 512,
    height: 512,
    background: { color: '#ffffff', alpha: 0 },
    nodes: { [layer.id]: layer },
    root: [layer.id],
    guides: [],
    assets: {},
  };
}
