// Projects opened from Explorer: the ones MotionForge.exe was started with, and ones double-clicked while it runs.
import { openPath } from './open';
import { readPath } from '../io/files';
import { launchFiles, watchOpenRequests } from '../io/nativehelper';
import { refreshProjectIcon } from '../io/project-icon';
import { toast } from '../ui/components/toast';

async function open(path: string) {
  const file = await readPath(path);
  if (!file) return toast(`Could not read ${path}`, 3000);
  await openPath(file, path);
}

export async function openProjectsFromWindows() {
  for (const p of launchFiles()) await open(p);
  void refreshProjectIcon();
  await watchOpenRequests(open);
}
