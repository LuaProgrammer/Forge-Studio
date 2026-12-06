import { ControlBar } from '../ui/control-bar';
import { Play } from '../anim/playback';
import { $, $$ } from '../core/util';
import { Sheet } from './sheet';
import { S } from '../state/app-state';
import { panels } from '../app/panels';
import { Timeline } from '../ui/timeline/timeline';
import { closeToolbox } from '../ui/toolbox';
import { FrameStrip } from '../ui/sheet-strip';
import { UI } from '../ui/ui';
import { View } from '../view/viewport';


export function setMode(m) {
  if (S.mode === m) return; if (S.playing) Play.stop(); if (S.pen) View.finishPen();
  closeToolbox(); S.mode = m; document.body.classList.toggle('sheetmode', m === 'sheet');
  $$('.mtab').forEach(t => t.classList.toggle('on', t.dataset.mode === m));
  panels.switchWorkspace(m);
  $('#tabhint').textContent = m === 'sheet' ? 'Build the sprite sheet from your animation, then export' : '';
  if (m === 'sheet') { Sheet.resize(); Sheet.panel(); } else { View.resize(); Timeline.resize(); }
  UI.status(); UI.statusChips(); ControlBar.rebuild();
  if (m === 'sheet') FrameStrip.build();
}
