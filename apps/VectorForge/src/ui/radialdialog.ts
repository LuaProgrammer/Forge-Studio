// Extensions › Roblox › Radial Menu…: the Radial Menu Generator. It makes (or, from Properties, edits) a live radial
// menu (core/radialmenu.ts) with a live result on the canvas; OK keeps it as one undo step, Cancel takes it back.
// Built from the app's own form components (the extension UI kit), like every other generator window.
import type { Editor } from '../core/editor';
import { createRadialMenu, defaultRadialMenu, defaultSubRing, DEFAULT_ICONS, isRadialMenu, menuRadius, setRadialIconSource, iconParts, updateRadialMenu, type RadialMenuSpec, type SubRing } from '@forge/drawing/radialmenu';
import { extDialog } from './userext';
import type { ExtField } from './extui';
import { ICONS, type IconName } from './icons';
import { PREFS, setPrefs } from './prefs';

// The generator draws the app's own icons into the slices.
setRadialIconSource((name) => (name in ICONS ? iconParts(ICONS[name as IconName]) : null));

type V = Record<string, unknown>;
const RINGS = 3;

/** The dialog's values from a recipe. */
function toValues(sp: RadialMenuSpec): V {
  const v: V = {
    count: sp.count, startAngle: sp.startAngle, sweep: sp.sweep, radii: { w: sp.inner, h: sp.outer }, gap: sp.gap,
    corners: [sp.cornerOuter, sp.cornerInner], fill: sp.fill, stroke: sp.stroke.type === 'solid' ? { color: sp.stroke.color, alpha: sp.stroke.alpha ?? 1 } : { color: '#4c8dff', alpha: 0 }, strokeWidth: sp.strokeWidth,
    icons: sp.icons, labels: sp.labels, badges: sp.badges, orient: sp.orient, place: Math.round(sp.place * 100),
    iconSize: sp.iconSize, iconColor: sp.iconColor, labelSize: sp.labelSize, labelColor: sp.labelColor, font: sp.font, fontWeight: String(sp.fontWeight),
    badgeSize: sp.badgeSize, badgeFill: sp.badgeFill, badgeColor: sp.badgeColor,
    labelText: Array.from({ length: sp.count }, (_, i) => sp.slices[i]?.label ?? `Item ${i + 1}`).join('\n'),
    badgeText: Array.from({ length: sp.count }, (_, i) => sp.slices[i]?.badge ?? String(i + 1)).join('\n'),
    iconList: Array.from({ length: Math.max(sp.count, 24) }, (_, i) => sp.slices[i]?.icon ?? DEFAULT_ICONS[i % DEFAULT_ICONS.length]),
    iconSlice: 1, iconPick: sp.slices[0]?.icon ?? DEFAULT_ICONS[0],
    isolate: sp.isolate, isolateContents: sp.isolateContents,
    highlight: sp.highlight ?? 0, highlightFill: sp.highlightFill ?? { type: 'solid', color: '#4c8dff', alpha: 0.95 },
    highlightStroke: sp.highlightStroke?.type === 'solid' ? { color: sp.highlightStroke.color, alpha: sp.highlightStroke.alpha ?? 1 } : { color: '#ffffff', alpha: 0 }, highlightLift: sp.highlightLift ?? 8,
  };
  for (let k = 0; k < RINGS; k++) {
    const r = sp.rings[k], d = r ?? defaultSubRing({ side: k % 2 ? 'inner' : 'outer', count: k ? 8 : 12, thickness: k % 2 ? 30 : 46 });
    const cnt = d.kind === 'aligned' ? sp.count : d.count;
    Object.assign(v, { [`r${k}contents`]: !!d.contents, [`r${k}icons`]: d.icons !== false, [`r${k}labels`]: d.labels !== false,
      [`r${k}labelText`]: Array.from({ length: cnt }, (_, i) => d.labelList?.[i] ?? `Sub ${i + 1}`).join('\n'),
      [`r${k}iconList`]: Array.from({ length: 64 }, (_, i) => d.iconList?.[i] ?? DEFAULT_ICONS[(i + 3) % DEFAULT_ICONS.length]), [`r${k}iconSlice`]: 1, [`r${k}iconPick`]: d.iconList?.[0] ?? DEFAULT_ICONS[3] });
    Object.assign(v, { [`r${k}on`]: !!r, [`r${k}kind`]: d.kind, [`r${k}side`]: d.side, [`r${k}size`]: { w: d.thickness, h: d.distance }, [`r${k}count`]: d.count, [`r${k}start`]: d.startAngle, [`r${k}sweep`]: d.sweep, [`r${k}slice`]: d.slice + 1 });
  }
  return v;
}

