import { fmtNum, h } from '@forge/motion/core/util';
import { numInput } from './number-input';
import { icon } from '../icons';


/* W [link] H pair with an aspect-ratio lock between them */
export function sizePair(o) {
  let ratio = o.w / Math.max(1e-6, o.h);
  const locked = () => o.getLock ? o.getLock() : false;
  const wi = numInput({ value: o.w, min: o.min ?? 1, max: o.max, int: o.int !== false, width: o.width || 52, dec: o.dec ?? 0, live: v => { if (locked()) hi.value = fmtNum(Math.max(o.min ?? 1, v / ratio), o.dec ?? 0); o.live && o.live(v, locked() ? parseFloat(hi.value) : null); }, onChange: v => { const hh = locked() ? Math.max(o.min ?? 1, Math.round(v / ratio * 100) / 100) : parseFloat(hi.value); if (locked()) hi.value = fmtNum(hh, o.dec ?? 0); o.onChange(v, o.int !== false ? Math.round(hh) : hh); } });
  const hi = numInput({ value: o.h, min: o.min ?? 1, max: o.max, int: o.int !== false, width: o.width || 52, dec: o.dec ?? 0, live: v => { if (locked()) wi.value = fmtNum(Math.max(o.min ?? 1, v * ratio), o.dec ?? 0); o.live && o.live(locked() ? parseFloat(wi.value) : null, v); }, onChange: v => { const w = locked() ? Math.max(o.min ?? 1, Math.round(v * ratio * 100) / 100) : parseFloat(wi.value); if (locked()) wi.value = fmtNum(w, o.dec ?? 0); o.onChange(o.int !== false ? Math.round(w) : w, v); } });
  const lk = h('div', { class: 'linkbtn' + (locked() ? ' on' : ''), title: 'Lock aspect ratio', html: icon('link', 13) });
  lk.onclick = () => { ratio = (parseFloat(wi.value) || 1) / Math.max(1e-6, parseFloat(hi.value) || 1); o.setLock(!locked()); lk.classList.toggle('on', locked()); };
  return [wi, lk, hi];
}
