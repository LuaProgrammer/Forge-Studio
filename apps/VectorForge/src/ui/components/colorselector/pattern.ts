// Pattern mode of the color selector: a live preview of the object, the source (a preset, or a Custom Pattern made
// from objects — kept as a copy, so deleting them later changes nothing), preset colors, tile type, scale, spacing and
// where the tiles start.
import type { Paint, PatternPaint } from '../../../core/model/types';
import { onPaintReady, paintPreview, paintStyle } from '../../../core/renderer/paint';
import { PATTERN_PRESETS, presetPattern } from '../../../core/paint/patterns';
import { h, svgIcon } from '../../dom';
import { openCustomPattern } from '../custompattern';
import { ICONS, type IconName } from '../../icons';
import { ColorInput } from '../colorinput';
import { NumberBox } from '../numbox';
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
    // Custom Pattern: a window that builds the tile from objects dragged in or picked from the canvas or a library
    // (copies). The selection itself is never used, so the object being painted can't become its own pattern.
    const pick = h('button', { class: 'btn small cp-custom', title: 'Make a pattern from objects: drag them in, or pick them from the canvas or a library' }, svgIcon(ICONS.pattern, 13), 'Custom Pattern…');
    pick.onclick = () => {
      const ed = host.ed; if (!ed) return;
      openCustomPattern({ ed, base: () => this.p() ?? undefined, apply: (p) => { host.set(p, true); if (this.alive) this.sync(); } });
    };
    pick.hidden = !host.ed;
    this.presetBtns = PATTERN_PRESETS.map((pr) => {
      const b = h('button', { class: 'cp-preset', title: pr.name });
      b.style.background = paintPreview(presetPattern(pr.id, '#d9d9d9', '#3a3a3a'));
      b.onclick = () => { const p = this.p(); this.set(presetPattern(pr.id, p?.preset?.fg ?? '#d9d9d9', p?.preset?.bg ?? 'none', p ?? undefined), true); };
      return b;
    });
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
      h('div', { class: 'row' }, pick),
      this.presetBox,
      this.colors,
      row('Tile type', h('div', { class: 'cp-tiles' }, ...this.tiles)),
      h('div', { class: 'row' }, this.editBtn),
      row('Scale', this.nums[0].el),
      row('Rotation', this.turn.el),
      row('Spacing', this.nums[1].el, this.nums[2].el),
      row('Alignment', h('div', { class: 'cp-align' }, ...this.dots)));
    this.offReady = onPaintReady(() => this.drawPreview());
    this.sync();
  }
  private alive = true;
  private turn: NumberBox;
  private editBtn: HTMLButtonElement;
  private editing: import('../../../core/tools/pattern-tool').PatternEditTarget | null = null;
  destroy() { this.alive = false; this.offReady(); this.fg.destroy(); this.bg.destroy(); this.stopCanvas(); }

  /** Lend the canvas the pattern handles for this paint (the tool in use comes back afterwards). */
  private toggleCanvas() {
    const ed = this.host.ed; if (!ed) return;
    if (this.editing && ed.tool?.id === 'pattern') { this.stopCanvas(); return; }
    const id = this.host.targetId?.() ?? ed.store.selection.find((x) => { const t = ed.store.get(x)?.type; return t && t !== 'layer' && t !== 'group'; });
    if (!id || !this.p()) return;
    this.editing = { id, get: () => this.host.get(), set: (p, f) => this.set(p, f), label: this.host.label };
    ed.patternEdit = this.editing;
    if (ed.tool?.id !== 'pattern') ed.setTool('pattern'); else ed.requestRender();
    this.syncEditBtn();
    const off = ed.store.on('tool', () => { if (ed.tool?.id !== 'pattern') { off(); if (ed.patternEdit === this.editing) ed.patternEdit = null; this.editing = null; this.syncEditBtn(); } });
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
    this.colors.hidden = !p.preset;
    if (p.preset) { this.fg.sync(); this.bg.sync(); }
    this.tiles.forEach((b, i) => b.classList.toggle('on', p.tile === TILES[i][0]));
    this.nums.forEach((n) => n.sync());
    this.turn.sync();
    this.dots.forEach((d, i) => d.classList.toggle('on', p.align === i));
    this.drawPreview();
  }
}
