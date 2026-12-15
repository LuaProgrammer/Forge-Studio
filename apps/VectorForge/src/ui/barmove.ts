// Moving the Tools panel and the control bar (SurfacePaint: "the more customization the better"): drag the grip. The
// Tools panel docks on the left or right window edge or floats; the control bar docks under the menu bar, above the
// status bar, or floats. Positions are part of the workspace.
import { h, svgIcon } from './dom';
import { ICONS } from './icons';

export type BarKind = 'tools' | 'control' | 'commands' | 'swatch' | 'strip';
export type BarPlace = 'left' | 'right' | 'top' | 'bottom' | 'float';

/** A drop spot worked out by the bar's owner: where it docks, which slot, and the box to highlight. */
export interface BarZone { at: BarPlace; slot?: number; hint?: { left: number; top: number; width: number; height: number } }

/** Wrap a bar with a grip; `drop` gets where it ended up. `zoneAt` replaces the edge zones (the Tools panel's slots). */
export function movableBar(kind: BarKind, bar: HTMLElement, drop: (at: BarPlace, pos: { x: number; y: number }, slot?: number) => void, zoneAt?: (x: number, y: number) => BarZone) {
  const tall = kind === 'tools' || kind === 'strip';
  const what = { tools: 'the Tools panel', strip: 'the panel strip', commands: 'the commands bar', control: 'the tool controls bar', swatch: 'the swatch bar' }[kind];
  const grip = h('div', { class: `bar-grip ${tall ? 'tools' : 'control'}`, title: tall ? `Drag to move ${what}: either window edge, beside a panel dock, or floating` : `Drag to move ${what}: above or below the canvas, in any order with the other bars, or floating` }, svgIcon(ICONS.grip, 10));
  const wrap = h('div', { class: `bar-wrap ${tall ? 'tools' : 'control'} ${kind}` }, grip, bar);
  grip.onpointerdown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const r = wrap.getBoundingClientRect(), ox = e.clientX - r.left, oy = e.clientY - r.top;
    let moved = false;
    const hint = h('div', { class: 'bar-drop-hint' });
    const zone = (x: number, y: number): BarPlace => {
      // Generous zones: anywhere in the outer fifth of the window (at least 120 px) docks the bar.
      const zx = Math.max(120, window.innerWidth * 0.2), zy = Math.max(110, window.innerHeight * 0.18);
      if (tall) return x < zx ? 'left' : x > window.innerWidth - zx ? 'right' : 'float';
      return y < zy ? 'top' : y > window.innerHeight - zy ? 'bottom' : 'float';
    };
    const mv = (ev: PointerEvent) => {
      if (!moved) { if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return; moved = true; document.body.append(hint); wrap.classList.add('dragging'); }
      wrap.classList.add('floating');
      wrap.style.left = `${ev.clientX - ox}px`; wrap.style.top = `${ev.clientY - oy}px`;
      if (zoneAt) {
        const z = zoneAt(ev.clientX, ev.clientY);
        hint.className = `bar-drop-hint slot${z.hint ? '' : ' float'}`;
        if (z.hint) Object.assign(hint.style, { left: `${z.hint.left}px`, top: `${z.hint.top}px`, width: `${z.hint.width}px`, height: `${z.hint.height}px` });
        return;
      }
      const z = zone(ev.clientX, ev.clientY);
      hint.className = `bar-drop-hint ${z}`;
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
      hint.remove(); wrap.classList.remove('dragging');
      if (!moved) return;
      const x = Math.max(0, Math.min(window.innerWidth - 60, ev.clientX - ox)), y = Math.max(0, Math.min(window.innerHeight - 30, ev.clientY - oy));
      const pos = { x: Math.round(x), y: Math.round(y) };
      if (zoneAt) { const z = zoneAt(ev.clientX, ev.clientY); drop(z.at, pos, z.slot); return; }
      drop(zone(ev.clientX, ev.clientY), pos);
    };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  };
  return wrap;
}

/** Put a wrapped bar where the layout says. */
export function placeBar(wrap: HTMLElement, at: BarPlace, pos?: { x: number; y: number }) {
  wrap.classList.toggle('floating', at === 'float');
  wrap.dataset.at = at;
  if (at === 'float' && pos) { wrap.style.left = `${Math.max(0, Math.min(window.innerWidth - 60, pos.x))}px`; wrap.style.top = `${Math.max(0, Math.min(window.innerHeight - 30, pos.y))}px`; }
  else { wrap.style.left = wrap.style.top = ''; }
}
