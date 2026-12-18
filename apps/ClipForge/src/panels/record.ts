// Record: a microphone and the desktop's own sound, each to its own WAV file, started together so they line up (the
// recording itself is ClipForge.exe's: desktop/app/src/record.rs). The files go in a Recordings folder beside the project
// (Windows' Videos › ClipForge Recordings until the project is saved: the user's choice, Dec 18), into the Bin, and onto
// free audio tracks at the playhead. While it records the sequence can play, so commentary lands on its pictures; when
// the desktop sound is recorded too, the sequence plays silently (its sound would be recorded again otherwise).
import { h } from '@forge/controls/dom';
import { Dropdown } from '@forge/controls/dropdown';
import { native } from '@forge/desktop';
import { icon } from '../icons';
import { keys } from '../keys';
import { PREFS, setPrefs } from '../prefs';

export interface Device { name: string; channels: number; default: boolean }
export interface RecFile { kind: 'mic' | 'desktop'; path: string; seconds: number; error?: string | null }
export interface RecordOptions {
  tell: (msg: string) => void;
  /** Where recordings go now. */
  folder: () => Promise<string>;
  /** Recording starts: where on the sequence (and play it, silently when `quiet`). */
  started: (play: boolean, quiet: boolean) => number;
  /** It stopped: the files and where on the sequence they began. */
  done: (files: RecFile[], at: number) => Promise<void>;
}