/** A recipe from the dialog's values. */
function toSpec(v: V): RadialMenuSpec {
  const n = Math.max(1, Math.round(Number(v.count) || 1));
  const lines = (k: string) => String(v[k] ?? '').split('\n');
  const labels = lines('labelText'), badges = lines('badgeText'), icons = (v.iconList as string[]) ?? [];
  const radii = v.radii as { w: number; h: number }, corners = v.corners as [number, number];
  const rings: SubRing[] = [];
  for (let k = 0; k < RINGS; k++) {
    if (!v[`r${k}on`]) continue;
    const sz = v[`r${k}size`] as { w: number; h: number };
    rings.push({ contents: !!v[`r${k}contents`], icons: !!v[`r${k}icons`], labels: !!v[`r${k}labels`], labelList: String(v[`r${k}labelText`] ?? '').split('\n'), iconList: [...((v[`r${k}iconList`] as string[]) ?? [])],
      kind: v[`r${k}kind`] as SubRing['kind'], side: v[`r${k}side`] as SubRing['side'], thickness: Math.max(1, sz.w), distance: Math.max(0, sz.h), count: Math.max(1, Math.round(Number(v[`r${k}count`]))), startAngle: Number(v[`r${k}start`]), sweep: Number(v[`r${k}sweep`]), slice: Math.max(0, Math.round(Number(v[`r${k}slice`])) - 1) });
  }
  return defaultRadialMenu({
    count: n, startAngle: Number(v.startAngle), sweep: Number(v.sweep), inner: Math.max(0, Math.min(radii.w, radii.h - 1)), outer: Math.max(radii.h, 2), gap: Number(v.gap),
    cornerOuter: Math.max(0, corners[0]), cornerInner: Math.max(0, corners[1]), fill: v.fill as RadialMenuSpec['fill'], stroke: (v.stroke as { color: string; alpha: number }).alpha > 0 ? { type: 'solid', color: (v.stroke as { color: string }).color, alpha: (v.stroke as { alpha: number }).alpha } : { type: 'none' }, strokeWidth: Number(v.strokeWidth),
    icons: !!v.icons, labels: !!v.labels, badges: !!v.badges, orient: v.orient as RadialMenuSpec['orient'], place: Number(v.place) / 100,
    iconSize: Number(v.iconSize), iconColor: String(v.iconColor), labelSize: Number(v.labelSize), labelColor: String(v.labelColor), font: String(v.font), fontWeight: Number(v.fontWeight),
    badgeSize: Number(v.badgeSize), badgeFill: String(v.badgeFill), badgeColor: String(v.badgeColor),
    slices: Array.from({ length: n }, (_, i) => ({ label: labels[i] ?? `Item ${i + 1}`, badge: badges[i] ?? String(i + 1), icon: icons[i] ?? DEFAULT_ICONS[i % DEFAULT_ICONS.length] })),
    rings, isolate: !!v.isolate, isolateContents: !!v.isolateContents,
    highlight: Math.max(0, Math.round(Number(v.highlight) || 0)), highlightFill: v.highlightFill as RadialMenuSpec['fill'], highlightLift: Number(v.highlightLift) || 0,
    highlightStroke: (v.highlightStroke as { alpha: number }).alpha > 0 ? { type: 'solid', color: (v.highlightStroke as { color: string }).color, alpha: (v.highlightStroke as { alpha: number }).alpha } : { type: 'none' },
  });
}

