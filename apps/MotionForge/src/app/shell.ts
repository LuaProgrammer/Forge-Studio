// The window's fixed parts and the panel elements, built once before anything fills them.
import { BRAND } from '../brand';
import { h } from '../core/util';
import { icon } from '../ui/icons';
import { StartPage } from '../ui/home/start-page';

export interface Shell { app: HTMLElement; panels: Record<'properties' | 'easing' | 'sheet' | 'framestrip' | 'timeline', HTMLElement>; main: HTMLElement; center: HTMLElement; toolbar: HTMLElement }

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
  const main = h('div', { class: 'main' }, toolbar, center);
  app.replaceChildren(
    h('div', { id: 'menubar' }, h('button', { class: 'mb-home', title: 'Home: new composition, open, recent files', html: icon('home', 14) }), h('div', { id: 'menus' }), h('div', { id: 'title' })),
    // Row 2: the active tool's settings (the control bar, as in VectorForge), then the Animate / Sheet switch.
    h('div', { id: 'options' },
      h('div', { id: 'cb' }),
      h('div', { class: 'modeseg', role: 'tablist', 'aria-label': 'Workspace' },
        h('button', { class: 'mtab on', 'data-mode': 'animate', role: 'tab', title: 'Animate (Tab)' }, 'Animate'),
        h('button', { class: 'mtab', 'data-mode': 'sheet', role: 'tab', title: 'Sprite sheet (Tab)' }, 'Sheet'))),
    main,
    h('div', { id: 'modal' }));
  document.documentElement.style.setProperty('--brand-a', BRAND.accentColor);
  document.documentElement.style.setProperty('--brand-b', BRAND.accentColor2);
  const panels = {
    properties: h('div', { class: 'pane on', id: 'pane-props' }),
    easing: h('div', { class: 'pane', id: 'pane-ease' }),
    sheet: h('div', { class: 'pane', id: 'sheetpanel' }),
    framestrip: h('div', { class: 'pane', id: 'framestrip' }),
    timeline: h('div', { id: 'timeline' },
      h('div', { id: 'tlbar' }),
      h('div', { id: 'tlbody' },
        h('div', { id: 'tlleft' }, h('div', { id: 'tlhead' }, 'Layers'), h('div', { id: 'tlrows' })),
        h('div', { id: 'tlright' }, h('canvas', { id: 'tlcanvas' })))),
  };
  return { app, panels, main, center, toolbar };
}
