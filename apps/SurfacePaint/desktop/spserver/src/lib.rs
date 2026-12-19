//! SurfacePaint's local server in Rust: the same HTTP API as server/server.py (the app talks to it with fetch), so
//! the web app runs unchanged inside the desktop window. Serves the app, the asset library and project files on
//! http://127.0.0.1:<port>; writes only inside the SurfacePaint folder and the export folders the user picked.
pub mod fonts;
pub mod library;
pub mod screenpick;

use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, HeaderValue, Method, Request, Response, StatusCode};
use futures_util::StreamExt;
use parking_lot::Mutex;
use percent_encoding::percent_decode_str;
use regex::Regex;
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::io::AsyncWriteExt;

pub const APP_NAME: &str = "SurfacePaint";
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
const MODEL_EXT: &[&str] = &["glb", "gltf", "obj", "fbx"];
/// Your own models for Library thumbnails (single-file formats only): Library/Custom Imports/Preview Models.
const PREVIEW_EXT: &[&str] = &["glb", "obj", "fbx"];
const PREVIEW_DIR: &str = "Preview Models";
const MODEL_RES_EXT: &[&str] = &["bin", "png", "jpg", "jpeg", "webp", "ktx2", "mtl", "tga"];
/// Settings keys the app may change (and their defaults). "port" is read-only from the app.
fn defaults() -> Map<String, Value> {
    let v = json!({
        "port": 7420, "libraryPath": "Library", "projectsPath": "Projects", "exportsPath": "Exports", "modelsPath": "Models",
        "presetsPath": "Model Presets For texture tests", "openBrowser": "app", "recentModels": [],
    });
    v.as_object().unwrap().clone()
}

pub struct Server {
    pub root: PathBuf,
    pub dist: PathBuf,
    settings: Mutex<Map<String, Value>>,
    allowed_model_dirs: Mutex<HashSet<PathBuf>>,
    allowed_export_dirs: Mutex<HashSet<PathBuf>>,
    /// Project files (.sfp) outside the Projects folder that the user picked or opened: only these can be read / written.
    allowed_project_files: Mutex<HashSet<PathBuf>>,
    /// A project to open that came from outside the page (double-clicked in Explorer, or dropped on the program).
    pending_open: Mutex<Option<String>>,
    library_cache: Mutex<Option<Arc<Value>>>,
    pub port: Mutex<u16>,
    /// Hook for the desktop shell: pick a file / folder with the native dialog (title, start dir) → path.
    pub pick_file: Option<Box<dyn Fn(&str, &str) -> Option<String> + Send + Sync>>,
    pub pick_folder: Option<Box<dyn Fn(&str, &str) -> Option<String> + Send + Sync>>,
    /// Save dialog for a project (title, start dir, file name) → path, and an open dialog for project files.
    pub pick_save: Option<Box<dyn Fn(&str, &str, &str) -> Option<String> + Send + Sync>>,
    pub pick_project: Option<Box<dyn Fn(&str, &str) -> Option<String> + Send + Sync>>,
    /// Desktop window commands from the page (POST /api/native/<cmd>): "fullscreen", "devtools"…
    pub native: Option<Box<dyn Fn(&str) -> bool + Send + Sync>>,
}

// ---------------------------------------------------------------- paths
fn now() -> f64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0) }

/// Absolute, normalised path (like Python's Path.resolve(strict=False)): real path when it exists.
pub fn resolve(p: &Path) -> PathBuf {
    if let Ok(c) = dunce::canonicalize(p) { return c; }
    let abs = if p.is_absolute() { p.to_path_buf() } else { std::env::current_dir().unwrap_or_default().join(p) };
    let mut out = PathBuf::new();
    for c in abs.components() { match c { Component::ParentDir => { out.pop(); } Component::CurDir => {} other => out.push(other.as_os_str()) } }
    // the existing part of the path may itself be a link: canonicalise the deepest existing ancestor
    let mut base = out.clone(); let mut rest: Vec<std::ffi::OsString> = vec![];
    while !base.exists() { match base.file_name() { Some(n) => { rest.push(n.to_os_string()); base.pop(); } None => break } }
    if let Ok(c) = dunce::canonicalize(&base) { let mut r = c; for n in rest.iter().rev() { r.push(n); } return r; }
    out
}
pub fn inside(child: &Path, parent: &Path) -> bool { resolve(child).starts_with(resolve(parent)) }

fn safe_name(name: &str, fallback: &str) -> String {
    static R: OnceLock<Regex> = OnceLock::new();
    let s = R.get_or_init(|| Regex::new(r"[^\w\-. ()\[\]]+").unwrap()).replace_all(name.trim(), "_").to_string();
    let s = s.trim_matches(|c| c == ' ' || c == '.').to_string();
    let s: String = s.chars().take(120).collect();
    if s.is_empty() { fallback.to_string() } else { s }
}

impl Server {
    pub fn new(root: PathBuf) -> Self {
        let dist = root.join("app").join("dist");
        let s = Server {
            root, dist, settings: Mutex::new(defaults()), allowed_model_dirs: Mutex::new(HashSet::new()), allowed_export_dirs: Mutex::new(HashSet::new()),
            allowed_project_files: Mutex::new(HashSet::new()), pending_open: Mutex::new(None),
            library_cache: Mutex::new(None), port: Mutex::new(7420), pick_file: None, pick_folder: None, pick_save: None, pick_project: None, native: None,
        };
        s.load_settings();
        s
    }
    fn settings_file(&self) -> PathBuf { self.root.join("settings.json") }
    /// A project file to open (from the command line or a second start): the page picks it up and may read it.
    pub fn set_pending_open(&self, path: &str) {
        let p = resolve(Path::new(path));
        if library::ext_of(&p) != "sfp" || !p.is_file() { return; }
        self.allowed_project_files.lock().insert(p.clone());
        *self.pending_open.lock() = Some(p.to_string_lossy().to_string());
    }
    fn project_file_ok(&self, p: &Path) -> bool { library::ext_of(p) == "sfp" && self.allowed_project_files.lock().contains(&resolve(p)) }
    fn ui_state_file(&self) -> PathBuf { self.root.join("ui_state.json") }
    fn load_settings(&self) {
        let mut st = defaults();
        let f = self.settings_file();
        if let Ok(t) = fs::read_to_string(&f) { if let Ok(Value::Object(m)) = serde_json::from_str::<Value>(&t) { for (k, v) in m { st.insert(k, v); } } }
        let exists = f.exists();
        *self.settings.lock() = st;
        if !exists { self.save_settings(); }
    }
    fn save_settings(&self) {
        let s = serde_json::to_string_pretty(&Value::Object(self.settings.lock().clone())).unwrap_or_default();
        let tmp = self.settings_file().with_extension("tmp");
        if fs::write(&tmp, s).is_ok() { let _ = fs::rename(&tmp, self.settings_file()); }
    }
    pub fn setting(&self, k: &str) -> Option<Value> { self.settings.lock().get(k).cloned() }
    pub fn set_setting(&self, k: &str, v: Value) { self.settings.lock().insert(k.to_string(), v); self.save_settings(); }
    fn path_of(&self, key: &str) -> PathBuf {
        let v = self.setting(key).and_then(|v| v.as_str().map(String::from)).unwrap_or_default();
        let p = PathBuf::from(v); let p = if p.is_absolute() { p } else { self.root.join(p) };
        let _ = fs::create_dir_all(&p); p
    }
    pub fn lib_root(&self) -> PathBuf { self.path_of("libraryPath") }
    pub fn projects_dir(&self) -> PathBuf { self.path_of("projectsPath") }
    pub fn exports_dir(&self) -> PathBuf { self.path_of("exportsPath") }
    pub fn models_dir(&self) -> PathBuf { self.path_of("modelsPath") }
    pub fn presets_dir(&self) -> PathBuf { self.path_of("presetsPath") }
    fn autosave_dir(&self) -> PathBuf { let d = self.projects_dir().join(".autosave"); let _ = fs::create_dir_all(&d); d }
    pub fn desktop_dir(&self) -> PathBuf { dirs::desktop_dir().unwrap_or_else(|| dirs::home_dir().unwrap_or_default().join("Desktop")) }

