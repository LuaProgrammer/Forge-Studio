// File › Open and File › Import: choose files with the system's dialog, then hand them to the importer.
import { openFiles, type FileKind } from '../io/files';
import { Importer } from '../io/importer';

export async function importFiles(title: string, kind: FileKind, replaceLayer: string | null = null) {
  const files = await openFiles(title, kind, !replaceLayer);
  if (!files.length) return;
  Importer.replaceFor = replaceLayer;
  await Importer.files(files);
}
