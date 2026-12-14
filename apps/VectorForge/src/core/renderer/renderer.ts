import { frameGeometry } from '../frames';
import { invert, multiply, transformRect, transformToMatrix, type Mat } from '../math/matrix';
import { orderParts, strokeUnder } from '../model/paintorder';
import type { Store } from '../model/store';
import type { BlendMode, Paint, TextNode, VNode, WidthPoint } from '../model/types';
import { hasFill, hasStroke, widestStroke } from '../model/types';
import { markerParts, markerSpots, markerMatrix, markerShift } from '../geometry/markers';
import { cloneDepth, geomKey, inkGeometry, metaballOf, metaballStyle, textBaseline, textHasEffects, leafWorldBounds, localBounds, nodeGeometry, radialInstances, worldBounds } from '../geometry/compute';
import { textGlyphs, type GlyphRun, type TextGlyphs } from '../geometry/textglyphs';
import { drawHalftone, hardMask } from '../paint/halftone';
import { isGradX } from '../paint/gradx';
import { widthOutline } from '../geometry/width';
import { toPath2D, tracePath } from '../geometry/path';
import { withCloneStyles, wrapperStyle } from '../cloneown';
import { isIntertwine, raisedCopies } from '../weave';
import { fillLayers, onPaintReady, paintOpacity, paintStyle, strokeLayers, type PaintEnv } from './paint';
import { fxBlur, fxChangesGeometry, fxGeometry, fxReach, fxShadow, type PaintFx } from '../paint/paintfx';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const BLEND: Record<BlendMode, GlobalCompositeOperation> = {
  normal: 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten',
  'color-dodge': 'color-dodge', 'color-burn': 'color-burn', 'hard-light': 'hard-light', 'soft-light': 'soft-light',
  difference: 'difference', exclusion: 'exclusion', hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity',
};

export interface DrawOptions {
  /** Draw only these subtrees (plus ancestors' transforms); used for exports. */
  only?: Set<string>;
  /** Ignore `visible: false` for these ids. */
  hidden?: Set<string>;
  outlineMode?: boolean;
  /** Leave these out (and what's inside them). */
  skip?: Set<string>;
  /**
   * Viewport culling (VectorCraft's renderer culls by bounds): world-space rectangle of what can be seen. Objects whose
   * painted bounds miss it aren't drawn. Only valid where objects draw at their own place in the world, so clones,
   * radial copies and other re-placed drawings drop it.
   */
  cull?: { x: number; y: number; w: number; h: number };
}

/** Run `op` for each of a text's runs, the context set up for its letters (`m`: the text's own matrix). */
function eachRun(ctx: Ctx, m: Mat, T: TextGlyphs, op: (r: GlyphRun) => void) {
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = T.align;
  if ('letterSpacing' in ctx) (ctx as unknown as { letterSpacing: string }).letterSpacing = `${T.letterSpacing}px`;
  for (const r of T.runs) {
    ctx.setTransform(...(r.m ? multiply(m, r.m) : m));
    ctx.font = r.font;
    op(r);
  }
  ctx.setTransform(...m);
}

/** How far past its own outline a text, or any object's fill and stroke effects, can paint (local units). */
function paintExtra(n: VNode, bounds: { w: number; h: number } | null): number {
  const st = n.style, size = bounds ? Math.max(bounds.w, bounds.h) : 0;
  const lists = [st.fillFx, st.strokeFx, ...(st.fills ?? []).map((f) => f.fx), ...(st.strokes ?? []).map((f) => f.fx)];
  // Letters overhang their box (italics, tall accents).
  return Math.max(0, ...lists.map((l) => fxReach(l, size))) + (n.type === 'text' ? n.fontSize * 0.5 : 0);
}

/** Whether a context draws on the CPU (made with willReadFrequently), so layers made for it can match. */
function softwareCtx(ctx: Ctx): boolean {
  try { return !!(ctx as CanvasRenderingContext2D).getContextAttributes?.().willReadFrequently; } catch { return false; }
}

/** A cheap fingerprint of a picture's data (its length and characters sampled along it): tells a redrawn picture apart. */
function picSig(src: string): string {
  let h = src.length;
  const step = Math.max(1, Math.floor(src.length / 97));
  for (let i = 0; i < src.length; i += step) h = (Math.imul(h, 31) + src.charCodeAt(i)) | 0;
  return String(h);
}

/** Scene renderer: draws the document tree with Canvas 2D using cached Path2D objects. */
export class Renderer {
  private paths = new Map<string, { rev: string | number; p: Path2D }>();
  private images = new Map<string, HTMLImageElement>();

  constructor(private store: Store, private onAsync: () => void = () => {}) { onPaintReady(() => this.onAsync()); }
  /** Bounds and pictures a pattern / image paint needs. */
  private env(n: VNode): PaintEnv { return { bounds: localBounds(this.store, n.id), assets: this.store.doc.assets }; }

  /** Forget cached paths (another document was swapped in). */
  clearCaches() { this.paths.clear(); }
  /** Another document came to the front: let go of what was cached for the one before (paths, pictures). */
  forgetOthers(assets: Record<string, string>) {
    this.paths.clear(); this.widthCache.clear();
    for (const id of [...this.images.keys()]) if (!(id in assets)) this.images.delete(id);
  }

  /**
   * A picture, decoded once. A picture whose data changed (the 3D render redrawn while a setting is dragged) loads
   * again; the old one keeps showing until the new one is ready, so nothing flickers.
   */
  image(assetId: string): HTMLImageElement | null {
    const src = this.store.doc.assets[assetId];
    let img = this.images.get(assetId);
    if (img && src && img.dataset.src !== picSig(src)) {
      const next = this.loading.get(assetId);
      if (!next || next.dataset.src !== picSig(src)) {
        const fresh = new Image();
        fresh.decoding = 'async';
        fresh.dataset.src = picSig(src);
        fresh.onload = () => { if (this.loading.get(assetId) === fresh) { this.loading.delete(assetId); this.images.set(assetId, fresh); this.onAsync(); } };
        fresh.src = src;
        this.loading.set(assetId, fresh);
      }
      return img.complete && img.naturalWidth ? img : null;
    }
    if (!img) {
      if (!src || typeof Image === 'undefined') return null;
      img = new Image();
      img.decoding = 'async';
      img.dataset.src = picSig(src);
      img.onload = () => this.onAsync();
      img.src = src;
      this.images.set(assetId, img);
    }
    return img.complete && img.naturalWidth ? img : null;
  }
  private loading = new Map<string, HTMLImageElement>();

