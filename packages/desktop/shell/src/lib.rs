//! The desktop side shared by the Forge apps (VectorForge, MotionForge, the launcher): one copy, packages/desktop/shell.
//! A change here reaches every exe built on it.
//!
//! The web app is built into the program and served on `http://127.0.0.1:<port>`, next to an API that gives the page
//! what a browser can't: files of any size (streamed, never held whole), Windows' own dialogs, storage on disk with no
//! quota, the installed fonts, and pictures encoded on every CPU core. `window` puts a Tauri 2 window around it.
//!
//! Only the page itself can use the API: every call carries a key made at each start and written into the page, and
//! calls from other web sites (or with another host name) are refused.
pub mod assoc;
pub mod fonts;
pub mod picker;
pub mod pictures;
pub mod store;
pub mod system;
pub mod trash;
#[cfg(feature = "window")]
pub mod window;

use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, Method, Request, Response};
use futures_util::StreamExt;
use parking_lot::Mutex;
use percent_encoding::percent_decode_str;
use serde_json::{json, Value};
use std::borrow::Cow;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

pub type Query = HashMap<String, String>;
/// Work an app adds of its own (tracing, for example): the query and the request's bytes in, bytes out. Runs on a worker thread.
pub type Job = fn(&Query, Vec<u8>) -> Result<Vec<u8>, String>;

/// A file type the app offers to open.
pub struct FileType {
    pub ext: &'static str,
    /// The registry's name for it ("VectorForge.vforge").
    pub prog: &'static str,
    pub desc: &'static str,
    /// The app's own format: it becomes the default outright and gets the project icon.
    pub own: bool,
}

/// What makes one app different from the other.
pub struct App {
    /// The product's name (brand/brand.json).
    pub name: String,
    /// The folder in %APPDATA% and the browser profile keep these names whatever the product is called.
    pub id: &'static str,
    pub description: &'static str,
    pub version: &'static str,
    pub port: u16,
    pub types: &'static [FileType],
    /// Files the program opens when they are dropped on it or come from Explorer.
    pub opens: &'static [&'static str],
    /// The built web app: a path ("assets/index.js") to its bytes.
    pub asset: fn(&str) -> Option<Cow<'static, [u8]>>,
    pub project_icon: &'static [u8],
    /// Helper programs of older versions, removed from the data folder.
    pub retired: &'static [&'static str],
    pub jobs: &'static [(&'static str, Job)],
    /// The window's size the first time, for an app that doesn't need the whole screen; `None` starts maximized.
    pub size: Option<(f64, f64)>,
}

/// What a dialog is asked for.
#[derive(Debug, Clone)]
pub struct Ask { pub kind: String, pub title: String, pub dir: String, pub name: String, pub multiple: bool, pub filters: Vec<(String, Vec<String>)> }

#[derive(Default)]
pub struct Hooks {
    /// Windows' dialogs: the chosen paths, empty when cancelled.
    pub dialog: Option<Arc<dyn Fn(&Ask) -> Vec<String> + Send + Sync>>,
    /// Window commands: "focus", "fullscreen", "exit".
    pub window: Option<Arc<dyn Fn(&str) -> bool + Send + Sync>>,
}

pub struct Shell {
    pub app: App,
    pub data: PathBuf,
    pub port: Mutex<u16>,
    pub token: String,
    pub hooks: Mutex<Hooks>,
    pub store: store::Store,
    pub pictures: pictures::Sessions,
    /// Files to open that the program was started with.
    pub launch: Mutex<Vec<String>>,
    events: Mutex<Vec<Value>>,
    wake: tokio::sync::Notify,
    /// The page answered the close request and is saving.
    pub saving: AtomicBool,
    pub closing: AtomicBool,
}

