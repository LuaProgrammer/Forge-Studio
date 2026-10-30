// Corner badges on asset thumbnails (smart material, procedural brush, …): one look for all of them. A badge sits in
// the top right corner of the picture; the favourite star moves left of it. Add new kinds to BADGES.
import { h } from '../util';
import { icon } from './icons';

export type BadgeKind = 'smart' | 'proc';
const BADGES: Record<BadgeKind, { icon: string; bg: string; fg: string; title: string }> = {
  smart: { icon: 'smart', bg: 'var(--accent)', fg: '#fff', title: 'Smart material: a stack of layers' },
  proc: { icon: 'settings', bg: '#e8892a', fg: '#1a1a1a', title: 'Procedural brush: its settings are behind the orange gear' },
};
/** A badge for a thumbnail (put it inside the element holding the picture; that element is made position: relative). */
export function cardBadge(kind: BadgeKind, title?: string) {
  const b = BADGES[kind];
  return h('span.cbadge', { title: title || b.title, style: { background: b.bg, color: b.fg }, html: icon(b.icon, 13) });
}
