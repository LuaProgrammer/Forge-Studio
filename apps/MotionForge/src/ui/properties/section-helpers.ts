import { commit } from '../../core/history';
import { MOD_DEFS } from '@forge/motion/core/model/motion';
import { PD, layerPropNames } from '@forge/motion/core/model/schema';
import { deep, h } from '@forge/motion/core/util';
import { dd } from '../components/dropdown-field';
import { numInput } from '../components/number-input';
import { icon } from '../icons';
import { Props } from './panel';
import { UI } from '../ui';
import { View } from '../../view/viewport';


/* ---- Motion helpers ---- */
export function addHelper(Ls, name, type) {
  for (const l of Ls) { l.mods = l.mods || {}; const arr = l.mods[name] = l.mods[name] || []; const m = Object.assign({ type }, deep(MOD_DEFS[type].defs)); if (type === 'wiggle' && (name === 'position')) m.amount = 8; if (type === 'wiggle' && name === 'scale') m.amount = 6; if (type === 'pulse' && name === 'scale') m.amount = 8; if (type === 'pulse' && name === 'opacity') m.amount = 30; arr.push(m); }
  commit('Add ' + MOD_DEFS[type].label); UI.refreshAll(); View.request();
}

/** Load-time wiring that touches other modules; called once from main.ts. */
export function setupHelpersSection() {
  Props.secHelpers = function (Ls) {
    const L = Ls[0], kids: any[] = [];
    const names = layerPropNames(L).filter(n => ['num', 'vec2'].includes(PD[n].type) && !PD[n].hidden && n !== 'repCount');
    let pickName = names.includes('rotation') ? 'rotation' : names[0];
    const pn = dd(names.map(n => [n, PD[n].label]), pickName, v => { pickName = v; }, { style: 'width:104px;height:22px;font-size:11px' });
    const ty = dd([['', '+ Add…'], ...Object.entries(MOD_DEFS).map(([k, d]) => [k, d.label])], '', v => { if (v) addHelper(Ls, pickName, v); }, { style: 'width:104px;height:22px;font-size:11px', title: 'Add a motion helper to the property on the left' });
    pn.onclick = ty.onclick = e => e.stopPropagation();
    if (Ls.length === 1) for (const [n, arr] of Object.entries<any>(L.mods || {})) arr.forEach((m, i) => {
      if (!PD[n]) return;
      const md = MOD_DEFS[m.type], num = (key, o: any = {}) => numInput(Object.assign({ value: m[key] ?? 0, width: 52, dec: 2, live: v => { m[key] = v; View.request(); UI.live(); }, onChange: v => { m[key] = v; commit(md.label); View.request(); } }, o));
      const eye = h('div', { class: 'ibtn', title: 'On / off', html: icon('eye', 13), style: m.off ? 'opacity:.35' : '' }); eye.onclick = () => { m.off = !m.off; commit(md.label); Props.build(); View.request(); };
      const x = h('div', { class: 'ibtn', title: 'Remove', html: icon('x', 11) }); x.onclick = () => { arr.splice(i, 1); if (!arr.length) delete L.mods[n]; commit('Remove ' + md.label); UI.refreshAll(); View.request(); };
      kids.push(h('div', { class: 'fxhead', title: md.tip }, h('span', { html: icon('wiggle', 12), style: 'color:var(--accent);display:flex' }), h('span', null, `${md.label} · ${PD[n].label}`), h('span', { style: 'flex:1' }), eye, x));
      const lab = l => h('span', { class: 'unit' }, l), row = (...k) => h('div', { class: 'modrow' }, ...k);
      const axis = PD[n].type === 'vec2' && m.type !== 'loop' && m.type !== 'steps' ? dd([['both', 'X + Y'], ['x', 'X only'], ['y', 'Y only']], m.axis || 'both', v => { m.axis = v; commit(md.label); View.request(); }, { style: 'width:80px' }) : null;
      if (m.type === 'wiggle') kids.push(row(lab('Speed'), num('freq', { unit: '/s', min: 0, title: 'Wiggles per second' }), lab('Amount'), num('amount'), axis), row(lab('Seed'), num('seed', { int: true, dec: 0, width: 40, title: 'Change for a different random pattern' }), h('button', { class: 'btn sm', onclick: () => { m.seed = Math.floor(Math.random() * 999); commit(md.label); Props.build(); View.request(); } }, 'Randomize')));
      if (m.type === 'pulse') kids.push(row(lab('Speed'), num('freq', { unit: '/s', min: 0 }), lab('Amount'), num('amount'), axis), row(lab('Phase'), num('phase', { unit: '°', dec: 0 })));
      if (m.type === 'spin') kids.push(row(lab('Per second'), num('rate'), axis, lab(n === 'rotation' ? '360 = 1 turn/s' : '')));
      if (m.type === 'loop') kids.push(row(lab('Mode'), dd([['cycle', 'Repeat (cycle)'], ['pingpong', 'Back and forth (ping-pong)']], m.mode || 'cycle', v => { m.mode = v; commit(md.label); View.request(); }, { style: 'width:170px' }), lab((L.props[n] && L.props[n].k || []).length < 2 ? 'needs 2+ keyframes' : '')));
      if (m.type === 'steps') kids.push(row(lab('Frames per second'), num('fps', { min: 1, max: 60, dec: 0 })));
    });
    else if (Ls.length > 1) kids.push(h('div', { class: 'unit', style: 'padding:2px 0 4px 40px' }, 'Adding a helper adds it to every selected layer. Select one layer to edit its helpers.'));
    if (!kids.length) kids.push(h('div', { class: 'unit', style: 'padding:2px 0 4px 40px;line-height:1.45' }, 'Wiggle, pulse, spin or loop any number — no keyframes needed. Pick a property, then a helper. You can also right-click a property name.'));
    return this.section('Motion helpers', 'helpers', kids, h('span', { class: 'act', style: 'display:flex;gap:4px' }, pn, ty));
  };
}
