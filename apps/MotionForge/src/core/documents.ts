import { Play } from '../anim/playback';
import { groupify } from './groups';
import { Hist } from './history';
import { P, newProject, setProject } from './model/project';
import { $, MODK, clamp, h, uid } from './util';
import { Autosave } from '../io/persistence';
import { S } from '../state/app-state';
import { Builder } from '../tools/shape-builder';
import { TextEdit } from '../tools/text-edit';
import { newDialog } from '../ui/dialogs/composition';
import { icon } from '../ui/icons';
import { UI } from '../ui/ui';
import { confirmBox } from '../ui/components/dialog';
import { View } from '../view/viewport';


/* ================= documents (tabs) ================= */
export const VIEW_KEYS = ['t', 'sel', 'zoom', 'panX', 'panY', 'tlZoom', 'tlScroll', 'fitPending'];
export const Docs = {
  list: [], active: 0,
  cur() { return this.list[this.active]; },
  stash() { const d = this.cur(); if (!d) return; d.P = P; d.hist = { stack: Hist.stack, idx: Hist.idx }; d.view = {}; for (const k of VIEW_KEYS) d.view[k] = S[k]; },
  load(d) {
    setProject(d.P); Hist.stack = d.hist ? d.hist.stack : []; Hist.idx = d.hist ? d.hist.idx : -1; if (!Hist.stack.length) Hist.reset();
    if (d.view) for (const k of VIEW_KEYS) S[k] = d.view[k]; else { S.t = 0; S.sel = null; S.fitPending = true; S.tlZoom = null; S.tlScroll = 0; }
    if (S.tool === 'node' || S.tool === 'builder') S.tool = 'select'; if (typeof Builder !== 'undefined' && Builder.st) Builder.end();
    S.selSet = new Set(S.sel ? [S.sel] : []); S.selKeys.clear(); S.selVerts.clear(); S.pen = null; S.nodeEdit = null; S.textEdit = null;
  },
  make(p, o: any = {}) { groupify(p); const d = { id: uid('D'), P: p, hist: null, view: null, fileName: o.fileName || null, savedSig: null }; return d; },
  isPristine(d) { return d && !d.fileName && d.P.layers.length === 0 && (!d.hist || d.hist.stack.length <= 1); },
  open(p, o: any = {}) {
    if (S.playing) Play.stop(); if (typeof TextEdit !== 'undefined') TextEdit.finish();
    this.stash();
    const d = this.make(p, o);
    const cur = this.cur();
    if (cur && this.isPristine(cur) && cur.P.layers.length === 0 && (!cur.hist || cur.hist.stack.length <= 1)) this.list[this.active] = d; else { this.list.push(d); this.active = this.list.length - 1; }
    this.load(d); Hist.reset(); if (o.saved) d.savedSig = Hist.stack[0].s;
    S.fitPending = true; Autosave.queue(); UI.refreshAll();
  },
  activate(i) { if (i === this.active || !this.list[i]) return; if (S.playing) Play.stop(); if (typeof TextEdit !== 'undefined') TextEdit.finish(); this.stash(); this.active = i; this.load(this.list[i]); UI.refreshAll(); if (S.fitPending) View.fit(); Autosave.queue(); },
  dirty(d) { const st = d === this.cur() ? Hist.stack[Hist.idx] : d.hist && d.hist.stack[d.hist.idx]; if (!st) return false; return d.savedSig ? st.s !== d.savedSig : (d.P.layers.length > 0); },
  async close(i) {
    let d = this.list[i]; if (!d) return;
    if (this.dirty(d)) {
      if (!await confirmBox('Close tab', `Close “${d === this.cur() ? P.name : d.P.name}”? Unsaved changes will be lost.`, 'Close without saving')) return;
      i = this.list.indexOf(d); if (i < 0) return;
    }
    this.stash(); this.list.splice(i, 1);
    if (!this.list.length) { this.list.push(this.make(newProject())); this.active = 0; }
    else if (this.active > i) this.active--;
    this.active = clamp(this.active, 0, this.list.length - 1);
    this.load(this.list[this.active]); UI.refreshAll(); Autosave.queue();
  },
  markSaved(name) { const d = this.cur(); d.savedSig = Hist.stack[Hist.idx].s; if (name) d.fileName = name; this.tabs(); Autosave.queue(); },
  tabs() {
    const host = $('#doctabs'); if (!host) return; host.innerHTML = '';
    this.list.forEach((d, i) => {
      const p = i === this.active ? P : d.P;
      const x = h('div', { class: 'x', title: 'Close', html: icon('x', 10) });
      x.onclick = e => { e.stopPropagation(); this.close(i); };
      const t = h('div', { class: 'dtab' + (i === this.active ? ' on' : ''), title: (d.fileName || p.name) + ` · ${p.w}×${p.h}` }, h('span', null, p.name + (this.dirty(d) ? ' •' : '')), x);
      t.onclick = () => this.activate(i);
      t.onauxclick = e => { if (e.button === 1) this.close(i); };
      host.append(t);
    });
    host.append(h('div', { class: 'dtab add', title: 'New animation (' + MODK + '+N)', html: icon('plus', 12), onclick: () => newDialog() }));
  },
};
