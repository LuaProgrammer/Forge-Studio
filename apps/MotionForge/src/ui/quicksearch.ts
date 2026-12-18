// Quick search (Shift+/ in every Forge app): the shared box (packages/controls/src/quicksearch.ts) with every command and
// tool, and the layers of the composition (picking one selects it). Recent picks come first.
import { displayKey } from '@forge/controls/shortcuts';
import { openQuickSearch, type QuickEntry } from '@forge/controls/quicksearch';
import { KeyMap } from '../app/keymap';
import { CMDS, runCmd } from '../app/commands';
import { selectLayer } from '../core/layer-ops';
import { P } from '@forge/motion/core/model/project';
import { MODK } from '@forge/motion/core/util';
import { Prefs, savePrefs } from '../state/prefs';
import { iconEl } from './icons';

const KINDS = [{ k: 'all', l: 'All' }, { k: 'action', l: 'Actions' }, { k: 'layer', l: 'Layers' }];

export function quickSearch(kind = 'all') {
  const entries = (): QuickEntry[] => {
    const acts = KeyMap.actions() as Record<string, { label: string; group: string; run: () => void }>;
    const out: QuickEntry[] = Object.entries(acts).map(([id, a]) => {
      const c = (CMDS as Record<string, { icon?: string; enabled?: () => boolean }>)[id];
      return { label: a.label.replace(/…$/, ''), path: a.group, key: KeyMap.get(id)[0], run: () => (c ? runCmd(id) : a.run()), disabled: c?.enabled ? !c.enabled() : false, icon: c?.icon ? iconEl(c.icon, 15) : null };
    });
    const byId = new Map(((P?.layers ?? []) as { id: string; name: string; parent: string | null }[]).map((L) => [L.id, L]));
    for (const L of byId.values()) {
      const path: string[] = []; let up = L.parent ? byId.get(L.parent) : undefined;
      for (let i = 0; up && i < 20; i++) { path.unshift(up.name); up = up.parent ? byId.get(up.parent) : undefined; }
      out.push({ kind: 'layer', label: L.name, path: ['Layers', ...path].join(' › '), icon: iconEl('layers', 14), run: () => selectLayer(L.id) });
    }
    return out;
  };
  openQuickSearch({
    entries, kinds: KINDS, kind, searchIcon: iconEl('search', 14),
    show: (k) => displayKey(k).replace(/Ctrl/g, MODK),
    placeholder: 'Search commands, tools and layers…',
    recent: { get: () => Prefs.quickRecent || [], set: (r) => { Prefs.quickRecent = r; savePrefs(); } },
  });
}
