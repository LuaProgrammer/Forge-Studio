import { clamp } from '../../core/util';
import { Prefs, savePrefs } from '../../state/prefs';


/* drag a floating toolbar around by its label; remembers its position */
export function makeFloatDraggable(el, key) {
  const pos = Prefs[key]; if (pos) { el.style.left = pos[0] + 'px'; el.style.top = pos[1] + 'px'; el.style.transform = 'none'; }
  const grip = el.querySelector('.grip') || el.firstChild; grip.style.cursor = 'move';
  grip.addEventListener('pointerdown', e => {
    e.preventDefault(); grip.setPointerCapture(e.pointerId);
    const host = el.parentElement.getBoundingClientRect(), r = el.getBoundingClientRect(), ox = e.clientX - r.left, oy = e.clientY - r.top;
    const mv = ev => { const x = clamp(ev.clientX - host.left - ox, 0, host.width - r.width), y = clamp(ev.clientY - host.top - oy, 0, host.height - r.height); el.style.left = x + 'px'; el.style.top = y + 'px'; el.style.transform = 'none'; Prefs[key] = [x, y]; };
    const up = () => { grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); savePrefs(); };
    grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up);
  });
  grip.addEventListener('dblclick', () => { delete Prefs[key]; savePrefs(); el.style.left = '50%'; el.style.top = '10px'; el.style.transform = 'translateX(-50%)'; });
}
