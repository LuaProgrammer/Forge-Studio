//! ForgeStudio.exe: the suite's launcher. The page (hub/dist) in the shell's window, and here what it needs from Windows:
//! where the apps are and which versions, installing and updating them from the repository's releases, starting them.
#![cfg_attr(all(not(debug_assertions), feature = "window"), windows_subsystem = "windows")]
mod hub;
use forge_shell::App;

#[derive(rust_embed::RustEmbed)]
#[folder = "../../dist"]
struct Dist;

fn app() -> App {
    App {
        name: env!("APP_NAME").into(), id: "ForgeStudio", description: "Installs, updates and starts VectorForge, MotionForge, SurfacePaint and ClipForge", version: env!("APP_VERSION"), port: 37441,
        types: &[],
        // An app asking for its update starts the hub with "forgestudio://update/VectorForge.update"; ClipForge asking for a
        // MotionForge file to be opened in MotionForge, with "forgestudio://edit/MotionForge/<the path in hex>.edit".
        opens: &["update", "edit"],
        asset: |p| Dist::get(p).map(|f| f.data),
        project_icon: &[],
        retired: &[],
        jobs: &[("hub", hub::job)],
        size: Some((1080.0, 760.0)),
    }
}

fn main() {
    std::thread::spawn(hub::at_start);
    #[cfg(feature = "window")]
    if !std::env::args().any(|a| a == "--serve") { return forge_shell::window::run(app(), tauri::generate_context!()); }
    forge_shell::headless(app());
}