  /** The pictures loaded for drawing: how many, and what they take once decoded (width × height × 4 bytes each). */
  imageStats() {
    let bytes = 0, count = 0;
    for (const im of this.images.values()) if (im.complete && im.naturalWidth) { bytes += im.naturalWidth * im.naturalHeight * 4; count++; }
    return { bytes, count };
  }

  path2D(id: string): Path2D | null {
    const n = this.store.get(id);
    if (!n) return null;
    const key0 = geomKey(this.store, id), key = n.type === 'group' && n.frame ? `${key0}|${n.frame.w},${n.frame.h},${n.frame.radius ?? 0}` : key0;
    const hit = this.paths.get(id);
    if (hit && hit.rev === key) return hit.p;
    const d = n.type === 'group' && n.frame ? frameGeometry(n.frame) : nodeGeometry(this.store, id);
    if (!d) return null;
    const p = toPath2D(d);
    this.paths.set(id, { rev: key, p });
    return p;
  }

  /** Render a list of sibling subtrees with `base` = world→device matrix. */
  draw(ctx: Ctx, base: Mat, ids: string[] = this.store.doc.root, opts: DrawOptions = {}) {
    for (const id of ids) this.drawNode(ctx, id, base, opts, !!opts.only?.has(id));
  }

  private drawNode(ctx: Ctx, id: string, parentM: Mat, opts: DrawOptions, included: boolean) {
    const n = this.store.get(id);
    if (!n) return;
    if (!n.visible && !opts.hidden?.has(id)) return;
    if (opts.skip?.has(id)) return;
    const inc = included || !opts.only || opts.only.has(id);
    if (opts.only && !inc && !this.containsAny(id, opts.only)) return;
    // A clone's excluded opacity / blur are drawn on its original (see cloneown.ts), not again around it.
    const st = wrapperStyle(n);
    if (opts.cull && n.type !== 'layer' && n.type !== 'group' && n.type !== 'radial' && n.type !== 'clone' && !n.effects?.length) {
      const b = leafWorldBounds(this.store, id);
      if (b) {
        // What paints outside the outline: the stroke (miters, markers) and blur, in world units.
        const pm = this.store.worldMatrix(id), k = Math.sqrt(Math.abs(pm[0] * pm[3] - pm[1] * pm[2])) || 1;
        const pad = k * ((hasStroke(st) ? widestStroke(st) * Math.max(st.miterLimit || 4, 2 + (st.markerScale ?? 0) * 4) + markerShift(st.markerAdjust) : 0) + 3 * Math.max(st.blur || 0, st.blurY ?? 0) + paintExtra(n, localBounds(this.store, id))) + 1;
        const c = opts.cull;
        if (b.x - pad > c.x + c.w || b.x + b.w + pad < c.x || b.y - pad > c.y + c.h || b.y + b.h + pad < c.y) return;
      }
    }
    const m = multiply(parentM, transformToMatrix(n.transform));
    const container = n.type === 'group' || n.type === 'layer' || (n.type === 'radial' && n.params.mode === 'clone');
    // A see-through object with both a fill and a stroke is drawn whole first and faded after, so its stroke doesn't
    // show over its own fill (groups always are, so their objects don't show through each other).
    const both = hasFill(st) && hasStroke(st) && st.strokeWidth > 0;
    if (st.halftone?.on && inc && !opts.outlineMode && typeof OffscreenCanvas !== 'undefined') { this.drawHalftoneNode(ctx, n, m, opts, inc); return; }
    const needsLayer = !opts.outlineMode && inc && ((container && (st.opacity < 1 || st.blur > 0 || st.blendMode !== 'normal')) || (!container && both && st.opacity < 1));

    if (needsLayer && typeof OffscreenCanvas !== 'undefined') {
      const cw = ctx.canvas.width, ch = ctx.canvas.height;
      const layer = new OffscreenCanvas(cw, ch);
      // Drawn like the canvas it lands on (a CPU canvas for smooth edges: see canvas-view's scene).
      const lctx = layer.getContext('2d', { willReadFrequently: softwareCtx(ctx) } as CanvasRenderingContext2DSettings)!;
      const blurred = st.blur > 0 || (st.blurY ?? 0) > 0;
      const blur = blurred ? blurFilter(st, Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]))) : undefined;
      // A clip / mask group's blur goes on its art before the clip (SVG and Inkscape order: filter, then clip), so
      // the clip's edge stays hard and the blur doesn't leave a see-through fringe inside it.
      const clipGroup = n.type === 'group' && !!n.clip && n.children.length > 1;
      if (clipGroup) this.drawClipped(lctx, n as Extract<VNode, { type: 'group' }>, m, opts, inc, blur);
      else this.drawContents(lctx, n, m, opts, inc);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha *= st.opacity;
      ctx.globalCompositeOperation = BLEND[st.blendMode] ?? 'source-over';
      if (blur && !clipGroup) ctx.filter = blur;
      ctx.drawImage(layer, 0, 0);
      ctx.restore();
      return;
    }
    ctx.save();
    if (inc && !opts.outlineMode) {
      ctx.globalAlpha *= st.opacity;
      if (st.blendMode !== 'normal') ctx.globalCompositeOperation = BLEND[st.blendMode];
      if ((st.blur > 0 || (st.blurY ?? 0) > 0) && n.type !== 'group' && n.type !== 'layer') ctx.filter = blurFilter(st, Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])));
    }
    this.drawContents(ctx, n, m, opts, inc);
    ctx.restore();
  }

  /** Halftoned objects are drawn once into a picture of their own and kept until something changes. */
  private halftones = new Map<string, { key: string; canvas: OffscreenCanvas; x: number; y: number }>();
  private drawHalftoneNode(ctx: Ctx, n: VNode, m: Mat, opts: DrawOptions, inc: boolean) {
    const st = n.style, ht = st.halftone!;
    const W = this.store.worldMatrix(n.id), base = multiply(m, invert(W));
    const wb = worldBounds(this.store, n.id);
    if (!wb) return;
    const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    const R = Math.max(0.5, ht.radius) * k;
    const pad = R * 2 + (hasStroke(st) ? widestStroke(st) * k * 2 : 0) + (3 * Math.max(st.blur || 0, st.blurY ?? 0) + paintExtra(n, localBounds(this.store, n.id))) * k + 2;
    const dev = transformRect(base, wb);
    const cw = ctx.canvas.width, ch = ctx.canvas.height;
    // Only what can be on screen (plus the dots' margin): a huge object zoomed in is not drawn whole.
    const x0 = Math.floor(Math.max(dev.x - pad, -pad * 2)), y0 = Math.floor(Math.max(dev.y - pad, -pad * 2));
    const x1 = Math.ceil(Math.min(dev.x + dev.w + pad, cw + pad * 2)), y1 = Math.ceil(Math.min(dev.y + dev.h + pad, ch + pad * 2));
    const w = x1 - x0, h = y1 - y0;
    if (w <= 0 || h <= 0 || w * h > 4096 * 4096) return;
    // The dots line up with the object, not the screen: the grid's origin follows the object's device position.
    const clipped = dev.x - pad < -pad * 2 || dev.y - pad < -pad * 2 || dev.x + dev.w + pad > cw + pad * 2 || dev.y + dev.h + pad > ch + pad * 2;
    const key = [this.store.version, m.slice(0, 4).map((v) => v.toFixed(5)).join(','), (m[4] - x0).toFixed(2), (m[5] - y0).toFixed(2), w, h, JSON.stringify(ht), clipped ? `${x0},${y0}` : ''].join('|');
    // One picture per object and target (the canvas, a Layers thumbnail, an export), so they don't redraw each other's.
    const slot = `${n.id}|${cw}x${ch}`;
    let c = this.halftones.get(slot);
    if (!c || c.key !== key) {
      if (this.halftones.size > 96) this.halftones.clear();
      const layer = new OffscreenCanvas(w, h), lctx = layer.getContext('2d')!;
      this.drawContents(lctx as unknown as Ctx, n, multiply([1, 0, 0, 1, -x0, -y0], m), { ...opts, cull: undefined }, inc);
      lctx.setTransform(1, 0, 0, 1, 0, 0);
      const px = lctx.getImageData(0, 0, w, h).data;
      const out = new OffscreenCanvas(w, h), octx = out.getContext('2d')!;
      // The grid is centered on the picture (the object's own box unless it runs off screen), so it doesn't crawl
      // while the view pans.
      drawHalftone(octx, px, w, h, ht, R);
      // Clip to the object's shape with a hard edge (half-transparent parts keep the whole effect).
      const mask = new ImageData(new Uint8ClampedArray(px), w, h);
      hardMask(mask.data);
      lctx.putImageData(mask, 0, 0);
      octx.globalCompositeOperation = 'destination-in';
      octx.drawImage(layer, 0, 0);
      c = { key, canvas: out, x: x0, y: y0 };
      this.halftones.set(slot, c);
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha *= st.opacity;
    if (st.blendMode !== 'normal') ctx.globalCompositeOperation = BLEND[st.blendMode];
    ctx.drawImage(c.canvas, x0, y0);
    ctx.restore();
  }

  private containsAny(id: string, set: Set<string>) {
    for (const s of set) if (this.store.isAncestor(id, s)) return true;
    return false;
  }

  private drawContents(ctx: Ctx, n: VNode, m: Mat, opts: DrawOptions, inc: boolean) {
    switch (n.type) {
      case 'layer': case 'group':
        if (n.type === 'group' && n.clip && n.children.length > 1 && !opts.outlineMode) { this.drawClipped(ctx, n, m, opts, inc); return; }
        // A frame: its box (fill and stroke) under the children, which it clips when asked.
        if (n.type === 'group' && n.frame) {
          if (inc) { ctx.save(); this.drawShape(ctx, n, m, opts); ctx.restore(); }
          ctx.save();
          if (n.frame.clip && !opts.outlineMode) { const p = this.path2D(n.id); if (p) { ctx.setTransform(...m); ctx.clip(p); } }
          for (const c of n.children) this.drawNode(ctx, c, m, opts, inc);
          ctx.restore();
          return;
        }
        // A metaball group is one shape, painted like its bottom shape.
        if (metaballOf(n)) { this.drawMetaball(ctx, n, m, opts); return; }
        for (const c of n.children) this.drawNode(ctx, c, m, opts, inc);
        if (isIntertwine(n) && !opts.outlineMode) this.drawRaised(ctx, n, m, opts, inc);
        return;
      case 'radial':
        if (n.params.mode === 'clone') {
          for (const inst of radialInstances(this.store, n)) for (const c of n.children) this.drawNode(ctx, c, multiply(m, inst), { ...opts, cull: undefined }, inc);
          return;
        }
        if (inc) this.drawShape(ctx, n, m, opts);
        return;
      case 'path': case 'rect': case 'star': case 'ellipse': case 'boolean': case 'offset':
        if (inc) this.drawShape(ctx, n, m, opts);
        return;
      case 'clone': {
        // The original drawn in the clone's place: its own transform is replaced by the clone's.
        const o = this.store.get(n.ref);
        if (o) cloneDepth(n.ref, () => withCloneStyles(this.store, n, () => this.drawNode(ctx, n.ref, multiply(m, invert(transformToMatrix(o.transform))), { ...opts, cull: undefined }, inc)));
        return;
      }
      case 'image': {
        if (!inc) return;
        ctx.setTransform(...m);
        const img = this.image(n.asset);
        if (opts.outlineMode || !img) {
          ctx.strokeStyle = '#7a8599'; ctx.lineWidth = 1 / Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
          ctx.strokeRect(0, 0, n.w, n.h);
          if (!img) { ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(n.w, n.h); ctx.moveTo(n.w, 0); ctx.lineTo(0, n.h); ctx.stroke(); }
          return;
        }
        ctx.imageSmoothingEnabled = n.smoothing;
        ctx.drawImage(img, 0, 0, n.w, n.h);
        return;
      }
      case 'text':
        if (inc) this.drawShape(ctx, n, m, opts);
        return;
    }
  }

  /** Intertwine: a copy of each member over the others in the areas it passes over them, clipped to its area. */
  private weavePaths = new WeakMap<object, Path2D>();
  private drawRaised(ctx: Ctx, g: Extract<VNode, { type: 'group' }>, m: Mat, opts: DrawOptions, inc: boolean) {
    for (const r of raisedCopies(this.store, g)) {
      let p = this.weavePaths.get(r.rings);
      if (!p) {
        p = new Path2D();
        for (const ring of r.rings) { ring.forEach((q, i) => (i ? p!.lineTo(q.x, q.y) : p!.moveTo(q.x, q.y))); p.closePath(); }
        this.weavePaths.set(r.rings, p);
      }
      ctx.save();
      ctx.setTransform(...m);
      ctx.clip(p, 'evenodd');
      this.drawNode(ctx, r.id, m, opts, inc);
      ctx.restore();
    }
  }

  private drawMetaball(ctx: Ctx, n: VNode, m: Mat, opts: DrawOptions) {
    const st = metaballStyle(this.store, n.id), a = ctx.globalAlpha;
    ctx.globalAlpha = a * st.opacity;
    this.drawShape(ctx, { ...n, style: st } as VNode, m, opts);
    ctx.globalAlpha = a;
  }

  /** Device-space outline of a subtree (clip sources): every shape leaf, images and text by their boxes. */
  private regionPath(id: string, m: Mat, out = new Path2D()): Path2D {
    const n = this.store.get(id);
    if (!n || !n.visible) return out;
    const mm = multiply(m, transformToMatrix(n.transform));
    const dm = new DOMMatrix([mm[0], mm[1], mm[2], mm[3], mm[4], mm[5]]);
    if ((n.type === 'group' || n.type === 'layer') && !metaballOf(n)) { for (const c of n.children) this.regionPath(c, mm, out); return out; }
    const letters = n.type === 'text' ? inkGeometry(this.store, id) : null;
    const p = letters?.length ? toPath2D(letters) : this.path2D(id);
    if (p) out.addPath(p, dm);
    else { const b = localBounds(this.store, id); if (b) { const r = new Path2D(); r.rect(b.x, b.y, b.w, b.h); out.addPath(r, dm); } }
    return out;
  }

  /** Inkscape clip / mask: the last child clips (by its outline) or masks (by its luminance) the others. */
  private drawClipped(ctx: Ctx, n: Extract<VNode, { type: 'group' }>, m: Mat, opts: DrawOptions, inc: boolean, blur?: string) {
    const src = n.children[n.children.length - 1], rest = n.children.slice(0, -1);
    const W = ctx.canvas.width, H = ctx.canvas.height;
    const mk = (): [HTMLCanvasElement | OffscreenCanvas, CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D] => {
      if (typeof document !== 'undefined') { const c = document.createElement('canvas'); c.width = W; c.height = H; return [c, c.getContext('2d', { willReadFrequently: !!blur })!]; }
      const c = new OffscreenCanvas(W, H); return [c, c.getContext('2d', { willReadFrequently: !!blur })!];
    };
    // The group's art, unclipped, with the group's blur on it (the blur comes before the clip / mask).
    const drawArt = (to: Ctx) => {
      if (!blur) { for (const c of rest) this.drawNode(to, c, m, opts, inc); return; }
      const [raw, rctx] = mk();
      for (const c of rest) this.drawNode(rctx as Ctx, c, m, opts, inc);
      to.save();
      to.setTransform(1, 0, 0, 1, 0, 0);
      to.filter = blur;
      to.drawImage(raw as CanvasImageSource, 0, 0);
      to.restore();
    };
    if (n.clip === 'clip') {
      const region = this.regionPath(src, m);
      if (blur) { this.drawClipBlurred(ctx, n, src, rest, region, m, opts, inc, blur, mk); return; }
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clip(region, 'nonzero');
      drawArt(ctx);
      ctx.restore();
      return;
    }
    // Mask: draw the art and the mask on layers, turn the mask's luminance into alpha, keep the art where it's light.
    const [art, actx] = mk(), [mask, mctx] = mk();
    drawArt(actx as Ctx);
    this.drawNode(mctx as Ctx, src, m, { ...opts, hidden: new Set([...(opts.hidden ?? []), src]) }, true);
    actx.setTransform(1, 0, 0, 1, 0, 0);
    actx.globalCompositeOperation = 'destination-in';
    actx.filter = lumFilter();
    actx.drawImage(mask as CanvasImageSource, 0, 0);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(art as CanvasImageSource, 0, 0);
    ctx.restore();
  }

  /**
   * A blurred clip group: the blur only takes in what is inside the clip, and is evened out where part of it would
   * fall outside (each pixel divided by how much of the blur landed inside the clip). Art that fills the clip stays
   * solid to the clip's edge, like Inkscape shows it, with no see-through fringe; art smaller than the clip blurs as usual.
   */
  private drawClipBlurred(ctx: Ctx, n: VNode, src: string, rest: string[], region: Path2D, m: Mat, opts: DrawOptions, inc: boolean, blur: string,
    mk: () => [HTMLCanvasElement | OffscreenCanvas, CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D]) {
    const W = ctx.canvas.width, H = ctx.canvas.height;
    const [art, actx] = mk(), [cov, cctx] = mk(), [, baCtx] = mk(), [, bcCtx] = mk();
    actx.save();
    actx.setTransform(1, 0, 0, 1, 0, 0);
    actx.clip(region, 'nonzero');
    for (const c of rest) this.drawNode(actx as Ctx, c, m, opts, inc);
    actx.restore();
    cctx.setTransform(1, 0, 0, 1, 0, 0);
    cctx.fillStyle = '#ffffff';
    cctx.fill(region, 'nonzero');
    baCtx.filter = blur; baCtx.drawImage(art as CanvasImageSource, 0, 0);
    bcCtx.filter = blur; bcCtx.drawImage(cov as CanvasImageSource, 0, 0);
    // Only the clip's box (on screen) is worked on.
    const wb = worldBounds(this.store, src);
    if (!wb) return;
    const d = transformRect(multiply(m, invert(this.store.worldMatrix(n.id))), wb);
    const x0 = Math.max(0, Math.floor(d.x) - 1), y0 = Math.max(0, Math.floor(d.y) - 1);
    const x1 = Math.min(W, Math.ceil(d.x + d.w) + 1), y1 = Math.min(H, Math.ceil(d.y + d.h) + 1);
    const w = x1 - x0, h = y1 - y0;
    if (w <= 0 || h <= 0) return;
    const A = baCtx.getImageData(x0, y0, w, h), a = A.data;
    const C = bcCtx.getImageData(x0, y0, w, h).data, K = cctx.getImageData(x0, y0, w, h).data;
    for (let i = 3; i < a.length; i += 4) {
      const k = K[i];
      if (!k) { a[i] = 0; continue; }
      // Colors are straight (not premultiplied), so only the alpha needs evening out; then the clip's own edge.
      const c = C[i];
      a[i] = c ? Math.min(255, Math.round((a[i] * 255 / c) * k / 255)) : 0;
    }
    const [out, octx] = mk();
    octx.putImageData(A, x0, y0);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(out as CanvasImageSource, 0, 0);
    ctx.restore();
  }

  /**
   * Every object's fills and strokes, text included: paths, shapes and text share this one pass, so each paint's
   * settings (width, display, order, caps, corners, dashes, effects) mean the same on all of them. Text is drawn with
   * its real glyphs; only what needs an outline (an effect that bends it, a width profile, markers) traces it.
   */
  private drawShape(ctx: Ctx, n: VNode, m: Mat, opts: DrawOptions) {
    const text = n.type === 'text' && !textHasEffects(n) ? textGlyphs(this.store, n) : null;
    const p = text ? null : this.path2D(n.id);
    if (!text && !p) return;
    ctx.setTransform(...m);
    const st = n.style;
    if (opts.outlineMode) {
      if (text) {
        ctx.fillStyle = '#c9d1e0';
        eachRun(ctx, m, text, (r) => { if (r.text) ctx.fillText(r.text, r.x, r.y); if (r.under) ctx.fillRect(r.under.x, r.under.y, r.under.w, r.under.h); });
      } else {
        ctx.strokeStyle = '#c9d1e0';
        ctx.lineWidth = 1 / Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]) || 1);
        ctx.stroke(p!);
      }
      return;
    }
    const placed = (q: Paint) => q.type === 'pattern' || q.type === 'image' || q.type === 'mesh' || isGradX(q);
    const strokesL = strokeLayers(st), fillsL = fillLayers(st);
    const env = text || fillsL.some((q) => placed(q.paint)) || strokesL.some((q) => placed(q.paint)) ? this.env(n) : {};
    const a0 = ctx.globalAlpha, f0 = ctx.filter || 'none';
    const rule = n.type === 'boolean' ? 'evenodd' : st.fillRule;
    // A paint's own effects (Appearance): its own outline, and its own blur (in device pixels).
    const kDev = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    // null: the paint goes on the text's own glyphs.
    const pathOf = (fx?: PaintFx[]): Path2D | null => (fxChangesGeometry(fx) ? this.fxPath(n.id, fx!, rule === 'evenodd') ?? p : p);
    // Its blur (on top of the object's own), and its drop shadow or outer glow (Appearance, from VectorCraft): a
    // canvas shadow, its offset turned and scaled with the object. Returns how far past the paint they reach
    // (device pixels), or 0 when there are none.
    const blurOn = (fx?: PaintFx[]) => {
      const b = fxBlur(fx), sh = fxShadow(fx);
      let reach = b * kDev * 3;
      if (b > 0) ctx.filter = f0 === 'none' ? `blur(${b * kDev}px)` : `${f0} blur(${b * kDev}px)`;
      if (sh) {
        const c = sh.color.replace('#', ''), full = c.length === 3 ? c.split('').map((x) => x + x).join('') : c.slice(0, 6), v = parseInt(full, 16) || 0;
        ctx.shadowColor = `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${sh.alpha})`;
        ctx.shadowBlur = sh.blur * kDev;
        ctx.shadowOffsetX = m[0] * sh.dx + m[2] * sh.dy; ctx.shadowOffsetY = m[1] * sh.dx + m[3] * sh.dy;
        reach += sh.blur * kDev * 2 + Math.abs(ctx.shadowOffsetX) + Math.abs(ctx.shadowOffsetY);
      }
      return reach;
    };
    const pixOff = () => { ctx.filter = f0; ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0; };
    // Every fill paint in turn (the main one, then Figma-style extra fills), each over the last.
    const doFill = () => {
      fillsL.forEach((L, fi) => {
        const fill = paintStyle(ctx, L.paint, env);
        // Rich text letters with a color of their own show it in place of the main fill, even when that is None.
        const colored = fi === 0 && !!text?.runs.some((r) => r.color);
        if (!fill && !colored) return;
        const reach = blurOn(L.fx), path = pathOf(L.fx);
        if (path) { if (fill) { ctx.fillStyle = fill; ctx.globalAlpha = a0 * paintOpacity(L.paint); ctx.fill(path, rule); } }
        else this.inkText(ctx, n as TextNode, m, text!, env, { paint: L.paint, alpha: a0, main: fi === 0, reach });
        if (reach) pixOff();
        ctx.globalAlpha = a0;
      });
    };
    // Every stroke in turn (the main one, then the extra ones), each with its own width, display, caps, corners and
    // order: strokes set under the fill are drawn first, the fill, then the rest on top.
    const drawStroke = (L: (typeof strokesL)[number]) => {
      const sp = L.paint, path = pathOf(L.fx), W = L.width ?? st.strokeWidth;
      const stroke = paintStyle(ctx, sp, env);
      if (!stroke || !(W > 0)) return;
      ctx.globalAlpha = a0 * paintOpacity(sp);
      const reach = blurOn(L.fx);
      const line = (c: Ctx) => {
        c.lineWidth = W;
        c.lineCap = L.cap ?? st.lineCap;
        c.lineJoin = L.join ?? st.lineJoin;
        c.miterLimit = L.miter ?? st.miterLimit;
        c.setLineDash(st.dash);
      };
      const al = L.align ?? st.strokeAlign;
      const align = al && al !== 'center' && (!path || this.closedShape(n.id)) ? al : null;
      if (st.widthProfile?.length) {
        // Variable width (the Width tool): the stroke's outline, filled with its paint.
        ctx.fillStyle = stroke;
        ctx.fill(this.widthPath(n.id, W, st.widthProfile, Math.max(0.02, 0.25 / kDev)), 'evenodd');
      } else if (!path) {
        this.inkText(ctx, n as TextNode, m, text!, env, { paint: sp, alpha: a0, reach, stroke: { width: W, align, set: line } });
      } else {
        ctx.strokeStyle = stroke;
        line(ctx);
        if (align) {
          // Inside: twice as wide, clipped to the shape. Outside: twice as wide, clipped to everything but the shape.
          ctx.save();
          ctx.lineWidth = W * 2;
          if (align === 'inside') ctx.clip(path, rule);
          else { const out = new Path2D(); out.rect(-1e7, -1e7, 2e7, 2e7); out.addPath(path); ctx.clip(out, 'evenodd'); }
          ctx.stroke(path);
          ctx.restore();
        } else ctx.stroke(path);
      }
      ctx.setLineDash([]);
      if (reach) pixOff();
      ctx.globalAlpha = a0;
    };
    // Markers once, in the topmost stroke's paint, where the stroke order puts them (below, between or on top).
    const doMarkers = () => {
      const L = strokesL[strokesL.length - 1];
      const ink = (st.markerStart || st.markerMid || st.markerEnd) && (L.width ?? st.strokeWidth) > 0 ? paintStyle(ctx, L.paint, env) : null;
      if (!ink) return;
      ctx.globalAlpha = a0 * paintOpacity(L.paint);
      blurOn(L.fx);
      this.drawMarkers(ctx, n, m, ink);
      pixOff();
      ctx.globalAlpha = a0;
    };
    const order = orderParts(st.paintOrder), under = () => strokesL.forEach((L) => { if (L.under) drawStroke(L); }), over = () => strokesL.forEach((L) => { if (!L.under) drawStroke(L); });
    // The stroke order's first of fill and stroke is the lower layer: markers “between” go right after it.
    const lower = () => { under(); if (!strokeUnder(st.paintOrder)) doFill(); };
    const upper = () => { if (strokeUnder(st.paintOrder)) doFill(); over(); };
    if (order[0] === 'markers') doMarkers();
    lower();
    if (order[1] === 'markers') doMarkers();
    upper();
    if (order[2] === 'markers') doMarkers();
    ctx.globalAlpha = a0;
  }

  /**
   * One paint on a text's glyphs: its fill, or (with `stroke`) its outline. The context already carries the paint's
   * blur and shadow. Where the canvas can't do it glyph by glyph (inside / outside display, one blur or shadow for
   * the whole paint, a gradient across letters placed along a path) the paint is made on a layer first.
   */
  private inkText(ctx: Ctx, n: TextNode, m: Mat, T: TextGlyphs, env: PaintEnv,
    o: { paint: Paint; alpha: number; main?: boolean; reach: number; stroke?: { width: number; align: 'inside' | 'outside' | null; set: (c: Ctx) => void } }) {
    const po = paintOpacity(o.paint);
    const draw = (c: Ctx, mm: Mat, alpha: number) => {
      // A gradient or picture on placed letters is laid in the text's space, not each letter's: letters first, then
      // the paint into them.
      const across = T.placed && o.paint.type !== 'solid' && o.paint.type !== 'none' && typeof OffscreenCanvas !== 'undefined';
      c.setTransform(...mm);
      const style = paintStyle(c, o.paint, env);
      const own = (r: GlyphRun) => (o.main && !o.stroke ? r.color : undefined);
      const put = (to: Ctx, r: GlyphRun, ink: string | CanvasGradient | CanvasPattern, a: number) => {
        to.globalAlpha = a;
        if (o.stroke) { to.strokeStyle = ink; if (r.text) to.strokeText(r.text, r.x, r.y); return; }
        to.fillStyle = ink;
        if (r.text) to.fillText(r.text, r.x, r.y);
        // Underlines belong to the main fill.
        if (o.main && r.under) to.fillRect(r.under.x, r.under.y, r.under.w, r.under.h);
      };
      o.stroke?.set(c);
      if (o.stroke?.align) c.lineWidth = o.stroke.width * 2;
      if (!across) {
        eachRun(c, mm, T, (r) => { const color = own(r), ink = color ?? style; if (ink) put(c, r, ink, color ? a0 : alpha); });
        return;
      }
      if (style) {
        const tmp = new OffscreenCanvas(c.canvas.width, c.canvas.height), t = tmp.getContext('2d') as unknown as Ctx;
        o.stroke?.set(t);
        if (o.stroke?.align) t.lineWidth = o.stroke.width * 2;
        eachRun(t, mm, T, (r) => { if (!own(r)) put(t, r, '#000', 1); });
        t.globalCompositeOperation = 'source-in';
        t.setTransform(...mm);
        t.fillStyle = paintStyle(t, o.paint, env)!;
        t.fillRect(-1e6, -1e6, 2e6, 2e6);
        c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = alpha; c.drawImage(tmp, 0, 0); c.restore();
      }
      eachRun(c, mm, T, (r) => { const color = own(r); if (color) put(c, r, color, a0); });
    };
    const a0 = o.alpha;
    const align = o.stroke?.align ?? null;
    const layered = !!align || o.reach > 0 || (!!ctx.filter && ctx.filter !== 'none' && T.runs.length > 1) || (T.placed && o.paint.type !== 'solid');
    if (!layered || typeof OffscreenCanvas === 'undefined') { draw(ctx, m, a0 * po); ctx.setTransform(...m); ctx.setLineDash([]); return; }
    // The layer: the text's box and what paints past it, kept to what can show on the canvas.
    const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    const pad = n.fontSize * 0.75 + (o.stroke ? o.stroke.width * Math.max(2, n.style.miterLimit || 4) : 0);
    const dev = transformRect(m, { x: T.box.x - pad, y: T.box.y - pad, w: T.box.w + pad * 2, h: T.box.h + pad * 2 });
    const cw = ctx.canvas?.width ?? 4096, ch = ctx.canvas?.height ?? 4096, over = o.reach + k + 2;
    const x0 = Math.floor(Math.max(dev.x, -over)), y0 = Math.floor(Math.max(dev.y, -over));
    const w = Math.ceil(Math.min(dev.x + dev.w, cw + over)) - x0, h = Math.ceil(Math.min(dev.y + dev.h, ch + over)) - y0;
    if (w <= 0 || h <= 0) return;
    const settings = { willReadFrequently: softwareCtx(ctx) } as CanvasRenderingContext2DSettings;
    const layer = new OffscreenCanvas(w, h), l = layer.getContext('2d', settings) as unknown as Ctx;
    const mm = multiply([1, 0, 0, 1, -x0, -y0], m);
    draw(l, mm, po);
    if (align) {
      // Inside: only the half of the doubled stroke within the letters is kept; outside: only the half around them.
      const mask = new OffscreenCanvas(w, h), mc = mask.getContext('2d', settings) as unknown as Ctx;
      mc.fillStyle = '#000';
      eachRun(mc, mm, T, (r) => { if (r.text) mc.fillText(r.text, r.x, r.y); });
      l.setTransform(1, 0, 0, 1, 0, 0);
      l.globalAlpha = 1;
      l.globalCompositeOperation = align === 'inside' ? 'destination-in' : 'destination-out';
      l.drawImage(mask, 0, 0);
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = a0;
    ctx.drawImage(layer, x0, y0);
    ctx.restore();
  }

  /** Outlines of paints with effects, by node geometry and effect settings. */
  private fxCache = new Map<string, { key: string; p: Path2D }>();
  private fxPath(id: string, fx: PaintFx[], evenOdd: boolean): Path2D | null {
    const fxKey = JSON.stringify(fx), key = `${geomKey(this.store, id)}|${fxKey}|${evenOdd}`, ck = `${id}|${fxKey}`;
    const hit = this.fxCache.get(ck);
    if (hit && hit.key === key) return hit.p;
    const d = inkGeometry(this.store, id);
    if (!d) return null;
    const p = toPath2D(fxGeometry(d, fx, evenOdd, { fit: false }));
    if (this.fxCache.size > 512) this.fxCache.clear();
    this.fxCache.set(ck, { key, p });
    return p;
  }

  /** Variable-width outlines, by geometry, width and profile (and flattening detail). */
  private widthCache = new Map<string, { key: string; p: Path2D }>();
  private widthPath(id: string, sw: number, profile: WidthPoint[], tol: number): Path2D {
    const key = `${geomKey(this.store, id)}|${sw}|${JSON.stringify(profile)}|${tol.toPrecision(2)}`;
    const slot = `${id}|${sw}`, hit = this.widthCache.get(slot);
    if (hit && hit.key === key) return hit.p;
    const d = inkGeometry(this.store, id) ?? [];
    const p = new Path2D();
    for (const r of widthOutline(d, sw, profile, tol)) { if (r.length < 3) continue; p.moveTo(r[0].x, r[0].y); for (let i = 1; i < r.length; i++) p.lineTo(r[i].x, r[i].y); p.closePath(); }
    if (this.widthCache.size > 256) this.widthCache.clear();
    this.widthCache.set(slot, { key, p });
    return p;
  }

  /** Every subpath closed (so inside / outside means something). */
  private closedShape(id: string) { const d = inkGeometry(this.store, id); return !!d?.length && d.every((sp) => sp.closed); }

  /** Marker pieces ready to fill, by their path data. */
  private markerCache = new Map<string, Path2D>();
  private drawMarkers(ctx: Ctx, n: VNode, m: Mat, paint: string | CanvasGradient | CanvasPattern) {
    const d = inkGeometry(this.store, n.id);
    if (!d) return;
    const st = n.style, k = st.strokeWidth * (st.markerScale ?? 1), alpha = ctx.globalAlpha;
    for (const sp of markerSpots(d)) {
      const kind = sp.at === 'start' ? st.markerStart : sp.at === 'mid' ? st.markerMid : st.markerEnd;
      if (!kind) continue;
      ctx.setTransform(...multiply(m, markerMatrix(sp, k, st.markerAdjust?.[sp.at])));
      for (const part of markerParts(kind)) {
        let p = this.markerCache.get(part.d);
        if (!p) { p = new Path2D(part.d); if (this.markerCache.size > 512) this.markerCache.clear(); this.markerCache.set(part.d, p); }
        ctx.fillStyle = part.color ?? paint;
        ctx.globalAlpha = alpha * (part.alpha ?? 1);
        ctx.fill(p, part.evenOdd ? 'evenodd' : 'nonzero');
      }
    }
    ctx.globalAlpha = alpha;
    ctx.setTransform(...m);
  }

  /** Outline of a node in device space (for hover/selection highlights). */
  outline(ctx: Ctx, id: string, worldToDevice: Mat) {
    const n = this.store.get(id);
    if (!n) return;
    const m = multiply(worldToDevice, this.store.worldMatrix(id));
    const d = nodeGeometry(this.store, id);
    ctx.beginPath();
    if (d && n.type !== 'radial') tracePath(ctx, d, m);
    else if (n.type === 'radial' && d) tracePath(ctx, d, m);
    else {
      const b = localBounds(this.store, id);
      if (!b) return;
      const c = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]].map(([x, y]) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] }));
      ctx.moveTo(c[0].x, c[0].y); c.slice(1).forEach((p) => ctx.lineTo(p.x, p.y)); ctx.closePath();
    }
  }

  /** Precise hit test of a single node at a world point. */
  /** `area`: count the inside of an unfilled shape too (Alt+wheel's stack: what is under the pointer). */
  hit(ctx: Ctx, id: string, world: { x: number; y: number }, tolerance: number, area = false): boolean {
    const n = this.store.get(id);
    if (!n) return false;
    const m = this.store.worldMatrix(id);
    const det = Math.abs(m[0] * m[3] - m[1] * m[2]) || 1;
    ctx.setTransform(...m);
    // isPointInPath expects device coords — we use world coords with an identity-device mapping.
    if (metaballOf(n)) {
      const p = this.path2D(id);
      return !!p && this.hitShape(ctx, { ...n, style: metaballStyle(this.store, id) } as VNode, p, world, tolerance / Math.sqrt(det), area);
    }
    switch (n.type) {
      case 'path': case 'rect': case 'star': case 'ellipse': case 'boolean': case 'offset': case 'radial': {
        if (n.type === 'radial' && n.params.mode === 'clone') {
          for (const inst of radialInstances(this.store, n)) for (const c of n.children) if (this.hitSubtree(ctx, c, multiply(m, inst), world, tolerance)) return true;
          return false;
        }
        const p = this.path2D(id);
        if (!p) return false;
        return this.hitShape(ctx, n, p, world, tolerance / Math.sqrt(det), area);
      }
      case 'clone': {
        const o = this.store.get(n.ref);
        return !!o && !!cloneDepth(n.ref, () => withCloneStyles(this.store, n, () => this.hitSubtree(ctx, n.ref, multiply(m, invert(transformToMatrix(o.transform))), world, tolerance)));
      }
      default: {
        const b = localBounds(this.store, id);
        if (!b) return false;
        // Text with a stroke is picked by it too.
        const e = n.type === 'text' && hasStroke(n.style) ? widestStroke(n.style) / 2 : 0;
        const r = transformRect([1, 0, 0, 1, 0, 0], { x: b.x - e, y: b.y - e, w: b.w + e * 2, h: b.h + e * 2 });
        ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h);
        return ctx.isPointInPath(world.x, world.y);
      }
    }
  }

  /**
   * A shape is under the pointer when the pointer is on what it paints, or within the grab sensitivity of it (Inkscape):
   * its fill, its outline, and every stroke as drawn (its width, inside / outside alignment, miter tips, variable
   * width). `t`: the grab sensitivity in the shape's own units. The context's transform is the shape's.
   */
  private hitShape(ctx: Ctx, n: VNode, p: Path2D, world: { x: number; y: number }, t: number, area: boolean): boolean {
    const st = n.style, x = world.x, y = world.y, rule = n.type === 'boolean' ? 'evenodd' : st.fillRule;
    let inside: boolean | undefined;
    const isIn = () => (inside ??= ctx.isPointInPath(p, x, y, rule));
    if ((area || hasFill(st)) && isIn()) return true;
    // Near the outline itself (a path with no paint can still be picked by its outline).
    ctx.lineWidth = 2 * t; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (ctx.isPointInStroke(p, x, y)) return true;
    if (!hasStroke(st)) return false;
    let closed: boolean | undefined;
    for (const L of strokeLayers(st)) {
      const W = L.width ?? st.strokeWidth;
      if (L.paint.type === 'none' || !(W > 0)) continue;
      if (st.widthProfile?.length) {
        // Variable width: the outline the stroke paints, and the grab sensitivity round it.
        const wp = this.widthPath(n.id, W, st.widthProfile, Math.max(0.02, t / 8));
        if (ctx.isPointInPath(wp, x, y, 'evenodd')) return true;
        ctx.lineWidth = 2 * t; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        if (ctx.isPointInStroke(wp, x, y)) return true;
        continue;
      }
      const al = L.align && L.align !== 'center' && (closed ??= this.closedShape(n.id)) ? L.align : null;
      ctx.lineWidth = (al ? W * 2 : W) + 2 * t;
      ctx.lineCap = L.cap ?? st.lineCap; ctx.lineJoin = L.join ?? st.lineJoin; ctx.miterLimit = L.miter ?? st.miterLimit;
      if (!ctx.isPointInStroke(p, x, y)) continue;
      // Inside / outside: only the half of the doubled stroke that's painted (the outline's own band is done above).
      if (!al || (al === 'inside') === isIn()) return true;
    }
    return false;
  }

  private hitSubtree(ctx: Ctx, id: string, m: Mat, world: { x: number; y: number }, tol: number): boolean {
    const n = this.store.get(id);
    if (!n || !n.visible) return false;
    const mm = multiply(m, transformToMatrix(n.transform));
    if ((n.type === 'group' || n.type === 'layer') && !metaballOf(n)) return n.children.some((c) => this.hitSubtree(ctx, c, mm, world, tol));
    if (n.type === 'clone') { const o = this.store.get(n.ref); return !!o && !!cloneDepth(n.ref, () => withCloneStyles(this.store, n, () => this.hitSubtree(ctx, n.ref, multiply(mm, invert(transformToMatrix(o.transform))), world, tol))); }
    ctx.setTransform(...mm);
    const p = this.path2D(id);
    if (p) return this.hitShape(ctx, metaballOf(n) ? { ...n, style: metaballStyle(this.store, id) } as VNode : n, p, world, tol / (Math.sqrt(Math.abs(mm[0] * mm[3] - mm[1] * mm[2])) || 1), false);
    const b = localBounds(this.store, id);
    if (!b) return false;
    ctx.beginPath(); ctx.rect(b.x, b.y, b.w, b.h);
    return ctx.isPointInPath(world.x, world.y);
  }
}

