// Clean Up Path panel (Path › Clean Up Path…, also on the canvas's right-click menu): finds the nodes the selected
// paths don't need — stray nodes, stacked nodes, spikes, nodes on straight lines, slivers (core/geometry/cleanup.ts) —
// counts them per kind, marks each one red on the canvas, and takes them out with Apply (one undo step).
import type { Editor } from '../../core/editor';
import type { PathNode, VNode } from '@forge/drawing/model/types';
import { apply } from '@forge/drawing/math/matrix';
import { isContainer } from '@forge/drawing/model/types';
import { CLEANUP_DEFAULTS, CLEANUP_LABELS, cleanPathData, type CleanupKind, type CleanupOptions, type CleanupResult } from '../../core/geometry/cleanup';
import { topLevelSelection } from '@forge/drawing/commands';
import { h } from '../dom';
import { PREFS, setPrefs } from '../prefs';
import { Panel } from '../widgets';

const KINDS: CleanupKind[] = ['stray', 'duplicates', 'spikes', 'collinear', 'slivers'];
const TIPS: Record<CleanupKind, string> = {
  stray: 'Subpaths of a single node, or whose nodes all sit on one spot: they draw nothing and close nothing',
  duplicates: 'Two or more nodes in a row on the same spot (a segment with no length): merged into one, the curves on both sides kept',
  spikes: 'The path runs straight out to a point and straight back along the same line: a hair with no area',
  collinear: 'A node between two straight segments that carry on in the same direction',
  slivers: 'Closed subpaths enclosing less area than the threshold',
};
/** Kind colors for the canvas marks (the legend shows the same). */
export const CLEANUP_COLORS: Record<CleanupKind, string> = { stray: '#ff4f5e', duplicates: '#ff9f1c', spikes: '#e040fb', collinear: '#2ec4b6', slivers: '#ffd23f' };

export const cleanupOptions = (): CleanupOptions => ({ ...CLEANUP_DEFAULTS, ...(PREFS.cleanup ?? {}) });

/** Every path in the selection (inside groups and layers too). */
export function cleanupTargets(ed: Editor): string[] {
  const s = ed.store, out: string[] = [];
  const walk = (id: string) => {
    const n = s.get(id) as VNode | undefined;
    if (!n || s.isLocked(id)) return;
    if (n.type === 'path') out.push(id);
    else if (isContainer(n) && n.type !== 'boolean') n.children.forEach(walk);
  };
  topLevelSelection(s).forEach(walk);
  return out;
}

/** Clean every selected path with the saved options (no panel): one undo step. Returns how many nodes went. */
export function cleanUpSelection(ed: Editor, o: CleanupOptions = cleanupOptions()): number {
  const s = ed.store;
  let removed = 0;
  for (const id of cleanupTargets(ed)) {
    const n = s.get<PathNode>(id)!, r = cleanPathData(n.d, o);
    if (!r.changed) continue;
    removed += r.marks.length;
    if (!r.d.length) s.remove(id);
    else s.update<PathNode>(id, { d: r.d, shape: undefined, spiral: undefined } as Partial<PathNode>);
  }
  if (removed) { s.emit('structure'); s.commit('Clean up path'); }
  return removed;
}

export class CleanupPanel extends Panel {
  private preview: { ver: number; key: string; results: Map<string, CleanupResult> } | null = null;
  constructor(ed: Editor) {
    super(ed, 'cleanup');
    ed.overlays.add((ctx) => this.drawMarks(ctx));
    // Marks follow the document and the selection.
    ed.store.on('selection', () => ed.requestRender());
    this.rebuild();
  }
  /** Shown in a panel the user can see (the marks only show then). */
  private visible() { return this.el.isConnected && this.el.offsetParent !== null; }

  private results(): Map<string, CleanupResult> {
    const s = this.ed.store, o = cleanupOptions(), ids = cleanupTargets(this.ed);
    const key = `${ids.join()}|${JSON.stringify(o)}`;
    if (this.preview && this.preview.ver === s.version && this.preview.key === key) return this.preview.results;
    const results = new Map<string, CleanupResult>();
    for (const id of ids) results.set(id, cleanPathData(s.get<PathNode>(id)!.d, o));
    this.preview = { ver: s.version, key, results };
    return results;
  }
  private counts() {
    const c: Record<CleanupKind, number> = { stray: 0, duplicates: 0, spikes: 0, collinear: 0, slivers: 0 };
    let paths = 0;
    for (const r of this.results().values()) { if (r.changed) paths++; for (const k of KINDS) c[k] += r.counts[k]; }
    return { c, paths, total: KINDS.reduce((a, k) => a + c[k], 0) };
  }

