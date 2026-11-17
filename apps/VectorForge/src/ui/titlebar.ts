// The title bar merged into the menu bar (Illustrator / SurfacePaint): in VectorForge.exe the window has no frame, the
// empty part of the menu bar moves the window (double-click maximizes) and our own minimize / maximize / close sit at
// the right. As an installed PWA, Window Controls Overlay does the same with the system's buttons.
import { h, svgIcon } from './dom';
import { ICONS } from './icons';

interface NL {
  init(): void;
  window: { minimize(): Promise<void>; maximize(): Promise<void>; unmaximize(): Promise<void>; isMaximized(): Promise<boolean>; beginDrag(x?: number, y?: number): Promise<void>; setTitle(t: string): Promise<void> };
  app: { exit(code?: number): Promise<void> };
}

const glyph = (d: string) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 10 10'); s.setAttribute('width', '10'); s.setAttribute('height', '10'); s.innerHTML = d; return s; };

export function installTitleBar(row: HTMLElement, beforeClose: () => void) {
  const N = (window as unknown as { Neutralino?: NL }).Neutralino;
  if (N) {
    try { N.init(); } catch { return; }
    document.body.classList.add('frameless');
    const maxBtn = h('button', { class: 'wc-btn', title: 'Maximize' });
    const paintMax = async () => {
      const m = await N.window.isMaximized().catch(() => false);
      maxBtn.title = m ? 'Restore' : 'Maximize';
      maxBtn.replaceChildren(glyph(m ? '<path d="M2.5 3.5h4v4h-4z M3.5 3.5V2.5h4v4h-1" fill="none" stroke="currentColor"/>' : '<path d="M1.5 1.5h7v7h-7z" fill="none" stroke="currentColor"/>'));
    };
    const toggleMax = async () => { if (await N.window.isMaximized()) await N.window.unmaximize(); else await N.window.maximize(); void paintMax(); };
    maxBtn.onclick = () => void toggleMax();
    const min = h('button', { class: 'wc-btn', title: 'Minimize', onclick: () => void N.window.minimize() }, glyph('<path d="M1 5.5h8" stroke="currentColor"/>'));
    const close = h('button', { class: 'wc-btn close', title: 'Close', onclick: () => { beforeClose(); setTimeout(() => void N.app.exit(), 150); } }, svgIcon(ICONS.close, 10));
    row.append(h('div', { class: 'wc' }, min, maxBtn, close));
    void paintMax();
    window.addEventListener('resize', () => void paintMax());
    // The menu bar's empty space (not its menus or buttons) moves the window.
    row.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('button, input, select, .menubar-item, .menu, .ws-switch')) return;
      if (e.detail === 2) { void toggleMax(); return; }
      void N.window.beginDrag(e.screenX, e.screenY);
    });
    return;
  }
  const wco = (navigator as unknown as { windowControlsOverlay?: { visible: boolean; addEventListener(t: string, f: () => void): void } }).windowControlsOverlay;
  if (wco) {
    const set = () => document.body.classList.toggle('wco', wco.visible);
    set();
    wco.addEventListener('geometrychange', set);
  }
}
