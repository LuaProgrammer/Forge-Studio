import { $, h } from '@forge/motion/core/util';


export function dragTip(ev, text?: any) { let t = $('#dragtip'); if (!ev || !text) { if (t) t.remove(); return; } if (!t) { t = h('div', { id: 'dragtip' }); document.body.append(t); } t.textContent = text; t.style.left = ev.clientX + 14 + 'px'; t.style.top = ev.clientY + 12 + 'px'; }
