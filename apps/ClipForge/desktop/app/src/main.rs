//! ClipForge.exe: the web app (dist/) and the desktop side it talks to (packages/desktop/shell) in a Tauri 2 window.
#![cfg_attr(all(not(debug_assertions), feature = "window"), windows_subsystem = "windows")]
use forge_shell::{App, FileType};
mod record;

#[derive(rust_embed::RustEmbed)]
#[folder = "../../dist"]
struct Dist;

fn app() -> App {
    App {
        name: env!("APP_NAME").into(), id: "ClipForge", description: "Video editor for game videos", version: env!("APP_VERSION"), port: 37441,
        types: &[FileType { ext: "cfproj", prog: "ClipForge.cfproj", desc: "ClipForge project", own: true }],
        opens: &["cfproj"],
        asset: |p| Dist::get(p).map(|f| f.data),
        project_icon: include_bytes!("../../../brand/file.ico"),
        retired: &[],
        size: None,
        jobs: &[("record", record::job)],
    }
}

fn main() {
    #[cfg(feature = "window")]
    if !std::env::args().any(|a| a == "--serve") { return forge_shell::window::run(app(), tauri::generate_context!()); }
    forge_shell::headless(app());
}
