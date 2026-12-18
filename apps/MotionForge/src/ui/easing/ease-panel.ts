import { forSelKeys } from '../../anim/keyframes';
import { FLOW_NAME, EASES, EASE_NAMES, cloneEase, easeName } from '@forge/motion/core/easing';
import { flowSelected } from '../../anim/flow';
import { toast } from '../components/toast';
import { commit } from '../../core/history';
import { $, clamp, h } from '@forge/motion/core/util';
import { S } from '../../state/app-state';
import { CurveEditor } from './curve-editor';
import { icon } from '../icons';
import { UI } from '../ui';


/* ease target: the keyframe whose outgoing segment we shape */
export function easeTargets() {
  const out: any[] = [];
  forSelKeys((L, n, k, p) => { const i = p.k.indexOf(k); let tk = k; if (i === p.k.length - 1 && i > 0) tk = p.k[i - 1]; if (!out.includes(tk) && p.k.length > 1) out.push(tk); });
  return out;
}
export const EaseUI = {
  dock: null, pop: null,
  get() { const t = easeTargets(); return t.length ? t[0].e : null; },
  set(e, final) { forSelKeys((_L, _n, k) => { delete k.flow; }); for (const k of easeTargets()) k.e = cloneEase(e); UI.live(); if (final) commit('Easing'); },
  /** The easing of the first selected keyframe, as a name the dropdown lists ('' when no keyframe is selected). */
  name() { let first: any = null; forSelKeys((_L, _n, k) => { first ??= k; }); if (!first) return ''; return first.flow ? 'flow' : easeName(this.get() ?? first.e); },
  /** The dropdown's choices: every easing, and flowing through. */
  choices() { return [...Object.keys(EASES).map((k) => [k, EASE_NAMES[k]]), ['-'], ['flow', FLOW_NAME], ['custom', 'Custom curve']]; },
  /** Give the selected keyframes an easing by its name. */
  apply(id: string) {
    if (!S.selKeys.size) { toast('Select keyframes first'); return; }
    if (id === 'custom') { this.refresh(); return; }
    if (id !== 'flow') { this.set(cloneEase(EASES[id]), true); this.refresh(); return; }
    if (!flowSelected(true)) toast('Flowing through needs a keyframe before and after the selected one'); else { UI.live(); commit('Flow through keyframes'); }
    this.refresh();
  },
  info() { const n = S.selKeys.size, t = easeTargets().length; if (!n) return 'Select keyframes in the timeline to shape their motion.'; if (!t) return 'Add a second keyframe — easing shapes the motion between two keyframes.'; return `${n} keyframe${n > 1 ? 's' : ''} selected. The curve shapes the motion from each keyframe to the next. Drag past the box for overshoot; Shift-drag keeps a handle flat.`; },
  buildDock() { const p = $('#pane-ease'); p.innerHTML = ''; this.dock = CurveEditor({ get: () => this.get(), set: (e, f) => this.set(e, f), h: 210, preview: true, info: () => this.info() }); p.append(this.dock.el); },
  refresh() { this.dock && this.dock.refresh(); this.pop && this.pop.ed.refresh(); },
  openPopover(x, y) {
    this.closePopover();
    const ed = CurveEditor({ get: () => this.get(), set: (e, f) => { this.set(e, f); this.dock && this.dock.refresh(); }, h: 150, info: () => '' });
    const close = h('div', { class: 'ibtn', html: icon('x', 12) }); close.onclick = () => this.closePopover();
    const el = h('div', { class: 'popover' }, h('div', { class: 'ph' }, 'Easing', close), ed.el);
    document.body.append(el);
    const r = el.getBoundingClientRect(); el.style.left = clamp(x - r.width / 2, 4, innerWidth - r.width - 4) + 'px'; el.style.top = clamp(y - r.height - 14, 4, innerHeight - r.height - 4) + 'px';
    this.pop = { el, ed };
    setTimeout(() => { const off = e => { if (!el.contains(e.target)) { this.closePopover(); document.removeEventListener('pointerdown', off, true); } }; document.addEventListener('pointerdown', off, true); this.pop && (this.pop.off = off); }, 0);
  },
  closePopover() { if (this.pop) { this.pop.el.remove(); this.pop.off && document.removeEventListener('pointerdown', this.pop.off, true); this.pop = null; } },
};
