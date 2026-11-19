// Rearrangeable panel sections (Blender): every section header has a grip; drag it up or down to move the section.
// The order is kept per panel in Preferences (`sectionOrder`). Sections are the container's children with `data-sk`.
import { h, svgIcon } from './dom';
import { ICONS } from './icons';
import { PREFS, setPrefs } from './prefs';

const items = (box: HTMLElement) => [...box.children].filter((c): c is HTMLElement => c instanceof HTMLElement && !!c.dataset.sk);

/** Put the sections in the saved order; sections the list doesn't know keep their place. */
export function applyOrder(box: HTMLElement, key: string) {
  const order = PREFS.sectionOrder?.[key];
  if (!order?.length) return;
  const list = items(box);
  const rank = (el: HTMLElement) => { const i = order.indexOf(el.dataset.sk!); return i < 0 ? Infinity : i; };
  const known = list.filter((el) => rank(el) < Infinity);
  const sorted = [...known].sort((a, b) => rank(a) - rank(b));
  // Swap the known ones into the slots the known ones had (placeholders keep the slots).
  const marks = known.map((el) => { const m = document.createComment('sk'); el.replaceWith(m); return m; });
  marks.forEach((m, i) => m.replaceWith(sorted[i]));
}

function save(box: HTMLElement, key: string) {
  const now = items(box).map((el) => el.dataset.sk!);
  const old = PREFS.sectionOrder?.[key] ?? [];
  // Sections not shown right now keep their spot after the one they followed.
  const out = [...now];
  old.forEach((k, i) => {
    if (out.includes(k)) return;
    const prev = old.slice(0, i).reverse().find((p) => out.includes(p));
    out.splice(prev ? out.indexOf(prev) + 1 : 0, 0, k);
  });
  setPrefs({ sectionOrder: { ...(PREFS.sectionOrder ?? {}), [key]: out } });
}

/** A grip for a section's header. */
export function sectionGrip(sec: HTMLElement, key: string) {
  const g = h('span', { class: 'sec-grip', title: 'Drag to move this section' }, svgIcon(ICONS.grip, 10));
  g.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); });
  g.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const box = sec.parentElement;
    if (!box) return;
    const line = h('div', { class: 'sec-drop' });
    document.body.append(line);
    sec.classList.add('sec-moving');
    document.body.classList.add('sec-dragging');
    let before: HTMLElement | null = null, ok = false;
    const mv = (ev: PointerEvent) => {
      const list = items(box).filter((el) => el !== sec);
      before = list.find((el) => { const r = el.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; }) ?? null;
      const ref = before ?? list[list.length - 1];
      if (!ref) return;
      const r = ref.getBoundingClientRect(), b = box.getBoundingClientRect();
      Object.assign(line.style, { left: `${b.left}px`, width: `${b.width}px`, top: `${(before ? r.top : r.bottom) - 1}px` });
      ok = true;
    };
    const up = () => {
      window.removeEventListener('pointermove', mv, true);
      window.removeEventListener('pointerup', up, true);
      line.remove(); sec.classList.remove('sec-moving'); document.body.classList.remove('sec-dragging');
      if (!ok) return;
      if (before) box.insertBefore(sec, before);
      else { const list = items(box); const last = list[list.length - 1]; if (last && last !== sec) last.after(sec); }
      save(box, key);
    };
    window.addEventListener('pointermove', mv, true);
    window.addEventListener('pointerup', up, true);
  });
  return g;
}
