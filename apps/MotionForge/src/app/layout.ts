// Drag and drop, pasting images, and the zoom controls in the status bar.
import { initStatusBar } from '../ui/statusbar';
import { typing } from './keymap';
import { $, MODK, h } from '../core/util';
import { Docs } from '../core/documents';
import { Importer } from '../io/importer';
import { readFileAs } from '../io/persistence';
import { Sheet } from '../sheet/sheet';
import { S } from '../state/app-state';
import { Menu } from '../ui/components/menu';
import { icon } from '../ui/icons';
import { View } from '../view/viewport';

export function initDrop() {
  const dz = $('#dropzone'); let n = 0;
  addEventListener('dragenter', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { n++; dz.style.display = 'flex'; dz.textContent = S.mode === 'sheet' ? 'Drop PNG frames to build a sheet' : 'Drop images, SVGs, 3D models (with their textures), VectorForge drawings or a project file'; } });
  addEventListener('dragleave', () => { if (--n <= 0) { n = 0; dz.style.display = 'none'; } });
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', e => {
    e.preventDefault(); n = 0; dz.style.display = 'none'; const files = e.dataTransfer.files; if (!files.length) return;
    if (S.mode === 'sheet' && !Docs.home && [...files].every(f => /^image\//.test(f.type) && !f.name.toLowerCase().endsWith('.svg'))) { Sheet.addSeqFiles(files); return; }
    let at: any = null; if (e.target === View.c && !Docs.home) { const p = View.evt(e); at = p.c; }
    Importer.files(files, at);
  });
  addEventListener('paste', e => { if (typing(e) || Docs.home) return; const it = [...(e.clipboardData || {}).items || []].find(i => i.type.startsWith('image/')); if (it) { e.preventDefault(); const f = it.getAsFile(); readFileAs(f).then(d => Importer.image(d, 'Pasted image')); } });
}
export function buildStatusZoom() {
  const z = $('#zoomin'); z.onchange = () => { const v = parseFloat(z.value); if (v > 0) View.zoomAt(View.zoomClamp(v / 100), View.vw / 2, View.vh / 2); z.blur(); };
  const ib = (ic, t, fn) => { const b = h('div', { class: 'ibtn sm', title: t, html: icon(ic, 13) }); b.onclick = fn; return b; };
  const presets = h('div', { class: 'ibtn sm', title: 'Zoom presets', html: icon('chevronDown', 10) });
  presets.onclick = () => { const r = presets.getBoundingClientRect(); Menu.build([{ label: 'Zoom to fit', key: MODK + '+0', run: () => View.fit() }, '-', ...[25, 50, 100, 200, 300, 400, 800].map(v => ({ label: v + '%', checked: () => Math.abs(S.zoom * 100 - v) < 0.5, run: () => { View.zoomAt(v / 100, View.vw / 2, View.vh / 2); View.center(); } }))], r.left, r.top - 230); };
  z.after(presets, ib('zout', 'Zoom out', () => View.zoomStep(-1)), ib('zin', 'Zoom in', () => View.zoomStep(1)), ib('fit', 'Zoom to fit (' + MODK + '+0)', () => View.fit()), h('div', { class: 'chip', title: 'Actual pixels (' + MODK + '+1)', onclick: () => View.actual() }, '1:1'));
  $('#st-doc').before(h('span', { id: 'st-chips', style: 'display:flex;gap:6px;align-items:center' }));
  initStatusBar();
}
