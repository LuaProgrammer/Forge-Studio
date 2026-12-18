// Plain-text clipboard. In the exe it goes through the desktop side, so Windows never shows a browser permission prompt.
import { native } from '@forge/desktop';

export const readClipboard = (): Promise<string> => native()?.clipboard.readText() ?? navigator.clipboard.readText();
export const writeClipboard = (text: string): Promise<void> => native()?.clipboard.writeText(text) ?? navigator.clipboard.writeText(text);
