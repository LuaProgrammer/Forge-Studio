// Help › About.
import { BRAND } from '../brand';
import { h } from '@forge/motion/core/util';
import { Dialog } from '../ui/components/dialog';
import { native } from '@forge/desktop';

export function aboutDialog() {
  Dialog.open({
    title: `About ${BRAND.name}`, width: 400,
    body: h('div', { style: 'line-height:1.6' },
      h('div', { style: 'font-weight:600;font-size:15px' }, `${BRAND.name} ${__APP_VERSION__}`),
      h('div', { class: 'unit' }, `Built ${new Date(__APP_BUILT__).toLocaleString()}`),
      h('p', null, `${BRAND.tagline}. Everything runs on this computer; nothing is uploaded.`),
      h('p', null, `Your open tabs are kept automatically on this ${native() ? 'computer' : 'browser'}; use File › Save to keep an animation as a file.`),
      h('p', { class: 'unit' }, 'Includes opentype.js (MIT) for text outlines, spellbook (MPL-2.0) and the en_US Hunspell dictionary for spelling, and i_overlay (MIT / Apache-2.0) for shape booleans.')),
  });
}
