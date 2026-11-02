//! Headless SurfacePaint server (the same server the desktop app runs inside its window). For testing and for
//! running the app in a browser without Python: `spserver [--root <SurfacePaint folder>]`.
use std::sync::Arc;

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let root = args.iter().position(|a| a == "--root").and_then(|i| args.get(i + 1)).map(std::path::PathBuf::from).unwrap_or_else(spserver::find_root);
    let srv = spserver::Server::new(root);
    // a project to open (as when it is double-clicked in Explorer): any .sfp argument
    if let Some(p) = args.iter().skip(1).find(|a| a.to_lowercase().ends_with(".sfp")) { srv.set_pending_open(p); }
    let l = spserver::bind(&srv).expect("could not open a port");
    println!("  {} {} (Rust)\n  Running at  http://127.0.0.1:{}/\n  Library     {}", spserver::APP_NAME, spserver::VERSION, *srv.port.lock(), srv.lib_root().display());
    spserver::serve(Arc::new(srv), l).await.expect("server stopped");
}