    /// Export folders: inside Exports, the Desktop, the last export folder, or one picked with the folder dialog.
    fn export_dir_ok(&self, d: &Path) -> bool {
        let d = resolve(d);
        if d.starts_with(resolve(&self.exports_dir())) || d == resolve(&self.desktop_dir()) { return true; }
        if let Some(last) = self.setting("lastExportDir").and_then(|v| v.as_str().map(String::from)) { if d == resolve(Path::new(&last)) { return true; } }
        self.allowed_export_dirs.lock().contains(&d)
    }

    pub fn library(&self, force: bool) -> Arc<Value> {
        let mut c = self.library_cache.lock();
        if force || c.is_none() {
            let root = self.lib_root();
            let mut v = library::scan(&root);
            v["root"] = json!(root.to_string_lossy());
            *c = Some(Arc::new(v));
        }
        c.as_ref().unwrap().clone()
    }
    fn drop_library_cache(&self) { *self.library_cache.lock() = None; }
}

// ---------------------------------------------------------------- responses
type Resp = Response<Body>;
fn json_resp(v: &Value, status: u16, head: bool) -> Resp {
    let body = serde_json::to_vec(v).unwrap_or_default();
    let mut r = Response::builder().status(status).header("Content-Type", "application/json; charset=utf-8").header("Content-Length", body.len()).header("Cache-Control", "no-store");
    r = r.header("Server", format!("{}/{}", APP_NAME, VERSION));
    r.body(if head { Body::empty() } else { Body::from(body) }).unwrap()
}
fn err(msg: &str, status: u16) -> Resp { json_resp(&json!({"error": msg}), status, false) }

fn mime_of(p: &Path) -> String {
    match library::ext_of(p).as_str() {
        "js" | "mjs" => "text/javascript".into(), "wasm" => "application/wasm".into(), "woff2" => "font/woff2".into(),
        "hdr" => "image/vnd.radiance".into(), "exr" => "image/x-exr".into(), "json" => "application/json".into(),
        _ => mime_guess::from_path(p).first_raw().unwrap_or("application/octet-stream").to_string(),
    }
}

async fn send_file(p: &Path, cache: &str, headers: &HeaderMap, head: bool) -> Resp {
    let Ok(meta) = tokio::fs::metadata(p).await else { return err("Not found", 404) };
    if !meta.is_file() { return err("Not found", 404); }
    let lm = meta.modified().map(httpdate::fmt_http_date).unwrap_or_default();
    if headers.get("if-modified-since").and_then(|v| v.to_str().ok()) == Some(lm.as_str()) {
        return Response::builder().status(304).header("Last-Modified", &lm).header("Cache-Control", cache).header("Content-Length", "0").body(Body::empty()).unwrap();
    }
    let b = Response::builder().status(200).header("Content-Type", mime_of(p)).header("Content-Length", meta.len()).header("Last-Modified", &lm).header("Cache-Control", cache);
    if head { return b.body(Body::empty()).unwrap(); }
    match tokio::fs::File::open(p).await {
        Ok(f) => b.body(Body::from_stream(tokio_util::io::ReaderStream::with_capacity(f, 1 << 20))).unwrap(),
        Err(_) => err("Not found", 404),
    }
}

async fn read_body(body: Body) -> Result<Vec<u8>, String> {
    axum::body::to_bytes(body, usize::MAX).await.map(|b| b.to_vec()).map_err(|e| e.to_string())
}
async fn json_body(body: Body) -> Value { read_body(body).await.ok().and_then(|b| if b.is_empty() { Some(json!({})) } else { serde_json::from_slice(&b).ok() }).unwrap_or(json!({})) }

