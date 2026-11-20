// Pattern mode of the color selector: a live preview of the object, the source (a preset, or objects picked off the
// canvas — kept as a copy, so deleting them later changes nothing), preset colors, tile type, scale, spacing and
// where the tiles start.
import type { Editor } from '../../../core/editor';
import type { Paint, PatternPaint } from '../../../core/model/types';
import { onPaintReady, paintPreview, paintStyle } from '../../../core/renderer/paint';
import { PATTERN_PRESETS, presetPattern, svgPattern } from '../../../core/paint/patterns';
import { h, svgIcon, toast } from '../../dom';
import { ICONS, type IconName } from '../../icons';
import { ColorInput } from '../colorinput';
import { NumberBox } from '../numbox';
import type { Box, PaintHost } from '../painthost';

/** Let the person click an object on the canvas (the selection stays as it is). Esc cancels. */
export function pickOnCanvas(ed: Editor, done: (id: string) => void) {
  const canvas = document.querySelector<HTMLCanvasElement>('canvas.vf-canvas');
  if (!canvas) return;
  document.body.classList.add('vf-picking');
  const stop = () => { document.body.classList.remove('vf-picking'); window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true); };
  const down = (e: PointerEvent) => {
    if (e.target !== canvas) { if (!(e.target as HTMLElement).closest('.cpop')) stop(); return; }
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    const r = canvas.getBoundingClientRect();
    const w = ed.viewport.toWorld({ x: e.clientX - r.left, y: e.clientY - r.top });
    let id = ed.hit(w);
    stop();
    if (!id) { toast('Nothing there — click an object or a group'); return; }
    const s = ed.store;
    for (let p = s.get(id)?.parent; p && s.get(p)?.type !== 'layer'; p = s.get(p)?.parent) id = p;
    done(id);
  };
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stop(); } };
  window.addEventListener('pointerdown', down, true);
  window.addEventListener('keydown', key, true);
  toast('Click an object or a group on the canvas to use it as the pattern (Esc cancels)');
}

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
    // The first selected object (or group) becomes the pattern's tile (a copy is kept).
    const pick = h('button', { class: 'btn small cp-selpat', title: 'Use the first selected object or group as the pattern (a copy is kept)' }, 'Selection to Pattern');
    pick.onclick = () => {
      const ed = host.ed; if (!ed) return;
      const id = ed.store.selection[0];
      if (!id) { toast('Select an object or group first'); return; }
      void this.fromObject(ed, id);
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
    this.dots = [...Array(9)].map((_, i) => h('button', { class: 'cp-dot', title: ['Top left', 'Top', 'Top right', 'Left', 'Center', 'Right', 'Bottom left', 'Bottom', 'Bottom right'][i], onclick: () => this.patch({ align: i }, true) }, h('i')));
    const row = (label: string, ...els: HTMLElement[]) => h('div', { class: 'cs-prow' }, h('span', { class: 'cs-plab' }, label), h('div', { class: 'cs-pval' }, ...els));
    this.el = h('div', { class: 'cp' },
      this.prev,
      h('div', { class: 'cp-src' }, svgIcon(ICONS.pattern, 13), this.name),
      h('div', { class: 'row' }, pick),
      this.presetBox,
      this.colors,
      row('Tile type', h('div', { class: 'cp-tiles' }, ...this.tiles)),
      row('Scale', this.nums[0].el),
      row('Spacing', this.nums[1].el, this.nums[2].el),
      row('Alignment', h('div', { class: 'cp-align' }, ...this.dots)));
    this.offReady = onPaintReady(() => this.drawPreview());
    this.sync();
  }
  destroy() { this.offReady(); this.fg.destroy(); this.bg.destroy(); }

  private p(): PatternPaint | null { const p = this.host.get(); return p.type === 'pattern' ? p : null; }
  private set(p: Paint, f: boolean) { this.host.set(p, f); this.sync(); }
  private patch(x: Partial<PatternPaint>, f: boolean) { const p = this.p(); if (p) this.set({ ...p, ...x }, f); }
  private async fromObject(ed: Editor, id: string) {
    const { exportSVG } = await import('../../../io/svg-export');
    const svg = exportSVG(ed.store, { ids: [id], inkscape: false });
    const p = svgPattern(svg, ed.store.get(id)?.name ?? 'Pattern', this.p() ?? undefined);
    if (!p) { toast('That object has no size to make a pattern from'); return; }
    this.set(p, true);
    toast(`“${p.name}” is now the pattern (a copy: the original can be changed or deleted)`);
  }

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
    this.dots.forEach((d, i) => d.classList.toggle('on', p.align === i));
    this.drawPreview();
  }
}
