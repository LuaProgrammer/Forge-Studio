// File › New and the + tab: New Composition in a window.
import { BRAND } from '../../brand';
import { Dialog } from '../components/dialog';
import { createComposition, newView } from './new-view';

export function newDialog() {
  let close = () => {};
  const view = newView({ variant: 'dialog', done: createComposition, close: () => close() });
  view.el.setAttribute('aria-label', `${BRAND.name}: new composition`);
  close = () => dialog.close(null);
  const dialog = Dialog.open({ title: 'New Composition', width: 880, body: view.el, buttons: [] });
}
