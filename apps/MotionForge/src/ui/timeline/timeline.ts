import { allKeyTimes, animatedProps, clearAnim, deleteSelKeys, forSelKeys, keyRef, toggleKey } from '../../anim/keyframes';
import { ControlBar } from '../control-bar';
import { barLayers, keyMoveRange, lifeIn, lifeOut, lifeSnapshot, moveLives, trimLives } from '../../anim/timing';
import { stepFrame } from '../../anim/navigation';
import { Play, setTime } from '../../anim/playback';
import { PEAKS_PER_SEC, soundAsset } from '../../audio/sound';
/** Sound layers' bars are green (they hold a waveform, not pictures). */
const SOUND_GREEN = '#3f9a6a';
import { runCmd } from '../../app/commands';
import { MASK_MENU } from '../../core/mask';
import { FOLLOW_MENU } from '../../anim/follow-path';
import { KeyMap } from '../../app/keymap';
import { rgba2hex } from '@forge/motion/core/color';
import { ancestorsOf, descendantsOf, effVisible, isGroup, kidsOf } from '@forge/motion/core/groups'; import { moveLayersTo } from '../../core/group-edit';
import { commit } from '../../core/history';
import { selectLayer, selectMany, soloLayer, toggleSelect } from '../../core/layer-ops';
import { evalLayer, isAnimated, keyAt, sortKeys } from '@forge/motion/core/model/interp';
import { evalProp } from '@forge/motion/core/model/motion';
import { P } from '@forge/motion/core/model/project';
import { PD, TRANSFORM, layerPropNames } from '@forge/motion/core/model/schema';
import { $, $$, clamp, cx, h } from '@forge/motion/core/util';
import { EPS, S, fr, frames, isSel, layerById, selLayers, snapT, tf, topSelLayers } from '../../state/app-state';
import { Pick } from '../../tools/pick';
import { dd, type DropdownField } from '../components/dropdown-field';
import { Menu } from '../components/menu';
import { NumberBox } from '@forge/controls/numbox';
import { scrollBar } from '../components/scrollbar';
import { toast } from '../components/toast';
import { EaseUI } from '../easing/ease-panel';
import { LAYER_ICON, icon } from '../icons';
import { KdPaint, fmtProp, keyState, setKeyState } from '../properties/state';
import { accentA, cssVar } from '../theme';
import { dragTip } from './drag-tip';
import { SAVE_MENU } from '../library/panel';
import { Graph } from './graph';
import { drawPlayhead, drawRuler } from '@forge/controls/timeruler';
import { drawMarkers, markerAt, markerMenu, renameMarker } from './markers';
import { Props } from '../properties/panel';
import { drawKey, keyLook, keyShape, type KeyShape } from './key-look';
import { timelineSettingsMenu } from './settings-menu';
import { toggleRec } from '../comp-actions';
import { UI } from '../ui';
import { View } from '../../view/viewport';
import { restRect, rowAt, reach } from '@forge/controls/dragflow';
import { dragRows, INDENT, listKeys, nextRow, pastRow, rowCaret, RowClicks, RowRename, rowSwitch, rowTag, type RowAim } from '@forge/controls/layerlist';
import { hex8, hex8rgba, pickColor } from '../components/color-popup';


/** A button's tip with its shortcut. */
const tip = (label: string, id: string) => { const k = KeyMap.label(id); return k ? `${label} (${k})` : label; };

