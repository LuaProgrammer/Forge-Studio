// A small dock inside a window (the SVG editor's panels), made of the main dock's parts: groups of tabbed panels
// (`.dgroup`, `.dhead`, `.dtab`, `.dbody`) in a left and a right column, and floating windows (`.dfloat`). A tab is
// dragged among another group's tabs (joins it there), onto the top or bottom of a group (a new group above / below),
// onto a column (added at its end) or anywhere else (floats there). The header's button floats a panel; a floating
// panel's button docks it back. Column widths drag at their inner edge. The layout is saved under `key`.
import { h } from '../util';
import { icon } from './icons';
import { DragCard, DropSlot, dragSession, placeAt, reach } from '@forge/controls/dragflow';

export interface MiniPanel { id: string; title: string; icon: string; el: HTMLElement }
type Grp = { tabs: string[]; active: string; size: number };
type Flt = { tabs: string[]; active: string; x: number; y: number; w: number; h: number };
export interface MiniLayout { left: { w: number; groups: Grp[] }; right: { w: number; groups: Grp[] }; floats: Flt[] }
type Side = 'left' | 'right';

export function createMiniDock(o: { left: HTMLElement; right: HTMLElement; floats: HTMLElement; panels: MiniPanel[]; key: string; def: () => MiniLayout; changed?: () => void }) {
  const P = new Map(o.panels.map((p) => [p.id, p]));
  let L: MiniLayout = o.def();
  try { const s = JSON.parse(localStorage.getItem(o.key) || 'null'); if (s?.left && s?.right) L = s; } catch { /* */ }
  // every panel exactly once (new panels go to the right column; unknown ones are dropped)
  const seen = new Set<string>(); const clean = (g: { tabs: string[]; active: string }) => { g.tabs = g.tabs.filter((t) => P.has(t) && !seen.has(t) && seen.add(t)); if (!g.tabs.includes(g.active)) g.active = g.tabs[0]; return g.tabs.length > 0; };
  L.left.groups = L.left.groups.filter(clean); L.right.groups = L.right.groups.filter(clean); L.floats = (L.floats || []).filter(clean);
  for (const p of o.panels) if (!seen.has(p.id)) L.right.groups.push({ tabs: [p.id], active: p.id, size: 1 });
  const save = () => { try { localStorage.setItem(o.key, JSON.stringify(L)); } catch { /* */ } };

  function detach(id: string) {
    for (const s of ['left', 'right'] as Side[]) { for (const g of L[s].groups) { g.tabs = g.tabs.filter((t) => t !== id); if (g.active === id) g.active = g.tabs[0]; } L[s].groups = L[s].groups.filter((g) => g.tabs.length); }
    for (const f of L.floats) { f.tabs = f.tabs.filter((t) => t !== id); if (f.active === id) f.active = f.tabs[0]; } L.floats = L.floats.filter((f) => f.tabs.length);
  }
  const tab = (id: string, g: { tabs: string[]; active: string }) => {
    const p = P.get(id)!; const t = h('div.dtab' + (g.active === id ? '.on' : ''), { role: 'tab', 'aria-selected': String(g.active === id), title: 'Drag to move this panel (onto other tabs, a column, or out to float)' },
      h('span.mdk-ic', { html: icon(p.icon, 12) }), h('span.dtab-t', { text: p.title }));
    t.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); dragTab(e, id, () => { g.active = id; render(); }); });
    return t;
  };
  function groupEl(g: Grp, side: Side, gi: number) {
    const el = h('div.dgroup.mdk-g', { style: { flex: `${g.size} 1 0` }, 'data-side': side, 'data-gi': gi });
    const head = h('div.dhead', {}, ...g.tabs.map((id) => tab(id, g)), h('div.grow'),
      h('button.dh-btn', { type: 'button', title: 'Float this panel', html: icon('float', 12), onclick: () => { const r = el.getBoundingClientRect(); const id = g.active; detach(id); L.floats.push({ tabs: [id], active: id, x: r.left - 40, y: r.top + 20, w: Math.max(240, r.width), h: Math.max(200, r.height) }); render(); } }));
    const body = h('div.dbody.mdk-b'); const p = P.get(g.active); if (p) body.append(p.el);
    el.append(head, body); return el;
  }
  function colEl(side: Side) {
    const box = o[side]; box.replaceChildren(); const c = L[side];
    const tot = c.groups.reduce((t, g) => t + (g.size > 0 ? g.size : 1), 0) || 1; c.groups.forEach((g) => (g.size = (g.size > 0 ? g.size : 1) / tot));
    box.hidden = !c.groups.length; box.style.width = c.w + 'px';
    c.groups.forEach((g, gi) => {
      if (gi) { // a bar between groups: drag to share the height
        const sp = h('div.dsplit.h'); sp.addEventListener('pointerdown', (e) => { e.preventDefault(); const a = c.groups[gi - 1], b = g; const y0 = e.clientY, sa = a.size, sb = b.size; const H = box.getBoundingClientRect().height || 1;
          const mv = (ev: PointerEvent) => { const d = (ev.clientY - y0) / H; a.size = Math.max(0.06, sa + d); b.size = Math.max(0.06, sb - d); const ks = box.querySelectorAll(':scope > .dgroup'); (ks[gi - 1] as HTMLElement).style.flex = `${a.size} 1 0`; (ks[gi] as HTMLElement).style.flex = `${b.size} 1 0`; };
          const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); save(); }; window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); });
        box.append(sp);
      }
      box.append(groupEl(g, side, gi));
    });
  }
  function render() {
    colEl('left'); colEl('right');
    o.floats.replaceChildren(...L.floats.map((f, fi) => {
      const head = h('div.dhead.fhead', {}, ...f.tabs.map((id) => tab(id, f)), h('div.grow'),
        h('button.dh-btn', { type: 'button', title: 'Dock it on the right', html: icon('split', 12), onclick: () => { const ids = [...f.tabs]; ids.forEach(detach); L.right.groups.push({ tabs: ids, active: f.active, size: 0.5 }); render(); } }));
      const body = h('div.dbody.mdk-b'); const p = P.get(f.active); if (p) body.append(p.el);
      const w = h('div.dfloat.mdk-f', { style: { left: f.x + 'px', top: f.y + 'px', width: f.w + 'px', height: f.h + 'px' }, 'data-fi': fi }, head, body);
      // move by the empty part of the header; the size is saved after a resize
      head.addEventListener('pointerdown', (e) => { if ((e.target as HTMLElement).closest('.dtab, button')) return; e.preventDefault(); const x0 = e.clientX - f.x, y0 = e.clientY - f.y;
        const mv = (ev: PointerEvent) => { f.x = Math.max(0, Math.min(innerWidth - 60, ev.clientX - x0)); f.y = Math.max(0, Math.min(innerHeight - 30, ev.clientY - y0)); w.style.left = f.x + 'px'; w.style.top = f.y + 'px'; };
        const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); save(); }; window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); });
      new ResizeObserver(() => { const r = w.getBoundingClientRect(); if (r.width > 10) { f.w = Math.round(r.width); f.h = Math.round(r.height); save(); } }).observe(w);
      return w;
    }));
    save(); o.changed?.();
  }
  // column widths: a bar on each column's inner edge
  for (const side of ['left', 'right'] as Side[]) {
    const bar = h('div.mdk-edge.mdk-' + side, { title: 'Drag to resize' }); o[side].after(bar); if (side === 'right') o[side].before(bar);
    bar.addEventListener('pointerdown', (e) => { e.preventDefault(); const x0 = e.clientX, w0 = L[side].w;
      const mv = (ev: PointerEvent) => { L[side].w = Math.max(180, Math.min(560, w0 + (side === 'left' ? 1 : -1) * (ev.clientX - x0))); o[side].style.width = L[side].w + 'px'; o.changed?.(); };
      const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); save(); }; window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); });
  }
  // dragging a tab: the tabs of a strip, or the panels of a column, make room where it would go
  function dragTab(e: PointerEvent, id: string, click: () => void) {
    const src = e.currentTarget as HTMLElement; const tabs = new DropSlot('tab'), room = new DropSlot('panel', 'height');
    let card: DragCard | null = null; let target: any = null; let lit: HTMLElement | null = null; let w = 80;
    const alone = (g?: { tabs: string[] }) => !!g && g.tabs.length === 1 && g.tabs[0] === id;
    const where = (x: number, y: number) => {
      for (const g of [...o.floats.querySelectorAll('.dfloat'), ...o.left.querySelectorAll('.dgroup'), ...o.right.querySelectorAll('.dgroup')] as HTMLElement[]) {
        const r = g.getBoundingClientRect(); if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
        const head = g.querySelector<HTMLElement>('.dhead')!; const fl = g.classList.contains('dfloat'); const side = g.dataset.side as Side, gi = +(g.dataset.gi ?? 0);
        const grp = fl ? L.floats[+g.dataset.fi!] : L[side].groups[gi]; if (alone(grp)) return null;
        const f = (y - r.top) / r.height; const inHead = y <= head.getBoundingClientRect().bottom;
        if (inHead || fl || (f >= reach(0.2, 0.4) && f <= 1 - reach(0.2, 0.4))) {
          const list = [...head.querySelectorAll<HTMLElement>(':scope > .dtab:not(.drag-away)')]; const k = inHead ? placeAt(list, x, 0, 'x') : list.length;
          let ref: Element | null = list[k] ?? head.querySelector(':scope > .grow'); if (ref === tabs.el) ref = ref.nextElementSibling;
          return { kind: 'tabs', fi: fl ? +g.dataset.fi! : null, side, gi, at: k, box: head, ref, light: inHead ? null : g };
        }
        return split(side, f < 0.5 ? gi : gi + 1);
      }
      for (const side of ['left', 'right'] as Side[]) { const c = o[side]; if (c.hidden) continue; const r = c.getBoundingClientRect(); if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return split(side, placeAt([...c.querySelectorAll<HTMLElement>(':scope > .dgroup')], x, y, 'y')); }
      // an empty column: its edge of the window
      const win = o.left.parentElement!.getBoundingClientRect();
      if (L.left.groups.length === 0 && x < win.left + reach(30, 130)) return { kind: 'split', side: 'left', gi: 0 };
      if (L.right.groups.length === 0 && x > win.right - reach(30, 130)) return { kind: 'split', side: 'right', gi: 0 };
      return { kind: 'float', x: x - 60, y: y - 12 };
    };
    const split = (side: Side, gi: number) => { const own = L[side].groups.findIndex(alone); if (own >= 0 && (gi === own || gi === own + 1)) return null; return { kind: 'split', side, gi, box: o[side], ref: o[side].querySelectorAll(':scope > .dgroup')[gi] ?? null }; };
    const light = (el: HTMLElement | null) => { if (el === lit) return; lit?.classList.remove('drop-in'); el?.classList.add('drop-in'); lit = el; };
    const tidy = () => { light(null); src.closest('.dgroup, .dfloat')?.classList.remove('dsrc'); };
    dragSession(e, {
      threshold: 6, click: () => click(),
      start: (ev) => {
        card = new DragCard({ title: P.get(id)!.title, icon: h('span', { html: icon(P.get(id)!.icon, 16) }) }, ev.clientX, ev.clientY); w = src.offsetWidth;
        const own = [...L.left.groups, ...L.right.groups, ...L.floats].find((g) => g.tabs.includes(id));
        if (alone(own)) src.closest('.dgroup, .dfloat')?.classList.add('dsrc'); else tabs.take([src], { width: w });
      },
      move: (x, y) => {
        card!.move(x, y);
        if (!target || !(tabs.has(x, y) || room.has(x, y))) target = where(x, y);
        const t = target; if (t?.kind !== 'tabs') tabs.close(); if (t?.kind !== 'split' || !t.box) room.close();
        if (t?.kind === 'tabs') tabs.put(t.box, t.ref, { width: w }); else if (t?.box) room.put(t.box, t.ref, { height: Math.round(Math.max(56, Math.min(160, t.box.clientHeight * 0.28))) });
        light(t?.light ?? null);
        card!.say(!t ? 'Stays here' : t.kind === 'float' ? 'Float here' : t.kind === 'split' ? 'Dock ' + t.side : 'Move here');
      },
      cancel: () => { tidy(); card!.remove(); tabs.cancel(); room.cancel(); },
      drop: () => {
        tidy(); card!.remove(target?.kind === 'tabs' ? tabs.el : target?.box ? room.el : null);
        const t = target; if (!t) { tabs.cancel(); room.cancel(); return; }
        tabs.end(); room.end();
        // the target's group, found again after the panel leaves (indexes may shift)
        const tg = t.kind === 'tabs' ? (t.fi != null ? L.floats[t.fi] : L[t.side as Side].groups[t.gi]) : null;
        const beforeGrp = t.kind === 'split' && t.gi < L[t.side as Side]?.groups.length ? L[t.side as Side].groups[t.gi] : null;
        detach(id);
        if (t.kind === 'tabs' && tg) { tg.tabs.splice(t.at, 0, id); tg.active = id; if (!L.floats.includes(tg as Flt) && !L.left.groups.includes(tg as Grp) && !L.right.groups.includes(tg as Grp)) L.right.groups.push({ tabs: [id], active: id, size: 0.5 }); }
        else if (t.kind === 'split') { const gs = L[t.side as Side].groups; const at = beforeGrp ? gs.indexOf(beforeGrp) : gs.length; gs.splice(at < 0 ? gs.length : at, 0, { tabs: [id], active: id, size: 1 / Math.max(1, gs.length) }); }
        else L.floats.push({ tabs: [id], active: id, x: t.x, y: t.y, w: 280, h: 300 });
        render();
      },
    });
  }
  render();
  /** Bring a panel's tab to the front (floats and docked groups alike). */
  function show(id: string) { for (const g of [...L.left.groups, ...L.right.groups, ...L.floats]) if (g.tabs.includes(id)) { if (g.active !== id) { g.active = id; render(); } return; } L.right.groups.push({ tabs: [id], active: id, size: 0.4 }); render(); }
  return { render, show, reset: () => { L = o.def(); render(); }, layout: () => L };
}
