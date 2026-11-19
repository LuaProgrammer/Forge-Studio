import { identity, invert, matrixToTransform, multiply, transformToMatrix, type Mat, type Transform } from '../math/matrix';
import { createDocument, nextRev, syncRevCounter } from './factory';
import { registerCorner } from '../geometry/corners';
import { normalizeLayers } from './layers';
import { isContainer, type ContainerNode, type Style, type VDocument, type VNode } from './types';

type Listener = (payload?: unknown) => void;
export type StoreEvent = 'change' | 'selection' | 'structure' | 'load' | 'tool' | 'view' | 'status' | 'history';

interface Snapshot { label: string; data: string }
export interface DocState { doc: VDocument; past: Snapshot[]; future: Snapshot[]; baseline: string; selection: string[]; activeLayer: string | null; scope: string | null }

/**
 * Single source of truth for the document, selection and undo history.
 * History stores serialized snapshots (assets excluded — they are immutable).
 */
export class Store {
  doc: VDocument;
  selection: string[] = [];
  activeLayer: string | null = null;
  /** Layers picked in the Layers panel (UI state, not part of undo): the Delete key and the panel's buttons act on them. */
  layerPicks = new Set<string>();
  /** Container the user has "entered" (double-click into a group). Clicks select its direct children. */
  scope: string | null = null;
  private listeners = new Map<StoreEvent, Set<Listener>>();
  private past: Snapshot[] = [];
  private future: Snapshot[] = [];
  private baseline: string;
  private worldCache = new Map<string, { rev: number; chain: string; m: Mat }>();

  constructor(doc?: VDocument) {
    this.doc = doc ?? createDocument();
    normalizeLayers(this.doc);
    syncRevCounter(this.doc);
    this.activeLayer = this.firstLayer();
    this.baseline = this.serialize();
  }

  // ───────────── events ─────────────
  on(evt: StoreEvent, fn: Listener) {
    if (!this.listeners.has(evt)) this.listeners.set(evt, new Set());
    this.listeners.get(evt)!.add(fn);
    return () => this.listeners.get(evt)!.delete(fn);
  }
  emit(evt: StoreEvent, payload?: unknown) {
    this.listeners.get(evt)?.forEach((fn) => fn(payload));
  }

  // ───────────── queries ─────────────
  get<T extends VNode = VNode>(id: string | null | undefined): T | undefined {
    return id ? (this.doc.nodes[id] as T | undefined) : undefined;
  }
  childrenOf(id: string | null): string[] {
    if (id === null) return this.doc.root;
    const n = this.doc.nodes[id];
    return isContainer(n) ? n.children : [];
  }
  ancestors(id: string): string[] {
    const out: string[] = [];
    let p = this.doc.nodes[id]?.parent ?? null;
    while (p) { out.push(p); p = this.doc.nodes[p]?.parent ?? null; }
    return out;
  }
  isAncestor(anc: string, id: string) { return this.ancestors(id).includes(anc); }
  layerOf(id: string): string | null {
    const chain = [id, ...this.ancestors(id)];
    for (let i = chain.length - 1; i >= 0; i--) if (this.doc.nodes[chain[i]]?.type === 'layer') return chain[i];
    return null;
  }
  /** The layer containing a node (layers are never nested). */
  nearestLayer(id: string): string | null {
    for (const a of [id, ...this.ancestors(id)]) if (this.doc.nodes[a]?.type === 'layer') return a;
    return null;
  }
  descendants(id: string, out: string[] = []): string[] {
    for (const c of this.childrenOf(id)) { out.push(c); this.descendants(c, out); }
    return out;
  }
  /** Effective visibility / lock (inherited from ancestors). */
  isVisible(id: string) { return [id, ...this.ancestors(id)].every((a) => this.doc.nodes[a]?.visible !== false); }
  isLocked(id: string) { return [id, ...this.ancestors(id)].some((a) => this.doc.nodes[a]?.locked); }
  /** Inside a locked layer: nothing in it can be selected or edited until the layer is unlocked. */
  inLockedLayer(id: string) { const L = this.layerOf(id); return !!L && L !== id && !!this.doc.nodes[L]?.locked; }

  /** Paint order (bottom → top) of every node. */
  orderedIds(): string[] {
    const out: string[] = [];
    const walk = (ids: string[]) => { for (const id of ids) { out.push(id); walk(this.childrenOf(id)); } };
    walk(this.doc.root);
    return out;
  }

  localMatrix(id: string): Mat {
    const n = this.doc.nodes[id];
    return n ? transformToMatrix(n.transform) : identity();
  }
  /** Matrix from a node's local space to world (document) space. Cached by rev chain. */
  worldMatrix(id: string | null): Mat {
    if (!id) return identity();
    const n = this.doc.nodes[id];
    if (!n) return identity();
    const parentM = this.worldMatrix(n.parent);
    const chain = n.parent ? this.chainKey(n.parent) : '';
    const hit = this.worldCache.get(id);
    if (hit && hit.rev === n.rev && hit.chain === chain) return hit.m;
    const m = multiply(parentM, transformToMatrix(n.transform));
    this.worldCache.set(id, { rev: n.rev, chain, m });
    return m;
  }
  private chainKey(id: string): string {
    let k = '';
    let p: string | null = id;
    while (p) { const n: VNode | undefined = this.doc.nodes[p]; if (!n) break; k += `${p}:${n.transform.x},${n.transform.y},${n.transform.rotation},${n.transform.scaleX},${n.transform.scaleY},${n.transform.pivotX},${n.transform.pivotY}|`; p = n.parent; }
    return k;
  }
  parentWorld(id: string): Mat { return this.worldMatrix(this.doc.nodes[id]?.parent ?? null); }

