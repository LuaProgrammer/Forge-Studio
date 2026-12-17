// What the modifier keys do on the canvas, and the keys that only work while a tool is in use. Every one has an id and
// a default, and can be changed in Preferences › Keyboard; the tools ask here instead of reading e.shiftKey and
// friends themselves, so a rebound key works everywhere.

export type Mod = 'Ctrl' | 'Alt' | 'Shift';
export const MODS: Mod[] = ['Ctrl', 'Alt', 'Shift'];

/** One thing a held modifier does. `combo` is "Alt", "Ctrl+Shift"…; `gesture` says what the key is held with. */
export interface ModAction { id: string; cat: string; label: string; combo: string; gesture: string; /** Ids sharing a group can't hold the same combo: taking it swaps them. */ group?: string }

export const MOD_ACTIONS: ModAction[] = [
  { id: 'sel.add', cat: 'Selecting', label: 'Add to or remove from the selection', combo: 'Shift', gesture: 'click / drag' },
  { id: 'sel.deep', cat: 'Selecting', label: 'Select an item inside a group', combo: 'Alt', gesture: 'click' },
  { id: 'sel.below', cat: 'Selecting', label: 'Select the object underneath', combo: 'Alt', gesture: 'click again' },
  { id: 'sel.touch', cat: 'Selecting', label: 'Select everything a drawn line crosses', combo: 'Alt', gesture: 'drag' },
  { id: 'drag.constrain', cat: 'Dragging', label: 'Constrain: 15° steps, proportions, one axis', combo: 'Ctrl', gesture: 'drag', group: 'drag' },
  { id: 'drag.center', cat: 'Dragging', label: 'Scale or draw from the center', combo: 'Shift', gesture: 'drag', group: 'drag' },
  { id: 'drag.skew', cat: 'Dragging', label: 'Skew: switch between one side and both sides', combo: 'Shift', gesture: 'drag' },
  { id: 'drag.free', cat: 'Dragging', label: 'Turn snapping off', combo: 'Alt', gesture: 'drag' },
  { id: 'wheel.zoom', cat: 'Mouse wheel', label: 'Zoom the canvas', combo: 'Ctrl', gesture: 'wheel', group: 'wheel' },
  { id: 'wheel.rotate', cat: 'Mouse wheel', label: 'Rotate the view', combo: 'Ctrl+Shift', gesture: 'wheel', group: 'wheel' },
  { id: 'wheel.hscroll', cat: 'Mouse wheel', label: 'Scroll sideways', combo: 'Shift', gesture: 'wheel', group: 'wheel' },
  { id: 'wheel.step', cat: 'Mouse wheel', label: 'Step the selection up or down', combo: 'Alt', gesture: 'wheel', group: 'wheel' },
  { id: 'node.type', cat: 'Nodes and corners', label: 'Switch a node (or all selected nodes) between sharp and smooth', combo: 'Ctrl', gesture: 'double-click', group: 'node' },
  { id: 'node.delete', cat: 'Nodes and corners', label: 'Delete a node', combo: 'Ctrl+Alt', gesture: 'click', group: 'node' },
  { id: 'node.both', cat: 'Nodes and corners', label: 'Lengthen both handles together', combo: 'Shift', gesture: 'drag a handle' },
  { id: 'node.break', cat: 'Nodes and corners', label: 'Move one handle on its own', combo: 'Alt', gesture: 'drag a handle' },
  { id: 'corner.cycle', cat: 'Nodes and corners', label: 'Cycle a corner’s style', combo: 'Ctrl', gesture: 'click a corner widget' },
  { id: 'pick.stroke', cat: 'Tools', label: 'Eyedropper: pick into the stroke', combo: 'Shift', gesture: 'click', group: 'pick' },
  { id: 'pick.look', cat: 'Tools', label: 'Eyedropper: copy the whole look', combo: 'Ctrl', gesture: 'click', group: 'pick' },
  { id: 'line.angle', cat: 'Drawing and editing', label: 'Angle steps and one axis (pen, lines, gradients, measuring)', combo: 'Shift', gesture: 'drag' },
  { id: 'curve.corner', cat: 'Drawing and editing', label: 'Pencil curve: place a corner point', combo: 'Alt', gesture: 'click' },
  { id: 'spiral.turn', cat: 'Drawing and editing', label: 'Spiral: turn and scale (on the inner handle: reset divergence)', combo: 'Shift', gesture: 'drag the outer handle', group: 'spiral' },
  { id: 'spiral.scale', cat: 'Drawing and editing', label: 'Spiral: scale or divergence (inner click: reset radius)', combo: 'Alt', gesture: 'drag a handle', group: 'spiral' },
  { id: 'arc.gap', cat: 'Drawing and editing', label: 'Arc: keep the gap between start and end', combo: 'Alt', gesture: 'drag a knot' },
  { id: 'arc.whole', cat: 'Drawing and editing', label: 'Arc: make the ellipse whole again', combo: 'Shift', gesture: 'click a knot' },
  { id: 'text.point', cat: 'Drawing and editing', label: 'Text box: back to point text', combo: 'Alt', gesture: 'click the width handle' },
  { id: 'zoom.out', cat: 'Tools', label: 'Zoom tool: zoom out', combo: 'Shift', gesture: 'click' },
  { id: 'zoom.out2', cat: 'Tools', label: 'Zoom tool: zoom out (second key)', combo: 'Alt', gesture: 'click' },
  { id: 'brush.resize', cat: 'Tools', label: 'Liquify: resize the brush', combo: 'Alt', gesture: 'drag' },
  { id: 'tweak.reverse', cat: 'Tools', label: 'Tweak: reverse the effect', combo: 'Shift', gesture: 'drag' },
  { id: 'build.remove', cat: 'Tools', label: 'Shape Builder: remove instead of merge', combo: 'Shift', gesture: 'drag' },
  { id: 'width.slide', cat: 'Tools', label: 'Width tool: slide a width point', combo: 'Alt', gesture: 'drag' },
  { id: 'mesh.delete', cat: 'Tools', label: 'Mesh: delete a mesh line', combo: 'Alt', gesture: 'click a point' },
  { id: 'envelope.free', cat: 'Tools', label: 'Envelope and perspective warp: turn snapping off', combo: 'Ctrl', gesture: 'drag' },
  { id: 'pattern.reset', cat: 'Tools', label: 'Pattern: reset what a handle changes', combo: 'Alt', gesture: 'click a handle' },
  { id: 'artboard.copy', cat: 'Tools', label: 'Artboard: drag out a copy', combo: 'Alt', gesture: 'drag' },
  { id: 'artboard.keep', cat: 'Tools', label: 'Artboard: one axis, keep proportions', combo: 'Shift', gesture: 'drag' },
  { id: 'artboard.center', cat: 'Tools', label: 'Artboard: resize from the center', combo: 'Ctrl', gesture: 'drag' },
];

