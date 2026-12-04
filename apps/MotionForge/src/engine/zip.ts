// ZIP files (stored, not compressed: PNGs already are), written by the Rust engine (wasm-engine/src/zip.rs).
import { ZipWriter } from './pkg/wasm_engine';

export interface ZipEntry { name: string; data: Uint8Array }

export function zipBytes(files: ZipEntry[], when = new Date()): Uint8Array {
  const time = ((when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1)) & 0xffff;
  const date = (((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate()) & 0xffff;
  const zip = new ZipWriter(time, date);
  for (const f of files) zip.add(f.name, f.data);
  return zip.finish();
}
export const makeZip = (files: ZipEntry[]) => new Blob([zipBytes(files) as BlobPart], { type: 'application/zip' });
export async function blobBytes(b: Blob) { return new Uint8Array(await b.arrayBuffer()); }