impl Shell {
    pub fn new(app: App) -> Self {
        let data = std::env::var_os("FORGE_DATA").map(PathBuf::from).unwrap_or_else(|| dirs::config_dir().unwrap_or_else(std::env::temp_dir).join(app.id));
        let _ = std::fs::create_dir_all(&data);
        let mut key = [0u8; 24];
        getrandom::fill(&mut key).expect("no random numbers");
        Shell {
            store: store::Store::new(data.join("data")), pictures: pictures::Sessions::new(data.join("temp")), data, port: Mutex::new(app.port),
            token: key.iter().map(|b| format!("{b:02x}")).collect(), hooks: Mutex::new(Hooks::default()), launch: Mutex::new(vec![]), events: Mutex::new(vec![]),
            wake: tokio::sync::Notify::new(), saving: AtomicBool::new(false), closing: AtomicBool::new(false), app,
        }
    }
    /// Tell the page something (it asks for events all the time).
    pub fn send(&self, v: Value) { self.events.lock().push(v); self.wake.notify_one(); }
    /// The files among a program's arguments that the app opens, as full paths.
    pub fn files_in<I: IntoIterator<Item = String>>(&self, args: I, cwd: &Path) -> Vec<String> {
        args.into_iter().skip(1).filter(|a| !a.starts_with("--") && Path::new(a).extension().is_some_and(|e| self.app.opens.contains(&e.to_string_lossy().to_lowercase().as_str())))
            .map(|a| { let p = PathBuf::from(&a); if p.is_absolute() { a } else { cwd.join(p).to_string_lossy().into_owned() } }).collect()
    }
    /// What the page needs before its own code starts.
    fn boot(&self) -> String {
        let files = std::mem::take(&mut *self.launch.lock());
        let v = json!({
            "token": self.token, "name": self.app.name, "version": self.app.version, "files": files, "framework": "Tauri 2",
            "exe": std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(), "data": self.data.to_string_lossy(),
            "system": system::info(&self.data), "settings": self.store.settings(), "fresh": !self.store.has_settings(), "migrated": self.store.migrated(),
        });
        // Nothing in the settings may end the script early.
        format!("<script>window.__FORGE__={}</script>", v.to_string().replace('<', "\\u003c").replace('\u{2028}', "\\u2028").replace('\u{2029}', "\\u2029"))
    }
}

type Resp = Response<Body>;
fn respond(status: u16, kind: &str, body: impl Into<Body>) -> Resp { Response::builder().status(status).header("Content-Type", kind).header("Cache-Control", "no-store").header("X-Content-Type-Options", "nosniff").header("X-Frame-Options", "DENY").body(body.into()).unwrap() }
fn ok(v: Value) -> Resp { respond(200, "application/json; charset=utf-8", v.to_string()) }
fn fail(status: u16, msg: impl std::fmt::Display) -> Resp { respond(status, "application/json; charset=utf-8", json!({ "error": msg.to_string() }).to_string()) }

fn query(q: Option<&str>) -> Query {
    q.unwrap_or("").split('&').filter(|s| !s.is_empty()).map(|kv| {
        let (k, v) = kv.split_once('=').unwrap_or((kv, ""));
        let d = |s: &str| percent_decode_str(&s.replace('+', " ")).decode_utf8_lossy().into_owned();
        (d(k), d(v))
    }).collect()
}
pub fn num<T: std::str::FromStr>(q: &Query, k: &str) -> Option<T> { q.get(k).and_then(|v| v.parse().ok()) }
async fn bytes_of(b: Body) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut s = b.into_data_stream();
    while let Some(c) = s.next().await { out.extend_from_slice(&c.map_err(|e| e.to_string())?); }
    Ok(out)
}
async fn json_of(b: Body) -> Value { bytes_of(b).await.ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_else(|| json!({})) }
fn text(v: &Value, k: &str) -> String { v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string() }

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> { tokio::task::spawn_blocking(f).await.map_err(|e| e.to_string()) }

/// The same page, host and key: anything else is turned away.
fn allowed(sh: &Shell, h: &HeaderMap, api: bool) -> bool {
    let port = *sh.port.lock();
    let get = |k: &str| h.get(k).and_then(|v| v.to_str().ok()).unwrap_or("").to_lowercase();
    if get("host") != format!("127.0.0.1:{port}") { return false; }
    if !api { return true; }
    let origin = get("origin");
    (origin.is_empty() || origin == format!("http://127.0.0.1:{port}")) && get("x-forge-token") == sh.token
}

