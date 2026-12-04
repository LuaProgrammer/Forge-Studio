// Preferences › Files.
import { native } from '../../io/neutralino';
import { registerFileTypes } from '../../io/nativehelper';
import { h } from '../../core/util';
import { toast } from '../components/toast';
import { heading, hint, row } from './rows';

export function filesPane(): HTMLElement[] {
  const out: HTMLElement[] = [heading('Files')];
  // The exe only: double-clicking a project in Explorer opens it here.
  if (native()) out.push(row('Project files', h('button', { class: 'btn sm', onclick: async () => toast(await registerFileTypes() ? '.mfproj files now open with MotionForge' : 'Could not set up the file type', 2600) }, 'Open .mfproj files with MotionForge')));
  else out.push(hint('File settings of the desktop app (MotionForge.exe) show here.'));
  return out;
}
