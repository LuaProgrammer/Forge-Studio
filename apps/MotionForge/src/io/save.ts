// File › Save, Save As and Save a Copy (as in VectorForge): Save writes back to the file it came from; every save
// also leaves a copy in the app (Home › Projects).
import { Docs } from '../core/documents';
import { commit } from '../core/history';
import { P } from '@forge/motion/core/model/project';
import { safeName, uid } from '@forge/motion/core/util';
import { toast } from '../ui/components/toast';
import { notify } from '../ui/notify';
import { UI } from '../ui/ui';
import { KINDS, baseName, revealPath, saveAsFile, writePath } from './files';
import { native } from '@forge/desktop';
import { noteActive } from './note-recent';
import { projectJSON, saveProjectCopy } from './persistence';
import { gatherFonts } from './project-fonts';

const fileOf = (id?: string) => new Blob([JSON.stringify(projectJSON(P, id ?? Docs.cur()?.uid, true))], { type: KINDS.project.mime });

/** A "Saved …" message; in the exe it can open the folder or copy the path. */
function saved(msg: string, path: string | null) {
  if (!path || !native()) { toast(msg); return; }
  notify(msg, 'ok', { actions: [
    { label: 'Open folder', icon: 'folderOpen', title: `Show ${path} in its folder`, run: () => void revealPath(path) },
    { label: 'Copy path', icon: 'copy', title: 'Copy the path to the clipboard', run: () => void navigator.clipboard?.writeText(path) },
  ] });
}
const failed = (e: unknown) => { console.error(e); toast('Could not save the project: ' + (e as Error).message, 3000); };

function done(path: string, name: string) {
  Docs.markSaved(path, name);
  void saveProjectCopy(P, Docs.cur().uid);
  noteActive();
}

export async function saveProject() {
  const d = Docs.cur();
  if (!d || Docs.home) return;
  try {
    await gatherFonts(P.layers);
    if (d.filePath && await writePath(d.filePath, fileOf())) {
      done(d.filePath, baseName(d.filePath));
      saved('Saved ' + baseName(d.filePath), d.filePath);
      return;
    }
  } catch (e) { failed(e); return; }
  await saveProjectAs();
}

export async function saveProjectAs() {
  const d = Docs.cur();
  if (!d || Docs.home) return;
  try {
    await gatherFonts(P.layers);
    const got = await saveAsFile('Save As', safeName(P.name) + '.mfproj', fileOf(), KINDS.project);
    if (!got) return;
    // The composition takes the file's name (and the file gets it too).
    const name = got.name.replace(/\.(mfproj|json)$/i, '');
    if (got.path && name !== P.name && safeName(P.name) !== name) { P.name = name; commit('Rename'); await writePath(got.path, fileOf()); UI.refreshAll(); }
    if (got.path) done(got.path, got.name); else { Docs.markSaved('', got.name); void saveProjectCopy(P, d.uid); noteActive(); }
    saved('Saved ' + got.name, got.path);
  } catch (e) { failed(e); }
}

/** A copy elsewhere; the open composition stays tied to its own file. */
export async function saveCopy() {
  if (!Docs.cur() || Docs.home) return;
  try {
    await gatherFonts(P.layers);
    const got = await saveAsFile('Save a Copy', safeName(P.name) + '_copy.mfproj', fileOf(uid('D') + Math.random().toString(36).slice(2, 7)), KINDS.project);
    if (got) saved('Saved a copy: ' + got.name, got.path);
  } catch (e) { failed(e); }
}
