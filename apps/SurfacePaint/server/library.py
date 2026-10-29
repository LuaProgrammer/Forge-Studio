"""Scans the SurfacePaint Library folder and builds the asset index the app shows in its shelf.

Folder layout (inside Library/):
  Materials/  PBR sets from Poly Haven, ambientCG, cgbookcase or anything with similar naming.
              Zip downloads are unpacked automatically on the next scan.
  <any other folder>  Also scanned for materials, shown as its own group in the shelf
              (for example Custom/ or "Materials to utilize as presets/").
  Smart Materials/, Custom/  *.smart.json files: layer stacks built from library materials.
  Alphas/     Grayscale images (white = paint) used as brush shapes.
  Decals/     Images with transparency.
  HDRIs/      .hdr or .exr environment maps for lighting the viewport.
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


NON_MATERIAL_DIRS = {"alphas", "decals", "hdris", ".cache", "smart materials", "smart masks", "brushes", "export presets"}


def material_roots(root: Path) -> list[Path]:
    """Materials/ first, then every other top-level folder that is not an alphas/decals/HDRI folder."""
    out = [root / "Materials"]
    for d in sorted(root.iterdir(), key=lambda p: p.name.lower()):
        if d.is_dir() and d.name.lower() not in NON_MATERIAL_DIRS and d.name != "Materials" and not d.name.startswith("."):
            out.append(d)
    return out


def group_name(folder_name: str) -> str:
    n = folder_name.strip()
    if n.lower().startswith("materials to utilize as presets"):
        return "Presets"
    return n


def smart_materials(root: Path) -> list[dict]:
    out = []
    for base in (root / "Smart Materials", root / "Custom"):
        if not base.is_dir():
            continue
        for p in sorted(base.rglob("*.json")):
            if ".cache" in p.parts:
                continue
            try:
                doc = json.loads(p.read_text(encoding="utf-8"))
            except Exception as e:  # noqa: BLE001
                out.append({"id": "smart:" + _rel(p, root), "name": p.stem, "error": str(e), "path": _rel(p, root)})
                continue
            if not isinstance(doc, dict) or doc.get("kind") != "smart-material":
                continue
            out.append({
                "id": "smart:" + _rel(p, root), "name": doc.get("name") or p.stem.replace(".smart", ""),
                "description": doc.get("description", ""), "group": "Custom" if base.name == "Custom" else "Smart materials",
                "path": _rel(p, root), "mtime": p.stat().st_mtime, "doc": doc,
            })
    return out


# kind -> (folder in the Library, id prefix): small JSON presets saved from the app
PRESET_KINDS = {"smart-mask": ("Smart Masks", "smask"), "brush": ("Brushes", "brush"), "export-preset": ("Export Presets", "xpre")}


def presets(root: Path, kind: str) -> list[dict]:
    folder, prefix = PRESET_KINDS[kind]
    base = root / folder; out = []
    if not base.is_dir():
        return out
    for p in sorted(base.rglob("*.json")):
        try:
            doc = json.loads(p.read_text(encoding="utf-8"))
        except Exception:  # noqa: BLE001
            continue
        if not isinstance(doc, dict) or doc.get("kind") != kind:
            continue
        out.append({"id": f"{prefix}:" + _rel(p, root), "name": doc.get("name") or p.stem.split(".")[0], "description": doc.get("description", ""),
                    "path": _rel(p, root), "mtime": p.stat().st_mtime, "doc": doc})
    return out


def scan(root: Path) -> dict:
    root = Path(root)
    for sub in ("Materials", "Alphas", "Decals", "HDRIs", "Smart Materials", "Custom", "Smart Masks", "Brushes", "Export Presets"):
        (root / sub).mkdir(parents=True, exist_ok=True)
    thumbs_dir = root / ".cache" / "thumbs"
    thumbs_dir.mkdir(parents=True, exist_ok=True)
    have_thumbs = {p.stem for p in thumbs_dir.glob("*.png")}
    warnings: list[str] = []

    # unpack zip downloads (ambientCG / Poly Haven / cgbookcase all offer zips)
    for z in [z for r in material_roots(root) for z in r.rglob("*.zip")]:
        try:
            if _safe_extract(z):
                warnings.append(f"Unpacked {z.name}")
        except Exception as e:  # noqa: BLE001
            warnings.append(f"Could not unpack {z.name}: {e}")

    materials = []
    walk = [(mr, f) for mr in material_roots(root) for f in os.walk(mr)]
    for mroot, (folder, _dirs, files) in walk:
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
                "group": "Materials" if mroot.name == "Materials" else group_name(mroot.name),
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
        for p in sorted((root / sub).rglob("*")):
            if p.is_file() and p.suffix.lower() in IMG_OK and ".cache" not in p.parts:
                aid = f"{kind}:" + _rel(p, root)
                m = p.stat().st_mtime
                tk = thumb_key(aid, m)
                out.append({"id": aid, "name": pretty(p.stem), "path": _rel(p, root), "mtime": m, "thumbKey": tk, "thumb": tk in have_thumbs})
        return out

    hdris = []
    for p in sorted((root / "HDRIs").rglob("*")):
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
            hdris.append({"id": aid, "name": pretty(name), "path": _rel(p, root), "preview": prev, "size": p.stat().st_size, "mtime": m, "thumbKey": tk, "thumb": tk in have_thumbs})

    materials.sort(key=lambda m: m["name"].lower())
    return {
        "materials": materials,
        "alphas": images("Alphas", "alpha"),
        "decals": images("Decals", "decal"),
        "hdris": hdris,
        "smart": smart_materials(root),
        "smartmasks": presets(root, "smart-mask"),
        "brushes": presets(root, "brush"),
        "exportPresets": presets(root, "export-preset"),
        "warnings": warnings,
    }


if __name__ == "__main__":
    import sys

    print(json.dumps(scan(Path(sys.argv[1] if len(sys.argv) > 1 else "Library")), indent=1))
