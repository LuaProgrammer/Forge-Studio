// The page helpers every control uses (packages/controls), and this app's messages.
import { notify } from './notify';
export { clear, h, svgIcon } from '@forge/controls/dom';

/**
 * A timed notification (see notify.ts): pin, close, pause on hover, counts repeats, optional buttons such as
 * Open folder. Its time is kept between Preferences › Interface › Notifications' shortest and longest.
 */
export function toast(msg: string, kind: 'info' | 'error' | 'ok' = 'info', o?: import('./notify').NotifyOpts) {
  notify(msg, kind, o);
}
