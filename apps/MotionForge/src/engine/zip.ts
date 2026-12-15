// ZIP files (stored, not compressed: PNGs already are), written by the Rust engine (wasm-engine/src/zip.rs).
import { ZipWriter } from './pkg/wasm_engine';

export interface ZipEntry { name: string; data: Uint8Array }

/** A moment as MS-DOS time and date. */
function stamp(when: Date): [number, number] {
  const time = ((when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1)) & 0xffff;
  const date = (((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate()) & 0xffff;
  return [time, date];
}
export function zipBytes(files: ZipEntry[], when = new Date()): Uint8Array {
  const zip = new ZipWriter(...stamp(when));
  for (const f of files) zip.add(f.name, f.data);
  return zip.finish();
}
/** The same as a Blob, handed over in pieces, so the whole archive is never held in memory here. */
export function makeZip(files: ZipEntry[]): Blob {
  const zip = new ZipWriter(...stamp(new Date())), parts: Blob[] = [];
  let held = 0;
  for (const f of files) { zip.add(f.name, f.data); held += f.data.length; if (held > 16 << 20) { parts.push(new Blob([zip.take() as BlobPart])); held = 0; } }
  return new Blob([...parts, zip.finish() as BlobPart], { type: 'application/zip' });
}
export async function blobBytes(b: Blob) { return new Uint8Array(await b.arrayBuffer()); }