/// Stream an upload into `dest` through a unique temp file, then swap it in.
async fn write_body_to(dest: &Path, body: Body, expected: Option<u64>) -> Result<u64, String> {
    if let Some(p) = dest.parent() { tokio::fs::create_dir_all(p).await.map_err(|e| e.to_string())?; }
    static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let tmp = dest.with_file_name(format!("{}.{}.{}.part", dest.file_name().unwrap_or_default().to_string_lossy(), std::process::id(), N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    let mut f = tokio::fs::File::create(&tmp).await.map_err(|e| e.to_string())?;
    let mut n = 0u64; let mut st = body.into_data_stream();
    while let Some(c) = st.next().await {
        match c { Ok(b) => { n += b.len() as u64; if let Err(e) = f.write_all(&b).await { let _ = tokio::fs::remove_file(&tmp).await; return Err(e.to_string()); } }
            Err(e) => { let _ = tokio::fs::remove_file(&tmp).await; return Err(format!("Upload was cut off ({e})")); } }
    }
    f.flush().await.map_err(|e| e.to_string())?; drop(f);
    if let Some(x) = expected { if x != n { let _ = tokio::fs::remove_file(&tmp).await; return Err("Upload was cut off".into()); } }
    tokio::fs::rename(&tmp, dest).await.map_err(|e| e.to_string())?;
    Ok(n)
}

fn query(q: Option<&str>) -> std::collections::HashMap<String, String> {
    let mut m = std::collections::HashMap::new();
    for kv in q.unwrap_or("").split('&').filter(|s| !s.is_empty()) {
        let (k, v) = kv.split_once('=').unwrap_or((kv, ""));
        let dec = |s: &str| percent_decode_str(&s.replace('+', " ")).decode_utf8_lossy().to_string();
        m.insert(dec(k), dec(v));
    }
    m
}

/// Show a file in its folder, selected (Windows Explorer; elsewhere just the folder).
fn reveal_in_explorer(p: &Path) {
    let p = dunce::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    #[cfg(windows)] { use std::os::windows::process::CommandExt; let _ = std::process::Command::new("explorer").raw_arg(format!("/select,\"{}\"", p.display())).spawn(); }
    #[cfg(not(windows))] { if let Some(d) = p.parent() { open_in_explorer(d); } }
}
fn open_in_explorer(p: &Path) {
    if p.extension().is_none() { let _ = fs::create_dir_all(p); }
    #[cfg(windows)] { let _ = std::process::Command::new("explorer").arg(p).spawn(); }
    #[cfg(target_os = "macos")] { let _ = std::process::Command::new("open").arg(p).spawn(); }
    #[cfg(all(unix, not(target_os = "macos")))] { let _ = std::process::Command::new("xdg-open").arg(p).spawn(); }
}

fn platform() -> &'static str { if cfg!(windows) { "win32" } else if cfg!(target_os = "macos") { "darwin" } else { "linux" } }
fn s(v: &Value, k: &str) -> Option<String> { v.get(k).and_then(|x| x.as_str()).map(String::from) }

// ---------------------------------------------------------------- routing
pub async fn handle(State(srv): State<Arc<Server>>, req: Request<Body>) -> Resp {
    let (parts, body) = req.into_parts();
    let port = *srv.port.lock();
    // only answer requests addressed to us on localhost (and no cross-site writes)
    let host = parts.headers.get("host").and_then(|h| h.to_str().ok()).unwrap_or("").to_lowercase();
    if host != format!("127.0.0.1:{port}") && host != format!("localhost:{port}") { return err("Requests must come from this computer.", 403); }
    if parts.method != Method::GET && parts.method != Method::HEAD {
        if let Some(o) = parts.headers.get("origin").and_then(|h| h.to_str().ok()) {
            let o = o.to_lowercase();
            if o != format!("http://127.0.0.1:{port}") && o != format!("http://localhost:{port}") { return err("Cross-site request refused.", 403); }
        }
    }
    let path = percent_decode_str(parts.uri.path()).decode_utf8_lossy().to_string();
    let q = query(parts.uri.query());
    let head = parts.method == Method::HEAD;
    if parts.method == Method::POST && path == "/api/encode-png" { return encode_png(&q, body).await.unwrap_or_else(|e| err(&e, 500)); }
    let res = match parts.method { Method::GET | Method::HEAD => get(&srv, &path, &q, &parts.headers, head).await, Method::PUT => put(&srv, &path, &parts.headers, body).await,
        Method::POST => post(&srv, &path, body).await, Method::DELETE => delete(&srv, &path).await, _ => Ok(err("Not found", 404)) };
    res.unwrap_or_else(|e| err(&e, 500))
}

async fn get(srv: &Arc<Server>, path: &str, q: &std::collections::HashMap<String, String>, h: &HeaderMap, head: bool) -> Result<Resp, String> {
    if path == "/" || path == "/index.html" { return Ok(send_file(&srv.dist.join("index.html"), "no-cache", h, head).await); }
    if let Some(rest) = path.strip_prefix("/app/") {
        let p = srv.dist.join(rest); if !inside(&p, &srv.dist) { return Ok(err("Not found", 404)); }
        return Ok(send_file(&p, "no-cache", h, head).await);
    }
    if let Some(rest) = path.strip_prefix("/lib/") {
        let lr = srv.lib_root(); let mut p = lr.join(rest); if !inside(&p, &lr) { return Ok(err("Not found", 404)); }
        // projects saved before the Library was split into Presets / Custom Imports still find their files
        if !p.is_file() { if let Some(q) = library::legacy_candidates(rest).into_iter().map(|c| lr.join(c)).find(|q| q.is_file() && inside(q, &lr)) { p = q; } }
        return Ok(send_file(&p, "max-age=0, must-revalidate", h, head).await);
    }
    if path.starts_with("/thumbs/") {
        let name = Path::new(path).file_name().map(|n| n.to_os_string()).unwrap_or_default();
        return Ok(send_file(&srv.lib_root().join(".cache").join("thumbs").join(name), "max-age=86400", h, head).await);
    }
    let j = |v: Value| Ok(json_resp(&v, 200, head));
    match path {
        "/api/info" => j(json!({
            "app": APP_NAME, "version": VERSION, "root": srv.root.to_string_lossy(), "library": srv.lib_root().to_string_lossy(),
            "projects": srv.projects_dir().to_string_lossy(), "exports": srv.exports_dir().to_string_lossy(), "models": srv.models_dir().to_string_lossy(),
            "desktop": srv.desktop_dir().to_string_lossy(), "lastExportDir": srv.setting("lastExportDir").unwrap_or(Value::Null),
            "platform": platform(), "python": "", "native": true, "server": format!("Rust {}", VERSION), "screenPick": screenpick::SUPPORTED,
        })),
        "/api/screen-color" => {
            // the pixel under the mouse, anywhere on the screen (the eyedropper's live preview)
            match screenpick::color_at_cursor() {
                Some((r, g, b, x, y)) => j(json!({"hex": format!("#{r:02x}{g:02x}{b:02x}"), "x": x, "y": y})),
                None => Ok(err("Not available", 404)),
            }
        }
        "/api/ui-state" => j(fs::read_to_string(srv.ui_state_file()).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({}))),
        "/api/settings" => j(Value::Object(srv.settings.lock().clone())),
        "/api/fonts" => {
            let fonts = tokio::task::spawn_blocking(fonts::list_fonts).await.unwrap_or_default();
            j(json!({"fonts": fonts, "folders": fonts::font_dirs().iter().map(|d| d.to_string_lossy().to_string()).collect::<Vec<_>>()}))
        }
        "/api/font" => {
            let p = PathBuf::from(q.get("path").cloned().unwrap_or_default());
            if !fonts::is_font_file(&p) { return Ok(err("Not a font in the system font folders", 404)); }
            Ok(send_file(&p, "max-age=86400", h, head).await)
        }
        "/api/library" => { let s2 = srv.clone(); let force = q.contains_key("rescan"); let v = tokio::task::spawn_blocking(move || s2.library(force)).await.map_err(|e| e.to_string())?; Ok(json_resp(&v, 200, head)) }
        "/api/projects" => {
            let dir = srv.projects_dir();
            let mut items: Vec<(f64, Value)> = fs::read_dir(&dir).map(|r| r.flatten().map(|e| e.path()).filter(|p| library::ext_of(p) == "sfp").map(|p| {
                let m = library::mtime(&p); (m, json!({"name": p.file_stem().unwrap_or_default().to_string_lossy(), "size": fs::metadata(&p).map(|m| m.len()).unwrap_or(0), "mtime": m}))
            }).collect()).unwrap_or_default();
            items.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
            j(json!({"projects": items.into_iter().map(|x| x.1).collect::<Vec<_>>(), "folder": dir.to_string_lossy()}))
        }
        "/api/autosave" => {
            let d = srv.autosave_dir(); let meta = d.join("autosave.json");
            if meta.exists() && d.join("autosave.sfp").exists() { j(fs::read_to_string(&meta).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({}))) } else { j(json!({})) }
        }
        "/api/autosave/file" => Ok(send_file(&srv.autosave_dir().join("autosave.sfp"), "no-cache", h, head).await),
        "/api/models" => {
            let md = srv.models_dir(); let pd = srv.presets_dir();
            let list = |dir: &Path, size: bool| -> Vec<Value> {
                let mut v: Vec<PathBuf> = walkdir::WalkDir::new(dir).into_iter().flatten().filter(|e| e.file_type().is_file()).map(|e| e.into_path()).filter(|p| MODEL_EXT.contains(&library::ext_of(p).as_str())).collect();
                if size { v.sort_by_key(|p| p.file_name().unwrap_or_default().to_string_lossy().to_lowercase()); } else { v.sort(); }
                v.iter().map(|p| { let mut o = json!({"path": p.to_string_lossy(), "name": p.file_name().unwrap_or_default().to_string_lossy(), "mtime": library::mtime(p)}); if size { o["size"] = json!(fs::metadata(p).map(|m| m.len()).unwrap_or(0)); } o }).collect()
            };
            let recent: Vec<Value> = srv.setting("recentModels").and_then(|v| v.as_array().cloned()).unwrap_or_default().into_iter().filter(|r| r.as_str().map(|s| Path::new(s).exists()).unwrap_or(false)).collect();
            j(json!({"folder": md.to_string_lossy(), "files": list(&md, false), "recent": recent, "presets": list(&pd, true), "presetsFolder": pd.to_string_lossy()}))
        }
        "/api/preview-models" => {
            // your own thumbnail models: Library/Custom Imports/Preview Models (served from /lib/<rel>)
            let root = srv.lib_root(); let dir = root.join(library::CUSTOM).join(PREVIEW_DIR);
            let mut v: Vec<PathBuf> = if dir.is_dir() { fs::read_dir(&dir).map(|r| r.flatten().map(|e| e.path()).filter(|p| p.is_file() && PREVIEW_EXT.contains(&library::ext_of(p).as_str())).collect()).unwrap_or_default() } else { vec![] };
            v.sort_by_key(|p| p.file_name().unwrap_or_default().to_string_lossy().to_lowercase());
            let items: Vec<Value> = v.iter().map(|p| json!({
                "name": p.file_stem().unwrap_or_default().to_string_lossy(),
                "rel": p.strip_prefix(&root).unwrap_or(p).to_string_lossy().replace('\\', "/"),
                "mtime": library::mtime(p), "size": fs::metadata(p).map(|m| m.len()).unwrap_or(0),
            })).collect();
            j(json!({"models": items, "folder": dir.to_string_lossy()}))
        }
        "/api/model" => {
            let p = PathBuf::from(q.get("path").cloned().unwrap_or_default());
            if !MODEL_EXT.contains(&library::ext_of(&p).as_str()) || !p.is_file() { return Ok(err(&format!("No mesh file at {}", p.display()), 404)); }
            if let Some(par) = resolve(&p).parent() { srv.allowed_model_dirs.lock().insert(par.to_path_buf()); }
            Ok(send_file(&p, "no-cache", h, head).await)
        }
        "/api/model-res" => {
            let p = PathBuf::from(q.get("path").cloned().unwrap_or_default());
            let ok = MODEL_RES_EXT.contains(&library::ext_of(&p).as_str()) && srv.allowed_model_dirs.lock().iter().any(|d| inside(&p, d));
            if !ok { return Ok(err("Not found", 404)); }
            Ok(send_file(&p, "no-cache", h, head).await)
        }
        "/api/project-file" => {
            let p = PathBuf::from(q.get("path").cloned().unwrap_or_default());
            if !srv.project_file_ok(&p) { return Ok(err("Not found", 404)); }
            Ok(send_file(&resolve(&p), "no-cache", h, head).await)
        }
        "/api/recent-projects" => {
            // the projects you saved or opened lately, newest first; ones that still exist may be read and saved again
            let projects = resolve(&srv.projects_dir());
            let mut out = vec![];
            for v in srv.setting("recentProjects").and_then(|v| v.as_array().cloned()).unwrap_or_default() {
                let Some(p) = v.as_str() else { continue }; let pb = resolve(Path::new(p));
                if library::ext_of(&pb) != "sfp" || !pb.is_file() { continue; }
                srv.allowed_project_files.lock().insert(pb.clone());
                let md = fs::metadata(&pb).ok();
                out.push(json!({"path": pb.to_string_lossy(), "name": pb.file_stem().unwrap_or_default().to_string_lossy(), "size": md.as_ref().map(|m| m.len()).unwrap_or(0),
                    "mtime": library::mtime(&pb), "inProjects": pb.parent().map(|d| d == projects.as_path()).unwrap_or(false)}));
            }
            j(json!({"projects": out, "folder": projects.to_string_lossy()}))
        }
        "/api/pending-open" => {
            let p = srv.pending_open.lock().take();
            Ok(json_resp(&json!({"path": p}), 200, false))
        }
        "/api/model-stat" => {
            let p = PathBuf::from(q.get("path").cloned().unwrap_or_default());
            if !MODEL_EXT.contains(&library::ext_of(&p).as_str()) { return Ok(err("Not a mesh file", 400)); }
            if !p.exists() { return j(json!({"exists": false})); }
            j(json!({"exists": true, "mtime": library::mtime(&p), "size": fs::metadata(&p).map(|m| m.len()).unwrap_or(0)}))
        }
        _ => {
            if let Some(n) = path.strip_prefix("/api/projects/") { let name = safe_name(n, "untitled"); return Ok(send_file(&srv.projects_dir().join(format!("{name}.sfp")), "no-cache", h, head).await); }
            Ok(err("Not found", 404))
        }
    }
}

