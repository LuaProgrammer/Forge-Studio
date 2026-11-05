"""SurfacePaint local server.

Serves the painter app, your asset library and project files on http://127.0.0.1:<port>.
Standard library only: no pip installs needed. Start it with start.bat.
"""
from __future__ import annotations

import email.utils
import json
import mimetypes
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import library  # noqa: E402
import fonts  # noqa: E402

APP_NAME = "SurfacePaint"
VERSION = "0.10.0"
ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "app" / "dist"
SETTINGS_FILE = ROOT / "settings.json"
UI_STATE_FILE = ROOT / "ui_state.json"  # copy of the page's layout, keys and preferences (survives a new browser profile)
DEFAULTS = {
    "port": 7420,
    "libraryPath": "Library",
    "projectsPath": "Projects",
    "exportsPath": "Exports",
    "modelsPath": "Models",
    "presetsPath": "Model Presets For texture tests",
    "openBrowser": "app",  # "app" = its own Chrome/Edge window, "tab" = default browser tab, "none"
    "recentModels": [],
}
MODEL_EXT = {".glb", ".gltf", ".obj", ".fbx"}
# your own models for Library thumbnails (single-file formats only): Library/Custom Imports/Preview Models
PREVIEW_EXT = {".glb", ".obj", ".fbx"}
PREVIEW_DIR = "Preview Models"
MODEL_RES_EXT = {".bin", ".png", ".jpg", ".jpeg", ".webp", ".ktx2", ".mtl", ".tga"}

mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("image/vnd.radiance", ".hdr")
mimetypes.add_type("image/x-exr", ".exr")

_lock = threading.Lock()
_allowed_model_dirs: set[Path] = set()
_library_cache: dict | None = None


# ---------------------------------------------------------------- settings
def load_settings() -> dict:
    s = dict(DEFAULTS)
    if SETTINGS_FILE.exists():
        try:
            s.update(json.loads(SETTINGS_FILE.read_text("utf-8")))
        except Exception as e:  # noqa: BLE001
            print(f"settings.json could not be read ({e}); using defaults")
    return s


def save_settings(s: dict):
    tmp = SETTINGS_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(s, indent=2), "utf-8")
    os.replace(tmp, SETTINGS_FILE)


SETTINGS = load_settings()
if not SETTINGS_FILE.exists():
    save_settings(SETTINGS)


def path_of(key: str) -> Path:
    p = Path(SETTINGS[key])
    if not p.is_absolute():
        p = ROOT / p
    p.mkdir(parents=True, exist_ok=True)
    return p


def lib_root() -> Path:
    return path_of("libraryPath")


def projects_dir() -> Path:
    return path_of("projectsPath")


def exports_dir() -> Path:
    return path_of("exportsPath")


def models_dir() -> Path:
    return path_of("modelsPath")


def presets_dir() -> Path:
    return path_of("presetsPath")


def autosave_dir() -> Path:
    d = projects_dir() / ".autosave"
    d.mkdir(parents=True, exist_ok=True)
    return d


SAFE_NAME = re.compile(r"[^\w\-. ()\[\]]+", re.UNICODE)


def safe_name(name: str, fallback="untitled") -> str:
    name = SAFE_NAME.sub("_", (name or "").strip()).strip(" .")
    return name[:120] or fallback


CUSTOM_DIR = library.CUSTOM


def to_trash(p: Path) -> None:
    """Move a file or folder to the Recycle Bin (Windows), or the system trash; Library/.trash when neither exists."""
    try:
        from send2trash import send2trash  # type: ignore
        send2trash(str(p))
        return
    except ImportError:
        pass
    if os.name == "nt":
        import ctypes
        from ctypes import wintypes

        class SHFILEOPSTRUCTW(ctypes.Structure):
            _fields_ = [("hwnd", wintypes.HWND), ("wFunc", wintypes.UINT), ("pFrom", wintypes.LPCWSTR), ("pTo", wintypes.LPCWSTR),
                        ("fFlags", ctypes.c_ushort), ("fAnyOperationsAborted", wintypes.BOOL), ("hNameMappings", ctypes.c_void_p), ("lpszProgressTitle", wintypes.LPCWSTR)]
        FO_DELETE, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_SILENT, FOF_NOERRORUI = 3, 0x40, 0x10, 0x4, 0x400
        op = SHFILEOPSTRUCTW(None, FO_DELETE, str(p.resolve()) + "\0", None, FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI, False, None, None)
        if ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op)) != 0:
            raise OSError("the Recycle Bin refused it")
        return
    dest = lib_root() / ".trash"
    dest.mkdir(exist_ok=True)
    shutil.move(str(p), str(dest / f"{int(time.time())}-{p.name}"))


