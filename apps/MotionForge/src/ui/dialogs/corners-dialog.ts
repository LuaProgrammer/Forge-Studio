// VectorForge's Corners window (a double-click on a corner widget): the corner style and radius, previewed live.
import { commit } from '../../core/history';
import { CORNER_LABELS, CORNER_STYLES } from '@forge/motion/core/geometry/corners';
import { deep, h } from '@forge/motion/core/util';
import { cornerStyleOf, setCornerRadii, setCornerStyle, type Widget } from '../../view/corner-widgets';
import { View } from '../../view/viewport';
import { Dialog, frow } from '../components/dialog';
import { NumberBox } from '@forge/controls/numbox';
import { icon } from '../icons';
import { UI } from '../ui';

const STYLE_ICONS = ['cornerTL', 'cornerInvTL', 'cornerChamTL'];
let lastRadius = 8;

export function cornersDialog(L: any, targets: Widget[]) {
  if (!targets.length) return;
  // What Cancel puts back.
  const before = deep({ props: L.props, cornerStyle: L.cornerStyle ?? null, cornerStyles: L.cornerStyles ?? null });
  const restore = () => {
    L.props = deep(before.props);
    if (before.cornerStyle) L.cornerStyle = before.cornerStyle; else delete L.cornerStyle;
    if (before.cornerStyles) L.cornerStyles = deep(before.cornerStyles); else delete L.cornerStyles;
  };
  let radius = Math.round(targets[0].r * 100) / 100, style = cornerStyleOf(L, targets[0]);
  const show = () => { restore(); setCornerRadii(L, targets, targets.map((w) => Math.min(w.maxR, radius))); setCornerStyle(L, targets, style); UI.live(); View.request(); };
  const styles = h('div', { class: 'cd-styles' });
  const paint = () => styles.replaceChildren(...CORNER_STYLES.map((s, i) => h('button', { class: 'cb-act' + (s === style ? ' on' : ''), type: 'button', title: CORNER_LABELS[i], 'aria-label': CORNER_LABELS[i], html: icon(STYLE_ICONS[i], 16), onclick: () => { style = s; paint(); show(); } })));
  paint();
  const box = new NumberBox({ title: 'Radius', get: () => radius, set: (v) => { radius = Math.max(0, v); show(); }, min: 0, suffix: ' px', width: 130, presets: [0, 2, 4, 8, 12, 16, 24, 32, 48, 64], reset: () => lastRadius });
  Dialog.open({
    title: targets.length > 1 ? `Corners · ${targets.length}` : 'Corners', width: 300,
    body: h('div', { class: 'cd' }, frow('Corner', styles), frow('Radius', box.el)),
    buttons: [{ label: 'Cancel', value: false }, { label: 'OK', primary: true, value: true }],
    onClose: (ok) => {
      if (ok === true) { show(); lastRadius = radius; commit('Corners'); } else restore();
      UI.refreshAll(); View.request();
    },
  });
  setTimeout(() => box.focus(), 60);
}
