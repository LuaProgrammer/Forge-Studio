// Corner badges on thumbnails: the small round icons that mark what kind of asset a picture is (smart material,
// procedural brush, …). Every badge in the app comes from here, so they all look and sit the same.
//
//  · To add a new kind: add an entry to BADGES (an icon name from icons.ts, its colours and a tooltip), then put
//    `badge('yourKind')` inside the element that holds the picture.
//  · To change how every badge looks (size, corner, ring): edit the --badge-* values at the top of styles.css
//    (the "corner badges" block). Small pictures (brush grids, pickers) use the 'small' size.
import { h } from '../util';
import { icon } from './icons';

export interface BadgeDef {
  /** Icon name from icons.ts. */
  icon: string;
  /** Circle colour and icon colour (any CSS colour, or a var(--…) from styles.css). */
  bg: string; fg: string;
  /** Tooltip. */
  title: string;
}

export const BADGES = {
  smart: { icon: 'smart', bg: 'var(--accent)', fg: '#fff', title: 'Smart material: a stack of layers' },
  proc: { icon: 'settings', bg: '#e8892a', fg: '#1a1a1a', title: 'Procedural brush: its settings are behind the orange gear' },
} satisfies Record<string, BadgeDef>;
export type BadgeKind = keyof typeof BADGES;

/** 'card' for Library cards, 'small' for the small cells of brush grids and pickers. */
export type BadgeSize = 'card' | 'small';

/**
 * A badge for a thumbnail. Put it inside the element that holds the picture: it sits in that element's top right
 * corner (the element is made position: relative by the .has-badge class).
 */
export function badge(kind: BadgeKind, o: { size?: BadgeSize; title?: string } = {}) {
  const b: BadgeDef = BADGES[kind];
  const el = h('span.badge.badge-' + (o.size || 'card'), {
    title: o.title || b.title, 'data-badge': kind,
    style: { '--badge-bg': b.bg, '--badge-fg': b.fg } as any,
    html: icon(b.icon),
  });
  return el;
}

/** Wrap a picture together with its badge, for places where the picture has no box of its own. */
export function badged(pic: HTMLElement, kind: BadgeKind, o: { size?: BadgeSize; title?: string } = {}) {
  return h('span.badge-host', {}, pic, badge(kind, o));
}
