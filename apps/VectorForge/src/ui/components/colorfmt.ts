// Color formats (the suite's), remembered in VectorForge's preferences.
import { setColorMemory } from '@forge/controls/colorformat';
import { PREFS, setPrefs } from '../prefs';

setColorMemory(() => PREFS, (p, quiet) => setPrefs(p as Partial<typeof PREFS>, quiet));
export * from '@forge/controls/colorformat';
