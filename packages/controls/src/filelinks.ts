// Linked files: things placed from a file on disk that follow it. Every path in use is looked at every few seconds while
// the window is in front (and at once when it comes back); a file whose change time moved is read again and handed to
// whoever placed it. Only where the app can read files by path (the exes); in a browser nothing is watched.
export interface FileLinkHost {
  /** The file's last change (ms), or null when it can't be read. */
  modified: (path: string) => Promise<number | null>;
  read: (path: string) => Promise<Blob>;
}
type Watcher = { path: string; seen: number; changed: (data: Blob, modified: number) => void; missing?: () => void };

export class FileLinks {
  private list = new Set<Watcher>();
  private timer = 0;
  private busy = false;
  constructor(private host: FileLinkHost | null, private every = 2000) {
    if (!host || typeof window === 'undefined') return;
    window.addEventListener('focus', () => void this.check());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void this.check(); });
  }
  /** Can files be followed here? */
  get live() { return !!this.host; }
  /** Follow a file from `seen` (its change time when it was placed or last read). Returns the way to stop. */
  watch(path: string, seen: number, changed: Watcher['changed'], missing?: () => void): () => void {
    const w: Watcher = { path, seen, changed, missing };
    this.list.add(w); this.arm();
    return () => { this.list.delete(w); if (!this.list.size) { clearInterval(this.timer); this.timer = 0; } };
  }
  /** Stop following everything (a document closed). */
  clear() { this.list.clear(); clearInterval(this.timer); this.timer = 0; }
  private arm() { if (this.host && !this.timer && this.list.size) this.timer = window.setInterval(() => { if (!document.hidden) void this.check(); }, this.every); }
  /** Look at every file now; read the ones that changed. */
  async check() {
    if (!this.host || this.busy) return;
    this.busy = true;
    try {
      const byPath = new Map<string, Watcher[]>();
      for (const w of this.list) byPath.set(w.path, [...(byPath.get(w.path) ?? []), w]);
      for (const [path, ws] of byPath) {
        const m = await this.host.modified(path).catch(() => null);
        if (m === null) { for (const w of ws) w.missing?.(); continue; }
        const due = ws.filter((w) => m > w.seen);
        if (!due.length) continue;
        const data = await this.host.read(path).catch(() => null);
        if (!data) continue;
        for (const w of due) { w.seen = m; try { w.changed(data, m); } catch (e) { console.error(e); } }
      }
    } finally { this.busy = false; }
  }
}