  private set(p: Partial<CleanupOptions>) {
    const next = { ...cleanupOptions(), ...p };
    const diff: Partial<CleanupOptions> = {};
    for (const k of Object.keys(next) as (keyof CleanupOptions)[]) if (next[k] !== CLEANUP_DEFAULTS[k]) (diff as Record<string, unknown>)[k] = next[k];
    setPrefs({ cleanup: Object.keys(diff).length ? diff : undefined });
    this.schedule();
    this.ed.requestRender();
  }

  build() {
    const ids = cleanupTargets(this.ed), o = cleanupOptions();
    if (!ids.length) {
      this.el.append(h('div', { class: 'cu-empty' }, h('p', { class: 'hint' }, 'Select one or more paths (or groups holding them) to find the nodes they don’t need: stray and stacked nodes, spikes, nodes on straight lines and slivers.')));
      return;
    }
    const { c, paths, total } = this.counts();
    const rows = KINDS.map((k) => {
      const cb = h('input', { type: 'checkbox' }); cb.checked = o[k];
      cb.onchange = () => this.set({ [k]: cb.checked } as Partial<CleanupOptions>);
      return h('label', { class: `check cu-row${o[k] ? '' : ' off'}`, title: TIPS[k] }, cb, h('i', { class: 'cu-dot', style: { background: CLEANUP_COLORS[k] } }), h('span', { class: 'cu-name' }, CLEANUP_LABELS[k]), h('b', { class: 'cu-n' }, o[k] ? String(c[k]) : '–'));
    });
    const sum = total ? `${total} node${total === 1 ? '' : 's'} in ${paths} of ${ids.length} path${ids.length === 1 ? '' : 's'} can go` : `Nothing to clean in ${ids.length} path${ids.length === 1 ? '' : 's'}`;
    const apply = h('button', { class: 'btn primary', disabled: !total, title: 'Take the marked nodes out (one undo step)', onclick: () => { const n = cleanUpSelection(this.ed, cleanupOptions()); this.ed.status(n ? `Clean Up Path: ${n} node${n === 1 ? '' : 's'} removed` : 'Clean Up Path: nothing to remove'); this.schedule(); } }, 'Apply');
    this.sub('Clean Up Path',
      h('div', { class: 'cu-list' }, ...rows),
      this.row(
        this.num('Slivers under', () => cleanupOptions().sliverArea, (v, f) => { if (f) this.set({ sliverArea: Math.max(0, v) }); }, { min: 0, step: 0.5, suffix: 'px²', title: 'Closed subpaths enclosing less area than this are slivers', reset: CLEANUP_DEFAULTS.sliverArea }),
        this.num('Tolerance', () => cleanupOptions().tolerance, (v, f) => { if (f) this.set({ tolerance: Math.max(0.001, v) }); }, { min: 0.001, step: 0.01, decimals: 3, suffix: 'px', title: 'How close nodes must be to count as one spot, and how far off a line a node may sit', reset: CLEANUP_DEFAULTS.tolerance })),
      h('p', { class: `cu-sum${total ? ' has' : ''}` }, sum),
      h('div', { class: 'row end' }, this.btn('Defaults', () => { setPrefs({ cleanup: undefined }); this.schedule(); this.ed.requestRender(); }, 'small', 'Put every option back'), apply),
      this.hint('The marked nodes show on the canvas in their kind’s color while this panel is open.'));
  }

  override refresh() {
    super.refresh();
    // A finished edit (or undo) changes what can go: redraw the counts once it settles.
    const v = this.ed.store.version;
    if (this.preview && this.preview.ver !== v && cleanupTargets(this.ed).length) this.schedule();
  }

  private drawMarks(ctx: CanvasRenderingContext2D) {
    if (!this.visible()) return;
    const ed = this.ed, s = ed.store, k = ed.dpr, vp = ed.viewport;
    for (const [id, r] of this.results()) {
      if (!r.changed || !s.get(id)) continue;
      const m = s.worldMatrix(id);
      for (const mk of r.marks) {
        const q = vp.toScreen(apply(m, mk.at)), x = q.x * k, y = q.y * k, rad = 4.5 * k;
        ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2);
        ctx.fillStyle = CLEANUP_COLORS[mk.kind]; ctx.fill();
        ctx.lineWidth = 1.5 * k; ctx.strokeStyle = '#000000'; ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x - rad * 0.55, y - rad * 0.55); ctx.lineTo(x + rad * 0.55, y + rad * 0.55); ctx.moveTo(x + rad * 0.55, y - rad * 0.55); ctx.lineTo(x - rad * 0.55, y + rad * 0.55);
        ctx.strokeStyle = '#000000'; ctx.lineWidth = 1.2 * k; ctx.stroke();
      }
    }
  }
}
