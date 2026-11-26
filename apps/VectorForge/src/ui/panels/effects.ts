// Path Effects panel (Inkscape, Ctrl+&): the selected path's live effects, top to bottom in the order they run.
// + adds one; each has an eye, up / down, delete and its settings. Apply bakes them (Object to Path).
import type { Editor } from '../../core/editor';
import type { VNode } from '../../core/model/types';
import { ADDABLE, defaultEffect, EFFECTS, type EffectKind, type PathEffect } from '../../core/geometry/effects';
import { bakeNode } from '../../core/commands';
import { uid } from '../../core/model/factory';
import { contextMenu } from '../ctxmenu';
import { h, svgIcon } from '../dom';
import { ICONS } from '../icons';
import { Panel } from '../widgets';

const CAN = new Set(['path', 'rect', 'ellipse', 'star', 'offset', 'boolean', 'text']);

export class EffectsPanel extends Panel {
  constructor(ed: Editor) { super(ed, 'effects'); this.rebuild(); }

  private node(): VNode | null {
    const s = this.ed.store;
    if (s.selection.length !== 1) return null;
    const n = s.get(s.selection[0]);
    return n && CAN.has(n.type) ? n : null;
  }
  private set(list: PathEffect[], label: string | false, extra: Partial<VNode> = {}) {
    const s = this.ed.store, n = this.node();
    if (!n) return;
    s.update(n.id, { effects: list.length ? list : undefined, ...extra } as Partial<VNode>);
    if (label) { s.commit(label); this.schedule(); }
  }

  /** Stroke effects turn the stroke into a fill (Inkscape does the same); removing the last one turns it back. */
  private add(kind: EffectKind) {
    const n = this.node()!;
    const e = defaultEffect(kind, uid('fx'), n.style.strokeWidth);
    let extra: Partial<VNode> = {};
    if ((kind === 'powerstroke' || kind === 'taper') && n.style.stroke.type !== 'none' && !(n.effects ?? []).some((x) => x.swapped)) {
      e.swapped = true;
      e.width = Math.max(6, n.style.strokeWidth * 3);
      extra = { style: { ...n.style, fill: n.style.stroke, stroke: { type: 'none' } } };
    }
    if (kind === 'pattern') e.source = this.candidates(n)[0]?.id;
    this.set([...(n.effects ?? []), e], `Add ${EFFECTS.find((x) => x[0] === kind)![1]}`, extra);
  }
  private remove(e: PathEffect) {
    const n = this.node()!;
    const extra: Partial<VNode> = e.swapped ? { style: { ...n.style, stroke: n.style.fill, fill: { type: 'none' } } } : {};
    this.set((n.effects ?? []).filter((x) => x !== e), 'Remove path effect', extra);
  }
  private candidates(n: VNode) {
    const s = this.ed.store;
    return Object.values(s.doc.nodes).filter((x) => x.id !== n.id && CAN.has(x.type) && x.parent !== null);
  }

