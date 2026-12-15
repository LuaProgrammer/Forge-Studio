// Pattern mode of the color selector: a live preview of the object, the source (a preset, or one of the document's
// own patterns made with Object › Pattern › Objects to Pattern), preset colors, tile type, scale, spacing and where the
// tiles start. The document's patterns follow the presets; each has a ⋯ menu (update from the selection, rename,
// delete) on hover.
import type { Paint, PatternPaint } from '@forge/drawing/model/types';
import { onPaintReady, paintPreview, paintStyle } from '@forge/drawing/renderer/paint';
import { PATTERN_PRESETS, presetPattern } from '@forge/drawing/paint/patterns';
import { h, svgIcon, toast } from '../../dom';
import { contextMenu } from '../../ctxmenu';
import { askText } from '../../dialogs';
import { deletePattern, docPatternPaint, docPatterns, renamePattern, updatePatternFromSelection } from '../../docpatterns';
import { ICONS, type IconName } from '../../icons';
import { ColorInput } from '../colorinput';
import { NumberBox } from '@forge/controls/numbox';
import type { Box, PaintHost } from '../painthost';

const TILES: [PatternPaint['tile'], IconName, string][] = [['grid', 'tileGrid', 'Grid'], ['brick', 'tileBrick', 'Brick: every other row shifted'], ['column', 'tileColumn', 'Columns: every other column shifted']];

export class PatternBody {
  readonly el: HTMLDivElement;
  private host: PaintHost;
  private prev: HTMLCanvasElement;
  private name: HTMLElement;
  private presetBox: HTMLElement;
  private colors: HTMLElement;
  private fg: ColorInput; private bg: ColorInput;
  private tiles: HTMLButtonElement[];
  private nums: NumberBox[];
  private dots: HTMLButtonElement[];
  private presetBtns: HTMLButtonElement[];
  private offReady: () => void;

