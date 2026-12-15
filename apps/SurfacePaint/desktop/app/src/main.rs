//! SurfacePaint as a desktop app: a native window (WebView2 on Windows) around the same web app, with the server
//! built in (Rust, no Python needed). The browser's own shortcuts are switched off, so every key can be mapped.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::Arc;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

fn pick_file(title: &str, start: &str) -> Option<String> {
    rfd::FileDialog::new().set_title(title).set_directory(start)
        .add_filter("3D models", &["fbx", "obj", "glb", "gltf"]).add_filter("All files", &["*"])
        .pick_file().map(|p| p.to_string_lossy().to_string())
}
fn pick_folder(title: &str, start: &str) -> Option<String> {
    rfd::FileDialog::new().set_title(title).set_directory(start).pick_folder().map(|p| p.to_string_lossy().to_string())
}

fn pick_save(title: &str, start: &str, name: &str) -> Option<String> {
    rfd::FileDialog::new().set_title(title).set_directory(start).set_file_name(name)
        .add_filter("SurfacePaint project", &["sfp"]).save_file().map(|p| p.to_string_lossy().to_string())
}
fn pick_project(title: &str, start: &str) -> Option<String> {
    rfd::FileDialog::new().set_title(title).set_directory(start)
        .add_filter("SurfacePaint project", &["sfp"]).pick_file().map(|p| p.to_string_lossy().to_string())
}
/// A project file among the program's arguments (Explorer passes the double-clicked file).
fn project_arg<I: IntoIterator<Item = String>>(args: I) -> Option<String> {
    args.into_iter().skip(1).find(|a| a.to_lowercase().ends_with(".sfp"))
}

/// .sfp files get their own icon in Explorer and open in SurfacePaint when double-clicked (for this user only, no
/// admin rights: HKEY_CURRENT_USER\Software\Classes). Written again only when the program or its folder moved.
#[cfg(windows)]
fn register_project_files(srv: &spserver::Server, root: &std::path::Path) {
    use std::os::windows::process::CommandExt;
    let Ok(exe) = std::env::current_exe() else { return };
    let exe = exe.to_string_lossy().to_string();
    let ico = root.join("app").join("dist").join("icons").join("project.ico").to_string_lossy().to_string();
    let key = format!("{exe}|{ico}|1");
    if srv.setting("fileAssoc").and_then(|v| v.as_str().map(String::from)).as_deref() == Some(key.as_str()) { return; }
    const NO_WINDOW: u32 = 0x0800_0000;
    let reg = |args: &[&str]| std::process::Command::new("reg").args(args).creation_flags(NO_WINDOW).status().map(|s| s.success()).unwrap_or(false);
    let base = r"HKCU\Software\Classes";
    let ok = reg(&["add", &format!(r"{base}\.sfp"), "/ve", "/d", "SurfacePaint.Project", "/f"])
        && reg(&["add", &format!(r"{base}\SurfacePaint.Project"), "/ve", "/d", "SurfacePaint project", "/f"])
        && reg(&["add", &format!(r"{base}\SurfacePaint.Project\DefaultIcon"), "/ve", "/d", &ico, "/f"])
        && reg(&["add", &format!(r"{base}\SurfacePaint.Project\shell\open\command"), "/ve", "/d", &format!("\"{exe}\" \"%1\""), "/f"]);
    if ok {
        srv.set_setting("fileAssoc", serde_json::json!(key));
        // Explorer shows the new icon without a restart
        let _ = std::process::Command::new("ie4uinit.exe").arg("-show").creation_flags(NO_WINDOW).spawn();
    }
}
#[cfg(not(windows))]
fn register_project_files(_srv: &spserver::Server, _root: &std::path::Path) {}

/// WebView2 handles Ctrl+P, Ctrl+F, Ctrl+R, F5, F12, Ctrl+Shift+I, Alt+Left… itself unless told not to.
/// With them off, the page receives every key (copy / paste / select-all in text boxes keep working).
#[cfg(windows)]
fn unlock_shortcuts(w: &tauri::WebviewWindow) {
    let _ = w.with_webview(|wv| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Settings3, ICoreWebView2Settings};
        use windows_core::Interface;
        if let Ok(core) = wv.controller().CoreWebView2() {
            if let Ok(s) = core.Settings() {
                let s: ICoreWebView2Settings = s;
                if let Ok(s3) = s.cast::<ICoreWebView2Settings3>() { let _ = s3.SetAreBrowserAcceleratorKeysEnabled(false); }
                let _ = s.SetIsStatusBarEnabled(false);
            }
        }
    });
}
#[cfg(not(windows))]
fn unlock_shortcuts(_w: &tauri::WebviewWindow) {}

