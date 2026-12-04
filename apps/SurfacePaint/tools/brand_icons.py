"""Makes the program and project-file icons from the brand logo (see REBRAND.md).

    python tools/brand_icons.py            (needs Pillow: pip install pillow)

Reads brand/logo.png (square, 1024 px is best), brand/project.png (the project-file icon, square) and
brand/brand.json, and writes:
  desktop/app/icons/icon.ico, icon.png   the program's icon (built into the .exe: rebuild the desktop app afterwards)
  desktop/app/icons/project.ico           the icon of project files in Explorer
  app/src/icons/project.ico               the same, shipped next to the app
"""
import json, os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
B = json.load(open(os.path.join(ROOT, 'brand', 'brand.json'), encoding='utf-8'))
SIZES = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
logo = Image.open(os.path.join(ROOT, 'brand', 'logo.png')).convert('RGBA')


def font(px):
    for f in ('arialbd.ttf', 'segoeuib.ttf', 'DejaVuSans-Bold.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'):
        try:
            return ImageFont.truetype(f, px)
        except OSError:
            pass
    return ImageFont.load_default()


def app_icon():
    return logo.resize((256, 256), Image.LANCZOS)


def project_icon(label):
    """A page with a folded corner, the logo on it and the file type underneath."""
    S = 1024; im = Image.new('RGBA', (S, S), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    x0, y0, x1, y1, fold = 170, 40, 854, 984, 210
    d.rounded_rectangle((x0, y0, x1, y1), 70, fill=(236, 238, 242, 255))
    d.polygon([(x1 - fold, y0), (x1, y0 + fold), (x1, y0)], fill=(0, 0, 0, 0))
    d.polygon([(x1 - fold, y0), (x1 - fold, y0 + fold), (x1, y0 + fold)], fill=(196, 200, 208, 255))
    lg = logo.resize((470, 470), Image.LANCZOS); im.alpha_composite(lg, ((S - 470) // 2, 220))
    f = font(150); tw = d.textlength(label, font=f); pw = tw + 120
    d.rounded_rectangle(((S - pw) / 2, 740, (S + pw) / 2, 920), 40, fill=(34, 34, 36, 255))
    d.text((S / 2, 830), label, font=f, fill=(255, 255, 255, 255), anchor='mm')
    return im.resize((256, 256), Image.LANCZOS)


icons = os.path.join(ROOT, 'desktop', 'app', 'icons')
a = app_icon(); a.save(os.path.join(icons, 'icon.png')); a.save(os.path.join(icons, 'icon.ico'), sizes=SIZES)
# the drawn project-file icon (brand/project.png, exported from brand/project.svg); without one, a page with the logo
own = os.path.join(ROOT, 'brand', 'project.png')
p = Image.open(own).convert('RGBA').resize((256, 256), Image.LANCZOS) if os.path.exists(own) else project_icon(B.get('projectLabel', 'SFP'))
for path in (os.path.join(icons, 'project.ico'), os.path.join(ROOT, 'app', 'src', 'icons', 'project.ico')):
    p.save(path, sizes=SIZES)
print('Icons written. Rebuild the desktop app (see REBRAND.md) so the .exe gets the new one.')
