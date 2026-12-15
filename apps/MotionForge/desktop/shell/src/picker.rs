//! A color, or the colors along a line, from anywhere on any monitor.
//!
//! Every monitor is captured first, then a borderless top-most window covering the whole virtual desktop shows that still
//! picture. The pointer only ever meets this window, so nothing underneath sees a hover or a click, and the colors come
//! from the capture (exact pixels, any monitor, any scale). A magnifier follows the pointer with the pixel's hex; arrow
//! keys move one pixel, Enter picks, Esc / right-click cancels. For a line: press-drag-release takes the colors along the
//! stroke; or click points one by one (Backspace removes the last) and double-click / Enter to finish.

/// `{"hex":"#rrggbb","x":…,"y":…}`, `{"samples":[[x,y,"#rrggbb"],…]}` or `{"cancel":true}`.
#[cfg(not(windows))]
pub fn pick(_line: bool, _app: &str) -> String { "{\"cancel\":true}".into() }
/// `{"hex":"#rrggbb","x":…,"y":…}`, `{"samples":[[x,y,"#rrggbb"],…]}` or `{"cancel":true}`.
#[cfg(windows)]
pub fn pick(line: bool, app: &str) -> String {
    // Its own thread: it has a message loop, and ending that must not end anything else.
    let app = app.to_string();
    std::thread::spawn(move || unsafe { imp::run(if line { imp::Mode::Line } else { imp::Mode::Pick }, &app) }).join().unwrap_or_else(|_| "{\"cancel\":true}".into())
}

