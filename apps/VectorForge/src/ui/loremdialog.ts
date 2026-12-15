// Extensions › Text › Lorem Ipsum…: placeholder text into the selected text objects, a new text box, or the
// clipboard. Live: the canvas shows the text while the settings change; OK keeps it as one undo step.
import type { Editor } from '../core/editor';
import { topLevelSelection } from '@forge/drawing/commands';
import { createNode } from '@forge/drawing/model/factory';
import type { TextNode } from '@forge/drawing/model/types';
import { invert } from '@forge/drawing/math/matrix';
import { lorem, textStats, type LoremOptions } from '../core/lorem';
import { extDialog } from './userext';
import { toast } from './dom';

const PREF_KEY = 'vf.lorem';
type V = Record<string, unknown>;

function options(v: V): LoremOptions {
  const pair = (x: unknown, d: [number, number]): [number, number] => (Array.isArray(x) ? [Math.max(1, Number(x[0]) || d[0]), Math.max(1, Number(x[1]) || d[1])] : d);
  return {
    unit: v.unit as LoremOptions['unit'], count: Number(v.count) || 1, style: v.style as LoremOptions['style'],
    classicStart: !!v.start, seed: Number(v.seed) || 1, noPunctuation: !!v.noPunct, case: v.case as LoremOptions['case'],
    sentenceWords: pair(v.sentenceWords, [6, 14]), paragraphSentences: pair(v.paraSentences, [3, 6]),
  };
}

export function loremDialog(ed: Editor) {
  const s = ed.store;
  const texts = () => topLevelSelection(s).filter((id) => s.get(id)?.type === 'text');
  let saved: V = {};
  try { saved = JSON.parse(localStorage.getItem(PREF_KEY) ?? '{}') as V; } catch { /* first time */ }
  const pick = <T,>(k: string, d: T) => (saved[k] ?? d) as T;
  const target = texts().length ? 'selection' : 'box';
  const stats = (v: V) => { const t = textStats(lorem(options(v))); return `${t.words} words · ${t.chars} characters · ${t.sentences} sentences · ${t.paragraphs} paragraph${t.paragraphs === 1 ? '' : 's'}`; };
  extDialog(ed, {
    title: 'Lorem Ipsum',
    icon: 'lorem',
    live: true,
    okLabel: 'Insert',
    fields: [
      { type: 'segmented', key: 'unit', label: 'Generate', value: pick('unit', 'paragraphs'), options: [['words', 'Words'], ['sentences', 'Sentences'], ['paragraphs', 'Paragraphs']] },
      { type: 'row', fields: [
        { type: 'number', key: 'count', integer: true, label: 'Count', value: pick('count', 2), min: 1, max: 500, step: 1 },
        { type: 'select', key: 'style', label: 'Text', value: pick('style', 'classic'), options: [['classic', 'Classic (Lorem ipsum…)'], ['cicero', 'Cicero (the original passage)'], ['short', 'Short words'], ['long', 'Long words']] },
      ] },
      { type: 'check', key: 'start', label: 'Start with “Lorem ipsum dolor sit amet…”', value: pick('start', true), visible: (v) => v.style !== 'cicero' },
      { type: 'group', label: 'Shape of the text', collapsed: true, fields: [
        { type: 'pair', key: 'sentenceWords', integer: true, label: 'Words per sentence', labels: ['Min', 'Max'], value: pick('sentenceWords', [6, 14]), min: 1, max: 60, visible: (v) => v.unit !== 'words' },
        { type: 'pair', key: 'paraSentences', integer: true, label: 'Sentences per paragraph', labels: ['Min', 'Max'], value: pick('paraSentences', [3, 6]), min: 1, max: 30, visible: (v) => v.unit === 'paragraphs' },
        { type: 'select', key: 'case', label: 'Case', value: pick('case', 'sentence'), options: [['sentence', 'Sentence case'], ['title', 'Title Case'], ['lower', 'lowercase'], ['upper', 'UPPERCASE']] },
        { type: 'check', key: 'noPunct', label: 'No periods (for labels and titles)', value: pick('noPunct', false) },
      ] },
      { type: 'row', fields: [
        { type: 'number', key: 'seed', integer: true, label: 'Variation', value: pick('seed', 1), min: 1, max: 99999, step: 1, title: 'The same number always gives the same text' },
        { type: 'button', label: 'Shuffle', icon: 'randomize', onClick: (_v, f) => f.set('seed', 1 + Math.floor(Math.random() * 99999)) },
      ] },
      { type: 'separator' },
      { type: 'radio', key: 'target', label: 'Put it', value: target, options: [
        { value: 'selection', label: `Into the selected text (${texts().length})`, title: 'Replace the text of the selected text objects' },
        { value: 'box', label: 'A new text box in the middle of the view' },
        { value: 'clipboard', label: 'Copy to the clipboard only' },
      ] },
      { type: 'number', key: 'boxWidth', label: 'Box width', value: pick('boxWidth', 320), min: 10, suffix: 'px', visible: (v) => v.target === 'box' },
      { type: 'note', text: (v) => stats(v) },
    ],
    onChange: (v) => { try { const { target: _t, ...keep } = v; localStorage.setItem(PREF_KEY, JSON.stringify(keep)); } catch { /* private mode */ } },
    onOk: (v) => { if (v.target === 'clipboard') void navigator.clipboard?.writeText(lorem(options(v))).then(() => toast('Lorem ipsum copied to the clipboard')); },
    run(v) {
      const text = lorem(options(v));
      if (v.target === 'clipboard') return;
      if (v.target === 'selection') {
        const ids = texts();
        if (!ids.length) return;
        // Each selected text gets its own variation, so a column of them doesn't repeat.
        ids.forEach((id, i) => s.update(id, { text: i ? lorem({ ...options(v), seed: (Number(v.seed) || 1) + i * 7919 }) : text, runs: undefined } as Partial<TextNode>, true));
      } else {
        const parent = s.insertionParent();
        const node = createNode({ type: 'text', text, name: 'Lorem ipsum' });
        node.style = ed.newStyle();
        if (node.style.fill.type === 'none') node.style.fill = { type: 'solid', color: '#000000', alpha: 1 };
        node.style.stroke = { type: 'none' };
        node.boxWidth = Math.max(node.fontSize, Number(v.boxWidth) || 320);
        const vp = ed.viewport, c = vp.toWorld({ x: vp.width / 2, y: vp.height / 2 });
        const q = invert(parent ? s.worldMatrix(parent) : [1, 0, 0, 1, 0, 0]);
        const x = c.x - node.boxWidth / 2, y = c.y - node.fontSize * 2;
        node.transform = { ...node.transform, x: q[0] * x + q[2] * y + q[4], y: q[1] * x + q[3] * y + q[5] };
        s.insert(node, parent);
        s.setSelection([node.id]);
      }
      s.emit('structure'); s.emit('change');
    },
  });
}
