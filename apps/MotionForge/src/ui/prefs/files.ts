// Preferences › Files.
import { native } from '../../io/neutralino';
import { registerFileTypes } from '../../io/nativehelper';
import { setProjectIcon } from '../../io/project-icon';
import { h } from '../../core/util';
import { toast } from '../components/toast';
import { clearRecents } from '../../io/recents';
import { Prefs, setPrefs } from '../../state/prefs';
import { check, heading, hint, row } from './rows';

export function filesPane(): HTMLElement[] {
  const out: HTMLElement[] = [
    heading('Files'),
    check('Show the Home page when MotionForge starts', () => Prefs.startScreen, (v) => setPrefs({ startScreen: v }), 'Your open tabs are kept either way'),
    check('Save fonts inside project files', () => Prefs.embedFonts, (v) => setPrefs({ embedFonts: v }), 'A .mfproj then looks the same on a computer without your fonts. Only share fonts whose license allows it.'),
    row('Recent files', h('button', { class: 'btn sm', onclick: () => void clearRecents().then(() => toast('Recent files cleared')) }, 'Clear recent files')),
  ];
  // The exe only: double-clicking a project in Explorer opens it here.
  if (native()) out.push(row('Project files', h('button', { class: 'btn sm', onclick: async () => { const ok = await registerFileTypes(); if (ok) await setProjectIcon(); toast(ok ? '.mfproj files now open with MotionForge' : 'Could not set up the file type', 2600); } }, 'Open .mfproj files with MotionForge')));
  else out.push(hint('MotionForge.exe can also be set to open .mfproj files.'));
  return out;
}
