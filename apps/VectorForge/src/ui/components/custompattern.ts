// Custom Pattern: build a pattern tile out of objects. Drag objects onto it from the canvas or the Libraries panel,
// or pick them (click one on the canvas, or choose a library item). Every source is kept as a copy, so the originals
// can be changed or deleted afterwards. The sources are laid side by side (a row or a column, with a gap) and the
// result becomes the pattern of whatever the color selector was editing. The selection is never used as the source,
// so the object being filled can't end up as its own pattern.
import type { Editor } from '../../core/editor';
import type { PatternPaint } from '../../core/model/types';
import { captureNodes, type NodeBundle } from '../../core/placement';
import { svgPattern } from '../../core/paint/patterns';
import { libraries, type LibItem } from '../../io/library';
import { contextMenu, type CtxItem } from '../ctxmenu';
import { focusWindow, modal } from '../dialogs';
import { h, svgIcon, toast } from '../dom';
import { ICONS } from '../icons';
import { objectDropZone } from '../objdrop';
import { NumberBox } from './numbox';

const TITLE = 'Custom Pattern';

/** Let the person click an object on the canvas (the selection stays as it is). Esc cancels. */
export function pickOnCanvas(ed: Editor, done: (id: string) => void, hint = 'Click an object or a group on the canvas to use it in the pattern (Esc cancels)') {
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
  toast(hint);
}

interface Source { name: string; bundle: NodeBundle; thumb: string }
export interface CustomPatternOptions {
  ed: Editor;
  /** Give the finished pattern to whatever is being painted. */
  apply: (p: PatternPaint) => void;
  /** The current pattern's settings (tile type, scale, spacing…) to keep. */
  base?: () => Partial<PatternPaint> | undefined;
}

// The SVG writer is large and only needed here: loaded with the window.
let bundlesToSvg: (bundles: NodeBundle[], gap?: number, dir?: 'row' | 'column') => string | null = () => null;
const svgReady = import('../../io/pattern-svg').then((m) => { bundlesToSvg = m.bundlesToSvg; });

