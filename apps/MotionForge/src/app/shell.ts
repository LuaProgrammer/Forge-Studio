// The window's fixed parts and the panel elements, built once before anything fills them.
import { BRAND } from '../brand';
import { h } from '@forge/motion/core/util';
import { icon } from '../ui/icons';
import { StartPage } from '../ui/home/start-page';

export interface Shell { app: HTMLElement; panels: Record<'properties' | 'easing' | 'library' | 'sheet' | 'timeline', HTMLElement>; main: HTMLElement; center: HTMLElement; toolbar: HTMLElement; options: HTMLElement; barsTop: HTMLElement; barsBottom: HTMLElement }

export function buildShell(): Shell {
  const app = document.getElementById('app') as HTMLElement;
  const toolbar = h('div', { id: 'toolbar' });
  const center = h('div', { class: 'center' },
    h('div', { id: 'tabs' },
      h('div', { id: 'doctabs' }),
      h('div', { class: 'hint', id: 'tabhint' })),
    h('div', { id: 'viewport' }, h('canvas', { id: 'view' }), h('canvas', { id: 'sheetview' }), h('div', { id: 'dropzone' }, 'Drop images, SVGs or a project file')),
    h('div', { id: 'status' },
      h('span', { id: 'st-zoom', 'data-sb': 'zoom' }, h('input', { class: 'inp', id: 'zoomin', title: 'Zoom' })),
      h('span', { id: 'st-doc', 'data-sb': 'doc' }), h('span', { id: 'st-pos', 'data-sb': 'pos' }), h('span', { id: 'st-msg', 'data-sb': 'hint' })));
  center.append(StartPage.el);
  const main = h('div', { class: 'main' }, center), barsTop = h('div', { class: 'bar-dock top' }), barsBottom = h('div', { class: 'bar-dock bottom' });
  // The active tool's settings (the control bar, as in VectorForge), then the Animate / Sheet switch. Row 2, unless it is moved.
  const options = h('div', { id: 'options' },
    h('div', { id: 'cb' }),
    h('div', { class: 'modeseg', role: 'tablist', 'aria-label': 'Workspace' },
      h('button', { class: 'mtab on', 'data-mode': 'animate', role: 'tab', title: 'Animation editor: move things over time (Tab switches)', 'aria-label': 'Animation editor', html: icon('modeAnimate', 22) }),
      h('button', { class: 'mtab', 'data-mode': 'sheet', role: 'tab', title: 'Sprite sheet editor: every frame laid out on one picture (Tab switches)', 'aria-label': 'Sprite sheet editor', html: icon('modeSheet', 22) })));
  barsTop.append(options); main.prepend(toolbar);
  app.replaceChildren(
    h('div', { id: 'menubar' }, h('button', { class: 'mb-home', title: 'Home: new composition, open, recent files', html: icon('home', 14) }), h('div', { id: 'menus' }), h('div', { id: 'title' })),
    barsTop,
    main,
    barsBottom,
    h('div', { id: 'modal' }));
  document.documentElement.style.setProperty('--brand-a', BRAND.accentColor);
  document.documentElement.style.setProperty('--brand-b', BRAND.accentColor2);
  const panels = {
    properties: h('div', { class: 'pane on', id: 'pane-props' }),
    easing: h('div', { class: 'pane', id: 'pane-ease' }),
    library: h('div', { class: 'pane', id: 'pane-library' }),
    sheet: h('div', { class: 'pane', id: 'sheetpanel' }),
    timeline: h('div', { id: 'timeline' },
      h('div', { id: 'tlbar' }),
      h('div', { id: 'tlbody' },
        h('div', { id: 'tlleft' }, h('div', { id: 'tlhead' }, 'Layers'), h('div', { id: 'tlrows' })),
        h('div', { id: 'tlright' }, h('canvas', { id: 'tlcanvas' })))),
  };
  return { app, panels, main, center, toolbar, options, barsTop, barsBottom };
}