async fn put(srv: &Arc<Server>, path: &str, h: &HeaderMap, body: Body) -> Result<Resp, String> {
    let len = h.get("content-length").and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<u64>().ok());
    if let Some(n) = path.strip_prefix("/api/projects/") {
        let name = safe_name(n, "untitled"); let dest = srv.projects_dir().join(format!("{name}.sfp"));
        if dest.exists() { let _ = fs::copy(&dest, dest.with_extension("sfp.bak")); }
        write_body_to(&dest, body, len).await?;
        return Ok(json_resp(&json!({"ok": true, "path": dest.to_string_lossy(), "name": name}), 200, false));
    }
    if path == "/api/project-file" {
        let p = h.get("x-project-path").and_then(|v| v.to_str().ok()).map(|v| percent_decode_str(v).decode_utf8_lossy().to_string()).unwrap_or_default();
        let dest = PathBuf::from(&p);
        if !srv.project_file_ok(&dest) { return Ok(err("Pick where to save it first (File › Save as)", 403)); }
        if let Some(par) = dest.parent() { let _ = fs::create_dir_all(par); }
        if dest.exists() { let _ = fs::copy(&dest, dest.with_extension("sfp.bak")); }
        write_body_to(&dest, body, len).await?;
        let name = dest.file_stem().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        return Ok(json_resp(&json!({"ok": true, "path": dest.to_string_lossy(), "name": name}), 200, false));
    }
    if path == "/api/autosave" {
        let name = h.get("x-project-name").and_then(|v| v.to_str().ok()).unwrap_or("untitled");
        let d = srv.autosave_dir();
        write_body_to(&d.join("autosave.sfp"), body, len).await?;
        let meta = json!({"name": percent_decode_str(name).decode_utf8_lossy(), "time": now(), "clean": false});
        fs::write(d.join("autosave.json"), meta.to_string()).map_err(|e| e.to_string())?;
        return Ok(json_resp(&json!({"ok": true}), 200, false));
    }
    if let Some(rest) = path.strip_prefix("/api/export/") {
        let parts: Vec<&str> = rest.split('/').collect();
        if parts.len() != 2 { return Ok(err("Use /api/export/<folder>/<file>", 400)); }
        let (folder, fname) = (safe_name(parts[0], "export"), safe_name(parts[1], "map.png"));
        let mut base = srv.exports_dir();
        let chosen = h.get("x-export-dir").and_then(|v| v.to_str().ok()).map(|v| percent_decode_str(v).decode_utf8_lossy().to_string()).unwrap_or_default();
        if !chosen.is_empty() {
            let d = PathBuf::from(&chosen);
            if !d.is_absolute() || !srv.export_dir_ok(&d) { return Ok(err("Pick the export folder with Choose folder… first", 403)); }
            base = d;
        }
        let dest = if parts[0] == "-" { base.join(&fname) } else { base.join(&folder).join(&fname) };
        write_body_to(&dest, body, len).await?;
        return Ok(json_resp(&json!({"ok": true, "path": dest.to_string_lossy()}), 200, false));
    }
    if path.starts_with("/api/thumb/") {
        let stem = Path::new(path).file_stem().unwrap_or_default().to_string_lossy().to_string();
        let key: String = stem.chars().filter(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()).take(40).collect();
        if key.is_empty() { return Ok(err("Bad thumbnail key", 400)); }
        write_body_to(&srv.lib_root().join(".cache").join("thumbs").join(format!("{key}.png")), body, len).await?;
        srv.drop_library_cache();
        return Ok(json_resp(&json!({"ok": true, "url": format!("/thumbs/{key}.png")}), 200, false));
    }
    if let Some(rest) = path.strip_prefix("/api/preset-thumb/") {
        // a PNG thumbnail for a preset you saved: Custom Imports/<kind folder>/<name>.<kind>.png
        let (kind, name) = rest.split_once('/').unwrap_or((rest, ""));
        let Some((folder, _)) = library::preset_kind(kind) else { return Ok(err("Unknown preset kind", 400)) };
        if name.is_empty() { return Ok(err("Unknown preset kind", 400)); }
        let name = safe_name(name, "Preset");
        write_body_to(&srv.lib_root().join(library::CUSTOM).join(folder).join(format!("{name}.{kind}.png")), body, len).await?;
        srv.drop_library_cache();
        return Ok(json_resp(&json!({"ok": true}), 200, false));
    }
    if let Some(rest) = path.strip_prefix("/api/preset/") {
        let (kind, name) = rest.split_once('/').unwrap_or((rest, ""));
        let Some((folder, _)) = library::preset_kind(kind) else { return Ok(err("Unknown preset kind", 400)) };
        if name.is_empty() { return Ok(err("Unknown preset kind", 400)); }
        let name = safe_name(name, "Preset"); let b = json_body(body).await;
        if s(&b, "kind").as_deref() != Some(kind) { return Ok(err("Wrong preset kind", 400)); }
        // saved assets always go to Custom Imports: Presets stay as shipped
        let dest = srv.lib_root().join(library::CUSTOM).join(folder).join(format!("{name}.{kind}.json"));
        if let Some(p) = dest.parent() { let _ = fs::create_dir_all(p); }
        fs::write(&dest, serde_json::to_string_pretty(&b).unwrap_or_default()).map_err(|e| e.to_string())?;
        srv.drop_library_cache();
        return Ok(json_resp(&json!({"ok": true, "path": dest.to_string_lossy()}), 200, false));
    }
    if let Some(n) = path.strip_prefix("/api/preview-model/") {
        // a model to draw Library thumbnails on, copied into Custom Imports/Preview Models
        let ext = n.rsplit_once('.').map(|(_, e)| e.to_lowercase()).unwrap_or_default();
        if !PREVIEW_EXT.contains(&ext.as_str()) { return Ok(err("Use a .glb, .obj or .fbx file", 400)); }
        let stem = n.rsplit_once('.').map(|(s, _)| s).unwrap_or(n);
        let name = safe_name(stem, "Model");
        let dest = srv.lib_root().join(library::CUSTOM).join(PREVIEW_DIR).join(format!("{name}.{ext}"));
        write_body_to(&dest, body, len).await?;
        let rel = dest.strip_prefix(srv.lib_root()).unwrap_or(&dest).to_string_lossy().replace('\\', "/");
        return Ok(json_resp(&json!({"ok": true, "rel": rel, "name": name}), 200, false));
    }
    if path == "/api/import" {
        // the Add assets window: one downloaded file into Library/Custom Imports/<kind>[/<folder>]/<name>
        let hv = |k: &str| h.get(k).and_then(|v| v.to_str().ok()).map(|v| percent_decode_str(v).decode_utf8_lossy().to_string()).unwrap_or_default();
        let kind = hv("x-import-kind"); let folder = hv("x-import-folder"); let name = hv("x-import-name");
        let exts: &[&str] = match kind.as_str() {
            "Materials" => &["png", "jpg", "jpeg", "webp", "bmp", "zip"], "Decals" | "Alphas" => &["png", "jpg", "jpeg", "webp", "bmp"],
            "HDRIs" => &["hdr", "exr", "jpg", "jpeg", "png"], _ => return Ok(err("Unknown kind of asset", 400)),
        };
        let file = safe_name(&name, "asset");
        let ext = file.rsplit_once('.').map(|(_, e)| e.to_lowercase()).unwrap_or_default();
        if !exts.contains(&ext.as_str()) { return Ok(err(&format!("{kind} take {}", exts.join(", ")), 400)); }
        let mut dest = srv.lib_root().join(library::CUSTOM).join(&kind);
        if !folder.is_empty() { dest = dest.join(safe_name(&folder, "Imported")); }
        let dest = dest.join(&file);
        if let Some(p) = dest.parent() { let _ = fs::create_dir_all(p); }
        write_body_to(&dest, body, len).await?;
        srv.drop_library_cache();
        return Ok(json_resp(&json!({"ok": true, "path": dest.to_string_lossy()}), 200, false));
    }
    if path == "/api/asset-update" {
        // write over one saved preset (smart material, smart mask, generator or filter preset). Yours are in Custom
        // Imports and are written in place; a shipped one (Presets) gets your version beside it in Custom Imports.
        let rel_in = h.get("x-asset-rel").and_then(|v| v.to_str().ok()).map(|v| percent_decode_str(v).decode_utf8_lossy().to_string()).unwrap_or_default();
        let ok_ext = [".smart.json", ".smart-mask.json", ".generator.json", ".filter.json"];
        if rel_in.contains("..") || !ok_ext.iter().any(|e| rel_in.to_lowercase().ends_with(e)) { return Ok(err("Not a preset", 400)); }
        let b = json_body(body).await;
        let lib = srv.lib_root();
        let src = lib.join(&rel_in);
        if !inside(&src, &lib) || !src.is_file() { return Ok(err("Not found", 404)); }
        let custom = lib.join(library::CUSTOM);
        let dest = if inside(&src, &custom) { src.clone() } else {
            // Presets/<Kind folder>/… → Custom Imports/<Kind folder>/<file>
            let parts: Vec<&str> = rel_in.split('/').collect();
            let folder = parts.get(1).copied().unwrap_or("Smart Materials");
            custom.join(folder).join(src.file_name().unwrap_or_default())
        };
        if let Some(p) = dest.parent() { let _ = fs::create_dir_all(p); }
        fs::write(&dest, serde_json::to_string_pretty(&b).unwrap_or_default()).map_err(|e| e.to_string())?;
        srv.drop_library_cache();
        return Ok(json_resp(&json!({"ok": true, "path": dest.to_string_lossy(), "copied": dest != src}), 200, false));
    }
    if let Some(n) = path.strip_prefix("/api/smart/") {
        let name = safe_name(n, "Smart material"); let b = json_body(body).await;
        if s(&b, "kind").as_deref() != Some("smart-material") { return Ok(err("Not a smart material", 400)); }
        let dest = srv.lib_root().join(library::CUSTOM).join("Smart Materials").join(format!("{name}.smart.json"));
        if let Some(p) = dest.parent() { let _ = fs::create_dir_all(p); }
        fs::write(&dest, serde_json::to_string_pretty(&b).unwrap_or_default()).map_err(|e| e.to_string())?;
        srv.drop_library_cache();
        return Ok(json_resp(&json!({"ok": true, "path": dest.to_string_lossy()}), 200, false));
    }
    if path == "/api/settings" {
        let b = json_body(body).await; let d = defaults();
        if let Some(o) = b.as_object() { let mut st = srv.settings.lock(); for (k, v) in o { if d.contains_key(k) && k != "port" { st.insert(k.clone(), v.clone()); } } }
        srv.save_settings();
        return Ok(json_resp(&Value::Object(srv.settings.lock().clone()), 200, false));
    }
    Ok(err("Not found", 404))
}