def inside(child: Path, parent: Path) -> bool:
    try:
        child.resolve().relative_to(parent.resolve())
        return True
    except ValueError:
        return False


# ---------------------------------------------------------------- native helpers
def open_in_explorer(p: Path):
    p.mkdir(parents=True, exist_ok=True) if not p.suffix else None
    if sys.platform == "win32":
        os.startfile(str(p))  # noqa: S606
    elif sys.platform == "darwin":
        subprocess.Popen(["open", str(p)])
    else:
        subprocess.Popen(["xdg-open", str(p)])


BROWSE_SCRIPT = r"""
import sys, tkinter as tk
from tkinter import filedialog
root = tk.Tk(); root.withdraw()
try: root.attributes('-topmost', True)
except Exception: pass
p = filedialog.askopenfilename(title=sys.argv[1], initialdir=sys.argv[2],
    filetypes=[("3D models", "*.fbx *.obj *.glb *.gltf"), ("All files", "*.*")])
sys.stdout.write(p or "")
"""


def native_browse(initial: str) -> str | None:
    try:
        out = subprocess.run(
            [sys.executable, "-c", BROWSE_SCRIPT, "Open mesh", initial],
            capture_output=True, text=True, timeout=600,
        )
        return out.stdout.strip() or None
    except Exception as e:  # noqa: BLE001
        raise RuntimeError(f"The file picker could not open ({e}). Type the path instead.") from e


FOLDER_SCRIPT = r"""
import sys, tkinter as tk
from tkinter import filedialog
root = tk.Tk(); root.withdraw()
try: root.attributes('-topmost', True)
except Exception: pass
p = filedialog.askdirectory(title=sys.argv[1], initialdir=sys.argv[2], mustexist=False)
sys.stdout.write(p or "")
"""


def native_folder(title: str, initial: str) -> str | None:
    try:
        out = subprocess.run([sys.executable, "-c", FOLDER_SCRIPT, title, initial], capture_output=True, text=True, timeout=600)
        return out.stdout.strip() or None
    except Exception as e:  # noqa: BLE001
        raise RuntimeError(f"The folder picker could not open ({e}).") from e


def desktop_dir() -> Path:
    """The user's real Desktop (OneDrive can move it), falling back to ~/Desktop."""
    if sys.platform == "win32":
        try:
            import winreg
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders") as k:
                v, _ = winreg.QueryValueEx(k, "Desktop")
                p = Path(os.path.expandvars(v))
                if p.is_dir():
                    return p
        except Exception:  # noqa: BLE001
            pass
        for p in (Path.home() / "OneDrive" / "Desktop", Path.home() / "Desktop"):
            if p.is_dir():
                return p
    return Path.home() / "Desktop"


# folders the user picked for exports (plus Desktop and the Exports folder): the only places outside the app we write to
_allowed_export_dirs: set[Path] = set()


def export_dir_ok(d: Path) -> bool:
    d = d.resolve()
    if inside(d, exports_dir().resolve()) or d == desktop_dir().resolve():
        return True
    last = SETTINGS.get("lastExportDir")
    if last and d == Path(last).resolve():
        return True
    return any(d == a for a in _allowed_export_dirs)


def find_app_browser() -> str | None:
    if sys.platform != "win32":
        for name in ("google-chrome", "chromium", "chromium-browser", "microsoft-edge"):
            p = shutil.which(name)
            if p:
                return p
        return None
    cands = []
    for env in ("PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"):
        base = os.environ.get(env)
        if base:
            cands.append(Path(base) / "Google/Chrome/Application/chrome.exe")
    for env in ("PROGRAMFILES(X86)", "PROGRAMFILES"):
        base = os.environ.get(env)
        if base:
            cands.append(Path(base) / "Microsoft/Edge/Application/msedge.exe")
    for c in cands:
        if c.exists():
            return str(c)
    return None


