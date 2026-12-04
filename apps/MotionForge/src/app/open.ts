// Every way into a composition: File › Open, recent files, saved projects, files from Explorer.
import { Docs } from '../core/documents';
import { KINDS, baseName, openDialog, readPath } from '../io/files';
import { Importer } from '../io/importer';
import { native } from '../io/neutralino';
import { loadProjectCopy, openProjectObj } from '../io/persistence';
import { loadRecentCopy, removeRecent, type RecentDoc } from '../io/recents';
import { confirmBox } from '../ui/components/dialog';
import { toast } from '../ui/components/toast';

/** Open a file: a project in its tab, a picture or SVG as a new composition of its size. */
export async function openPath(file: File, path: string | null) {
  // Already open (a tab that's just behind the others): go to it instead of opening a second copy.
  const open = path ? Docs.findOpen({ path }) : -1;
  if (open >= 0) { Docs.reveal(open); toast(`${baseName(path!)} is already open`); return; }
  await Importer.files([file], undefined, { path, asNew: true });
}

export async function openFileDialog() {
  for (const got of await openDialog('Open', KINDS.openable, true)) await openPath(got.file, got.path);
}

/** From the Recent tab or File › Open Recent: its tab if it's open, else its file, else the copy kept with it. */
export async function openRecent(r: RecentDoc) {
  const i = Docs.findOpen({ uid: r.id, path: r.path });
  if (i >= 0) { Docs.reveal(i); return; }
  if (r.path) {
    const f = await readPath(r.path);
    if (f) { await openPath(f, r.path); return; }
  }
  const copy = await loadRecentCopy(r.id);
  if (copy) {
    if (r.path && native()) toast(`${baseName(r.path)} can’t be read, so this is the copy kept by the app`, 3000);
    await openProjectObj({ ...JSON.parse(copy), uid: r.id }, { path: r.path ?? null, name: r.path ? baseName(r.path) : null });
    return;
  }
  if (await confirmBox('Recent file', `“${r.name}” can’t be found any more. Remove it from the recent files?`, 'Remove')) await removeRecent(r.id);
}

/** Home › Projects. */
export async function openStoredProject(name: string) {
  const text = await loadProjectCopy(name);
  if (!text) { toast(`Could not open ${name}`); return; }
  try { await openProjectObj(JSON.parse(text)); toast(`Opened ${name}`); } catch (e) { toast(`Could not open ${name}: ${(e as Error).message}`, 3000); }
}
