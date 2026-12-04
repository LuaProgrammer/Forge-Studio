// Key names as you press them: a shortcut stored as the character it types ("%", "Ctrl+#") is shown as the keys
// to press on a US layout ("Shift+5", "Ctrl+Shift+3"), so nobody has to work out which key makes "%".
const SHIFTED: Record<string, string> = {
  '!': '1', '@': '2', '#': '3', '$': '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0',
  '_': '-', '+': '=', '{': '[', '}': ']', '|': '\\', ':': ';', '"': "'", '<': ',', '>': '.', '?': '/', '~': '`',
};

/** "%" → "Shift+5", "Ctrl+#" → "Ctrl+Shift+3", "Ctrl++" → "Ctrl+Shift+=", anything else as it is. */
export function displayKey(combo: string): string {
  if (!combo) return combo;
  // The last part is the key (it may itself be "+": "Ctrl++").
  const cut = combo.endsWith('++') ? combo.length - 2 : combo.lastIndexOf('+', combo.length - 2);
  const mods = cut > 0 ? combo.slice(0, cut) : '', key = cut > 0 ? combo.slice(cut + 1) : combo;
  const base = SHIFTED[key];
  if (!base) return combo;
  const list = mods ? mods.split('+') : [];
  if (!list.includes('Shift')) list.push('Shift');
  // Ctrl, Alt, Shift in the usual order.
  const order = ['Ctrl', 'Cmd', 'Alt', 'Shift'];
  list.sort((a, b) => (order.indexOf(a) + 1 || 9) - (order.indexOf(b) + 1 || 9));
  return [...list, base].join('+');
}