/** The recipe a new menu starts from: the last one made (Preferences), else the default. */
const lastSpec = () => defaultRadialMenu({ ...((PREFS.radialMenu as Partial<RadialMenuSpec> | undefined) ?? {}), isolate: false });

/** Open the generator: a new menu, or `editId`'s menu. */
export function radialDialog(ed: Editor, editId?: string) {
  const s = ed.store;
  const editing = editId && isRadialMenu(s.get(editId)) ? editId : null;
  const start = editing ? (s.get(editing) as { radialMenu: RadialMenuSpec }).radialMenu : lastSpec();
  const values = toValues(start);
  const cx = Math.round(s.doc.width / 2), cy = Math.round(s.doc.height / 2);
  const on = (k: string) => (v: V) => !!v[k];
  const ringFields = (k: number): ExtField => ({ type: 'group', label: `Sub ring ${k + 1}`, icon: 'radial', collapsed: k > 0, fields: [
    { type: 'toggle', key: `r${k}on`, label: 'On' },
    { type: 'segmented', key: `r${k}kind`, label: 'Slices', enabled: on(`r${k}on`), options: [
      { value: 'own', label: 'Own count', title: 'Its own number of slices, start and sweep' },
      { value: 'aligned', label: 'Aligned', title: 'The same slices as the main ring, at another radius' },
      { value: 'flyout', label: 'Fly-out', title: 'Spread under one slice of the main ring, like a nested menu' }] },
    { type: 'segmented', key: `r${k}side`, label: 'Side', enabled: on(`r${k}on`), options: [{ value: 'outer', label: 'Outside' }, { value: 'inner', label: 'Inside' }] },
    { type: 'size', key: `r${k}size`, label: 'Thickness · distance', labels: ['Thick', 'Dist'], min: 0, suffix: 'px', enabled: on(`r${k}on`) },
    { type: 'row', fields: [
      { type: 'number', key: `r${k}count`, integer: true, label: 'Count', min: 1, max: 64, enabled: on(`r${k}on`), visible: (v) => v[`r${k}kind`] !== 'aligned' },
      { type: 'number', key: `r${k}slice`, integer: true, label: 'Under slice', min: 1, max: 64, enabled: on(`r${k}on`), visible: (v) => v[`r${k}kind`] === 'flyout' },
    ] },
    { type: 'toggle', key: `r${k}contents`, label: 'Icons and labels in its slices', enabled: on(`r${k}on`) },
    { type: 'row', visible: on(`r${k}contents`), fields: [
      { type: 'check', key: `r${k}icons`, label: 'Icons', enabled: on(`r${k}on`) },
      { type: 'check', key: `r${k}labels`, label: 'Labels', enabled: on(`r${k}on`) },
    ] },
    { type: 'row', visible: (v) => !!v[`r${k}contents`] && !!v[`r${k}icons`], fields: [
      { type: 'number', key: `r${k}iconSlice`, integer: true, label: 'Slice', min: 1, max: 64, onChange: (x, v, ui) => ui.set(`r${k}iconPick`, (v[`r${k}iconList`] as string[])[Math.max(0, Math.round(Number(x)) - 1)] ?? 'star') },
      { type: 'icon', key: `r${k}iconPick`, label: 'Icon', onChange: (x, v) => { const l = [...(v[`r${k}iconList`] as string[])]; l[Math.max(0, Math.round(Number(v[`r${k}iconSlice`])) - 1)] = String(x); v[`r${k}iconList`] = l; } },
    ] },
    { type: 'textarea', key: `r${k}labelText`, label: 'Labels (a line each)', rows: 3, visible: (v) => !!v[`r${k}contents`] && !!v[`r${k}labels`] },
    { type: 'note', key: `r${k}iconList`, visible: () => false },
    { type: 'row', visible: (v) => v[`r${k}kind`] === 'own', fields: [
      { type: 'number', key: `r${k}start`, label: 'Start', min: -360, max: 360, suffix: '°', enabled: on(`r${k}on`) },
      { type: 'number', key: `r${k}sweep`, label: 'Sweep', min: 1, max: 360, suffix: '°', enabled: on(`r${k}on`) },
    ] },
  ] });
  const fields: ExtField[] = [
    { type: 'tabs', tabs: [
      { label: 'Ring', icon: 'radial', fields: [
        { type: 'slider', key: 'count', integer: true, label: 'Slices', min: 2, max: 24, title: 'Every slice has the same width' },
        { type: 'row', fields: [
          { type: 'angle', key: 'startAngle', label: 'Start', title: '0° is 12 o’clock; slices go clockwise' },
          { type: 'number', key: 'sweep', label: 'Sweep', min: 10, max: 360, suffix: '°', title: '360° for a full ring' },
        ] },
        { type: 'size', key: 'radii', label: 'Radius', labels: ['Inner', 'Outer'], min: 0, suffix: 'px' },
        { type: 'slider', key: 'gap', label: 'Gap', min: 0, max: 40, step: 0.5, suffix: 'px', title: 'Space between slices (parallel edges)' },
        { type: 'pair', key: 'corners', label: 'Corners (all slices)', labels: ['Outer', 'Inner'], linked: false, min: 0, suffix: 'px', title: 'The same corners on every slice; link them to change both together' },
        { type: 'paint', key: 'fill', label: 'Fill' },
        { type: 'row', fields: [
          { type: 'color', key: 'stroke', label: 'Stroke', alpha: true },
          { type: 'number', key: 'strokeWidth', label: 'Width', min: 0, max: 40, step: 0.5, suffix: 'px' },
        ] },
        { type: 'group', label: 'Highlighted slice (hover / selected mockup)', icon: 'target', collapsed: true, fields: [
          { type: 'row', fields: [
            { type: 'number', key: 'highlight', integer: true, label: 'Slice', min: 0, max: 64, title: '0: none' },
            { type: 'number', key: 'highlightLift', label: 'Moves out', min: 0, max: 80, suffix: 'px' },
          ] },
          { type: 'paint', key: 'highlightFill', label: 'Fill', enabled: (v) => Number(v.highlight) > 0 },
          { type: 'color', key: 'highlightStroke', label: 'Stroke', alpha: true, enabled: (v) => Number(v.highlight) > 0 },
        ] },
      ] },
      { label: 'Contents', icon: 'text', fields: [
        { type: 'row', fields: [
          { type: 'toggle', key: 'icons', label: 'Icons' },
          { type: 'toggle', key: 'labels', label: 'Labels' },
          { type: 'toggle', key: 'badges', label: 'Keybind badges' },
        ] },
        { type: 'segmented', key: 'orient', label: 'Orientation', options: [
          { value: 'upright', label: 'Upright', title: 'Contents stay level (default)' },
          { value: 'follow', label: 'Follow slice', title: 'Contents turn with their slice (up = outward)' },
          { value: 'readable', label: 'Readable', title: 'Turn with the slice, but never upside down' }] },
        { type: 'slider', key: 'place', integer: true, label: 'Position (inner → outer)', min: 0, max: 100, suffix: '%' },
        { type: 'group', label: 'Icons', icon: 'star', visible: on('icons'), fields: [
          { type: 'row', fields: [
            { type: 'number', key: 'iconSize', label: 'Size', min: 4, max: 200, suffix: 'px' },
            { type: 'color', key: 'iconColor', label: 'Color' },
          ] },
          { type: 'row', fields: [
            { type: 'number', key: 'iconSlice', integer: true, label: 'Slice', min: 1, max: 64, onChange: (x, v, ui) => ui.set('iconPick', (v.iconList as string[])[Math.max(0, Math.round(Number(x)) - 1)] ?? 'star') },
            { type: 'icon', key: 'iconPick', label: 'Icon', onChange: (x, v) => { const l = [...(v.iconList as string[])]; l[Math.max(0, Math.round(Number(v.iconSlice)) - 1)] = String(x); v.iconList = l; } },
          ] },
        ] },
        { type: 'group', label: 'Labels', icon: 'text', visible: on('labels'), fields: [
          { type: 'textarea', key: 'labelText', label: 'One per slice (a line each)', rows: 4 },
          { type: 'row', fields: [
            { type: 'number', key: 'labelSize', label: 'Size', min: 4, max: 120, suffix: 'px' },
            { type: 'select', key: 'fontWeight', label: 'Weight', options: [['400', 'Regular'], ['600', 'Semibold'], ['700', 'Bold'], ['800', 'Heavy']] },
            { type: 'color', key: 'labelColor', label: 'Color' },
          ] },
          { type: 'font', key: 'font', label: 'Font' },
        ] },
        { type: 'group', label: 'Keybind badges', icon: 'keyboard', visible: on('badges'), fields: [
          { type: 'textarea', key: 'badgeText', label: 'One per slice (1, 2, Q, E…)', rows: 3 },
          { type: 'row', fields: [
            { type: 'number', key: 'badgeSize', label: 'Size', min: 6, max: 80, suffix: 'px' },
            { type: 'color', key: 'badgeFill', label: 'Back' },
            { type: 'color', key: 'badgeColor', label: 'Text' },
          ] },
        ] },
      ] },
      { label: 'Sub rings', icon: 'radial', fields: [
        { type: 'note', text: 'Rings inside or outside the main one: with their own slices, aligned to the main slices, or flying out under one slice. Same corners as the main ring.' },
        ...Array.from({ length: RINGS }, (_, k) => ringFields(k)),
      ] },
      { label: 'Roblox', icon: 'iconBox', fields: [
        { type: 'toggle', key: 'isolate', label: 'Isolate slice', title: 'Only the first slice, in a square the size of the whole menu' },
        { type: 'check', key: 'isolateContents', label: 'Keep its icon, label and badge', enabled: on('isolate') },
        { type: 'note', text: (v) => { const sp = toSpec(v), R = Math.ceil(menuRadius(sp)); return `Export the menu while isolated: a ${R * 2} × ${R * 2} px square with the menu’s center in its middle. In Roblox, copy the ImageLabel ${sp.count} times and set Rotation = ${+(sp.sweep / sp.count).toFixed(3)} × i (i = 0…${sp.count - 1}); it turns around its center, so no positions to work out.`; } },
      ] },
    ] },
  ];
  // Start every field at the recipe's value (the one list not shown as a field rides along hidden).
  fields.push({ type: 'note', key: 'iconList', value: values.iconList, visible: () => false });
  const seed = (list: ExtField[]) => { for (const f of list) { if (f.key && f.key in values) f.value = values[f.key]; if (f.fields) seed(f.fields); if (f.tabs) f.tabs.forEach((t) => seed(t.fields)); } };
  seed(fields);
  let id = editing;
  extDialog(ed, {
    title: editing ? 'Radial Menu' : 'Radial Menu Generator',
    icon: 'radial',
    okLabel: editing ? 'OK' : 'Make',
    live: true,
    absolute: true,
    wide: true,
    fields,
    run: (v) => {
      const sp = toSpec(v);
      // A menu already kept (made, then the window was left and other work followed) is changed in place.
      if (editing) updateRadialMenu(s, editing, sp);
      else if (id && isRadialMenu(s.get(id))) updateRadialMenu(s, id, sp);
      else { id = createRadialMenu(s, sp, cx, cy); s.setSelection([id]); }
    },
    onOk: (v) => { const sp = toSpec(v); setPrefs({ radialMenu: { ...sp, slices: [], isolate: false } }); if (id && s.get(id)) s.setSelection([id]); },
  });
}
