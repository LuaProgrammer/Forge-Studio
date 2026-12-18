import { $ } from '@forge/motion/core/util';
import { Pop, gridPopBody, onionPopBody, snapPopBody } from '../status-popups';


export function openStatusPop(kind, anchor?: any) {
  anchor = anchor || $(`.chiparrow[data-pop="${kind}"]`); if (!anchor) return;
  const wasSame = Pop.el && Pop.kind === kind; if (wasSame) { Pop.close(); Pop.kind = null; return; }
  Pop.close(); Pop.kind = kind; Pop.open(anchor, kind === 'grid' ? gridPopBody : kind === 'snap' ? snapPopBody : onionPopBody);
}
