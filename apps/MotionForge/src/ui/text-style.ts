// Bold, italic, underline and letter color, for the top bar and Properties. With letters selected (typing on the
// canvas, or in the Properties text box) they change those letters; otherwise the whole of every selected text.
import { setValue } from '../anim/keyframes';
import { hex2rgba } from '@forge/motion/core/color';
import { commit } from '../core/history';
import { evalProp } from '@forge/motion/core/model/motion';
import { setRuns, styleWhole, wholeHas } from '@forge/motion/core/text';
import { deep, h } from '@forge/motion/core/util';
import { S } from '../state/app-state';
import { TextEdit } from '../tools/text-edit';
import { charStyles, runsOrNone } from '@forge/drawing/geometry/richtext';
import { View } from '../view/viewport';
import { ColorPop, hex8, hex8rgba, hx8css, pickColor } from './components/color-popup';
import type { RichText } from '@forge/controls/richtext';
import { icon } from './icons';
import { UI } from './ui';

type Flag = 'bold' | 'italic' | 'under';

export const LetterStyle = {
  /** The text box in Properties, if one is showing: [layer id, box]. */
  panel: null as null | { id: string; rich: RichText },

  /** The box whose selected letters the buttons act on (null: the whole text). */
  box(Ls: any[]): RichText | null {
    if (Ls.length !== 1) return null;
    if (TextEdit.rich && TextEdit.lid === Ls[0].id) return TextEdit.rich;
    const p = this.panel;
    return p && p.id === Ls[0].id && p.rich.el.isConnected && p.rich.hasSelection() ? p.rich : null;
  },
  on(Ls: any[], k: Flag): boolean { const box = this.box(Ls); return box ? box.current(k) : Ls.every((l) => wholeHas(l, k)); },
  toggle(Ls: any[], k: Flag) {
    const box = this.box(Ls), was = this.panel, caret = was && document.activeElement === was.rich.el ? was.rich.range() : null;
    if (box) box.toggle(k);
    else {
      const on = !this.on(Ls, k);
      for (const l of Ls) styleWhole(l, k, on);
      commit(k === 'bold' ? 'Bold' : k === 'italic' ? 'Italic' : 'Underline');
    }
    TextEdit.position(); View.request(); UI.refreshProps(); UI.live();
    // Properties was built again: whoever was typing in its text box goes on where they were.
    const now = this.panel;
    if (caret && now && now !== was && now.id === was!.id && now.rich.el.isConnected) now.rich.restore(caret);
  },
  /** The color of the first selected letter, or of the text's fill. */
  color(Ls: any[]): number[] {
    const L = Ls[0], r = this.box(Ls)?.range();
    const own = r && r[1] > r[0] ? charStyles(String(L.text), L.runs)[r[0]]?.color : undefined;
    if (own && own.startsWith('#')) return hex8rgba(own);
    const fill = evalProp(L, 'fill', S.t);
    return fill?.color ? fill.color.slice() : hex2rgba('ffffff');
  },
  pick(Ls: any[]) {
    const box = this.box(Ls), range = box?.range(), some = !!range && range[1] > range[0];
    const init = this.color(Ls), before = Ls.map((l) => ({ runs: deep(l.runs ?? null), fill: deep(l.props.fill) }));
    let touched = false;
    const paint = (c: number[]) => {
      for (const l of Ls) {
        const cs = charStyles(String(l.text), l.runs);
        if (some) for (let i = range![0]; i < range![1]; i++) cs[i].color = hex8(c);
        else {
          for (const s of cs) delete s.color;
          const fill = deep(evalProp(l, 'fill', S.t));
          setValue(l, 'fill', { ...fill, type: 'solid', color: c.slice() });
        }
        setRuns(l, runsOrNone(cs));
      }
      box?.refresh(); View.request();
    };
    pickColor(init, (c: number[]) => {
      // The popup reports its starting color as it opens: nothing to change until it is another one.
      if (!touched && hex8(c) === hex8(init)) return;
      touched = true; paint(c); UI.live();
    }, (c: number[]) => {
      if (touched && hex8(c) === hex8(init)) Ls.forEach((l, i) => { setRuns(l, before[i].runs ?? undefined); l.props.fill = before[i].fill; });
      if (touched) commit('Letter color');
      box?.refresh(); box?.restore(); View.request(); UI.refreshProps();
    });
  },
  /** The four controls, built with `button` (the top bar's and the panel's buttons look different). */
  controls(Ls: any[], cls: string): { els: HTMLElement[]; sync: () => void } {
    const make = (html: string, title: string, run: () => void) => {
      const b = h('button', { class: cls, type: 'button', title, 'aria-label': title.split(/ \(|:/)[0], html }) as HTMLButtonElement;
      b.onpointerdown = (e) => e.preventDefault(); // the text box keeps its selection
      b.onclick = () => { run(); sync(); };
      return b;
    };
    const flags: [Flag, HTMLButtonElement][] = ([['bold', 'bold', 'Bold (Ctrl+B)'], ['italic', 'italic', 'Italic (Ctrl+I)'], ['under', 'underline', 'Underline (Ctrl+U)']] as const)
      .map(([k, ic, title]) => [k, make(icon(ic, 16), `${title}: the selected letters, or the whole text`, () => this.toggle(Ls, k))]);
    const chip = h('i', { class: 'letter-chip' });
    const color = make('', 'Letter color: the selected letters, or the whole text', () => this.pick(Ls));
    color.append(chip);
    const sync = () => {
      for (const [k, b] of flags) b.classList.toggle('on', this.on(Ls, k));
      if (!ColorPop.el) chip.style.background = hx8css(hex8(this.color(Ls)));
    };
    sync();
    return { els: [...flags.map(([, b]) => b), color], sync };
  },
};
