"""A stylized mascot head (no body): a sphere with eye sockets, eyes, brow, nose, a carved smile, panel seams, beveled
ear pods and a top knob. Three materials (Head, Eyes, Trim), each unwrapped on its own with xatlas."""
import numpy as np, trimesh, xatlas, sys
from trimesh import graph as tg

def nrm(v): return v / np.linalg.norm(v, axis=-1, keepdims=True)
def ss(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)

def cube_sphere(n):
    vs, fs = [], []
    g = np.linspace(-1, 1, n + 1)
    for axis in range(3):
        for sgn in (-1, 1):
            u, v = np.meshgrid(g, g, indexing='ij')
            p = np.zeros(u.shape + (3,)); p[..., axis] = sgn
            a1, a2 = [i for i in range(3) if i != axis]; p[..., a1] = u; p[..., a2] = v
            base = sum(len(x) for x in vs)
            vs.append(p.reshape(-1, 3))
            idx = np.arange((n + 1) ** 2).reshape(n + 1, n + 1) + base
            q = np.stack([idx[:-1, :-1], idx[1:, :-1], idx[1:, 1:], idx[:-1, 1:]], -1).reshape(-1, 4)
            if (sgn > 0) != (axis == 1): q = q[:, ::-1]
            fs.append(np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]]))
    v = np.concatenate(vs); f = np.concatenate(fs)
    m = trimesh.Trimesh(nrm(v), f, process=True); m.merge_vertices(); return m

ELL = np.array([1.0, 1.06, 0.97])
EYE = nrm(np.array([[-0.37, 0.13, 0.92], [0.37, 0.13, 0.92]]))

def head_radius(d):
    """Radius along unit directions d (n×3)."""
    r = 1 / np.linalg.norm(d / ELL, axis=-1)
    x, y, z = d[:, 0], d[:, 1], d[:, 2]
    for e in EYE:  # sockets: a bowl with a crisp, slightly raised rim
        ang = np.arccos(np.clip(d @ e, -1, 1))
        r -= 0.085 * (1 - ss(0.16, 0.235, ang))
        r += 0.018 * np.exp(-((ang - 0.255) / 0.022) ** 2)
    front = ss(0.2, 0.7, z)
    r += 0.028 * front * np.exp(-((y - 0.36) / 0.06) ** 2) * (1 - ss(0.45, 0.75, np.abs(x)))   # brow
    nose = nrm(np.array([0, -0.06, 1.0]))
    r += 0.075 * np.exp(-(np.arccos(np.clip(d @ nose, -1, 1)) / 0.085) ** 2)                      # nose
    for s in (-1, 1):
        ch = nrm(np.array([0.5 * s, -0.24, 0.83])); r += 0.03 * np.exp(-(np.arccos(np.clip(d @ ch, -1, 1)) / 0.16) ** 2)  # cheeks
    smile = -0.36 + 0.55 * x ** 2                                                                   # carved smile
    r -= 0.026 * front * (1 - ss(0.008, 0.02, np.abs(y - smile))) * (1 - ss(0.3, 0.36, np.abs(x)))
    r -= 0.012 * (1 - ss(0.006, 0.015, np.abs(y - 0.6)))                                          # crown seam
    r -= 0.012 * (1 - ss(0.006, 0.015, np.abs(x))) * ss(0.0, 0.15, y) * ss(0.05, 0.3, -z)          # back seam
    r -= 0.03 * ss(0.4, 0.9, -y)                                                                   # flatter underside
    return r