async fn post(srv: &Arc<Server>, path: &str, body: Body) -> Result<Resp, String> {
    let ok = || Ok(json_resp(&json!({"ok": true}), 200, false));
    match path {
        "/api/autosave/clean" => {
            let _ = read_body(body).await; let meta = srv.autosave_dir().join("autosave.json");
            if let Ok(t) = fs::read_to_string(&meta) { if let Ok(mut m) = serde_json::from_str::<Value>(&t) { m["clean"] = json!(true); let _ = fs::write(&meta, m.to_string()); } }
            ok()
        }
        "/api/open-folder" => {
            let b = json_body(body).await; let kind = s(&b, "kind").unwrap_or_default();
            let mut target = match kind.as_str() { "exports" => srv.exports_dir(), "projects" => srv.projects_dir(), "library" => srv.lib_root(), "models" => srv.models_dir(), "presets" => srv.presets_dir(), _ => return Ok(err("Unknown folder", 400)) };
            // a Library asset: its folder (a material's own folder), or the file shown selected in its folder
            if kind == "library" { if let Some(rel) = s(&b, "rel").filter(|x| !x.is_empty()) {
                let t = srv.lib_root().join(rel.replace('\\', "/"));
                if rel.contains("..") || !t.exists() || !inside(&t, &srv.lib_root()) { return Ok(err("Not in the Library", 400)); }
                if t.is_dir() { open_in_explorer(&t); } else { reveal_in_explorer(&t); }
                return Ok(json_resp(&json!({"ok": true, "path": t.to_string_lossy()}), 200, false));
            } }
            if kind == "exports" { if let Some(p) = s(&b, "path").filter(|p| !p.is_empty()) { let d = PathBuf::from(p); if srv.export_dir_ok(&d) || d.parent().map(|x| srv.export_dir_ok(x)).unwrap_or(false) { target = d; } } }
            if let (Some(sub), None) = (s(&b, "sub").filter(|x| !x.is_empty()), s(&b, "path").filter(|x| !x.is_empty())) { target = target.join(safe_name(&sub, "untitled")); let _ = fs::create_dir_all(&target); }
            open_in_explorer(&target);
            Ok(json_resp(&json!({"ok": true, "path": target.to_string_lossy()}), 200, false))
        }
        "/api/screen-pick" => {
            // wait for one click anywhere on the screen and return that pixel (right-click or Escape cancels)
            if !screenpick::SUPPORTED { return Ok(err("Not available", 404)); }
            let r = tokio::task::spawn_blocking(screenpick::pick).await.map_err(|e| e.to_string())?;
            Ok(json_resp(&match r { Some((r, g, b)) => json!({"hex": format!("#{r:02x}{g:02x}{b:02x}")}), None => json!({"cancelled": true}) }, 200, false))
        }
        "/api/browse-folder" => {
            let b = json_body(body).await;
            let start = s(&b, "start").filter(|x| !x.is_empty()).or_else(|| srv.setting("lastExportDir").and_then(|v| v.as_str().map(String::from))).unwrap_or_else(|| srv.exports_dir().to_string_lossy().to_string());
            let title = s(&b, "title").unwrap_or_else(|| "Choose a folder".into());
            let s2 = srv.clone();
            let p = tokio::task::spawn_blocking(move || s2.pick_folder.as_ref().and_then(|f| f(&title, &start))).await.map_err(|e| e.to_string())?;
            if srv.pick_folder.is_none() { return Ok(err("The folder picker is only in the desktop app.", 500)); }
            if let Some(p) = &p { srv.allowed_export_dirs.lock().insert(resolve(Path::new(p))); }
            Ok(json_resp(&json!({"path": p}), 200, false))
        }
        "/api/browse-save" => {
            let b = json_body(body).await;
            let start = s(&b, "start").filter(|x| !x.is_empty()).or_else(|| srv.setting("lastProjectDir").and_then(|v| v.as_str().map(String::from))).unwrap_or_else(|| srv.projects_dir().to_string_lossy().to_string());
            let name = safe_name(&s(&b, "name").unwrap_or_default(), "Untitled");
            let title = s(&b, "title").unwrap_or_else(|| "Save project as".into());
            let s2 = srv.clone();
            let p = tokio::task::spawn_blocking(move || s2.pick_save.as_ref().and_then(|f| f(&title, &start, &format!("{name}.sfp")))).await.map_err(|e| e.to_string())?;
            if srv.pick_save.is_none() { return Ok(err("The save dialog is only in the desktop app.", 501)); }
            let p = p.map(|p| { let mut pb = PathBuf::from(p); if library::ext_of(&pb) != "sfp" { let mut s = pb.into_os_string(); s.push(".sfp"); pb = PathBuf::from(s); } pb });
            if let Some(pb) = &p {
                let r = resolve(pb); srv.allowed_project_files.lock().insert(r.clone());
                if let Some(par) = r.parent() { srv.set_setting("lastProjectDir", json!(par.to_string_lossy())); }
            }
            Ok(json_resp(&json!({"path": p.map(|x| resolve(&x).to_string_lossy().to_string())}), 200, false))
        }
        "/api/browse-project" => {
            let _ = read_body(body).await;
            let start = srv.setting("lastProjectDir").and_then(|v| v.as_str().map(String::from)).unwrap_or_else(|| srv.projects_dir().to_string_lossy().to_string());
            let s2 = srv.clone();
            let p = tokio::task::spawn_blocking(move || s2.pick_project.as_ref().and_then(|f| f("Open project", &start))).await.map_err(|e| e.to_string())?;
            if srv.pick_project.is_none() { return Ok(err("The file picker is only in the desktop app.", 501)); }
            if let Some(p) = &p { let r = resolve(Path::new(p)); srv.allowed_project_files.lock().insert(r.clone()); if let Some(par) = r.parent() { srv.set_setting("lastProjectDir", json!(par.to_string_lossy())); } }
            Ok(json_resp(&json!({"path": p}), 200, false))
        }
        "/api/export-dir" => {
            let b = json_body(body).await;
            if let Some(d) = s(&b, "path").filter(|x| !x.is_empty()) { if srv.export_dir_ok(Path::new(&d)) { srv.set_setting("lastExportDir", json!(PathBuf::from(d).to_string_lossy())); } }
            ok()
        }
        "/api/browse-model" => {
            let _ = read_body(body).await;
            let initial = srv.setting("recentModels").and_then(|v| v.as_array().and_then(|a| a.first().and_then(|x| x.as_str().map(String::from))))
                .and_then(|r| Path::new(&r).parent().map(|p| p.to_string_lossy().to_string())).unwrap_or_else(|| srv.models_dir().to_string_lossy().to_string());
            let s2 = srv.clone();
            let p = tokio::task::spawn_blocking(move || s2.pick_file.as_ref().and_then(|f| f("Open mesh", &initial))).await.map_err(|e| e.to_string())?;
            if srv.pick_file.is_none() { return Ok(err("The file picker is only in the desktop app. Type the path instead.", 500)); }
            if let Some(p) = &p { if let Some(par) = resolve(Path::new(p)).parent() { srv.allowed_model_dirs.lock().insert(par.to_path_buf()); } }
            Ok(json_resp(&json!({"path": p}), 200, false))
        }
        "/api/recent-model" => {
            let b = json_body(body).await;
            if let Some(p) = s(&b, "path").filter(|x| !x.is_empty()) {
                let rec: Vec<Value> = srv.setting("recentModels").and_then(|v| v.as_array().cloned()).unwrap_or_default().into_iter().filter(|r| r.as_str() != Some(&p)).take(9).collect();
                let mut all = vec![json!(p)]; all.extend(rec); srv.set_setting("recentModels", json!(all));
            }
            ok()
        }
        "/api/project-trash" => {
            // a project file the person deleted in the app goes to the Recycle Bin (only one this app may already read)
            let b = json_body(body).await;
            let Some(p) = s(&b, "path").filter(|x| !x.is_empty()) else { return Ok(err("No path", 400)); };
            let pb = resolve(Path::new(&p));
            let known = library::ext_of(&pb) == "sfp" && (inside(&pb, &srv.projects_dir()) || srv.allowed_project_files.lock().contains(&pb));
            if !known { return Ok(err("Not a project this app opened", 403)); }
            if pb.is_file() {
                let list = vec![pb.clone()];
                let r = tokio::task::spawn_blocking(move || trash::delete_all(&list).map_err(|e| e.to_string())).await.map_err(|e| e.to_string())?;
                if let Err(e) = r { return Ok(err(&format!("Could not move it to the Recycle Bin: {e}"), 500)); }
            }
            let rec: Vec<Value> = srv.setting("recentProjects").and_then(|v| v.as_array().cloned()).unwrap_or_default()
                .into_iter().filter(|r| r.as_str().map(|x| resolve(Path::new(x)) != pb).unwrap_or(false)).collect();
            srv.set_setting("recentProjects", json!(rec));
            ok()
        }
        "/api/recent-project" => {
            // remember a project you saved or opened (only one this app may already read: in Projects, or picked by you)
            let b = json_body(body).await;
            if let Some(p) = s(&b, "path").filter(|x| !x.is_empty()) {
                let pb = resolve(Path::new(&p)); let key = pb.to_string_lossy().to_string();
                let mut rec: Vec<Value> = srv.setting("recentProjects").and_then(|v| v.as_array().cloned()).unwrap_or_default()
                    .into_iter().filter(|r| r.as_str().map(|x| resolve(Path::new(x)) != pb).unwrap_or(false)).collect();
                let known = library::ext_of(&pb) == "sfp" && (inside(&pb, &srv.projects_dir()) || srv.allowed_project_files.lock().contains(&pb));
                if b.get("remove").and_then(|v| v.as_bool()).unwrap_or(false) { srv.set_setting("recentProjects", json!(rec)); }
                else if known { rec.truncate(15); let mut all = vec![json!(key)]; all.extend(rec); srv.set_setting("recentProjects", json!(all)); }
                else { return Ok(err("Not a project this app opened", 403)); }
            }
            ok()
        }
        "/api/window-state" => {
            let b = json_body(body).await;
            if let Some(st) = s(&b, "state") {
                let cur = srv.setting("window").and_then(|w| s(&w, "state"));
                if ["maximized", "fullscreen", "normal"].contains(&st.as_str()) && cur.as_deref() != Some(&st) { srv.set_setting("window", json!({"state": st})); }
            }
            ok()
        }
        "/api/ui-state" => {
            let b = json_body(body).await;
            if let Some(o) = b.as_object() {
                let data: Map<String, Value> = o.iter().filter(|(k, v)| k.starts_with("sp.") && v.as_str().map(|s| s.len() < 2_000_000).unwrap_or(false)).map(|(k, v)| (k.clone(), v.clone())).collect();
                let tmp = srv.ui_state_file().with_extension("tmp");
                if fs::write(&tmp, Value::Object(data).to_string()).is_ok() { let _ = fs::rename(&tmp, srv.ui_state_file()); }
            }
            ok()
        }
        _ if path.starts_with("/api/encode-png") => Ok(err("Use /api/encode-png?w=&h=", 400)),
        _ if path.starts_with("/api/native/") => {
            let _ = read_body(body).await; let cmd = path.trim_start_matches("/api/native/").to_string();
            let done = srv.native.as_ref().map(|f| f(&cmd)).unwrap_or(false);
            Ok(json_resp(&json!({"ok": done}), if done { 200 } else { 404 }, false))
        }
        "/api/library/rescan" => { let _ = read_body(body).await; let s2 = srv.clone(); let v = tokio::task::spawn_blocking(move || s2.library(true)).await.map_err(|e| e.to_string())?; Ok(json_resp(&v, 200, false)) }
        _ => Ok(err("Not found", 404)),
    }
}