  // ───────────── mutations ─────────────
  private touch(id: string) {
    const rev = nextRev();
    let cur: string | null = id;
    while (cur) { const n: VNode | undefined = this.doc.nodes[cur]; if (!n) break; n.rev = rev; cur = n.parent; }
  }

  update<T extends VNode>(id: string, patch: Partial<Omit<T, 'transform' | 'style'>> & { transform?: Partial<Transform>; style?: Partial<Style> }, silent = false) {
    const n = this.doc.nodes[id];
    if (!n) return;
    const { transform, style, ...rest } = patch;
    Object.assign(n, rest);
    if (transform) n.transform = { ...n.transform, ...transform };
    if (style) n.style = { ...n.style, ...style };
    this.touch(id);
    if (!silent) this.emit('change');
  }

  /** Mark a node changed after in-place mutation of nested data (e.g. path anchors). */
  changed(id: string) { this.touch(id); this.emit('change'); }

  insert(node: VNode, parent: string | null, index?: number) {
    this.doc.nodes[node.id] = node;
    node.parent = parent;
    const list = parent ? (this.doc.nodes[parent] as ContainerNode).children : this.doc.root;
    list.splice(index ?? list.length, 0, node.id);
    if (parent) this.touch(parent);
    this.touch(node.id);
    this.emit('structure');
    this.emit('change');
  }

  /** Detach from parent list (node and subtree stay in the node table). */
  private detach(id: string) {
    const n = this.doc.nodes[id];
    if (!n) return;
    const list = n.parent ? (this.doc.nodes[n.parent] as ContainerNode | undefined)?.children : this.doc.root;
    if (list) { const i = list.indexOf(id); if (i >= 0) list.splice(i, 1); }
    if (n.parent) this.touch(n.parent);
  }

  /** Take a node out of the layer tree but keep it (symbol masters live like this). */
  stash(id: string) {
    const n = this.doc.nodes[id];
    if (!n) return;
    this.detach(id);
    n.parent = null;
    this.worldCache.clear();
    this.selection = this.selection.filter((s) => s !== id);
    this.emit('structure');
  }

  /** Set by commands.ts: clones of something being removed become plain copies. */
  static beforeRemove: ((store: Store, id: string) => void) | null = null;
  remove(id: string) {
    const n = this.doc.nodes[id];
    if (!n) return;
    Store.beforeRemove?.(this, id);
    this.detach(id);
    for (const d of this.descendants(id)) delete this.doc.nodes[d];
    delete this.doc.nodes[id];
    this.selection = this.selection.filter((s) => this.doc.nodes[s]);
    if (this.activeLayer && !this.doc.nodes[this.activeLayer]) this.activeLayer = this.firstLayer();
    for (const id of [...this.layerPicks]) if (!this.doc.nodes[id]) this.layerPicks.delete(id);
    if (this.scope && !this.doc.nodes[this.scope]) this.scope = null;
    this.emit('structure');
    this.emit('change');
  }
  /** The first layer, or null when the document has none (layers are optional). */
  firstLayer(): string | null { return this.doc.root.find((id) => this.doc.nodes[id]?.type === 'layer') ?? null; }

  /** Re-parent keeping the node's world-space appearance. */
  move(id: string, parent: string | null, index?: number, keepWorld = true) {
    const n = this.doc.nodes[id];
    if (!n || (parent && (parent === id || this.isAncestor(id, parent)))) return;
    const world = this.worldMatrix(id);
    const oldParent = n.parent;
    const oldList = oldParent ? (this.doc.nodes[oldParent] as ContainerNode).children : this.doc.root;
    const oldIndex = oldList.indexOf(id);
    this.detach(id);
    const list = parent ? (this.doc.nodes[parent] as ContainerNode).children : this.doc.root;
    let idx = index ?? list.length;
    if (oldParent === parent && index !== undefined && oldIndex < index) idx--;
    list.splice(Math.max(0, Math.min(idx, list.length)), 0, id);
    n.parent = parent;
    if (keepWorld && oldParent !== parent) {
      const pw = this.worldMatrix(parent);
      this.setWorldMatrix(id, world, pw);
    }
    this.touch(id);
    this.emit('structure');
    this.emit('change');
  }

  setWorldMatrix(id: string, world: Mat, parentWorld = this.parentWorld(id)) {
    const n = this.doc.nodes[id];
    if (!n) return;
    // local = inv(parentWorld) · world
    const inv = invertSafe(parentWorld);
    const local = multiply(inv, world);
    n.transform = decompose(local, n.transform.pivotX, n.transform.pivotY);
    this.touch(id);
  }

