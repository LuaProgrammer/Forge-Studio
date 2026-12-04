import { Docs } from '../core/documents';
import { P } from '../core/model/project';
import { safeName } from '../core/util';
import { KINDS, saveFile } from './files';
import { projectJSON } from './persistence';
import { toast } from '../ui/components/toast';


export async function saveProject() {
  const json = JSON.stringify(projectJSON()), name = safeName(P.name) + '.mfproj';
  try {
    const saved = await saveFile('Save project', name, new Blob([json], { type: KINDS.project.mime }), KINDS.project);
    if (!saved) return;
    Docs.markSaved(saved);
    toast('Saved ' + saved);
  } catch (e) { console.error(e); toast('Could not save the project: ' + (e as Error).message, 3000); }
}
