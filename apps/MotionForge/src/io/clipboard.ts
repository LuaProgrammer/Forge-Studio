// Plain-text clipboard. In the exe it goes through Neutralino, so Windows never shows a browser permission prompt.
import { native } from './neutralino';

type NativeClipboard = { clipboard?: { readText(): Promise<string>; writeText(t: string): Promise<void> } };
const nativeClipboard = () => (native() as unknown as NativeClipboard | null)?.clipboard;

export const readClipboard = (): Promise<string> => nativeClipboard()?.readText() ?? navigator.clipboard.readText();
export const writeClipboard = (text: string): Promise<void> => nativeClipboard()?.writeText(text) ?? navigator.clipboard.writeText(text);