def open_browser(url: str):
    mode = SETTINGS.get("openBrowser", "app")
    if mode == "none":
        return
    if mode == "app":
        exe = find_app_browser()
        if exe and not UI_STATE_FILE.exists():
            # One last time in the usual browser profile: the page copies its layout and preferences to
            # ui_state.json, so the next start can move to the app's own profile without losing them.
            try:
                subprocess.Popen([exe, f"--app={url}", "--start-maximized"])
                return
            except Exception:  # noqa: BLE001
                pass
        if exe:
            # Its own browser profile (in this folder), so the window is a separate process that always honours
            # the start flags, and the browser keeps this window's size and position between runs by itself.
            # First run: maximized. After that: maximized or full screen if it was left that way (the page reports it).
            profile = ROOT / ".browser-profile"
            first = not profile.exists()
            state = (SETTINGS.get("window") or {}).get("state", "maximized")
            args = [exe, f"--app={url}", f"--user-data-dir={profile}", "--no-first-run", "--no-default-browser-check",
                    "--disable-features=Translate"]
            if state == "fullscreen" and not first:
                args.append("--start-fullscreen")
            elif first or state == "maximized":
                args.append("--start-maximized")
            try:
                subprocess.Popen(args)
                return
            except Exception:  # noqa: BLE001
                pass
    webbrowser.open(url)


