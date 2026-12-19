import { KeySets } from '@forge/controls/shortcuts';
import { jumpKey, stepFrame } from '../anim/navigation';
import { Play, setTime } from '../anim/playback';
import { CMDS, offOnHome, runCmd } from './commands';
import { clipboardKey } from './paste';
import { MENUS, buildMenus } from './menus';
import { selectStep } from '../core/layer-ops';
import { P } from '@forge/motion/core/model/project';
import { SHAPE_KINDS } from '@forge/motion/core/model/schema';
import { MODK } from '@forge/motion/core/util';
import { Sheet } from '../sheet/sheet';
import { S } from '../state/app-state';
import { nudge } from './edit-actions';
import { TOOLS, activateTool, currentTool, pickShapeKind } from '../tools/tool-list';
import { Prefs, savePrefs } from '../state/prefs';
import { toast } from '../ui/components/toast';
import { sig } from '../ui/properties/state';
import { cycleTheme } from '../ui/theme';
import { Timeline } from '../ui/timeline/timeline';
import { UI } from '../ui/ui';


/* ================= keyboard (editable shortcuts) ================= */
export const Keys = { space: false, spaceUsed: false, alt: false };
const CLIP_IDS = new Set(['edit.copy', 'edit.cut', 'edit.paste']);
export function typing(e) { const t = e.target; return t && (t.tagName === 'INPUT' && !['checkbox', 'range', 'color'].includes(t.type) || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); }
export const EXTRA_ACTIONS: Record<string, { label: string; group: string; run: () => void }> = {
  'play.toggle': { label: 'Play / pause', group: 'Playback', run: () => (S.mode === 'sheet' ? Sheet.togglePlay() : Play.toggle()) },
  'play.loop': { label: 'Loop playback', group: 'Playback', run: () => { if (S.mode === 'sheet') Sheet.toggleLoop(); else { S.loop = !S.loop; Timeline.bar(); } } },
  'frame.prev': { label: 'Previous frame', group: 'Playback', run: () => (S.mode === 'sheet' ? Sheet.stepBy(-1) : stepFrame(-1)) }, 'frame.next': { label: 'Next frame', group: 'Playback', run: () => (S.mode === 'sheet' ? Sheet.stepBy(1) : stepFrame(1)) },
  'frame.prev10': { label: 'Back 10 frames', group: 'Playback', run: () => (S.mode === 'sheet' ? Sheet.stepBy(-10) : stepFrame(-10)) }, 'frame.next10': { label: 'Forward 10 frames', group: 'Playback', run: () => (S.mode === 'sheet' ? Sheet.stepBy(10) : stepFrame(10)) },
  'key.prev': { label: 'Previous keyframe', group: 'Playback', run: () => jumpKey(-1) }, 'key.next': { label: 'Next keyframe', group: 'Playback', run: () => jumpKey(1) },
  'time.start': { label: 'First frame', group: 'Playback', run: () => (S.mode === 'sheet' ? Sheet.goEdge(false) : setTime(0)) }, 'time.end': { label: 'Last frame', group: 'Playback', run: () => (S.mode === 'sheet' ? Sheet.goEdge(true) : setTime(P.duration)) },
  'layer.selectNext': { label: 'Select next layer', group: 'Layer', run: () => selectStep(1) }, 'layer.selectPrev': { label: 'Select previous layer', group: 'Layer', run: () => selectStep(-1) },
  'shape.cycle': { label: 'Next shape type', group: 'Tools', run: () => { const ks = Object.keys(SHAPE_KINDS); pickShapeKind(ks[(ks.indexOf(S.shapeKind) + 1) % ks.length]); } },
  'theme.darker': { label: 'Darker theme', group: 'View', run: () => cycleTheme(-1) }, 'theme.lighter': { label: 'Lighter theme', group: 'View', run: () => cycleTheme(1) },
};
// Arrow keys nudge the selection, as in VectorForge: the nudge distance, ×10 with Shift, one screen pixel with Alt.
for (const [dir, dx, dy] of [['Left', -1, 0], ['Right', 1, 0], ['Up', 0, -1], ['Down', 0, 1]] as const) {
  EXTRA_ACTIONS[`edit.nudge${dir}`] = { label: `Nudge ${dir.toLowerCase()}`, group: 'Edit', run: () => nudge(dx, dy) };
  EXTRA_ACTIONS[`edit.nudge${dir}10`] = { label: `Nudge ${dir.toLowerCase()} ×10`, group: 'Edit', run: () => nudge(dx, dy, 10) };
  EXTRA_ACTIONS[`edit.nudge${dir}Px`] = { label: `Nudge ${dir.toLowerCase()} one screen pixel`, group: 'Edit', run: () => nudge(dx, dy, 'pixel') };
}
for (const t of TOOLS) EXTRA_ACTIONS['tool.' + t.id] = { label: t.id === 'shape' ? 'More shapes tool' : t.name + ' tool', group: 'Tools', run: () => activateTool(t.id) };

