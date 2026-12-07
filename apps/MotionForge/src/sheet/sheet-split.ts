// Sheet mode's viewport, split like Substance Painter's 2D / 3D view: the sheet on the left, the animation played
// from it on the right, with a divider to drag between them. Three views: both side by side (F1), the preview only
// (F2) and the sheet only (F3). The preview keeps only the player's controls under it, no timeline.
import { h } from '../core/util';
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
const saved = () => PREFS.sheetView ?? { mode: 'split' as SheetViewMode, split: 0.5 };
const tip = (label: string, id: string) => { const k = KeyMap.label(id); return k ? `${label} (${k})` : label; };

/** The viewport's two panes and the divider between them. */
export const SheetSplit = {
  el: null as HTMLElement | null,
  sheetPane: null as HTMLElement | null,
  playPane: null as HTMLElement | null,
  listeners: new Set<() => void>(),

  get mode(): SheetViewMode { return saved().mode; },
  get split(): number { return saved().split; },

  /** Build the panes into the viewport (once). The sheet's canvas moves into the left one. */
  mount(viewport: HTMLElement, sheetCanvas: HTMLElement) {
    if (this.el) return;
    const pages = h('div', { id: 'sheetpages', class: 'ss-pages' });
    this.sheetPane = h('div', { class: 'ss-pane ss-sheet' }, sheetCanvas, pages);
    this.playPane = h('div', { class: 'ss-pane ss-play', id: 'sheetplayer' });
    const div = h('div', { class: 'ss-div', title: 'Drag to resize · double-click to split evenly' });
    this.el = h('div', { id: 'sheetsplit' }, this.sheetPane, div, this.playPane);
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
  controls(o: { playing: boolean; loop: boolean; loopTitle: string; first: () => void; prev: () => void; play: () => void; next: () => void; last: () => void; toggleLoop: () => void }) {
    const btn = (ic: string, title: string, fn: () => void, on = false) => h('div', { class: 'ibtn' + (on ? ' on' : ''), title, html: icon(ic, 15), onclick: fn });
    const play = btn(o.playing ? 'pause' : 'play', tip('Play / pause', 'play.toggle'), o.play);
    const loop = btn('loop', tip('Loop playback', 'play.loop') + o.loopTitle, o.toggleLoop, o.loop);
    const counter = h('span', { class: 'ss-count unit', id: 'sheetpvcount' });
    const bar = h('div', { class: 'ss-ctl' },
      btn('first', tip('First frame', 'time.start'), o.first), btn('prev', tip('Previous frame', 'frame.prev'), o.prev), play,
      btn('next', tip('Next frame', 'frame.next'), o.next), btn('last', tip('Last frame', 'time.end'), o.last), loop, counter);
    return { bar, play, loop, counter };
  },
};