#[cfg(windows)]
#[allow(static_mut_refs, unsafe_op_in_unsafe_fn)]
mod imp {
use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::ptr::{null, null_mut};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::HiDpi::*;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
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

#[derive(PartialEq)]
pub enum Mode { Pick, Line }
struct State {
    shot: Shot,
    back: HDC,
    mode: Mode,
    cur: (i32, i32),
    pts: Vec<(i32, i32)>,
    down: bool,
    clicking: bool,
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
    /// The polyline's (and the rubber band's) box, a little wider than the line.
    fn line_rect(&self) -> RECT {
        let mut r = rect(self.cur.0 - 4, self.cur.1 - 4, self.cur.0 + 4, self.cur.1 + 4);
        for p in &self.pts { r = union(r, rect(p.0 - 4, p.1 - 4, p.0 + 4, p.1 + 4)); }
        r
    }
    unsafe fn paint(&mut self, hwnd: HWND) {
        let mut ps: PAINTSTRUCT = std::mem::zeroed();
        let dc = BeginPaint(hwnd, &mut ps);
        let r = ps.rcPaint;
        // The still picture, then the line, the magnifier and its label, all into the back buffer, then one copy out.
        BitBlt(self.back, r.left, r.top, r.right - r.left, r.bottom - r.top, self.shot.dc, r.left, r.top, SRCCOPY);
        if self.mode == Mode::Line && !self.pts.is_empty() {
            let mut all = self.pts.clone();
            if self.clicking { all.push(self.cur); }
            for (width, color) in [(4, 0x000000u32), (2, 0xffffffu32)] {
                let pen = CreatePen(PS_SOLID, width, color);
                let old = SelectObject(self.back, pen as HGDIOBJ);
                MoveToEx(self.back, all[0].0, all[0].1, null_mut());
                for p in &all[1..] { LineTo(self.back, p.0, p.1); }
                SelectObject(self.back, old); DeleteObject(pen as HGDIOBJ);
            }
        }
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
        let tip = if self.mode == Mode::Line { if self.pts.is_empty() { "  drag or click points" } else { "  Enter / double-click" } } else { "" };
        let mut t: Vec<u16> = format!("{}{}", txt, tip).encode_utf16().collect();
        let mut tr = rect(lx + 26, ly + LOUPE + 2, lx + LOUPE + 2, ly + LOUPE + 28);
        DrawTextW(self.back, t.as_mut_ptr(), t.len() as i32, &mut tr, DT_LEFT | DT_VCENTER | DT_SINGLELINE);
        SelectObject(self.back, old);
        BitBlt(dc, r.left, r.top, r.right - r.left, r.bottom - r.top, self.back, r.left, r.top, SRCCOPY);
        EndPaint(hwnd, &ps);
    }
    /// The colors along the polyline, one sample per screen pixel (at most 4096).
    fn samples(&self) -> String {
        let mut out = Vec::new();
        let mut len = 0.0f64;
        for p in self.pts.windows(2) { len += (((p[1].0 - p[0].0) as f64).powi(2) + ((p[1].1 - p[0].1) as f64).powi(2)).sqrt(); }
        let step = (len / 4096.0).max(1.0);
        let mut carry = 0.0f64;
        for p in self.pts.windows(2) {
            let (dx, dy) = ((p[1].0 - p[0].0) as f64, (p[1].1 - p[0].1) as f64);
            let l = (dx * dx + dy * dy).sqrt();
            let mut s = carry;
            while s < l { let (x, y) = ((p[0].0 as f64 + dx * s / l).round() as i32, (p[0].1 as f64 + dy * s / l).round() as i32); out.push(format!("[{},{},\"{}\"]", x + self.shot.x, y + self.shot.y, self.shot.hex(x, y))); s += step; }
            carry = s - l;
        }
        let last = *self.pts.last().unwrap();
        out.push(format!("[{},{},\"{}\"]", last.0 + self.shot.x, last.1 + self.shot.y, self.shot.hex(last.0, last.1)));
        format!("{{\"samples\":[{}]}}", out.join(","))
    }
    fn finish_line(&mut self) {
        if self.pts.len() == 1 { let p = self.pts[0]; self.pts.push(p); }
        if self.pts.len() >= 2 { self.out = Some(self.samples()); }
    }
}

unsafe fn state(hwnd: HWND) -> Option<&'static mut State> { (GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut State).as_mut() }

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    let Some(st) = state(hwnd) else { return DefWindowProcW(hwnd, msg, wp, lp) };
    let pos = || ((lp & 0xffff) as i16 as i32, ((lp >> 16) & 0xffff) as i16 as i32);
    let dirty = |st: &State, extra: Option<RECT>| {
        let mut r = union(st.loupe, st.loupe_rect());
        if st.mode == Mode::Line { r = union(r, st.line_rect()); }
        if let Some(e) = extra { r = union(r, e); }
        InvalidateRect(hwnd, &r, 0);
    };
    let done = |st: &mut State, out: Option<String>| { st.out = out.or_else(|| st.out.take()).or(Some("{\"cancel\":true}".into())); DestroyWindow(hwnd); };
    match msg {
        WM_PAINT => { st.paint(hwnd); 0 }
        WM_ERASEBKGND => 1,
        WM_SETCURSOR => { SetCursor(LoadCursorW(null_mut(), IDC_CROSS)); 1 }
        WM_MOUSEMOVE => {
            let before = st.line_rect();
            st.cur = pos();
            if st.mode == Mode::Line && st.down {
                let last = *st.pts.last().unwrap();
                if (st.cur.0 - last.0).abs() + (st.cur.1 - last.1).abs() >= 2 { st.pts.push(st.cur); }
            }
            dirty(st, Some(before));
            0
        }
        WM_LBUTTONDOWN => {
            st.cur = pos();
            if st.mode == Mode::Pick { let (x, y) = st.cur; let o = format!("{{\"hex\":\"{}\",\"x\":{},\"y\":{}}}", st.shot.hex(x, y), x + st.shot.x, y + st.shot.y); done(st, Some(o)); return 0; }
            SetCapture(hwnd);
            if st.clicking { st.pts.push(st.cur); } else { st.pts = vec![st.cur]; st.down = true; }
            dirty(st, None);
            0
        }
        WM_LBUTTONUP => {
            ReleaseCapture();
            if st.mode == Mode::Line && st.down {
                st.down = false;
                let mut len = 0i32;
                for p in st.pts.windows(2) { len += (p[1].0 - p[0].0).abs() + (p[1].1 - p[0].1).abs(); }
                // A drag ends it; a click (no drag) starts clicking points instead.
                if len > 6 { st.finish_line(); let o = st.out.take(); done(st, o); } else { st.pts.truncate(1); st.clicking = true; dirty(st, None); }
            }
            0
        }
        WM_LBUTTONDBLCLK => { if st.mode == Mode::Line { st.cur = pos(); st.pts.push(st.cur); st.finish_line(); let o = st.out.take(); done(st, o); } 0 }
        WM_RBUTTONDOWN => { done(st, None); 0 }
        WM_KEYDOWN => {
            let k = wp as u16;
            if k == VK_ESCAPE { done(st, None); return 0; }
            if k == VK_RETURN {
                if st.mode == Mode::Pick { let (x, y) = st.cur; let o = format!("{{\"hex\":\"{}\",\"x\":{},\"y\":{}}}", st.shot.hex(x, y), x + st.shot.x, y + st.shot.y); done(st, Some(o)); }
                else { if st.clicking { st.pts.push(st.cur); } st.finish_line(); let o = st.out.take(); done(st, o); }
                return 0;
            }
            if k == VK_BACK && st.mode == Mode::Line && st.clicking && st.pts.len() > 1 { let b = st.line_rect(); st.pts.pop(); dirty(st, Some(b)); return 0; }
            let (dx, dy) = match k { VK_LEFT => (-1, 0), VK_RIGHT => (1, 0), VK_UP => (0, -1), VK_DOWN => (0, 1), _ => (0, 0) };
            if dx != 0 || dy != 0 { let mut p: POINT = std::mem::zeroed(); GetCursorPos(&mut p); SetCursorPos(p.x + dx, p.y + dy); }
            0
        }
        WM_DESTROY => { PostQuitMessage(0); 0 }
        _ => DefWindowProcW(hwnd, msg, wp, lp),
    }
}

