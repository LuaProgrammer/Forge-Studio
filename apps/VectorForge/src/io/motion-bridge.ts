import { apply, type Mat } from '@forge/drawing/math/matrix';
import type { Store } from '@forge/drawing/model/store';
import type { Anchor, VNode } from '@forge/drawing/model/types';
import { localBounds, nodeGeometry, radialInstances } from '@forge/drawing/geometry/compute';
import { pathToSVG } from '@forge/drawing/geometry/path';
import { topLevelSelection } from '@forge/drawing/commands';

export const CHANNEL = 'creative-suite-sync';

/**
 * Interchange format for the Motion (After Effects / Cavalry style) PWA.
 * Keeps the full layer hierarchy, explicit transforms + pivots (anchor points),
 * and vector paths both as SVG `d` and as editable anchor arrays.
 */
export interface MotionNode {
  id: string;
  name: string;
  type: VNode['type'];
  visible: boolean;
  locked: boolean;
  transform: { x: number; y: number; rotation: number; scaleX: number; scaleY: number; pivotX: number; pivotY: number };
  /** Pivot in world (document) space — the After Effects "anchor point" position. */
  anchorPoint: { x: number; y: number };
  worldMatrix: Mat;
  bounds: { x: number; y: number; w: number; h: number } | null;
  style: VNode['style'];
  path?: { d: string; subpaths: { closed: boolean; nodes: Anchor[] }[] };
  shape?: Record<string, unknown>;
  image?: { src: string; w: number; h: number };
  slice?: VNode['slice'];
  children?: MotionNode[];
}

export interface MotionPayload {
  format: 'creative-suite/vector';
  version: 1;
  source: 'VectorForge';
  timestamp: number;
  document: { name: string; width: number; height: number };
  layers: MotionNode[];
}

function toMotion(store: Store, id: string, includeAssets: boolean): MotionNode | null {
  const n = store.get(id);
  if (!n) return null;
  const wm = store.worldMatrix(id);
  const geom = nodeGeometry(store, id);
  const out: MotionNode = {
    id: n.id, name: n.name, type: n.type, visible: n.visible, locked: n.locked,
    transform: { ...n.transform },
    anchorPoint: apply(wm, { x: n.transform.pivotX, y: n.transform.pivotY }),
    worldMatrix: wm,
    bounds: localBounds(store, id),
    style: n.style,
    slice: n.slice,
  };
  if (geom) out.path = { d: pathToSVG(geom), subpaths: geom };
  switch (n.type) {
    case 'rect': out.shape = { kind: 'rect', w: n.w, h: n.h, radius: n.radius }; break;
    case 'ellipse': out.shape = { kind: 'ellipse', w: n.w, h: n.h }; break;
    case 'text': out.shape = { kind: 'text', text: n.text, fontSize: n.fontSize, fontFamily: n.fontFamily, fontWeight: n.fontWeight, align: n.align, lineHeight: n.lineHeight }; break;
    case 'boolean': out.shape = { kind: 'boolean', op: n.op }; break;
    case 'radial': out.shape = { kind: 'radial', ...n.params, instances: n.params.mode === 'clone' ? radialInstances(store, n) : undefined }; break;
    case 'image': out.image = { src: includeAssets ? store.doc.assets[n.asset] ?? '' : `asset:${n.asset}`, w: n.w, h: n.h }; break;
  }
  if ('children' in n) out.children = n.children.map((c) => toMotion(store, c, includeAssets)).filter((x): x is MotionNode => !!x);
  return out;
}

export function buildMotionPayload(store: Store, ids?: string[], includeAssets = true): MotionPayload {
  const roots = ids?.length ? ids : store.doc.root;
  return {
    format: 'creative-suite/vector',
    version: 1,
    source: 'VectorForge',
    timestamp: Date.now(),
    document: { name: store.doc.name, width: store.doc.width, height: store.doc.height },
    layers: roots.map((id) => toMotion(store, id, includeAssets)).filter((x): x is MotionNode => !!x),
  };
}

/** Ctrl+Shift+C — copy selection (or whole document) as Motion JSON. */
export async function copyMotionJSON(store: Store): Promise<number> {
  const ids = topLevelSelection(store);
  const json = JSON.stringify(buildMotionPayload(store, ids.length ? ids : undefined));
  await navigator.clipboard.writeText(json);
  return json.length;
}

/** Live BroadcastChannel emitter: other suite apps on the same origin receive document updates. */
export class MotionBridge {
  private ch: BroadcastChannel | null = null;
  private timer = 0;
  enabled = true;

  constructor(private store: Store) {
    if (typeof BroadcastChannel === 'undefined') return;
    this.ch = new BroadcastChannel(CHANNEL);
    this.ch.onmessage = (e: MessageEvent) => {
      const msg = e.data as { type?: string; ids?: string[] };
      if (msg?.type === 'request-sync') this.send('vectorforge/sync', msg.ids);
    };
    store.on('change', () => this.schedule());
    store.on('selection', () => this.ch?.postMessage({ type: 'vectorforge/selection', ids: store.selection }));
    this.ch.postMessage({ type: 'vectorforge/hello', document: store.doc.name });
  }

  private schedule() {
    if (!this.enabled || !this.ch) return;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.send('vectorforge/update'), 250);
  }

  send(type: string, ids?: string[]) {
    // Assets are referenced by id on the live channel to keep messages small.
    this.ch?.postMessage({ type, payload: buildMotionPayload(this.store, ids, false) });
  }
}