const svgUrl = (svg: string) => `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;

export class CustomPattern {
  readonly el: HTMLDivElement;
  private sources: Source[] = [];
  private gap = 0;
  private dir: 'row' | 'column' = 'row';
  private zone: HTMLElement;
  private list: HTMLElement;
  private preview: HTMLElement;
  private dirBtns: HTMLButtonElement[];
  private gapBox: NumberBox;
  private applyBtn: HTMLButtonElement;

  constructor(private o: CustomPatternOptions) {
    this.list = h('div', { class: 'cpat-list' });
    this.zone = objectDropZone(h('div', { class: 'cpat-zone' }, this.list), {
      objects: (ids) => { for (const id of ids) this.addObject(id); },
      libItem: (it) => this.addLibItem(it),
    });
    const pick = h('button', { class: 'btn small', title: 'Click an object or group on the canvas to add it (a copy is kept)' }, svgIcon(ICONS.eyedropper, 13), 'Pick on Canvas');
    pick.onclick = () => pickOnCanvas(this.o.ed, (id) => this.addObject(id));
    const fromLib = h('button', { class: 'btn small', title: 'Add an item from your libraries' }, svgIcon(ICONS.library, 13), 'From Library', svgIcon(ICONS.chevronDown, 9));
    fromLib.onclick = () => { const r = fromLib.getBoundingClientRect(); this.libraryMenu(r.left, r.bottom + 2); };
    this.dirBtns = (['row', 'column'] as const).map((d) => {
      const b = h('button', { class: 'cp-tile', title: d === 'row' ? 'Side by side' : 'Stacked' }, svgIcon(d === 'row' ? ICONS.distH : ICONS.distV, 15));
      b.onclick = () => { this.dir = d; this.refresh(); };
      return b;
    });
    this.gapBox = new NumberBox({ label: 'Gap', title: 'Space between the objects in the tile', suffix: 'px', decimals: 1, min: 0, max: 10000, prop: null, reset: 0, get: () => this.gap, set: (v) => { this.gap = v; this.refresh(); } });
    this.preview = h('div', { class: 'cpat-preview' });
    const clear = h('button', { class: 'btn', onclick: () => { this.sources = []; this.refresh(); } }, 'Clear');
    this.applyBtn = h('button', { class: 'btn primary', onclick: () => this.apply() }, 'Apply Pattern');
    const cancel = h('button', { class: 'btn', onclick: () => this.close() }, 'Cancel');
    const row = (label: string, ...els: HTMLElement[]) => h('div', { class: 'cs-prow' }, h('span', { class: 'cs-plab' }, label), h('div', { class: 'cs-pval' }, ...els));
    this.el = h('div', { class: 'cpat' },
      this.zone,
      h('div', { class: 'row' }, pick, fromLib),
      row('Layout', h('div', { class: 'cp-tiles' }, ...this.dirBtns), this.gapBox.el),
      h('div', { class: 'cpat-prev-wrap' }, h('span', { class: 'cs-plab' }, 'Preview'), this.preview),
      h('div', { class: 'row end' }, clear, h('span', { class: 'spacer' }), cancel, this.applyBtn));
    this.refresh();
  }
  /** Set by `openCustomPattern`. */
  close: () => void = () => {};
  /** Point the window at another paint (opened again from a different color selector). */
  retarget(o: CustomPatternOptions) { this.o = o; }

  private addObject(id: string) {
    const s = this.o.ed.store, n = s.get(id);
    if (!n) return;
    const bundle = captureNodes(s, [id]);
    const svg = bundlesToSvg([bundle]);
    if (!svg) { toast('That object has no size to make a pattern from'); return; }
    this.sources.push({ name: n.name, bundle, thumb: svgUrl(svg) });
    this.refresh();
  }
  private addLibItem(it: LibItem) {
    if (it.kind === 'style' || !it.data?.nodes?.length) { toast('Styles can’t be used in a pattern — pick a graphic'); return; }
    const bundle = JSON.parse(JSON.stringify(it.data)) as NodeBundle;
    const svg = it.thumb ? null : bundlesToSvg([bundle]);
    this.sources.push({ name: it.name, bundle, thumb: it.thumb ? `url("${it.thumb}")` : svg ? svgUrl(svg) : '' });
    this.refresh();
  }
  private libraryMenu(x: number, y: number) {
    const graphics = (items: LibItem[]) => items.filter((it) => it.kind !== 'style' && it.data?.nodes?.length);
    const libs = libraries().filter((l) => graphics(l.items).length);
    if (!libs.length) { toast('Your libraries have no graphics yet'); return; }
    const entries = (l: (typeof libs)[number]): CtxItem[] => graphics(l.items).map((it) => ({ label: it.name, swatch: it.thumb ? `url("${it.thumb}") center / contain no-repeat` : undefined, run: () => this.addLibItem(it) }));
    contextMenu(x, y, libs.length === 1 ? [{ head: libs[0].name }, ...entries(libs[0])] : libs.map((l) => ({ label: l.name, icon: 'library' as const, sub: entries(l) })));
  }

  private build(): PatternPaint | null {
    const svg = bundlesToSvg(this.sources.map((x) => x.bundle), this.gap, this.dir);
    if (!svg) return null;
    const name = this.sources.length === 1 ? this.sources[0].name : `${this.sources[0].name} + ${this.sources.length - 1}`;
    return svgPattern(svg, name, this.o.base?.());
  }
  private apply() {
    const p = this.build();
    if (!p) { toast('Add at least one object first'); return; }
    this.o.apply(p);
    toast(`“${p.name}” is now the pattern (a copy: the originals can be changed or deleted)`);
    this.close();
  }

  private refresh() {
    this.dirBtns.forEach((b, i) => b.classList.toggle('on', (i === 0) === (this.dir === 'row')));
    this.gapBox.sync();
    this.list.replaceChildren(...(this.sources.length ? this.sources.map((src, i) => {
      const th = h('span', { class: 'cpat-thumb' });
      if (src.thumb) th.style.backgroundImage = src.thumb;
      const rm = h('button', { class: 'icon-btn small', title: 'Remove' }, svgIcon(ICONS.close, 9));
      rm.onclick = () => { this.sources.splice(i, 1); this.refresh(); };
      return h('div', { class: 'cpat-chip', title: src.name }, th, h('span', { class: 'cpat-name' }, src.name), rm);
    }) : [h('div', { class: 'cpat-empty' }, svgIcon(ICONS.pattern, 22), h('span', {}, 'Drag objects here from the canvas or the Libraries panel, or pick them below'))]));
    const p = this.build();
    this.applyBtn.disabled = !p;
    this.preview.style.background = '';
    if (p) {
      const k = 56 / Math.max(p.w, p.h, 1);
      this.preview.style.background = `${svgUrl(p.svg)} 8px 8px / ${Math.max(4, p.w * k)}px ${Math.max(4, p.h * k)}px repeat`;
    }
    this.preview.classList.toggle('empty', !p);
  }
}

let current: CustomPattern | null = null;
/** Open the Custom Pattern window (once: asked again, it blinks and takes the new target). */
export function openCustomPattern(o: CustomPatternOptions) {
  if (current && focusWindow(TITLE)) { current.retarget(o); return; }
  void svgReady.then(() => {
    if (current && focusWindow(TITLE)) { current.retarget(o); return; }
    const cp = new CustomPattern(o);
    current = cp;
    cp.close = modal(TITLE, cp.el, { icon: 'pattern', onClose: () => { if (current === cp) current = null; } });
  });
}