# ---------------------------------------------------------------- HTTP
class Handler(BaseHTTPRequestHandler):
    server_version = f"{APP_NAME}/{VERSION}"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # quieter console
        if self.command != "GET" or (args and str(args[1])[0] in "45"):
            sys.stderr.write("  %s %s\n" % (self.command, fmt % args))

    # ---- security: only answer requests addressed to us on localhost
    def _guard(self) -> bool:
        port = self.server.server_address[1]
        host = (self.headers.get("Host") or "").lower()
        if host not in {f"127.0.0.1:{port}", f"localhost:{port}"}:
            self._send_json({"error": "Requests must come from this computer."}, 403)
            return False
        if self.command not in ("GET", "HEAD"):
            origin = self.headers.get("Origin")
            if origin and origin.lower() not in {f"http://127.0.0.1:{port}", f"http://localhost:{port}"}:
                self._send_json({"error": "Cross-site request refused."}, 403)
                return False
        return True

    # ---- responses
    def _send_json(self, obj, status=200):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _err(self, msg, status=400):
        self._send_json({"error": msg}, status)

    def _send_file(self, p: Path, cache="no-cache", download_name=None):
        if not p.is_file():
            return self._err("Not found", 404)
        st = p.stat()
        lm = email.utils.formatdate(st.st_mtime, usegmt=True)
        ims = self.headers.get("If-Modified-Since")
        if ims and ims == lm:
            self.send_response(304)
            self.send_header("Last-Modified", lm)
            self.send_header("Cache-Control", cache)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        ctype = mimetypes.guess_type(p.name)[0] or "application/octet-stream"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(st.st_size))
        self.send_header("Last-Modified", lm)
        self.send_header("Cache-Control", cache)
        if download_name:
            self.send_header("Content-Disposition", f'attachment; filename="{download_name}"')
        self.end_headers()
        if self.command == "HEAD":
            return
        with open(p, "rb") as f:
            shutil.copyfileobj(f, self.wfile, 1024 * 1024)

    def _read_body(self) -> bytes:
        n = int(self.headers.get("Content-Length") or 0)
        chunks, left = [], n
        while left > 0:
            c = self.rfile.read(min(left, 4 * 1024 * 1024))
            if not c:
                break
            chunks.append(c)
            left -= len(c)
        return b"".join(chunks)

    def _write_body_to(self, dest: Path) -> int:
        dest.parent.mkdir(parents=True, exist_ok=True)
        # a unique temp name: two tabs autosaving at once must not rename each other's file away
        tmp = dest.with_name(f"{dest.name}.{os.getpid()}.{threading.get_ident()}.part")
        n = int(self.headers.get("Content-Length") or 0)
        left = n
        with open(tmp, "wb") as f:
            while left > 0:
                c = self.rfile.read(min(left, 4 * 1024 * 1024))
                if not c:
                    break
                f.write(c)
                left -= len(c)
        if left:
            tmp.unlink(missing_ok=True)
            raise IOError("Upload was cut off")
        os.replace(tmp, dest)
        return n

    def _json_body(self) -> dict:
        raw = self._read_body()
        return json.loads(raw or b"{}")

    # ---- routing
    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if not self._guard():
            return
        url = urllib.parse.urlsplit(self.path)
        path = urllib.parse.unquote(url.path)
        q = dict(urllib.parse.parse_qsl(url.query))
        try:
            if path in ("/", "/index.html"):
                return self._send_file(DIST / "index.html")
            if path.startswith("/app/"):
                p = (DIST / path[5:]).resolve()
                if not inside(p, DIST):
                    return self._err("Not found", 404)
                return self._send_file(p)
            if path.startswith("/lib/"):
                p = (lib_root() / path[5:]).resolve()
                if not inside(p, lib_root()):
                    return self._err("Not found", 404)
                if not p.is_file():  # projects saved before the Library was split into Presets / Custom Imports
                    for c in library.legacy_candidates(path[5:]):
                        q = (lib_root() / c).resolve()
                        if q.is_file() and inside(q, lib_root()):
                            p = q
                            break
                return self._send_file(p, cache="max-age=0, must-revalidate")
            if path.startswith("/thumbs/"):
                p = (lib_root() / ".cache" / "thumbs" / Path(path).name).resolve()
                return self._send_file(p, cache="max-age=86400")
            if path == "/api/info":
                return self._send_json({
                    "app": APP_NAME, "version": VERSION, "root": str(ROOT),
                    "library": str(lib_root()), "projects": str(projects_dir()),
                    "exports": str(exports_dir()), "models": str(models_dir()),
                    "desktop": str(desktop_dir()), "lastExportDir": SETTINGS.get("lastExportDir"),
                    "platform": sys.platform, "python": sys.version.split()[0],
                })
            if path == "/api/ui-state":
                try:
                    return self._send_json(json.loads(UI_STATE_FILE.read_text("utf-8")) if UI_STATE_FILE.exists() else {})
                except Exception:  # noqa: BLE001
                    return self._send_json({})
            if path == "/api/settings":
                return self._send_json(SETTINGS)
            if path == "/api/fonts":
                return self._send_json({"fonts": fonts.list_fonts(), "folders": [str(d) for d in fonts.font_dirs()]})
            if path == "/api/font":
                p = Path(q.get("path", ""))
                if not fonts.is_font_file(p):
                    return self._err("Not a font in the system font folders", 404)
                return self._send_file(p, cache="max-age=86400")
            if path == "/api/library":
                return self._send_json(self._library(force="rescan" in q))
            if path == "/api/projects":
                items = []
                for p in sorted(projects_dir().glob("*.sfp"), key=lambda p: -p.stat().st_mtime):
                    st = p.stat()
                    items.append({"name": p.stem, "size": st.st_size, "mtime": st.st_mtime})
                return self._send_json({"projects": items, "folder": str(projects_dir())})
            if path.startswith("/api/projects/"):
                name = safe_name(path[len("/api/projects/"):])
                return self._send_file(projects_dir() / f"{name}.sfp")
            if path == "/api/recent-projects":  # projects saved or opened lately (here: the ones in the Projects folder)
                out = []
                for p in SETTINGS.get("recentProjects", []):
                    try:
                        pp = Path(p).resolve()
                    except Exception:
                        continue
                    if pp.suffix.lower() != ".sfp" or not pp.is_file():
                        continue
                    st = pp.stat()
                    out.append({"path": str(pp), "name": pp.stem, "size": st.st_size, "mtime": st.st_mtime, "inProjects": pp.parent == projects_dir().resolve()})
                return self._send_json({"projects": out, "folder": str(projects_dir())})
            if path == "/api/autosave":
                meta = autosave_dir() / "autosave.json"
                if meta.exists() and (autosave_dir() / "autosave.sfp").exists():
                    return self._send_json(json.loads(meta.read_text("utf-8")))
                return self._send_json({})
            if path == "/api/autosave/file":
                return self._send_file(autosave_dir() / "autosave.sfp")
            if path == "/api/preview-models":
                root = lib_root(); d = root / library.CUSTOM / PREVIEW_DIR
                fs = sorted([p for p in d.iterdir() if p.is_file() and p.suffix.lower() in PREVIEW_EXT], key=lambda p: p.name.lower()) if d.is_dir() else []
                return self._send_json({"models": [{"name": p.stem, "rel": p.relative_to(root).as_posix(), "mtime": p.stat().st_mtime, "size": p.stat().st_size} for p in fs], "folder": str(d)})
            if path == "/api/models":
                items = []
                for p in sorted(models_dir().rglob("*")):
                    if p.is_file() and p.suffix.lower() in MODEL_EXT:
                        items.append({"path": str(p), "name": p.name, "mtime": p.stat().st_mtime})
                recent = [r for r in SETTINGS.get("recentModels", []) if Path(r).exists()]
                presets = []
                for p in sorted(presets_dir().rglob("*"), key=lambda p: p.name.lower()):
                    if p.is_file() and p.suffix.lower() in MODEL_EXT:
                        presets.append({"path": str(p), "name": p.name, "mtime": p.stat().st_mtime, "size": p.stat().st_size})
                return self._send_json({"folder": str(models_dir()), "files": items, "recent": recent, "presets": presets, "presetsFolder": str(presets_dir())})
            if path == "/api/model":
                p = Path(q.get("path", ""))
                if p.suffix.lower() not in MODEL_EXT or not p.is_file():
                    return self._err(f"No mesh file at {p}", 404)
                _allowed_model_dirs.add(p.resolve().parent)
                return self._send_file(p)
            if path == "/api/model-res":
                p = Path(q.get("path", ""))
                ok = p.suffix.lower() in MODEL_RES_EXT and any(inside(p, d) for d in _allowed_model_dirs)
                if not ok:
                    return self._err("Not found", 404)
                return self._send_file(p)
            if path == "/api/model-stat":
                p = Path(q.get("path", ""))
                if p.suffix.lower() not in MODEL_EXT:
                    return self._err("Not a mesh file")
                if not p.exists():
                    return self._send_json({"exists": False})
                st = p.stat()
                return self._send_json({"exists": True, "mtime": st.st_mtime, "size": st.st_size})
            return self._err("Not found", 404)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:  # noqa: BLE001
            self._err(f"{type(e).__name__}: {e}", 500)

    def do_PUT(self):
        global _library_cache
        if not self._guard():
            return
        path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
        try:
            if path.startswith("/api/projects/"):
                name = safe_name(path[len("/api/projects/"):])
                dest = projects_dir() / f"{name}.sfp"
                if dest.exists():  # keep one backup of the previous save
                    shutil.copy2(dest, dest.with_suffix(".sfp.bak"))
                self._write_body_to(dest)
                return self._send_json({"ok": True, "path": str(dest), "name": name})
            if path == "/api/autosave":
                name = self.headers.get("X-Project-Name", "untitled")
                self._write_body_to(autosave_dir() / "autosave.sfp")
                meta = {"name": urllib.parse.unquote(name), "time": time.time(), "clean": False}
                (autosave_dir() / "autosave.json").write_text(json.dumps(meta), "utf-8")
                return self._send_json({"ok": True})
            if path.startswith("/api/export/"):
                rest = path[len("/api/export/"):].split("/")
                if len(rest) != 2:
                    return self._err("Use /api/export/<folder>/<file>")
                folder, fname = safe_name(rest[0], "export"), safe_name(rest[1], "map.png")
                base = exports_dir()
                chosen = urllib.parse.unquote(self.headers.get("X-Export-Dir", "") or "")
                if chosen:
                    d = Path(chosen)
                    if not d.is_absolute() or not export_dir_ok(d):
                        return self._err("Pick the export folder with Choose folder… first", 403)
                    base = d
                # "-" means straight into the chosen folder, no sub-folder
                dest = (base / fname) if rest[0] == "-" else (base / folder / fname)
                self._write_body_to(dest)
                return self._send_json({"ok": True, "path": str(dest)})
            if path.startswith("/api/thumb/"):
                key = re.sub(r"[^a-f0-9]", "", Path(path).stem)[:40]
                if not key:
                    return self._err("Bad thumbnail key")
                self._write_body_to(lib_root() / ".cache" / "thumbs" / f"{key}.png")
                _library_cache = None
                return self._send_json({"ok": True, "url": f"/thumbs/{key}.png"})
            if path.startswith("/api/preset-thumb/"):  # a PNG thumbnail for a preset you saved
                rest = path[len("/api/preset-thumb/"):].split("/", 1)
                if rest[0] not in library.PRESET_KINDS or len(rest) < 2:
                    return self._err("Unknown preset kind")
                folder, _ = library.PRESET_KINDS[rest[0]]
                dest = lib_root() / library.CUSTOM / folder / f"{safe_name(rest[1], 'Preset')}.{rest[0]}.png"
                dest.parent.mkdir(parents=True, exist_ok=True)
                self._write_body_to(dest)
                _library_cache = None
                return self._send_json({"ok": True})
            if path.startswith("/api/preset/"):
                rest = path[len("/api/preset/"):].split("/", 1)
                kind = rest[0]
                if kind not in library.PRESET_KINDS or len(rest) < 2:
                    return self._err("Unknown preset kind")
                folder, _ = library.PRESET_KINDS[kind]
                name = safe_name(rest[1], "Preset")
                body = self._json_body()
                if body.get("kind") != kind:
                    return self._err("Wrong preset kind")
                dest = lib_root() / library.CUSTOM / folder / f"{name}.{kind}.json"  # Presets stay as shipped
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_text(json.dumps(body, indent=1), "utf-8")
                _library_cache = None
                return self._send_json({"ok": True, "path": str(dest)})
            if path.startswith("/api/preview-model/"):
                n = path[len("/api/preview-model/"):]
                stem, _, ext = n.rpartition(".")
                if "." + ext.lower() not in PREVIEW_EXT:
                    return self._err("Use a .glb, .obj or .fbx file")
                dest = lib_root() / library.CUSTOM / PREVIEW_DIR / f"{safe_name(stem, 'Model')}.{ext.lower()}"
                self._write_body_to(dest)
                return self._send_json({"ok": True, "rel": dest.relative_to(lib_root()).as_posix(), "name": dest.stem})
            if path == "/api/import":  # the Add assets window: one file into Library/Custom Imports/<kind>[/<folder>]
                hv = lambda k: urllib.parse.unquote(self.headers.get(k, "") or "")
                kind, folder, name = hv("X-Import-Kind"), hv("X-Import-Folder"), hv("X-Import-Name")
                exts = {"Materials": ("png", "jpg", "jpeg", "webp", "bmp", "zip"), "Decals": ("png", "jpg", "jpeg", "webp", "bmp"), "Alphas": ("png", "jpg", "jpeg", "webp", "bmp"), "HDRIs": ("hdr", "exr", "jpg", "jpeg", "png")}.get(kind)
                if not exts:
                    return self._err("Unknown kind of asset")
                fname = safe_name(name, "asset")
                if fname.rsplit(".", 1)[-1].lower() not in exts:
                    return self._err(f"{kind} take {', '.join(exts)}")
                dest = lib_root() / library.CUSTOM / kind
                if folder:
                    dest = dest / safe_name(folder, "Imported")
                dest = dest / fname
                dest.parent.mkdir(parents=True, exist_ok=True)
                self._write_body_to(dest)
                _library_cache = None
                return self._send_json({"ok": True, "path": str(dest)})
            if path == "/api/asset-update":  # write over one saved preset; shipped ones get your copy in Custom Imports
                rel_in = urllib.parse.unquote(self.headers.get("X-Asset-Rel", "") or "")
                if ".." in rel_in or not rel_in.lower().endswith((".smart.json", ".smart-mask.json", ".generator.json", ".filter.json")):
                    return self._err("Not a preset")
                src = (lib_root() / rel_in).resolve()
                if not inside(src, lib_root()) or not src.is_file():
                    return self._err("Not found", 404)
                custom = (lib_root() / library.CUSTOM).resolve()
                dest = src if inside(src, custom) else custom / (rel_in.split("/")[1] if "/" in rel_in else "Smart Materials") / src.name
                body = self._json_body()
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_text(json.dumps(body, indent=1), "utf-8")
                _library_cache = None
                return self._send_json({"ok": True, "path": str(dest), "copied": dest != src})
            if path.startswith("/api/smart/"):
                name = safe_name(path[len("/api/smart/"):], "Smart material")
                dest = lib_root() / library.CUSTOM / "Smart Materials" / f"{name}.smart.json"
                body = self._json_body()
                if body.get("kind") != "smart-material":
                    return self._err("Not a smart material")
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_text(json.dumps(body, indent=1), "utf-8")
                _library_cache = None
                return self._send_json({"ok": True, "path": str(dest)})
            if path == "/api/settings":
                body = self._json_body()
                with _lock:
                    for k, v in body.items():
                        if k in DEFAULTS and k != "port":
                            SETTINGS[k] = v
                    save_settings(SETTINGS)
                return self._send_json(SETTINGS)
            return self._err("Not found", 404)
        except Exception as e:  # noqa: BLE001
            self._err(f"{type(e).__name__}: {e}", 500)

    def do_POST(self):
        if not self._guard():
            return
        path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
        try:
            if path == "/api/autosave/clean":
                self._read_body()
                meta = autosave_dir() / "autosave.json"
                if meta.exists():
                    m = json.loads(meta.read_text("utf-8"))
                    m["clean"] = True
                    meta.write_text(json.dumps(m), "utf-8")
                return self._send_json({"ok": True})
            if path == "/api/open-folder":
                b = self._json_body()
                base = {"exports": exports_dir, "projects": projects_dir, "library": lib_root, "models": models_dir, "presets": presets_dir}.get(b.get("kind"))
                if not base:
                    return self._err("Unknown folder")
                target = base()
                if b.get("kind") == "library" and b.get("rel"):
                    t = lib_root() / str(b["rel"]).replace("\\", "/")
                    if ".." in str(b["rel"]) or not t.exists() or not inside(t, lib_root()):
                        return self._err("Not in the Library")
                    if t.is_dir():
                        open_in_explorer(t)
                    elif sys.platform == "win32":
                        subprocess.Popen(f'explorer /select,"{t.resolve()}"')  # noqa: S602
                    else:
                        open_in_explorer(t.parent)
                    return self._send_json({"ok": True, "path": str(t)})
                if b.get("kind") == "exports" and b.get("path"):
                    d = Path(b["path"])
                    if export_dir_ok(d) or export_dir_ok(d.parent):
                        target = d
                if b.get("sub") and not b.get("path"):
                    target = target / safe_name(b["sub"])
                    target.mkdir(parents=True, exist_ok=True)
                open_in_explorer(target)
                return self._send_json({"ok": True, "path": str(target)})
            if path == "/api/browse-folder":
                b = self._json_body()
                start = b.get("start") or SETTINGS.get("lastExportDir") or str(exports_dir())
                p = native_folder(b.get("title") or "Choose a folder", start)
                if p:
                    _allowed_export_dirs.add(Path(p).resolve())
                return self._send_json({"path": p})
            if path == "/api/export-dir":
                b = self._json_body()
                d = b.get("path")
                if d and export_dir_ok(Path(d)):
                    with _lock:
                        SETTINGS["lastExportDir"] = str(Path(d))
                        save_settings(SETTINGS)
                return self._send_json({"ok": True})
            if path == "/api/browse-model":
                self._read_body()
                start = SETTINGS.get("recentModels", [None])[0] if SETTINGS.get("recentModels") else None
                initial = str(Path(start).parent) if start else str(models_dir())
                p = native_browse(initial)
                if p:
                    _allowed_model_dirs.add(Path(p).resolve().parent)
                return self._send_json({"path": p})
            if path == "/api/recent-model":
                b = self._json_body()
                p = b.get("path")
                if p:
                    with _lock:
                        rec = [r for r in SETTINGS.get("recentModels", []) if r != p]
                        SETTINGS["recentModels"] = [p] + rec[:9]
                        save_settings(SETTINGS)
                return self._send_json({"ok": True})
            if path == "/api/recent-project":
                b = self._json_body()
                p = b.get("path")
                if p:
                    pp = Path(p).resolve()
                    with _lock:
                        rec = [r for r in SETTINGS.get("recentProjects", []) if Path(r).resolve() != pp]
                        if not b.get("remove"):
                            if pp.suffix.lower() != ".sfp" or not inside(pp, projects_dir()):
                                return self._err("Not a project this app opened", 403)
                            rec = [str(pp)] + rec[:15]
                        SETTINGS["recentProjects"] = rec
                        save_settings(SETTINGS)
                return self._send_json({"ok": True})
            if path == "/api/window-state":
                b = self._json_body()
                st = b.get("state")
                if st in ("maximized", "fullscreen", "normal") and (SETTINGS.get("window") or {}).get("state") != st:
                    with _lock:
                        SETTINGS["window"] = {"state": st}
                        save_settings(SETTINGS)
                return self._send_json({"ok": True})
            if path == "/api/ui-state":
                b = self._json_body()
                if isinstance(b, dict):
                    data = {k: v for k, v in b.items() if isinstance(k, str) and k.startswith("sp.") and isinstance(v, str) and len(v) < 2_000_000}
                    tmp = UI_STATE_FILE.with_suffix(".tmp")
                    tmp.write_text(json.dumps(data), "utf-8")
                    os.replace(tmp, UI_STATE_FILE)
                return self._send_json({"ok": True})
            if path == "/api/library/rescan":
                self._read_body()
                return self._send_json(self._library(force=True))
            return self._err("Not found", 404)
        except Exception as e:  # noqa: BLE001
            self._err(f"{type(e).__name__}: {e}", 500)

    def do_DELETE(self):
        if not self._guard():
            return
        path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
        if path.startswith("/api/asset/"):
            # one of your own Library assets to the Recycle Bin (presets cannot be deleted)
            rel = path[len("/api/asset/"):].replace("\\", "/")
            custom = (lib_root() / CUSTOM_DIR).resolve()
            target = (lib_root() / rel)
            if ".." in rel or not target.exists() or not str(target.resolve()).startswith(str(custom) + os.sep):
                return self._err("Only your own assets (Library\\Custom Imports) can be deleted", 403)
            items = [target]
            side = target.with_suffix(".png")
            if target.suffix == ".json" and side.exists():
                items.append(side)
            try:
                for it in items:
                    to_trash(it)
            except Exception as e:  # noqa: BLE001
                return self._err(f"Could not move it to the Recycle Bin: {e}", 500)
            global _library_cache
            _library_cache = None
            return self._send_json({"ok": True})
        if path == "/api/autosave":
            for f in ("autosave.sfp", "autosave.json"):
                (autosave_dir() / f).unlink(missing_ok=True)
            return self._send_json({"ok": True})
        return self._err("Not found", 404)

    def _library(self, force=False):
        global _library_cache
        with _lock:
            if force or _library_cache is None:
                _library_cache = library.scan(lib_root())
                _library_cache["root"] = str(lib_root())
            return _library_cache


