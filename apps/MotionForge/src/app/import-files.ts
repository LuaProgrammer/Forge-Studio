import { openDialog, type FileKind } from '../io/files';
import { Importer } from '../io/importer';
import { siblingFiles } from '../model3d/siblings';


/* File › Import (and the Replace buttons): pick files and hand them to the importer */
export async function importFiles(title: string, kind: FileKind, replaceLayer: string | null = null) {
  const picked = await openDialog(title, kind, !replaceLayer);
  if (!picked.length) return;
  const files = picked.map((p) => p.file);
  // In the exe a 3D model's textures are fetched from its folder.
  for (const p of picked) files.push(...await siblingFiles(p.file, p.path, files));
  Importer.replaceFor = replaceLayer;
  await Importer.files(files);
}
