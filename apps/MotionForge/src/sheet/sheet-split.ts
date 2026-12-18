// Sheet mode's viewport, split like Substance Painter's 2D / 3D view: the sheet on the left, the animation played
// from it on the right, with a divider to drag between them. Three views: both side by side (F1), the preview only
// (F2) and the sheet only (F3). Under both runs the player's bar: no timeline, just the playback buttons and, for
// each pane that is showing, its zoom (out, the %, in, fit, 100%), with a link that keeps the two at one zoom.
import { h } from '@forge/motion/core/util';
import { numInput } from '../ui/components/number-input';
import { KeyMap } from '../app/keymap';
import { icon } from '../ui/icons';
import { PREFS, setPrefs } from '../ui/ui-prefs';
import { S } from '../state/app-state';

export type SheetViewMode = 'split' | 'sheet' | 'preview';

export const SHEET_VIEWS: { id: SheetViewMode; label: string; icon: string; key: string }[] = [
  { id: 'split', label: 'Sheet + Preview', icon: 'mfViewSplit', key: 'F1' },
  { id: 'preview', label: 'Preview only', icon: 'mfViewPreview', key: 'F2' },
  { id: 'sheet', label: 'Sheet only', icon: 'mfViewSheet', key: 'F3' },
];

const MIN = 0.15, MAX = 0.85;
const saved = () => ({ mode: 'split' as SheetViewMode, split: 0.5, link: false, ...PREFS.sheetView });
const tip = (label: string, id: string) => { const k = KeyMap.label(id); return k ? `${label} (${k})` : label; };