/// Raw RGBA pixels (as read back from the GPU: bottom row first) → PNG, encoded natively on a worker thread.
/// Several maps are encoded at once (the page sends them without waiting), so a 4K export uses every core.
async fn encode_png(q: &std::collections::HashMap<String, String>, body: Body) -> Result<Resp, String> {
    let w: u32 = q.get("w").and_then(|v| v.parse().ok()).ok_or("w?")?; let h: u32 = q.get("h").and_then(|v| v.parse().ok()).ok_or("h?")?;
    let flip = q.get("flip").map(|v| v == "1").unwrap_or(true);
    let px = read_body(body).await?;
    if px.len() != (w as usize) * (h as usize) * 4 { return Err(format!("Expected {}x{} RGBA ({} bytes), got {}", w, h, w as usize * h as usize * 4, px.len())); }
    let png = tokio::task::spawn_blocking(move || -> Result<Vec<u8>, String> {
        // drop the alpha channel when every pixel is opaque (smaller files, like the browser encoder)
        let opaque = px.chunks_exact(4).all(|p| p[3] == 255);
        let row = w as usize * 4;
        let mut data: Vec<u8> = Vec::with_capacity(px.len());
        for y in 0..h as usize {
            let src = if flip { h as usize - 1 - y } else { y };
            let r = &px[src * row..(src + 1) * row];
            if opaque { for p in r.chunks_exact(4) { data.extend_from_slice(&p[..3]); } } else { data.extend_from_slice(r); }
        }
        let mut out = Vec::with_capacity(data.len() / 3);
        {
            let mut e = png::Encoder::new(&mut out, w, h);
            e.set_color(if opaque { png::ColorType::Rgb } else { png::ColorType::Rgba }); e.set_depth(png::BitDepth::Eight);
            e.set_compression(png::Compression::Fast); e.set_filter(png::FilterType::Paeth); e.set_adaptive_filter(png::AdaptiveFilterType::NonAdaptive);
            let mut wr = e.write_header().map_err(|e| e.to_string())?; wr.write_image_data(&data).map_err(|e| e.to_string())?;
        }
        Ok(out)
    }).await.map_err(|e| e.to_string())??;
    Ok(Response::builder().status(200).header("Content-Type", "image/png").header("Content-Length", png.len()).header("Cache-Control", "no-store").body(Body::from(png)).unwrap())
}

