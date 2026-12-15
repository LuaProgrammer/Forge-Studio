// Project extensions: optional modules (the UV editor, …) keep their own data in the project file. Each one is
// called inside try/catch, so a broken extension cannot stop a project from saving, opening or closing.
import type JSZip from 'jszip';

export interface ProjExt {
  name: string;
  /** Write files into the project zip (put them in a folder of your own). */
  save?(zip: JSZip): void;
  /** Read them back (called after the mesh and the texture sets are in place). */
  load?(zip: JSZip): Promise<void> | void;
  /** A new, closed or replaced project: forget everything. */
  reset?(): void;
}
const exts: ProjExt[] = [];
export function registerProjExt(e: ProjExt) { const i = exts.findIndex((x) => x.name === e.name); if (i >= 0) exts[i] = e; else exts.push(e); }
const safe = (e: ProjExt, what: string, err: unknown) => console.warn(`Project extension ${e.name}: ${what} failed`, err);
export function extSave(zip: JSZip) { for (const e of exts) try { e.save?.(zip); } catch (err) { safe(e, 'save', err); } }
export async function extLoad(zip: JSZip) { for (const e of exts) { try { e.reset?.(); await e.load?.(zip); } catch (err) { safe(e, 'load', err); } } }
export function extReset() { for (const e of exts) try { e.reset?.(); } catch (err) { safe(e, 'reset', err); } }
