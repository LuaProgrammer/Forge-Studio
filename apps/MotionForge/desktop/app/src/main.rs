//! MotionForge.exe: the web app (dist/) and the desktop side it talks to (../shell) in a Tauri 2 window.
#![cfg_attr(all(not(debug_assertions), feature = "window"), windows_subsystem = "windows")]
use forge_shell::{App, FileType};

#[derive(rust_embed::RustEmbed)]
#[folder = "../../dist"]
struct Dist;

fn app() -> App {
    App {
        name: env!("APP_NAME").into(), id: "MotionForge", description: "Keyframe animation for UI effects and sprite sheets", version: env!("APP_VERSION"), port: 37431,
        types: &[FileType { ext: "mfproj", prog: "MotionForge.mfproj", desc: "MotionForge project", own: true }],
        opens: &["mfproj"],
        asset: |p| Dist::get(p).map(|f| f.data),
        project_icon: include_bytes!("../../../brand/file.ico"),
        retired: &["mf-native.exe", "mf-native.version", "running", "open-requests.txt", "project-icon.reg"],
        size: None,
        jobs: &[],
    }
}

fn main() {
    #[cfg(feature = "window")]
    if !std::env::args().any(|a| a == "--serve") { return forge_shell::window::run(app(), tauri::generate_context!()); }
    forge_shell::headless(app());
}