async fn delete(srv: &Arc<Server>, path: &str) -> Result<Resp, String> {
    if let Some(rel) = path.strip_prefix("/api/asset/") {
        // one of your own Library assets (a file, or a material's folder) to the Recycle Bin; presets cannot be deleted
        let custom = srv.lib_root().join(library::CUSTOM);
        let target = srv.lib_root().join(rel.replace('\\', "/"));
        if rel.contains("..") || !target.exists() || !inside(&target, &custom) || resolve(&target) == resolve(&custom) { return Ok(err("Only your own assets (Library\\Custom Imports) can be deleted", 403)); }
        // its thumbnail beside it goes too
        let side = target.with_extension("png");
        let mut list = vec![target.clone()];
        if side != target && side.exists() && inside(&side, &custom) && target.extension().map(|e| e == "json").unwrap_or(false) { list.push(side); }
        let r = tokio::task::spawn_blocking(move || trash::delete_all(&list).map_err(|e| e.to_string())).await.map_err(|e| e.to_string())?;
        if let Err(e) = r { return Ok(err(&format!("Could not move it to the Recycle Bin: {e}"), 500)); }
        srv.drop_library_cache();
        return Ok(json_resp(&json!({"ok": true}), 200, false));
    }
    if path == "/api/autosave" {
        let d = srv.autosave_dir(); for f in ["autosave.sfp", "autosave.json"] { let _ = fs::remove_file(d.join(f)); }
        return Ok(json_resp(&json!({"ok": true}), 200, false));
    }
    Ok(err("Not found", 404))
}

