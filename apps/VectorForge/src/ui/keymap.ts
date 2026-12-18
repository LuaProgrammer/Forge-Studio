// Keyboard: every command is an action with key combos per scheme. Inkscape's keys are the default (the control
// scheme people know from Inkscape); Illustrator's are one click away in Preferences › Keyboard, and any action can
// be rebound there (overrides are stored per action in PREFS.keys).
import { KeySets } from '@forge/controls/shortcuts';
import { comboOf, TOOL_KEYS, toolKeysFor } from '../core/bindings';
import { displayKey } from './keyname';
import { PREFS, setPrefs } from './prefs';

export { comboOf };

export interface Action { id: string; label: string; cat: string; run: () => void; enabled?: () => boolean; /** Why it can't run now (a disabled menu row's tooltip). */ why?: () => string; /** A toggle: is it on (its button shows pressed). */ checked?: () => boolean }

type Scheme = Record<string, string[]>;

export const INKSCAPE: Scheme = {
  'tool.select': ['S', 'F1'], 'tool.direct': ['N', 'F2'], 'tool.zoom': ['Z', 'F3'], 'tool.rect': ['R', 'F4'], 'tool.ellipse': ['E', 'F5'],
  'tool.pencil': ['P', 'F6'], 'tool.pen': ['B', 'Shift+F6'], 'tool.text': ['T', 'F8'], 'tool.spiral': ['I', 'F9'], 'tool.star': ['*'],
  'tool.gradient': ['G', 'Ctrl+F1'], 'tool.eyedropper': ['D', 'F7'], 'tool.measure': ['M'], 'tool.builder': ['X'], 'tool.eraser': ['Shift+E'],
  'tool.lasso': [], 'tool.artboard': ['Shift+O'], 'tool.line': ['\\'], 'tool.bucket': ['U', 'Shift+F7'], 'tool.tweak': ['W', 'Shift+F2'], 'tool.spray': ['A', 'Shift+F3'], 'tool.calligraphy': ['C', 'Ctrl+F6'], 'tool.hand': [], 'tool.scissors': [], 'tool.knife': [], 
  'tool.curvature': [], 'tool.polygon': [], 'tool.roundrect': [], 'tool.arc': [], 
  'tool.envelope': [], 'tool.perspective': [], 'tool.perspgrid': ['Shift+P'], 'tool.pathEraser': [], 'tool.liquify': [], 'tool.width': [], 'tool.blend': [], 'tool.symmetry': [], 'tool.intertwine': [],
  'edit.undo': ['Ctrl+Z'], 'edit.redo': ['Ctrl+Shift+Z', 'Ctrl+Y'], 'edit.duplicate': ['Ctrl+D'], 'path.flowIntoShape': ['Alt+W'], 'edit.delete': ['Delete', 'Backspace'],
  'edit.pasteInPlace': ['Ctrl+Alt+V'], 'edit.pasteStyle': ['Ctrl+Shift+V'], 'edit.pasteEffects': ['Ctrl+7'], 'object.goTo': ['F'],
  'select.all': ['Ctrl+A'], 'select.allLayers': ['Ctrl+Alt+A'], 'select.invert': ['!'], 'select.next': ['Tab'], 'select.prev': ['Shift+Tab'], 'select.sameDialog': [],
  'edit.recolor': [], 'object.group': ['Ctrl+G'], 'object.blendMake': ['Ctrl+Alt+B'], 'object.blendRelease': ['Ctrl+Alt+Shift+B'], 'object.ungroup': ['Ctrl+Shift+G', 'Ctrl+U'], 'object.raise': ['PageUp'], 'object.lower': ['PageDown'], 'object.top': ['Home'], 'object.bottom': ['End'],
  'object.flipH': ['H'], 'object.flipV': ['V'], 'object.rotCCW': ['['], 'object.rotCW': [']'], 'object.rot90CCW': ['Ctrl+['], 'object.rot90CW': ['Ctrl+]'],
  'object.grow': ['>', '.'], 'object.shrink': ['<', ','], 'object.lock': [], 'object.hide': [], 'object.radial': [],
  'path.toPath': ['Ctrl+Shift+C'], 'path.strokeToPath': ['Ctrl+Alt+C'], 'path.union': ['Ctrl++', 'Ctrl+='], 'path.difference': ['Ctrl+-'], 'path.intersection': ['Ctrl+*'],
  'path.exclusion': ['Ctrl+^'], 'path.division': ['Ctrl+/'], 'path.combine': ['Ctrl+K'], 'path.breakApart': ['Ctrl+Shift+K'], 'path.inset': ['Ctrl+('], 'path.outset': ['Ctrl+)'],
  'path.simplify': ['Ctrl+L'], 'path.reverse': ['Shift+R'], 'path.expandCorners': [], 'path.textOnPath': [], 'path.removeFromPath': [],
  'view.showGrid': ['#'], 'view.rulers': ['Ctrl+R'], 'edit.repeatTransform': ['Ctrl+Alt+D'], 'ext.dynamicOffset': ['Ctrl+J'], 'ext.linkedOffset': ['Ctrl+Alt+J'], 'ext.traceBitmap': ['Alt+Shift+B'], 'path.cutPath': ['Ctrl+Alt+/'], 'path.splitPath': ['Ctrl+Alt+Shift+K'], 'path.fracture': ['Alt+Shift+F'], 'path.flatten': ['Shift+F'],
  'file.close': [], 'window.nextDoc': ['Ctrl+Tab'], 'window.prevDoc': ['Ctrl+Shift+Tab'], 'view.smartGuides': [], 'view.pointSnap': [], 'view.grid': [], 'view.perspGrid': ['Ctrl+Shift+I'],
  'view.zoomIn': ['+', '='], 'view.zoomOut': ['-'], 'view.zoom100': ['1'], 'view.zoomSelection': ['3'], 'view.zoomDrawing': ['4'], 'view.zoomPage': ['5'],
  'view.outline': ['Ctrl+5'], 'view.pixelGrid': [], 'view.guides': ['|'], 'view.snapping': ['%'], 'view.pixelSnap': ["Ctrl+'"],
  'file.new': ['Ctrl+N'], 'file.open': ['Ctrl+O'], 'file.save': ['Ctrl+S'], 'file.saveAs': ['Ctrl+Shift+S'], 'file.download': ['Ctrl+Alt+Shift+S'], 'file.import': ['Ctrl+I'],
  'file.export': ['Ctrl+Shift+E'], 'file.exportPNG': [], 'file.exportSVG': [], 'file.docProps': ['Ctrl+Shift+D'], 'file.prefs': ['Ctrl+Shift+P'], 'file.motion': ['Ctrl+Alt+Shift+C'],
  'panel.fillStroke': ['Ctrl+Shift+F'], 'panel.layers': ['Ctrl+Shift+L'], 'panel.align': ['Ctrl+Shift+A'], 'panel.transform': ['Ctrl+Shift+M'], 'panel.swatches': ['Ctrl+Shift+W'],
  'panel.pathfinder': [], 'panel.stroke': [], 'panel.gradient': [], 'help.shortcuts': [], 'view.palette': ['?'], 'file.snapshots': ['Ctrl+Alt+S'], 'file.takeSnapshot': [], 'edit.clone': ['Alt+D'], 'edit.find': ['Ctrl+F'], 'object.arrange': [], 'object.toSymbol': ['Ctrl+Alt+Shift+M'], 'object.toPattern': ['Alt+I'], 'object.patternToObjects': ['Alt+Shift+I'], 'panel.symbols': ['Ctrl+Shift+Y'], 'panel.effects': ['Ctrl+&'], 'edit.unlinkClone': ['Alt+Shift+D'], 'edit.selectOriginal': ['Shift+D'],
  'paint.swap': [], 'paint.default': [],
};

