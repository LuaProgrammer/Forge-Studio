# SurfacePaint desktop app (Tauri + Rust)

`SurfacePaint.exe` is the whole app in a native window:

- **The server is built in** (Rust, `spserver/`): the same HTTP API as `server/server.py`, so the web app in
  `app/dist` runs unchanged. No Python needed. `start.bat` (Python) keeps working too.
- **Every shortcut is yours**: WebView2's browser keys (Ctrl+P, Ctrl+F, Ctrl+R, F5, F12, Ctrl+Shift+I, Alt+←…)
  are switched off, so the page receives every key. Copy / paste in text boxes still work. F11 = full screen.
- **Native PNG encoding**: exports send the raw pixels to the built-in server, which encodes the PNGs on every
  CPU core (a 4K map in about a third of a second instead of seconds).
- Native file and folder pickers, one instance only (starting it again brings the window to the front), and it
  remembers whether you left it maximized, full screen or windowed.

Put `SurfacePaint.exe` and `WebView2Loader.dll` in the SurfacePaint folder (next to `app/`, `Library/`,
`settings.json`). It needs the Microsoft Edge WebView2 runtime, which Windows 10 and 11 already have.

## Building

Workspace: `spserver/` (the server, also a headless `spserver` binary) and `app/` (the Tauri window).

On Windows (MSVC toolchain): `cargo build --release -p surfacepaint` → `target/release/SurfacePaint.exe`.

Cross-compiling from Linux (how the shipped exe is built): Rust with the `x86_64-pc-windows-gnu` target and
mingw-w64, then `cargo build --release -p surfacepaint --target x86_64-pc-windows-gnu`. The linker is set in
`.cargo/config.toml`. `WebView2Loader.dll` comes out next to the exe.

Headless server for testing: `cargo run --release -p spserver -- --root <SurfacePaint folder>`.
