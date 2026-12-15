import { held } from '../core/bindings';
import { beginTextWidth, drawTextWidth, hitTextWidth, moveTextWidth, pointText, textWidthState, type TextWidthDrag } from '../core/tools/textwidth';
import { deskChecks, paintPageBackdrop } from './page-backdrop';
import { allArtboards, artboardById, artboardOf, PAGE } from '../core/artboards';
import { selectionBounds as selectionBoundsOf } from '@forge/drawing/geometry/compute';
import { apply, rectUnion, type Vec } from '@forge/drawing/math/matrix';
import type { Editor, PointerInfo } from '../core/editor';
import { uid } from '@forge/drawing/model/factory';
import type { DocGrid, Guide, TextNode } from '@forge/drawing/model/types';
import { localBounds, textBaseline, worldBounds } from '@forge/drawing/geometry/compute';
import { COLORS, fmt, label } from '../core/tools/draw';
import { h, svgIcon } from './dom';
import { ICONS } from './icons';
import { RichText } from './components/richtext';
import { symState, symmetryAngleAt, symmetryCenter, symmetryLines, symmetryTurnHandle } from '../core/symmetry';
import { onPrefs, PREFS } from './prefs';
import { contextMenu } from './ctxmenu';
import { UNITS } from '@forge/drawing/units';
import { beginMeasureDrag, drawMeasures, endMeasureDrag, hitMeasure, measureMenu, measureState, measuresOf, moveMeasureDrag, removeMeasure, type MeasureDrag } from '../core/measures';
import { askText } from './dialogs';

/** Ruler thickness (0 while rulers are hidden: View › Rulers). */
let RULER = 18;
/** Canvas rotation snaps to this step (degrees). */
export const ROT_STEP = 15;
let rulersWanted = true, viewRotated = false;
const syncRuler = () => { RULER = rulersWanted && !viewRotated ? 18 : 0; };
/** Rulers hide while the view is rotated (they only make sense square to the page). */
export function setRulersVisible(on: boolean) { rulersWanted = on; syncRuler(); }

type Special =
  | { kind: 'pan'; start: Vec; panX: number; panY: number; right?: boolean }
  | { kind: 'guide'; id: string; axis: 'x' | 'y'; isNew: boolean }
  | { kind: 'sym'; part: SymPart; start: Vec; c0: Vec; moved: boolean }
  | { kind: 'measure'; drag: MeasureDrag }
  | { kind: 'textw'; drag: TextWidthDrag; editing: boolean };
/** Parts of the symmetry overlay that can be grabbed. */
type SymPart = 'center' | 'line' | 'turn';
/** Tools that can grab guides and the mirror line (drawing tools draw over them instead). */
const GRAB_TOOLS = new Set(['select', 'symmetry']);

/** The infinite canvas: rendering loop, rulers/guides, pointer routing to tools, text editing overlay. */
export class CanvasView {
  readonly el: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private down = false;
  /** A press refused (a drawing tool over a locked layer): the drag and release are ignored too. */
  private blockedPress = false;
  /** The pointer last showed the locked-layer cursor. */
  private wasLocked = false;
  /** The guide under the pointer or being dragged (highlighted). */
  private hotGuide: string | null = null;
  /** The guide clicked last (Delete removes it), and the mirror line's hovered / picked part. */
  private selGuide: string | null = null;
  private hotSym: SymPart | null = null;
  private selSym = false;
  /**
   * Our own double-click: the browser's `dblclick` also fires when the second press was a drag (click, then start a
   * rubber band right away), which threw the node tool back to the selector. Here only two presses that stay put,
   * close in time and place, count.
   */
  private press: { x: number; y: number; n: number } | null = null;
  private lastClick: { x: number; y: number; t: number; n: number } | null = null;
  private special: Special | null = null;
  private spaceHeld = false;
  private lastPointer: Vec = { x: 0, y: 0 };
  private textEditor: HTMLElement | null = null;
  onCursor: (w: Vec) => void = () => {};
  /** Right-click on the canvas (set by the app). */
  onContextMenu: (pi: PointerInfo, x: number, y: number) => void = () => {};
  private initialFit = false;
  private colors = { pasteboard: '#4c4c4c', ruler: '#474747', line: '#343434', text: '#b8b8b8', tick: '#8a8a8a', light: false };

  /** View rotation in degrees (the canvas element is turned; pointer positions are turned back in `info`). */
  private rot = 0;
  get rotation() { return this.rot; }
  setRotation(deg: number, snap = false) {
    // `snap`: to the 15° steps. Always: within 2° of a right angle it lands on it.
    if (snap) deg = Math.round(deg / ROT_STEP) * ROT_STEP;
    else { const q = Math.round(deg / 90) * 90; if (Math.abs(deg - q) < 2) deg = q; }
    this.rot = ((deg % 360) + 540) % 360 - 180;
    if (this.rot === -180) this.rot = 180;
    this.canvas.style.transform = this.rot ? `rotate(${this.rot}deg)` : '';
    this.canvas.style.transformOrigin = '50% 50%';
    viewRotated = this.rot !== 0; syncRuler();
    this.ed.requestRender();
    this.onView();
  }
  /** Zoom, rotation or fit changed (the status bar listens). */
  onView: () => void = () => {};

  /** Read the theme's colors (CSS variables) for the canvas chrome. */
  refreshColors() {
    const cs = getComputedStyle(document.documentElement);
    const v = (k: string, d: string) => cs.getPropertyValue(k).trim() || d;
    this.colors = { pasteboard: v('--pasteboard', '#4c4c4c'), ruler: v('--ruler', '#474747'), line: v('--line', '#343434'), text: v('--muted', '#b8b8b8'), tick: v('--faint', '#8a8a8a'), light: document.body.classList.contains('theme-light') };
    this.ed.requestRender();
  }

  constructor(private ed: Editor) {
    this.canvas = h('canvas', { class: 'vf-canvas', tabindex: '0' });
    const bar = (k: 'h' | 'v') => h('div', { class: `cv-sb ${k}` }, h('button', { class: 'sb-dec', tabindex: '-1' }), h('div', { class: 'sb-track' }, h('i')), h('button', { class: 'sb-inc', tabindex: '-1' }));
    this.hBar = bar('h');
    this.vBar = bar('v');
    // Where the two scroll bars meet: a button that fits the main artboard (the first one) in the window.
    this.corner = h('button', { class: 'cv-corner', tabindex: '-1', title: 'Focus the main artboard', onclick: () => this.fitArtboard(PAGE) }, svgIcon(ICONS.focusArtboard, 10));
    this.el = h('div', { class: 'canvas-wrap' }, this.canvas, this.hBar, this.vBar, this.corner);
    // The canvas area never scrolls: a focused text box past its edge would otherwise make the browser slide the whole
    // canvas (and the boxes around it) over to show the caret. The view pans instead (followCaret).
    const unscroll = (el: HTMLElement) => { if (el.scrollLeft || el.scrollTop) { el.scrollLeft = 0; el.scrollTop = 0; } };
    this.el.addEventListener('scroll', () => unscroll(this.el));
    document.addEventListener('scroll', (e) => { const t = e.target; if (t instanceof HTMLElement && t !== this.el && t.contains(this.el)) unscroll(t); }, true);
    this.bindScrollbars();
    this.el.style.overflow = 'hidden';
    this.ctx = this.canvas.getContext('2d', { alpha: false, willReadFrequently: PREFS.canvasEdges !== 'fast' } as CanvasRenderingContext2DSettings)!;
    ed.onRender = () => this.render();
    ed.editText = (id, isNew) => this.openTextEditor(id, isNew);
    ed.setCursor = (c) => { this.canvas.style.cursor = c; };
    new ResizeObserver(() => this.resize()).observe(this.el);
    this.bind();
    onPrefs(() => requestAnimationFrame(() => this.refreshColors()));
    requestAnimationFrame(() => this.refreshColors());
  }

  /** Set while a document was loaded with the canvas hidden (the Home tab): fit it once the canvas has a size. */
  private pendingFit = false;
  /** Fit the focused artboard (the one most of the view is on) in the window. */
  fitArtboard(id?: string) {
    // The canvas is hidden behind the Home tab (or not laid out yet): fitting now would use a 0 × 0 view and zoom
    // all the way out. Fit as soon as it shows.
    if (this.ed.viewport.width < 50 || this.ed.viewport.height < 50 || !this.el.isConnected || this.el.getBoundingClientRect().width < 50) { this.pendingFit = true; return; }
    this.pendingFit = false;
    const vp = this.ed.viewport;
    this.ed.viewport.fit((id ? artboardById(this.ed.store.doc, id) : null) ?? artboardOf(this.ed.store.doc, vp.visibleWorld()), 64);
    this.ed.requestRender();
  }

  private resize() {
    const r = this.el.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.ed.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
    this.canvas.style.width = `${r.width}px`;
    this.canvas.style.height = `${r.height}px`;
    this.ed.viewport.width = r.width;
    this.ed.viewport.height = r.height;
    if ((!this.initialFit || this.pendingFit) && r.width > 50) { this.initialFit = true; this.fitArtboard(); }
    this.render();
  }

  // ───────────── rendering ─────────────
  /**
   * The scene (pasteboard, page, art, grids) is drawn into its own canvas and kept (VectorCraft redraws only what
   * changed): a frame that changes only overlays (hover, selection, marquee, a tool's preview) reuses it whole; a pan
   * shifts it and draws only the strips that came into view; anything else draws it again.
   */
  private scene: HTMLCanvasElement | null = null;
  private sceneSmooth = true;
  private sceneKey: { sig: string; ver: number; doc: unknown; panX: number; panY: number } | null = null;
  private settleTimer = 0;
  /** Bumped when something the scene shows changes outside the document (images or fonts finishing loading). */
  private sceneEpoch = 0;
  invalidateScene() { this.sceneEpoch++; this.ed.requestRender(); }
  /** Last frame's timings (ms) and how the scene was made: 'reuse' | 'shift' | 'full'. */
  readonly stats = { scene: 'full' as 'reuse' | 'shift' | 'full', ms: 0 };

