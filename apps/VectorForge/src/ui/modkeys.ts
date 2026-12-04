// Changing a modifier key (core/bindings.ts): stored in the preferences, only where it differs from the default.
import { MOD_ACTIONS, modCombo } from '../core/bindings';
import { PREFS, setPrefs } from './prefs';

/** Give an action a new modifier combo ('' clears it). Within a group (the wheel, node clicks…) two can't share one: they swap. */
export function setModCombo(id: string, combo: string) {
  const action = MOD_ACTIONS.find((a) => a.id === id);
  if (!action) return;
  const next: Record<string, string> = { ...PREFS.modKeys };
  const before = modCombo(id);
  next[id] = combo;
  if (combo && action.group) for (const other of MOD_ACTIONS) if (other.id !== id && other.group === action.group && modCombo(other.id) === combo) next[other.id] = before;
  for (const a of MOD_ACTIONS) if (next[a.id] === a.combo) delete next[a.id];
  setPrefs({ modKeys: Object.keys(next).length ? next : undefined });
}