/** Keys that work while a tool is in use (before the app's own shortcuts see them). */
export interface ToolKey { id: string; cat: string; label: string; keys: string[] }

export const TOOL_KEYS: ToolKey[] = [
  { id: 'node.selectAll', cat: 'Node tool', label: 'Select every node of the selected objects (none to edit: every object)', keys: ['Ctrl+A'] },
  { id: 'handles.selectAll', cat: 'Gradient and mesh tools', label: 'Pick every handle (while one is picked; otherwise every object)', keys: ['Ctrl+A'] },
  { id: 'node.cusp', cat: 'Node tool', label: 'Make nodes sharp', keys: ['Shift+C'] },
  { id: 'node.smooth', cat: 'Node tool', label: 'Make nodes smooth', keys: ['Shift+S'] },
  { id: 'node.symmetric', cat: 'Node tool', label: 'Make nodes symmetric', keys: ['Shift+Y'] },
  { id: 'node.auto', cat: 'Node tool', label: 'Make nodes auto-smooth', keys: ['Shift+A'] },
  { id: 'node.line', cat: 'Node tool', label: 'Make segments straight', keys: ['Shift+L'] },
  { id: 'node.curve', cat: 'Node tool', label: 'Make segments curved', keys: ['Shift+U'] },
  { id: 'node.join', cat: 'Node tool', label: 'Join nodes', keys: ['Shift+J'] },
  { id: 'node.breakApart', cat: 'Node tool', label: 'Break the path at nodes', keys: ['Shift+B'] },
  { id: 'node.joinSeg', cat: 'Node tool', label: 'Join end nodes with a segment', keys: ['Alt+J'] },
  { id: 'node.delSeg', cat: 'Node tool', label: 'Delete the segment between nodes', keys: ['Alt+B'] },
  { id: 'node.insert', cat: 'Node tool', label: 'Insert nodes', keys: ['Insert', '+'] },
  { id: 'artboard.duplicate', cat: 'Artboard tool', label: 'Duplicate the artboard', keys: ['Ctrl+D'] },
  { id: 'brush.smaller', cat: 'Brush tools', label: 'Smaller brush', keys: ['['] },
  { id: 'brush.larger', cat: 'Brush tools', label: 'Larger brush', keys: [']'] },
  { id: 'draw.more', cat: 'While drawing a polygon or star', label: 'One more side or point', keys: ['ArrowUp'] },
  { id: 'draw.less', cat: 'While drawing a polygon or star', label: 'One side or point fewer', keys: ['ArrowDown'] },
];