export const ILLUSTRATOR: Scheme = {
  ...Object.fromEntries(Object.keys(INKSCAPE).map((k) => [k, []])),
  'tool.select': ['V'], 'tool.direct': ['A'], 'tool.lasso': ['Q'], 'tool.pen': ['P'], 
  'tool.curvature': ['~'], 'tool.bucket': ['K'], 'tool.tweak': ['Shift+R'], 'tool.spray': ['Shift+S'], 'tool.calligraphy': ['Shift+B'], 'tool.pencil': ['N'], 'tool.line': ['\\'], 'tool.rect': ['M'], 'tool.ellipse': ['L'], 'tool.text': ['T'], 
  'tool.scissors': ['C'], 'tool.eraser': ['Shift+E'], 'tool.builder': ['Shift+M'], 'tool.gradient': ['G'], 'tool.eyedropper': ['I'], 'tool.hand': ['H'],
  'tool.zoom': ['Z'], 'tool.measure': [], 'tool.star': [], 'tool.knife': [], 'tool.artboard': ['Shift+O'],
  'edit.undo': ['Ctrl+Z'], 'edit.redo': ['Ctrl+Shift+Z'], 'edit.duplicate': ['Ctrl+J'], 'edit.delete': ['Delete', 'Backspace'], 'edit.pasteInPlace': ['Ctrl+Shift+V'], 'object.goTo': ['F'],
  'select.all': ['Ctrl+A'], 'select.allLayers': [], 'select.invert': [],
  'object.group': ['Ctrl+G'], 'object.ungroup': ['Ctrl+Shift+G'], 'object.raise': ['Ctrl+]'], 'object.lower': ['Ctrl+['], 'object.top': ['Ctrl+Shift+]'], 'object.bottom': ['Ctrl+Shift+['],
  'object.lock': ['Ctrl+2'], 'object.hide': ['Ctrl+3'],
  'path.toPath': ['Ctrl+Shift+O'], 'path.combine': ['Ctrl+8'], 'path.breakApart': ['Ctrl+Alt+*'], 'path.expandCorners': [],
  'view.zoomIn': ['Ctrl++', 'Ctrl+='], 'view.zoomOut': ['Ctrl+-'], 'view.zoom100': ['Ctrl+1'], 'view.zoomPage': ['Ctrl+0'], 'view.zoomDrawing': ['Ctrl+Alt+0'],
  'view.outline': ['Ctrl+Y'], 'view.pixelGrid': ["Ctrl+'"], 'view.guides': ['Ctrl+;'],
  'tool.envelope': [], 'tool.perspective': [], 'tool.perspgrid': ['Shift+P'], 'tool.liquify': ['Shift+R'], 'tool.width': ['Shift+W'], 'tool.blend': ['W'], 'tool.symmetry': [],
  'file.new': ['Ctrl+N'], 'file.open': ['Ctrl+O'], 'file.save': ['Ctrl+S'], 'file.saveAs': ['Ctrl+Shift+S'], 'file.download': ['Ctrl+Alt+S'], 'file.import': ['Ctrl+Shift+P'],
  'file.export': ['Ctrl+Alt+E'], 'file.exportPNG': ['Ctrl+Alt+Shift+W'], 'file.exportSVG': ['Ctrl+Alt+Shift+S'], 'file.docProps': ['Ctrl+Alt+P'], 'file.prefs': ['Ctrl+K'], 'file.motion': ['Ctrl+Alt+Shift+C'],
  'panel.layers': ['F7'], 'panel.align': ['Shift+F7'], 'panel.transform': ['Shift+F8'], 'panel.pathfinder': ['Ctrl+Shift+F9'], 'panel.stroke': ['Ctrl+F10'],
  'panel.gradient': ['Ctrl+F9'], 'panel.fillStroke': ['F6'], 'help.shortcuts': ['Ctrl+Alt+Shift+K'], 'view.palette': ['?'], 'file.snapshots': [], 'file.takeSnapshot': [],
  'paint.swap': ['Shift+X'], 'paint.default': ['D'],
  'file.close': [], 'window.nextDoc': ['Ctrl+Tab'], 'window.prevDoc': ['Ctrl+Shift+Tab'], 'view.smartGuides': ['Ctrl+U'], 'view.snapping': [],
  'edit.repeatTransform': ['Ctrl+D'],
};