# ---------------------------------------------------------------- main
def already_running(port: int) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.5) as s:
            s.sendall(f"GET /api/info HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n".encode())
            data = s.recv(4096).decode("latin1", "ignore")
            return APP_NAME in data
    except OSError:
        return False


def main():
    if not (DIST / "index.html").exists():
        print("app/dist is missing. Rebuild it with:  cd app && npm install && npm run build")
        sys.exit(1)
    port = int(SETTINGS.get("port", 7420))
    url = f"http://127.0.0.1:{port}/"
    if already_running(port):
        print(f"{APP_NAME} is already running at {url}. Opening it.")
        open_browser(url)
        return
    try:
        httpd = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    except OSError:
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        port = httpd.server_address[1]
        url = f"http://127.0.0.1:{port}/"
        print(f"Port {SETTINGS.get('port')} is busy, using {port} instead.")
    httpd.daemon_threads = True
    for fn in (lib_root, projects_dir, exports_dir, models_dir):
        fn()
    print(f"\n  {APP_NAME} {VERSION}")
    print(f"  Running at  {url}")
    print(f"  Library     {lib_root()}")
    print(f"  Projects    {projects_dir()}")
    print(f"  Exports     {exports_dir()}")
    print("\n  Keep this window open while you paint. Close it (or press Ctrl+C) to stop.\n")
    if "--no-browser" not in sys.argv:
        threading.Timer(0.4, open_browser, args=(url,)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("Stopped.")


if __name__ == "__main__":
    main()
