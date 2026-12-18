// The timeline's gear: the composition and how the timeline plays.
import { runCmd } from '../../app/commands';
import { commit } from '../../core/history';
import { P } from '@forge/motion/core/model/project';
import { RES_PRESETS } from '../../core/presets';
import { snapT, S } from '../../state/app-state';
import { Menu } from '../components/menu';
import { promptBox } from '../components/dialog';
import { setCompSize } from '../comp-actions';
import { UI } from '../ui';
import { Timeline } from './timeline';

const FPS = [12, 15, 24, 30, 60];
const setFps = (v: number) => { P.fps = v; S.t = snapT(S.t); commit('Frame rate'); UI.refreshAll(); };
const setDuration = (v: number) => { P.duration = v; S.t = Math.min(S.t, v); commit('Duration'); UI.refreshAll(); };

export function timelineSettingsMenu(btn: HTMLElement) {
  const at = btn.getBoundingClientRect();
  const askLength = async () => {
    const v = await promptBox('Composition length', 'Frames', String(Math.round(P.duration * P.fps)));
    if (v != null && +v >= 1) setDuration(Math.round(+v) / P.fps);
  };
  Menu.build([
    { header: 'Composition' },
    'comp.settings',
    { label: 'Size', sub: RES_PRESETS.map((p) => (p === '-' ? '-' : { label: `${p[0]} × ${p[1]}${p[2] ? '  · ' + p[2] : ''}`, checked: () => P.w === p[0] && P.h === p[1], run: () => setCompSize(p[0], p[1]) })) },
    { label: 'Frame rate', sub: FPS.map((v) => ({ label: v + ' fps', checked: () => P.fps === v, run: () => setFps(v) })) },
    { label: 'Length in frames…', run: () => void askLength() },
    'comp.background',
    'comp.transparent',
    'comp.mblur',
    { header: 'Playback' },
    { label: 'Loop playback', checked: () => S.loop, run: () => { S.loop = !S.loop; Timeline.bar(); } },
    'anim.rec',
    { header: 'Keyframes' },
    'anim.even', 'anim.spread', 'anim.stretch',
    '-',
    { label: 'Preferences…', run: () => runCmd('edit.prefs') },
  ], at.left, at.bottom + 4);
}