// Arrow-key nudges are ordinary shortcuts too (so they can be rebound): the nudge distance, ×10, one screen pixel.
const NUDGES: Scheme = {};
for (const [d, k] of [['Left', 'ArrowLeft'], ['Right', 'ArrowRight'], ['Up', 'ArrowUp'], ['Down', 'ArrowDown']] as const) {
  NUDGES[`edit.nudge${d}`] = [k]; NUDGES[`edit.nudge${d}10`] = [`Shift+${k}`]; NUDGES[`edit.nudge${d}Px`] = [`Alt+${k}`];
}
/** The system's own keys: the app copies and pastes through the browser, and Esc always lets go. Not changeable. */
export const FIXED_KEYS: Scheme = { 'edit.cut': ['Ctrl+X'], 'edit.copy': ['Ctrl+C'], 'edit.paste': ['Ctrl+V'], 'select.none': ['Escape'] };
// Arrow keys with Ctrl scroll the view.
for (const d of ['Left', 'Right', 'Up', 'Down']) NUDGES[`view.pan${d}`] = [`Ctrl+Arrow${d}`];
for (const sc of [INKSCAPE, ILLUSTRATOR]) { for (const [id, k] of Object.entries(NUDGES)) sc[id] ??= k; Object.assign(sc, FIXED_KEYS); }
export const SCHEMES = { inkscape: INKSCAPE, illustrator: ILLUSTRATOR };