  constructor(host: PaintHost) {
    this.host = host;
    this.prev = h('canvas', { class: 'cp-prev', width: 440, height: 240 });
    this.name = h('span', { class: 'cp-name' });
    this.presetBtns = PATTERN_PRESETS.map((pr) => {
      const b = h('button', { class: 'cp-preset', title: pr.name });
      b.style.background = paintPreview(presetPattern(pr.id, '#d9d9d9', '#3a3a3a'));
      b.onclick = () => { const p = this.p(); this.set(presetPattern(pr.id, p?.preset?.fg ?? '#d9d9d9', p?.preset?.bg ?? 'none', p ?? undefined), true); };
      return b;
    });
    this.docBox = h('div', { class: 'cp-presets cp-docpats', title: 'This document’s patterns (Object › Pattern › Objects to Pattern)' });
    this.presetBox = h('div', { class: 'cp-presets' }, ...this.presetBtns);
    // The preset's two colors; the background may be none (see-through).
    const recolor = (k: 'fg' | 'bg'): PaintHost => ({
      label: k === 'fg' ? 'Pattern color' : 'Pattern background', ed: host.ed, modes: ['color'], allowNone: k === 'bg',
      get: () => { const c = this.p()?.preset?.[k] ?? '#000000'; return c === 'none' ? { type: 'none' } : { type: 'solid', color: c, alpha: 1 }; },
      set: (q, f) => { const p = this.p(); if (!p?.preset) return; const pr = { ...p.preset, [k]: q.type === 'solid' && q.alpha > 0 ? q.color : 'none' }; this.set(presetPattern(pr.id, pr.fg, pr.bg, p), f); },
    });
    this.fg = new ColorInput({ host: recolor('fg'), noOpacity: true, cls: 'cp-col' });
    this.bg = new ColorInput({ host: recolor('bg'), noOpacity: true, cls: 'cp-col' });
    this.colors = h('div', { class: 'cp-colors' }, this.fg.el, this.bg.el);
    this.tiles = TILES.map(([t, ic, title]) => h('button', { class: 'cp-tile', title, onclick: () => this.patch({ tile: t }, true) }, svgIcon(ICONS[ic], 15)));
    const num = (o: { label?: string; icon?: IconName; title: string; get: (p: PatternPaint) => number; key: keyof PatternPaint; min: number; max?: number; reset?: number }) =>
      new NumberBox({ label: o.label, icon: o.icon, title: o.title, suffix: '%', decimals: 1, min: o.min, max: o.max, prop: null, reset: o.reset, get: () => { const p = this.p(); return p ? o.get(p) : 0; }, set: (v, f) => this.patch({ [o.key]: v } as Partial<PatternPaint>, f) });
    this.nums = [
      num({ icon: 'scaleT', title: 'Scale (percent of the tile)', key: 'scale', get: (p) => p.scale, min: 1, max: 5000, reset: 100 }),
      num({ label: 'X', title: 'Horizontal spacing (percent of the tile width)', key: 'spacingX', get: (p) => p.spacingX, min: -90, max: 1000 }),
      num({ label: 'Y', title: 'Vertical spacing (percent of the tile height)', key: 'spacingY', get: (p) => p.spacingY, min: -90, max: 1000 }),
    ];
    // Rotation (the on-canvas circle handle, as a number) and the on-canvas editor itself.
    this.turn = new NumberBox({ icon: 'rotateT', title: 'Rotation of the tiles (degrees)', suffix: '°', decimals: 1, min: -180, max: 180, prop: null, reset: 0,
      get: () => this.p()?.rotation ?? 0, set: (v, f) => this.patch({ rotation: v }, f) });
    this.editBtn = h('button', { class: 'btn small cp-edit', title: 'Edit the pattern on the canvas: move, size, rotate and space the tiles with handles (Esc when done)' }, svgIcon(ICONS.pattern, 13), 'Edit on canvas');
    this.editBtn.onclick = () => this.toggleCanvas();
    this.editBtn.hidden = !host.ed;
    this.dots = [...Array(9)].map((_, i) => h('button', { class: 'cp-dot', title: ['Top left', 'Top', 'Top right', 'Left', 'Center', 'Right', 'Bottom left', 'Bottom', 'Bottom right'][i], onclick: () => this.patch({ align: i }, true) }, h('i')));
    const row = (label: string, ...els: HTMLElement[]) => h('div', { class: 'cs-prow' }, h('span', { class: 'cs-plab' }, label), h('div', { class: 'cs-pval' }, ...els));
    this.el = h('div', { class: 'cp' },
      this.prev,
      h('div', { class: 'cp-src' }, svgIcon(ICONS.pattern, 13), this.name),
      this.presetBox,
      this.docBox,
      this.colors,
      row('Tile type', h('div', { class: 'cp-tiles' }, ...this.tiles)),
      h('div', { class: 'row' }, this.editBtn),
      row('Scale', this.nums[0].el),
      row('Rotation', this.turn.el),
      row('Spacing', this.nums[1].el, this.nums[2].el),
      row('Alignment', h('div', { class: 'cp-align' }, ...this.dots)));
    this.offReady = onPaintReady(() => this.drawPreview());
    // Opened again while the canvas still edits this pattern: the button ends it.
    const ed = host.ed;
    if (ed?.patternEdit && ed.tool?.id === 'pattern' && ed.patternEdit.id === host.targetId?.()) {
      this.editing = ed.patternEdit;
      const off = ed.store.on('tool', () => { if (ed.tool?.id !== 'pattern') { off(); this.editing = null; if (this.alive) this.syncEditBtn(); } });
      this.syncEditBtn();
    }
    this.sync();
  }
  private alive = true;
  private docBox: HTMLElement;
  private docKey = '';
  /** The document's patterns as buttons, each with its ⋯ menu. */
  private syncDoc(p: PatternPaint) {
    const ed = this.host.ed, list = ed ? docPatterns(ed.store) : [];
    const key = list.map((e) => `${e.id}:${e.name}:${e.svg.length}:${e.w}`).join('|') + `#${p.ref ?? ''}`;
    this.docBox.hidden = !list.length;
    if (key === this.docKey) return;
    this.docKey = key;
    this.docBox.replaceChildren(...list.map((e) => {
      const b = h('button', { class: `cp-preset cp-docpat${p.ref === e.id ? ' on' : ''}`, title: e.name });
      b.style.background = paintPreview(docPatternPaint(e));
      b.onclick = () => { const cur = this.p(); this.set(docPatternPaint(e, cur ?? undefined), true); };
      const more = h('span', { class: 'cp-more', title: 'More', role: 'button' }, svgIcon(ICONS.more, 12));
      more.onclick = (ev) => {
        ev.stopPropagation();
        const r = more.getBoundingClientRect();
        contextMenu(r.left, r.bottom + 2, [
          { head: e.name },
          { label: 'Update from Selection', icon: 'pattern', disabled: !ed?.store.selection.length, run: () => { if (ed && !updatePatternFromSelection(ed, e.id)) toast('Select the objects to make the pattern from (not something painted with it)'); this.sync(); } },
          { label: 'Rename…', icon: 'edit', run: () => askText('Rename pattern', 'Name', e.name, (v) => { if (ed && v) { renamePattern(ed.store, e.id, v); this.sync(); } }) },
          null,
          { label: 'Delete', icon: 'trash', run: () => { if (ed) { deletePattern(ed.store, e.id); toast(`“${e.name}” is off the list (what’s painted with it keeps its copy)`); this.sync(); } } },
        ]);
      };
      b.append(more);
      return b;
    }));
  }
  private turn: NumberBox;
  private editBtn: HTMLButtonElement;
  private editing: import('../../../core/tools/pattern-tool').PatternEditTarget | null = null;
  // Closing the pop-up leaves the on-canvas editing on (Esc, Enter or another tool ends it).
  destroy() { this.alive = false; this.offReady(); this.fg.destroy(); this.bg.destroy(); }

