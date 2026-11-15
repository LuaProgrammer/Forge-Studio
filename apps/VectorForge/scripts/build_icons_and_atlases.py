#!/usr/bin/env python3
"""VectorForge asset pipeline.

Subcommands
-----------
validate   Batch-validate exported SVGs for Roblox/UI use (well-formed, sized, self-contained, safe).
atlas      Pack PNGs (and SVGs, if a rasterizer is available) into Roblox-ready sprite atlases
           with alpha edge-bleed, plus JSON + a Luau module of ImageRectOffset/ImageRectSize.
pwa-icons  Generate the PWA icon set (192, 512, maskable 512, apple-touch 180, favicon 32).
all        validate → atlas → pwa-icons using sensible defaults.

Only Pillow is required. SVG rasterization uses `cairosvg` (pip) or the `resvg` / `rsvg-convert`
CLIs when present; otherwise SVG inputs are validated but skipped for atlasing.

Examples
--------
  python3 scripts/build_icons_and_atlases.py validate exports/
  python3 scripts/build_icons_and_atlases.py atlas exports/ --out build/atlas --max-size 1024 --padding 2
  python3 scripts/build_icons_and_atlases.py pwa-icons --out public/icons
"""
from __future__ import annotations

import argparse
import json
import math
import re
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from pathlib import Path

try:
    from PIL import Image, ImageDraw
except ImportError:  # pragma: no cover
    sys.exit("Pillow is required:  pip install pillow")

SVG_NS = "http://www.w3.org/2000/svg"
XLINK_NS = "http://www.w3.org/1999/xlink"
ROBLOX_MAX = 1024  # Roblox downsamples uploads larger than 1024 px on either side.

# ───────────────────────────── helpers ─────────────────────────────


def log(msg: str) -> None:
    print(msg, flush=True)


def parse_length(v: str | None) -> float | None:
    if not v:
        return None
    m = re.match(r"^\s*([-+]?\d*\.?\d+(?:e[-+]?\d+)?)\s*(px|pt|mm|cm|in|%)?\s*$", v, re.I)
    if not m:
        return None
    n = float(m.group(1))
    return n * {"pt": 96 / 72, "mm": 96 / 25.4, "cm": 96 / 2.54, "in": 96.0}.get((m.group(2) or "").lower(), 1.0)


