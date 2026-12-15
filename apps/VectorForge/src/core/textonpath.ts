// Path › Text Along a Path and Remove from Path (Inkscape's Text › Put on Path / Remove from Path).
import type { Store } from '@forge/drawing/model/store';
import type { TextNode, TextOnPath, VNode } from '@forge/drawing/model/types';
import { multiply, translate } from '@forge/drawing/math/matrix';
import { topLevelSelection } from '@forge/drawing/commands';
import { defaultTextOnPath, textPathBounds, textPathLayout } from '@forge/drawing/geometry/textpath';

const outlined = (n: VNode | undefined) => !!n && (n.type === 'path' || n.type === 'rect' || n.type === 'ellipse' || n.type === 'star' || n.type === 'boolean' || n.type === 'offset');

/** The text and the path when the selection is exactly one text object and one path (or shape); else null. */
export function textAndPath(s: Store): { text: TextNode; path: VNode } | null {
  const ids = topLevelSelection(s);
  if (ids.length !== 2) return null;
  const a = s.get(ids[0]), b = s.get(ids[1]);
  if (a?.type === 'text' && outlined(b)) return { text: a, path: b! };
  if (b?.type === 'text' && outlined(a)) return { text: b, path: a! };
  return null;
}

/** Put the selected text on the selected path. The text takes the path's place, so it follows it from now on. */
export function putOnPath(s: Store, opts: Partial<TextOnPath> = {}): string | null {
  const tp = textAndPath(s);
  if (!tp) return null;
  const { text, path } = tp;
  const keep = text.onPath && text.onPath.ref === path.id ? text.onPath : null;
  s.update(text.id, { onPath: { ...defaultTextOnPath(path.id), ...(keep ?? {}), ...opts, ref: path.id } } as Partial<VNode>);
  // Only the path's place, not its turn or scale, so the letters keep their size and shape.
  const pw = s.worldMatrix(path.id);
  s.setWorldMatrix(text.id, [1, 0, 0, 1, pw[4], pw[5]]);
  s.setSelection([text.id]);
  s.commit('Text along a path');
  return text.id;
}

/** Selected texts that run along a path. */
export const textsOnPath = (s: Store) => topLevelSelection(s).map((id) => s.get(id)).filter((n): n is TextNode => n?.type === 'text' && !!n.onPath);

/** Take the selected texts off their paths; each stays where its letters began, as a straight line. */
export function removeFromPath(s: Store): number {
  const list = textsOnPath(s);
  for (const t of list) {
    const lay = textPathLayout(s, t), w = s.worldMatrix(t.id);
    const b = lay ? textPathBounds(lay, t.fontSize) : null;
    s.update(t.id, { onPath: undefined } as Partial<VNode>);
    if (b) s.setWorldMatrix(t.id, multiply(w, translate(b.x, b.y)));
  }
  if (list.length) s.commit('Remove from path');
  return list.length;
}