async fn handle(State(sh): State<Arc<Shell>>, req: Request<Body>) -> Resp {
    let (parts, body) = req.into_parts();
    let path = percent_decode_str(parts.uri.path()).decode_utf8_lossy().into_owned();
    let api = path.starts_with("/api/");
    if !allowed(&sh, &parts.headers, api) { return fail(403, "This address is only for the app itself."); }
    if !api { return page(&sh, &path); }
    let q = query(parts.uri.query());
    match api_call(&sh, parts.method, &path[5..], q, body).await { Ok(r) => r, Err(e) => fail(500, e) }
}

fn page(sh: &Shell, path: &str) -> Resp {
    let p = path.trim_start_matches('/');
    let p = if p.is_empty() { "index.html" } else { p };
    let Some(data) = (sh.app.asset)(p) else { return fail(404, "Not found") };
    if p == "index.html" {
        let html = String::from_utf8_lossy(&data);
        let boot = sh.boot();
        return respond(200, "text/html; charset=utf-8", match html.find("<head>") { Some(i) => format!("{}{}{}", &html[..i + 6], boot, &html[i + 6..]), None => format!("{boot}{html}") });
    }
    let kind = match p.rsplit('.').next().unwrap_or("") { "js" | "mjs" => "text/javascript".into(), "wasm" => "application/wasm".into(), "woff2" => "font/woff2".into(), _ => mime_guess::from_path(p).first_raw().unwrap_or("application/octet-stream").to_string() };
    respond(200, &kind, data.into_owned())
}

/// A path the page sent: full paths only.
fn full(q: &str) -> Result<PathBuf, String> { let p = PathBuf::from(q); if p.is_absolute() { Ok(p) } else { Err(format!("Not a full path: {q}")) } }

static PART: AtomicU64 = AtomicU64::new(0);
/// Stream a request into a file beside the target, then swap it in: a failed save never harms the file that was there.
pub async fn save_stream(dest: &Path, body: Body) -> Result<u64, String> {
    if let Some(d) = dest.parent() { tokio::fs::create_dir_all(d).await.map_err(|e| e.to_string())?; }
    let tmp = dest.with_file_name(format!("{}.{}-{}.part", dest.file_name().unwrap_or_default().to_string_lossy(), std::process::id(), PART.fetch_add(1, Ordering::Relaxed)));
    let run = async {
        let mut f = tokio::fs::File::create(&tmp).await.map_err(|e| e.to_string())?;
        let (mut n, mut s) = (0u64, body.into_data_stream());
        while let Some(c) = s.next().await { let c = c.map_err(|e| format!("The save was cut off ({e})"))?; n += c.len() as u64; f.write_all(&c).await.map_err(|e| e.to_string())?; }
        f.flush().await.map_err(|e| e.to_string())?;
        f.sync_all().await.map_err(|e| e.to_string())?;
        drop(f);
        tokio::fs::rename(&tmp, dest).await.map_err(|e| e.to_string())?;
        Ok(n)
    };
    let r = run.await;
    if r.is_err() { let _ = tokio::fs::remove_file(&tmp).await; }
    r
}

/// A file's bytes (or a part of them), read as they are sent.
async fn send_file(p: &Path, pos: u64, size: Option<u64>) -> Result<Resp, String> {
    let mut f = match tokio::fs::File::open(p).await { Ok(f) => f, Err(e) => return Ok(fail(404, e)) };
    let m = f.metadata().await.map_err(|e| e.to_string())?;
    if !m.is_file() { return Ok(fail(404, "Not a file")); }
    let pos = pos.min(m.len());
    let n = size.unwrap_or(u64::MAX).min(m.len() - pos);
    if pos > 0 { f.seek(std::io::SeekFrom::Start(pos)).await.map_err(|e| e.to_string())?; }
    let mut r = respond(200, "application/octet-stream", Body::from_stream(tokio_util::io::ReaderStream::with_capacity(f.take(n), 1 << 20)));
    r.headers_mut().insert("Content-Length", n.into());
    Ok(r)
}