/** The viewport's two panes and the divider between them. */
export const SheetSplit = {
  el: null as HTMLElement | null,
  sheetPane: null as HTMLElement | null,
  playPane: null as HTMLElement | null,
  /** Where the player's bar goes: under both panes, in every view. */
  barHost: null as HTMLElement | null,
  listeners: new Set<() => void>(),

  get mode(): SheetViewMode { return saved().mode; },
  get split(): number { return saved().split; },
  /** Sheet and preview share one zoom: a cell and the playing frame are the same size on screen. */
  get link(): boolean { return saved().link; },
  setLink(link: boolean) { setPrefs({ sheetView: { ...saved(), link } }); },

  /** Build the panes into the viewport (once). The sheet's canvas moves into the left one. */
  mount(viewport: HTMLElement, sheetCanvas: HTMLElement) {
    if (this.el) return;
    const pages = h('div', { id: 'sheetpages', class: 'ss-pages' });
    this.sheetPane = h('div', { class: 'ss-pane ss-sheet' }, sheetCanvas, pages);
    this.playPane = h('div', { class: 'ss-pane ss-play', id: 'sheetplayer' });
    const div = h('div', { class: 'ss-div', title: 'Drag to resize · double-click to split evenly' });
    this.barHost = h('div', { class: 'ss-barhost' });
    this.el = h('div', { id: 'sheetsplit' }, h('div', { class: 'ss-row' }, this.sheetPane, div, this.playPane), this.barHost);
    viewport.prepend(this.el);
    div.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0) return; e.preventDefault(); div.setPointerCapture(e.pointerId); div.classList.add('drag');
      const r = this.el!.getBoundingClientRect();
      const move = (ev: PointerEvent) => this.setSplit((ev.clientX - r.left) / Math.max(1, r.width), false);
      const up = () => { div.classList.remove('drag'); div.removeEventListener('pointermove', move); div.removeEventListener('pointerup', up); div.removeEventListener('lostpointercapture', up); this.setSplit(this.split, true); };
      div.addEventListener('pointermove', move); div.addEventListener('pointerup', up); div.addEventListener('lostpointercapture', up);
    });
    div.addEventListener('dblclick', () => this.setSplit(0.5, true));
    const ro = new ResizeObserver(() => { if (S.mode === 'sheet') this.listeners.forEach((f) => f()); });
    ro.observe(this.sheetPane); ro.observe(this.playPane);
    this.apply();
  },
  /** Called when either pane changes size (the sheet redraws to fit its pane). */
  onResize(fn: () => void) { this.listeners.add(fn); },

  setMode(mode: SheetViewMode) {
    if (mode === this.mode) return;
    setPrefs({ sheetView: { ...saved(), mode } }); this.apply();
  },
  setSplit(v: number, save: boolean) {
    const split = Math.min(MAX, Math.max(MIN, v)), next = { ...saved(), split };
    if (save) setPrefs({ sheetView: next }); else PREFS.sheetView = next;
    this.apply();
  },
  apply() {
    if (!this.el) return;
    this.el.dataset.view = this.mode;
    this.el.style.setProperty('--ss-split', String(this.split));
    document.querySelectorAll<HTMLElement>('.ss-view').forEach((b) => b.classList.toggle('on', b.dataset.view === this.mode));
  },

  /** The view switch for the control bar: three square buttons, the way Substance shows 2D/3D, 3D and 2D. */
  switcher() {
    const wrap = h('div', { class: 'ss-switch', role: 'radiogroup', 'aria-label': 'Sheet view' });
    for (const v of SHEET_VIEWS) {
      const b = h('button', { class: 'cb-act ss-view' + (v.id === this.mode ? ' on' : ''), 'data-view': v.id, role: 'radio', title: `${v.label} (${v.key})`, 'aria-label': v.label, html: icon(v.icon, 16) });
      b.onclick = () => this.setMode(v.id);
      wrap.append(b);
    }
    return wrap;
  },

  /** The player's controls, under the preview: the same buttons as the timeline's bar, and nothing else. */
  controls(o: { playing: boolean; loop: boolean; loopTitle: string; first: () => void; prev: () => void; play: () => void; next: () => void; last: () => void; toggleLoop: () => void; togglePicked: () => void; sheetZoom: ZoomActs; previewZoom: ZoomActs; onLink: () => void }) {
    const btn = (ic: string, title: string, fn: () => void, on = false) => h('div', { class: 'ibtn' + (on ? ' on' : ''), title, html: icon(ic, 15), onclick: fn });
    const play = btn(o.playing ? 'pause' : 'play', tip('Play / pause', 'play.toggle'), o.play);
    const loop = btn('loop', tip('Loop playback', 'play.loop') + o.loopTitle, o.toggleLoop, o.loop);
    // Play picked cells: grayed out until cells are picked on the sheet (Sheet.player() keeps it up to date).
    const picked = btn('mfPlaySel', '', o.togglePicked); picked.classList.add('ss-picked');
    const counter = h('span', { class: 'ss-count unit', id: 'sheetpvcount' });
    const sz = zoomGroup('sheet', 'Sheet', o.sheetZoom), pz = zoomGroup('preview', 'Preview', o.previewZoom);
    const link = btn(this.link ? 'link' : 'unlink', '', () => { this.setLink(!this.link); setLink(); if (this.link) o.onLink(); }, this.link);
    const setLink = () => { link.innerHTML = icon(this.link ? 'link' : 'unlink', 15); link.classList.toggle('on', this.link); link.title = this.link ? 'Sheet and preview share one zoom (click to zoom them separately)' : 'Zoom the sheet and the preview together, so a cell and the playing frame are the same size'; };
    setLink(); link.classList.add('ss-link');
    const bar = h('div', { class: 'ss-ctl' },
      sz.el,
      h('div', { class: 'ss-transport' }, btn('first', tip('First frame', 'time.start'), o.first), btn('prev', tip('Previous frame', 'frame.prev'), o.prev), play,
        btn('next', tip('Next frame', 'frame.next'), o.next), btn('last', tip('Last frame', 'time.end'), o.last), loop, picked, counter),
      h('div', { class: 'ss-right' }, link, pz.el));
    return { bar, play, loop, picked, counter, sheetZoomBox: sz.box, previewZoomBox: pz.box };
  },
};

/** What a zoom group's buttons do. `set` takes a zoom factor (1 = 100%). */
export interface ZoomActs { out: () => void; in: () => void; fit: () => void; actual: () => void; set: (z: number) => void }

/** Zoom out, the zoom in %, zoom in, fit, 100%: the status bar's zoom, once for each pane. */
function zoomGroup(which: 'sheet' | 'preview', label: string, a: ZoomActs) {
  const ib = (ic: string, title: string, fn: () => void) => h('div', { class: 'ibtn sm', title, html: icon(ic, 14), onclick: fn });
  const box = numInput({ value: 100, min: 5, max: 3200, int: true, width: 50, dec: 0, title: `${label} zoom (%)`, onChange: (v) => a.set(v / 100) });
  const el = h('div', { class: 'ss-zoom', 'data-for': which },
    h('span', { class: 'ss-zl unit' }, label), ib('zout', `Zoom the ${label.toLowerCase()} out`, a.out), box, h('span', { class: 'unit' }, '%'), ib('zin', `Zoom the ${label.toLowerCase()} in`, a.in),
    ib('fit', `Fit the ${label.toLowerCase()} to its pane`, a.fit), h('div', { class: 'chip', title: `${label} at 100% (actual pixels)`, onclick: a.actual }, '1:1'));
  return { el, box };
}
