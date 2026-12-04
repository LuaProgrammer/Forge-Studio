// The command table seen the way the shared menus expect it (ui/keys.ts).
import { CMDS, runCmd } from './commands';
import { KeyMap } from './keymap';
import type { Keymap } from '../ui/keys';

export const commandKeys: Keymap = {
  actions: {
    get(id) {
      const c = CMDS[id];
      return c?.run ? { label: c.label, run: () => runCmd(id), enabled: c.enabled, check: c.checked } : undefined;
    },
  },
  label: (id) => KeyMap.label(id),
  run: (id) => runCmd(id),
};