async fn api_call(sh: &Arc<Shell>, m: Method, path: &str, q: Query, body: Body) -> Result<Resp, String> {
    let arg = |k: &str| q.get(k).cloned().unwrap_or_default();
    match path {
        // ───── files ─────
        "fs/read" => send_file(&full(&arg("path"))?, num(&q, "pos").unwrap_or(0), num(&q, "size")).await,
        "fs/write" => {
            let p = full(&arg("path"))?;
            if let Some(pos) = num::<u64>(&q, "pos") {
                // A piece of a file being written: in place, at any position.
                let mut f = tokio::fs::OpenOptions::new().create(true).write(true).truncate(false).open(&p).await.map_err(|e| e.to_string())?;
                f.seek(std::io::SeekFrom::Start(pos)).await.map_err(|e| e.to_string())?;
                let mut s = body.into_data_stream();
                while let Some(c) = s.next().await { f.write_all(&c.map_err(|e| e.to_string())?).await.map_err(|e| e.to_string())?; }
                f.flush().await.map_err(|e| e.to_string())?;
                return Ok(ok(json!({ "ok": true })));
            }
            Ok(ok(json!({ "ok": true, "size": save_stream(&p, body).await? })))
        }
        "fs/rename" => { tokio::fs::rename(full(&arg("path"))?, full(&arg("to"))?).await.map_err(|e| e.to_string())?; Ok(ok(json!({ "ok": true }))) }
        "fs/stat" => match tokio::fs::metadata(full(&arg("path"))?).await {
            // `modified`: milliseconds since 1970 (linked files compare it to see that a file changed).
            Ok(m) => { let modified = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0); Ok(ok(json!({ "size": m.len(), "isFile": m.is_file(), "isDirectory": m.is_dir(), "modified": modified }))) }
            Err(e) => Ok(fail(404, e)) },
        "fs/list" => {
            let p = full(&arg("path"))?;
            Ok(ok(Value::Array(blocking(move || std::fs::read_dir(p).map(|d| d.flatten().map(|e| json!({ "entry": e.file_name().to_string_lossy(), "type": if e.path().is_dir() { "DIRECTORY" } else { "FILE" } })).collect::<Vec<_>>())).await?.map_err(|e| e.to_string())?)))
        }
        "fs/mkdir" => { tokio::fs::create_dir_all(full(&arg("path"))?).await.map_err(|e| e.to_string())?; Ok(ok(json!({ "ok": true }))) }
        // Moved to the recycle bin: for a project the person deletes (the app asks first).
        "fs/trash" => { let p = full(&arg("path"))?; blocking(move || trash::to_trash(&p)).await??; Ok(ok(json!({ "ok": true }))) }
        "fs/remove" => { tokio::fs::remove_file(full(&arg("path"))?).await.map_err(|e| e.to_string())?; Ok(ok(json!({ "ok": true }))) }
        "fs/reveal" => { system::reveal(&full(&arg("path"))?, arg("folder") == "1"); Ok(ok(json!({ "ok": true }))) }
        "fs/folder" => {
            let p = match arg("name").as_str() { "documents" => dirs::document_dir(), "pictures" => dirs::picture_dir(), "videos" => dirs::video_dir(), "downloads" => dirs::download_dir(), "desktop" => dirs::desktop_dir(), _ => None }.or_else(dirs::home_dir);
            Ok(ok(json!({ "path": p.unwrap_or_default().to_string_lossy() })))
        }
        // ───── Windows' dialogs ─────
        "dialog" => {
            let b = json_of(body).await;
            // A default path may be a folder, a file in a folder, or only a name.
            let start = text(&b, "path");
            let (dir, name) = split_start(&start);
            let ask = Ask {
                kind: text(&b, "kind"), title: text(&b, "title"), dir, name, multiple: b["multiple"] == true,
                filters: b["filters"].as_array().map(|a| a.iter().map(|f| (text(f, "name"), f["extensions"].as_array().map(|e| e.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default())).collect()).unwrap_or_default(),
            };
            // (Taken out first: the hooks stay free while a dialog is open.)
            let f = sh.hooks.lock().dialog.clone();
            let got = blocking(move || f.map(|f| f(&ask))).await?;
            Ok(match got { Some(p) => ok(json!({ "paths": p })), None => fail(501, "No dialogs here") })
        }
        // ───── the app's own storage ─────
        "store/settings" => { let b = json_of(body).await; let s = sh.clone(); blocking(move || s.store.merge(&b)).await??; Ok(ok(json!({ "ok": true }))) }
        "store/migrated" => { sh.store.set_migrated().map_err(|e| e.to_string())?; Ok(ok(json!({ "ok": true }))) }
        "store/list" => { let (s, d) = (sh.clone(), arg("dir")); Ok(ok(Value::Array(blocking(move || s.store.list(&d)).await?))) }
        "store/file" => {
            let p = sh.store.path(&arg("dir"), &arg("name"))?;
            match m {
                Method::GET => send_file(&p, 0, None).await,
                Method::PUT => Ok(ok(json!({ "size": save_stream(&p, body).await? }))),
                // `trash=1`: to the recycle bin (a project the person deleted), otherwise gone.
                Method::DELETE if arg("trash") == "1" => { let p2 = p.clone(); blocking(move || trash::to_trash(&p2)).await??; Ok(ok(json!({ "ok": true }))) }
                Method::DELETE => { if let Err(e) = tokio::fs::remove_file(&p).await { if e.kind() != std::io::ErrorKind::NotFound { return Err(e.to_string()); } } Ok(ok(json!({ "ok": true }))) }
                _ => Ok(fail(405, "GET, PUT or DELETE")),
            }
        }
        // ───── this computer ─────
        "fonts" => { let v = blocking(fonts::scan).await?; Ok(ok(Value::Array(v))) }
        "system" => Ok(ok(system::info(&sh.data))),
        "open" => { if system::open(&arg("url")) { Ok(ok(json!({ "ok": true }))) } else { Ok(fail(400, "Not something to open")) } }
        "clipboard" => {
            if m == Method::GET { return Ok(match blocking(|| arboard::Clipboard::new().and_then(|mut c| c.get_text())).await? { Ok(t) => ok(json!({ "text": t })), Err(arboard::Error::ContentNotAvailable) => ok(json!({ "text": "" })), Err(e) => fail(500, e) }); }
            let t = String::from_utf8_lossy(&bytes_of(body).await?).into_owned();
            Ok(match blocking(move || arboard::Clipboard::new().and_then(|mut c| c.set_text(t))).await? { Ok(()) => ok(json!({ "ok": true })), Err(e) => fail(500, e) })
        }
        "pick" => { let line = arg("mode") == "line"; let title = sh.app.name.clone(); Ok(respond(200, "application/json", blocking(move || picker::pick(line, &title)).await?)) }
        "types/register" => { let s = sh.clone(); let done = blocking(move || assoc::register(&s)).await?; if done && arg("settings") == "1" { system::open(&format!("ms-settings:defaultapps?registeredAppUser={}", sh.app.id)); } Ok(ok(json!({ "ok": done }))) }
        "types/icons" => { let s = sh.clone(); Ok(ok(json!({ "ok": blocking(move || assoc::redraw_icons(&s)).await? }))) }
        // ───── pictures: any size, encoded here ─────
        "picture/start" => Ok(ok(json!({ "id": sh.pictures.start(&arg("type"), num(&q, "w").ok_or("w?")?, num(&q, "h").ok_or("h?")?, num(&q, "quality").unwrap_or(92))? }))),
        "picture/rows" => {
            let (s, id, px) = (sh.clone(), num(&q, "id").ok_or("id?")?, bytes_of(body).await?);
            blocking(move || s.pictures.rows(id, &px)).await??;
            Ok(ok(json!({ "ok": true })))
        }
        "picture/finish" => { let (s, id) = (sh.clone(), num(&q, "id").ok_or("id?")?); Ok(ok(json!({ "size": blocking(move || s.pictures.finish(id)).await?? }))) }
        "picture/file" => {
            let id = num(&q, "id").ok_or("id?")?;
            if m == Method::DELETE { sh.pictures.drop_one(id); return Ok(ok(json!({ "ok": true }))); }
            send_file(&sh.pictures.file(id), 0, None).await
        }
        // ───── the window ─────
        "events" => {
            for _ in 0..2 {
                let got = std::mem::take(&mut *sh.events.lock());
                if !got.is_empty() { return Ok(ok(Value::Array(got))); }
                let _ = tokio::time::timeout(std::time::Duration::from_secs(25), sh.wake.notified()).await;
            }
            Ok(ok(json!([])))
        }
        "window/saving" => { sh.saving.store(true, Ordering::SeqCst); Ok(ok(json!({ "ok": true }))) }
        _ if path.starts_with("window/") => { let cmd = path[7..].to_string(); let f = sh.hooks.lock().window.clone(); let done = blocking(move || f.is_some_and(|f| f(&cmd))).await?; Ok(ok(json!({ "ok": done }))) }
        _ if path.starts_with("job/") => {
            let Some((_, f)) = sh.app.jobs.iter().find(|j| j.0 == &path[4..]) else { return Ok(fail(404, "No such job")) };
            let data = bytes_of(body).await?;
            let f = *f;
            Ok(respond(200, "application/octet-stream", blocking(move || f(&q, data)).await??))
        }
        _ => Ok(fail(404, "Not found")),
    }
}

