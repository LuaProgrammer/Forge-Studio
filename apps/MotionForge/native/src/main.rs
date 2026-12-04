// MotionForge desktop helper for Windows (mf-native.exe), started by the app with Neutralino's os.execCommand.
// Cloned from VectorForge's vf-native, without its gradient-line mode.
//
//   mf-native pick                    a color from anywhere on any monitor        → {"hex":"#rrggbb","x":…,"y":…}
//   mf-native register [app.exe]      (or the path on stdin) make .mfproj files open with MotionForge → {"ok":true}
//   mf-native open <app.exe> <file>   the file association's command: hands the file to the running app, or starts it
//   (a cancelled pick prints {"cancel":true})
//
// Picking: every monitor is captured first, then a borderless top-most window covering the whole virtual desktop shows
// that still picture. The pointer only ever meets this window, so nothing underneath sees a hover or a click, and the
// colors come from the capture (exact pixels, any monitor, any DPI: the process is per-monitor DPI aware).
// A magnifier follows the pointer with the pixel's hex; arrow keys move one pixel, Enter picks, Esc / right-click
// cancels.
#![windows_subsystem = "windows"]

use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::ptr::{null, null_mut};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::System::Registry::*;
use windows_sys::Win32::UI::HiDpi::*;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
use windows_sys::Win32::UI::Shell::*;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

fn w(s: &str) -> Vec<u16> { OsStr::new(s).encode_wide().chain(Some(0)).collect() }

// ───────────────────────── the capture ─────────────────────────