def alpha_bleed(img: Image.Image) -> Image.Image:
    """Pixelfix-style edge padding (same algorithm as the Rust/WASM exporter).

    Transparent pixels take the average colour of their already-coloured neighbours,
    growing outward ring by ring. Alpha is preserved, so the image looks identical
    but bilinear filtering no longer pulls in black at the edges.
    """
    img = img.convert("RGBA")
    w, h = img.size
    px = bytearray(img.tobytes())
    n = w * h
    filled = bytearray(1 if px[i * 4 + 3] else 0 for i in range(n))
    queued = bytearray(n)
    frontier: list[int] = []
    for i in range(n):
        if filled[i]:
            continue
        x, y = i % w, i // w
        if (x > 0 and filled[i - 1]) or (x < w - 1 and filled[i + 1]) or (y > 0 and filled[i - w]) or (y < h - 1 and filled[i + w]):
            frontier.append(i)
            queued[i] = 1
    while frontier:
        updates = []
        for i in frontier:
            x, y = i % w, i // w
            r = g = b = c = 0
            for dy in (-1, 0, 1):
                ny = y + dy
                if ny < 0 or ny >= h:
                    continue
                for dx in (-1, 0, 1):
                    nx = x + dx
                    if (dx == 0 and dy == 0) or nx < 0 or nx >= w:
                        continue
                    j = ny * w + nx
                    if filled[j]:
                        r += px[j * 4]; g += px[j * 4 + 1]; b += px[j * 4 + 2]; c += 1
            if c:
                updates.append((i, (r + c // 2) // c, (g + c // 2) // c, (b + c // 2) // c))
        for i, r, g, b in updates:
            px[i * 4], px[i * 4 + 1], px[i * 4 + 2] = r, g, b
        nxt = []
        for i in frontier:
            filled[i] = 1
        for i in frontier:
            x, y = i % w, i // w
            for j in ((i - 1) if x > 0 else -1, (i + 1) if x < w - 1 else -1, (i - w) if y > 0 else -1, (i + w) if y < h - 1 else -1):
                if j >= 0 and not filled[j] and not queued[j]:
                    queued[j] = 1
                    nxt.append(j)
        frontier = nxt
    return Image.frombytes("RGBA", (w, h), bytes(px))


def rasterize_svg(path: Path, scale: float = 1.0) -> Image.Image | None:
    """Rasterize an SVG with whichever backend is installed."""
    try:
        import cairosvg  # type: ignore

        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tmp:
            cairosvg.svg2png(url=str(path), write_to=tmp.name, scale=scale)
            return Image.open(tmp.name).convert("RGBA")
    except ImportError:
        pass
    for tool, args in (("resvg", ["--zoom", str(scale)]), ("rsvg-convert", ["--zoom", str(scale)])):
        exe = shutil.which(tool)
        if not exe:
            continue
        with tempfile.TemporaryDirectory() as td:
            out = Path(td) / "out.png"
            cmd = [exe, *args, str(path), str(out)] if tool == "resvg" else [exe, *args, "-o", str(out), str(path)]
            if subprocess.run(cmd, capture_output=True).returncode == 0 and out.exists():
                return Image.open(out).convert("RGBA").copy()
    return None


# ───────────────────────────── validate ─────────────────────────────


@dataclass
class Report:
    path: Path
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    size: tuple[float, float] | None = None


def validate_svg(path: Path, max_size: int = ROBLOX_MAX) -> Report:
    rep = Report(path)
    try:
        tree = ET.parse(path)
    except ET.ParseError as e:
        rep.errors.append(f"not well-formed XML: {e}")
        return rep
    root = tree.getroot()
    if root.tag not in (f"{{{SVG_NS}}}svg", "svg"):
        rep.errors.append("root element is not <svg>")
        return rep
    vb = (root.get("viewBox") or "").replace(",", " ").split()
    w, h = parse_length(root.get("width")), parse_length(root.get("height"))
    if len(vb) == 4:
        vw, vh = float(vb[2]), float(vb[3])
        w, h = w or vw, h or vh
        if w and h and abs(w / h - vw / vh) > 0.01:
            rep.warnings.append("width/height aspect differs from viewBox (non-uniform scaling)")
    else:
        rep.warnings.append("no viewBox — scaling in other tools may be unpredictable")
    if not w or not h:
        rep.errors.append("missing width/height and viewBox")
    else:
        rep.size = (w, h)
        if w > max_size or h > max_size:
            rep.warnings.append(f"{w:g}×{h:g} exceeds Roblox's {max_size}px upload limit (will be downscaled)")
        if abs(w - round(w)) > 1e-6 or abs(h - round(h)) > 1e-6:
            rep.warnings.append(f"fractional size {w:g}×{h:g} — edges won't land on whole pixels")
    for el in root.iter():
        tag = el.tag.split("}")[-1]
        if tag == "script" or any(a.lower().startswith("on") for a in el.attrib):
            rep.errors.append("contains script / event handlers")
            break
    for el in root.iter():
        href = el.get(f"{{{XLINK_NS}}}href") or el.get("href")
        if href and not href.startswith(("#", "data:")):
            rep.errors.append(f"external reference not self-contained: {href[:60]}")
        tag = el.tag.split("}")[-1]
        if tag in ("foreignObject",):
            rep.errors.append("<foreignObject> cannot be rasterized reliably")
        if tag in ("mask", "pattern"):
            rep.warnings.append(f"<{tag}> support varies between rasterizers")
        if tag == "text":
            rep.warnings.append("contains live <text> — fonts may differ on other machines (convert to paths)")
    rep.warnings = sorted(set(rep.warnings))
    rep.errors = sorted(set(rep.errors))
    return rep


def cmd_validate(args: argparse.Namespace) -> int:
    files = collect(args.inputs, (".svg",))
    if not files:
        log("No SVG files found.")
        return 0
    bad = 0
    for f in files:
        rep = validate_svg(f, args.max_size)
        status = "FAIL" if rep.errors else ("warn" if rep.warnings else " ok ")
        size = f"{rep.size[0]:g}×{rep.size[1]:g}" if rep.size else "?"
        log(f"[{status}] {f}  ({size})")
        for e in rep.errors:
            log(f"        ✗ {e}")
        for w in rep.warnings:
            log(f"        ! {w}")
        bad += bool(rep.errors) or (args.strict and bool(rep.warnings))
    log(f"\n{len(files)} file(s), {bad} problem file(s).")
    return 1 if bad else 0


# ───────────────────────────── atlas ─────────────────────────────


@dataclass
class Sprite:
    name: str
    img: Image.Image
    x: int = 0
    y: int = 0
    page: int = 0


class MaxRects:
    """MaxRects bin packer (best short side fit)."""

    def __init__(self, w: int, h: int):
        self.w, self.h = w, h
        self.free = [(0, 0, w, h)]

    def insert(self, w: int, h: int) -> tuple[int, int] | None:
        best = None
        best_score = (math.inf, math.inf)
        for fx, fy, fw, fh in self.free:
            if w <= fw and h <= fh:
                score = (min(fw - w, fh - h), max(fw - w, fh - h))
                if score < best_score:
                    best_score, best = score, (fx, fy)
        if best is None:
            return None
        self._split(best[0], best[1], w, h)
        return best

    def _split(self, x: int, y: int, w: int, h: int) -> None:
        new = []
        for fx, fy, fw, fh in self.free:
            if x >= fx + fw or x + w <= fx or y >= fy + fh or y + h <= fy:
                new.append((fx, fy, fw, fh))
                continue
            if x > fx:
                new.append((fx, fy, x - fx, fh))
            if x + w < fx + fw:
                new.append((x + w, fy, fx + fw - x - w, fh))
            if y > fy:
                new.append((fx, fy, fw, y - fy))
            if y + h < fy + fh:
                new.append((fx, y + h, fw, fy + fh - y - h))
        # prune contained rects
        self.free = [r for i, r in enumerate(new) if not any(
            i != j and r[0] >= o[0] and r[1] >= o[1] and r[0] + r[2] <= o[0] + o[2] and r[1] + r[3] <= o[1] + o[3]
            and (r != o or i > j) for j, o in enumerate(new))]


def collect(inputs: list[str], exts: tuple[str, ...]) -> list[Path]:
    out: list[Path] = []
    for i in inputs:
        p = Path(i)
        if p.is_dir():
            out += sorted(q for q in p.rglob("*") if q.suffix.lower() in exts)
        elif p.suffix.lower() in exts and p.exists():
            out.append(p)
    return out


def trim(img: Image.Image) -> Image.Image:
    bbox = img.getchannel("A").getbbox()
    return img.crop(bbox) if bbox else img


def pack(sprites: list[Sprite], max_size: int, padding: int) -> list[tuple[int, int]]:
    """Pack into as few power-of-two pages as possible. Returns page sizes."""
    sprites.sort(key=lambda s: (s.img.height, s.img.width), reverse=True)
    pages: list[MaxRects] = []
    for s in sprites:
        w, h = s.img.width + padding * 2, s.img.height + padding * 2
        if w > max_size or h > max_size:
            raise SystemExit(f"Sprite {s.name} ({s.img.width}×{s.img.height}) is larger than the {max_size}px atlas")
        for idx, page in enumerate(pages):
            pos = page.insert(w, h)
            if pos:
                s.x, s.y, s.page = pos[0] + padding, pos[1] + padding, idx
                break
        else:
            page = MaxRects(max_size, max_size)
            pos = page.insert(w, h)
            assert pos
            pages.append(page)
            s.x, s.y, s.page = pos[0] + padding, pos[1] + padding, len(pages) - 1
    sizes = []
    for idx in range(len(pages)):
        used = [s for s in sprites if s.page == idx]
        need_w = max(s.x + s.img.width + padding for s in used)
        need_h = max(s.y + s.img.height + padding for s in used)
        sizes.append((min(max_size, 1 << max(0, math.ceil(math.log2(need_w)))), min(max_size, 1 << max(0, math.ceil(math.log2(need_h))))))
    return sizes


def lua_string(s: str) -> str:
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'


def cmd_atlas(args: argparse.Namespace) -> int:
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    sprites: list[Sprite] = []
    for f in collect(args.inputs, (".png", ".svg")):
        if f.suffix.lower() == ".svg":
            rep = validate_svg(f, args.max_size)
            if rep.errors:
                log(f"skip {f}: {'; '.join(rep.errors)}")
                continue
            img = rasterize_svg(f, args.scale)
            if img is None:
                log(f"skip {f}: no SVG rasterizer (pip install cairosvg, or install resvg)")
                continue
        else:
            img = Image.open(f).convert("RGBA")
            if args.scale != 1:
                img = img.resize((max(1, round(img.width * args.scale)), max(1, round(img.height * args.scale))), Image.LANCZOS)
        if args.trim:
            img = trim(img)
        sprites.append(Sprite(f.stem, img))
    if not sprites:
        log("No sprites to pack.")
        return 1
    names = [s.name for s in sprites]
    dupes = {n for n in names if names.count(n) > 1}
    if dupes:
        raise SystemExit(f"Duplicate sprite names: {', '.join(sorted(dupes))}")
    sizes = pack(sprites, args.max_size, args.padding)
    meta: dict = {"name": args.name, "padding": args.padding, "pages": [], "sprites": {}}
    for idx, (pw, ph) in enumerate(sizes):
        page = Image.new("RGBA", (pw, ph), (0, 0, 0, 0))
        for s in sprites:
            if s.page == idx:
                page.alpha_composite(s.img, (s.x, s.y))
        if args.bleed:
            page = alpha_bleed(page)
        fname = f"{args.name}_{idx}.png"
        page.save(out / fname, optimize=True)
        meta["pages"].append({"file": fname, "width": pw, "height": ph, "assetId": None})
        log(f"page {idx}: {fname} {pw}×{ph}")
    for s in sprites:
        meta["sprites"][s.name] = {"page": s.page, "x": s.x, "y": s.y, "w": s.img.width, "h": s.img.height}
    (out / f"{args.name}.json").write_text(json.dumps(meta, indent=2))
    # Luau module: set Image to the uploaded asset id per page, then use Rect fields directly.
    lines = [
        "--!strict",
        f"-- Generated by VectorForge build_icons_and_atlases.py — atlas '{args.name}'.",
        "-- Upload each page PNG to Roblox and paste its rbxassetid into Pages below.",
        "local Atlas = {}",
        "Atlas.Pages = {",
        *[f"\t[{i}] = \"rbxassetid://0\", -- {p['file']}" for i, p in enumerate(meta["pages"])],
        "}",
        "Atlas.Sprites = {",
    ]
    for name, d in sorted(meta["sprites"].items()):
        lines.append(f"\t[{lua_string(name)}] = {{ Page = {d['page']}, Offset = Vector2.new({d['x']}, {d['y']}), Size = Vector2.new({d['w']}, {d['h']}) }},")
    lines += [
        "}",
        "",
        "-- Apply a sprite to an ImageLabel/ImageButton.",
        "function Atlas.Apply(target: ImageLabel | ImageButton, name: string)",
        "\tlocal s = Atlas.Sprites[name]",
        "\tassert(s, \"Unknown sprite: \" .. name)",
        "\ttarget.Image = Atlas.Pages[s.Page]",
        "\ttarget.ImageRectOffset = s.Offset",
        "\ttarget.ImageRectSize = s.Size",
        "end",
        "",
        "return Atlas",
        "",
    ]
    (out / f"{args.name}.lua").write_text("\n".join(lines))
    log(f"packed {len(sprites)} sprite(s) into {len(sizes)} page(s) → {out}")
    return 0


# ───────────────────────────── PWA icons ─────────────────────────────


def default_logo(size: int, maskable: bool = False) -> Image.Image:
    """Procedural VectorForge mark: a 'V' nib with a red anchor point on a dark tile."""
    ss = 4  # supersample
    S = size * ss
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    bg = (24, 25, 27, 255)
    if maskable:
        d.rectangle((0, 0, S, S), fill=bg)
        inset = S * 0.2  # keep the mark inside the 80% safe zone
    else:
        d.rounded_rectangle((0, 0, S - 1, S - 1), radius=S * 0.19, fill=bg)
        inset = S * 0.12
    box = S - inset * 2

    def P(x: float, y: float) -> tuple[float, float]:
        return inset + x / 64 * box, inset + y / 64 * box

    d.polygon([P(8, 10), P(22, 10), P(32, 38), P(42, 10), P(56, 10), P(38, 54), P(26, 54)], fill=(76, 141, 255, 255))
    cx, cy = P(32, 54)
    r = box * 0.075
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(255, 79, 94, 255))
    return img.resize((size, size), Image.LANCZOS)


def cmd_pwa_icons(args: argparse.Namespace) -> int:
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    src: Image.Image | None = None
    if args.source:
        p = Path(args.source)
        src = rasterize_svg(p, 1024 / 64) if p.suffix.lower() == ".svg" else Image.open(p).convert("RGBA")
        if src is None:
            log("Could not rasterize source SVG; using the built-in logo.")

    def make(size: int, maskable: bool = False) -> Image.Image:
        if src is None:
            return default_logo(size, maskable)
        canvas = Image.new("RGBA", (size, size), (24, 25, 27, 255) if maskable else (0, 0, 0, 0))
        inner = int(size * (0.8 if maskable else 1.0))
        icon = src.copy()
        icon.thumbnail((inner, inner), Image.LANCZOS)
        canvas.alpha_composite(icon, ((size - icon.width) // 2, (size - icon.height) // 2))
        return canvas

    targets = {"icon-192.png": (192, False), "icon-512.png": (512, False), "maskable-512.png": (512, True), "apple-touch-icon.png": (180, True), "favicon-32.png": (32, False)}
    for name, (size, mask) in targets.items():
        make(size, mask).save(out / name, optimize=True)
        log(f"wrote {out / name}")
    return 0


# ───────────────────────────── main ─────────────────────────────


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)

    v = sub.add_parser("validate", help="validate exported SVGs")
    v.add_argument("inputs", nargs="+")
    v.add_argument("--max-size", type=int, default=ROBLOX_MAX)
    v.add_argument("--strict", action="store_true", help="treat warnings as failures")
    v.set_defaults(fn=cmd_validate)

    a = sub.add_parser("atlas", help="pack sprites into Roblox atlases")
    a.add_argument("inputs", nargs="+")
    a.add_argument("--out", default="build/atlas")
    a.add_argument("--name", default="atlas")
    a.add_argument("--max-size", type=int, default=ROBLOX_MAX)
    a.add_argument("--padding", type=int, default=2)
    a.add_argument("--scale", type=float, default=1.0)
    a.add_argument("--no-bleed", dest="bleed", action="store_false")
    a.add_argument("--no-trim", dest="trim", action="store_false")
    a.set_defaults(fn=cmd_atlas)

    p = sub.add_parser("pwa-icons", help="generate PWA icons")
    p.add_argument("--source", help="PNG or SVG source (default: built-in logo)")
    p.add_argument("--out", default="public/icons")
    p.set_defaults(fn=cmd_pwa_icons)

    al = sub.add_parser("all", help="validate + atlas + icons")
    al.add_argument("inputs", nargs="+")
    al.add_argument("--out", default="build/atlas")

    args = ap.parse_args(argv)
    if args.cmd == "all":
        rc = cmd_validate(argparse.Namespace(inputs=args.inputs, max_size=ROBLOX_MAX, strict=False))
        rc |= cmd_atlas(argparse.Namespace(inputs=args.inputs, out=args.out, name="atlas", max_size=ROBLOX_MAX, padding=2, scale=1.0, bleed=True, trim=True))
        rc |= cmd_pwa_icons(argparse.Namespace(source=None, out="public/icons"))
        return rc
    return args.fn(args)


if __name__ == "__main__":
    sys.exit(main())