  build() {
    const n = this.node();
    if (!n) { this.el.append(h('p', { class: 'hint fx-empty' }, 'Select one path or shape to add effects to it.')); return; }
    const list = n.effects ?? [];
    const upd = (e: PathEffect, p: Partial<PathEffect>, f: boolean) => { const cur = (this.node()?.effects ?? []).map((x) => (x.id === e.id ? { ...x, ...p } : x)); this.set(cur, f ? 'Path effect' : false); };
    const add = h('button', { class: 'btn small primary fx-add', title: 'Add a path effect' }, svgIcon(ICONS.plus, 11), 'Add effect');
    add.onclick = () => { const r = add.getBoundingClientRect(); contextMenu(r.left, r.bottom + 2, ADDABLE.map(([k, l]) => ({ label: l, icon: 'pathEffects' as const, run: () => this.add(k) }))); };
    const cards = list.map((e, i) => {
      const name = EFFECTS.find((x) => x[0] === e.kind)![1];
      const btn = (icon: keyof typeof ICONS, title: string, fn: () => void, off = false) => { const b = h('button', { class: 'icon-btn small', title, onclick: fn }, svgIcon(ICONS[icon], 12)); b.disabled = off; return b; };
      const move = (d: number) => { const l = [...list]; const [x] = l.splice(i, 1); l.splice(i + d, 0, x); this.set(l, 'Reorder path effects'); };
      const num = (label: string, k: keyof PathEffect, o: { min?: number; max?: number; step?: number; suffix?: string; k?: number } = {}) =>
        this.num(label, () => ((e[k] as number) ?? 0) * (o.k ?? 1), (v, f) => upd(e, { [k]: Math.max(o.min ?? -Infinity, Math.min(o.max ?? Infinity, v)) / (o.k ?? 1) } as Partial<PathEffect>, f), { min: o.min, max: o.max, step: o.step, suffix: o.suffix });
      const rows: (HTMLElement | null)[] = [];
      if (e.kind === 'powerstroke') rows.push(this.row(num('Width', 'width', { min: 0, suffix: 'px' }), num('Smooth', 'smooth', { min: 0, max: 100, k: 100, suffix: '%' })),
        this.row(num('Start', 'w0', { min: 0, max: 400, k: 100, suffix: '%' }), num('Middle', 'w1', { min: 0, max: 400, k: 100, suffix: '%' }), num('End', 'w2', { min: 0, max: 400, k: 100, suffix: '%' })));
      if (e.kind === 'taper') rows.push(this.row(num('Width', 'width', { min: 0, suffix: 'px' }), num('Smooth', 'smooth', { min: 0, max: 100, k: 100, suffix: '%' })),
        this.row(num('Start', 'start', { min: 0, max: 50, k: 100, suffix: '%' }), num('End', 'end', { min: 0, max: 50, k: 100, suffix: '%' })));
      if (e.kind === 'roughen') rows.push(this.row(num('Amount', 'amp', { min: 0, suffix: 'px' }), num('Detail', 'seg', { min: 1, suffix: 'px' }), num('Seed', 'seed', { min: 1, step: 1 })));
      if (e.kind === 'bend') rows.push(this.row(num('Amount', 'amount', { min: -100, max: 100, suffix: '%' }), this.check('Vertical', () => !!e.vertical, (v) => upd(e, { vertical: v }, true))));
      if (e.kind === 'envelope') rows.push(this.row(this.btn('Edit mesh', () => this.ed.setTool('envelope'), '', 'Reshape the mesh with the Envelope Warp tool')));
      if (e.kind === 'pattern') {
        const cands = this.candidates(n);
        rows.push(this.select('Pattern', [['', 'Pick an object…'], ...cands.map((c) => [c.id, c.name] as [string, string])], () => e.source ?? '', (v) => upd(e, { source: v || undefined }, true)),
          this.row(num('Height', 'scale', { min: 0.01, step: 0.1, k: 100, suffix: '%' }), num('Offset', 'normal', { suffix: 'px' })),
          this.row(this.check('Repeated', () => !!e.repeat, (v) => upd(e, { repeat: v }, true)), e.repeat ? num('Spacing', 'spacing', { suffix: 'px' }) : null as unknown as HTMLElement));
      }
      return h('div', { class: `fx-card${e.on ? '' : ' off'}` },
        h('div', { class: 'fx-head' },
          h('button', { class: 'icon-btn small', title: e.on ? 'Turn off' : 'Turn on', onclick: () => upd(e, { on: !e.on }, true) }, svgIcon(ICONS[e.on ? 'eye' : 'eyeOff'], 13)),
          h('i', { class: 'fx-badge', title: 'A path effect' }, 'fx'), h('b', {}, name), h('span', { style: { flex: '1' } }),
          btn('chevronDown', 'Move up', () => move(-1), i === 0), btn('chevronDown', 'Move down', () => move(1), i === list.length - 1), btn('trash', 'Remove', () => this.remove(e))),
        ...rows.filter((x): x is HTMLElement => !!x));
    });
    // The first "move" chevron points up.
    for (const c of cards) (c.querySelectorAll('.fx-head .icon-btn')[1] as HTMLElement | undefined)?.classList.add('fx-up');
    this.el.append(h('div', { class: 'row' }, add, list.length ? this.btn('Apply', () => { if (bakeNode(this.ed.store, n.id)) { this.ed.store.commit('Apply path effects'); this.schedule(); } }, '', 'Bake the effects into the outline (Object to Path)') : null as unknown as HTMLElement),
      ...(cards.length ? cards : [h('p', { class: 'hint' }, 'No effects yet. They stay live: the Node tool still edits the original path.')]));
  }
}