  render() {
    const t0 = performance.now();
    const { ctx, ed } = this;
    const vp = ed.viewport, k = ed.dpr, s = ed.store, d = s.doc;
    // The scrolling limit (Preferences › Editing) is kept around the page's center.
    vp.limit = PREFS.canvasLimit ?? 30000;
    vp.home = { x: d.width / 2, y: d.height / 2 };
    vp.clamp();
    // The text being typed follows the view (zoom, scroll).
    if (this.textEditor && this.editing) this.placeEditor();
    const W = this.canvas.width, H = this.canvas.height;
    const base: [number, number, number, number, number, number] = [vp.zoom * k, 0, 0, vp.zoom * k, vp.panX * k, vp.panY * k];
    // Smooth edges (Preferences › Editing › Canvas edges): the art is drawn on the CPU, whose anti-aliasing covers
    // every pixel an edge touches. A GPU canvas (WebView2 on Windows) multisamples paths with only a few samples per
    // pixel, so shallow edges show stair steps, worst when zoomed out where everything is small.
    const smooth = PREFS.canvasEdges !== 'fast';
    if (!this.scene || this.scene.width !== W || this.scene.height !== H || this.sceneSmooth !== smooth) { this.scene = document.createElement('canvas'); this.scene.width = W; this.scene.height = H; this.sceneKey = null; this.sceneSmooth = smooth; }
    const sc = this.scene, sctx = sc.getContext('2d', { alpha: false, willReadFrequently: smooth } as CanvasRenderingContext2DSettings)!;
    const desk = PREFS.desk ?? { mode: 'theme', color: '#3c3c3c' };
    const { nodes: _n, guides: _g, assets: _a, snapshots: _s, filePath: _f, name: _nm, ...meta } = d as unknown as Record<string, unknown>;
    const sig = JSON.stringify([vp.zoom, k, W, H, this.rot, desk, PREFS.checker ?? null, this.colors, ed.outlineMode, ed.showPixelGrid, this.sceneEpoch, ed.sceneEpoch, s.untracked, meta, ed.sceneSkip ? [...ed.sceneSkip].join() : '', ed.sceneOpacity]);
    const last = this.sceneKey;
    const same = !!last && last.sig === sig && last.ver === s.version && last.doc === d;
    const dx = last ? Math.round((vp.panX - last.panX) * k) : 0, dy = last ? Math.round((vp.panY - last.panY) * k) : 0;
    if (same && !dx && !dy && last.panX === vp.panX && last.panY === vp.panY) this.stats.scene = 'reuse';
    else if (same && Math.abs(dx) < W / 2 && Math.abs(dy) < H / 2) {
      // Pan: move what is there, then draw the strips that came into view.
      sctx.setTransform(1, 0, 0, 1, 0, 0);
      sctx.globalCompositeOperation = 'copy';
      sctx.drawImage(sc, dx, dy);
      sctx.globalCompositeOperation = 'source-over';
      const strips: [number, number, number, number][] = [];
      if (dx > 0) strips.push([0, 0, dx, H]); else if (dx < 0) strips.push([W + dx, 0, -dx, H]);
      if (dy > 0) strips.push([0, 0, W, dy]); else if (dy < 0) strips.push([0, H + dy, W, -dy]);
      // The shift is whole pixels: the scene's own pan moves by exactly that much (the rest is settled soon after).
      const panX = last.panX + dx / k, panY = last.panY + dy / k;
      const sbase: [number, number, number, number, number, number] = [vp.zoom * k, 0, 0, vp.zoom * k, panX * k, panY * k];
      for (const r of strips) this.drawScene(sctx, sbase, r);
      this.sceneKey = { sig, ver: s.version, doc: d, panX, panY };
      this.stats.scene = 'shift';
      clearTimeout(this.settleTimer);
      if (panX !== vp.panX || panY !== vp.panY) this.settleTimer = window.setTimeout(() => { this.sceneKey = null; ed.requestRender(); }, 140);
    } else {
      this.drawScene(sctx, base, null);
      this.sceneKey = { sig, ver: s.version, doc: d, panX: vp.panX, panY: vp.panY };
      this.stats.scene = 'full';
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1; ctx.filter = 'none'; ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(sc, 0, 0);
    this.overlays(base, W, H);
    this.stats.ms = +(performance.now() - t0).toFixed(2);
  }

  /** Pasteboard, page, art and grids into `ctx`; `clip` (device px x, y, w, h) limits it to a strip. */
  private drawScene(ctx: CanvasRenderingContext2D, base: [number, number, number, number, number, number], clip: [number, number, number, number] | null) {
    const { ed } = this, vp = ed.viewport, k = ed.dpr, s = ed.store, d = s.doc;
    const W = ctx.canvas.width, H = ctx.canvas.height;
    const keep = this.ctx;
    this.ctx = ctx; // the grid helpers draw into this.ctx
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1; ctx.filter = 'none'; ctx.globalCompositeOperation = 'source-over';
    if (clip) { ctx.beginPath(); ctx.rect(...clip); ctx.clip(); }
    // The view this scene was drawn for (a shifted scene keeps its own pan until it settles).
    const view = { zoom: base[0] / k, panX: base[4] / k, panY: base[5] / k };
    const savedPan = [vp.panX, vp.panY];
    vp.panX = view.panX; vp.panY = view.panY;
    try {
      const desk = PREFS.desk ?? { mode: 'theme', color: '#3c3c3c' };
      // The desk's checks are anchored to the view's pan: a pan copies the old picture over by whole pixels and draws
      // only the strips that came into view, and checks anchored to the screen's corner didn't line up with the copy
      // (seams that looked like stretched checks).
      if (desk.mode === 'checker') this.deskChecker().setTransform(new DOMMatrix([1, 0, 0, 1, Math.round(vp.panX * k), Math.round(vp.panY * k)]));
      if (desk.mode === 'checker') { this.ctx.fillStyle = this.deskChecker(); ctx.fillRect(0, 0, W, H); }
      else { ctx.fillStyle = desk.mode === 'color' ? desk.color : this.colors.pasteboard; ctx.fillRect(0, 0, W, H); }

      // Page (Inkscape): a soft glow around it, then the page itself (transparent = checks).
      const a0 = { x: vp.panX * k, y: vp.panY * k }, aw = d.width * vp.zoom * k, ah = d.height * vp.zoom * k;
      ctx.save();
      ctx.shadowColor = 'rgba(255,255,255,.28)'; ctx.shadowBlur = 10 * k;
      ctx.fillStyle = desk.mode === 'checker' ? this.deskChecker() : '#ffffff';
      ctx.fillRect(a0.x, a0.y, aw, ah);
      for (const ab of d.artboards ?? []) ctx.fillRect(a0.x + ab.x * vp.zoom * k, a0.y + ab.y * vp.zoom * k, ab.w * vp.zoom * k, ab.h * vp.zoom * k);
      ctx.restore();
      paintPageBackdrop(ctx, d, a0.x, a0.y, aw, ah);
      // More artboards (Illustrator): each with the page's backdrop.
      for (const ab of d.artboards ?? []) paintPageBackdrop(ctx, d, a0.x + ab.x * vp.zoom * k, a0.y + ab.y * vp.zoom * k, ab.w * vp.zoom * k, ab.h * vp.zoom * k);

      // Scene; a seamless texture is also shown tiled all around the page, faded, so its edges can be matched.
      if (d.seamless) {
        ctx.save();
        for (const [tx, ty] of [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]) {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.globalAlpha = 1; ctx.filter = 'none'; ctx.globalCompositeOperation = 'source-over';
          paintPageBackdrop(ctx, d, a0.x + tx * aw, a0.y + ty * ah, aw, ah);
          ctx.save();
          ed.renderer.draw(ctx, [base[0], 0, 0, base[3], base[4] + tx * aw, base[5] + ty * ah], d.root, { outlineMode: ed.outlineMode });
          ctx.restore();
        }
        ctx.restore();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1; ctx.filter = 'none'; ctx.globalCompositeOperation = 'source-over';
        // Fade the copies (everything around the page) so the real page stands out.
        ctx.beginPath(); ctx.rect(a0.x - aw, a0.y - ah, aw * 3, ah * 3); ctx.rect(a0.x, a0.y, aw, ah);
        ctx.fillStyle = 'rgba(40,40,40,.42)'; ctx.fill('evenodd');
      }
      // Only what can be seen (plus a margin) is drawn; a rotated view sees a wider square around its center.
      const vis0 = vp.visibleWorld();
      // A strip: only what lies in it.
      const vis = clip ? { x: (clip[0] / k - vp.panX) / vp.zoom, y: (clip[1] / k - vp.panY) / vp.zoom, w: clip[2] / k / vp.zoom, h: clip[3] / k / vp.zoom } : vis0;
      const grow = (this.rot ? (Math.hypot(vis.w, vis.h) - Math.min(vis.w, vis.h)) / 2 : 0) + 64 / vp.zoom;
      const cull = { x: vis.x - grow, y: vis.y - grow, w: vis.w + grow * 2, h: vis.h + grow * 2 };
      // Zoomed out over the whole page, nearly everything shows and checking each object costs more than it saves.
      const whole = !clip && cull.x <= 0 && cull.y <= 0 && cull.x + cull.w >= d.width && cull.y + cull.h >= d.height;
      // The Shape Builder fades the rest of the canvas (Inkscape): everything it isn't building with is drawn into its
      // own layer and laid down see-through, on and off the page alike.
      const fade = ed.sceneOpacity < 1 ? this.fadeLayer(ctx.canvas.width, ctx.canvas.height) : null;
      ed.renderer.draw(fade ?? ctx, base, d.root, { outlineMode: ed.outlineMode, cull: whole ? undefined : cull, skip: ed.sceneSkip ?? undefined });
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1; ctx.filter = 'none'; ctx.globalCompositeOperation = 'source-over';
      if (fade) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, ed.sceneOpacity);
        ctx.drawImage(fade.canvas, 0, 0);
        ctx.restore();
      }

      // Page border + pixel grid
      ctx.strokeStyle = desk.mode === 'checker' ? 'rgba(235,235,235,.9)' : 'rgba(0,0,0,.35)';
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(a0.x) + 0.5, Math.round(a0.y) + 0.5, Math.round(aw), Math.round(ah));
      for (const ab of d.artboards ?? []) ctx.strokeRect(Math.round(a0.x + ab.x * vp.zoom * k) + 0.5, Math.round(a0.y + ab.y * vp.zoom * k) + 0.5, Math.round(ab.w * vp.zoom * k), Math.round(ab.h * vp.zoom * k));
      // Bleed (Illustrator): a red box around the page.
      const bl = d.bleed;
      if (bl && (bl.top || bl.right || bl.bottom || bl.left)) {
        const z = vp.zoom * k;
        ctx.strokeStyle = 'rgba(230,40,40,.9)';
        ctx.strokeRect(Math.round(a0.x - bl.left * z) + 0.5, Math.round(a0.y - bl.top * z) + 0.5, Math.round(aw + (bl.left + bl.right) * z), Math.round(ah + (bl.top + bl.bottom) * z));
      }
      if (ed.showPixelGrid && PREFS.pixelGrid !== false && vp.zoom * 100 >= (PREFS.pixelGridZoom ?? 4000)) this.pixelGrid();
      const grid = d.grid;
      if (grid?.show && grid.spacing * vp.zoom >= 5) this.docGrid(grid);
    } finally {
      vp.panX = savedPan[0]; vp.panY = savedPan[1];
      ctx.restore();
      this.ctx = keep;
    }
  }

  /** Guides, outlines, selection, tool overlays, snapping cues and rulers: drawn over the scene every frame. */
  private overlays(base: [number, number, number, number, number, number], W: number, H: number) {
    const { ctx, ed } = this;
    const vp = ed.viewport, k = ed.dpr, s = ed.store, d = s.doc;
    // Guides
    if (ed.snapper.settings.guides) for (const g of d.guides) {
      // The guide under the pointer (or being dragged) is drawn in the inverse of what's behind it, thicker, so it's
      // plain that it can be grabbed.
      const hot = this.hotGuide === g.id || this.selGuide === g.id;
      ctx.save();
      if (hot) { ctx.globalCompositeOperation = 'difference'; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3 * k; }
      else { ctx.strokeStyle = 'rgba(0,200,255,.75)'; ctx.lineWidth = 1; }
      ctx.beginPath();
      if (g.axis === 'x') { const x = Math.round((g.pos * vp.zoom + vp.panX) * k) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, H); }
      else { const y = Math.round((g.pos * vp.zoom + vp.panY) * k) + 0.5; ctx.moveTo(0, y); ctx.lineTo(W, y); }
      ctx.stroke();
      ctx.restore();
    }

    // Artboard names above their top-left corners (Illustrator), when there is more than one or the Artboard tool is on.
    if ((d.artboards?.length ?? 0) > 0 || ed.tool?.id === 'artboard') {
      ctx.save();
      ctx.font = `${11 * k}px Inter, system-ui, sans-serif`; ctx.textBaseline = 'bottom';
      const picked = ed.tool?.id === 'artboard' ? (ed.tool as unknown as { picked: string }).picked : null;
      allArtboards(d).forEach((ab, i) => {
        const p = vp.toScreen({ x: ab.x, y: ab.y });
        ctx.fillStyle = picked === ab.id ? '#4c8dff' : 'rgba(200,200,200,.85)';
        ctx.fillText(`${String(i + 1).padStart(2, '0')} - ${ab.name}`, p.x * k, (p.y - 3) * k);
      });
      ctx.restore();
    }

    // Hover + selection outlines
    if (ed.hoverId && !s.selection.includes(ed.hoverId) && s.get(ed.hoverId)) {
      ctx.strokeStyle = COLORS.hover; ctx.lineWidth = 1.5 * k;
      ed.renderer.outline(ctx, ed.hoverId, base); ctx.stroke();
    }
    // Alt+wheel's pick: a bold outline for a moment.
    if (ed.flash && performance.now() < ed.flash.until && s.get(ed.flash.id)) {
      ctx.save(); ctx.strokeStyle = PREFS.pickHighlight ?? COLORS.hover; ctx.lineWidth = 3 * k; ctx.globalAlpha = 0.9;
      ed.renderer.outline(ctx, ed.flash.id, base); ctx.stroke(); ctx.restore();
    } else if (ed.flash) ed.flash = null;
    // Inkscape: a dashed box around every selected object.
    const cue = ed.cues.cue;
    if (ed.tool?.id === 'select' && !ed.tool.busy?.() && cue !== 'box') for (const id of s.selection) {
      if (!s.get(id)) continue;
      ctx.strokeStyle = 'rgba(42,42,255,.85)'; ctx.lineWidth = k;
      ed.renderer.outline(ctx, id, base); ctx.stroke();
    }
    if (ed.tool?.id === 'select' && !ed.tool.busy?.() && cue !== 'outline') for (const id of s.selection) {
      if (!s.get(id)) continue;
      const b = ed.boxOf(id);
      if (!b) continue;
      const p = vp.toScreen(b), x = Math.round(p.x * k) + 0.5, y = Math.round(p.y * k) + 0.5, w = Math.round(b.w * vp.zoom * k), hh = Math.round(b.h * vp.zoom * k);
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.setLineDash([]); ctx.strokeRect(x, y, w, hh);
      ctx.strokeStyle = '#2a2aff'; ctx.setLineDash([4 * k, 4 * k]); ctx.strokeRect(x, y, w, hh);
      ctx.setLineDash([]);
    }
    if (s.scope && s.get(s.scope)) {
      ctx.setLineDash([4 * k, 3 * k]); ctx.strokeStyle = 'rgba(255,181,71,.7)'; ctx.lineWidth = k;
      ed.renderer.outline(ctx, s.scope, base);
      ctx.stroke(); ctx.setLineDash([]);
    }

    // The Export window's area (Inkscape's “show export area”): dashed boxes, dimmed outside when it is one box.
    // (Only while the Export window is open and showing: a closed or hidden window leaves nothing behind.)
    const xpOwner = ed.exportAreaOwner;
    if (ed.exportArea?.length && xpOwner?.isConnected && xpOwner.getClientRects().length > 0) {
      ctx.save();
      ctx.lineWidth = k; ctx.setLineDash([6 * k, 4 * k]);
      for (const r of ed.exportArea) {
        const p = vp.toScreen(r), x = Math.round(p.x * k) + 0.5, y = Math.round(p.y * k) + 0.5, w = Math.round(r.w * vp.zoom * k), hh = Math.round(r.h * vp.zoom * k);
        ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineDashOffset = 0; ctx.strokeRect(x, y, w, hh);
        ctx.strokeStyle = '#3ddc97'; ctx.lineDashOffset = 5 * k; ctx.strokeRect(x, y, w, hh);
      }
      ctx.restore();
    }
    // Kept measurements (above the art, below the tool's own handles).
    if (ed.store.doc.measures?.length) drawMeasures(ctx, ed);
    ed.tool?.overlay?.(ctx);
    for (const f of ed.overlays) { ctx.save(); try { f(ctx); } catch { /* a panel's overlay never breaks the canvas */ } ctx.restore(); }
    drawTextWidth(ctx, ed, this.special?.kind === 'textw' || this.hotTextW);
    // Symmetry drawing: its lines (and center) stay on the canvas while it is on, whatever the tool.
    if (ed.symmetry.mode !== 'off') {
      const c = symmetryCenter(ed), len = Math.max(ed.store.doc.width, ed.store.doc.height) * 4 + 4000 / Math.max(0.01, vp.zoom);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const hot = this.hotSym === 'line' || this.selSym || this.special?.kind === 'sym';
      ctx.strokeStyle = hot ? 'rgba(255, 92, 168, 1)' : 'rgba(255, 92, 168, .85)'; ctx.lineWidth = (hot ? 2 : 1) * k; ctx.setLineDash([6 * k, 4 * k]);
      ctx.beginPath();
      for (const [a, b] of symmetryLines(ed.symmetry, c, len)) { const A = vp.toScreen(a), B = vp.toScreen(b); ctx.moveTo(A.x * k, A.y * k); ctx.lineTo(B.x * k, B.y * k); }
      ctx.stroke();
      ctx.setLineDash([]);
      const C = vp.toScreen(c);
      ctx.fillStyle = '#ff5ca8'; ctx.beginPath(); ctx.arc(C.x * k, C.y * k, (this.hotSym === 'center' ? 6 : 4) * k, 0, Math.PI * 2); ctx.fill();
      // The turn handle (a ring on the line), where the line can be grabbed.
      if (GRAB_TOOLS.has(ed.tool?.id ?? '')) {
        const T = vp.toScreen(symmetryTurnHandle(ed));
        ctx.strokeStyle = '#ff5ca8'; ctx.lineWidth = 1.5 * k; ctx.fillStyle = this.hotSym === 'turn' ? '#ff5ca8' : '#ffffff';
        ctx.beginPath(); ctx.arc(T.x * k, T.y * k, 4.5 * k, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      ctx.restore();
    }

    // Snap guides & distances
    for (const l of ed.overlay.lines) {
      ctx.strokeStyle = COLORS.snap; ctx.lineWidth = k;
      ctx.beginPath();
      if (l.axis === 'x') { const x = Math.round((l.pos * vp.zoom + vp.panX) * k) + 0.5; ctx.moveTo(x, (l.from * vp.zoom + vp.panY) * k); ctx.lineTo(x, (l.to * vp.zoom + vp.panY) * k); }
      else { const y = Math.round((l.pos * vp.zoom + vp.panY) * k) + 0.5; ctx.moveTo((l.from * vp.zoom + vp.panX) * k, y); ctx.lineTo((l.to * vp.zoom + vp.panX) * k, y); }
      ctx.stroke();
    }
    // Inkscape's snap indicator: a small square on the spot and what snapped to what.
    const sh = ed.snapper.hint;
    if (sh?.rays?.length) {
      // Construction guides (VectorCraft's Smart Guides): the ray from the point the drag leaves from, run on past it.
      ctx.save();
      ctx.strokeStyle = COLORS.snap; ctx.lineWidth = k; ctx.setLineDash([5 * k, 4 * k]);
      ctx.beginPath();
      for (const [a, b] of sh.rays) {
        const A = vp.toScreen(a), B = vp.toScreen(b), dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy) || 1, ext = Math.max(W, H) / k;
        ctx.moveTo(A.x * k, A.y * k); ctx.lineTo((B.x + (dx / L) * ext) * k, (B.y + (dy / L) * ext) * k);
      }
      ctx.stroke(); ctx.restore();
    }
    if (sh) {
      const p = vp.toScreen(sh.p), x = p.x * k, y = p.y * k, r = 5 * k;
      ctx.lineWidth = 1.5 * k; ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.strokeRect(x - r - k, y - r - k, 2 * r + 2 * k, 2 * r + 2 * k);
      ctx.strokeStyle = COLORS.snap; ctx.strokeRect(x - r, y - r, 2 * r, 2 * r);
      ctx.font = `600 ${10.5 * k}px Inter, system-ui, sans-serif`;
      label(ctx, sh.text, { x: x + 14 * k + ctx.measureText(sh.text).width / 2, y: y + 18 * k }, k);
    }
    for (const dd of ed.overlay.distances) {
      const p1 = vp.toScreen({ x: dd.x1, y: dd.y1 }), p2 = vp.toScreen({ x: dd.x2, y: dd.y2 });
      ctx.strokeStyle = COLORS.snap; ctx.lineWidth = k;
      ctx.beginPath(); ctx.moveTo(p1.x * k, p1.y * k); ctx.lineTo(p2.x * k, p2.y * k);
      if (dd.equal) {
        // Equal-spacing snap: end ticks on each matched gap, so the equal gaps read as one set (Inkscape).
        const dx = p2.x - p1.x, dy = p2.y - p1.y, L = Math.hypot(dx, dy) || 1, nx = (-dy / L) * 5, ny = (dx / L) * 5;
        for (const q of [p1, p2]) { ctx.moveTo((q.x - nx) * k, (q.y - ny) * k); ctx.lineTo((q.x + nx) * k, (q.y + ny) * k); }
      }
      ctx.stroke();
      label(ctx, fmt(dd.value), { x: ((p1.x + p2.x) / 2) * k, y: ((p1.y + p2.y) / 2) * k }, k);
    }
    const tp = ed.overlay.touch;
    if (tp && tp.length > 1) {
      // Inkscape's touch-selection line.
      ctx.strokeStyle = '#ff3b30'; ctx.lineWidth = 1.5 * k; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.beginPath(); tp.forEach((w, i) => { const p = vp.toScreen(w); if (i) ctx.lineTo(p.x * k, p.y * k); else ctx.moveTo(p.x * k, p.y * k); }); ctx.stroke();
    }
    const m = ed.overlay.marquee;
    if (m) {
      const p = vp.toScreen(m);
      ctx.fillStyle = 'rgba(76,141,255,.08)'; ctx.strokeStyle = 'rgba(76,141,255,.9)'; ctx.lineWidth = k;
      ctx.fillRect(p.x * k, p.y * k, m.w * vp.zoom * k, m.h * vp.zoom * k);
      ctx.strokeRect(Math.round(p.x * k) + 0.5, Math.round(p.y * k) + 0.5, Math.round(m.w * vp.zoom * k), Math.round(m.h * vp.zoom * k));
    }
    this.rulers();
    this.updateScrollbars();
    for (const fn of this.afterRender) fn();
  }

  // ───────────── scroll bars ─────────────
  private hBar: HTMLDivElement;
  private vBar: HTMLDivElement;
  private corner: HTMLElement;
  /**
   * What the scroll bars span (document units): the page, the drawing and what is in view, with half a view to spare
   * on every side, kept inside the scrolling limit.
   */
  private scrollExtent() {
    const ed = this.ed, s = ed.store, d = s.doc, vp = ed.viewport, v = vp.visibleWorld();
    let x0 = Math.min(0, v.x), y0 = Math.min(0, v.y), x1 = Math.max(d.width, v.x + v.w), y1 = Math.max(d.height, v.y + v.h);
    for (const a of d.artboards ?? []) { x0 = Math.min(x0, a.x); y0 = Math.min(y0, a.y); x1 = Math.max(x1, a.x + a.w); y1 = Math.max(y1, a.y + a.h); }
    const art = this.drawingBox();
    if (art) { x0 = Math.min(x0, art.x); y0 = Math.min(y0, art.y); x1 = Math.max(x1, art.x + art.w); y1 = Math.max(y1, art.y + art.h); }
    x0 -= v.w / 2; y0 -= v.h / 2; x1 += v.w / 2; y1 += v.h / 2;
    const L = vp.limit;
    if (L > 0) { x0 = Math.max(x0, vp.home.x - L - v.w / 2); y0 = Math.max(y0, vp.home.y - L - v.h / 2); x1 = Math.min(x1, vp.home.x + L + v.w / 2); y1 = Math.min(y1, vp.home.y + L + v.h / 2); }
    return { x0, y0, x1, y1, v };
  }
  private drawingCache: { ver: number; box: { x: number; y: number; w: number; h: number } | null } | null = null;
  private drawingBox() {
    const s = this.ed.store;
    if (this.drawingCache?.ver === s.version) return this.drawingCache.box;
    const ids = s.doc.root.flatMap((id) => (s.get(id)?.type === 'layer' ? (s.get(id) as { children: string[] }).children : [id]));
    let box: { x: number; y: number; w: number; h: number } | null = null;
    try { box = ids.length ? selectionBoundsOf(s, ids) : null; } catch { box = null; }
    this.drawingCache = { ver: s.version, box };
    return box;
  }
  private updateScrollbars() {
    const on = PREFS.scrollbars !== false && !this.rot;
    this.hBar.hidden = this.vBar.hidden = this.corner.hidden = !on;
    if (!on) return;
    const { x0, y0, x1, y1, v } = this.scrollExtent();
    const put = (bar: HTMLElement, a: number, len: number, total: number) => {
      const track = bar.querySelector<HTMLElement>('.sb-track')!, thumb = track.firstElementChild as HTMLElement, horiz = bar.classList.contains('h');
      const size = horiz ? track.clientWidth : track.clientHeight;
      const t = Math.max(24, (len / total) * size), at = Math.max(0, Math.min(size - t, (a / Math.max(1e-9, total - len)) * (size - t)));
      thumb.style[horiz ? 'width' : 'height'] = `${t}px`;
      thumb.style[horiz ? 'left' : 'top'] = `${at}px`;
      bar.classList.toggle('full', len >= total - 1e-6);
    };
    put(this.hBar, v.x - x0, v.w, x1 - x0);
    put(this.vBar, v.y - y0, v.h, y1 - y0);
  }
  private bindScrollbars() {
    for (const bar of [this.hBar, this.vBar]) {
      const horiz = bar.classList.contains('h');
      const track = bar.querySelector<HTMLElement>('.sb-track')!, thumb = track.firstElementChild as HTMLElement;
      // The arrows step the view (held: they keep stepping).
      for (const [cls, dir] of [['.sb-dec', -1], ['.sb-inc', 1]] as const) {
        const b = bar.querySelector<HTMLElement>(cls)!;
        b.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          e.preventDefault(); e.stopPropagation();
          const step = () => { const vp = this.ed.viewport; if (horiz) vp.panX -= dir * 40; else vp.panY -= dir * 40; this.ed.store.emit('view'); this.ed.requestRender(); };
          step();
          let t = window.setTimeout(function again() { step(); t = window.setTimeout(again, 40); }, 350);
          const stop = () => { clearTimeout(t); window.removeEventListener('pointerup', stop); };
          window.addEventListener('pointerup', stop);
        });
      }
      track.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        const vp = this.ed.viewport, ext = this.scrollExtent();
        const size = horiz ? track.clientWidth : track.clientHeight, tsize = horiz ? thumb.offsetWidth : thumb.offsetHeight;
        const total = horiz ? ext.x1 - ext.x0 : ext.y1 - ext.y0, len = horiz ? ext.v.w : ext.v.h;
        const perPx = (total - len) / Math.max(1, size - tsize);
        if (e.target === track) {
          // A click on the track pages by most of a view toward the click.
          const r = thumb.getBoundingClientRect(), before = horiz ? e.clientX < r.left : e.clientY < r.top;
          const step = (before ? -1 : 1) * len * 0.9 * vp.zoom;
          if (horiz) vp.panX -= step; else vp.panY -= step;
          this.ed.store.emit('view'); this.ed.requestRender();
          return;
        }
        track.setPointerCapture(e.pointerId);
        bar.classList.add('drag');
        const p0 = horiz ? e.clientX : e.clientY, pan0 = horiz ? vp.panX : vp.panY;
        const mv = (ev: PointerEvent) => {
          const d = ((horiz ? ev.clientX : ev.clientY) - p0) * perPx * vp.zoom;
          if (horiz) vp.panX = pan0 - d; else vp.panY = pan0 - d;
          this.ed.store.emit('view'); this.ed.requestRender();
        };
        const up = () => { bar.classList.remove('drag'); track.removeEventListener('pointermove', mv); track.removeEventListener('pointerup', up); };
        track.addEventListener('pointermove', mv); track.addEventListener('pointerup', up);
      });
      bar.addEventListener('wheel', (e) => {
        e.preventDefault();
        const vp = this.ed.viewport, dlt = (e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 16 : 1);
        if (horiz) vp.panX -= dlt; else vp.panY -= dlt;
        this.ed.requestRender();
      }, { passive: false });
    }
  }
  /** Called after every frame (the task bar follows the selection with it). */
  readonly afterRender: (() => void)[] = [];

  /** The document grid (rectangular or isometric), over the whole view; every `major`th line is stronger. */
  private docGrid(g: DocGrid) {
    const { ctx, ed } = this, vp = ed.viewport, k = ed.dpr;
    const v = vp.visibleWorld(), step = g.spacing, major = g.major ?? 5;
    const col = g.color ?? '#4c8dff';
    const S = (x: number, y: number) => ({ x: (x * vp.zoom + vp.panX) * k, y: (y * vp.zoom + vp.panY) * k });
    const pass = (strong: boolean) => {
      ctx.strokeStyle = col; ctx.globalAlpha = strong ? 0.38 : 0.16; ctx.lineWidth = 1;
      ctx.beginPath();
      if (g.type === 'rect') {
        for (let i = Math.floor(v.x / step); i * step <= v.x + v.w; i++) { if ((i % major === 0) !== strong) continue; const a = S(i * step, v.y), b = S(i * step, v.y + v.h); ctx.moveTo(Math.round(a.x) + 0.5, a.y); ctx.lineTo(Math.round(b.x) + 0.5, b.y); }
        for (let j = Math.floor(v.y / step); j * step <= v.y + v.h; j++) { if ((j % major === 0) !== strong) continue; const a = S(v.x, j * step), b = S(v.x + v.w, j * step); ctx.moveTo(a.x, Math.round(a.y) + 0.5); ctx.lineTo(b.x, Math.round(b.y) + 0.5); }
      } else {
        // Isometric: vertical lines plus lines at ±30°, all through one lattice.
        const cw = step * Math.cos(Math.PI / 6), t = Math.tan(Math.PI / 6);
        for (let i = Math.floor(v.x / cw); i * cw <= v.x + v.w; i++) { if ((i % major === 0) !== strong) continue; const a = S(i * cw, v.y), b = S(i * cw, v.y + v.h); ctx.moveTo(Math.round(a.x) + 0.5, a.y); ctx.lineTo(Math.round(b.x) + 0.5, b.y); }
        // Lines y = ±t·x + c, with c on multiples of the spacing.
        for (const sg of [1, -1]) {
          const c0 = Math.min(v.y - sg * t * v.x, v.y - sg * t * (v.x + v.w)), c1 = Math.max(v.y + v.h - sg * t * v.x, v.y + v.h - sg * t * (v.x + v.w));
          for (let j = Math.floor(c0 / step); j * step <= c1; j++) { if ((j % major === 0) !== strong) continue; const c = j * step; const a = S(v.x, sg * t * v.x + c), b = S(v.x + v.w, sg * t * (v.x + v.w) + c); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
        }
      }
      ctx.stroke();
    };
    pass(false); pass(true);
    ctx.globalAlpha = 1;
  }

  private deskPattern: CanvasPattern | null = null;
  private deskKey = '';
  /** Inkscape's dark checkerboard for the desk. */
  private fadeCanvas: HTMLCanvasElement | null = null;
  /** A cleared scratch layer the size of the canvas (the Shape Builder's faded scene is drawn into it). */
  private fadeLayer(w: number, h: number): CanvasRenderingContext2D {
    const c = (this.fadeCanvas ??= document.createElement('canvas'));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const x = c.getContext('2d', { willReadFrequently: PREFS.canvasEdges !== 'fast' } as CanvasRenderingContext2DSettings)!;
    x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.filter = 'none'; x.globalCompositeOperation = 'source-over';
    x.clearRect(0, 0, w, h);
    return x;
  }

  private deskChecker(): CanvasPattern {
    const [ca, cb] = deskChecks();
    if (!this.deskPattern || this.deskKey !== ca + cb) {
      this.deskKey = ca + cb;
      const c = document.createElement('canvas'); c.width = c.height = 16;
      const g = c.getContext('2d')!;
      g.fillStyle = ca; g.fillRect(0, 0, 16, 16);
      g.fillStyle = cb; g.fillRect(0, 0, 8, 8); g.fillRect(8, 8, 8, 8);
      this.deskPattern = this.ctx.createPattern(c, 'repeat');
    }
    return this.deskPattern!;
  }

  private pixelGrid() {
    const { ctx, ed } = this, vp = ed.viewport, k = ed.dpr;
    const v = vp.visibleWorld();
    ctx.strokeStyle = 'rgba(128,128,128,.22)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = Math.floor(v.x); x <= v.x + v.w; x++) { const sx = Math.round((x * vp.zoom + vp.panX) * k) + 0.5; ctx.moveTo(sx, 0); ctx.lineTo(sx, this.canvas.height); }
    for (let y = Math.floor(v.y); y <= v.y + v.h; y++) { const sy = Math.round((y * vp.zoom + vp.panY) * k) + 0.5; ctx.moveTo(0, sy); ctx.lineTo(this.canvas.width, sy); }
    ctx.stroke();
  }

  private rulers() {
    if (!RULER) return;
    const { ctx, ed } = this, vp = ed.viewport, k = ed.dpr, W = this.canvas.width, H = this.canvas.height;
    const R = RULER * k;
    const uf = UNITS[ed.unit];
    ctx.fillStyle = this.colors.ruler;
    ctx.fillRect(0, 0, W, R); ctx.fillRect(0, 0, R, H);
    ctx.strokeStyle = this.colors.line; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, R + 0.5); ctx.lineTo(W, R + 0.5); ctx.moveTo(R + 0.5, 0); ctx.lineTo(R + 0.5, H); ctx.stroke();

    // Tick spacing: nice step ≥ 50 screen px.
    const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000];
    const stepU = [0.1, 0.2, 0.25, 0.5, ...steps].find((s) => s * uf * vp.zoom >= 60) ?? 10000;
    const step = stepU * uf;
    const lab = (v: number) => String(Math.round((v / uf) * 1000) / 1000);
    const v = vp.visibleWorld();
    ctx.fillStyle = this.colors.text; ctx.strokeStyle = this.colors.tick;
    ctx.font = `${9 * k}px Inter, system-ui, sans-serif`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.beginPath();
    for (let x = Math.floor(v.x / step) * step; x <= v.x + v.w; x += step) {
      const sx = Math.round((x * vp.zoom + vp.panX) * k) + 0.5;
      if (sx < R) continue;
      ctx.moveTo(sx, R * 0.35); ctx.lineTo(sx, R);
      ctx.fillText(lab(x), sx + 3 * k, 2 * k);
      for (let i = 1; i < 5; i++) { const mx = sx + (step / 5) * i * vp.zoom * k; ctx.moveTo(mx, R * 0.75); ctx.lineTo(mx, R); }
    }
    ctx.save();
    for (let y = Math.floor(v.y / step) * step; y <= v.y + v.h; y += step) {
      const sy = Math.round((y * vp.zoom + vp.panY) * k) + 0.5;
      if (sy < R) continue;
      ctx.moveTo(R * 0.35, sy); ctx.lineTo(R, sy);
      for (let i = 1; i < 5; i++) { const my = sy + (step / 5) * i * vp.zoom * k; ctx.moveTo(R * 0.75, my); ctx.lineTo(R, my); }
    }
    ctx.stroke();
    for (let y = Math.floor(v.y / step) * step; y <= v.y + v.h; y += step) {
      const sy = Math.round((y * vp.zoom + vp.panY) * k);
      if (sy < R) continue;
      ctx.save(); ctx.translate(2 * k, sy + 3 * k); ctx.rotate(Math.PI / 2); ctx.textBaseline = 'bottom'; ctx.fillText(lab(y), 0, 0); ctx.restore();
    }
    ctx.restore();
    // Selection extent on rulers
    const b = ed.selectionBounds();
    if (b) {
      ctx.fillStyle = 'rgba(76,141,255,.35)';
      ctx.fillRect((b.x * vp.zoom + vp.panX) * k, 0, b.w * vp.zoom * k, R);
      ctx.fillRect(0, (b.y * vp.zoom + vp.panY) * k, R, b.h * vp.zoom * k);
    }
    ctx.fillStyle = this.colors.ruler; ctx.fillRect(0, 0, R, R);
    // Guide lock in the ruler corner (Inkscape).
    {
      const locked = !!ed.store.doc.guidesLocked, cx = R / 2, cy = R / 2 + 1 * k, u = k;
      ctx.save();
      ctx.fillStyle = locked ? '#4c8dff' : this.colors.text;
      ctx.globalAlpha = locked ? 1 : 0.55;
      ctx.fillRect(cx - 4 * u, cy - 1 * u, 8 * u, 6 * u);
      ctx.lineWidth = 1.4 * u; ctx.strokeStyle = ctx.fillStyle;
      ctx.beginPath(); ctx.arc(cx + (locked ? 0 : 2 * u), cy - 2 * u, 2.6 * u, Math.PI, 0); if (locked) ctx.lineTo(cx + 2.6 * u, cy - 1 * u); ctx.stroke();
      ctx.restore();
    }
  }

  // ───────────── input ─────────────
  private info(e: PointerEvent | MouseEvent): PointerInfo {
    const r = this.canvas.getBoundingClientRect();
    let screen = { x: e.clientX - r.left, y: e.clientY - r.top };
    if (this.rot) {
      // The element is turned about its center: undo that turn so tools see the unrotated canvas.
      const a = -this.rot * Math.PI / 180, cx = this.canvas.clientWidth / 2, cy = this.canvas.clientHeight / 2;
      const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      screen = { x: cx + dx * Math.cos(a) - dy * Math.sin(a), y: cy + dx * Math.sin(a) + dy * Math.cos(a) };
    }
    const ctrl = e.ctrlKey || e.metaKey, shift = e.shiftKey;
    const mods = { shift, ctrl, alt: e.altKey };
    const constrain = held('drag.constrain', mods), alt2 = held('drag.center', mods), free = held('drag.free', mods);
    const skewHeld = held('drag.skew', mods);
    const skewBoth = (PREFS.skewMode ?? 'side') === 'both' ? !skewHeld : skewHeld;
    return { screen, world: this.ed.viewport.toWorld(screen), shift, alt: e.altKey, ctrl, button: e.button, clicks: e.detail, native: e, constrain, alt2, free, skewBoth };
  }

  /** The last pointer event of a left-button drag (auto-pan replays it as the view moves). */
  private dragEvt: PointerEvent | null = null;
  private panning = false;
  /**
   * Auto-pan (like SurfacePaint's graph editor): while dragging an object, a box, a node or a new shape near the
   * canvas's edges (or a little past them), the view glides that way, faster the closer the pointer is to the edge
   * and beyond, and the drag goes on under the pointer. Not for the hand / zoom tools, nor far outside the canvas (a
   * drop onto a panel).
   */
  private startAutoPan() {
    if (this.panning || this.ed.tool.id === 'hand' || this.ed.tool.id === 'zoom') return;
    this.panning = true;
    const ed = this.ed, c = this.canvas, EDGE = 28, OUT = 80;
    const step = () => {
      const e = this.dragEvt, pr = this.press;
      if (!this.down || !e || this.special) { this.panning = false; this.dragEvt = null; return; }
      const pi = this.info(e), w = c.clientWidth, h = c.clientHeight, p = pi.screen;
      const moved = !pr || Math.hypot(p.x - pr.x, p.y - pr.y) > 6;
      const far = p.x < -OUT || p.y < -OUT || p.x > w + OUT || p.y > h + OUT;
      const lo = RULER + EDGE;
      const depth = (v: number, a: number, b: number) => (v < a ? v - a : v > b ? v - b : 0);
      const dx = depth(p.x, lo, w - EDGE), dy = depth(p.y, lo, h - EDGE);
      if (moved && !far && (dx || dy)) {
        const sp = (d: number) => Math.sign(d) * Math.min(28, 2 + Math.abs(d) * 0.35);
        ed.viewport.panX -= dx ? sp(dx) : 0;
        ed.viewport.panY -= dy ? sp(dy) : 0;
        // The same screen point is a new page point now: let the tool follow.
        const again = this.info(e);
        this.onCursor(again.world);
        ed.tool.move?.(again, true);
        ed.requestRender();
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  private hitGuide(p: Vec) {
    const vp = this.ed.viewport;
    if (!this.ed.snapper.settings.guides) return null;
    for (const g of this.ed.store.doc.guides) {
      if (g.locked || this.ed.store.doc.guidesLocked) continue;
      const sp = g.axis === 'x' ? g.pos * vp.zoom + vp.panX : g.pos * vp.zoom + vp.panY;
      if (Math.abs((g.axis === 'x' ? p.x : p.y) - sp) <= 3) return g;
    }
    return null;
  }

  /** The part of the symmetry overlay under a screen point. */
  private symHit(p: Vec): SymPart | null {
    const ed = this.ed;
    if (ed.symmetry.mode === 'off') return null;
    const vp = ed.viewport, C = vp.toScreen(symmetryCenter(ed)), T = vp.toScreen(symmetryTurnHandle(ed));
    if (Math.hypot(T.x - p.x, T.y - p.y) <= 7) return 'turn';
    if (Math.hypot(C.x - p.x, C.y - p.y) <= 7) return 'center';
    const len = Math.max(ed.store.doc.width, ed.store.doc.height) * 4 + 4000 / Math.max(0.01, vp.zoom);
    for (const [a, b] of symmetryLines(ed.symmetry, symmetryCenter(ed), len)) {
      const A = vp.toScreen(a), B = vp.toScreen(b), dx = B.x - A.x, dy = B.y - A.y, L = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - A.x) * dx + (p.y - A.y) * dy) / L));
      if (Math.hypot(A.x + dx * t - p.x, A.y + dy * t - p.y) <= 4) return 'line';
    }
    return null;
  }

  /**
   * Delete / Backspace over a guide or the mirror line (or after clicking one): it goes away. True when it did.
   * Works with any tool, since only the pointer's spot counts.
   */
  deleteHot(): boolean {
    const ed = this.ed, d = ed.store.doc, p = this.lastPointer;
    if (this.down) return false;
    // A kept measurement under the pointer or picked: deleted (the Measure tool also deletes the picked one).
    const hm = GRAB_TOOLS.has(ed.tool.id) || ed.tool.id === 'measure' ? hitMeasure(ed, p) : null;
    const pickedM = measureState.sel ? measuresOf(ed).find((m) => m.id === measureState.sel) : null;
    if (hm || (pickedM && (!ed.store.selection.length || ed.tool.id === 'measure'))) { removeMeasure(ed, (hm?.m ?? pickedM)!.id); return true; }
    const g = this.hitGuide(p) ?? (this.selGuide ? d.guides.find((q) => q.id === this.selGuide) ?? null : null);
    if (g) {
      d.guides = d.guides.filter((q) => q.id !== g.id);
      this.selGuide = this.hotGuide = null;
      ed.store.emit('change'); ed.store.commit('Remove guide');
      ed.requestRender();
      return true;
    }
    if (this.symHit(p) || this.selSym) {
      ed.symmetry.mode = 'off';
      this.selSym = false; this.hotSym = null;
      ed.status('Symmetry off');
      ed.hooks.toolOptionsChanged?.();
      ed.requestRender();
      return true;
    }
    return false;
  }

  /** Right-click menu of a guide. */
  private guideMenu(g: Guide, x: number, y: number) {
    const s = this.ed.store, d = s.doc;
    const done = (label: string) => { s.emit('change'); s.commit(label); this.ed.requestRender(); };
    contextMenu(x, y, [
      { head: g.axis === 'x' ? 'Vertical guide' : 'Horizontal guide' },
      { label: 'Remove guide', icon: 'trash', run: () => { d.guides = d.guides.filter((q) => q !== g); done('Remove guide'); } },
      { label: g.locked ? 'Unlock guide' : 'Lock guide', icon: g.locked ? 'unlock' : 'lock', run: () => { g.locked = !g.locked; done(g.locked ? 'Lock guide' : 'Unlock guide'); } },
      null,
      { label: d.guidesLocked ? 'Unlock all guides' : 'Lock all guides', icon: 'lock', run: () => { d.guidesLocked = !d.guidesLocked; done('Lock guides'); } },
      { label: 'Delete all guides', icon: 'trash', run: () => { d.guides = []; done('Delete guides'); } },
    ]);
  }

  private bind() {
    const c = this.canvas, ed = this.ed;
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => {
      // The text width handle (Type and Selection tools): before anything else, so text being typed stays open.
      if (e.button === 0) {
        const tw = hitTextWidth(ed, this.info(e).screen);
        if (tw) {
          e.preventDefault();
          if (held('text.point', e)) { if (tw.n.boxWidth) pointText(ed, tw.id); this.syncEditorWidth(); ed.requestRender(); return; }
          const drag = beginTextWidth(ed, tw.id);
          if (drag) { c.setPointerCapture(e.pointerId); this.down = true; this.press = null; this.special = { kind: 'textw', drag, editing: !!this.editing }; return; }
        }
      }
      this.press = null;
      c.focus();
      this.commitText();
      const pi = this.info(e);
      c.setPointerCapture(e.pointerId);
      this.down = true;
      const vp = ed.viewport;
      // The ruler corner locks / unlocks all guides (Inkscape).
      if (e.button === 0 && pi.screen.x < RULER && pi.screen.y < RULER) {
        const d = ed.store.doc;
        d.guidesLocked = !d.guidesLocked;
        ed.store.emit('change'); ed.store.commit(d.guidesLocked ? 'Lock guides' : 'Unlock guides');
        ed.store.emit('status', d.guidesLocked ? 'Guides locked' : 'Guides unlocked');
        ed.requestRender();
        return;
      }
      // Right-click on a kept measurement: its menu.
      if (e.button === 2) {
        const hm = hitMeasure(ed, pi.screen);
        if (hm) {
          this.down = false; measureState.sel = hm.m.id; ed.requestRender();
          contextMenu(e.clientX, e.clientY, measureMenu(ed, hm.m, (m) => askText('Rename measurement', 'Name', m.name, (v) => { if (v) { m.name = v; ed.store.emit('change'); ed.store.commit('Rename measurement'); ed.requestRender(); } })));
          return;
        }
      }
      // Right-click on a guide: its menu.
      if (e.button === 2 && ed.snapper.settings.guides) {
        const vp2 = ed.viewport;
        const g = ed.store.doc.guides.find((q) => Math.abs((q.axis === 'x' ? pi.screen.x : pi.screen.y) - (q.axis === 'x' ? q.pos * vp2.zoom + vp2.panX : q.pos * vp2.zoom + vp2.panY)) <= 3);
        if (g) { this.down = false; this.guideMenu(g, e.clientX, e.clientY); return; }
      }
      if (e.button === 1 || (e.button === 0 && this.spaceHeld) || e.button === 2) {
        this.special = { kind: 'pan', start: pi.screen, panX: vp.panX, panY: vp.panY, right: e.button === 2 };
        c.style.cursor = 'grabbing';
        return;
      }
      // Rulers create guides.
      if ((pi.screen.y < RULER || pi.screen.x < RULER) && !ed.store.doc.guidesLocked) {
        const axis = pi.screen.y < RULER ? 'y' : 'x';
        const g = { id: uid('g'), axis: axis as 'x' | 'y', pos: axis === 'x' ? pi.world.x : pi.world.y };
        ed.store.doc.guides.push(g);
        ed.snapper.settings.guides = true;
        this.special = { kind: 'guide', id: g.id, axis: g.axis, isNew: true };
        ed.snapper.prepare([], ed.viewport.visibleWorld());
        return;
      }
      if (e.button === 0) {
        const lc = this.lastClick;
        const n = lc && performance.now() - lc.t < this.ed.doubleClickMs && Math.hypot(lc.x - pi.screen.x, lc.y - pi.screen.y) < 6 ? lc.n + 1 : 1;
        this.press = { x: pi.screen.x, y: pi.screen.y, n };
        pi.clicks = n;
      } else this.press = null;
      const hadPick = !!this.selGuide || this.selSym;
      this.selGuide = null; this.selSym = false;
      if (hadPick) ed.requestRender();
      if (e.button === 0 && GRAB_TOOLS.has(ed.tool.id) && !held('drag.free', e)) {
        // The mirror line: drag the center or the line to move it, the ring to turn it.
        const part = this.symHit(pi.screen);
        if (part && (ed.tool.id === 'symmetry' || part !== 'line' || !ed.hit(pi.world))) {
          this.special = { kind: 'sym', part, start: pi.world, c0: symmetryCenter(ed), moved: false };
          this.selSym = true; symState.dragging = true;
          ed.snapper.prepare([], ed.viewport.visibleWorld());
          return;
        }
      }
      if (e.button === 0 && GRAB_TOOLS.has(ed.tool.id) && !held('drag.free', e)) {
        // A kept measurement: its ends always, its line where no object is under the pointer.
        const hm = hitMeasure(ed, pi.screen);
        if (hm && (hm.part !== 'line' || !ed.hit(pi.world))) { this.special = { kind: 'measure', drag: beginMeasureDrag(ed, hm.m, hm.part, pi.world) }; ed.requestRender(); return; }
        if (measureState.sel) { measureState.sel = null; ed.store.emit('selection'); ed.requestRender(); }
      }
      if (ed.tool.id === 'select' && !held('drag.free', e)) {
        const g = this.hitGuide(pi.screen);
        if (g && !ed.hit(pi.world)) { this.selGuide = g.id; this.special = { kind: 'guide', id: g.id, axis: g.axis, isNew: false }; ed.snapper.prepare([], ed.viewport.visibleWorld()); return; }
      }
      // A drawing tool over a locked layer: nothing is drawn (the press is held until it is let go).
      const lockedMsg = e.button === 0 ? ed.lockedDrawing(pi.world) : null;
      if (lockedMsg) { this.blockedPress = true; ed.status(lockedMsg); ed.store.emit('notice', lockedMsg); return; }
      ed.tool.down?.(pi);
    });
    c.addEventListener('pointerleave', () => { for (const w of ed.cursorWatchers) w(null); });
    c.addEventListener('pointermove', (e) => {
      const pi = this.info(e);
      this.lastPointer = pi.screen;
      this.onCursor(pi.world);
      for (const w of ed.cursorWatchers) w({ world: pi.world, clientX: e.clientX, clientY: e.clientY });
      const sp = this.special;
      // Right button pressed while dragging an object (a chorded press arrives as a move): drop it where it is and
      // open the context menu for it, like Inkscape.
      if (this.down && !sp && e.button === 2 && e.buttons & 2) {
        this.down = false;
        ed.tool.up?.(pi);
        ed.requestRender();
        this.onContextMenu(pi, e.clientX, e.clientY);
        return;
      }
      if (sp?.kind === 'pan') {
        ed.viewport.panX = sp.panX + pi.screen.x - sp.start.x;
        ed.viewport.panY = sp.panY + pi.screen.y - sp.start.y;
        ed.requestRender();
        return;
      }
      if (sp?.kind === 'guide') {
        this.hotGuide = sp.id;
        const g = ed.store.doc.guides.find((x) => x.id === sp.id);
        if (g) {
          // Guides snap to nodes and other snap points on their axis (a vertical guide to an x), then whole pixels.
          let v = sp.axis === 'x' ? pi.world.x : pi.world.y;
          const sn = held('drag.free', e) ? null : ed.snapper.snapAxis(sp.axis, v, ed.viewport.zoom);
          if (sn !== null) v = sn; else if (ed.snapper.pixelOn && !held('drag.free', e)) v = Math.round(v);
          g.pos = v; ed.store.metaChanged(); ed.status(`Guide ${sp.axis === 'x' ? 'X' : 'Y'} = ${fmt(v)}${sn !== null && sn !== undefined ? ' · snapped' : ''}`);
        }
        ed.requestRender();
        return;
      }
      if (sp?.kind === 'measure') { moveMeasureDrag(ed, sp.drag, pi.world, held('drag.free', e), held('line.angle', e)); return; }
      if (sp?.kind === 'textw') { const w = moveTextWidth(ed, sp.drag, pi.world, held('line.angle', e)); this.syncEditorWidth(); ed.status(`Text box ${fmt(w)} px wide · Shift: steps of 10 · Alt+click the handle: point text`); ed.requestRender(); return; }
      if (sp?.kind === 'sym') {
        const sym = ed.symmetry;
        if (!sp.moved && Math.hypot(pi.world.x - sp.start.x, pi.world.y - sp.start.y) * ed.viewport.zoom < 3) return;
        sp.moved = true;
        if (sp.part === 'turn') {
          let a = symmetryAngleAt(ed, pi.world);
          if (held('line.angle', e)) a = Math.round(a / 15) * 15;
          sym.angle = Math.round(a * 10) / 10;
          ed.status(`Mirror line ${sym.angle}° · Shift: 15° steps`);
        } else if (sp.part === 'center') {
          const c = { x: sp.c0.x + pi.world.x - sp.start.x, y: sp.c0.y + pi.world.y - sp.start.y };
          const q = ed.snapper.snapPoint(c, ed.viewport.zoom, held('drag.free', e));
          sym.center = q.p; ed.overlay.lines = q.lines;
          ed.status(`Symmetry center ${fmt(q.p.x)}, ${fmt(q.p.y)}${q.hint ? ' · ' + q.hint.text : ''}`);
        } else {
          // The grabbed spot of the line follows the pointer and snaps; the line moves with it.
          const q = ed.snapper.snapPoint(pi.world, ed.viewport.zoom, held('drag.free', e));
          sym.center = { x: sp.c0.x + q.p.x - sp.start.x, y: sp.c0.y + q.p.y - sp.start.y }; ed.overlay.lines = q.lines;
          ed.status(`Mirror line moved${q.hint ? ' · ' + q.hint.text : ''}`);
        }
        ed.hooks.toolOptionsChanged?.();
        ed.requestRender();
        return;
      }
      const htw = !this.down && !!hitTextWidth(ed, pi.screen);
      if (htw !== this.hotTextW) { this.hotTextW = htw; ed.requestRender(); }
      if (htw) { c.style.cursor = 'ew-resize'; return; }
      const hs = !this.down && GRAB_TOOLS.has(ed.tool.id) ? this.symHit(pi.screen) : null;
      if (hs !== this.hotSym) { this.hotSym = hs; if (!hs) c.style.cursor = ed.tool.cursor; ed.requestRender(); }
      if (hs) { c.style.cursor = hs === 'turn' ? 'grab' : 'move'; ed.tool.move?.(pi, this.down); return; }
      // The kept measurement under the pointer lights up (the Measure tool tracks its own).
      if (!this.down && ed.tool.id !== 'measure') {
        const hm = GRAB_TOOLS.has(ed.tool.id) ? hitMeasure(ed, pi.screen) : null;
        const hid = hm && (hm.part !== 'line' || !ed.hit(pi.world)) ? hm.m.id : null;
        if (hid !== measureState.hot) { measureState.hot = hid; ed.requestRender(); }
        if (hid) { c.style.cursor = hm!.part === 'line' ? 'move' : 'crosshair'; ed.tool.move?.(pi, this.down); return; }
      }
      const hg = !this.down && ed.tool.id === 'select' && !ed.hit(pi.world) ? this.hitGuide(pi.screen) : null;
      const hotId = hg?.id ?? null;
      if (hotId !== this.hotGuide) { this.hotGuide = hotId; ed.requestRender(); }
      if (hg) c.style.cursor = hg.axis === 'x' ? 'col-resize' : 'row-resize';
      else if (this.spaceHeld) c.style.cursor = this.down ? 'grabbing' : 'grab';
      if (this.blockedPress) return;
      if (!this.down) {
        const lockedMsg = ed.lockedDrawing(pi.world);
        if (lockedMsg) {
          c.style.cursor = 'not-allowed';
          if (ed.snapper.hint || ed.overlay.lines.length) { ed.snapper.hint = null; ed.overlay.lines = []; ed.requestRender(); }
          ed.status(lockedMsg);
          this.wasLocked = true;
          return;
        }
        if (this.wasLocked) { this.wasLocked = false; c.style.cursor = ed.tool.cursor; ed.status(ed.tool.hint ?? ''); }
      }
      ed.tool.move?.(pi, this.down);
      if (this.down) { ed.requestRender(); if (ed.tool.id === 'select' && ed.tool.busy?.()) ed.hooks.panelDragOver?.(e.clientX, e.clientY); }
      if (this.down && e.buttons & 1) { this.dragEvt = e; this.startAutoPan(); }
    });
    const end = (e: PointerEvent) => {
      if (!this.down) return;
      this.down = false;
      if (this.blockedPress) { this.blockedPress = false; return; }
      const pi = this.info(e);
      const sp = this.special;
      this.special = null;
      if (sp?.kind === 'pan') {
        c.style.cursor = this.spaceHeld ? 'grab' : ed.tool.cursor;
        // Right-click without dragging: the context menu (right-drag still pans).
        if (sp.right && Math.hypot(pi.screen.x - sp.start.x, pi.screen.y - sp.start.y) < 4) this.onContextMenu(pi, e.clientX, e.clientY);
        return;
      }
      if (sp?.kind === 'textw') { ed.store.commit('Text width'); if (sp.editing) (this.textEditor as HTMLElement | null)?.focus(); ed.requestRender(); return; }
      if (sp?.kind === 'measure') {
        // Dropped on a ruler or off the canvas: the measurement goes away (like a guide).
        const out = pi.screen.x < RULER || pi.screen.y < RULER || pi.screen.x > c.clientWidth || pi.screen.y > c.clientHeight;
        if (out && sp.drag.moved) { ed.store.revert(); removeMeasure(ed, sp.drag.id); ed.overlay.lines = []; ed.snapper.hint = null; return; }
        endMeasureDrag(ed, sp.drag);
        return;
      }
      if (sp?.kind === 'sym') {
        symState.dragging = false;
        ed.overlay.lines = []; ed.snapper.hint = null;
        // Dropped on a ruler or off the canvas: symmetry goes off (like a guide).
        const out = sp.part !== 'turn' && (pi.screen.x < RULER || pi.screen.y < RULER || pi.screen.x > c.clientWidth || pi.screen.y > c.clientHeight);
        if (out) { ed.symmetry.mode = 'off'; this.selSym = false; ed.status('Symmetry off'); }
        ed.hooks.toolOptionsChanged?.();
        ed.requestRender();
        return;
      }
      if (sp?.kind === 'guide') {
        // Dropped on a ruler or outside the canvas: the guide goes away (Inkscape).
        const out = pi.screen.x < RULER || pi.screen.y < RULER || pi.screen.x > c.clientWidth || pi.screen.y > c.clientHeight;
        if (out) ed.store.doc.guides = ed.store.doc.guides.filter((g) => g.id !== sp.id);
        ed.store.emit('change');
        ed.store.commit(sp.isNew ? 'Add guide' : 'Move guide');
        ed.requestRender();
        return;
      }
      // Dragged off the canvas onto a panel that takes objects (Libraries): the move is undone, the panel keeps a copy.
      if (ed.tool.id === 'select' && ed.tool.busy?.() && ed.hooks.panelDrop?.(e.clientX, e.clientY)) ed.store.revert();
      ed.hooks.panelDragOver?.(-1, -1);
      const pr = this.press;
      this.press = null;
      if (ed.snapper.hint) { ed.snapper.hint = null; ed.requestRender(); }
      const still = !!pr && Math.hypot(pi.screen.x - pr.x, pi.screen.y - pr.y) < 4;
      if (pr) pi.clicks = pr.n;
      ed.tool.up?.(pi);
      if (!still || !pr) { this.lastClick = null; return; }
      this.lastClick = { x: pr.x, y: pr.y, t: performance.now(), n: pr.n };
      if (pr.n === 2) ed.tool.dblclick?.(pi);
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('pointerleave', () => { if (ed.hoverId) { ed.hoverId = null; ed.requestRender(); } });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const pi = this.info(e);
      // The step key (Alt) selects the object below (wheel down) or above (wheel up) the selected one; with the add key
      // too, it goes into groups.
      const zoom = held('wheel.zoom', e);
      if (held('wheel.step', e) && !held('wheel.rotate', e) && !zoom) { this.selectUnder(pi.world, pi.screen, e.deltaY || e.deltaX, held('sel.add', e)); return; }
      // The view turns in 15° steps.
      if (held('wheel.rotate', e)) { this.setRotation(this.rot + (e.deltaY > 0 ? 1 : -1) * ROT_STEP, true); return; }
      // A trackpad pinch arrives as a wheel with Ctrl down: it always zooms.
      if (zoom || (e.ctrlKey && !held('wheel.hscroll', e))) {
        const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025));
        ed.viewport.zoomAt(pi.screen, factor);
        ed.store.emit('view');
      } else {
        const mult = e.deltaMode === 1 ? 16 : 1;
        if (held('wheel.hscroll', e) && !e.deltaX) ed.viewport.panX -= e.deltaY * mult;
        else { ed.viewport.panX -= e.deltaX * mult; ed.viewport.panY -= e.deltaY * mult; }
      }
      ed.requestRender();
    }, { passive: false });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && !isTyping(e)) { if (!this.spaceHeld) { this.spaceHeld = true; c.style.cursor = 'grab'; } e.preventDefault(); }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') { this.spaceHeld = false; c.style.cursor = ed.tool.cursor; }
    });
  }

  private underAcc = 0;
  private underAt = 0;
  private underBadge: HTMLElement | null = null;
  private underTimer = 0;
  /**
   * Alt+wheel: step through the objects stacked under the pointer (one step per notch; a trackpad's small deltas add
   * up). The picked object flashes and a badge by the pointer says which of how many it is. Shift: inside groups.
   */
  private selectUnder(world: Vec, screen: Vec, delta: number, deep: boolean) {
    const now = performance.now();
    if (now - this.underAt > 400) this.underAcc = 0;
    this.underAcc += delta;
    if (Math.abs(this.underAcc) < 40 && Math.abs(delta) < 40) return;
    if (now - this.underAt < 90) return;
    const dir = this.underAcc > 0 ? 1 : -1;
    this.underAcc = 0; this.underAt = now;
    const ed = this.ed, s = ed.store;
    // By the Layers panel's rows (default), or only what is under the pointer (Preferences › Keyboard).
    const byPointer = PREFS.altWheel === 'pointer';
    const step = byPointer ? ed.stepUnder(world, dir, deep) : ed.stepRows(dir, deep);
    if (!step) { this.badge(screen, byPointer ? 'Nothing under the pointer' : 'Nothing to select'); return; }
    const { id, i, n: count, edge } = step, n = s.get(id)!;
    if (s.selection.length !== 1 || s.selection[0] !== id) s.setSelection([id]);
    // Inside a group: enter it (its children are what's picked); at the top level: no group is entered.
    const level = ed.levelOf(id);
    if (s.scope !== level) { s.scope = level; s.emit('selection'); }
    ed.flash = { id, until: now + 700 };
    ed.requestRender();
    setTimeout(() => ed.requestRender(), 720);
    const where = level ? ` · in ${s.get(level)?.name ?? 'group'}` : '';
    this.badge(screen, `${i + 1} of ${count} · ${n.name}${where}${edge ? (dir > 0 ? ' · bottom' : ' · top') : ''}`);
    ed.status(`Alt+wheel: ${n.name} (${i + 1} of ${count}${byPointer ? ' under the pointer' : ''}${where}, top first). Shift+Alt+wheel on a group goes into it.`);
  }
  private badge(screen: Vec, text: string) {
    const b = (this.underBadge ??= h('div', { class: 'under-badge' }));
    if (!b.isConnected) this.el.append(b);
    b.textContent = text;
    Object.assign(b.style, { left: `${screen.x + 16}px`, top: `${screen.y + 14}px` });
    b.style.setProperty('--pick-hl', PREFS.pickHighlight ?? COLORS.hover);
    b.classList.add('on');
    clearTimeout(this.underTimer);
    this.underTimer = +setTimeout(() => b.classList.remove('on'), 1100);
  }

  zoomBy(factor: number) {
    this.ed.viewport.zoomAt({ x: this.ed.viewport.width / 2, y: this.ed.viewport.height / 2 }, factor);
    this.ed.store.emit('view');
    this.ed.requestRender();
  }

  // ───────────── text editing overlay ─────────────
  private editing: { id: string; isNew: boolean } | null = null;
  private hotTextW = false;
  /** The open text editor wraps at the text's (new) box width. */
  private syncEditorWidth() {
    const ta = this.textEditor, e = this.editing;
    if (!ta || !e) return;
    const n = this.ed.store.get<TextNode>(e.id); if (!n) return;
    const sc = this.ed.viewport.zoom;
    if (n.boxWidth && n.boxWidth > 0) Object.assign(ta.style, { width: `${n.boxWidth * sc}px`, whiteSpace: 'pre-wrap', overflowWrap: 'normal' });
    else Object.assign(ta.style, { width: '', whiteSpace: '', overflowWrap: '' });
  }

  /** Where the in-place text box sits for the current view: on the text, at its size on screen. */
  private placedAt = '';
  private placeEditor() {
    const ta = this.textEditor, e = this.editing;
    if (!ta || !e) return;
    const s = this.ed.store, n = s.get<TextNode>(e.id);
    if (!n) return;
    const m = s.worldMatrix(e.id), vp = this.ed.viewport;
    const key = `${vp.zoom}|${vp.panX}|${vp.panY}|${m.join()}|${n.fontSize}|${n.letterSpacing}|${n.boxWidth ?? ''}|${n.transform.rotation}`;
    if (key === this.placedAt) return;
    this.placedAt = key;
    if (n.inShape || n.onPath) { this.placeSideEditor(ta, e.id); return; }
    const p = vp.toScreen(apply(m, { x: 0, y: 0 }));
    const sc = Math.hypot(m[0], m[1]) * vp.zoom;
    Object.assign(ta.style, {
      left: `${p.x}px`, top: `${p.y}px`, fontSize: `${n.fontSize * sc}px`, letterSpacing: `${n.letterSpacing * sc}px`,
      transform: `rotate(${n.transform.rotation}deg) translateY(${baselineShift(n) * sc}px)`,
    });
    if (n.boxWidth && n.boxWidth > 0) ta.style.width = `${n.boxWidth * sc}px`;
  }

  /** The side box for text inside a shape or along a path: under the text and its object, in view. */
  private placeSideEditor(ta: HTMLElement, id: string) {
    const s = this.ed.store, n = s.get<TextNode>(id)!, vp = this.ed.viewport;
    const ref = n.inShape?.ref ?? n.onPath?.ref;
    const b = rectUnion(worldBounds(s, id), ref ? worldBounds(s, ref) : null);
    if (!b) return;
    const a = vp.toScreen({ x: b.x, y: b.y + b.h }), c = vp.toScreen({ x: b.x + b.w, y: b.y + b.h });
    const W = this.el.clientWidth, H = this.el.clientHeight, w = 260;
    const x = Math.max(8, Math.min(W - w - 8, Math.min(a.x, c.x)));
    const y = Math.max(8, Math.min(H - 90, Math.max(a.y, c.y) + 12));
    Object.assign(ta.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, transform: 'none' });
  }

  openTextEditor(id: string, isNew: boolean) {
    this.commitText();
    const s = this.ed.store, n = s.get<TextNode>(id);
    if (!n || n.type !== 'text') return;
    const m = s.worldMatrix(id), vp = this.ed.viewport;
    const p = vp.toScreen(apply(m, { x: 0, y: 0 }));
    const sc = Math.hypot(m[0], m[1]) * vp.zoom;
    // The same rich text box as the Character section (Ctrl+B / I / U on the selected letters), in the text's own font.
    const fill = n.style.fill;
    const rich = new RichText({
      cls: 'text-editor',
      get: () => { const t = s.get<TextNode>(id); return { text: t?.text ?? '', runs: t?.runs }; },
      set: (v) => s.update(id, { text: v.text, runs: v.runs } as Partial<TextNode>),
      base: () => { const t = s.get<TextNode>(id)!; return { bold: t.fontWeight >= 600, weight: t.fontWeight, italic: t.fontStyle === 'italic', color: fill.type === 'solid' ? fill.color : '#111111' }; },
      setWhole: (k, v) => { const t = s.get<TextNode>(id)!; s.update(id, (k === 'bold' ? { fontWeight: v ? Math.max(700, t.fontWeight) : 400 } : { fontStyle: v ? 'italic' : 'normal' }) as Partial<TextNode>); },
      onKey: (e) => {
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); this.commitText(); this.canvas.focus(); return true; }
        return false;
      },
      onBlur: () => this.commitText(),
    });
    const ta = rich.el;
    // Inside a shape or along a path the letters don't sit where a box would put them: you type in a small box beside
    // the object and the canvas shows the text flowing as you go.
    if (n.inShape || n.onPath) {
      ta.classList.add('side-edit');
      this.el.append(ta);
      this.textEditor = ta;
      this.editing = { id, isNew };
      this.placedAt = '';
      this.placeEditor();
      textWidthState.editing = id;
      requestAnimationFrame(() => rich.focus(true));
      return;
    }
    // Edited in place: the box is see-through and its letters invisible, so what shows is the text itself, drawn
    // on the canvas as you type (its real font, fill, stroke and effects); the box only adds the caret and the
    // selected letters' highlight.
    ta.classList.add('ghost');
    Object.assign(ta.style, {
      fontWeight: String(n.fontWeight), fontStyle: n.fontStyle,
      left: `${p.x}px`, top: `${p.y}px`, fontFamily: n.fontFamily, fontSize: `${n.fontSize * sc}px`,
      lineHeight: String(n.lineHeight), letterSpacing: `${n.letterSpacing * sc}px`, transform: `rotate(${n.transform.rotation}deg) translateY(${baselineShift(n) * sc}px)`, transformOrigin: '0 0',
      textAlign: n.align === 'middle' ? 'center' : n.align === 'end' ? 'right' : 'left',
    });
    // Its OpenType settings, variable axes, case and spacing too, so the caret sits on the shaped letters.
    Object.assign(ta.style, {
      fontFeatureSettings: n.ot && Object.keys(n.ot).length ? Object.entries(n.ot).map(([k, v]) => `'${k}' ${v}`).join(',') : '',
      fontVariationSettings: n.axes && Object.keys(n.axes).length ? Object.entries(n.axes).map(([k, v]) => `'${k}' ${v}`).join(',') : '',
      fontKerning: n.kerning === false ? 'none' : '', fontVariantCaps: n.caps === 'small' ? 'small-caps' : n.caps === 'allsmall' ? 'all-small-caps' : '',
      textTransform: n.caps === 'upper' ? 'uppercase' : n.caps === 'lower' ? 'lowercase' : n.caps === 'title' ? 'capitalize' : '',
      wordSpacing: n.wordSpacing ? `${n.wordSpacing * sc}px` : '',
    });
    // A text box wraps at its width while you type, as it will on the canvas.
    if (n.boxWidth && n.boxWidth > 0) Object.assign(ta.style, { width: `${n.boxWidth * sc}px`, whiteSpace: 'pre-wrap', overflowWrap: 'normal' });
    this.el.append(ta);
    this.textEditor = ta;
    this.editing = { id, isNew };
    this.placedAt = '';
    this.placeEditor();
    textWidthState.editing = id;
    // The view follows the caret (Inkscape's): typing past the edge pans the canvas instead of leaving it behind.
    const follow = () => requestAnimationFrame(() => this.followCaret());
    ta.addEventListener('input', follow);
    ta.addEventListener('keyup', follow);
    requestAnimationFrame(() => rich.focus(true));
  }

  /** Pan the view so the text caret stays inside the canvas (a margin from its edges). */
  private followCaret() {
    const ta = this.textEditor;
    if (!ta || !this.editing || document.activeElement !== ta) return;
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !ta.contains(sel.focusNode)) return;
    const range = sel.getRangeAt(0).cloneRange();
    range.collapse(false);
    let c = range.getBoundingClientRect();
    // A caret at the end of a line can give an empty box: use the last letter's, or the box's own right edge.
    if (!c.width && !c.height) {
      const rects = Array.from(sel.getRangeAt(0).getClientRects());
      const last = rects[rects.length - 1];
      const b = ta.getBoundingClientRect();
      c = last ?? new DOMRect(b.right, b.top, 0, b.height);
    }
    const r = this.canvas.getBoundingClientRect(), M = 40, back = 120;
    let dx = 0, dy = 0;
    if (c.right > r.right - M) dx = c.right - (r.right - back);
    else if (c.left < r.left + M) dx = c.left - (r.left + back);
    if (c.bottom > r.bottom - M) dy = c.bottom - (r.bottom - back);
    else if (c.top < r.top + M) dy = c.top - (r.top + back);
    if (!dx && !dy) return;
    const vp = this.ed.viewport;
    vp.panX -= dx; vp.panY -= dy;
    vp.clamp();
    this.ed.store.emit('view');
    this.ed.requestRender();
    this.placeEditor();
  }

  commitText() {
    const ta = this.textEditor, ed = this.editing;
    if (!ta || !ed) return;
    this.textEditor = null; this.editing = null; textWidthState.editing = null;
    ta.remove();
    const s = this.ed.store;
    const n = s.get<TextNode>(ed.id);
    if (!n) return;
    if (!n.text.trim()) { s.remove(ed.id); s.commit('Delete empty text'); return; }
    const b = localBounds(s, ed.id);
    if (b && ed.isNew) s.update(ed.id, { transform: { pivotX: b.w / 2, pivotY: b.h / 2 } }, true);
    s.emit('change');
    s.commit(ed.isNew ? 'Add text' : 'Edit text');
    this.ed.setTool('select');
  }

  get pointer() { return this.lastPointer; }
}

/**
 * How far to move the in-place text box so its lines sit on the canvas text's baselines: the browser puts the
 * baseline at half-leading + the font's ascent, the canvas at textBaseline (document units).
 */
function baselineShift(n: TextNode): number {
  const c = document.createElement('canvas').getContext('2d');
  if (!c) return 0;
  c.font = `${n.fontStyle} ${n.fontWeight} ${n.fontSize}px ${n.fontFamily}`;
  const m = c.measureText('Hg'), asc = m.fontBoundingBoxAscent, desc = m.fontBoundingBoxDescent;
  if (!(asc > 0)) return 0;
  const css = (n.lineHeight * n.fontSize - (asc + desc)) / 2 + asc;
  return textBaseline(n, 0) - css;
}

export const isTyping = (e: Event) => {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
};