/** Keys that are part of how the app works and can't be changed: listed so nothing is hidden. */
export const FIXED_INPUTS: [string, string][] = [
  ['Space + drag, middle or right drag', 'Pan the canvas'],
  ['Esc', 'Cancel, leave a group, deselect'],
  ['Enter', 'Finish a path, a shape build or a pattern edit'],
  ['Ctrl+Enter', 'Finish typing text'],
  ['Delete / Backspace', 'In a tool: remove the picked nodes, stops or points'],
  ['Arrows', 'In the Node and Gradient tools: nudge the picked nodes or stops'],
  ['Ctrl+C / Ctrl+X / Ctrl+V', 'Copy, cut and paste (the system clipboard)'],
  ['F2, H, L, Page Up / Down', 'Over the Layers panel: rename, hide, lock, raise, lower'],
];

interface Source { modKeys?: Record<string, string>; keys?: Record<string, string[]> }
let source: () => Source = () => ({});
/** Where the user's changes live (the preferences hand them in). */
export function setBindingSource(fn: () => Source) { source = fn; }

const BY_ID = new Map(MOD_ACTIONS.map((a) => [a.id, a]));
/** The combo an action holds now ('' when it was cleared). */
export function modCombo(id: string): string { return source().modKeys?.[id] ?? BY_ID.get(id)?.combo ?? ''; }

/** Anything saying which modifiers are down: a PointerInfo, or a DOM event. */
export interface ModState { shift?: boolean; ctrl?: boolean; alt?: boolean; shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }

/** Are the action's modifiers all down? */
export function held(id: string, e: ModState): boolean {
  const combo = modCombo(id);
  if (!combo) return false;
  const down: Record<Mod, boolean> = { Ctrl: !!(e.ctrl || e.ctrlKey || e.metaKey), Alt: !!(e.alt || e.altKey), Shift: !!(e.shift || e.shiftKey) };
  return combo.split('+').every((m) => down[m as Mod]);
}

/** Combo string for a keyboard event, e.g. "Ctrl+Shift+K", "Ctrl++", "F2", "Shift+Tab". */
export function comboOf(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  let k = e.key;
  if (k === ' ') k = 'Space';
  if (k.length === 1) {
    if (/[a-z]/i.test(k)) { if (e.shiftKey) parts.push('Shift'); k = k.toUpperCase(); }
    else if (/[0-9]/.test(k) && e.shiftKey) parts.push('Shift'); // digits keep Shift; symbols imply it
  } else if (e.shiftKey && !['Shift', 'Control', 'Alt', 'Meta'].includes(k)) parts.push('Shift');
  // Alt+symbol on some layouts produces dead/other characters: fall back to the physical key.
  if ((e.altKey || e.ctrlKey) && e.code?.startsWith('Digit') && !/[0-9]/.test(k) && k.length === 1 && !'()*^%#!'.includes(k)) k = e.code.slice(5);
  parts.push(k);
  return parts.join('+');
}

const TOOL_BY_ID = new Map(TOOL_KEYS.map((a) => [a.id, a]));
export function toolKeysFor(id: string): string[] { return source().keys?.[id] ?? TOOL_BY_ID.get(id)?.keys ?? []; }
/** Is this key event the tool key `id`? */
export function toolKey(id: string, e: KeyboardEvent): boolean {
  const keys = toolKeysFor(id);
  return !!keys.length && keys.includes(comboOf(e));
}
