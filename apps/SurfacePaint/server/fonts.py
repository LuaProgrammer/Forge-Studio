"""Fonts installed on this computer, for text decals: folders per OS, family names read from each file's name table."""
import os, struct, sys
from pathlib import Path

FONT_EXT = {".ttf", ".otf", ".ttc"}

def font_dirs() -> list[Path]:
    d: list[Path] = []
    if sys.platform.startswith("win"):
        d.append(Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts")
        la = os.environ.get("LOCALAPPDATA")
        if la:
            d.append(Path(la) / "Microsoft" / "Windows" / "Fonts")
    elif sys.platform == "darwin":
        d += [Path("/System/Library/Fonts"), Path("/Library/Fonts"), Path.home() / "Library" / "Fonts"]
    else:
        d += [Path("/usr/share/fonts"), Path("/usr/local/share/fonts"), Path.home() / ".fonts", Path.home() / ".local" / "share" / "fonts"]
    return [x for x in d if x.is_dir()]

def _names(data: bytes, off: int) -> dict:
    """Read the name table of the font starting at `off` (TTC fonts have several)."""
    num = struct.unpack_from(">H", data, off + 4)[0]
    out: dict[int, str] = {}
    for i in range(num):
        tag, _cs, toff, _ln = struct.unpack_from(">4sIII", data, off + 12 + i * 16)
        if tag != b"name":
            continue
        _fmt, count, soff = struct.unpack_from(">HHH", data, toff)
        for j in range(count):
            pid, eid, lid, nid, ln, so = struct.unpack_from(">HHHHHH", data, toff + 6 + j * 12)
            if nid not in (1, 2, 16, 17):
                continue
            raw = data[toff + soff + so: toff + soff + so + ln]
            if pid == 3 or pid == 0:
                if pid == 3 and lid not in (0x409, 0) and nid in out:
                    continue
                try:
                    out[nid] = raw.decode("utf-16-be")
                except UnicodeDecodeError:
                    pass
            elif pid == 1 and nid not in out:
                out[nid] = raw.decode("latin-1", "ignore")
        break
    return out

def read_names(p: Path):
    try:
        with open(p, "rb") as f:
            data = f.read(4 * 1024 * 1024)  # name tables sit near the start; big CJK fonts are cut short
        offs = [0]
        if data[:4] == b"ttcf":
            n = struct.unpack_from(">I", data, 8)[0]
            offs = [struct.unpack_from(">I", data, 12)[0]] if n else []
        nm = _names(data, offs[0]) if offs else {}
        fam = nm.get(16) or nm.get(1)
        style = nm.get(17) or nm.get(2) or "Regular"
        if not fam:
            return None
        return fam.strip(), style.strip()
    except Exception:
        return None

_cache: dict = {}

def list_fonts() -> list[dict]:
    """One entry per font file: family, style and path. Cached per process (rescan with force)."""
    key = tuple(str(d) for d in font_dirs())
    if _cache.get("key") == key:
        return _cache["fonts"]
    out = []
    for d in font_dirs():
        for p in d.rglob("*"):
            if p.suffix.lower() in FONT_EXT and p.is_file():
                n = read_names(p)
                if n:
                    out.append({"family": n[0], "style": n[1], "path": str(p)})
    out.sort(key=lambda x: (x["family"].lower(), x["style"] != "Regular", x["style"]))
    _cache["key"] = key
    _cache["fonts"] = out
    return out

def is_font_file(p: Path) -> bool:
    try:
        rp = p.resolve()
    except OSError:
        return False
    if rp.suffix.lower() not in FONT_EXT or not rp.is_file():
        return False
    return any(str(rp).lower().startswith(str(d.resolve()).lower()) for d in font_dirs())
