// Short messages, as VectorForge's timed notification cards (ui/notify.ts).
import { notify, type NotifyKind } from '../notify';

export function toast(msg: string, ms?: number, kind: NotifyKind = 'info') {
  notify(msg, kind, ms ? { ms } : {});
}
