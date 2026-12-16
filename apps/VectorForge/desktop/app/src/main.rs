//! VectorForge.exe: the web app (dist/) and the desktop side it talks to (../shell) in a Tauri 2 window.
#![cfg_attr(all(not(debug_assertions), feature = "window"), windows_subsystem = "windows")]
use forge_shell::{num, App, FileType, Query};

#[derive(rust_embed::RustEmbed)]
#[folder = "../../dist"]
struct Dist;

/// Trace Bitmap on every core, with no limit from the browser's memory: `?w=&h=&p=` (the engine's settings, comma
/// separated) and RGBA in; the engine's layer list out, as little-endian doubles.
fn trace(q: &Query, px: Vec<u8>) -> Result<Vec<u8>, String> {
    let (w, h): (u32, u32) = (num(q, "w").ok_or("w?")?, num(q, "h").ok_or("h?")?);
    if px.len() != w as usize * h as usize * 4 { return Err("The picture and its size don't match".into()); }
    let p: Vec<f64> = q.get("p").map(|s| s.split(',').filter_map(|v| v.parse().ok()).collect()).unwrap_or_default();
    Ok(wasm_geometry::trace::trace_bitmap(&px, w, h, &p).iter().flat_map(|v| v.to_le_bytes()).collect())
}

fn app() -> App {
    App {
        name: env!("APP_NAME").into(), id: "VectorForge", description: "Vector editor for game UI, icons and SVG", version: env!("APP_VERSION"), port: 37421,
        types: &[
            FileType { ext: "svg", prog: "VectorForge.svg", desc: "SVG image", own: false },
            FileType { ext: "svgz", prog: "VectorForge.svg", desc: "SVG image", own: false },
            FileType { ext: "vforge", prog: "VectorForge.vforge", desc: "VectorForge project", own: true },
        ],
        opens: &["svg", "svgz", "vforge", "png", "jpg", "jpeg", "webp"],
        asset: |p| Dist::get(p).map(|f| f.data),
        project_icon: include_bytes!("../../../brand/file.ico"),
        retired: &["vf-native.exe", "vf-native.version", "running", "open-requests.txt", "project-icon.reg"],
        size: None,
        jobs: &[("trace", trace)],
    }
}

fn main() {
    #[cfg(feature = "window")]
    if !std::env::args().any(|a| a == "--serve") { return forge_shell::window::run(app(), tauri::generate_context!()); }
    forge_shell::headless(app());
}
