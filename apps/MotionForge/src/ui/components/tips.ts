import { h } from '@forge/motion/core/util';
import { Prefs } from '../../state/prefs';
import { icon } from '../icons';


/* ================= rich hover tips ================= */
/* tip = { t: title, k: shortcut, d: description, b: [bullets], u: 'use it for', ic: icon name }
   inline markup: **bold**  `key`  ((accent))  [[red]]  {{green}} */
export function richText(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<kbd>$1</kbd>')
    .replace(/\(\((.+?)\)\)/g, '<span class="ta">$1</span>').replace(/\[\[(.+?)\]\]/g, '<span class="tr">$1</span>').replace(/\{\{(.+?)\}\}/g, '<span class="tg">$1</span>');
}
export const Tip = {
  el: null, timer: 0, cur: null,
  attach(el, tip, side = 'right') {
    el.removeAttribute('title'); el._tip = tip; el._tipSide = side;
    el.addEventListener('pointerenter', () => { if (Prefs.richTips === false) { el.title = (typeof tip === 'function' ? tip() : tip).t || ''; return; } clearTimeout(this.timer); this.timer = setTimeout(() => this.show(el), this.el ? 60 : 480); });
    el.addEventListener('pointerleave', () => { clearTimeout(this.timer); this.timer = setTimeout(() => this.hide(), 80); });
    el.addEventListener('pointerdown', () => { clearTimeout(this.timer); this.hide(); });
    return el;
  },
  show(el) {
    if (!el.isConnected) return; this.hide(); const tip = typeof el._tip === 'function' ? el._tip() : el._tip; if (!tip) return;
    const card = this.el = h('div', { class: 'tipcard' });
    card.append(h('div', { class: 'tiphead' }, tip.ic ? h('span', { class: 'tipic', html: icon(tip.ic, 14) }) : null, h('b', { html: richText(tip.t) }), h('span', { style: 'flex:1' }), tip.k ? h('span', { class: 'tipkey', html: tip.k.split(' / ').map(k => `<kbd>${k}</kbd>`).join(' or ') }) : null));
    if (tip.d) card.append(h('div', { class: 'tipd', html: richText(tip.d) }));
    if (tip.b && tip.b.length) card.append(h('ul', { class: 'tipb' }, tip.b.map(x => h('li', { html: richText(x) }))));
    if (tip.u) card.append(h('div', { class: 'tipu', html: '<b>Use it for</b> ' + richText(tip.u) }));
    document.body.append(card);
    const r = el.getBoundingClientRect(), w = card.offsetWidth, hh = card.offsetHeight, side = el._tipSide;
    let x = side === 'right' ? r.right + 8 : r.left, y = side === 'right' ? r.top - 4 : side === 'up' ? r.top - hh - 8 : r.bottom + 8;
    x = Math.max(6, Math.min(x, innerWidth - w - 6)); y = Math.max(6, Math.min(y, innerHeight - hh - 6));
    card.style.left = x + 'px'; card.style.top = y + 'px';
  },
  hide() { if (this.el) { this.el.remove(); this.el = null; } },
};