def lathe(profile, seg, axis_dir, origin):
    """Revolve (radius, height) points around an axis; one row of vertices per point, the axis tip closed."""
    a = np.linspace(0, 2 * np.pi, seg, endpoint=False)
    ax = nrm(np.array(axis_dir, float)); t = nrm(np.cross(ax, [0, 1, 0] if abs(ax[1]) < 0.9 else [1, 0, 0])); b = np.cross(ax, t)
    V, F = [], []
    for (rad, hgt) in profile:
        V.append(origin + ax * hgt + rad * (np.cos(a)[:, None] * t + np.sin(a)[:, None] * b))
    V = np.concatenate(V); n = len(profile)
    for i in range(n - 1):
        for j in range(seg):
            a0 = i * seg + j; a1 = i * seg + (j + 1) % seg; b0 = a0 + seg; b1 = a1 + seg
            F += [[a0, b0, b1], [a0, b1, a1]]
    m = trimesh.Trimesh(V, np.array(F), process=True)
    c = m.triangles_center - origin; rad = c - np.outer(c @ ax, ax); rl = np.linalg.norm(rad, axis=1)
    side = rl > 0.8 * rl.max()
    if np.mean(np.einsum('ij,ij->i', m.face_normals[side], rad[side])) < 0: m.invert()
    return m

def uvsphere(c, rad, n=40):
    m = trimesh.creation.uv_sphere(radius=rad, count=[n, n]); m.apply_translation(c); return m

def part(m, crease):
    m.merge_vertices(); m.fix_normals()
    s = tg.smooth_shade(m, angle=np.radians(crease)) if crease else m
    return s

res = int(sys.argv[1]) if len(sys.argv) > 1 else 72
H = cube_sphere(res); d = nrm(H.vertices); H.vertices = d * head_radius(d)[:, None]

eyes = []
for e in EYE:
    rr = head_radius(e[None])[0] + 0.085
    eyes.append(uvsphere(e * (rr - 0.115), 0.125))
Eyes = trimesh.util.concatenate(eyes)

trim = []
for s in (-1, 1):  # ear pods: a beveled can with a dished cap
    o = np.array([s * 0.82, 0.02, -0.03])
    prof = [(0.25, 0.0), (0.262, 0.06), (0.262, 0.2), (0.25, 0.235), (0.222, 0.25), (0.17, 0.25), (0.155, 0.24), (0.145, 0.215), (0.06, 0.205), (0.0, 0.205)]
    trim.append(lathe(prof, 56, [s, 0, 0], o))
top = np.array([0, 1.0, -0.05])
knob = [(0.0, 0.0), (0.09, 0.0), (0.1, 0.03), (0.1, 0.06), (0.085, 0.075), (0.03, 0.085), (0.028, 0.2)]
trim.append(lathe(knob[::-1], 32, [0, 1, 0], top - [0, 0.04, 0]))
trim.append(uvsphere(top + [0, 0.22, 0], 0.055, 24))
Trim = trimesh.util.concatenate(trim)

parts = [('Head', part(H, 0)), ('Eyes', part(Eyes, 0)), ('Trim', part(Trim, 40))]
out = open(sys.argv[2] if len(sys.argv) > 2 else 'Mascot_Head.obj', 'w')
out.write('# Mascot Head: a stylized head for texture painting tests (generated, free to use)\nmtllib Mascot_Head.mtl\n')
vo = 1
for name, m in parts:
    vm, idx, uv = xatlas.parametrize(m.vertices.astype(np.float32), m.faces.astype(np.uint32))
    V = m.vertices[vm]; N = m.vertex_normals[vm]
    out.write(f'o {name}\nusemtl {name}\n')
    out.write(''.join(f'v {a:.5f} {b:.5f} {c:.5f}\n' for a, b, c in V))
    out.write(''.join(f'vt {a:.5f} {b:.5f}\n' for a, b in uv))
    out.write(''.join(f'vn {a:.4f} {b:.4f} {c:.4f}\n' for a, b, c in N))
    out.write(''.join(f'f {a+vo}/{a+vo}/{a+vo} {b+vo}/{b+vo}/{b+vo} {c+vo}/{c+vo}/{c+vo}\n' for a, b, c in idx))
    vo += len(V); print(name, len(V), 'verts', len(idx), 'tris')
out.close()
open((sys.argv[2] if len(sys.argv) > 2 else 'Mascot_Head.obj').replace('.obj', '.mtl'), 'w').write(
    ''.join(f'newmtl {n}\nKd {c}\n\n' for n, c in [('Head', '0.8 0.8 0.8'), ('Eyes', '0.95 0.95 0.95'), ('Trim', '0.4 0.4 0.45')]))
