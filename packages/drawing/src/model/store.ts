import { identity, invert, matrixToTransform, multiply, transformToMatrix, type Mat, type Transform } from '../math/matrix';
import { createDocument, createNode, nextRev, syncRevCounter } from './factory';
import { registerCorner } from '../geometry/corners';
import { keepMarkerInDoc, registerMarker } from '../geometry/markers';
import { normalizeLayers } from './layers';
import { isContainer, type ContainerNode, type Style, type VDocument, type VNode } from './types';

type Listener = (payload?: unknown) => void;
/** The world's own matrix, shared so cached child matrices can compare their parent's by identity. */
const ROOT_M: Mat = Object.freeze(identity()) as Mat;
export type StoreEvent = 'change' | 'selection' | 'structure' | 'load' | 'tool' | 'view' | 'status' | 'history' | 'notice';

/**
 * A frozen document state with structural sharing (VectorCraft keeps whole `Arc` trees; we keep one string per node):
 * the document's own fields as one string, and each node as its own string. A node that didn't change between two
 * states is the *same* string object in both, so an undo step costs only what the edit changed.
 */
export interface Frozen { meta: string; nodes: Map<string, string> }
interface Snapshot { label: string; data: Frozen }
export interface DocState { doc: VDocument; past: Snapshot[]; future: Snapshot[]; baseline: Frozen; selection: string[]; activeLayer: string | null; scope: string | null }

/**
 * An open document's whole state (document, undo history, selection) as one string, for tabs that aren't in front.
 * Undo steps share most of their node strings, so each distinct string is kept once and the steps refer to it by
 * number; `doc` is the document's own JSON (handed straight to the session autosave).
 */
