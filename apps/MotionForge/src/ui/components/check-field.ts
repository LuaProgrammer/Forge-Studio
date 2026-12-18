// The one check box of MotionForge: a box and its label as one clickable row.
import { h } from '@forge/motion/core/util';

export interface CheckFieldOptions {
  label: string;
  value: boolean;
  title?: string;
  onChange: (on: boolean) => void;
}

export function checkField(o: CheckFieldOptions): HTMLLabelElement {
  return h('label', { class: 'chkl', title: o.title || '' }, h('input', { type: 'checkbox', checked: o.value, onchange: (e: Event) => o.onChange((e.target as HTMLInputElement).checked) }), o.label) as HTMLLabelElement;
}