/// A dialog's starting place from one text: "C:\Art\" or "C:\Art" (a folder), "C:\Art\a.png", or only "a.png".
fn split_start(s: &str) -> (String, String) {
    if s.is_empty() { return Default::default(); }
    if Path::new(s).is_dir() { return (s.into(), String::new()); }
    match s.rfind(['\\', '/']) { Some(i) => (s[..=i].into(), s[i + 1..].into()), None => (String::new(), s.into()) }
}

/// Is this app already answering on its port (an older version still open, for example)?
pub fn port_free(port: u16) -> bool { std::net::TcpListener::bind(("127.0.0.1", port)).is_ok() }

/// The app's own port. Another one only when it's taken and nothing is left in the browser's storage to bring over:
/// that storage belongs to the address.
pub fn bind(sh: &Shell) -> std::io::Result<std::net::TcpListener> {
    let l = match std::net::TcpListener::bind(("127.0.0.1", sh.app.port)) { Ok(l) => l, Err(e) if !sh.store.migrated() => return Err(e), Err(_) => std::net::TcpListener::bind(("127.0.0.1", 0))? };
    *sh.port.lock() = l.local_addr()?.port();
    l.set_nonblocking(true)?;
    Ok(l)
}
pub async fn serve(sh: Arc<Shell>, l: std::net::TcpListener) -> std::io::Result<()> {
    axum::serve(tokio::net::TcpListener::from_std(l)?, axum::Router::new().fallback(handle).with_state(sh)).await
}