export interface PackedState { doc: string; rest: string }
type PackedFrozen = [number, [string, number][]];
export function packState(st: DocState): PackedState {
  const table: string[] = [], index = new Map<string, number>();
  const ref = (str: string) => { let i = index.get(str); if (i === undefined) { i = table.length; table.push(str); index.set(str, i); } return i; };
  const fz = (f: Frozen): PackedFrozen => [ref(f.meta), [...f.nodes].map(([id, v]) => [id, ref(v)])];
  const snaps = (l: Snapshot[]) => l.map((x) => [x.label, fz(x.data)] as const);
  const rest = JSON.stringify({ t: table, p: snaps(st.past), f: snaps(st.future), b: fz(st.baseline), s: st.selection, a: st.activeLayer, c: st.scope });
  return { doc: JSON.stringify(st.doc), rest };
}
export function unpackState(p: PackedState): DocState {
  const r = JSON.parse(p.rest) as { t: string[]; p: [string, PackedFrozen][]; f: [string, PackedFrozen][]; b: PackedFrozen; s: string[]; a: string | null; c: string | null };
  const fz = ([m, ns]: PackedFrozen): Frozen => ({ meta: r.t[m], nodes: new Map(ns.map(([id, i]) => [id, r.t[i]])) });
  const snaps = (l: [string, PackedFrozen][]): Snapshot[] => l.map(([label, f]) => ({ label, data: fz(f) }));
  return { doc: JSON.parse(p.doc) as VDocument, past: snaps(r.p), future: snaps(r.f), baseline: fz(r.b), selection: r.s, activeLayer: r.a, scope: r.c };
}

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
  private baseline: Frozen;
  /** Per node: the object and rev its string in `baseline` was made from (the fast path: unchanged = reused). */
  private frozenFrom = new Map<string, { n: VNode; rev: number }>();
  /** Bumped by every tracked change (touch, insert, remove, move, undo, load): caches keyed on it stay valid while it holds. */
  version = 0;
  /** Listeners run once per animation frame however often their event fires (panels, bars: not the document itself). */
  private frameListeners = new Map<StoreEvent, Set<Listener>>();
  private frameQueued = new Set<StoreEvent>();
  private frameTimer = 0;
  private worldCache = new Map<string, { rev: number; tf: Transform; pm: Mat; m: Mat }>();

  /** `asIs`: only read (another app's converter, an export), so the document is neither tidied up nor kept for undo. */
  constructor(doc?: VDocument, asIs = false) {
    this.doc = doc ?? createDocument();
    if (asIs) {
      for (const [id, c] of Object.entries(this.doc.customCorners ?? {})) registerCorner(id, c);
      for (const [id, m] of Object.entries(this.doc.customMarkers ?? {})) registerMarker(id, m);
      this.activeLayer = null; this.baseline = { meta: '', nodes: new Map() };
      return;
    }
    normalizeLayers(this.doc);
    syncRevCounter(this.doc);
    this.activeLayer = this.firstLayer();
    this.baseline = this.freeze(null);
  }

  // ───────────── events ─────────────
  on(evt: StoreEvent, fn: Listener) {
    if (!this.listeners.has(evt)) this.listeners.set(evt, new Set());
    this.listeners.get(evt)!.add(fn);
    return () => this.listeners.get(evt)!.delete(fn);
  }
  /** Like `on`, but `fn` runs at most once per frame (a drag emits 'change' on every pointer move). */
  onFrame(evt: StoreEvent, fn: Listener) {
    if (!this.frameListeners.has(evt)) this.frameListeners.set(evt, new Set());
    this.frameListeners.get(evt)!.add(fn);
    return () => this.frameListeners.get(evt)!.delete(fn);
  }
  /**
   * Counts 'change' events that came without a tracked edit (no `touch` since the last one): something changed in
   * place, so views that keep pictures of the document (the canvas scene) draw again.
   */
  untracked = 0;
  private changeVer = -1;
  emit(evt: StoreEvent, payload?: unknown) {
    if (evt === 'change') { if (this.version === this.changeVer) this.untracked++; this.changeVer = this.version; }
    this.listeners.get(evt)?.forEach((fn) => fn(payload));
    if (this.frameListeners.get(evt)?.size) {
      this.frameQueued.add(evt);
      if (!this.frameTimer) this.frameTimer = typeof requestAnimationFrame !== 'undefined' ? requestAnimationFrame(() => this.flushFrame()) : +setTimeout(() => this.flushFrame(), 16);
    }
  }
  /** Run the per-frame listeners now (tests, or before reading what they draw). */
  flushFrame() {
    if (this.frameTimer) { if (typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(this.frameTimer); else clearTimeout(this.frameTimer); }
    this.frameTimer = 0;
    const evts = [...this.frameQueued];
    this.frameQueued.clear();
    for (const e of evts) this.frameListeners.get(e)?.forEach((fn) => fn());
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
  /**
   * Matrix from a node's local space to world (document) space. Cached per node and valid while its rev, its transform
   * object (edits replace it) and its parent's cached matrix (by identity) are the same: no strings built per call.
   */
  worldMatrix(id: string | null): Mat {
    if (!id || !this.doc.nodes[id]) return identity();
    return this.wm(id);
  }
  private wm(id: string | null): Mat {
    if (!id) return ROOT_M;
    const n = this.doc.nodes[id];
    if (!n) return ROOT_M;
    const pm = this.wm(n.parent);
    const hit = this.worldCache.get(id);
    if (hit && hit.rev === n.rev && hit.tf === n.transform && hit.pm === pm) return hit.m;
    const m = multiply(pm, transformToMatrix(n.transform));
    this.worldCache.set(id, { rev: n.rev, tf: n.transform, pm, m });
    return m;
  }

  parentWorld(id: string): Mat { return this.worldMatrix(this.doc.nodes[id]?.parent ?? null); }

  // ───────────── mutations ─────────────
  /**
   * The document's own settings (guides, measurements…) were edited in place during a drag: counts as an edit, so
   * the idle check after the last commit doesn't fold the half-done drag into that commit.
   */
  metaChanged() { this.version++; }
  private touch(id: string) {
    this.version++;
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
    if (style) { Store.beforeStyle?.(this, id, style); Store.linkGuard?.(this, style); n.style = { ...n.style, ...style }; Store.afterStyle?.(this, id, style); }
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

  /** Set by cloneown.ts: a style change to a clone keeps the changed properties as the clone's own. */
  static beforeStyle: ((store: Store, id: string, style: Partial<Style>) => void) | null = null;
  /** Set by the app: a style given to an object (Keep last used remembers it for new objects). */
  static afterStyle: ((store: Store, id: string, style: Partial<Style>) => void) | null = null;
  /** Set by core/globalcolors.ts: a paint given another color than its global color's loses the link. */
  static linkGuard: ((store: Store, style: Partial<Style>) => void) | null = null;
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
    // Nothing is moved into a locked layer (or out of one: what is in it can't be touched).
    if (parent && parent !== n.parent && (this.isLocked(parent) || this.inLockedLayer(id))) return;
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
    // The areas an object is drawn over the others of an Intertwine group in belong to that group.
    if (oldParent !== parent && n.weave) delete n.weave;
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
  /** The whole state as one string (saving, dirty checks, snapshots). */
  private serialize(): string {
    const { assets: _a, snapshots: _s, filePath: _f, ...rest } = this.doc;
    return JSON.stringify(rest);
  }
  /** The document's own fields as undo keeps them: not the grid (a view setting: Undo and Redo leave it as it is). */
  private metaString(): string {
    const { assets: _a, snapshots: _s, filePath: _f, nodes: _n, grid: _g, ...rest } = this.doc;
    return JSON.stringify(rest);
  }
  /**
   * Freeze the current state, sharing every node string with `prev` that didn't change. A node whose object and rev
   * are the ones `prev` was made from is reused without stringifying it (every tracked edit goes through `touch`,
   * which bumps the rev); `verify` stringifies them all (an edit made in place without `touch` still gets caught).
   */
  private freeze(prev: Frozen | null, verify = false): Frozen {
    const nodes = new Map<string, string>();
    for (const [id, n] of Object.entries(this.doc.nodes)) {
      const was = prev?.nodes.get(id), from = this.frozenFrom.get(id);
      if (!verify && was !== undefined && from && from.n === n && from.rev === n.rev) { nodes.set(id, was); continue; }
      const str = JSON.stringify(n);
      nodes.set(id, was === str ? was : str);
      this.frozenFrom.set(id, { n, rev: n.rev });
    }
    for (const id of this.frozenFrom.keys()) if (!nodes.has(id)) this.frozenFrom.delete(id);
    const meta = this.metaString();
    return { meta: prev && prev.meta === meta ? prev.meta : meta, nodes };
  }
  private same(a: Frozen, b: Frozen) {
    if (a === b) return true;
    if (a.meta !== b.meta || a.nodes.size !== b.nodes.size) return false;
    for (const [id, v] of a.nodes) if (b.nodes.get(id) !== v) return false;
    return true;
  }
  /** Debug: compare every commit's fast freeze against a full one (set localStorage `vf.checkHistory` = 1). */
  static checkHistory = typeof localStorage !== 'undefined' && localStorage.getItem('vf.checkHistory') === '1';
  private verifyTimer = 0;
  /**
   * Runs at the start of every commit, before the state is taken (Symmetry adds its mirrored copies of what was just
   * drawn here, so they are part of the same undo step). `isNew(id)`: the node didn't exist at the last commit.
   */
  readonly beforeCommit: ((label: string, isNew: (id: string) => boolean) => void)[] = [];
  private inBeforeCommit = false;
  /** The document keeps the custom markers an object uses (it may come from another document or an import). */
  private keepMarkers(id: string) {
    const st = this.doc.nodes[id]?.style;
    if (st) for (const k of [st.markerStart, st.markerMid, st.markerEnd]) keepMarkerInDoc(this, k);
  }

  commit(label: string) {
    for (const id of Object.keys(this.doc.nodes)) if (!this.baseline.nodes.has(id)) this.keepMarkers(id);
    if (this.beforeCommit.length && !this.inBeforeCommit) {
      this.inBeforeCommit = true;
      try { for (const f of this.beforeCommit) f(label, (id) => !this.baseline.nodes.has(id)); } finally { this.inBeforeCommit = false; }
    }
    const now = this.freeze(this.baseline);
    if (Store.checkHistory) {
      const full = this.freeze(this.baseline, true);
      if (!this.same(now, full)) console.error(`[history] "${label}" changed a node in place without touch()`);
    }
    if (this.same(now, this.baseline)) return;
    // A committed change (the document's own lists too: guides, measurements) counts as an edit for anything that
    // keeps derived data by version (snap targets).
    this.version++;
    this.past.push({ label, data: this.baseline });
    if (this.past.length > 200) this.past.shift();
    this.future = [];
    this.baseline = now;
    this.scheduleVerify();
    this.emit('status', `${label}`);
    this.emit('history');
  }
  /**
   * Safety net for edits made in place without `touch`: once idle, re-freeze everything and fix the latest state if a
   * node turns out to differ (the step before it keeps what it had). Costs one full stringify, off the hot path.
   */
  private scheduleVerify() {
    clearTimeout(this.verifyTimer);
    // Only while nothing has changed since the commit: a later tracked edit (a live preview waiting for OK / Cancel)
    // must not become part of the committed state.
    const v = this.version;
    this.verifyTimer = +setTimeout(() => { if (this.version !== v) return; const full = this.freeze(this.baseline, true); if (!this.same(full, this.baseline)) this.baseline = full; }, 400);
  }
  private thaw(f: Frozen): VDocument {
    const meta = JSON.parse(f.meta) as Omit<VDocument, 'nodes'>;
    // Nodes whose string is the one the current object was frozen from keep their object: caches keyed on it stay warm.
    const nodes: Record<string, VNode> = {};
    for (const [id, str] of f.nodes) {
      const cur = this.doc.nodes[id], from = this.frozenFrom.get(id);
      if (cur && from && from.n === cur && from.rev === cur.rev && this.baseline.nodes.get(id) === str) nodes[id] = cur;
      else { nodes[id] = JSON.parse(str) as VNode; this.frozenFrom.set(id, { n: nodes[id], rev: nodes[id].rev }); }
    }
    for (const id of [...this.frozenFrom.keys()]) if (!f.nodes.has(id)) this.frozenFrom.delete(id);
    return { ...(meta as VDocument), nodes };
  }
  /** Replace the document with a serialized state (a snapshot), as one undo step. Pictures and snapshots stay. */
  replaceWith(data: string, label: string) {
    const { assets, snapshots } = this.doc;
    this.doc = { ...(JSON.parse(data) as VDocument), assets, snapshots };
    normalizeLayers(this.doc);
    this.frozenFrom.clear();
    this.version++;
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
  /** Objects made since the last commit (not in the committed state yet). */
  newSinceCommit(): string[] { return Object.keys(this.doc.nodes).filter((id) => !this.baseline.nodes.has(id)); }
  /** Discard uncommitted changes (e.g. cancel a drag with Escape). */
  revert() { this.restore(this.baseline); }
  /** The undo steps' names, oldest first, and how many of them are done (the rest can be redone). */
  historyList(): { labels: string[]; index: number } {
    return { labels: [...this.past.map((x) => x.label), ...[...this.future].reverse().map((x) => x.label)], index: this.past.length };
  }
  /** Undo or redo until `index` steps are done (0: the document as it was opened). One history event at the end. */
  historyTo(index: number) {
    const total = this.past.length + this.future.length;
    index = Math.max(0, Math.min(total, Math.round(index)));
    if (index === this.past.length) return;
    // Walk the stacks like repeated undo / redo, then load the state once (restore compares with the old baseline).
    let at = this.baseline;
    while (this.past.length > index) { const st = this.past.pop()!; this.future.push({ label: st.label, data: at }); at = st.data; }
    while (this.past.length < index) { const st = this.future.pop()!; this.past.push({ label: st.label, data: at }); at = st.data; }
    this.restore(at);
    this.emit('status', `History: step ${index} of ${total}`);
    this.emit('history');
  }
  /** Forget every undo step (the document stays as it is). */
  clearHistory() { this.past = []; this.future = []; this.emit('history'); }
  canUndo() { return this.past.length > 0; }
  undoCount() { return this.past.length; }
  redoCount() { return this.future.length; }
  canRedo() { return this.future.length > 0; }
  /** Characters held by the history that no other state shares (shared node strings count once). */
  historyChars() {
    const seen = new Set<string>();
    let n = 0;
    for (const f of [...this.past.map((x) => x.data), ...this.future.map((x) => x.data), this.baseline]) {
      if (!seen.has(f.meta)) { seen.add(f.meta); n += f.meta.length; }
      for (const v of f.nodes.values()) if (!seen.has(v)) { seen.add(v); n += v.length; }
    }
    return n;
  }
  /** The committed state as it is now (changes on every commit, undo and redo): tells whether a step is still the last. */
  get head(): unknown { return this.baseline; }
  /** Take back the last step without offering it to Redo (a kept live preview going back to being a preview). */
  uncommit() {
    const s = this.past.pop();
    if (!s) return;
    this.restore(s.data);
    this.emit('history');
  }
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
  private restore(data: Frozen) {
    const { assets, snapshots, filePath, grid } = this.doc;
    this.doc = { ...this.thaw(data), assets, snapshots, filePath, ...(grid ? { grid } : {}) };
    this.baseline = data;
    this.version++;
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
    this.frozenFrom.clear(); this.version++;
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

  /** Runs on a document as it is opened (core/scale.ts takes leftover scales out of its transforms). */
  static settle: ((s: Store) => void) | null = null;

  load(doc: VDocument) {
    normalizeLayers(doc);
    this.doc = doc;
    syncRevCounter(doc);
    for (const [id, c] of Object.entries(doc.customCorners ?? {})) registerCorner(id, c);
    for (const [id, m] of Object.entries(doc.customMarkers ?? {})) registerMarker(id, m);
    for (const n of Object.values(doc.nodes)) this.keepMarkers(n.id);
    this.worldCache.clear();
    this.past = [];
    this.future = [];
    this.selection = [];
    this.scope = null;
    this.activeLayer = this.firstLayer();
    this.layerPicks.clear();
    this.frozenFrom.clear();
    Store.settle?.(this);
    this.version++;
    this.baseline = this.freeze(null);
    this.emit('load');
    this.emit('structure');
    this.emit('selection');
    this.emit('change');
  }

  /** Where new objects would go if nothing were locked: the entered group, the active layer, or the document. */
  private wantedParent(): string | null {
    if (this.scope && this.doc.nodes[this.scope]) return this.scope;
    if (this.activeLayer && this.doc.nodes[this.activeLayer]) return this.activeLayer;
    return null;
  }
  /**
   * The layer (or group) new objects would go in is locked: its name, else null. Drawing tools refuse to draw then
   * (Inkscape: “the current layer is locked”).
   */
  targetLocked(): string | null {
    const p = this.wantedParent();
    if (!p || !this.isLocked(p)) return null;
    const L = [p, ...this.ancestors(p)].find((a) => this.doc.nodes[a]?.locked);
    return this.doc.nodes[L ?? p]?.name ?? 'The layer';
  }
  private lockNoticeAt = 0;
  /**
   * Where new objects go: the entered group, the active layer, or the document itself (null) — layers are optional.
   * Never into a locked layer: anything added while the active layer is locked (a paste, an import, a placed symbol…)
   * goes into the topmost unlocked layer instead, made active, with a notice; when every layer is locked, a new layer.
   */
  insertionParent(): string | null {
    const p = this.wantedParent();
    if (!p || !this.isLocked(p)) return p;
    const locked = this.targetLocked()!;
    let L = [...this.doc.root].reverse().find((id) => { const n = this.doc.nodes[id]; return n?.type === 'layer' && !n.locked; }) ?? null;
    if (!L) {
      const count = Object.values(this.doc.nodes).filter((n) => n.type === 'layer').length;
      const layer = createNode({ type: 'layer', name: `Layer ${count + 1}` });
      this.insert(layer, null, this.doc.root.length);
      L = layer.id;
    }
    this.scope = null;
    this.activeLayer = L;
    const now = Date.now();
    if (now - this.lockNoticeAt > 1500) {
      this.lockNoticeAt = now;
      const msg = `“${locked}” is locked: added to “${this.doc.nodes[L]?.name}” instead`;
      this.emit('status', msg); this.emit('notice', msg);
    }
    this.emit('structure');
    return L;
  }
}

const invertSafe = (m: Mat) => invert(m);
const decompose = (m: Mat, px: number, py: number) => matrixToTransform(m, px, py);