export function keysFor(id: string): string[] {
  if (FIXED_KEYS[id]) return FIXED_KEYS[id];
  return PREFS.keys[id] ?? SCHEMES[PREFS.keyScheme]?.[id] ?? [];
}

const TOOL_DEFAULT = new Map(TOOL_KEYS.map((t) => [t.id, t.keys]));
export const SCHEME_NAMES: Record<keyof typeof SCHEMES, string> = { inkscape: 'Inkscape', illustrator: 'Adobe Illustrator' };

export class Keymap {
  actions = new Map<string, Action>();
  private index = new Map<string, string>();
  /** Presets (Inkscape, Illustrator and sets saved under a name), on top of PREFS.keys (packages/controls/src/shortcuts.ts). */
  sets = new KeySets({
    builtIn: () => Object.entries(SCHEME_NAMES).map(([id, name]) => ({ id, name })),
    defaults: (base, id) => TOOL_DEFAULT.get(id) ?? SCHEMES[base as keyof typeof SCHEMES]?.[id] ?? [],
    load: () => ({ preset: PREFS.keySet ?? PREFS.keyScheme, over: PREFS.keys, saved: PREFS.keySets ?? {} }),
    save: (st) => {
      const mine = st.saved[st.preset];
      setPrefs({ keyScheme: (mine?.base ?? st.preset) as 'inkscape' | 'illustrator', keySet: mine ? st.preset : undefined, keys: st.over, keySets: Object.keys(st.saved).length ? st.saved : undefined });
      this.reindex();
    },
  });
  /** The preset's name, for the status bar and the shortcuts list. */
  presetName() { return this.sets.presets().find((p) => p.id === this.sets.current())?.name ?? SCHEME_NAMES[PREFS.keyScheme]; }
  register(a: Action) { this.actions.set(a.id, a); this.reindex(); }
  registerAll(list: Action[]) { for (const a of list) this.actions.set(a.id, a); this.reindex(); }
  reindex() {
    this.index.clear();
    for (const id of this.actions.keys()) for (const c of keysFor(id)) this.index.set(c, id);
  }
  /** Run the action bound to this event; returns true when handled. */
  handle(e: KeyboardEvent): boolean {
    const id = this.index.get(comboOf(e));
    const a = id ? this.actions.get(id) : undefined;
    if (!a || (a.enabled && !a.enabled())) return false;
    a.run();
    return true;
  }
  run(id: string) { const a = this.actions.get(id); if (a && (!a.enabled || a.enabled())) a.run(); }
  /** The first key of an action, as keys to press ("Shift+5", not "%"). */
  label(id: string) { return displayKey(keysFor(id)[0] ?? ''); }
  setKeys(id: string, combos: string[]) {
    const keys = { ...PREFS.keys, [id]: combos };
    // A combo belongs to one action: take it away from others.
    for (const other of this.actions.keys()) if (other !== id && !FIXED_KEYS[other]) { const cur = keysFor(other); const left = cur.filter((c) => !combos.includes(c)); if (left.length !== cur.length) keys[other] = left; }
    setPrefs({ keys });
    this.reindex();
  }
  /** Rebind a tool's own key (core/bindings.ts). Tool keys only compete with the same tool's keys. */
  setToolKeys(id: string, combos: string[]) {
    const keys = { ...PREFS.keys, [id]: combos }, cat = TOOL_KEYS.find((t) => t.id === id)?.cat;
    for (const t of TOOL_KEYS) if (t.id !== id && t.cat === cat) { const cur = toolKeysFor(t.id); const left = cur.filter((c) => !combos.includes(c)); if (left.length !== cur.length) keys[t.id] = left; }
    setPrefs({ keys });
  }
  resetKeys() { setPrefs({ keys: {}, keySet: undefined }); this.reindex(); }
}
