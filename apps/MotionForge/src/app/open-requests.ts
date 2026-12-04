// Projects opened from Explorer: the ones MotionForge.exe was started with, and ones double-clicked while it runs.
import { readPath } from '../io/files';
import { Importer } from '../io/importer';
import { launchFiles, watchOpenRequests } from '../io/nativehelper';
import { toast } from '../ui/components/toast';

async function open(path: string) {
  const file = await readPath(path);
  if (!file) return toast(`Could not read ${path}`, 3000);
  await Importer.files([file]);
}

export async function openProjectsFromWindows() {
  for (const p of launchFiles()) await open(p);
  await watchOpenRequests(open);
}
