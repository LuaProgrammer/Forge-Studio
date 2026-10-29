"""Generates the small seamless starter library that ships with SurfacePaint.

Each material uses a different site's naming scheme so the importer gets exercised:
Poly Haven (_diff/_nor_gl/_rough/_arm), ambientCG (_1K-PNG_Color/_NormalGL) and cgbookcase (_BaseColor/_Normal).
Run:  py tools/make_starter_assets.py   (needs numpy + Pillow)
"""
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent / "Library"
N = 512
rng = np.random.default_rng(7)


def periodic_noise(n=N, falloff=1.8, lo=1.0, seed=None):
    r = np.random.default_rng(seed)
    f = np.fft.fftfreq(n)[:, None] ** 2 + np.fft.fftfreq(n)[None, :] ** 2
    f = np.sqrt(f) * n
    amp = 1.0 / np.maximum(f, lo) ** falloff
    amp[0, 0] = 0
    ph = r.normal(size=(n, n)) + 1j * r.normal(size=(n, n))
    x = np.real(np.fft.ifft2(ph * amp))
    x -= x.min()
    return x / max(x.max(), 1e-9)


def normal_from_height(h, strength):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5 * strength
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5 * strength
    n = np.stack([-dx, dy, np.ones_like(h)], -1)  # OpenGL / Y+ (image rows run downward)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return n * 0.5 + 0.5