pub unsafe fn run(mode: Mode, app: &str) -> String {
    // True pixels on every monitor, whatever the window's own scale.
    SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    let shot = Shot::take();
    let inst = GetModuleHandleW(null());
    let cls = w("ForgeScreenPicker");
    let mut wc: WNDCLASSW = std::mem::zeroed();
    wc.style = CS_DBLCLKS;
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
    let st = Box::into_raw(Box::new(State { cur: (p.x - shot.x, p.y - shot.y), shot, back, mode, pts: vec![], down: false, clicking: false, font, out: None, loupe: rect(0, 0, 0, 0) }));
    let s = &*st;
    let title = w(&format!("{app} color picker"));
    let hwnd = CreateWindowExW(WS_EX_TOPMOST | WS_EX_TOOLWINDOW, cls.as_ptr(), title.as_ptr(), WS_POPUP, s.shot.x, s.shot.y, s.shot.w, s.shot.h, null_mut(), null_mut(), inst, null());
    SetWindowLongPtrW(hwnd, GWLP_USERDATA, st as isize);
    ShowWindow(hwnd, SW_SHOW);
    SetForegroundWindow(hwnd);
    SetFocus(hwnd);
    let mut msg: MSG = std::mem::zeroed();
    while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 { TranslateMessage(&msg); DispatchMessageW(&msg); }
    let st = Box::from_raw(st);
    // The program lives on after a pick: give the pictures back.
    DeleteObject(st.font as HGDIOBJ);
    let shot_bmp = GetCurrentObject(st.shot.dc, OBJ_BITMAP as u32);
    DeleteDC(st.shot.dc); DeleteObject(shot_bmp);
    DeleteDC(st.back); DeleteObject(bb as HGDIOBJ);
    st.out.clone().unwrap_or_else(|| "{\"cancel\":true}".into())
}
}