  /** Lend the canvas the pattern handles for this paint (the tool in use comes back afterwards). */
  private toggleCanvas() {
    const ed = this.host.ed; if (!ed) return;
    if (this.editing && ed.tool?.id === 'pattern') { this.stopCanvas(); return; }
    const id = this.host.targetId?.() ?? ed.store.selection.find((x) => { const t = ed.store.get(x)?.type; return t && t !== 'layer' && t !== 'group'; });
    if (!id || !this.p()) return;
    const host = this.host;
    this.editing = { id, get: () => host.get(), set: (p, f) => { host.set(p, f); if (this.alive) this.sync(); }, label: host.label };
    ed.patternEdit = this.editing;
    if (ed.tool?.id !== 'pattern') ed.setTool('pattern'); else ed.requestRender();
    this.syncEditBtn();
    const off = ed.store.on('tool', () => { if (ed.tool?.id !== 'pattern') { off(); if (ed.patternEdit === this.editing) ed.patternEdit = null; this.editing = null; if (this.alive) this.syncEditBtn(); } });
  }
  private stopCanvas() {
    const ed = this.host.ed;
    if (!ed || !this.editing) return;
    const mine = ed.patternEdit === this.editing;
    this.editing = null;
    if (mine) { ed.patternEdit = null; if (ed.tool?.id === 'pattern') ed.setTool(ed.previousTool === 'pattern' ? 'select' : ed.previousTool); }
    if (this.alive) this.syncEditBtn();
  }
  private syncEditBtn() { this.editBtn.classList.toggle('on', !!this.editing); this.editBtn.lastChild!.textContent = this.editing ? 'Done editing' : 'Edit on canvas'; }

  private p(): PatternPaint | null { const p = this.host.get(); return p.type === 'pattern' ? p : null; }
  private set(p: Paint, f: boolean) { this.host.set(p, f); this.sync(); }
  private patch(x: Partial<PatternPaint>, f: boolean) { const p = this.p(); if (p) this.set({ ...p, ...x }, f); }
  private bounds(): Box { return this.host.bounds?.() ?? { x: 0, y: 0, w: 200, h: 110 }; }
  /** The object's bounds filled with the pattern, as it will look. */
  private drawPreview() {
    const p = this.p(), c = this.prev, ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    if (!p) return;
    const b = this.bounds(), pad = 16, k = Math.min((c.width - pad * 2) / (b.w || 1), (c.height - pad * 2) / (b.h || 1));
    const ox = (c.width - b.w * k) / 2 - b.x * k, oy = (c.height - b.h * k) / 2 - b.y * k;
    ctx.setTransform(k, 0, 0, k, ox, oy);
    const st = paintStyle(ctx, p, { bounds: b });
    if (st) { ctx.fillStyle = st; ctx.fillRect(b.x, b.y, b.w, b.h); }
    ctx.lineWidth = 1 / k; ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.strokeRect(b.x, b.y, b.w, b.h);
  }

  sync() {
    const p = this.p();
    this.el.classList.toggle('empty', !p);
    if (!p) return;
    this.name.textContent = p.name;
    this.presetBtns.forEach((b, i) => b.classList.toggle('on', p.preset?.id === PATTERN_PRESETS[i].id));
    this.syncDoc(p);
    this.colors.hidden = !p.preset;
    if (p.preset) { this.fg.sync(); this.bg.sync(); }
    this.tiles.forEach((b, i) => b.classList.toggle('on', p.tile === TILES[i][0]));
    this.nums.forEach((n) => n.sync());
    this.turn.sync();
    this.dots.forEach((d, i) => d.classList.toggle('on', p.align === i));
    this.drawPreview();
  }
}