export { textBaseline };

/** Canvas filter for a style's blur; a directional (X ≠ Y) blur goes through a small SVG filter in the page. */
export function blurFilter(st: { blur: number; blurY?: number }, k: number): string {
  const x = st.blur * k, y = (st.blurY ?? st.blur) * k;
  if (Math.abs(x - y) < 1e-6 || typeof document === 'undefined') return `blur(${Math.max(x, y)}px)`;
  const id = `vfblur-${x.toFixed(2)}-${y.toFixed(2)}`.replace(/\./g, '_');
  if (!document.getElementById(id)) {
    let host: Element | null = document.getElementById('vf-filters');
    if (!host) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.id = 'vf-filters'; svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
      svg.setAttribute('style', 'position:absolute;width:0;height:0;overflow:hidden');
      document.body.append(svg);
      host = svg;
    }
    if (host.children.length > 300) host.replaceChildren();
    host.insertAdjacentHTML('beforeend', `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${x.toFixed(3)} ${y.toFixed(3)}"/></filter>`);
  }
  return `url(#${id})`;
}

/** SVG filter turning luminance into alpha (for masks). */
function lumFilter(): string {
  if (typeof document === 'undefined') return 'none';
  if (!document.getElementById('vf-lum2alpha')) {
    blurFilter({ blur: 1, blurY: 2 }, 1); // makes sure the hidden <svg id="vf-filters"> exists
    document.getElementById('vf-filters')!.insertAdjacentHTML('beforeend', '<filter id="vf-lum2alpha" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%"><feColorMatrix type="luminanceToAlpha"/></filter>');
  }
  return 'url(#vf-lum2alpha)';
}
