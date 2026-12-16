//! The Tauri 2 window around the local server.
use crate::{assoc, bind, serve, Ask, App, Shell};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

const MAIN: &str = "main";

fn message(title: &str, text: &str) { rfd::MessageDialog::new().set_title(title).set_description(text).set_level(rfd::MessageLevel::Error).show(); }

fn no_window(name: &str, e: &tauri::Error) { message(name, &format!("{name} could not open its window.\n\nIt needs Microsoft Edge WebView2, which is part of Windows 10 and 11 (or free from Microsoft).\n\n{e}")); }

fn dialog(app: &AppHandle, a: &Ask) -> Vec<String> {
    let mut d = rfd::FileDialog::new().set_title(&a.title);
    // In front of the app's window, and tied to it.
    if let Some(w) = app.get_webview_window(MAIN) { d = d.set_parent(&w); }
    if !a.dir.is_empty() { d = d.set_directory(&a.dir); }
    if !a.name.is_empty() { d = d.set_file_name(&a.name); }
    for (n, e) in &a.filters { d = d.add_filter(n, e); }
    let one = |p: Option<PathBuf>| p.into_iter().collect::<Vec<_>>();
    let got = match a.kind.as_str() {
        "folder" => one(d.pick_folder()),
        "save" => one(d.save_file()),
        _ if a.multiple => d.add_filter("All files", &["*"]).pick_files().unwrap_or_default(),
        _ => one(d.add_filter("All files", &["*"]).pick_file()),
    };
    got.iter().map(|p| p.to_string_lossy().into_owned()).collect()
}

/// WebView2 handles Ctrl+P, Ctrl+F, F5, F12… itself unless told not to: with them off the page gets every key.
#[cfg(windows)]
fn unlock_keys(w: &WebviewWindow) {
    let _ = w.with_webview(|wv| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
        use windows_core::Interface;
        if let Ok(s) = wv.controller().CoreWebView2().and_then(|c| c.Settings()) {
            if let Ok(s3) = s.cast::<ICoreWebView2Settings3>() { let _ = s3.SetAreBrowserAcceleratorKeysEnabled(false); }
            let _ = s.SetIsStatusBarEnabled(false);
        }
    });
}
#[cfg(not(windows))]
fn unlock_keys(_: &WebviewWindow) {}

