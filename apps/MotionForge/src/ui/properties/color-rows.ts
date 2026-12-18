import { setValue } from '../../anim/keyframes';
import { css, hex2rgba, rgba2hex } from '@forge/motion/core/color';
import { commit } from '../../core/history';
import { evalProp } from '@forge/motion/core/model/motion';
import { PD } from '@forge/motion/core/model/schema';
import { h } from '@forge/motion/core/util';
import { S } from '../../state/app-state';
import { pickColor } from '../components/color-popup';
import { numInput } from '../components/number-input';
import { Menu } from '../components/menu';
import { icon } from '../icons';
import { linkMenu } from './section-links';
import { Props } from './panel';
import { UI } from '../ui';



/** Load-time wiring that touches other modules; called once from main.ts. */
export function setupColorRows() {
  Props.colorRow = function (Ls, name) {
    Ls = [].concat(Ls); const L = Ls[0], d = PD[name];
    const sw = h('div', { class: 'cswatch' }, h('i')), hex = h('input', { class: 'inp', style: 'width:72px' });
    const cur = () => evalProp(L, name, S.t).slice();
    const set = c => { for (const l of Ls) setValue(l, name, c.slice()); UI.live(); };
    sw.onclick = () => pickColor(cur(), c => set(c), () => commit(d.label));
    hex.onchange = () => { const s = hex.value.trim().replace('#', ''); if (/^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s)) { const c = hex2rgba(s), o = cur(); set([c[0], c[1], c[2], o[3]]); commit(d.label); } };
    hex.onkeydown = e => e.stopPropagation();
    const al = numInput({ value: Math.round(cur()[3] * 100), min: 0, max: 100, width: 44, dec: 0, live: a => { const c = cur(); c[3] = a / 100; set(c); }, onChange: a => { const c = cur(); c[3] = a / 100; set(c); commit(d.label); } });
    this.updaters.push(() => { const c = cur(); sw.firstChild.style.background = css(c); if (document.activeElement !== hex) hex.value = rgba2hex(c); if (!al.active) al.value = String(Math.round(c[3] * 100)); });
    const pl = h('div', { class: 'pl', title: d.label }, d.label); pl.oncontextmenu = e => Menu.context(linkMenu(Ls, name), e);
    const linked = Ls.some(l => l.links?.[name]); if (linked) pl.append(h('span', { class: 'modtag', title: 'Follows another property (see Links)', html: icon('link', 11) }));
    return h('div', { class: 'prow' + (linked ? ' linked' : '') }, this.kd(Ls, name), pl, h('div', { class: 'pv' }, sw, hex, al, h('span', { class: 'unit' }, '%')));
  };
  Props.anyRow = function (Ls, n, label) { return PD[n].type === 'color' ? this.colorRow(Ls, n) : this.row(Ls, n, label); };
}
