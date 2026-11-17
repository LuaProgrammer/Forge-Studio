// Built-in symbol set for game UI (Roblox HUDs): simple filled glyphs on a 48 × 48 box. Placing one adds it to the
// document's symbols the first time, then clones it.
const S = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">${body}</svg>`;
const star = (cx: number, cy: number, R: number, r: number, n = 5) => {
  let d = '';
  for (let i = 0; i < n * 2; i++) { const a = (Math.PI * i) / n - Math.PI / 2, k = i % 2 ? r : R; d += `${i ? 'L' : 'M'}${(cx + Math.cos(a) * k).toFixed(2)} ${(cy + Math.sin(a) * k).toFixed(2)}`; }
  return d + 'Z';
};
const gear = () => {
  let d = '';
  for (let i = 0; i < 16; i++) { const a = (Math.PI * 2 * i) / 16 - Math.PI / 32, k = i % 2 ? 15 : 20; d += `${i ? 'L' : 'M'}${(24 + Math.cos(a) * k).toFixed(2)} ${(24 + Math.sin(a) * k).toFixed(2)}`; const b = a + Math.PI / 8; d += `L${(24 + Math.cos(b) * k).toFixed(2)} ${(24 + Math.sin(b) * k).toFixed(2)}`; }
  return d + 'Z';
};

export interface BuiltinSymbol { key: string; name: string; svg: string }
export const GAME_UI: BuiltinSymbol[] = [
  { key: 'heart', name: 'Heart', svg: S('<path d="M24 42 6.5 24.6A10.5 10.5 0 0 1 24 12.4 10.5 10.5 0 0 1 41.5 24.6Z" fill="#ff4d5e"/><path d="M14 15.5a6 6 0 0 0-5 5" stroke="#fff" stroke-width="3" stroke-linecap="round" fill="none" opacity=".55"/>') },
  { key: 'star', name: 'Star', svg: S(`<path d="${star(24, 25, 21, 9.5)}" fill="#ffc83d" stroke="#d58a00" stroke-width="2" stroke-linejoin="round"/>`) },
  { key: 'coin', name: 'Coin', svg: S('<circle cx="24" cy="24" r="20" fill="#ffc83d"/><circle cx="24" cy="24" r="14" fill="#f2a900"/><path d="M21 14h6v20h-6z" fill="#ffe08a"/>') },
  { key: 'gem', name: 'Gem', svg: S('<path d="M13 8h22l9 11-20 23L4 19Z" fill="#38d3f5"/><path d="M4 19h40L24 42Z" fill="#1aa3d6"/><path d="M13 8l4 11h14l4-11" fill="#8be9ff"/>') },
  { key: 'shield', name: 'Shield', svg: S('<path d="M24 4 41 10v13c0 10-7 17-17 21C14 40 7 33 7 23V10Z" fill="#4c8dff"/><path d="M24 4v40C14 40 7 33 7 23V10Z" fill="#2f6fe0"/>') },
  { key: 'bolt', name: 'Lightning', svg: S('<path d="M28 3 9 27h12l-3 18 21-26H27Z" fill="#ffd43b" stroke="#e6a700" stroke-width="2" stroke-linejoin="round"/>') },
  { key: 'check', name: 'Check', svg: S('<circle cx="24" cy="24" r="21" fill="#2fbf71"/><path d="m13 24.5 7.5 7.5L35 17" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>') },
  { key: 'close', name: 'Close', svg: S('<circle cx="24" cy="24" r="21" fill="#ff4d5e"/><path d="m16 16 16 16M32 16 16 32" stroke="#fff" stroke-width="5" stroke-linecap="round"/>') },
  { key: 'play', name: 'Play', svg: S('<circle cx="24" cy="24" r="21" fill="#2fbf71"/><path d="M19 14v20l16-10Z" fill="#fff"/>') },
  { key: 'pause', name: 'Pause', svg: S('<circle cx="24" cy="24" r="21" fill="#4c8dff"/><rect x="16" y="14" width="6" height="20" rx="2" fill="#fff"/><rect x="26" y="14" width="6" height="20" rx="2" fill="#fff"/>') },
  { key: 'arrow', name: 'Arrow', svg: S('<path d="M6 19h20V9l16 15-16 15V29H6Z" fill="#ffffff" stroke="#1d2433" stroke-width="2.5" stroke-linejoin="round"/>') },
  { key: 'gear', name: 'Settings', svg: S(`<path d="${gear()}" fill="#9aa3b5"/><circle cx="24" cy="24" r="6.5" fill="#1d2433"/>`) },
  { key: 'lock', name: 'Lock', svg: S('<path d="M15 21v-6a9 9 0 0 1 18 0v6h-5v-6a4 4 0 0 0-8 0v6Z" fill="#9aa3b5"/><rect x="9" y="20" width="30" height="24" rx="5" fill="#ffc83d"/><circle cx="24" cy="31" r="3.5" fill="#8a5a00"/>') },
  { key: 'trophy', name: 'Trophy', svg: S('<path d="M14 5h20v13a10 10 0 0 1-20 0Z" fill="#ffc83d"/><path d="M14 9H6v4a8 8 0 0 0 8 8M34 9h8v4a8 8 0 0 1-8 8" stroke="#ffc83d" stroke-width="3.5" fill="none"/><path d="M21 27h6v8h-6zM14 37h20v6H14z" fill="#e0a100"/>') },
  { key: 'key', name: 'Key', svg: S('<circle cx="15" cy="24" r="10" fill="#ffc83d"/><circle cx="15" cy="24" r="4" fill="#1d2433"/><path d="M24 21h20v6h-4v6h-5v-6h-3v4h-5v-4h-3Z" fill="#ffc83d"/>') },
  { key: 'crosshair', name: 'Crosshair', svg: S('<circle cx="24" cy="24" r="15" stroke="#ffffff" stroke-width="3" fill="none"/><path d="M24 3v12M24 33v12M3 24h12M33 24h12" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/><circle cx="24" cy="24" r="2.5" fill="#ff4d5e"/>') },
];
