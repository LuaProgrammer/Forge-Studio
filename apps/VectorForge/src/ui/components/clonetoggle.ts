import type { Store } from '@forge/drawing/model/store';
import type { CloneProp } from '@forge/drawing/model/types';
import { CLONE_PROPS, isOwn, setCloneOwn } from '@forge/drawing/cloneown';
import { h, svgIcon } from '../dom';
import { ICONS } from '../icons';

/**
 * The clone property toggle (one component, used beside every property a clone can keep for itself): linked
 * (cloneSync icon) = the property is replicated from the original; own (cloneOwn icon) = it is excluded from the
 * replication and the clone's own value is drawn. `host` is the property's row: it is marked `clone-linked` while the
 * property is replicated (dimmed in the panel; editing it there still makes it the clone's own).
 */
export interface CloneToggleOptions {
  store: Store;
  /** The clone being edited. */
  id: string;
  prop: CloneProp;
  /** The property's row, marked while it is replicated. */
  host?: HTMLElement;
  /** After a change (the panel commits the undo step and rebuilds). */
  onChange?: (own: boolean) => void;
}

export class CloneToggle {
  readonly el: HTMLButtonElement;
  constructor(private o: CloneToggleOptions) {
    this.el = h('button', { class: 'icon-btn small clone-toggle', type: 'button' }) as HTMLButtonElement;
    this.el.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.el.onclick = (e) => {
      e.stopPropagation();
      const own = !this.own;
      setCloneOwn(o.store, o.id, o.prop, own);
      this.sync();
      o.onChange?.(own);
    };
    this.sync();
  }

  get own() { return isOwn(this.o.store.get(this.o.id), this.o.prop); }

  /** Show the current state (after undo, or a change made elsewhere). */
  sync() {
    const own = this.own, label = CLONE_PROPS.find((d) => d.key === this.o.prop)?.label ?? this.o.prop;
    this.el.replaceChildren(svgIcon(ICONS[own ? 'cloneOwn' : 'cloneSync'], 13));
    this.el.classList.toggle('active', own);
    this.el.setAttribute('aria-pressed', String(own));
    this.el.title = own
      ? `${label}: the clone's own (excluded from the replication) — click to replicate the original's ${label.toLowerCase()} again`
      : `${label}: replicated from the original — click to exclude it, so this clone keeps its own ${label.toLowerCase()}`;
    this.o.host?.classList.toggle('clone-linked', !own);
  }
}

/** A clone toggle for a property's row (`host`), placed at the end of `slot` (the row itself unless given). */
export function withCloneToggle(host: HTMLElement, o: Omit<CloneToggleOptions, 'host'>, slot: HTMLElement = host): CloneToggle {
  const t = new CloneToggle({ ...o, host });
  host.classList.add('clone-prop');
  slot.append(t.el);
  return t;
}