fn message(text: &str) {
    rfd::MessageDialog::new().set_title("SurfacePaint").set_description(text).set_level(rfd::MessageLevel::Error).show();
}

fn main() {
    let root = spserver::find_root();
    if !root.join("app").join("dist").join("index.html").exists() {
        message(&format!("SurfacePaint could not find its app files (app\\dist\\index.html) next to the program.\n\nLooked in: {}\n\nPut SurfacePaint.exe in the SurfacePaint folder (next to the app and Library folders).", root.display()));
        return;
    }
    let mut srv = spserver::Server::new(root.clone());
    srv.pick_file = Some(Box::new(pick_file));
    srv.pick_folder = Some(Box::new(pick_folder));
    srv.pick_save = Some(Box::new(pick_save));
    srv.pick_project = Some(Box::new(pick_project));
    register_project_files(&srv, &root);
    if let Some(p) = project_arg(std::env::args()) { srv.set_pending_open(&p); }
    let listener = match spserver::bind(&srv) { Ok(l) => l, Err(e) => { message(&format!("SurfacePaint could not open a local port: {e}")); return; } };
    let port = *srv.port.lock();
    let state = srv.setting("window").and_then(|w| w.get("state").and_then(|s| s.as_str().map(String::from))).unwrap_or_else(|| "maximized".into());

    // the page asks for window things (F11) through the server; the window is found by label when it exists
    let handle: Arc<std::sync::Mutex<Option<tauri::AppHandle>>> = Arc::new(std::sync::Mutex::new(None));
    let h2 = handle.clone();
    srv.native = Some(Box::new(move |cmd: &str| {
        let Some(app) = h2.lock().ok().and_then(|g| g.clone()) else { return false };
        let Some(w) = app.get_webview_window("main") else { return false };
        match cmd {
            "fullscreen" => { let fs = w.is_fullscreen().unwrap_or(false); let _ = w.set_fullscreen(!fs); true }
            "devtools" => { #[cfg(debug_assertions)] w.open_devtools(); true }
            _ => false,
        }
    }));
    let srv = Arc::new(srv);

    let srv_setup = srv.clone();
    let srv_events = srv.clone();
    let srv_second = srv.clone();
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(move |app, args, cwd| {
            // a second start brings the open window to the front; a project it was given opens there
            if let Some(p) = project_arg(args) {
                let pb = std::path::PathBuf::from(&p); let full = if pb.is_absolute() { pb } else { std::path::PathBuf::from(&cwd).join(pb) };
                srv_second.set_pending_open(&full.to_string_lossy());
            }
            if let Some(w) = app.get_webview_window("main") { let _ = w.unminimize(); let _ = w.show(); let _ = w.set_focus(); }
        }))
        .setup(move |app| {
            *handle.lock().unwrap() = Some(app.handle().clone());
            let s = srv_setup.clone();
            tauri::async_runtime::spawn(async move { let _ = spserver::serve(s, listener).await; });
            let url = format!("http://127.0.0.1:{port}/");
            let w = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.parse().unwrap()))
                .title("SurfacePaint")
                .inner_size(1600.0, 950.0)
                .min_inner_size(900.0, 600.0)
                .maximized(state != "normal")
                .fullscreen(state == "fullscreen")
                // the page handles dropped files itself (models, projects, images); Tauri's own handler would swallow them
                .disable_drag_drop_handler()
                .zoom_hotkeys_enabled(false)
                .build()?;
            unlock_shortcuts(&w);
            Ok(())
        })
        .on_window_event(move |w, ev| {
            // remember how the window was left (maximized / full screen / normal) for the next start
            if let WindowEvent::CloseRequested { .. } = ev {
                let st = if w.is_fullscreen().unwrap_or(false) { "fullscreen" } else if w.is_maximized().unwrap_or(false) { "maximized" } else { "normal" };
                srv_events.set_setting("window", serde_json::json!({ "state": st }));
            }
        })
        .run(tauri::generate_context!())
        .expect("SurfacePaint could not start");
}
