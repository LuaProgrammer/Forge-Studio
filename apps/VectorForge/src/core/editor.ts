import type { Rect, Vec } from './math/matrix';
import { Store } from './model/store';
import { Viewport } from './viewport';
import { Renderer } from './renderer/renderer';
import { Snapper, type SnapDistance, type SnapLine } from './snapping/snapper';
import { worldBounds, selectionBounds } from './geometry/compute';
import type { VNode } from './model/types';

export type ToolId = 'select' | 'direct' | 'pen' | 'rect' | 'ellipse' | 'text' | 'builder';

export interface PointerInfo {
  screen: Vec;
  world: Vec;
  shift: boolean;
  alt: boolean;
  ctrl: boolean;
  button: number;
  clicks: number;
  native: PointerEvent | MouseEvent;
}

export interface Tool {
  id: ToolId;
  cursor: string;
  hint: string;
  activate?(): void;
  deactivate?(): void;
  down?(e: PointerInfo): void;
  move?(e: PointerInfo, dragging: boolean): void;
  up?(e: PointerInfo): void;
  dblclick?(e: PointerInfo): void;
  key?(e: KeyboardEvent): boolean;
  /** Draw in device pixels (ctx has identity transform, dpr already applied by caller via `editor.dpr`). */
  overlay?(ctx: CanvasRenderingContext2D): void;
  /** True while a gesture is in progress (blocks undo, etc.). */
  busy?(): boolean;
}

export interface Overlay { lines: SnapLine[]; distances: SnapDistance[]; marquee: Rect | null }

/** Shared editor context handed to tools and UI. */
export class Editor {
  readonly viewport = new Viewport();
  readonly renderer: Renderer;
  readonly snapper: Snapper;
  readonly tools = new Map<ToolId, Tool>();
  tool!: Tool;
  hoverId: string | null = null;
  overlay: Overlay = { lines: [], distances: [], marquee: null };
  dpr = 1;
  /** Multi-selection pivot (world). Reset when the selection changes. */
  selectionPivot: Vec | null = null;
  outlineMode = false;
  showPixelGrid = true;
  sliceEditing = false;
  private hitCtx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
  private renderQueued = false;
  onRender: () => void = () => {};
  editText: (id: string, isNew: boolean) => void = () => {};
  setCursor: (c: string) => void = () => {};

  constructor(readonly store: Store) {
    this.renderer = new Renderer(store, () => this.requestRender());
    this.snapper = new Snapper(store);
    this.hitCtx = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1).getContext('2d')! : document.createElement('canvas').getContext('2d')!;
    store.on('change', () => this.requestRender());
    store.on('selection', () => { this.selectionPivot = null; this.requestRender(); });
  }

  register(tool: Tool) { this.tools.set(tool.id, tool); }

  setTool(id: ToolId) {
    const next = this.tools.get(id);
    if (!next || next === this.tool) return;
    this.tool?.deactivate?.();
    this.tool = next;
    this.overlay = { lines: [], distances: [], marquee: null };
    next.activate?.();
    this.setCursor(next.cursor);
    this.store.emit('tool', id);
    this.store.emit('status', next.hint);
    this.requestRender();
  }

  requestRender() {
    if (this.renderQueued) return;
    this.renderQueued = true;
    requestAnimationFrame(() => { this.renderQueued = false; this.onRender(); });
  }

  status(msg: string) { this.store.emit('status', msg); }

  /** Atomic hit units: leaves plus booleans/radials (whose children are not individually hittable on canvas). */
  hitLeaf(world: Vec, filter?: (id: string) => boolean): string | null {
    const s = this.store;
    const tol = 4 / this.viewport.zoom;
    const units: string[] = [];
    const walk = (ids: string[]) => {
      for (const id of ids) {
        const n = s.get(id);
        if (!n || !n.visible || n.locked) continue;
        if (n.type === 'layer' || n.type === 'group') walk(n.children);
        else units.push(id);
      }
    };
    walk(s.doc.root);
    for (let i = units.length - 1; i >= 0; i--) {
      const id = units[i];
      if (filter && !filter(id)) continue;
      const b = worldBounds(s, id);
      if (!b || world.x < b.x - tol || world.x > b.x + b.w + tol || world.y < b.y - tol || world.y > b.y + b.h + tol) continue;
      if (this.renderer.hit(this.hitCtx, id, world, tol)) return id;
    }
    return null;
  }

  /** Map a hit leaf to the node that should be selected given the current group scope. */
  selectable(leaf: string, deep = false): string {
    const s = this.store;
    if (deep) return leaf;
    const chain = [leaf, ...s.ancestors(leaf)]; // leaf → root
    if (s.scope) {
      const i = chain.indexOf(s.scope);
      if (i > 0) return chain[i - 1];
      s.scope = null;
    }
    // Topmost ancestor that isn't a layer.
    for (let i = chain.length - 1; i >= 0; i--) if (s.get(chain[i])?.type !== 'layer') return chain[i];
    return leaf;
  }

  hit(world: Vec, deep = false): string | null {
    const leaf = this.hitLeaf(world);
    return leaf ? this.selectable(leaf, deep) : null;
  }

  selectionBounds(): Rect | null { return selectionBounds(this.store); }

  /** Nodes selectable at the current scope (for marquee). */
  selectableNodes(): string[] {
    const s = this.store;
    const out: string[] = [];
    const scopeChildren = s.scope ? s.childrenOf(s.scope) : null;
    if (scopeChildren) return scopeChildren.filter((id) => s.isVisible(id) && !s.isLocked(id));
    for (const id of s.doc.root) {
      const n = s.get(id) as VNode;
      if (!n.visible || n.locked) continue;
      if (n.type === 'layer') out.push(...n.children.filter((c) => s.get(c)?.visible && !s.get(c)?.locked));
      else out.push(id);
    }
    return out;
  }
}
