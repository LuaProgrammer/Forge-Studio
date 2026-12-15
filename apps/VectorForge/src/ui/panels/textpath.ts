// Text on Path panel (Path › Text Along a Path): the settings of the selected text that runs along a path — the way
// the letters sit on it (Rainbow, Skew, 3D Ribbon, Stair Step, Gravity), the start and end brackets, alignment,
// baseline offset, flip and fit to the path — plus Remove from Path. With one text and one path selected it offers
// to put the text on the path.
import type { Editor } from '../../core/editor';
import type { TextNode, TextOnPath, VNode } from '@forge/drawing/model/types';
import { TEXT_PATH_EFFECTS, textPathLayout } from '@forge/drawing/geometry/textpath';
import { putOnPath, removeFromPath, textAndPath, textsOnPath } from '../../core/textonpath';
import { Dropdown } from '@forge/controls/dropdown';
import { h } from '../dom';
import { Panel } from '../widgets';

export class TextPathPanel extends Panel {
  constructor(ed: Editor) { super(ed, 'textpath'); this.rebuild(); }

  private patch(t: TextNode, p: Partial<TextOnPath>, final: boolean, label = 'Text on path') {
    const s = this.ed.store;
    s.update(t.id, { onPath: { ...t.onPath!, ...p } } as Partial<VNode>, true);
    s.emit('change');
    if (final) s.commit(label);
  }

  build() {
    const ed = this.ed, s = ed.store;
    const on = textsOnPath(s)[0];
    if (!on) {
      const can = !!textAndPath(s);
      this.el.append(
        this.hint('Select one text object and one path (or shape), then put the text on the path. The text follows the path from then on.'),
        this.row(h('button', { class: 'btn primary', disabled: !can, onclick: () => { putOnPath(s); this.schedule(); } }, 'Put Text on Path')));
      return;
    }
    const t = () => s.get<TextNode>(on.id)!, op = () => t().onPath!;
    const path = s.get(op().ref);
    const lay = textPathLayout(s, t());
    const effect = new Dropdown({ options: TEXT_PATH_EFFECTS.map(([value, label, note]) => ({ value, label, note })), value: op().effect, editable: false, title: 'How the letters sit on the path',
      onChange: (v) => this.patch(t(), { effect: v as TextOnPath['effect'] }, true, 'Text on path effect') });
    const alignBtn = (a: TextNode['align'], icon: 'alignL' | 'alignHC' | 'alignR', title: string) => this.iconBtn(icon, title, () => { s.update(on.id, { align: a } as Partial<VNode>); s.commit('Align text on path'); this.schedule(); }, t().align === a);
    this.sub('Text on Path',
      h('div', { class: 'row tp-path' }, h('span', { class: 'row-label' }, 'Path'), h('span', { class: 'tp-name', title: path?.name ?? '' }, path ? path.name : 'The path is gone'),
        this.btn('Select', () => { if (path) s.setSelection([path.id]); }, 'small', 'Select the path')),
      h('div', { class: 'row' }, h('span', { class: 'row-label' }, 'Effect'), effect.el),
      this.row(
        this.num('Start', () => op().start, (v, f) => this.patch(t(), { start: Math.max(0, Math.min(op().end, v)) }, f, 'Text start'), { min: 0, max: 100, suffix: '%', title: 'Start bracket: where the text begins (percent of the path)' }),
        this.num('End', () => op().end, (v, f) => this.patch(t(), { end: Math.max(op().start, Math.min(100, v)) }, f, 'Text end'), { min: 0, max: 100, suffix: '%', title: 'End bracket: where the text has to stop (percent of the path)', reset: 100 })),
      this.row(h('span', { class: 'row-label' }, 'Align'), alignBtn('start', 'alignL', 'Start at the start bracket'), alignBtn('middle', 'alignHC', 'Center between the brackets'), alignBtn('end', 'alignR', 'End at the end bracket')),
      this.row(this.num('Baseline', () => op().baseline, (v, f) => this.patch(t(), { baseline: v }, f, 'Baseline offset'), { step: 0.5, suffix: 'px', title: 'Lift the text off the path (minus: sink it)' })),
      this.check('Flip to the other side', () => op().flip, (v) => this.patch(t(), { flip: v }, true, 'Flip text on path'), 'The text runs the other way, on the other side of the path'),
      this.check('Fit to the path', () => op().fit, (v) => this.patch(t(), { fit: v }, true, 'Fit text to path'), 'Spread the letters so the text fills the space between the brackets'),
      lay?.overflow ? h('p', { class: 'hint tp-over' }, 'Some text doesn’t fit between the brackets: move them apart, or use a smaller font.') : null,
      this.row(this.btn('Remove from Path', () => { removeFromPath(s); this.schedule(); }, '', 'The text goes back to a straight line where it began')),
      this.hint('Drag the brackets on the canvas (Selection tool) to move where the text starts and ends.'));
  }
}
