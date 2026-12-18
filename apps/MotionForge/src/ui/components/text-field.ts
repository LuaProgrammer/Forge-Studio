// The one text box of MotionForge (names of clips, layers and the like): Enter or leaving the box keeps the text,
// Esc puts back what was there, and the text can be limited or cleaned as it is kept.
import { h } from '@forge/motion/core/util';

export interface TextFieldOptions {
  value?: string;
  width?: number;
  title?: string;
  placeholder?: string;
  maxLength?: number;
  /** Cleans or refuses what was typed: return the text to keep (the box shows it). */
  clean?: (text: string) => string;
  /** When a change is done (one undo step). */
  onChange?: (text: string) => void;
}
export type TextField = HTMLInputElement;

export function textField(o: TextFieldOptions = {}): TextField {
  const el = h('input', { class: 'inp txt', type: 'text', value: o.value ?? '', title: o.title || '', placeholder: o.placeholder || '', spellcheck: 'false' }) as TextField;
  if (o.width) el.style.width = o.width + 'px';
  if (o.maxLength) el.maxLength = o.maxLength;
  let kept = el.value;
  const keep = () => {
    const next = o.clean ? o.clean(el.value) : el.value;
    el.value = next;
    if (next !== kept) { kept = next; o.onChange?.(next); }
  };
  el.addEventListener('keydown', (e) => {
    e.stopPropagation(); // typing here is not a shortcut
    if (e.key === 'Enter') { keep(); el.blur(); } else if (e.key === 'Escape') { el.value = kept; el.blur(); }
  });
  el.addEventListener('blur', keep);
  el.addEventListener('focus', () => el.select());
  return el;
}