/// The server alone, with no window (`--serve`, and builds without the `window` feature): for tests. Dialogs answer with
/// the lines of the file named by FORGE_DIALOG, one call after another (paths separated by `|`; an empty line cancels).
/// Lines on its input stand in for Windows: `close` (the window's button) and `open <path>` (a double-click in Explorer).
pub fn headless(app: App) {
    let sh = Arc::new(Shell::new(app));
    let cwd = std::env::current_dir().unwrap_or_default();
    *sh.launch.lock() = sh.files_in(std::env::args().filter(|a| a != "--serve"), &cwd);
    if let Ok(f) = std::env::var("FORGE_DIALOG") {
        sh.hooks.lock().dialog = Some(Arc::new(move |_| {
            let all = std::fs::read_to_string(&f).unwrap_or_default();
            let (first, rest) = all.split_once('\n').unwrap_or((&all, ""));
            let _ = std::fs::write(&f, rest);
            first.trim().split('|').filter(|s| !s.is_empty()).map(String::from).collect()
        }));
    }
    sh.hooks.lock().window = Some(Arc::new(|cmd| { if cmd == "exit" { std::thread::spawn(|| { std::thread::sleep(std::time::Duration::from_millis(100)); std::process::exit(0) }); } true }));
    let s = sh.clone();
    std::thread::spawn(move || for line in std::io::stdin().lines().map_while(Result::ok) { match line.split_once(' ') { Some(("open", p)) => s.send(json!({ "open": [p] })), _ if line == "close" => s.send(json!({ "close": true })), _ => {} } });
    let l = bind(&sh).expect("the port is taken");
    println!("http://127.0.0.1:{}/", sh.port.lock());
    tokio::runtime::Runtime::new().unwrap().block_on(serve(sh, l)).unwrap();
}