  setSelection(ids: string[], emit = true) {
    const uniq = [...new Set(ids)].filter((id) => this.doc.nodes[id] && !this.inLockedLayer(id));
    this.selection = uniq;
    if (uniq.length) {
      const last = uniq[uniq.length - 1];
      // Selecting objects lets go of picked layers; an object outside any layer makes "no layer" the active spot.
      this.layerPicks.clear();
      this.activeLayer = this.nearestLayer(last);
    }
    if (emit) this.emit('selection');
  }

  // ───────────── history ─────────────
  private serialize(): string {
    const { assets: _a, snapshots: _s, filePath: _f, ...rest } = this.doc;
    return JSON.stringify(rest);
  }
  commit(label: string) {
    const now = this.serialize();
    if (now === this.baseline) return;
    this.past.push({ label, data: this.baseline });
    if (this.past.length > 200) this.past.shift();
    this.future = [];
    this.baseline = now;
    this.emit('status', `${label}`);
    this.emit('history');
  }
  /** Replace the document with a serialized state (a snapshot), as one undo step. Pictures and snapshots stay. */
  replaceWith(data: string, label: string) {
    const { assets, snapshots } = this.doc;
    this.doc = { ...(JSON.parse(data) as VDocument), assets, snapshots };
    normalizeLayers(this.doc);
    this.worldCache.clear();
    this.selection = [];
    if (this.activeLayer && !this.doc.nodes[this.activeLayer]) this.activeLayer = this.firstLayer();
    this.scope = null;
    this.emit('structure');
    this.emit('change');
    this.commit(label);
  }
  /** Text of the document as undo stores it (no pictures, no snapshots). */
  stateText() { return this.serialize(); }
  /** Discard uncommitted changes (e.g. cancel a drag with Escape). */
  revert() { this.restore(this.baseline); }
  canUndo() { return this.past.length > 0; }
  undoCount() { return this.past.length; }
  redoCount() { return this.future.length; }
  canRedo() { return this.future.length > 0; }
  undo() {
    const s = this.past.pop();
    if (!s) return;
    this.future.push({ label: s.label, data: this.baseline });
    this.restore(s.data);
    this.emit('status', `Undo ${s.label}`);
    this.emit('history');
  }
  redo() {
    const s = this.future.pop();
    if (!s) return;
    this.past.push({ label: s.label, data: this.baseline });
    this.restore(s.data);
    this.emit('status', `Redo ${s.label}`);
    this.emit('history');
  }
  private restore(data: string) {
    const { assets, snapshots, filePath } = this.doc;
    this.doc = { ...(JSON.parse(data) as VDocument), assets, snapshots, filePath };
    this.baseline = data;
    this.worldCache.clear();
    this.selection = this.selection.filter((id) => this.doc.nodes[id]);
    if (this.activeLayer && !this.doc.nodes[this.activeLayer]) this.activeLayer = this.firstLayer();
    if (this.scope && !this.doc.nodes[this.scope]) this.scope = null;
    this.emit('structure');
    this.emit('selection');
    this.emit('change');
  }

  /** Everything that belongs to one open document (for document tabs). */
  getState(): DocState {
    return { doc: this.doc, past: this.past, future: this.future, baseline: this.baseline, selection: this.selection, activeLayer: this.activeLayer, scope: this.scope };
  }
  /** Swap in another open document with its own history and selection. */
  setState(st: DocState) {
    this.doc = st.doc; this.past = st.past; this.future = st.future; this.baseline = st.baseline;
    this.selection = st.selection; this.activeLayer = st.activeLayer; this.scope = st.scope;
    syncRevCounter(this.doc);
    this.worldCache.clear();
    this.emit('load', { switch: true });
    this.emit('structure');
    this.emit('selection');
    this.emit('change');
  }
  /** True when the document differs from what was last marked clean. */
  isDirty(clean: string | null) { return clean === null ? this.past.length > 0 : this.serialize() !== clean; }
  /** Serialized form used to remember the saved state. */
  snapshotText() { return this.serialize(); }

  load(doc: VDocument) {
    normalizeLayers(doc);
    this.doc = doc;
    syncRevCounter(doc);
    for (const [id, c] of Object.entries(doc.customCorners ?? {})) registerCorner(id, c);
    this.worldCache.clear();
    this.past = [];
    this.future = [];
    this.selection = [];
    this.scope = null;
    this.activeLayer = this.firstLayer();
    this.layerPicks.clear();
    this.baseline = this.serialize();
    this.emit('load');
    this.emit('structure');
    this.emit('selection');
    this.emit('change');
  }

  /** Where new objects go: the entered group, the active layer, or the document itself (null) — layers are optional. */
  insertionParent(): string | null {
    if (this.scope && this.doc.nodes[this.scope]) return this.scope;
    if (this.activeLayer && this.doc.nodes[this.activeLayer]) return this.activeLayer;
    return null;
  }
}

const invertSafe = (m: Mat) => invert(m);
const decompose = (m: Mat, px: number, py: number) => matrixToTransform(m, px, py);