// ---------------------------------------------------------------- start
/// Is a SurfacePaint server already answering on this port?
pub fn already_running(port: u16) -> bool {
    use std::io::{Read, Write};
    let Ok(mut s) = std::net::TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), std::time::Duration::from_millis(500)) else { return false };
    let _ = s.set_read_timeout(Some(std::time::Duration::from_millis(800)));
    let _ = s.write_all(format!("GET /api/info HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n").as_bytes());
    let mut buf = vec![0u8; 4096]; let n = s.read(&mut buf).unwrap_or(0);
    String::from_utf8_lossy(&buf[..n]).contains(APP_NAME)
}

/// Bind the configured port (or any free one when it is taken).
pub fn bind(srv: &Server) -> std::io::Result<std::net::TcpListener> {
    let want = srv.setting("port").and_then(|v| v.as_u64()).unwrap_or(7420) as u16;
    let l = std::net::TcpListener::bind(("127.0.0.1", want)).or_else(|_| std::net::TcpListener::bind(("127.0.0.1", 0)))?;
    *srv.port.lock() = l.local_addr()?.port();
    l.set_nonblocking(true)?;
    for p in [srv.lib_root(), srv.projects_dir(), srv.exports_dir(), srv.models_dir()] { let _ = fs::create_dir_all(p); }
    Ok(l)
}

pub async fn serve(srv: Arc<Server>, listener: std::net::TcpListener) -> std::io::Result<()> {
    let app = axum::Router::new().fallback(handle).with_state(srv);
    let l = tokio::net::TcpListener::from_std(listener)?;
    axum::serve(l, app).await
}

/// The SurfacePaint folder: next to the program (or one level up), the one holding app/dist/index.html.
pub fn find_root() -> PathBuf {
    if let Ok(r) = std::env::var("SURFACEPAINT_ROOT") { return PathBuf::from(r); }
    let exe = std::env::current_exe().ok().and_then(|p| p.parent().map(|p| p.to_path_buf())).unwrap_or_default();
    for c in [exe.clone(), exe.parent().map(|p| p.to_path_buf()).unwrap_or_default(), std::env::current_dir().unwrap_or_default()] {
        if c.join("app").join("dist").join("index.html").exists() { return c; }
    }
    exe
}

#[allow(dead_code)]
fn _unused(_: HeaderValue, _: StatusCode) {}
