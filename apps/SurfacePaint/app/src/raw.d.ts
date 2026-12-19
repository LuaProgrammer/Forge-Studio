// Vite's `file?raw` (build.mjs's raw plugin gives the file's text).
declare module '*?raw' { const text: string; export default text; }