// The defaults follow VectorForge (its Inkscape scheme) wherever it has the same command; the timeline keeps After
// Effects' keys ([ ], Home / End, F9). Any of them can be changed in Preferences › Keyboard.
export const DEFAULT_KEYS: Record<string, string[]> = {
  'play.toggle': ['Space'], 'play.loop': ['Ctrl+L'], 'frame.prev': [','], 'frame.next': ['.'], 'frame.prev10': ['<'], 'frame.next10': ['>'], 'key.prev': ['Ctrl+,'], 'key.next': ['Ctrl+.'], 'time.start': ['Home'], 'time.end': ['End'],
  'shape.cycle': ['Shift+U'], 'theme.darker': ['Shift+F1'], 'theme.lighter': ['Shift+F2'], 'view.mode': ['Ctrl+Alt+M'], 'anim.smooth': ['F9'], 'anim.flow': ['Shift+F9'], 'anim.rec': ['Ctrl+K'], 'anim.keyTouched': ['K'], 'anim.graph': ['Shift+F3'], 'marker.add': ['M'], 'marker.prev': ['Alt+,'], 'marker.next': ['Alt+.'], 'layer.solo': ['Alt+S'], 'help.keys': [], 'app.quick': ['Shift+?'], 'app.actions': ['Ctrl+Shift+Space'],
  'file.new': ['Ctrl+N'], 'file.open': ['Ctrl+O'], 'file.save': ['Ctrl+S'], 'file.saveAs': ['Ctrl+Shift+S'], 'file.saveCopy': ['Ctrl+Alt+Shift+S'], 'file.close': [], 'window.nextDoc': ['Ctrl+Tab'], 'window.prevDoc': ['Ctrl+Shift+Tab'], 'file.import': ['Ctrl+I'], 'file.seq': ['Ctrl+Shift+E', 'Ctrl+E'], 'file.sheet': ['Ctrl+Alt+S'],
  'edit.undo': ['Ctrl+Z'], 'edit.redo': ['Ctrl+Shift+Z', 'Ctrl+Y'], 'edit.cut': ['Ctrl+X'], 'edit.copy': ['Ctrl+C'], 'edit.paste': ['Ctrl+V'], 'edit.delete': ['Delete', 'Backspace'], 'edit.allkeys': ['Ctrl+Alt+A'], 'edit.prefs': ['Ctrl+Shift+P'],
  'layer.selectAll': ['Ctrl+A'], 'layer.lock': ['Ctrl+2'], 'layer.unlockAll': ['Ctrl+Alt+2'], 'layer.selectNext': ['Tab'], 'layer.selectPrev': ['Shift+Tab'],
  'layer.dup': ['Ctrl+D'], 'layer.dupRepeat': ['Ctrl+Alt+D'], 'layer.group': ['Ctrl+G'], 'layer.ungroup': ['Ctrl+Shift+G', 'Ctrl+U'], 'layer.up': ['PageUp', 'Ctrl+]'], 'layer.down': ['PageDown', 'Ctrl+['], 'layer.toPath': ['Ctrl+Shift+C'], 'text.outline': ['Ctrl+Shift+C'],
  'path.combine': ['Ctrl+Alt+J'], 'path.break': ['Ctrl+Alt+Shift+J'], 'layer.startHere': ['['], 'layer.endHere': [']'], 'layer.trimIn': ['Alt+['], 'layer.trimOut': ['Alt+]'], 'comp.settings': ['Ctrl+Shift+D'],
  'view.fit': ['5', 'Ctrl+0'], 'view.100': ['1', 'Ctrl+1'], 'view.zin': ['+', '=', 'Ctrl+=', 'Ctrl++'], 'view.zout': ['-', 'Ctrl+-'], 'view.grid': ['#', "Ctrl+'"], 'view.snap': ['%', 'Ctrl+;'], 'view.rulers': ['Ctrl+R'], 'view.onion': ['Alt+O'],
  'window.properties': ['Ctrl+Shift+F'], 'window.timeline': ['Ctrl+Shift+L'],
};
for (const [dir, key] of [['Left', 'Left'], ['Right', 'Right'], ['Up', 'Up'], ['Down', 'Down']]) {
  DEFAULT_KEYS[`edit.nudge${dir}`] = [key]; DEFAULT_KEYS[`edit.nudge${dir}10`] = [`Shift+${key}`]; DEFAULT_KEYS[`edit.nudge${dir}Px`] = [`Alt+${key}`];
}
for (const t of TOOLS) DEFAULT_KEYS['tool.' + t.id] = t.keys;
export const KeyMap = {
  get(id) { const o = Prefs.keys && Prefs.keys[id]; return o !== undefined ? o : (DEFAULT_KEYS[id] || []); },
  /** The action's first key, as menus and tips show it. */
  label(id) { return (this.get(id)[0] || '').replace(/Ctrl/g, MODK); },
  set(id, combos) { Prefs.keys = Prefs.keys || {}; if (sig(combos) === sig(DEFAULT_KEYS[id] || [])) delete Prefs.keys[id]; else Prefs.keys[id] = combos; savePrefs(); buildMenus(); UI.toolbar(); },
  actions() { const out: any = {}; for (const id in CMDS) if (CMDS[id].run) out[id] = { label: CMDS[id].label, group: CMDS[id].group || menuGroupOf(id), run: CMDS[id].run }; return Object.assign(out, EXTRA_ACTIONS); },
  find(combo) { const acts = this.actions(); for (const id in acts) if (this.get(id).includes(combo)) return id; return null; },
  findAll(combo) { const acts = this.actions(), out: any[] = []; for (const id in acts) if (this.get(id).includes(combo)) out.push(id); return out; },
  combo(e) {
    let k = e.key; if (k === ' ') k = 'Space'; else if (k.startsWith('Arrow')) k = k.slice(5); else if (k === 'Esc') k = 'Escape'; else if (k.length === 1) k = k.toUpperCase();
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(k)) return null;
    return (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + k;
  },
  run(e) {
    const c = this.combo(e); if (!c) return false;
    let ids = this.findAll(c);
    if (!ids.length && e.shiftKey && e.key.length === 1 && !/[a-z]/i.test(e.key)) ids = this.findAll(c.replace('Shift+', ''));
    if (!ids.length) return false;
    // several tools on the same key: cycle through them
    if (ids.length > 1 && ids.every(i => i.startsWith('tool.')) && !offOnHome(ids[0])) { e.preventDefault(); const cur = ids.indexOf('tool.' + currentTool()); const nx = ids[(cur + 1) % ids.length]; this.actions()[nx].run(); toast(this.actions()[nx].label, 900); return true; }
    // Commands can share a key (Object to path: shapes and text): the one that can run now gets it.
    const id = ids.find((i) => !CMDS[i]?.enabled || CMDS[i].enabled()) ?? ids[0];
    const a = this.actions()[id]; if (!a) return false;
    if (offOnHome(id)) { e.preventDefault(); return false; }
    // Copy, cut and paste on their usual keys go through the browser's clipboard events (app/paste.ts), so pictures
    // and SVGs on the system clipboard can be pasted.
    if (CLIP_IDS.has(id) && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && 'cxv'.includes(e.key.toLowerCase())) { clipboardKey(id, () => runCmd(id)); return true; }
    e.preventDefault(); if (id === 'play.toggle' && c === 'Space') return true; // handled on key-up so Space can also pan
    if (CMDS[id]) runCmd(id); else a.run(); return true;
  },
};
/** Presets: MotionForge's own keys and sets saved under a name, on top of Prefs.keys (packages/controls/src/shortcuts.ts). */
export const keySets = new KeySets({
  builtIn: () => [{ id: 'motionforge', name: 'MotionForge' }],
  defaults: (_base, id) => DEFAULT_KEYS[id] || [],
  load: () => ({ preset: Prefs.keySet || 'motionforge', over: Prefs.keys || {}, saved: Prefs.keySets || {} }),
  save: (st) => { Prefs.keys = st.over; Prefs.keySet = st.preset === 'motionforge' ? undefined : st.preset; Prefs.keySets = Object.keys(st.saved).length ? st.saved : undefined; savePrefs(); buildMenus(); UI.toolbar(); },
});
export function menuGroupOf(id) { for (const [name, items] of MENUS) { const flat = items.flatMap(i => typeof i === 'object' && i && i.sub ? i.sub : [i]); if (flat.includes(id)) return name; } return 'Other'; }

/** Load-time wiring that touches other modules; called once from main.ts. */
export function setupKeyLabels() {
  for (const id in CMDS) { if (!CMDS[id].run) continue; Object.defineProperty(CMDS[id], 'key', { get: () => KeyMap.label(id), configurable: true }); }
}
