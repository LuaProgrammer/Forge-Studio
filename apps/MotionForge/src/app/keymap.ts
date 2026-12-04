import { jumpKey, stepFrame } from '../anim/navigation';
import { Play, setTime } from '../anim/playback';
import { CMDS, offOnHome, runCmd } from './commands';
import { MENUS, buildMenus } from './menus';
import { setTool } from '../core/layer-ops';
import { P } from '../core/model/project';
import { SHAPE_KINDS } from '../core/model/schema';
import { MODK } from '../core/util';
import { S } from '../state/app-state';
import { Prefs, savePrefs } from '../state/prefs';
import { toast } from '../ui/components/toast';
import { sig } from '../ui/properties/state';
import { cycleTheme } from '../ui/theme';
import { UI } from '../ui/ui';


/* ================= keyboard (editable shortcuts) ================= */
export const Keys = { space: false, spaceUsed: false, alt: false };
export function typing(e) { const t = e.target; return t && (t.tagName === 'INPUT' && !['checkbox', 'range', 'color'].includes(t.type) || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); }
export const TOOL_DEFS = [['select', 'Select', 'S'], ['node', 'Node editor', 'N'], ['anchor', 'Anchor point', 'Y'], ['pen', 'Pen', 'P'], ['pencil', 'Pencil', 'B'], ['line', 'Line / arrow', 'L'], ['shape', 'Shapes', 'U'], ['text', 'Text', 'T'], ['scissors', 'Scissors', 'C'], ['builder', 'Shape builder', 'X'], ['motion', 'Motion path', 'G'], ['gradient', 'Gradient', 'D'], ['warp', 'Perspective warp', 'W'], ['envelope', 'Envelope warp', ''], ['zoom', 'Zoom', 'Z'], ['hand', 'Hand', 'H']];
export const EXTRA_ACTIONS = {
  'play.toggle': { label: 'Play / pause', group: 'Playback', run: () => Play.toggle() },
  'frame.prev': { label: 'Previous frame', group: 'Playback', run: () => stepFrame(-1) }, 'frame.next': { label: 'Next frame', group: 'Playback', run: () => stepFrame(1) },
  'frame.prev10': { label: 'Back 10 frames', group: 'Playback', run: () => stepFrame(-10) }, 'frame.next10': { label: 'Forward 10 frames', group: 'Playback', run: () => stepFrame(10) },
  'key.prev': { label: 'Previous keyframe', group: 'Playback', run: () => jumpKey(-1) }, 'key.next': { label: 'Next keyframe', group: 'Playback', run: () => jumpKey(1) },
  'time.start': { label: 'First frame', group: 'Playback', run: () => setTime(0) }, 'time.end': { label: 'Last frame', group: 'Playback', run: () => setTime(P.duration) },
  'shape.cycle': { label: 'Next shape type', group: 'Tools', run: () => { const ks = Object.keys(SHAPE_KINDS); S.shapeKind = ks[(ks.indexOf(S.shapeKind) + 1) % ks.length]; setTool('shape'); } },
  'theme.darker': { label: 'Darker theme', group: 'View', run: () => cycleTheme(-1) }, 'theme.lighter': { label: 'Lighter theme', group: 'View', run: () => cycleTheme(1) },
};
for (const [id, label] of TOOL_DEFS) EXTRA_ACTIONS['tool.' + id] = { label: label + ' tool', group: 'Tools', run: () => setTool(id) };
export const DEFAULT_KEYS = {
  'play.toggle': ['Space'], 'frame.prev': ['Left'], 'frame.next': ['Right'], 'frame.prev10': ['Shift+Left'], 'frame.next10': ['Shift+Right'], 'key.prev': ['Up'], 'key.next': ['Down'], 'time.start': ['Home'], 'time.end': ['End'],
  'shape.cycle': ['Shift+U'], 'theme.darker': ['Shift+F1'], 'theme.lighter': ['Shift+F2'], 'view.mode': ['Tab'], 'anim.smooth': ['F9'], 'anim.rec': ['K'], 'help.keys': ['Shift+?'],
  'file.new': ['Ctrl+N'], 'file.open': ['Ctrl+O'], 'file.save': ['Ctrl+S'], 'file.saveAs': ['Ctrl+Shift+S'], 'file.close': ['Ctrl+W'], 'window.nextDoc': ['Ctrl+Tab'], 'window.prevDoc': ['Ctrl+Shift+Tab'], 'file.import': ['Ctrl+I'], 'file.seq': ['Ctrl+E'], 'file.sheet': ['Ctrl+Alt+S'],
  'edit.undo': ['Ctrl+Z'], 'edit.redo': ['Ctrl+Shift+Z', 'Ctrl+Y'], 'edit.copy': ['Ctrl+C'], 'edit.paste': ['Ctrl+V'], 'edit.delete': ['Delete', 'Backspace'], 'edit.allkeys': ['Ctrl+A'], 'layer.selectAll': ['Ctrl+Shift+A'],
  'layer.dup': ['Ctrl+D'], 'layer.group': ['Alt+G'], 'layer.ungroup': ['Alt+Shift+G'], 'layer.up': ['Ctrl+]'], 'layer.down': ['Ctrl+['], 'layer.startHere': ['['], 'layer.endHere': [']'], 'layer.trimIn': ['Alt+['], 'layer.trimOut': ['Alt+]'], 'comp.settings': ['Ctrl+K'],
  'view.fit': ['Ctrl+0'], 'view.100': ['Ctrl+1'], 'view.zin': ['Ctrl+=', 'Ctrl++'], 'view.zout': ['Ctrl+-'], 'view.grid': ["Ctrl+'"], 'view.snap': ['Ctrl+;', '%'], 'view.rulers': ['Ctrl+Alt+R'], 'view.onion': ['Alt+O'],
};
for (const [id, , k] of TOOL_DEFS) DEFAULT_KEYS['tool.' + id] = k ? [k] : [];
export const KeyMap = {
  get(id) { const o = Prefs.keys && Prefs.keys[id]; return o !== undefined ? o : (DEFAULT_KEYS[id] || []); },
  label(id) { return this.get(id).map(c => c.replace(/Ctrl/g, MODK)).join(' / '); },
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
    if (ids.length > 1 && ids.every(i => i.startsWith('tool.')) && !offOnHome(ids[0])) { e.preventDefault(); const cur = ids.indexOf('tool.' + S.tool); const nx = ids[(cur + 1) % ids.length]; this.actions()[nx].run(); toast(this.actions()[nx].label, 900); return true; }
    const id = ids[0];
    const a = this.actions()[id]; if (!a) return false;
    if (offOnHome(id)) { e.preventDefault(); return false; }
    e.preventDefault(); if (id === 'play.toggle' && c === 'Space') return true; // handled on key-up so Space can also pan
    if (CMDS[id]) runCmd(id); else a.run(); return true;
  },
};
export function menuGroupOf(id) { for (const [name, items] of MENUS) { const flat = items.flatMap(i => typeof i === 'object' && i && i.sub ? i.sub : [i]); if (flat.includes(id)) return name; } return 'Other'; }

/** Load-time wiring that touches other modules; called once from main.ts. */
export function setupKeyLabels() {
  for (const id in CMDS) { if (!CMDS[id].run) continue; Object.defineProperty(CMDS[id], 'key', { get: () => KeyMap.label(id), configurable: true }); }
}
