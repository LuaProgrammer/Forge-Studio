// The Symmetry popover (the ⌄ beside the toolbar's symmetry buttons): mirror planes with exact offsets, radial
// copies (axis, origin, count, angle span) and how symmetry shows in the viewport.
import { h, bus } from '../util';
import { S, S0 } from '../core/state';
import { M } from '../core/model';
import { PREFS, PREFS_DEFAULT, setPrefs } from '../core/prefs';
import { AXES, type Axis } from './symmetry';
import { slider, seg, toggleRow, colorRow, sub, note, btn, refreshWidgets } from '../ui/widgets';
import * as C from '../ui/commands';

let pop: HTMLElement | null = null; let anchorEl: HTMLElement | null = null;
export function closeSymPanel() {
  pop?.remove(); pop = null; anchorEl?.classList.remove('open'); anchorEl = null;
  document.removeEventListener('pointerdown', outside, true);
}
function outside(e: Event) { const t = e.target as Node; if (pop && !pop.contains(t) && !anchorEl?.contains(t)) closeSymPanel(); }

/** Half the model's size on an axis, in model units (offsets are stored as a fraction of it). */
const half = (i: number) => { const b = M.model?.bbox; return b ? Math.max(1e-6, (b.max.getComponent(i) - b.min.getComponent(i)) / 2) : 1; };
const unitFmt = (v: number) => (v >= 0 ? '+' : '') + (Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(3));

function body(): HTMLElement {
  const changed = () => { C.symChanged(); };
  const wrap = h('div.sym-body');
  const fill = () => {
    wrap.innerHTML = '';
    const sym = S.sym;
    // ---------------- mirror
    wrap.appendChild(sub('Mirror'));
    for (const a of AXES) {
      const i = AXES.indexOf(a);
      const tg = h('button.axis.' + a, { type: 'button', 'aria-pressed': String(sym[a]), text: a.toUpperCase(), title: `Symmetry across ${a.toUpperCase()}: what you paint or place next is mirrored` });
      tg.addEventListener('click', () => { C.toggleSym(a); fill(); });
      const row = h('div.sym-row', {}, tg,
        slider({ label: `${a.toUpperCase()} plane`, min: -half(i) * 1.5, max: half(i) * 1.5, step: half(i) / 400, def: 0, get: () => (sym.off[i] || 0) * half(i), set: (v) => { sym.off[i] = v / half(i); changed(); }, fmt: unitFmt, title: 'Where the mirror plane sits, in model units from the model center. You can also drag its handle in the viewport (Shift: finer).' }));
      if (!sym[a]) row.classList.add('off');
      wrap.appendChild(row);
    }
    // ---------------- radial
    wrap.appendChild(sub('Radial'));
    const rt = h('button.axis.r', { type: 'button', 'aria-pressed': String(sym.radial), text: '✳', title: 'Radial symmetry: copies turned around an axis (wheels, gears, buttons)' });
    rt.addEventListener('click', () => { C.toggleRadial(); fill(); });
    const ai = AXES.indexOf(sym.rAxis);
    wrap.appendChild(h('div.sym-row' + (sym.radial ? '' : '.off'), {}, rt,
      seg(AXES.map((x) => ({ v: x, l: x.toUpperCase(), title: `Turn around the ${x.toUpperCase()} axis` })), () => sym.rAxis, (v: Axis) => { sym.rAxis = v; changed(); fill(); }, 'Radial axis')));
    const rad = h('div.sym-sub' + (sym.radial ? '' : '.off'), {},
      slider({ label: 'Copies', min: 2, max: 64, step: 1, softMax: 32, def: S0.sym.rCount, get: () => sym.rCount, set: (v) => { sym.rCount = Math.round(v); changed(); }, fmt: (v) => String(Math.round(v)), title: 'How many copies (including the one you paint)' }),
      slider({ label: 'Angle span', min: 5, max: 360, step: 1, def: 360, get: () => sym.rSpan ?? 360, set: (v) => { sym.rSpan = v; changed(); }, fmt: (v) => Math.round(v) + '°', title: '360° spreads the copies all the way round; less fans them out over that angle (first and last at its ends)' }),
      ...AXES.filter((_, k) => k !== ai).map((x) => { const k = AXES.indexOf(x); return slider({ label: `Origin ${x.toUpperCase()}`, min: -half(k) * 1.5, max: half(k) * 1.5, step: half(k) / 400, def: 0, get: () => (sym.rOff?.[k] || 0) * half(k), set: (v) => { sym.rOff = sym.rOff || [0, 0, 0]; sym.rOff[k] = v / half(k); changed(); }, fmt: unitFmt, title: 'Where the axis passes through, from the model center. Or drag the white handle at the top of the axis.' }); }),
      h('div.row', {}, btn('Center on model', () => { sym.rOff = [0, 0, 0]; changed(); refreshWidgets(); }, 'small ghost', 'Put the radial axis back through the model center')));
    wrap.appendChild(rad);
    // ---------------- mirror existing paint
    const ax = AXES[Math.max(0, AXES.findIndex((a) => sym[a]))].toUpperCase();
    wrap.appendChild(sub('Copy paint to the other side'));
    wrap.append(h('div.row', {},
      btn(`+${ax} → −${ax}`, () => C.mirrorPaint(1), 'small', `Copy the selected paint layer's + side onto its − side (across the ${ax} plane above)`),
      btn(`−${ax} → +${ax}`, () => C.mirrorPaint(-1), 'small', `Copy the selected paint layer's − side onto its + side`)),
      note('For paint already on the selected layer. A decal has its own mirror: 3D Projection / Transform › Mirror across 3D axis. Preferences › Editing › Symmetry sets what happens to placed decals when you turn symmetry on.', 'dim'));
    // ---------------- display
    wrap.appendChild(sub('Display'));
    wrap.append(
      colorRow('Line color', () => PREFS.symColor, (v) => setPrefs({ symColor: v }), { def: PREFS_DEFAULT.symColor, title: 'Planes, cut lines, the radial axis and the mirrored cursors' }),
      toggleRow('Show planes', () => PREFS.symPlane, (v) => setPrefs({ symPlane: v })),
      toggleRow('Show intersection', () => PREFS.symInter, (v) => setPrefs({ symInter: v }), 'The line where each plane cuts through the model'),
      toggleRow('Show radial axis', () => PREFS.symAxis, (v) => setPrefs({ symAxis: v })),
      toggleRow('Show handles', () => PREFS.symHandles, (v) => setPrefs({ symHandles: v }), 'Dots you drag to move a plane or the radial origin'),
      toggleRow('Hide copies of the cursor while painting', () => PREFS.symHideCursors, (v) => setPrefs({ symHideCursors: v })),
      slider({ label: 'Handle size', min: 6, max: 32, step: 1, def: PREFS_DEFAULT.symGizmo, get: () => PREFS.symGizmo, set: (v) => setPrefs({ symGizmo: Math.round(v) }), fmt: (v) => Math.round(v) + ' px' }),
      note('**L** switches symmetry on and off. Display settings apply to every project.', 'dim'));
  };
  fill();
  return wrap;
}

