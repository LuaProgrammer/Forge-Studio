"""Scans the SurfacePaint Library folder and builds the asset index the app shows in its shelf.
Kept in step with desktop/spserver/src/library.rs: same ids, names, thumbnail keys and JSON shape.

Folder layout (inside Library/):
  Presets/         assets that ship with SurfacePaint. Read-only: the app never writes here.
  Custom Imports/  your own assets: everything you save from the app lands here, and you can drop files in.
Both hold the same kinds of folder: Materials, Smart Materials, Smart Masks, Generators, Filters, Alphas, Decals,
HDRIs, Brushes, Export Presets. Materials are PBR sets (Poly Haven, ambientCG, cgbookcase…); zips are unpacked on scan.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import zipfile
from pathlib import Path

IMG_OK = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
IMG_UNSUPPORTED = {".exr", ".tif", ".tiff", ".tga", ".psd", ".dds"}
HDR_OK = {".hdr", ".exr"}

# map type -> tokens that identify it in a file name (matched as whole tokens, case-insensitive)
MAP_TOKENS = {
    "color": {"diff", "diffuse", "albedo", "basecolor", "color", "colour", "col", "alb", "basecolour"},
    "normal": {"normal", "nor", "nrm", "norm", "normalgl", "normalopengl"},
    "normal_dx": {"normaldx", "normaldirectx"},
    "rough": {"rough", "roughness", "rgh"},
    "gloss": {"gloss", "glossiness", "smoothness"},
    "metal": {"metal", "metalness", "metallic", "met", "mtl"},
    "height": {"disp", "displacement", "height", "hgt", "bump", "dsp"},
    "ao": {"ao", "ambientocclusion", "occlusion", "occ"},
    "emissive": {"emission", "emissive", "emit"},
    "opacity": {"opacity", "alpha", "transparency"},
    "arm": {"arm"},  # Poly Haven packed AO / Rough / Metal
}
TOKEN_TO_MAP = {t: k for k, ts in MAP_TOKENS.items() for t in ts}
IGNORE_TOKENS = {"jpg", "jpeg", "png", "webp", "gl", "dx", "opengl", "directx", "map", "tex", "texture", "base", "spec", "specular", "preview", "sphere", "thumb"}
RES_RE = re.compile(r"^(\d+)k$")
SPLIT_RE = re.compile(r"[_\-\s.]+")
RES_PREF = ["2k", "1k", "4k", "8k"]


def _tokens(stem: str) -> list[str]:
    return [t for t in SPLIT_RE.split(stem.lower()) if t]


def classify(stem: str):
    """Return (map_type, resolution_token, base_key) for an image file stem, or (None, ...)."""
    toks = _tokens(stem)
    map_type = None
    map_idx = -1
    for i, t in enumerate(toks):
        m = TOKEN_TO_MAP.get(t)
        if m:
            map_type, map_idx = m, i
    if map_type is None:
        return None, None, None
    # two-token normal flavours: nor_gl / nor_dx / normal_dx
    nxt = toks[map_idx + 1] if map_idx + 1 < len(toks) else ""
    if map_type == "normal" and nxt in ("dx", "directx"):
        map_type = "normal_dx"
    res = None
    base = []
    for i, t in enumerate(toks):
        if i == map_idx:
            continue
        if RES_RE.match(t):
            res = t
            continue
        if t in IGNORE_TOKENS:
            continue
        base.append(t)
    return map_type, res, "_".join(base)


def guess_source(names: list[str]) -> str:
    low = " ".join(n.lower() for n in names)
    if re.search(r"_\d+k-(jpg|png)_", low):
        return "ambientCG"
    if "_diff_" in low or "_arm_" in low or "_nor_gl_" in low or low.startswith("starter"):
        return "Poly Haven" if not low.startswith("starter") else "Starter"
    if "basecolor" in low:
        return "cgbookcase"
    return "Local"


def pretty(name: str) -> str:
    name = re.sub(r"(?i)[_\-\s]\d+k([_\-\s](jpg|png|jpeg|webp))?$", "", name)
    name = re.sub(r"(?<=[a-z])(?=[A-Z])|(?<=[A-Za-z])(?=\d)", " ", name)
    name = re.sub(r"[_\-]+", " ", name).strip()
    name = re.sub(r"\s+", " ", name)
    if name and name == name.lower():
        name = name.title()
    return name or "Untitled"


def _res_rank(res):
    if res in RES_PREF:
        return RES_PREF.index(res)
    return len(RES_PREF)


def _rel(p: Path, root: Path) -> str:
    return p.relative_to(root).as_posix()


def _safe_extract(zpath: Path):
    target = zpath.with_suffix("")
    if target.exists():
        return False
    target.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zpath) as z:
        for info in z.infolist():
            if info.is_dir():
                continue
            name = Path(info.filename)
            if name.suffix.lower() not in IMG_OK | IMG_UNSUPPORTED | HDR_OK:
                continue
            dest = (target / name.name).resolve()
            if target.resolve() not in dest.parents:
                continue
            with z.open(info) as src, open(dest, "wb") as out:
                out.write(src.read())
    return True


def thumb_key(asset_id: str, mtime: float) -> str:
    return hashlib.sha1(f"{asset_id}|{int(mtime)}".encode()).hexdigest()[:20]


# the kinds of asset folder inside Presets/ and Custom Imports/
KINDS = ("Materials", "Smart Materials", "Smart Masks", "Generators", "Filters", "Alphas", "Decals", "HDRIs", "Brushes", "Export Presets")
CUSTOM = "Custom Imports"  # where everything the app saves goes
# (folder, origin, shelf group): your own assets are listed first
ORIGINS = ((CUSTOM, "custom", "Custom"), ("Presets", "preset", "Presets"))


def kind_dirs(root: Path, kind: str) -> list[tuple[Path, str, str]]:
    """The Presets and Custom Imports folders for one kind of asset, with their origin and shelf group."""
    return [(root / f / kind, o, g) for f, o, g in ORIGINS]


def legacy_candidates(rel: str) -> list[str]:
    """Paths saved before the Library was split into Presets and Custom Imports -> where that file may be now."""
    top, _, rest = rel.partition("/")
    if top == "Materials to utilize as presets":
        return [f"Presets/Materials/{rest}", f"{CUSTOM}/Materials/{rest}"]
    if top == "Materials":
        return [f"{CUSTOM}/Materials/{rest}", f"Presets/Materials/{rest}"]
    if top == "Custom":
        return [f"{CUSTOM}/Smart Materials/{rest}", f"Presets/Smart Materials/{rest}"]
    if top in ("Brushes", "Export Presets"):
        return [f"{CUSTOM}/{top}/{rest}", f"Presets/{top}/{rest}"]
    if top in KINDS:
        return [f"Presets/{top}/{rest}", f"{CUSTOM}/{top}/{rest}"]
    return []


def smart_materials(root: Path) -> list[dict]:
    out = []
    for base, origin, group in kind_dirs(root, "Smart Materials"):
        if not base.is_dir():
            continue
        for p in sorted(base.rglob("*.json")):
            if ".cache" in p.parts:
                continue
            try:
                doc = json.loads(p.read_text(encoding="utf-8"))
            except Exception as e:  # noqa: BLE001
                out.append({"id": "smart:" + _rel(p, root), "name": p.stem, "error": str(e), "path": _rel(p, root), "origin": origin, "group": group})
                continue
            if not isinstance(doc, dict) or doc.get("kind") != "smart-material":
                continue
            out.append({
                "id": "smart:" + _rel(p, root), "name": doc.get("name") or p.stem.replace(".smart", ""),
                "description": doc.get("description", ""), "group": group, "origin": origin,
                "path": _rel(p, root), "mtime": p.stat().st_mtime, "doc": doc,
            })
    return out


# kind -> (folder in the Library, id prefix): small JSON presets saved from the app
PRESET_KINDS = {"smart-mask": ("Smart Masks", "smask"), "brush": ("Brushes", "brush"), "export-preset": ("Export Presets", "xpre"),
                "generator": ("Generators", "gen"), "filter": ("Filters", "filt")}


def presets(root: Path, kind: str) -> list[dict]:
    folder, prefix = PRESET_KINDS[kind]
    out = []
    for base, origin, group in kind_dirs(root, folder):
        if not base.is_dir():
            continue
        for p in sorted(base.rglob("*.json")):
            try:
                doc = json.loads(p.read_text(encoding="utf-8"))
            except Exception:  # noqa: BLE001
                continue
            if not isinstance(doc, dict) or doc.get("kind") != kind:
                continue
            thumb = p.with_suffix(".png")  # "Dirt.generator.json" may have "Dirt.generator.png" beside it
            out.append({"id": f"{prefix}:" + _rel(p, root), "name": doc.get("name") or p.stem.split(".")[0], "description": doc.get("description", ""),
                        "path": _rel(p, root), "mtime": p.stat().st_mtime, "doc": doc, "origin": origin, "group": group,
                        "preview": _rel(thumb, root) if thumb.is_file() else None})
    return out


def scan(root: Path) -> dict:
    root = Path(root)
    for f, _o, _g in ORIGINS:
        for k in KINDS:
            (root / f / k).mkdir(parents=True, exist_ok=True)
    thumbs_dir = root / ".cache" / "thumbs"
    thumbs_dir.mkdir(parents=True, exist_ok=True)
    have_thumbs = {p.stem for p in thumbs_dir.glob("*.png")}
    warnings: list[str] = []

    # unpack zip downloads (ambientCG / Poly Haven / cgbookcase all offer zips)
    for z in [z for r, _o, _g in kind_dirs(root, "Materials") for z in r.rglob("*.zip")]:
        try:
            if _safe_extract(z):
                warnings.append(f"Unpacked {z.name}")
        except Exception as e:  # noqa: BLE001
            warnings.append(f"Could not unpack {z.name}: {e}")

    materials = []
    walk = [(mr, origin, group, f) for mr, origin, group in kind_dirs(root, "Materials") for f in os.walk(mr)]
    for mroot, origin, group, (folder, _dirs, files) in walk:
        folder = Path(folder)
        if ".cache" in folder.parts:
            continue
        groups: dict[str, dict] = {}
        unsupported: dict[str, list[str]] = {}
        for f in files:
            p = folder / f
            ext = p.suffix.lower()
            if ext not in IMG_OK and ext not in IMG_UNSUPPORTED:
                continue
            map_type, res, base = classify(p.stem)
            if not map_type:
                continue
            if ext in IMG_UNSUPPORTED:
                unsupported.setdefault(base, []).append(f)
                continue
            g = groups.setdefault(base, {"files": {}, "names": []})
            g["names"].append(f)
            cur = g["files"].get(map_type)
            cand = (_res_rank(res), 0 if ext == ".png" else 1, p, res)
            if cur is None or cand[:2] < cur[:2]:
                g["files"][map_type] = cand
        for base, g in groups.items():
            fm = g["files"]
            if not ({"color", "normal", "normal_dx", "height", "arm"} & fm.keys()):
                continue
            maps = {}
            normal_format = "gl"
            for k, (_r, _e, p, _res) in fm.items():
                key = k
                if k == "normal_dx":
                    if "normal" in fm:
                        continue  # prefer the OpenGL map when both exist
                    key, normal_format = "normal", "dx"
                maps[key] = _rel(p, root)
            res = next((c[3] for c in fm.values() if c[3]), None)
            if len(groups) == 1:
                name = pretty(folder.name if folder != mroot else base)
            else:
                name = pretty(base)
            asset_id = "mat:" + _rel(folder, root) + "#" + base
            mtime = max(p.stat().st_mtime for (_r, _e, p, _res) in fm.values())
            tk = thumb_key(asset_id, mtime)
            src = guess_source(g["names"])
            entry = {
                "id": asset_id,
                "name": name,
                "group": group,
                "origin": origin,
                "source": src,
                "folder": _rel(folder, root),
                "maps": maps,
                "normalFormat": normal_format,
                "res": res,
                "mtime": mtime,
                "thumbKey": tk,
                "thumb": tk in have_thumbs,
            }
            if base in unsupported:
                entry["unsupported"] = unsupported[base]
            materials.append(entry)
        for base, fl in unsupported.items():
            if base not in groups:
                warnings.append(
                    f"{folder.name}: only {', '.join(sorted({Path(x).suffix for x in fl}))} maps found. "
                    "Browsers cannot read those; download the PNG or JPG version."
                )

    def images(sub: str, kind: str):
        out = []
        for base, origin, group in kind_dirs(root, sub):
            files = [p for p in sorted(base.rglob("*")) if p.is_file() and p.suffix.lower() in IMG_OK and ".cache" not in p.parts]
            # decals: the maps of one picture in one folder are one decal with its channel maps
            sets = {}
            if kind == "decal":
                for p in files:
                    mt, _res, b = classify(p.stem)
                    if mt:
                        sets.setdefault((p.parent, b), {}).setdefault(mt, p)
                sets = {k: m for k, m in sets.items() if len(m) >= 2 and ("color" in m or "opacity" in m)}
            used = {q for m in sets.values() for q in m.values()}
            for (d, b), m in sorted(sets.items(), key=lambda x: (str(x[0][0]), x[0][1])):
                pic = m.get("color") or m.get("opacity")
                aid = f"{kind}:" + _rel(pic, root)
                mt = max(q.stat().st_mtime for q in m.values())
                tk = thumb_key(aid, mt)
                maps = {}
                for k, q in m.items():
                    maps.setdefault("normal" if k == "normal_dx" else k, _rel(q, root))
                alone = sum(1 for (d2, _b2) in sets if d2 == d) == 1 and d != base
                out.append({"id": aid, "name": pretty(d.name if (alone or not b) else b), "path": _rel(pic, root), "mtime": mt, "thumbKey": tk, "thumb": tk in have_thumbs, "origin": origin, "group": group,
                            "maps": maps, "normalFormat": "dx" if "normal_dx" in m and "normal" not in m else "gl"})
            for p in files:
                if p in used:
                    continue
                if True:
                    aid = f"{kind}:" + _rel(p, root)
                    m = p.stat().st_mtime
                    tk = thumb_key(aid, m)
                    out.append({"id": aid, "name": pretty(p.stem), "path": _rel(p, root), "mtime": m, "thumbKey": tk, "thumb": tk in have_thumbs, "origin": origin, "group": group})
        return out

    hdris = []
    for p, origin, group in [(p, o, g) for base, o, g in kind_dirs(root, "HDRIs") for p in sorted(base.rglob("*"))]:
        if p.is_file() and p.suffix.lower() in HDR_OK:
            prev = None
            for ext in (".jpg", ".png", ".webp"):
                q = p.with_suffix(ext)
                if q.exists():
                    prev = _rel(q, root)
                    break
            aid = "hdri:" + _rel(p, root)
            m = p.stat().st_mtime
            tk = thumb_key(aid, m)
            name = re.sub(r"[_\-\s]*\d+k$", "", p.stem, flags=re.I)
            hdris.append({"id": aid, "name": pretty(name), "path": _rel(p, root), "preview": prev, "size": p.stat().st_size, "mtime": m, "thumbKey": tk, "thumb": tk in have_thumbs, "origin": origin, "group": group})

    materials.sort(key=lambda m: (m["origin"] != "custom", m["name"].lower()))  # your own first, then by name
    return {
        "materials": materials,
        "alphas": images("Alphas", "alpha"),
        "decals": images("Decals", "decal"),
        "hdris": hdris,
        "smart": smart_materials(root),
        "smartmasks": presets(root, "smart-mask"),
        "brushes": presets(root, "brush"),
        "exportPresets": presets(root, "export-preset"),
        "generators": presets(root, "generator"),
        "filters": presets(root, "filter"),
        "warnings": warnings,
    }


if __name__ == "__main__":
    import sys

    print(json.dumps(scan(Path(sys.argv[1] if len(sys.argv) > 1 else "Library")), indent=1))