const job = async <T,>(q: Record<string, string>): Promise<T> => JSON.parse(new TextDecoder().decode(await native()!.job('record', q, new Uint8Array(0))));
const stamp = () => { const d = new Date(), p = (n: number) => String(n).padStart(2, '0'); return `Recording ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`; };
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}.${Math.floor((s % 1) * 10)}`;

export function recordPanel(o: RecordOptions) {
  const el = h('div', { class: 'rec' });
  let ins: Device[] = [], outs: Device[] = [], on = false, at = 0, poll = 0;
  const meters = { mic: h('i'), desktop: h('i') }, peaks = { mic: 0, desktop: 0 };
  const time = h('span', { class: 'rec-time', title: 'How long it has recorded' }, '0:00.0');
  const btn = h('button', { type: 'button', class: 'rec-btn', title: `Start recording (${keys.label('record.toggle') || 'Record › Record'})`, onclick: () => void toggle() }, icon('record', 18), h('span', {}, 'Record'));
  const where = h('div', { class: 'hint rec-where' });
  const mic = new Dropdown({ editable: false, title: 'The microphone to record (None: only the desktop sound)', onChange: (v) => setPrefs({ recMic: v }) });
  const desk = new Dropdown({ editable: false, title: 'Record what this device plays (games, calls, music): its own channels are folded down to stereo', onChange: (v) => setPrefs({ recDesktop: v }) });
  const check = (label: string, title: string, get: () => boolean, set: (v: boolean) => void) => {
    const b = h('input', { type: 'checkbox' }) as HTMLInputElement; b.checked = get(); b.onchange = () => set(b.checked);
    return h('label', { class: 'check', title }, b, h('span', {}, label));
  };
  const meter = (k: 'mic' | 'desktop', label: string) => h('div', { class: 'rec-meter', title: `How loud the ${label.toLowerCase()} is (red: too loud, it clips)` }, h('span', {}, label), h('b', {}, meters[k]));
  const row = (label: string, ...kids: HTMLElement[]) => h('div', { class: 'prow' }, h('label', {}, label), ...kids);
  const fill = (d: Dropdown, list: Device[], saved: string | undefined, fallback: string) => {
    d.setOptions([{ value: '', label: 'None' }, { value: 'default', label: `Windows’ default (${list.find((x) => x.default)?.name ?? '—'})` }, ...list.map((x) => ({ value: x.name, label: `${x.name}${x.channels > 2 ? ` · ${x.channels} channels` : ''}` }))]);
    d.value = saved !== undefined && (saved === '' || saved === 'default' || list.some((x) => x.name === saved)) ? saved : fallback;
  };
  async function load() {
    if (!native()) { el.replaceChildren(h('div', { class: 'props-empty' }, 'Recording needs ClipForge.exe: a browser can’t record the desktop sound.')); return; }
    try { const d = await job<{ inputs: Device[]; outputs: Device[] }>({ do: 'devices' }); ins = d.inputs; outs = d.outputs; }
    catch (e) { el.replaceChildren(h('div', { class: 'props-empty' }, `Can’t list the sound devices: ${(e as Error).message}`)); return; }
    fill(mic, ins, PREFS.recMic, 'default'); fill(desk, outs, PREFS.recDesktop, '');
    void showWhere();
    el.replaceChildren(
      row('Microphone', mic.el), row('Desktop sound', desk.el),
      check('Play the sequence while recording', 'Commentary lands on the pictures it is about. With the desktop sound recorded too, it plays silently', () => PREFS.recPlay !== false, (v) => setPrefs({ recPlay: v })),
      check('Put the recording on the timeline', 'On free audio tracks, where the playhead was (new tracks are added when none is free)', () => PREFS.recPlace !== false, (v) => setPrefs({ recPlace: v })),
      h('div', { class: 'rec-meters' }, meter('mic', 'Mic'), meter('desktop', 'Desktop')),
      h('div', { class: 'row rec-go' }, btn, time, h('button', { type: 'button', class: 'cf-btn', title: 'Look for sound devices again (one was plugged in)', onclick: () => void load() }, 'Refresh')),
      where);
  }
  async function showWhere() { where.textContent = `Saved in ${await o.folder()}`; }
  function draw() {
    btn.classList.toggle('on', on); btn.replaceChildren(icon(on ? 'stop' : 'record', 18), h('span', {}, on ? 'Stop' : 'Record'));
    btn.title = on ? 'Stop recording' : 'Start recording';
    for (const k of ['mic', 'desktop'] as const) { const p = peaks[k]; meters[k].style.width = `${Math.min(100, Math.sqrt(p) * 100)}%`; meters[k].classList.toggle('hot', p > 0.98); }
    mic.el.classList.toggle('off', on); desk.el.classList.toggle('off', on);
  }
  async function toggle() {
    if (!native()) { o.tell('Recording needs ClipForge.exe'); return; }
    if (!on) {
      if (!ins.length && !outs.length) await load();
      const m = mic.value, d = desk.value;
      if (!m && !d) { o.tell('Pick a microphone or the desktop sound to record'); return; }
      try {
        await job({ do: 'start', mic: m, desktop: d, dir: await o.folder(), name: stamp() });
      } catch (e) { o.tell(`Can’t record: ${(e as Error).message}`); return; }
      on = true; at = o.started(PREFS.recPlay !== false, !!d);
      poll = window.setInterval(async () => {
        const l = await job<{ recording: boolean; seconds: number; tracks: { kind: 'mic' | 'desktop'; peak: number; error?: string }[] }>({ do: 'level' }).catch(() => null);
        if (!l?.recording) return;
        time.textContent = mmss(l.seconds);
        for (const t of l.tracks) { peaks[t.kind] = Math.max(t.peak, peaks[t.kind] * 0.85); if (t.error) o.tell(`Recording ${t.kind}: ${t.error}`); }
        draw();
      }, 80);
      draw(); o.tell('Recording… (press Stop, or the same key again, to finish)');
      return;
    }
    clearInterval(poll); on = false; peaks.mic = peaks.desktop = 0; draw();
    try {
      const r = await job<{ files: RecFile[] }>({ do: 'stop' });
      await o.done(r.files.filter((f) => !f.error), at);
      const bad = r.files.find((f) => f.error); if (bad) o.tell(`The ${bad.kind} recording failed: ${bad.error}`);
    } catch (e) { o.tell(`The recording didn’t finish: ${(e as Error).message}`); }
  }
  draw(); void load();
  return { el, toggle, recording: () => on, refresh: () => void showWhere() };
}