fn state_file(sh: &Shell) -> PathBuf { sh.data.join("window.json") }
/// Remember where the window was left.
fn keep_state(sh: &Shell, w: &tauri::Window) {
    let full = w.is_fullscreen().unwrap_or(false);
    let max = w.is_maximized().unwrap_or(false);
    let mut v: Value = std::fs::read(state_file(sh)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_else(|| json!({}));
    v["maximized"] = json!(max); v["fullscreen"] = json!(full);
    if !max && !full && !w.is_minimized().unwrap_or(false) {
        if let (Ok(p), Ok(s), Ok(k)) = (w.outer_position(), w.inner_size(), w.scale_factor()) { v["box"] = json!([p.x as f64 / k, p.y as f64 / k, s.width as f64 / k, s.height as f64 / k]); }
    }
    let _ = std::fs::write(state_file(sh), v.to_string());
}

/// Open the app's window and run until it is closed.
pub fn run(app: App, context: tauri::Context) {
    // Started again while the last copy was still saving: let that one finish.
    if std::env::var_os("FORGE_WAIT").is_some() { std::thread::sleep(Duration::from_millis(900)); }
    let sh = Arc::new(Shell::new(app));
    let name = sh.app.name.clone();
    let cwd = std::env::current_dir().unwrap_or_default();
    *sh.launch.lock() = sh.files_in(std::env::args(), &cwd);

    let (second, setup, events) = (sh.clone(), sh.clone(), sh.clone());
    let again = Arc::new(std::sync::Mutex::new(None::<Vec<String>>));
    let (again2, title) = (again.clone(), name.clone());
    let built = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(move |app, args, cwd| {
            if second.closing.load(Ordering::SeqCst) { *again2.lock().unwrap() = Some(args.into_iter().skip(1).collect()); return; }
            let files = second.files_in(args, &PathBuf::from(cwd));
            if !files.is_empty() { second.send(json!({ "open": files })); }
            if let Some(w) = app.get_webview_window(MAIN) { let _ = w.unminimize(); let _ = w.show(); let _ = w.set_focus(); }
        }))
        .setup(move |app| {
            let sh = setup.clone();
            // Only now: a second start has left by here, so the port is this copy's.
            let l = match bind(&sh) {
                Ok(l) => l,
                Err(e) => { message(&title, &format!("{title} could not start, because something is using its address (port {}).\n\nIf an older {title} is still open, save your work there, close it and start this one again.\n\n({e})", sh.app.port)); std::process::exit(1); }
            };
            let port = *sh.port.lock();
            let s = sh.clone();
            tauri::async_runtime::spawn(async move { let _ = serve(s, l).await; });
            let s = sh.clone();
            std::thread::spawn(move || assoc::refresh(&s));

            let h = app.handle().clone();
            let (h1, h2) = (h.clone(), h.clone());
            {
                let mut k = sh.hooks.lock();
                k.window = Some(Arc::new(move |cmd| {
                    let Some(w) = h1.get_webview_window(MAIN) else { return false };
                    match cmd {
                        "focus" => { let _ = w.unminimize(); let _ = w.show(); w.set_focus().is_ok() }
                        "fullscreen" => w.set_fullscreen(!w.is_fullscreen().unwrap_or(false)).is_ok(),
                        "exit" => { h1.exit(0); true }
                        _ => false,
                    }
                }));
                k.dialog = Some(Arc::new(move |a| dialog(&h2, a)));
            }

            let st: Value = std::fs::read(state_file(&sh)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_else(|| json!({}));
            let own = format!("http://127.0.0.1:{port}/");
            let home = own.clone();
            let mut b = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::External(own.parse()?))
                .title(&title).inner_size(1440.0, 900.0).min_inner_size(900.0, 600.0)
                // The page takes dropped files itself.
                .disable_drag_drop_handler()
                .zoom_hotkeys_enabled(false)
                .enable_clipboard_access()
                .on_document_title_changed(|w, t| { let _ = w.set_title(&t); })
                // Links leave for the default browser; this window only ever shows the app.
                .on_navigation(move |u| { let mine = u.as_str().starts_with(&home) || matches!(u.scheme(), "blob" | "about" | "data"); if !mine { crate::system::open(u.as_str()); } mine })
                .on_new_window(|u, _| { crate::system::open(u.as_str()); tauri::webview::NewWindowResponse::Deny });
            // A window left off every monitor (one was unplugged) starts centered.
            let spot = st["box"].as_array().map(|a| a.iter().filter_map(|v| v.as_f64()).collect::<Vec<_>>()).filter(|v| v.len() == 4 && v[2] >= 200.0 && v[3] >= 200.0);
            let seen = spot.as_ref().is_some_and(|v| app.available_monitors().unwrap_or_default().iter().any(|m| { let (k, p, s) = (m.scale_factor(), m.position(), m.size()); let (x, y) = (v[0] + v[2] / 2.0, v[1] + 20.0); x > p.x as f64 / k && x < (p.x as f64 + s.width as f64) / k && y > p.y as f64 / k && y < (p.y as f64 + s.height as f64) / k }));
            let spot_size = spot.clone().filter(|_| seen);
            b = match spot { Some(v) if seen => b.position(v[0], v[1]).inner_size(v[2], v[3]), _ => b.center() };
            if let (None, Some((w, h))) = (&spot_size, sh.app.size) { b = b.inner_size(w, h); }
            b = b.maximized(if sh.app.size.is_some() { st["maximized"] == true } else { st["maximized"] != false }).fullscreen(st["fullscreen"] == true);
            #[cfg(windows)]
            {
                // The browser profile of the versions before Tauri: what they kept there is brought over from it.
                if let Some(d) = dirs::config_dir() { b = b.data_directory(d.join(format!("{}.exe", sh.app.id))); }
                // Tauri's own switches, then: let the page's script memory grow as far as the engine can go (4 GB), and keep
                // drawing at full speed behind other windows (long exports).
                b = b.additional_browser_args("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion --js-flags=--max-old-space-size=4096 --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows");
            }
            match b.build() {
                Ok(w) => unlock_keys(&w),
                // (Handed back as an error, Tauri would end the program without a word.)
                Err(e) => { no_window(&title, &e); std::process::exit(1); }
            }
            Ok(())
        })
        .on_window_event(move |w, ev| {
            if let WindowEvent::CloseRequested { api, .. } = ev {
                // Closing waits for the page to write what it still holds.
                api.prevent_close();
                if events.closing.swap(true, Ordering::SeqCst) { return; }
                keep_state(&events, w);
                let _ = w.hide();
                events.send(json!({ "close": true }));
                let (sh, h) = (events.clone(), w.app_handle().clone());
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(3));
                    // No answer: the page is stuck. An answer: a big session may take a while on a slow disk.
                    if sh.saving.load(Ordering::SeqCst) { std::thread::sleep(Duration::from_secs(60)); }
                    h.exit(0);
                });
            }
        })
        .build(context);
    match built {
        Ok(a) => {
            let code = a.run_return(|_, _| {});
            if let Some(args) = again.lock().unwrap().take() { if let Ok(exe) = std::env::current_exe() { let _ = std::process::Command::new(exe).args(args).env("FORGE_WAIT", "1").spawn(); } }
            std::process::exit(code);
        }
        Err(e) => no_window(&name, &e),
    }
}