export function openSymPanel(anchor: HTMLElement) {
  if (pop && anchorEl === anchor) { closeSymPanel(); return; }
  closeSymPanel();
  anchorEl = anchor; anchor.classList.add('open');
  const onOff = h('button.btn.small' + (S.sym.on ? '.on' : ''), { type: 'button', 'aria-pressed': String(S.sym.on), text: S.sym.on ? 'On' : 'Off', title: 'Symmetry on / off (L)' });
  onOff.addEventListener('click', () => C.toggleSymmetry());
  pop = h('div.pk-pop.sym-pop', { role: 'dialog', 'aria-label': 'Symmetry' }, h('div.ap-head', {}, h('b', { text: 'Symmetry' }), onOff), body());
  document.body.appendChild(pop);
  const r = anchor.getBoundingClientRect(); const pw = pop.offsetWidth, ph = pop.offsetHeight;
  pop.style.left = Math.min(window.innerWidth - pw - 8, Math.max(8, r.left - 40)) + 'px';
  pop.style.top = Math.min(window.innerHeight - ph - 8, r.bottom + 4) + 'px';
  setTimeout(() => document.addEventListener('pointerdown', outside, true));
  const off = bus.on('sym', () => upd());
  const upd = () => { if (!pop) { off(); return; } onOff.textContent = S.sym.on ? 'On' : 'Off'; onOff.classList.toggle('on', S.sym.on); onOff.setAttribute('aria-pressed', String(S.sym.on)); refreshWidgets(); };
}