def save(img, path, mode=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    a = np.clip(img, 0, 1)
    a = (a * 255 + 0.5).astype(np.uint8)
    Image.fromarray(a, mode).save(path, optimize=True)
    print("wrote", path.relative_to(ROOT.parent))


def gray(x):
    return x


yy, xx = np.mgrid[0:N, 0:N] / N

# ---------------------------------------------------------------- tyre rubber (Poly Haven naming)
d = ROOT / "Materials/Starter/Tyre Rubber"
grain = periodic_noise(falloff=0.6, lo=40, seed=1)
blot = periodic_noise(falloff=2.2, seed=2)
h = 0.6 * grain + 0.4 * blot
col = 0.075 + 0.03 * blot[..., None] + 0.015 * grain[..., None]
save(np.repeat(col, 3, -1) * np.array([1.0, 0.98, 0.96]), d / "starter_tyre_rubber_diff_1k.png")
save(normal_from_height(h, 6), d / "starter_tyre_rubber_nor_gl_1k.png")
save(0.78 + 0.12 * grain - 0.08 * blot, d / "starter_tyre_rubber_rough_1k.png")
save(h, d / "starter_tyre_rubber_disp_1k.png")

# ---------------------------------------------------------------- concrete (ambientCG naming)
d = ROOT / "Materials/Starter/StarterConcrete001"
base = periodic_noise(falloff=1.6, seed=3)
pores = (periodic_noise(falloff=0.3, lo=80, seed=4) > 0.82).astype(float)
h = 0.75 * base + 0.25 * periodic_noise(falloff=0.9, lo=8, seed=5) - 0.35 * pores
h = (h - h.min()) / (h.max() - h.min())
c = 0.48 + 0.18 * base - 0.12 * pores
save(np.stack([c * 1.0, c * 0.98, c * 0.94], -1), d / "StarterConcrete001_1K-PNG_Color.png")
save(normal_from_height(h, 9), d / "StarterConcrete001_1K-PNG_NormalGL.png")
save(0.86 + 0.1 * base, d / "StarterConcrete001_1K-PNG_Roughness.png")
save(h, d / "StarterConcrete001_1K-PNG_Displacement.png")
save(1 - 0.5 * pores - 0.15 * (1 - h), d / "StarterConcrete001_1K-PNG_AmbientOcclusion.png")

# ---------------------------------------------------------------- diamond plate (cgbookcase naming)
d = ROOT / "Materials/Starter/StarterDiamondPlate01"
k = 8
u, v = (xx * k) % 1.0, (yy * k) % 1.0
cell = ((np.floor(xx * k) + np.floor(yy * k)) % 2).astype(bool)
# a slanted lozenge per cell, alternating direction
def lozenge(u, v, flip):
    a = np.where(flip, -1, 1)
    p = (u - 0.5) * np.cos(np.pi / 4 * a) - (v - 0.5) * np.sin(np.pi / 4 * a)
    q = (u - 0.5) * np.sin(np.pi / 4 * a) + (v - 0.5) * np.cos(np.pi / 4 * a)
    return np.clip(1 - ((p / 0.36) ** 2 + (q / 0.09) ** 2), 0, 1) ** 0.5
h = lozenge(u, v, cell)
scratch = periodic_noise(falloff=0.5, lo=60, seed=6)
save(np.stack([0.58 + 0.06 * h + 0.03 * scratch] * 3, -1) * np.array([1.0, 1.0, 1.03]), d / "StarterDiamondPlate01_BaseColor.png")
save(normal_from_height(h * 0.9 + 0.02 * scratch, 22), d / "StarterDiamondPlate01_Normal.png")
save(0.38 - 0.1 * h + 0.18 * scratch, d / "StarterDiamondPlate01_Roughness.png")
save(np.ones_like(h), d / "StarterDiamondPlate01_Metallic.png")
save(h, d / "StarterDiamondPlate01_Height.png")

# ---------------------------------------------------------------- painted metal (Poly Haven + packed ARM)
d = ROOT / "Materials/Starter/Painted Metal Chipped"
chips_n = periodic_noise(falloff=1.4, seed=8) * 0.7 + periodic_noise(falloff=0.7, lo=20, seed=9) * 0.3
chips = np.clip((chips_n - 0.66) * 12, 0, 1)
paint = np.array([0.12, 0.33, 0.62])
metal_c = np.array([0.55, 0.55, 0.56])
col = paint * (1 - chips[..., None]) + metal_c * chips[..., None]
col *= (0.92 + 0.08 * periodic_noise(falloff=1.2, seed=10))[..., None]
h = 1 - chips * 0.6
save(col, d / "starter_painted_metal_diff_1k.png")
save(normal_from_height(h, 7), d / "starter_painted_metal_nor_gl_1k.png")
ao = 1 - 0.25 * np.clip((chips_n - 0.6) * 8, 0, 1) * (1 - chips)
save(np.stack([ao, 0.45 * (1 - chips) + 0.28 * chips, chips], -1), d / "starter_painted_metal_arm_1k.png")

# ---------------------------------------------------------------- carbon fibre
d = ROOT / "Materials/Starter/Carbon Fiber"
k = 16
u, v = (xx * k) % 1.0, (yy * k) % 1.0
tw = ((np.floor(xx * k) + np.floor(yy * k)) % 2).astype(bool)
along = np.where(tw, u, v)
across = np.where(tw, v, u)
h = np.sin(np.pi * across) ** 0.6 * (0.85 + 0.15 * np.sin(np.pi * along))
c = 0.035 + 0.05 * h
save(np.stack([c, c, c * 1.1], -1), d / "starter_carbon_fiber_diff_1k.png")
save(normal_from_height(h, 10), d / "starter_carbon_fiber_nor_gl_1k.png")
save(0.24 + 0.1 * (1 - h), d / "starter_carbon_fiber_rough_1k.png")

# ---------------------------------------------------------------- alphas (white = paint)
A = 256
ay, ax = np.mgrid[0:A, 0:A] / (A - 1) * 2 - 1
r = np.sqrt(ax ** 2 + ay ** 2)
al = ROOT / "Alphas"
spl = np.zeros((A, A))
for _ in range(38):
    cx, cy = rng.normal(0, 0.32, 2)
    rad = abs(rng.normal(0.09, 0.06)) + 0.015
    spl = np.maximum(spl, np.clip((rad - np.sqrt((ax - cx) ** 2 + (ay - cy) ** 2)) * 60, 0, 1))
save(spl * np.clip((1 - r) * 3, 0, 1), al / "Splatter.png", "L")
scr = np.zeros((A, A))
for _ in range(26):
    ang = rng.normal(0.5, 0.25)
    off = rng.uniform(-0.9, 0.9)
    dist = np.abs(np.sin(ang) * ax - np.cos(ang) * ay - off)
    w = rng.uniform(0.004, 0.012)
    length = np.abs(np.cos(ang) * ax + np.sin(ang) * ay - rng.uniform(-0.4, 0.4)) < rng.uniform(0.2, 0.8)
    scr = np.maximum(scr, np.clip(1 - dist / w, 0, 1) * length * rng.uniform(0.5, 1))
save(scr * np.clip((1 - r) * 4, 0, 1), al / "Scratches.png", "L")
g = periodic_noise(A, falloff=1.1, seed=12)
save(np.clip((g - 0.5) * 5, 0, 1) * np.clip((1 - r) * 2.2, 0, 1), al / "Grunge Spots.png", "L")
chev = ((np.abs(ax) * 0.9 + ay) * 3 % 2 < 1).astype(float) * (np.abs(ax) < 0.85) * (np.abs(ay) < 0.85)
save(chev, al / "Chevron Tread.png", "L")
ring = np.clip(1 - np.abs(r - 0.62) / 0.12, 0, 1) ** 0.7 + np.clip(1 - r / 0.3, 0, 1) ** 0.5 * 0.9
save(np.clip(ring, 0, 1), al / "Rivet.png", "L")
save(((np.abs(ax) < 0.85) & (np.abs(ay) < 0.22)).astype(float), al / "Stitch Dash.png", "L")
save(np.clip((1 - np.maximum(np.abs(ax), np.abs(ay))) * 30, 0, 1), al / "Square Hard.png", "L")

# ---------------------------------------------------------------- decals (RGBA)
dd = ROOT / "Decals"
D = 512
dy, dx = np.mgrid[0:D, 0:D] / (D - 1)
stripes = ((dx + dy) * 8 % 2 < 1)
img = np.zeros((D, D // 2, 4))
st = stripes[:, : D // 2]
img[..., 0] = np.where(st, 0.96, 0.08)
img[..., 1] = np.where(st, 0.78, 0.08)
img[..., 2] = np.where(st, 0.1, 0.08)
img[..., 3] = 1
save(img, dd / "Hazard Stripes.png", "RGBA")
ty, tx = np.mgrid[0:D, 0:D] / (D - 1) * 2 - 1
tri = (ty < 0.8) & (ty > -0.8 + 1.6 * np.abs(tx) * 1.05 - 0.0) & (np.abs(tx) < 0.9)
inner = (ty < 0.66) & (ty > -0.6 + 1.6 * np.abs(tx) * 1.15) & (np.abs(tx) < 0.8)
bar = (np.abs(tx) < 0.06) & (ty > -0.25) & (ty < 0.3)
dot = (tx ** 2 + (ty - 0.46) ** 2) < 0.07 ** 2
mark = bar | dot
img = np.zeros((D, D, 4))
yellow, black = np.array([0.98, 0.8, 0.1]), np.array([0.05, 0.05, 0.05])
c = np.where((inner & ~mark)[..., None], yellow, black)
img[..., :3] = c
img[..., 3] = tri.astype(float)
save(img, dd / "Warning Triangle.png", "RGBA")


# ---------------------------------------------------------------- HDRI (Radiance .hdr, flat RGBE)
def write_hdr(path, rgb):
    h_, w_ = rgb.shape[:2]
    m = rgb.max(-1)
    e = np.ceil(np.log2(np.maximum(m, 1e-32)))
    scale = np.where(m > 1e-32, 256.0 / np.exp2(e), 0)
    rgbe = np.zeros((h_, w_, 4), np.uint8)
    rgbe[..., :3] = np.clip(rgb * scale[..., None], 0, 255).astype(np.uint8)
    rgbe[..., 3] = np.where(m > 1e-32, e + 128, 0).astype(np.uint8)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "wb") as f:
        f.write(b"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n")
        f.write(f"-Y {h_} +X {w_}\n".encode())
        f.write(rgbe.tobytes())
    print("wrote", path.relative_to(ROOT.parent))


HW, HH = 1024, 512
py, px = np.mgrid[0:HH, 0:HW]
theta = (py + 0.5) / HH * np.pi  # 0 = up
phi = (px + 0.5) / HW * 2 * np.pi
up = np.cos(theta)
sky = np.where(up[..., None] > 0,
               np.array([0.35, 0.55, 0.95]) * (1 - up[..., None]) ** 2 * 0.9 + np.array([0.12, 0.2, 0.45]) * up[..., None],
               np.array([0.16, 0.14, 0.12]) * (0.6 + 0.4 * np.clip(-up[..., None] * 3, 0, 1)))
horizon = np.exp(-np.abs(up) * 18)[..., None] * np.array([0.9, 0.85, 0.75])
sun_dir = np.array([np.sin(0.75) * np.cos(1.0), np.cos(0.75), np.sin(0.75) * np.sin(1.0)])
dirs = np.stack([np.sin(theta) * np.cos(phi), np.cos(theta), np.sin(theta) * np.sin(phi)], -1)
cosang = dirs @ sun_dir
sun = (cosang > np.cos(0.03)).astype(float)[..., None] * np.array([60.0, 55.0, 46.0])
glow = np.clip(cosang, 0, 1)[..., None] ** 64 * np.array([2.0, 1.7, 1.2])
write_hdr(ROOT / "HDRIs/Starter Sunny Sky.hdr", sky + horizon + sun + glow)

for sub, text in {
    "Materials": "Drop material folders or .zip downloads from Poly Haven, ambientCG or cgbookcase here.\nPick the PNG or JPG versions: browsers cannot read EXR or TIFF texture maps.\nSubfolders are fine. Click the refresh button in SurfacePaint's shelf after adding files.\n",
    "Alphas": "Grayscale brush shapes. White paints, black does not.\n",
    "Decals": "Images with transparency (PNG). They can be used as brush shapes now; placeable decals come in a later update.\n",
    "HDRIs": "Environment maps (.hdr or .exr) for lighting the viewport. 1K or 2K files load fastest.\n",
}.items():
    (ROOT / sub / "README.txt").write_text(text)
