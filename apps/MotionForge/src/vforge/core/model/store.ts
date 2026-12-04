// MotionForge's stand-in for VectorForge's document store: just what the copied geometry code asks of it, over a
// parsed .vforge document (read only).
import { identity, multiply, transformToMatrix, type Mat } from '../math/matrix';
import type { VDocument, VNode } from './types';

export class Store {
  constructor(public doc: VDocument) {}
  get<T extends VNode = VNode>(id: string): T | undefined { return this.doc.nodes[id] as T | undefined; }
  /** Only used by selection helpers MotionForge doesn't call. */
  selection: string[] = [];
  parentWorld(id: string): Mat { return this.worldMatrix(this.doc.nodes[id]?.parent ?? null); }
  descendants(id: string): string[] { const out: string[] = []; const walk = (i: string) => { for (const c of ((this.doc.nodes[i] as { children?: string[] })?.children ?? [])) { out.push(c); walk(c); } }; walk(id); return out; }
  worldMatrix(id: string | null): Mat {
    let m = identity(), n = id ? this.doc.nodes[id] : undefined, guard = 0;
    while (n && guard++ < 128) { m = multiply(transformToMatrix(n.transform), m); n = n.parent ? this.doc.nodes[n.parent] : undefined; }
    return m;
  }
}
