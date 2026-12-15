// What menus need to know about commands (the app's command table and key map implement it, see app/menus.ts).
export interface KeyAction { label: string; run: () => void; enabled?: () => boolean; check?: () => boolean; why?: () => string }
export interface Keymap {
  actions: { get(id: string): KeyAction | undefined };
  label(id: string): string;
  run(id: string): void;
}