struct Shot { x: i32, y: i32, w: i32, h: i32, dc: HDC, px: *const u32 }
impl Shot {
    /// Every monitor at once (the virtual desktop), as a 32-bit top-down DIB selected into a memory DC.
    unsafe fn take() -> Shot {
        let (x, y) = (GetSystemMetrics(SM_XVIRTUALSCREEN), GetSystemMetrics(SM_YVIRTUALSCREEN));
        let (w, h) = (GetSystemMetrics(SM_CXVIRTUALSCREEN).max(1), GetSystemMetrics(SM_CYVIRTUALSCREEN).max(1));
        let screen = GetDC(null_mut());
        let dc = CreateCompatibleDC(screen);
        let mut bi: BITMAPINFO = std::mem::zeroed();
        bi.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
        bi.bmiHeader.biWidth = w; bi.bmiHeader.biHeight = -h; bi.bmiHeader.biPlanes = 1; bi.bmiHeader.biBitCount = 32;
        let mut bits: *mut core::ffi::c_void = null_mut();
        let bmp = CreateDIBSection(screen, &bi, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
        SelectObject(dc, bmp as HGDIOBJ);
        BitBlt(dc, 0, 0, w, h, screen, x, y, SRCCOPY | CAPTUREBLT);
        ReleaseDC(null_mut(), screen);
        Shot { x, y, w, h, dc, px: bits as *const u32 }
    }
    /// The color at a point of the capture (window coordinates = capture coordinates).
    fn at(&self, x: i32, y: i32) -> (u8, u8, u8) {
        let (x, y) = (x.clamp(0, self.w - 1), y.clamp(0, self.h - 1));
        let v = unsafe { *self.px.add((y * self.w + x) as usize) };
        (((v >> 16) & 255) as u8, ((v >> 8) & 255) as u8, (v & 255) as u8)
    }
    fn hex(&self, x: i32, y: i32) -> String { let (r, g, b) = self.at(x, y); format!("#{:02x}{:02x}{:02x}", r, g, b) }
}

// ───────────────────────── the picking window ─────────────────────────

struct State {
    shot: Shot,
    back: HDC,
    cur: (i32, i32),
    font: HFONT,
    out: Option<String>,
    loupe: RECT,
}

const ZOOM: i32 = 10;
const CELLS: i32 = 15;
const LOUPE: i32 = ZOOM * CELLS;

fn rect(l: i32, t: i32, r: i32, b: i32) -> RECT { RECT { left: l, top: t, right: r, bottom: b } }
fn union(a: RECT, b: RECT) -> RECT { rect(a.left.min(b.left), a.top.min(b.top), a.right.max(b.right), a.bottom.max(b.bottom)) }

impl State {
    /// Where the magnifier (and its label) goes for the pointer: below right, flipped near the screen's edges.
    fn loupe_rect(&self) -> RECT {
        let (cx, cy) = self.cur;
        let (mut x, mut y) = (cx + 24, cy + 24);
        if x + LOUPE + 4 > self.shot.w { x = cx - 24 - LOUPE; }
        if y + LOUPE + 34 > self.shot.h { y = cy - 24 - LOUPE - 30; }
        rect(x - 2, y - 2, x + LOUPE + 2, y + LOUPE + 30)
    }
    unsafe fn paint(&mut self, hwnd: HWND) {
        let mut ps: PAINTSTRUCT = std::mem::zeroed();
        let dc = BeginPaint(hwnd, &mut ps);
        let r = ps.rcPaint;
        // The still picture, then the magnifier and its label, all into the back buffer, then one copy out.
        BitBlt(self.back, r.left, r.top, r.right - r.left, r.bottom - r.top, self.shot.dc, r.left, r.top, SRCCOPY);
        let l = self.loupe_rect();
        self.loupe = l;
        let (lx, ly) = (l.left + 2, l.top + 2);
        SetStretchBltMode(self.back, COLORONCOLOR);
        StretchBlt(self.back, lx, ly, LOUPE, LOUPE, self.shot.dc, self.cur.0 - CELLS / 2, self.cur.1 - CELLS / 2, CELLS, CELLS, SRCCOPY);
        let frame = |dc: HDC, rc: RECT, color: u32| { let b = CreateSolidBrush(color); FrameRect(dc, &rc, b); DeleteObject(b as HGDIOBJ); };
        frame(self.back, rect(lx - 1, ly - 1, lx + LOUPE + 1, ly + LOUPE + 1), 0xffffff);
        frame(self.back, rect(lx - 2, ly - 2, lx + LOUPE + 2, ly + LOUPE + 2), 0x000000);
        let c0 = lx + (CELLS / 2) * ZOOM;
        let c1 = ly + (CELLS / 2) * ZOOM;
        frame(self.back, rect(c0 - 1, c1 - 1, c0 + ZOOM + 1, c1 + ZOOM + 1), 0x000000);
        frame(self.back, rect(c0, c1, c0 + ZOOM, c1 + ZOOM), 0xffffff);
        // Label: swatch and hex.
        let (cr, cg, cb) = self.shot.at(self.cur.0, self.cur.1);
        let bg = CreateSolidBrush(0x00262626);
        let lab = rect(lx - 2, ly + LOUPE + 2, lx + LOUPE + 2, ly + LOUPE + 28);
        FillRect(self.back, &lab, bg); DeleteObject(bg as HGDIOBJ);
        let sw = CreateSolidBrush((cb as u32) << 16 | (cg as u32) << 8 | cr as u32);
        let swr = rect(lx + 4, ly + LOUPE + 7, lx + 20, ly + LOUPE + 23);
        FillRect(self.back, &swr, sw); DeleteObject(sw as HGDIOBJ);
        frame(self.back, swr, 0xffffff);
        let old = SelectObject(self.back, self.font as HGDIOBJ);
        SetBkMode(self.back, TRANSPARENT as i32);
        SetTextColor(self.back, 0xffffff);
        let txt = self.shot.hex(self.cur.0, self.cur.1)[1..].to_uppercase();
        let mut t: Vec<u16> = txt.encode_utf16().collect();
        let mut tr = rect(lx + 26, ly + LOUPE + 2, lx + LOUPE + 2, ly + LOUPE + 28);
        DrawTextW(self.back, t.as_mut_ptr(), t.len() as i32, &mut tr, DT_LEFT | DT_VCENTER | DT_SINGLELINE);
        SelectObject(self.back, old);
        BitBlt(dc, r.left, r.top, r.right - r.left, r.bottom - r.top, self.back, r.left, r.top, SRCCOPY);
        EndPaint(hwnd, &ps);
    }
    /// The pointer's pixel as the answer.
    fn picked(&self) -> String {
        let (x, y) = self.cur;
        format!("{{\"hex\":\"{}\",\"x\":{},\"y\":{}}}", self.shot.hex(x, y), x + self.shot.x, y + self.shot.y)
    }
}

unsafe fn state(hwnd: HWND) -> Option<&'static mut State> { (GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut State).as_mut() }

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    let Some(st) = state(hwnd) else { return DefWindowProcW(hwnd, msg, wp, lp) };
    let pos = || ((lp & 0xffff) as i16 as i32, ((lp >> 16) & 0xffff) as i16 as i32);
    let dirty = |st: &State| {
        let r = union(st.loupe, st.loupe_rect());
        InvalidateRect(hwnd, &r, 0);
    };
    let done = |st: &mut State, out: Option<String>| { st.out = out.or(Some("{\"cancel\":true}".into())); DestroyWindow(hwnd); };
    match msg {
        WM_PAINT => { st.paint(hwnd); 0 }
        WM_ERASEBKGND => 1,
        WM_SETCURSOR => { SetCursor(LoadCursorW(null_mut(), IDC_CROSS)); 1 }
        WM_MOUSEMOVE => { st.cur = pos(); dirty(st); 0 }
        WM_LBUTTONDOWN => { st.cur = pos(); let o = st.picked(); done(st, Some(o)); 0 }
        WM_RBUTTONDOWN => { done(st, None); 0 }
        WM_KEYDOWN => {
            let k = wp as u16;
            if k == VK_ESCAPE { done(st, None); return 0; }
            if k == VK_RETURN { let o = st.picked(); done(st, Some(o)); return 0; }
            let (dx, dy) = match k { VK_LEFT => (-1, 0), VK_RIGHT => (1, 0), VK_UP => (0, -1), VK_DOWN => (0, 1), _ => (0, 0) };
            if dx != 0 || dy != 0 { let mut p: POINT = std::mem::zeroed(); GetCursorPos(&mut p); SetCursorPos(p.x + dx, p.y + dy); }
            0
        }
        WM_DESTROY => { PostQuitMessage(0); 0 }
        _ => DefWindowProcW(hwnd, msg, wp, lp),
    }
}

