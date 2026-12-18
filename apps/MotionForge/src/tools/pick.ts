import { commit } from '../core/history';
import { setParent } from '../core/layer-ops';
import { h } from '@forge/motion/core/util';
import { layerById } from '../state/app-state';
import { lastPointer } from '../ui/components/color-popup';
import { toast } from '../ui/components/toast';
import { UI } from '../ui/ui';


/* ================= pick (dropper) for Mask / Parent ================= */
export const Pick = {
  active: null, tip: null,
  start(mode, layers) {
    this.cancel(); this.active = { mode, ids: layers.map(l => l.id) };
    this.tip = h('div', { class: 'picktip' }, mode === 'mask' ? 'Click a layer to use as the mask' : 'Click the layer to follow (parent)', h('span', null, ' · on the canvas or the timeline · Esc cancels'));
    document.body.append(this.tip); document.body.classList.add('picking');
    this.mv = e => { this.tip.style.left = (e.clientX + 16) + 'px'; this.tip.style.top = (e.clientY + 18) + 'px'; }; addEventListener('pointermove', this.mv);
    this.kh = e => { if (e.key === 'Escape') { e.stopPropagation(); this.cancel(); } }; addEventListener('keydown', this.kh, true);
    this.mv({ clientX: lastPointer.x, clientY: lastPointer.y });
  },
  cancel() { if (!this.active) return; this.active = null; this.tip && this.tip.remove(); this.tip = null; document.body.classList.remove('picking'); removeEventListener('pointermove', this.mv); removeEventListener('keydown', this.kh, true); },
  choose(T) {
    const a = this.active; if (!a) return; this.cancel();
    const Ls = a.ids.map(layerById).filter(Boolean);
    if (Ls.some(l => l.id === T.id)) { toast("A layer can't use itself"); return; }
    if (a.mode === 'mask') { for (const L of Ls) L.matte = T.id; if (T.visible) { T.visible = false; toast(`“${T.name}” hidden — it now works as a mask`); } commit('Mask'); }
    else { let n = 0; for (const L of Ls) if (setParent(L, T.id)) n++; if (n) commit('Parent'); }
    UI.refreshAll();
  },
};
