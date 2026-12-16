//! What this computer has (memory, processors, room on the disk), and handing things to Windows.
use serde_json::{json, Value};
use std::path::Path;

/// `{ram, ramFree, cores, disk, diskFree}` in bytes; 0 where it can't be read.
pub fn info(dir: &Path) -> Value {
    let (ram, free) = memory();
    let (disk, dfree) = room(dir);
    json!({ "ram": ram, "ramFree": free, "cores": std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1), "disk": disk, "diskFree": dfree })
}
#[cfg(windows)]
fn memory() -> (u64, u64) {
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    unsafe { let mut m: MEMORYSTATUSEX = std::mem::zeroed(); m.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32; if GlobalMemoryStatusEx(&mut m) != 0 { (m.ullTotalPhys, m.ullAvailPhys) } else { (0, 0) } }
}
#[cfg(not(windows))]
fn memory() -> (u64, u64) {
    let t = std::fs::read_to_string("/proc/meminfo").unwrap_or_default();
    let g = |k: &str| t.lines().find(|l| l.starts_with(k)).and_then(|l| l.split_whitespace().nth(1)).and_then(|v| v.parse::<u64>().ok()).unwrap_or(0) * 1024;
    (g("MemTotal:"), g("MemAvailable:"))
}
#[cfg(windows)]
fn room(dir: &Path) -> (u64, u64) {
    use std::os::windows::ffi::OsStrExt;
    let w: Vec<u16> = dir.as_os_str().encode_wide().chain(Some(0)).collect();
    let (mut free, mut all) = (0u64, 0u64);
    unsafe { windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(w.as_ptr(), &mut free, &mut all, std::ptr::null_mut()); }
    (all, free)
}
#[cfg(not(windows))]
fn room(_: &Path) -> (u64, u64) { (0, 0) }

/// Show a file selected in its folder, or open a folder.
pub fn reveal(p: &Path, folder: bool) {
    let p = dunce::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // A path can't hold a quote on Windows, so this can't be broken out of.
        let _ = if folder { std::process::Command::new("explorer").arg(&p).spawn() } else { std::process::Command::new("explorer").raw_arg(format!("/select,\"{}\"", p.display())).spawn() };
    }
    #[cfg(not(windows))]
    { let d = if folder { Some(p.as_path()) } else { p.parent() }; if let Some(d) = d { let _ = std::process::Command::new("xdg-open").arg(d).spawn(); } }
}
/// A web page in the default browser, a page of Windows' Settings, or the suite's launcher. Nothing else.
pub fn open(url: &str) -> bool {
    if !(url.starts_with("https://") || url.starts_with("http://") || url.starts_with("ms-settings:") || url.starts_with("mailto:") || url.starts_with("forgestudio://")) { return false; }
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
        let w = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
        let (verb, u) = (w("open"), w(url));
        unsafe { ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), u.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL) as isize > 32 }
    }
    #[cfg(not(windows))]
    { std::process::Command::new("xdg-open").arg(url).spawn().is_ok() }
}