unsafe fn pick() -> String {
    let shot = Shot::take();
    let inst = GetModuleHandleW(null());
    let cls = w("MotionForgePicker");
    let mut wc: WNDCLASSW = std::mem::zeroed();
    wc.lpfnWndProc = Some(wndproc);
    wc.hInstance = inst;
    wc.lpszClassName = cls.as_ptr();
    RegisterClassW(&wc);
    let screen = GetDC(null_mut());
    let back = CreateCompatibleDC(screen);
    let bb = CreateCompatibleBitmap(screen, shot.w, shot.h);
    SelectObject(back, bb as HGDIOBJ);
    ReleaseDC(null_mut(), screen);
    let face = w("Segoe UI");
    let font = CreateFontW(-15, 0, 0, 0, 600, 0, 0, 0, DEFAULT_CHARSET as u32, 0, 0, CLEARTYPE_QUALITY as u32, 0, face.as_ptr());
    let mut p: POINT = std::mem::zeroed();
    GetCursorPos(&mut p);
    let st = Box::into_raw(Box::new(State { cur: (p.x - shot.x, p.y - shot.y), shot, back, font, out: None, loupe: rect(0, 0, 0, 0) }));
    let s = &*st;
    let title = w("MotionForge color picker");
    let hwnd = CreateWindowExW(WS_EX_TOPMOST | WS_EX_TOOLWINDOW, cls.as_ptr(), title.as_ptr(), WS_POPUP, s.shot.x, s.shot.y, s.shot.w, s.shot.h, null_mut(), null_mut(), inst, null());
    SetWindowLongPtrW(hwnd, GWLP_USERDATA, st as isize);
    ShowWindow(hwnd, SW_SHOW);
    SetForegroundWindow(hwnd);
    SetFocus(hwnd);
    let mut msg: MSG = std::mem::zeroed();
    while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 { TranslateMessage(&msg); DispatchMessageW(&msg); }
    let st = Box::from_raw(st);
    st.out.clone().unwrap_or_else(|| "{\"cancel\":true}".into())
}

// ───────────────────────── registry: file types ─────────────────────────

unsafe fn set(key: &str, name: Option<&str>, val: &str) -> bool {
    let k = w(key); let v = w(val); let n = name.map(w);
    RegSetKeyValueW(HKEY_CURRENT_USER, k.as_ptr(), n.as_ref().map_or(null(), |n| n.as_ptr()), REG_SZ, v.as_ptr() as *const _, (v.len() * 2) as u32) == 0
}