/* ================= timeline ================= */
export const ROW = 24, RULER = 24, PAD = 18;
/** Keyframe radii on a layer's row and on a property's row, and the least distance a press reaches them from. */
const LAYER_KEY = 5, PROP_KEY = 6, KEY_REACH = 10;
/** The scroll bars' thickness (--sb). */
const SB = 14;
/** The layers' names being changed, and double-clicks on their rows (a click draws the list again). */
const names = new RowRename({
  label: (id) => layerRowEl(id)?.querySelector<HTMLElement>('.name') ?? null, cls: 'inp',
  order: () => layerIds(), open: (id) => Timeline.rename(id),
}), clicks = new RowClicks();
const layerRowEl = (id: string) => document.querySelector<HTMLElement>(`#tlrows .trow.layer[data-id="${CSS.escape(id)}"]`);
const layerIds = () => [...document.querySelectorAll<HTMLElement>('#tlrows .trow.layer')].map((r) => r.dataset.id!);
/** A layer's color tag: its own, or that of the group it is in. */
const tagOf = (L: any): string => L.tag || ancestorsOf(L).find((a) => a.tag)?.tag || '';
export const Timeline = {
  /** While rows are dragged: where row `i` is on screen (null: taken away). */
  flow: null as null | ((i: number) => number | null),
  RULER, c: null, x: null, rows: [], drag: null, hover: '', onMarker: false, scrollY: 0, rowEls: null, updaters: [],
  init() {
    this.c = $('#tlcanvas'); this.x = cx(this.c);
    new ResizeObserver(() => this.resize()).observe($('#tlright'));
    this.c.addEventListener('pointerdown', e => this.down(e));
    this.c.addEventListener('pointermove', e => this.move(e));
    this.c.addEventListener('pointerup', e => this.up(e));
    this.c.addEventListener('pointerleave', () => this.setHover(null));
    this.c.addEventListener('dblclick', e => this.dbl(e));
    this.c.addEventListener('contextmenu', e => this.ctx(e));
    const wheel = e => {
      e.preventDefault();
      if (Graph.on && e.currentTarget === this.c && !e.ctrlKey && !e.metaKey && !e.shiftKey && Math.abs(e.deltaX) <= Math.abs(e.deltaY)) { Graph.wheel(e, this.pos(e)[1]); return; }
      if (e.ctrlKey || e.metaKey) { const r = this.c.getBoundingClientRect(), mx = e.clientX - r.left, f0 = this.xToF(mx); this.setPPF(this.ppf() * Math.exp(-e.deltaY * 0.004)); S.tlScroll = Math.max(0, PAD + f0 * this.ppf() - mx); }
      else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) S.tlScroll = clamp(S.tlScroll + (e.deltaX || e.deltaY), 0, this.maxScroll());
      else { this.scrollY = clamp(this.scrollY + e.deltaY, 0, this.maxScrollY()); this.applyScrollY(); }
      this.draw();
    };
    this.c.addEventListener('wheel', wheel, { passive: false });
    $('#tlrows').addEventListener('wheel', wheel, { passive: false });
    this.initScrollbars();
  },
  /* ---------- scroll bars: time across, layers down ---------- */
  sbars: null as null | { update: () => void }[],
  initScrollbars() {
    const across = scrollBar('h', () => ({ pos: S.tlScroll, len: this.W || 0, total: (this.W || 0) + this.maxScroll() }),
      d => { S.tlScroll = clamp(S.tlScroll + d, 0, this.maxScroll()); this.draw(); }, () => 40);
    const down = scrollBar('v', () => Graph.on ? Graph.scrollState() : ({ pos: this.scrollY, len: this.rowsH(), total: this.rowsH() + this.maxScrollY() }),
      d => { if (Graph.on) { Graph.scrollBy(d); return; } this.scrollY = clamp(this.scrollY + d, 0, this.maxScrollY()); this.applyScrollY(); this.draw(); }, () => { if (!Graph.on) return ROW; return Graph.scrollState().len / 12; });
    const corner = h('button', { class: 'cv-corner', tabindex: '-1', title: 'Fit the whole timeline', html: icon('fit', 10), onclick: () => { S.tlZoom = null; S.tlScroll = 0; this.draw(); } });
    $('#tlright').append(across.el, down.el, corner);
    this.sbars = [across, down];
    const show = (L) => { L.visible = !L.visible; commit(L.visible ? 'Show layer' : 'Hide layer'); this.build(); View.request(); };
    listKeys($('#tlrows'), {
      row: '.trow', off: () => !!names.id || !P.layers.length,
      rename: (under) => { const id = (under && isSel(under) ? under : S.sel) ?? under; if (id) this.rename(id); return !!id; },
      step: (by, add) => { const id = nextRow(layerIds(), [...layerIds()].filter(isSel), by); if (!id) return false; if (add) selectMany([id], true); else selectLayer(id); this.reveal(id); return true; },
      show: (id) => { const L = layerById(id); if (L) show(L); return !!L; },
      lock: (id) => { const L = layerById(id); if (L) this.lock(L); return !!L; },
    });
  },
  /** Scroll the list so a layer's row shows. */
  reveal(id: string) {
    const i = this.rows.findIndex((r) => r.kind === 'layer' && r.L.id === id);
    if (i < 0) return;
    this.scrollY = clamp(clamp(this.scrollY, (i + 1) * ROW - this.rowsH(), i * ROW), 0, this.maxScrollY());
    this.applyScrollY(); this.draw();
  },
  rename(id: string) {
    const L = layerById(id);
    if (!L) return;
    let closed = false;
    for (const a of ancestorsOf(L)) if (a.collapsed) { a.collapsed = false; closed = true; }
    if (closed) this.build();
    this.reveal(id);
    names.start(id, L.name, (name) => { if (name && name !== L.name) { L.name = name; commit('Rename layer'); } UI.refreshAll(); });
  },
  lock(L) { L.locked = !L.locked; if (L.locked && isSel(L.id)) selectLayer(null); commit(L.locked ? 'Lock layer' : 'Unlock layer'); UI.refreshAll(); },
  /** The color tag of a layer (of every selected one, when it is selected); a group's shows on what is in it. */
  tag(L) {
    const Ls = isSel(L.id) ? selLayers() : [L], was = Ls.map((l) => l.tag), from = tagOf(L) || cssVar('accent');
    let touched = false;
    pickColor(hex8rgba(from), (c) => { if (!touched && hex8(c) === hex8(hex8rgba(from))) return; touched = true; for (const l of Ls) l.tag = hex8(c).slice(0, 7); this.build(); },
      () => { if (touched && Ls.some((l, i) => l.tag !== was[i])) commit('Color tag'); this.build(); });
  },
  rowsH() { return $('#tlrows').clientHeight || 0; },
  maxScrollY() { return Math.max(0, this.rows.length * ROW - this.rowsH() + 4); },
  resize() { const r = $('#tlright').getBoundingClientRect(), d = devicePixelRatio || 1; this.W = Math.max(0, r.width - SB); this.H = Math.max(0, r.height - SB); this.c.width = Math.max(1, this.W * d); this.c.height = Math.max(1, this.H * d); this.draw(); },
  fitPPF() { return Math.max(0.5, ((this.W || 600) - PAD * 2) / frames()); },
  ppf() { return S.tlZoom || this.fitPPF(); },
  setPPF(v) { S.tlZoom = clamp(v, 0.3, 80); if (Math.abs(S.tlZoom - this.fitPPF()) < 0.01) S.tlZoom = null; S.tlScroll = clamp(S.tlScroll, 0, this.maxScroll()); this.draw(); },
  maxScroll() { return Math.max(0, PAD * 2 + frames() * this.ppf() - (this.W || 0)); },
  fx(f) { return PAD + f * this.ppf() - S.tlScroll; },
  tx(t) { return this.fx(t * P.fps); },
  xToF(x) { return (x + S.tlScroll - PAD) / this.ppf(); },
  applyScrollY() { const inner = $('#tlrows').firstChild; if (inner) inner.style.transform = `translateY(${-this.scrollY}px)`; },
  /* ---------- left column ---------- */
  build() {
    this.rows = []; this.updaters = [];
    const walk = (pid, depth) => { for (const L of P.layers.filter(l => (l.parent || null) === pid)) { this.rows.push({ kind: 'layer', L, depth }); const g = isGroup(L), exp = g ? !L.collapsed : L.open; if (exp) for (const n of animatedProps(L)) this.rows.push({ kind: 'prop', L, n, depth }); if (g && !L.collapsed) walk(L.id, depth + 1); } };
    walk(null, 0);
    const host = $('#tlrows'); host.innerHTML = '';
    const inner = h('div');
    if (!P.layers.length) inner.append(h('div', { class: 'tlempty' }, 'No layers yet. Use the tools on the left, File › Import, or a demo from the Properties panel.'));
    for (const r of this.rows) inner.append(r.kind === 'layer' ? this.layerRow(r.L, r.depth) : this.propRow(r.L, r.n, r.depth));
    host.append(inner);
    names.restore();
    this.scrollY = clamp(this.scrollY, 0, this.maxScrollY()); this.applyScrollY();
    const head = $('#tlhead'); head.innerHTML = '';
    const add = h('div', { class: 'ibtn', title: 'New layer', html: icon('plus', 14), style: 'width:22px;height:20px' });
    add.onclick = e => { const r = add.getBoundingClientRect(); Menu.build(['new.rect', 'new.ellipse', 'new.polygon', 'new.star', 'new.burst', 'new.spiral', 'new.wave', 'new.text', 'new.path', 'new.image', '-', 'new.particles', 'new.null', 'file.import3d', '-', 'layer.group', '-', 'file.import'], r.left, r.bottom + 2); };
    const del = h('div', { class: 'ibtn' + (S.sel ? '' : ' dis'), title: 'Delete layer', html: icon('trash', 14), style: 'width:22px;height:20px' }); del.onclick = () => runCmd('layer.del');
    const dup = h('div', { class: 'ibtn' + (S.sel ? '' : ' dis'), title: 'Duplicate layer', html: icon('dup', 14), style: 'width:22px;height:20px' }); dup.onclick = () => runCmd('layer.dup');
    head.append(h('span', null, 'Layers'), h('span', { style: 'flex:1' }), add, dup, del);
    this.draw();
  },
  layerRow(L, depth = 0) {
    const g = isGroup(L), open = g ? !L.collapsed : !!L.open;
    const tw = rowCaret({ has: true, open, dim: g ? !kidsOf(L.id).length && !animatedProps(L).length : !animatedProps(L).length,
      what: g ? 'Open / close the group (Shift: everything inside too)' : 'Show animated properties (Shift: of every layer)',
      toggle: (all) => {
        for (const l of !all ? [L] : g ? [L, ...descendantsOf(L)] : P.layers.filter((l) => !isGroup(l))) if (isGroup(l)) l.collapsed = open; else l.open = !open;
        this.build();
      } });
    const eye = rowSwitch({ name: 'eye', icon: L.visible ? 'eye' : 'eyeOff', state: 'eye' + (L.visible ? '' : ' off'), title: (L.visible ? 'Hide' : 'Show') + ' · Alt+click: show only this layer, and again to bring the others back', run: (_b, e) => {
      if (e.altKey) { const on = soloLayer(L); commit(on ? 'Show only this layer' : 'Show layers again'); this.build(); Props.build(); View.request(); return; }
      L.visible = !L.visible; commit(L.visible ? 'Show layer' : 'Hide layer'); this.build(); View.request();
    } });
    const lock = rowSwitch({ name: 'lock', icon: L.locked ? 'lock' : 'unlock', state: 'lockb ' + (L.locked ? 'on' : 'faint'), title: L.locked ? 'Unlock (it can be selected and edited on the canvas again)' : 'Lock (it cannot be selected or edited on the canvas)', run: () => this.lock(L) });
    const nm = h('span', { class: 'name nm', title: `${L.name} — double-click to rename` }, L.name);
    const users = P.layers.filter(l => l.matte === L.id).length;
    const tags = [g ? h('span', { class: 'tag g', title: 'Layers inside this group' }, String(descendantsOf(L).filter(l => !isGroup(l)).length)) : null, L.mblur && !P.noBlur ? h('span', { class: 'tag', title: 'Motion blur is on' }, 'blur') : null, L.lib ? h('span', { class: 'tag g', title: 'Linked to a library item: it follows the item’s changes' }, 'linked') : null, L.matte ? h('span', { class: 'tag m', title: 'Mask: ' + ((layerById(L.matte) || {}).name || '?') }, 'mask') : null, users && !L.visible ? h('span', { class: 'tag', title: 'Used as a mask by another layer' }, 'mask src') : null];
    const add = h('div', { class: 'kd', title: 'Add a keyframe to…', html: icon('plus', 12) });
    const bar = rowTag(tagOf(L), { title: L.tag || !tagOf(L) ? 'Color tag — click to change' : 'The group’s color tag — click to give this layer its own', run: () => this.tag(L) });
    const row = h('div', { class: 'layer-row trow layer' + (isSel(L.id) ? ' selected on' : '') + (g ? ' grp' : '') + (L.visible ? '' : ' hidden') + (L.locked ? ' locked' : '') + (L.parent && !effVisible(layerById(L.parent)) ? ' hidden-by-group' : '') }, h('span', { class: 'ly-indent', style: `width:${depth * INDENT}px` }), tw, h('span', { class: 'ly-icon lt', html: icon(LAYER_ICON(L), 14) }), nm, ...tags, add, lock, eye, bar);
    add.onclick = e => {
      // Measure first: selecting the layer rebuilds the timeline, which detaches this button.
      e.stopPropagation(); const at = add.getBoundingClientRect(); selectLayer(L.id);
      const items = layerPropNames(L).filter(n => n !== 'path' || L.type === 'path').map(n => ({ label: PD[n].label + (isAnimated(L, n) ? '  ◆' : ''), run: () => { if (!keyAt(L, n, snapT(S.t), EPS())) toggleKey(L, n); L.open = true; commit('Keyframe'); UI.refreshAll(); } }));
      Menu.build([{ header: 'Add keyframe at playhead' }, ...items], at.left, at.bottom + 2);
    };
    row.addEventListener('contextmenu', e => { if (!isSel(L.id)) selectLayer(L.id); Menu.context([{ label: 'Rename', run: () => this.rename(L.id) }, 'layer.dup', 'layer.del', '-', 'layer.up', 'layer.down', '-', 'layer.group', ...(g ? ['layer.ungroup'] : []), ...(L.parent ? ['layer.unparent'] : []), '-', MASK_MENU, FOLLOW_MENU, 'layer.mblur', 'layer.solo', '-', SAVE_MENU, ...(L.lib ? ['lib.unlink'] : []), '-', 'layer.center', 'layer.centerComp', { label: L.visible ? 'Hide' : 'Show', run: () => { L.visible = !L.visible; commit('Visibility'); UI.refreshAll(); } }, { label: L.locked ? 'Unlock' : 'Lock', run: () => this.lock(L) }, '-', { label: 'Color tag…', run: () => this.tag(L) }, ...(L.tag ? [{ label: 'Remove the color tag', run: () => { for (const l of isSel(L.id) ? selLayers() : [L]) delete l.tag; commit('Color tag'); this.build(); } }] : [])], e); });
    row.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.target.closest('button,.kd,input')) return;
      if (Pick.active) { Pick.choose(L); return; }
      if (e.ctrlKey || e.metaKey) { toggleSelect(L.id); return; }
      if (e.shiftKey && S.sel) { const a = P.layers.findIndex(l => l.id === S.sel), b = P.layers.indexOf(L); const ids = P.layers.slice(Math.min(a, b), Math.max(a, b) + 1).map(l => l.id); selectMany(ids, true); return; }
      if (clicks.twice(L.id, e)) { row.addEventListener('pointerup', () => setTimeout(() => this.rename(L.id)), { once: true }); return; }
      if (!isSel(L.id)) selectLayer(L.id); else if (S.sel !== L.id) { S.sel = L.id; UI.refreshProps(); UI.refreshTimeline(); }
      this.dragRows(e, L);
    });
    row.dataset.id = L.id;
    return row;
  },
  /** Drag layers: the rows (and their lanes) make room where they would land; the middle of a row takes them in. */
  dragRows(e: PointerEvent, L: any) {
    const host = $('#tlrows'), inner = host.firstChild as HTMLElement;
    const moving = isSel(L.id) ? topSelLayers() : [L];
    const layerOf = (r: HTMLElement) => layerById(r.dataset.id);
    const depthOf = (l: any) => ancestorsOf(l).length;
    let els: HTMLElement[] = [], until = 0;
    type Aim = RowAim & { T: any; mode: 'before' | 'after' | 'into' };
    dragRows<Aim>(e, {
      list: () => inner,
      rows: () => [...inner.querySelectorAll<HTMLElement>(':scope > .trow')],
      mine: (r) => { const l = layerOf(r); return moving.includes(l) || moving.some((m) => ancestorsOf(l).includes(m)); },
      pressed: (rows) => rows.find((r) => r.dataset.id === L.id && !r.dataset.prop),
      depth: (r) => depthOf(layerOf(r)),
      size: (depth) => ({ height: ROW, margin: `0 4px 0 ${4 + depth * INDENT}px` }),
      start: () => {
        document.body.classList.add('lyrdrag');
        els = [...inner.querySelectorAll<HTMLElement>(':scope > .trow')];
        this.flow = (i) => { const r = els[i]; return !r || r.classList.contains('drag-away') ? null : RULER + r.getBoundingClientRect().top - host.getBoundingClientRect().top; };
        return { title: moving.length > 1 ? `${moving.length} layers` : L.name, icon: h('span', { html: icon(LAYER_ICON(L), 16) }) };
      },
      tick: (_x, y) => {
        const r = host.getBoundingClientRect(), was = this.scrollY;
        if (y < r.top - 60 || y > r.bottom + 60) { if (performance.now() < until) this.draw(); return false; }
        const dy = y - e.clientY;
        if (y < r.top + 16 && dy < -8) this.scrollY = Math.max(0, this.scrollY - 6); else if (y > r.bottom - 16 && dy > 8) this.scrollY = Math.min(this.maxScrollY(), this.scrollY + 6);
        const moved = this.scrollY !== was;
        if (moved) this.applyScrollY();
        if (moved || performance.now() < until) this.draw();
        return moved;
      },
      look: (x, y, rows) => {
        const box = host.getBoundingClientRect();
        if (x < box.left - reach(30, 120) || x > box.right + 400 || !rows.length) return null;
        const row = rowAt(rows, y) ?? (y < box.top + ROW ? rows[0] : rows[rows.length - 1]), T = layerOf(row), r = restRect(row), u = (y - r.top) / r.height, d = depthOf(T);
        // What follows a layer and all that is shown under it (its properties, a group's layers).
        const past = () => pastRow(rows, rows.find((q) => q.dataset.id === T.id)!, (q) => q.dataset.id === T.id || ancestorsOf(layerOf(q)).includes(T));
        if (row.dataset.prop || u > 0.72) return { T, mode: 'after', room: { before: past(), depth: d } };
        if (u < 0.28) return { T, mode: 'before', room: { before: row, depth: d } };
        return { T, mode: 'into', light: row, room: isGroup(T) && !T.collapsed ? { before: row.nextElementSibling, depth: d + 1 } : null, say: isGroup(T) ? `Put inside “${T.name}”` : `Group with “${T.name}”` };
      },
      drop: ({ T, mode }, slot) => {
        const wasGroup = isGroup(T);
        slot.end();
        if (moveLayersTo(moving, T, mode)) { commit(mode === 'into' ? (wasGroup ? 'Move into group' : 'Group layers') : 'Reorder layers'); if (mode === 'into' && !wasGroup) toast('Made a group — the dragged layer is on top'); UI.refreshAll(); View.request(); } else this.draw();
      },
      moved: () => { until = performance.now() + 260; if (!this.flow) this.draw(); },
      end: () => { this.flow = null; document.body.classList.remove('lyrdrag'); },
    });
  },
  propRow(L, n, depth = 0) {
    const kd = h('div', { class: 'kd', title: 'Add / remove keyframe at the playhead' });
    const val = h('span', { class: 'unit', style: 'font-variant-numeric:tabular-nums;margin-left:auto;padding-right:4px' });
    const rm = h('div', { class: 'kd', title: 'Remove all keyframes (keeps the current value)', html: icon('x', 10) });
    const row = h('div', { class: 'trow prop' + (isSel(L.id) ? ' on' : '') }, h('span', { style: `width:${38 + depth * 14}px;flex:none` }), kd, h('span', { class: 'nm', style: 'flex:none' }, PD[n].label), L.links?.[n] ? h('span', { class: 'tag', title: 'Follows another property' }, 'link') : null, val, rm, rowTag(tagOf(L)));
    row.dataset.id = L.id; row.dataset.prop = n; row.classList.toggle('cur', this.isCur(L, n));
    KdPaint.bind(kd, () => keyState(L, n), on => setKeyState(L, n, on));
    rm.onclick = () => { clearAnim(L, n); commit('Remove animation'); UI.refreshAll(); };
    row.onclick = e => { if (!e.target.closest('.kd')) { if (S.sel !== L.id || selLayers().length > 1) selectLayer(L.id); this.pickProp(L, n); const p = L.props[n]; if (!e.shiftKey) S.selKeys.clear(); if (p.k) p.k.forEach(k => S.selKeys.add(keyRef(L, n, k))); EaseUI.refresh(); this.draw(); } };
    this.updaters.push(() => {
      const on = !!keyAt(L, n, snapT(S.t), EPS()); kd.className = 'kd' + (on ? ' on' : ' anim'); kd.innerHTML = icon(on ? 'diamond' : 'diamondO', 11);
      const v = evalProp(L, n, S.t), d = PD[n];
      val.textContent = d.type === 'num' || d.type === 'vec2' ? fmtProp(L, n, v) : d.type === 'paint' ? v.type : d.type === 'color' ? rgba2hex(v) + ' ' + Math.round(v[3] * 100) + '%' : d.type === 'path' ? v.reduce((a, s) => a + s.p.length, 0) + ' pts' : '';
    });
    return row;
  },
  update() { for (const f of this.updaters) f(); },
  /** The property picked in the list: its row stays lit here, and Properties shows and lights up its setting. */
  cur: null as null | { id: string; n: string },
  isCur(L, n) { return !!this.cur && this.cur.id === L.id && this.cur.n === n && isSel(L.id); },
  pickProp(L, n, show = true) {
    this.cur = L ? { id: L.id, n } : null;
    $$('#tlrows .trow.prop').forEach((r: any) => r.classList.toggle('cur', !!this.cur && r.dataset.id === this.cur.id && r.dataset.prop === n));
    if (L && show) Props.reveal(n); else Props.markCur();
    this.draw();
  },
  /* ---------- top bar ---------- */
  /** Time on the left, the player (with auto-key and settings) in the middle, zoom and easing on the right. */
  bar() {
    const b = $('#tlbar'); b.innerHTML = '';
    const ib = (ic, title, fn, on?: any) => { const e = h('div', { class: 'ibtn' + (on ? ' on' : ''), title, html: icon(ic, 15) }); e.onclick = fn; return e; };
    // The current frame: the app's number box (drag to scrub, click to type, ↑ ↓ and the wheel step), whole frames from 0 to the last.
    const frameBox = new NumberBox({ title: 'Current frame — drag to scrub, click to type', get: () => fr(S.t), set: v => { const f = Math.max(0, Math.min(frames(), Math.round(v))); if (f !== fr(S.t)) setTime(tf(f)); }, min: 0, max: frames(), step: 1, integer: true, dragRate: 0.25, cls: 'tc', width: 74, wheelAlways: true });
    frameBox.el.id = 'tc';
    const tc = frameBox.el;
    const tcs = h('div', { class: 'tcs', id: 'tcs' });
    // The first selected keyframe's easing; picking another gives it to every selected keyframe.
    const ease = this.easeBox = dd([['', 'No keyframes'], ...EaseUI.choices()], EaseUI.name(), k => { if (k) EaseUI.apply(k); this.syncEase(); }, { title: 'Easing of the selected keyframes (double-click a keyframe for the curve editor)', style: 'width:140px;flex:none' });
    const rec = ib('autokey', tip('Auto-key', 'anim.rec') + ': when on, every change creates a keyframe at the playhead', () => { toggleRec(); }, S.rec);
    rec.id = 'tl-autokey';
    const gear = ib('settings', 'Composition and timeline settings', () => timelineSettingsMenu(gear));
    gear.id = 'tl-settings';
    // Preview speed: ×1 plays at the composition's frame rate; the arrow inside the box goes back to it.
    const speed = new NumberBox({ label: '×', title: 'Playback speed (preview only; exports keep the real speed)', get: () => S.speed, set: v => { S.speed = v; Play.resync(); }, min: 0.1, max: 8, step: 0.05, decimals: 2, reset: 1, presets: [0.25, 0.5, 1, 1.5, 2, 4], cls: 'tl-speed', width: 86 });
    speed.el.id = 'tl-speed';
    b.append(
      h('div', { class: 'tl-side' }, tc, tcs),
      h('div', { class: 'tl-mid' },
        ib('graph', tip('Graph editor', 'anim.graph') + ': the selected layers’ animation as curves', () => Graph.toggle(), Graph.on), rec, h('div', { class: 'ob-sep' }),
        ib('first', tip('First frame', 'time.start'), () => setTime(0)), ib('prev', tip('Previous frame', 'frame.prev'), () => stepFrame(-1)),
        ib(S.playing ? 'pause' : 'play', tip('Play / pause', 'play.toggle'), () => Play.toggle()),
        ib('next', tip('Next frame', 'frame.next'), () => stepFrame(1)), ib('last', tip('Last frame', 'time.end'), () => setTime(P.duration)),
        ib('loop', 'Loop playback', () => { S.loop = !S.loop; this.bar(); }, S.loop),
        speed.el,
        h('div', { class: 'ob-sep' }), gear),
      h('div', { class: 'tl-side end' },
        h('span', { class: 'unit', id: 'selinfo' }),
        ...(Graph.on ? [dd([['value', 'Value graph'], ['speed', 'Speed graph']], Graph.speed ? 'speed' : 'value', v => Graph.setSpeed(v === 'speed'), { title: 'What the curves show: the values themselves, or how fast they change', style: 'width:108px;flex:none', editable: false })] : []),
        ease, h('div', { class: 'ob-sep' }),
        ...(Graph.on ? [ib('mfFitY', 'Fit the curves top to bottom (Alt + wheel zooms them, the wheel moves them)', () => Graph.refit())] : []),
        ib('zout', 'Zoom timeline out', () => this.setPPF(this.ppf() / 1.5)), ib('fit', 'Fit timeline', () => { S.tlZoom = null; S.tlScroll = 0; this.draw(); }), ib('zin', 'Zoom timeline in', () => this.setPPF(this.ppf() * 1.5)))
    );
    UI.time();
  },
  /* ---------- canvas ---------- */
  easeBox: null as null | DropdownField,
  /** Keep the easing dropdown on what is selected: grayed out with no keyframe, else the first one's easing. */
  syncEase() {
    if (S.tool === 'motion') ControlBar.refresh();
    const b = this.easeBox; if (!b || b.contains(document.activeElement) && document.activeElement?.closest('.open')) return;
    const off = !S.selKeys.size, v = off ? '' : EaseUI.name();
    if (b.disabled !== off) b.disabled = off;
    if (b.value !== v) { b.value = v; }
  },
  draw() {
    if (this.sbars) for (const b of this.sbars) b.update();
    const x = this.x; if (!x || !this.W) return; const d = devicePixelRatio || 1, W = this.W, H = this.H;
    x.setTransform(d, 0, 0, d, 0, 0);
    const col = { panel: cssVar('panel'), bg: cssVar('bg'), border: cssVar('border'), line: cssVar('line'), dim: cssVar('dim'), text: cssVar('text'), row: cssVar('row'), acc: cssVar('accent') };
    x.fillStyle = col.panel; x.fillRect(0, 0, W, H);
    const F = frames(), ppf = this.ppf(), endX = this.fx(F);
    if (Graph.on) Graph.draw(x, W, H);
    // rows
    else this.rows.forEach((r, i) => {
      // While rows are dragged the lanes go along with them.
      const at = this.flow?.(i);
      if (at === null) return;
      const y = at ?? RULER + i * ROW - this.scrollY; if (y + ROW < RULER || y > H) return;
      x.fillStyle = r.kind === 'layer' ? (isSel(r.L.id) ? col.row : col.panel) : this.isCur(r.L, r.n) ? cssVar('row-cur') || col.row : col.bg; x.fillRect(0, y, W, ROW);
      x.fillStyle = col.border; x.fillRect(0, y + ROW - 1, W, 1);
      if (r.kind === 'layer') {
        this.lifeBar(x, r.L, y, col);
        const times = allKeyTimes(r.L);
        for (const t of times) { const sel = this.layerTimeSelected(r.L, t); this.key(x, this.tx(t), y + ROW / 2 - 1, LAYER_KEY, 'linear', sel, `layer|${r.L.id}||${t}`); }
      } else {
        const p = r.L.props[r.n]; if (!p || !p.k) return; const ks = p.k, cy = y + ROW / 2 - 1;
        for (let k = 0; k < ks.length - 1; k++) { const a = this.tx(ks[k].t), b = this.tx(ks[k + 1].t); x.strokeStyle = col.line; x.lineWidth = 2; if (ks[k].e === 'hold') x.setLineDash([3, 3]); x.beginPath(); x.moveTo(a, cy); x.lineTo(b, cy); x.stroke(); x.setLineDash([]); }
        for (const k of ks) { const sel = S.selKeys.has(keyRef(r.L, r.n, k)); this.key(x, this.tx(k.t), cy, PROP_KEY, keyShape(k), sel, `prop|${r.L.id}|${r.n}|${k.t}`); }
      }
    });
    // out-of-range shade
    if (endX < W && !Graph.on) { x.fillStyle = 'rgba(0,0,0,.22)'; x.fillRect(endX, RULER, W - endX, H - RULER); }
    // ruler
    drawRuler(x, { width: W, height: RULER, fps: P.fps, ppf, frames: F, x: (f) => this.fx(f), frameAt: (X) => this.xToF(X) }, 'frames', { bg: col.bg, border: col.border, label: col.dim, tick: col.line });
    drawMarkers(x, H, RULER);
    // seconds markers
    x.fillStyle = col.line; for (let s = 0; s <= P.duration + 1e-9; s++) { const X = Math.round(this.tx(s)) + 0.5; if (X > 0 && X < W) x.fillRect(X - 0.5, RULER, 1, H - RULER); }
    // marquee
    if (this.drag && this.drag.type === 'marquee' && this.drag.r) { const r = this.drag.r; x.fillStyle = accentA(0.15); x.strokeStyle = col.acc; x.fillRect(r.x, r.y, r.w, r.h); x.strokeRect(r.x + .5, r.y + .5, r.w, r.h); }
    // playhead
    drawPlayhead(x, this.tx(S.t), H, col.acc);
    this.update();
    const n = S.selKeys.size, si = $('#selinfo'); if (si) si.textContent = n ? `${n} keyframe${n > 1 ? 's' : ''}` : '';
    this.syncEase();
  },
  /** One keyframe; the one under the pointer is drawn bigger, on a halo. */
  key(x, X, Y, r, shape: KeyShape, selected: boolean, id: string) {
    const hot = id === this.hover;
    if (hot) { x.fillStyle = 'rgba(255,255,255,.3)'; x.beginPath(); x.arc(X, Y, r * keyLook().size + 5, 0, Math.PI * 2); x.fill(); }
    drawKey(x, X, Y, hot ? r * 1.25 : r, shape, selected);
  },
  /** A layer's life bar: solid in its color tag (groups: a blue-gray) or the theme color; the ends are grips. */
  lifeBar(x, L, y, col) {
    const a = this.tx(lifeIn(L)), b = this.tx(lifeOut(L)), w = Math.max(2, b - a), hh = ROW - 8, Y = y + 3, sel = isSel(L.id);
    x.save();
    x.beginPath(); x.roundRect(a, Y, w, hh, 3);
    x.fillStyle = L.type === 'sound' ? SOUND_GREEN : L.tag || (isGroup(L) ? '#4f7d9c' : col.acc); x.fill();
    if (!L.visible || (L.parent && !effVisible(layerById(L.parent)))) { x.fillStyle = 'rgba(48,48,48,.7)'; x.fill(); }
    else if (!sel) { x.fillStyle = 'rgba(0,0,0,.24)'; x.fill(); }
    x.clip();
    if (L.type === 'sound') this.waveform(x, L, a, b, Y, hh);
    // Lighter top edge, and the two trim grips.
    x.fillStyle = 'rgba(255,255,255,.16)'; x.fillRect(a, Y, w, 1);
    if (w > 14) { x.fillStyle = 'rgba(255,255,255,.34)'; x.fillRect(a, Y, 4, hh); x.fillRect(b - 4, Y, 4, hh); }
    x.restore();
    x.strokeStyle = sel ? 'rgba(255,255,255,.85)' : 'rgba(0,0,0,.45)'; x.lineWidth = 1;
    x.beginPath(); x.roundRect(a + 0.5, Y + 0.5, w - 1, hh - 1, 3); x.stroke();
  },
  /** A sound layer's waveform inside its bar, as loud as its Volume makes it at each moment. */
  waveform(x, L, a: number, b: number, Y: number, hh: number) {
    const s = soundAsset(L); if (!s?.peaks) return;
    // Drawn against the sound's own loudest moment, so a quiet sound still shows its shape; Volume scales it from there.
    const zero = L.shift || 0, mid = Y + hh / 2, half = (hh / 2 - 1.5) / Math.max(0.05, s.peakMax ?? 1), keyed = !!L.props.volume?.k?.length;
    let vol = Math.min(2, (L.props.volume?.v ?? 100) / 100), lastT = -1;
    x.fillStyle = 'rgba(200,255,216,.55)';
    for (let X = Math.max(Math.floor(a), 0); X < Math.min(b, this.W); X++) {
      const t0 = this.xToF(X) / P.fps, t1 = this.xToF(X + 1) / P.fps;
      if (keyed && Math.abs(t0 - lastT) > 0.5 / P.fps) { vol = Math.min(2, Math.max(0, evalLayer(L, t0).volume / 100)); lastT = t0; }
      let i0 = Math.floor((t0 - zero) * PEAKS_PER_SEC), i1 = Math.max(i0 + 1, Math.ceil((t1 - zero) * PEAKS_PER_SEC)), m = 0;
      if (i1 <= 0 || i0 >= s.peaks.length) continue;
      for (let i = Math.max(0, i0); i < Math.min(s.peaks.length, i1); i++) m = Math.max(m, s.peaks[i]);
      const hgt = Math.max(0.5, Math.min(hh / 2 - 1.5, m * vol * half)); x.fillRect(X, mid - hgt, 1, hgt * 2);
    }
  },
  /**
   * The part of a life bar under the pointer. Keyframes are always asked first (`keysAt`), so the trim grips reach
   * past the bar's ends: a key sitting on an end never covers all of its grip.
   */
  barAt(mx, my): { L: any; part: 'in' | 'out' | 'body' } | null {
    const r = this.rowAt(my); if (!r || r.kind !== 'layer' || r.L.locked) return null;
    const a = this.tx(lifeIn(r.L)), b = this.tx(lifeOut(r.L)), grip = Math.min(6, Math.max(2, (b - a) / 3));
    if (mx >= a - PAD && mx <= a + grip) return { L: r.L, part: 'in' };
    if (mx >= b - grip && mx <= b + PAD) return { L: r.L, part: 'out' };
    return mx > a && mx < b ? { L: r.L, part: 'body' } : null;
  },
  layerTimeSelected(L, t) { let any = false, all = true; for (const n in L.props) { const p = L.props[n]; if (!p.k) continue; for (const k of p.k) if (Math.abs(k.t - t) < 1e-6) { any = true; if (!S.selKeys.has(keyRef(L, n, k))) all = false; } } return any && all; },
  rowAt(y) { const i = Math.floor((y - RULER + this.scrollY) / ROW); return y >= RULER ? this.rows[i] || null : null; },
  /** How far (across) from a keyframe's middle a press still takes it; wider than the key, so it is easy to catch. */
  keyReach(prop: boolean) { return Math.max(KEY_REACH, (prop ? PROP_KEY : LAYER_KEY) * keyLook().size + 4); },
  /** The keyframes under the pointer: the nearest one in reach (on a layer's row, every key at that time). */
  keysAt(mx, my): { row: any; t: number; list: { L: any; n: string; k: any }[] } | null {
    const r = this.rowAt(my); if (!r) return null;
    let bd = this.keyReach(r.kind === 'prop');
    if (r.kind === 'prop') {
      const p = r.L.props[r.n]; if (!p.k) return null;
      let best: any = null; for (const k of p.k) { const d = Math.abs(this.tx(k.t) - mx); if (d <= bd) { bd = d; best = k; } }
      return best ? { row: r, t: best.t, list: [{ L: r.L, n: r.n, k: best }] } : null;
    }
    let bt: any = null; for (const t of allKeyTimes(r.L)) { const d = Math.abs(this.tx(t) - mx); if (d <= bd) { bd = d; bt = t; } }
    if (bt == null) return null;
    const list: any[] = []; for (const n in r.L.props) { const p = r.L.props[n]; if (p.k) for (const k of p.k) if (Math.abs(k.t - bt) < 1e-6) list.push({ L: r.L, n, k }); }
    return { row: r, t: bt, list };
  },
  /** Light up the keyframe under the pointer and say which it is, so it is clear what a press will take. */
  setHover(hit: ReturnType<typeof Timeline.keysAt> | null, e?: PointerEvent) {
    const key = hit ? `${hit.row.kind}|${hit.row.L.id}|${hit.row.n ?? ''}|${hit.t}` : '';
    if (hit && e) {
      const names = [...new Set(hit.list.map((o) => PD[o.n].label))];
      dragTip(e, `Frame ${fr(hit.t)} · ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` +${names.length - 3}` : ''}`);
    } else if (this.hover) dragTip(null);
    if (key === this.hover) return;
    this.hover = key; this.draw();
  },
  pos(e) { const r = this.c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; },
  down(e) {
    const [mx, my] = this.pos(e); this.c.setPointerCapture(e.pointerId);
    if (e.button === 1 && Graph.on) { Graph.drag = { type: 'pan', x0: mx, y0: my }; this.drag = { type: 'graph' }; return; }
    if (e.button === 1) { this.drag = { type: 'pan', x0: mx, s0: S.tlScroll }; return; }
    if (e.button !== 0) return;
    EaseUI.closePopover();
    const mk = markerAt(mx, my, RULER);
    if (mk) { this.drag = { type: 'marker', mk, x0: mx, t0: mk.t, moved: false }; return; }
    if (my >= RULER && Graph.on) { this.drag = { type: 'graph' }; Graph.down(e, mx, my); return; }
    if (my < RULER) { if (S.playing) Play.stop(); this.drag = { type: 'scrub' }; setTime(tf(Math.round(this.xToF(mx)))); return; }
    // A keyframe under the pointer always wins over the life bar behind it.
    const hit = this.keysAt(mx, my), bar = hit ? null : this.barAt(mx, my);
    this.setHover(null);
    if (hit) {
      const refs = hit.list.map(o => keyRef(o.L, o.n, o.k)), allSel = refs.every(r => S.selKeys.has(r));
      if (e.shiftKey || e.ctrlKey || e.metaKey) { if (allSel) refs.forEach(r => S.selKeys.delete(r)); else refs.forEach(r => S.selKeys.add(r)); }
      else if (!allSel) { S.selKeys.clear(); refs.forEach(r => S.selKeys.add(r)); }
      if (hit.row.L.id !== S.sel) selectLayer(hit.row.L.id);
      if (hit.row.kind === 'prop') this.pickProp(hit.row.L, hit.row.n);
      const orig = new Map(); forSelKeys((L, n, k) => orig.set(k, k.t));
      this.drag = { type: 'keys', x0: mx, orig, moved: false, clickRefs: refs, additive: e.shiftKey || e.ctrlKey || e.metaKey };
      EaseUI.refresh(); this.draw(); return;
    }
    // Ctrl / ⌘ + drag draws a selection box over the bars instead.
    if (bar && !(e.ctrlKey || e.metaKey)) {
      if (e.shiftKey) { toggleSelect(bar.L.id); return; }
      S.selKeys.clear();
      const wasSel = isSel(bar.L.id); if (!wasSel) selectLayer(bar.L.id);
      this.drag = { type: 'life', x0: mx, part: bar.part, L: bar.L, snap: lifeSnapshot(barLayers(bar.L), bar.part === 'body'), moved: false, wasSel };
      EaseUI.refresh(); this.draw(); return;
    }
    if (!e.shiftKey) S.selKeys.clear();
    this.drag = { type: 'marquee', x0: mx, y0: my, r: null, base: new Set(S.selKeys), row: this.rowAt(my) };
    EaseUI.refresh(); this.draw();
  },
  move(e) {
    const D = this.drag;
    if (!D) {
      const [mx, my] = this.pos(e), mk = markerAt(mx, my, RULER);
      if (mk) { dragTip(e, `${mk.name} · frame ${fr(mk.t)}`); this.onMarker = true; this.c.style.cursor = 'grab'; return; }
      if (this.onMarker) { this.onMarker = false; dragTip(null); }
      if (Graph.on && my >= RULER) { Graph.move(e, mx, my); return; }
      const key = my < RULER ? null : this.keysAt(mx, my), bar = key ? null : this.barAt(mx, my);
      this.setHover(key, e);
      this.c.style.cursor = my < RULER ? 'ew-resize' : key ? 'pointer' : !bar ? 'default' : bar.part === 'body' ? 'grab' : 'ew-resize';
      return;
    }
    const [mx, my] = this.pos(e);
    if (D.type === 'graph') { Graph.move(e, mx, my); return; }
    if (D.type === 'marker') { const t = snapT(D.t0 + tf(Math.round((mx - D.x0) / this.ppf()))); if (t !== D.mk.t) { D.moved = true; D.mk.t = t; } dragTip(e, `${D.mk.name} · frame ${fr(D.mk.t)}`); this.draw(); return; }
    if (D.type === 'pan') { S.tlScroll = clamp(D.s0 - (mx - D.x0), 0, this.maxScroll()); this.draw(); return; }
    if (D.type === 'scrub') { setTime(tf(Math.round(this.xToF(mx)))); return; }
    if (D.type === 'keys') {
      const df = Math.round((mx - D.x0) / this.ppf()); if (!D.moved && df === 0) return; D.moved = true;
      const [lo, hi] = keyMoveRange(D.orig.values()), dt = clamp(tf(df), lo, hi);
      for (const [k, t0] of D.orig) k.t = dt ? Math.min(tf(fr(t0 + dt)), Math.max(P.duration, t0)) : t0;
      const at = [...D.orig.keys()].map((k: any) => k.t), a0 = fr(Math.min(...at)), b0 = fr(Math.max(...at));
      dragTip(e, `${a0 === b0 ? `Frame ${a0}` : `Frames ${a0} – ${b0}`}${dt !== tf(df) ? ' · end of the timeline' : ''}`);
      for (const L of P.layers) for (const n in L.props) if (L.props[n].k) sortKeys(L.props[n]);
      UI.live(); return;
    }
    if (D.type === 'life') {
      let df = Math.round((mx - D.x0) / this.ppf()); if (!D.moved && df === 0) return; D.moved = true;
      let blocked = false;
      if (D.part === 'body') { this.c.style.cursor = 'grabbing'; const asked = df; df = moveLives(D.snap, df); blocked = df !== asked; for (const L of P.layers) for (const n in L.props) if (L.props[n].k) sortKeys(L.props[n]); }
      else trimLives(D.snap, D.part, df);
      const a = fr(lifeIn(D.L)), b = fr(lifeOut(D.L));
      dragTip(e, `${D.part === 'body' ? `Moved ${df > 0 ? '+' : ''}${df} · ` : ''}frames ${a} – ${b} (${b - a})${!blocked ? '' : !df && a <= 0 && b >= frames() ? ' · fills the timeline: trim an end to move it' : ' · end of the timeline'}`);
      UI.live(); return;
    }
    if (D.type === 'marquee') {
      const r = { x: Math.min(D.x0, mx), y: Math.min(D.y0, my), w: Math.abs(mx - D.x0), h: Math.abs(my - D.y0) }; D.r = r;
      S.selKeys = new Set(D.base);
      this.rows.forEach((row, i) => {
        const y = RULER + i * ROW - this.scrollY + ROW / 2; if (y < r.y - 4 || y > r.y + r.h + 4) return;
        const ns = row.kind === 'prop' ? [row.n] : Object.keys(row.L.props);
        for (const n of ns) { const p = row.L.props[n]; if (p.k) for (const k of p.k) { const X = this.tx(k.t); if (X >= r.x && X <= r.x + r.w) S.selKeys.add(keyRef(row.L, n, k)); } }
      });
      this.draw(); return;
    }
  },
  up(e) {
    const D = this.drag; this.drag = null; if (!D) return;
    if (D.type === 'graph') { Graph.up(); return; }
    if (D.type === 'marker') { dragTip(null); if (D.moved) { P.markers.sort((a, b) => a.t - b.t); commit('Move marker'); } else setTime(D.mk.t); this.draw(); return; }
    if (D.type === 'keys') {
      dragTip(null);
      if (D.moved) {
        // resolve collisions: a moved key replaces an unmoved one at the same time
        for (const L of P.layers) for (const n in L.props) { const p = L.props[n]; if (!p.k) continue; const keep: any[] = []; for (const k of p.k) { const clash = keep.findIndex(o => Math.abs(o.t - k.t) < EPS()); if (clash < 0) keep.push(k); else if (D.orig.has(k)) keep[clash] = k; } p.k = keep; }
        commit('Move keyframes');
      } else if (!D.additive) { S.selKeys = new Set(D.clickRefs); }
      UI.live();
    }
    if (D.type === 'life') {
      dragTip(null);
      if (D.moved) { commit(D.part === 'body' ? 'Move layer in time' : 'Trim layer'); UI.live(); }
      else if (D.wasSel) selectLayer(D.L.id);
    }
    if (D.type === 'marquee') {
      if (!D.r || D.r.w < 3 && D.r.h < 3) { if (D.row) selectLayer(D.row.L.id); }
      EaseUI.refresh(); this.draw();
    }
  },
  dbl(e) { const [mx, my] = this.pos(e), mk = markerAt(mx, my, RULER); if (mk) { void renameMarker(mk); return; } if (Graph.on && my >= RULER) { Graph.dbl(e, mx, my); return; } const hit = this.keysAt(mx, my); if (hit) EaseUI.openPopover(e.clientX, e.clientY - 6); else if (my < RULER) { } },
  ctx(e) {
    const [mx, my] = this.pos(e);
    if (my < RULER) { e.preventDefault(); markerMenu(markerAt(mx, my, RULER), tf(Math.round(this.xToF(mx))), e); return; }
    if (Graph.on) { const g = Graph.hit(mx, my); if (g?.kind === 'key') { const ref = keyRef(g.l.L, g.l.n, g.l.keys[g.k]); if (!S.selKeys.has(ref)) { S.selKeys = new Set([ref]); this.draw(); } } Graph.menu(e); return; }
    const hit = this.keysAt(mx, my);
    if (hit) {
      const refs = hit.list.map(o => keyRef(o.L, o.n, o.k)); if (!refs.every(r => S.selKeys.has(r))) { S.selKeys = new Set(refs); this.draw(); }
      Menu.context([{ header: 'Easing' }, ...EaseUI.choices().filter(([k]) => k !== '-' && k !== 'custom').map(([k, label]) => ({ label, checked: () => EaseUI.name() === k, run: () => EaseUI.apply(k) })), { label: 'Curve editor…', run: () => EaseUI.openPopover(e.clientX, e.clientY) }, '-', 'anim.even', 'anim.spread', 'anim.stretch', '-', 'edit.copy', 'edit.paste', { label: 'Delete keyframes', key: 'Del', run: () => { deleteSelKeys(); commit('Delete keyframes'); UI.refreshAll(); } }], e);
    } else {
      e.preventDefault();
      if (my < RULER) setTime(tf(Math.round(this.xToF(mx))));
      const row = this.rowAt(my); if (row && !isSel(row.L.id)) selectLayer(row.L.id);
      const Ls = selLayers(), items: any[] = [{ header: `Frame ${fr(S.t)}` }];
      if (Ls.length) {
        const L = Ls[0], names = layerPropNames(L).filter(n => !PD[n].hidden && Ls.every(l => layerPropNames(l).includes(n)));
        items.push({ label: 'Add keyframe to', sub: names.map(n => ({ label: PD[n].label + (Ls.some(l => isAnimated(l, n)) ? '  ◆' : ''), checked: () => Ls.every(l => keyState(l, n)), run: () => { for (const l of Ls) { setKeyState(l, n, true); l.open = true; } commit('Keyframe'); UI.refreshAll(); } })) });
        items.push({ label: 'Keyframe all animated properties', run: () => { let k = 0; for (const l of Ls) for (const n of animatedProps(l)) { setKeyState(l, n, true); k++; } if (!k) return toast('Nothing animated yet — use “Add keyframe to”'); commit('Keyframes'); UI.refreshAll(); } });
        items.push({ label: 'Keyframe the transform', run: () => { for (const l of Ls) for (const n of TRANSFORM) setKeyState(l, n, true); for (const l of Ls) l.open = true; commit('Keyframes'); UI.refreshAll(); } });
      } else items.push({ label: 'Select a layer to add keyframes', enabled: () => false, run: () => { } });
      if (Ls.length) items.push('-', 'layer.startHere', 'layer.endHere', 'layer.trimIn', 'layer.trimOut', 'layer.fullLength');
      items.push('-', 'anim.even', 'anim.spread', 'anim.stretch', '-', 'edit.paste');
      Menu.context(items, e);
    }
  },
};
