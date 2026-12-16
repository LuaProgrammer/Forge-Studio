// Foldable, sortable panel sections: the suite's (@forge/controls/sections), remembered in this app's preferences.
import { setSectionMemory } from '@forge/controls/sections';
import { PREFS, setPrefs } from './ui-prefs';

setSectionMemory(() => PREFS, setPrefs);
export * from '@forge/controls/sections';