/// Make .mfproj files open with MotionForge: a ProgID whose open command goes through this helper (so a running app
/// gets the file), plus the "Open with" and Default apps entries. Nothing else claims .mfproj, so it becomes ours.
unsafe fn register(app: &str) -> String {
    let me = std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    let cmd = format!("\"{}\" open \"{}\" \"%1\"", me, app);
    let icon = format!("\"{}\",0", app);
    let prog = "MotionForge.mfproj";
    let mut ok = true;
    ok &= set(&format!("Software\\Classes\\{}", prog), None, "MotionForge project");
    ok &= set(&format!("Software\\Classes\\{}\\DefaultIcon", prog), None, &icon);
    ok &= set(&format!("Software\\Classes\\{}\\shell\\open\\command", prog), None, &cmd);
    ok &= set(&format!("Software\\Classes\\{}\\shell\\open", prog), Some("FriendlyAppName"), "MotionForge");
    ok &= set("Software\\Classes\\.mfproj\\OpenWithProgids", Some(prog), "");
    ok &= set("Software\\Classes\\.mfproj", None, prog);
    ok &= set("Software\\MotionForge\\Capabilities\\FileAssociations", Some(".mfproj"), prog);
    ok &= set("Software\\MotionForge\\Capabilities", Some("ApplicationName"), "MotionForge");
    ok &= set("Software\\MotionForge\\Capabilities", Some("ApplicationDescription"), "Keyframe animation editor for Roblox UI");
    ok &= set("Software\\RegisteredApplications", Some("MotionForge"), "Software\\MotionForge\\Capabilities");
    SHChangeNotify(SHCNE_ASSOCCHANGED as i32, SHCNF_IDLIST, null(), null());
    format!("{{\"ok\":{}}}", ok)
}

// ───────────────────────── open requests ─────────────────────────

/// The file association's command. A running app (its heartbeat file is fresh) gets the path through
/// open-requests.txt and is brought to the front; otherwise the app is started with the file.
unsafe fn open(app: &str, file: &str) -> String {
    let dir = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.to_path_buf())).unwrap_or_default();
    let fresh = std::fs::metadata(dir.join("running")).and_then(|m| m.modified()).ok()
        .and_then(|t| t.elapsed().ok()).map_or(false, |e| e.as_secs() < 8);
    if fresh {
        use std::io::Write;
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join("open-requests.txt")) { let _ = writeln!(f, "{}", file); }
        AllowSetForegroundWindow(ASFW_ANY);
        // Bring its window up (titles end with the app name).
        unsafe extern "system" fn each(h: HWND, _: LPARAM) -> BOOL {
            let mut buf = [0u16; 512];
            let n = GetWindowTextW(h, buf.as_mut_ptr(), 512);
            let t = String::from_utf16_lossy(&buf[..n.max(0) as usize]);
            if IsWindowVisible(h) != 0 && t.ends_with("MotionForge") { if IsIconic(h) != 0 { ShowWindow(h, SW_RESTORE); } SetForegroundWindow(h); return 0; }
            1
        }
        EnumWindows(Some(each), 0);
        return "{\"ok\":true,\"sent\":true}".into();
    }
    let ok = std::process::Command::new(app).arg(file).spawn().is_ok();
    format!("{{\"ok\":{},\"started\":true}}", ok)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2); }
    let out = unsafe {
        match args.get(1).map(|s| s.as_str()) {
            Some("pick") => pick(),
            // The app's path comes as an argument or on stdin (the app sends it there: no quoting through cmd.exe).
            Some("register") => {
                let app = args.get(2).cloned().unwrap_or_else(|| { let mut l = String::new(); let _ = std::io::stdin().read_line(&mut l); l.trim().to_string() });
                register(&app)
            }
            Some("open") if args.len() >= 4 => open(&args[2], &args[3]),
            Some("version") => "{\"version\":\"0.1.0\"}".into(),
            _ => "{\"error\":\"usage: mf-native pick | register <app.exe> | open <app.exe> <file> | version\"}".into(),
        }
    };
    println!("{}", out);
}
