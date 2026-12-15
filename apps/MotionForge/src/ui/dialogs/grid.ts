import { $, h } from '../../core/util';
import { Prefs, savePrefs } from '../../state/prefs';
import { Dialog, frow } from '../components/dialog';
import { numInput } from '../components/number-input';
import { Pop, gridPopBody, onionPopBody, snapPopBody } from '../status-popups';
import { UI } from '../ui';
import { View } from '../../view/viewport';


export function openStatusPop(kind, anchor?: any) {
  anchor = anchor || $(`.chiparrow[data-pop="${kind}"]`); if (!anchor) return;
  const wasSame = Pop.el && Pop.kind === kind; if (wasSame) { Pop.close(); Pop.kind = null; return; }
  Pop.close(); Pop.kind = kind; Pop.open(anchor, kind === 'grid' ? gridPopBody : kind === 'snap' ? snapPopBody : onionPopBody);
}
export function gridDialog() {
  const g = numInput({ value: Prefs.gridSize, min: 1, max: 512, int: true, width: 60, dec: 0, live: v => { Prefs.gridSize = v; View.request(); }, onChange: v => { Prefs.gridSize = v; savePrefs(); View.request(); } });
  Dialog.open({ title: 'Grid', width: 340, body: h('div', null, frow('Grid size', g, h('span', { class: 'unit' }, 'px')), h('div', { class: 'unit' }, 'Roblox tip: 8 or 16 keeps edges on clean pixels.')), buttons: [{ label: 'Done', primary: true, action: () => { Prefs.grid = true; savePrefs(); UI.statusChips(); View.request(); } }] });
}
