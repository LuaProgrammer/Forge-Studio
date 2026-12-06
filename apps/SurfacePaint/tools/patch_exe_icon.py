"""Swaps the icon inside SurfacePaint.exe for desktop/app/icons/icon.ico without recompiling (for when the Rust target
for Windows can't be downloaded, as in the cloud). Needs: pip install lief

    python tools/patch_exe_icon.py SurfacePaint.exe desktop/app/icons/icon.ico SurfacePaint.exe

LIEF writes the new resources into a fresh .rsrc section and points the resource table at it; the code is untouched.
Run tools/brand_icons.py first when the logo changed. A normal Windows build (desktop/README.md) embeds the icon itself.
"""
import lief, struct, sys
exe, ico, out = sys.argv[1:4]
b = lief.PE.parse(exe)
root = b.resources
data = open(ico, 'rb').read()
n = struct.unpack_from('<H', data, 4)[0]
ents = [struct.unpack_from('<BBBBHHII', data, 6 + 16 * i) for i in range(n)]
def find(node, depth, path, acc):
    for c in node.childs:
        if c.is_directory: find(c, depth + 1, path + [c.id], acc)
        else: acc.append((path + [c.id], c))
acc = []; find(root, 0, [], acc)
icons = sorted([(p, c) for p, c in acc if p[0] == 3], key=lambda x: x[0][1])
grp = [(p, c) for p, c in acc if p[0] == 14]
print('exe icon ids', [p[1] for p, _ in icons], 'groups', [p for p, _ in grp], 'new entries', n)
assert len(icons) == n == 7, 'layout differs'
sizes = [e[0] or 256 for e in ents]
# match by size order: exe ids 1..7 are 16,24,32,48,64,128,256
order = sorted(range(n), key=lambda i: sizes[i])
for (p, c), i in zip(icons, order):
    w, h, cc, r, pl, bc, sz, off = ents[i]
    c.content = bytes(data[off:off + sz])
g = struct.pack('<HHH', 0, 1, n)
for (p, c), i in zip(icons, order):
    w, h, cc, r, pl, bc, sz, off = ents[i]
    g += struct.pack('<BBBBHHIH', w, h, cc, r, pl, bc, sz, p[1])
grp[0][1].content = bytes(g)
cfg = lief.PE.Builder.config_t(); cfg.resources = True
b.write(out, cfg) if False else None
bld = lief.PE.Builder(b, cfg); bld.build(); bld.write(out)
print('written', out)
