// The update button in the menu bar and Help › Check for updates.
import { updateNotice } from '@forge/controls/updates';
import { native } from '@forge/desktop';
import { Prefs, setPrefs } from '../state/prefs';
import { toast } from '../ui/components/toast';

export const updates = updateNotice({
  app: 'MotionForge', version: __APP_VERSION__, get: () => (native() ? Prefs : { updateCheck: false }), set: setPrefs, toast: (t) => toast(t),
  open: async (url) => { const n = native(); if (n) await n.os.open(url); else window.open(url, '_blank', 'noopener'); return true; },
});
