// Text › Flow into Shape and Release from Shape (Inkscape's Text › Flow into Frame, Alt+W, and Unflow).
import type { Store } from '@forge/drawing/model/store';
import type { TextNode, VNode } from '@forge/drawing/model/types';
import { multiply, translate } from '@forge/drawing/math/matrix';
import { topLevelSelection } from '@forge/drawing/commands';
import { canHoldText, shapeTextLayout } from '@forge/drawing/geometry/textshape';

/** The text and the shape when the selection is exactly one text object and one shape, path or group; else null. */
export function textAndShape(s: Store): { text: TextNode; shape: VNode } | null {
  const ids = topLevelSelection(s);
  if (ids.length !== 2) return null;
  const a = s.get(ids[0]), b = s.get(ids[1]);
  if (a?.type === 'text' && b && b.type !== 'text' && canHoldText(b)) return { text: a, shape: b };
  if (b?.type === 'text' && a && a.type !== 'text' && canHoldText(a)) return { text: b, shape: a };
  return null;
}

/** Flow the selected text into the selected shape: it fills the shape from now on, and follows it. */
export function flowIntoShape(s: Store, padding = 0): string | null {
  const ts = textAndShape(s);
  if (!ts) return null;
  const { text, shape } = ts;
  s.update(text.id, { inShape: { ref: shape.id, padding: text.inShape?.ref === shape.id ? text.inShape.padding : padding }, onPath: undefined, boxWidth: undefined } as Partial<VNode>);
  const w = s.worldMatrix(shape.id);
  s.setWorldMatrix(text.id, [1, 0, 0, 1, w[4], w[5]]);
  s.setSelection([text.id]);
  s.commit('Flow into shape');
  return text.id;
}

/** Selected texts that sit inside a shape. */
export const textsInShape = (s: Store) => topLevelSelection(s).map((id) => s.get(id)).filter((n): n is TextNode => n?.type === 'text' && !!n.inShape);

/** Take the selected texts out of their shapes: each becomes a text box as wide as its shape, where its lines began. */
export function releaseFromShape(s: Store): number {
  const list = textsInShape(s);
  for (const t of list) {
    const lay = shapeTextLayout(s, t), w = s.worldMatrix(t.id);
    s.update(t.id, { inShape: undefined, boxWidth: lay ? Math.max(t.fontSize, lay.region.w) : undefined } as Partial<VNode>);
    if (lay) s.setWorldMatrix(t.id, multiply(w, translate(lay.region.x, lay.region.y)));
  }
  if (list.length) s.commit('Release from shape');
  return list.length;
}
