// Help › About: a window with the app's logo, name, version and build, what it is, what it runs on (geometry engine,
// the exe or a browser), what it builds on, and its keyboard / start-page shortcuts. Everything that names or pictures
// the app comes from brand/ (brand.json and logo.svg), so a rebrand changes this window too.
import LOGO from '../../brand/logo.svg?raw';
import { BRAND } from '../brand';
import { h } from './dom';
import { modal } from './dialogs';
import { versionText } from './statusbar';
import { engine } from '../core/geometry/boolean';
import { native } from './titlebar';

export function aboutDialog(o: { shortcuts: () => void; start: () => void }) {
  const logo = h('div', { class: 'ab-logo' });
  logo.innerHTML = LOGO;
  const row = (k: string, v: string) => h('div', { class: 'ab-row' }, h('span', {}, k), h('b', {}, v));
  let close = () => {};
  const body = h('div', { class: 'about' },
    h('div', { class: 'ab-head' }, logo, h('div', {}, h('h2', {}, BRAND.name), h('p', { class: 'ab-tag' }, BRAND.tagline), h('p', { class: 'ab-ver' }, `Version ${versionText()}`))),
    h('p', { class: 'ab-desc' }, `${BRAND.name}: ${BRAND.description}`),
    h('div', { class: 'ab-rows' },
      row('Runs as', native() ? 'Desktop app (Windows)' : 'Browser app (works offline)'),
      row('Geometry engine', engine().name === 'wasm' ? 'Rust (WebAssembly)' : 'JavaScript'),
      row('Workspace', 'Illustrator-style panels, Inkscape controls')),
    h('p', { class: 'ab-credit' }, 'Built on ideas from Inkscape, Adobe Illustrator and VectorCraft. Uses polygon-clipping and three.js.'),
    h('div', { class: 'row end' },
      h('button', { class: 'btn', onclick: () => { close(); o.start(); } }, 'Start page'),
      h('button', { class: 'btn', onclick: () => { close(); o.shortcuts(); } }, 'Keyboard shortcuts'),
      h('button', { class: 'btn primary', onclick: () => close() }, 'Close')));
  close = modal(`About ${BRAND.name}`, body, { dock: false });
}
