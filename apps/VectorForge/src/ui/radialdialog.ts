// Extensions › Radial Menu… (it used to be a tool): build a Roblox radial menu (wedges) or a radial array of the
// selection, with a live result on the canvas. OK keeps it, Cancel takes it back.
import type { Editor } from '../core/editor';
import { createRadial, topLevelSelection } from '../core/commands';
import type { RadialParams, VNode } from '../core/model/types';
import { modal } from './dialogs';
import { h } from './dom';
import { evalMath } from './mathfield';

export function radialDialog(ed: Editor) {
  const s = ed.store;
  const array = topLevelSelection(s).length > 0;
  createRadial(s);
  const id = s.selection[0];
  const node = () => s.get(id) as Extract<VNode, { type: 'radial' }> | undefined;
  if (!node()) return;
  let kept = false;
  const set = (p: Partial<RadialParams>) => { const n = node(); if (!n) return; s.update(id, { params: { ...n.params, ...p } } as Partial<VNode>); };
  const num = (label: string, k: keyof RadialParams, min: number, max: number, unit = '') => {
    const v = node()!.params[k] as number;
    const r = h('input', { type: 'range', min: String(min), max: String(max), step: '1', value: String(v) });
    const n = h('input', { type: 'number', value: String(v), class: 'rd-num' });
    r.oninput = () => { n.value = r.value; set({ [k]: +r.value } as Partial<RadialParams>); };
    n.onchange = () => { const x = evalMath(n.value); if (x !== null) { r.value = String(x); set({ [k]: x } as Partial<RadialParams>); } };
    n.onkeydown = (e) => e.stopPropagation();
    return h('div', { class: 'prow' }, h('label', {}, label), h('div', { class: 'row' }, r, n, h('span', { class: 'pv' }, unit)));
  };
  const mode = h('select', {}, h('option', { value: 'wedge' }, 'Menu (wedges)'), h('option', { value: 'clone' }, 'Array (copies of the selection)'));
  mode.value = node()!.params.mode;
  mode.disabled = !array;
  const wedgeRows = h('div', { class: 'form' }, num('Inner radius', 'innerRadius', 0, 600, 'px'), num('Outer radius', 'outerRadius', 10, 1000, 'px'), num('Gap', 'gap', 0, 60, 'px'));
  const cloneRows = h('div', { class: 'form' }, num('Radius', 'radius', 0, 1200, 'px'));
  const auto = h('input', { type: 'checkbox' });
  auto.checked = node()!.params.autoRotate;
  auto.onchange = () => set({ autoRotate: auto.checked });
  const sync = () => { wedgeRows.hidden = node()!.params.mode !== 'wedge'; cloneRows.hidden = node()!.params.mode !== 'clone'; };
  mode.onchange = () => { set({ mode: mode.value as RadialParams['mode'] }); sync(); };
  sync();
  const ok = () => { kept = true; s.commit('Radial menu'); close(); };
  const close = modal('Radial Menu', h('div', { class: 'form radial-dlg' },
    h('div', { class: 'prow' }, h('label', {}, 'Make'), mode),
    num('Segments', 'count', 2, 24), num('Sweep', 'sweep', 10, 360, '°'), num('Start angle', 'startAngle', -180, 180, '°'),
    wedgeRows, cloneRows,
    h('label', { class: 'check' }, auto, h('span', {}, 'Turn copies to face outward')),
    h('p', { class: 'hint' }, 'Edit it later in Properties; Object to Path makes the wedges plain paths.'),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: ok }, 'OK'))),
    { onClose: () => { if (!kept) { s.revert(); s.undo(); } } });
}
