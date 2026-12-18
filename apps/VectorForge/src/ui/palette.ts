// Quick search (Inkscape's “?”, Shift+/ in every Forge app): the shared box (packages/controls/src/quicksearch.ts) with
// every command, tool and panel, and the layers and named objects of the document. Recent picks come first.
import { openQuickSearch, type QuickEntry } from '@forge/controls/quicksearch';
import type { Store } from '@forge/drawing/model/store';
import { svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import type { Keymap } from './keymap';
import { displayKey } from './keyname';
import { PREFS, setPrefs } from './prefs';

const KINDS = [{ k: 'all', l: 'All' }, { k: 'action', l: 'Actions' }, { k: 'layer', l: 'Layers' }];

export function commandPalette(keys: Keymap, icons: Record<string, IconName>, store?: Store, kind = 'all') {
  const entries = (): QuickEntry[] => {
    const out: QuickEntry[] = [...keys.actions.values()].map((a) => ({
      label: a.label.replace(/…$/, ''), path: a.cat, key: keys.label(a.id), run: () => keys.run(a.id),
      disabled: a.enabled ? !a.enabled() : false, icon: icons[a.id] ? svgIcon(ICONS[icons[a.id]], 15) : null,
    }));
    // The layers and named objects, deepest last: picking one selects it.
    if (store) {
      const walk = (ids: string[], path: string, depth: number) => {
        for (const id of [...ids].reverse()) {
          const n = store.get(id) as { type: string; name?: string; children?: string[] } | undefined;
          if (!n) continue;
          const named = n.type === 'layer' || !!n.name;
          if (named) out.push({ kind: 'layer', label: n.name || (n.type === 'layer' ? 'Layer' : n.type), path: path || 'Layers', icon: svgIcon(ICONS[n.type === 'layer' ? 'layers' as IconName : 'select' as IconName] ?? '', 14), run: () => store.setSelection([id]) });
          if (n.children && depth < 6) walk(n.children, `${path || 'Layers'} › ${n.name || n.type}`, depth + 1);
        }
      };
      walk(store.doc.root, '', 0);
    }
    return out;
  };
  openQuickSearch({
    entries, kinds: KINDS, kind, show: displayKey, searchIcon: svgIcon(ICONS.search, 14),
    placeholder: 'Search commands, tools, panels and layers…',
    recent: { get: () => PREFS.paletteRecent ?? [], set: (r) => setPrefs({ paletteRecent: r }) },
  });
}
