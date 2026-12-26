"""
What build-soldier.py adds to the "Army Man": his kit (vest, pouches, backpack, belt, holster, knee pads),
made here and fitted to the shape of his clothes, and one sharper picture for all of it.
"""
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SIZE = 2048
# Where each part's picture is in the original (x, y, size; px of 2048) and where it goes here. The jacket
# and the trousers, most of what you see, get four times the pixels they had.
CELLS = {
    'jacket': ((0, 0, 512), (0, 0, 1024)), 'trousers': ((0, 512, 512), (1024, 0, 1024)),
    'boots': ((512, 0, 512), (0, 1024, 512)), 'mask': ((512, 512, 512), (512, 1024, 512)),
    'helmet': ((1536, 1024, 512), (1024, 1024, 512)), 'gloves': ((1536, 1536, 512), (1536, 1024, 512)),
    'skin': ((0, 1024, 1024), (0, 1536, 512)), 'hair': ((1024, 1024, 512), (512, 1536, 512)),
    'goggles': ((1024, 1536, 512), (1024, 1536, 512)), 'gear': (None, (1536, 1536, 512)),
}
# The gear's own picture: four squares of 256 px.
WEB, CLOTH, POUCH, HARD = [(1536 + 256 * (i % 2), 1536 + 256 * (i // 2)) for i in range(4)]


def remap(uv, tri):
    """The original's texture coordinates → where that picture is now."""
    out, done = uv.copy(), np.zeros(len(uv), bool)
    middle = uv[tri].mean(1) * 2048
    for src, dst in CELLS.values():
        if src is None:
            continue
        inside = ((middle >= src[:2]) & (middle < np.array(src[:2]) + src[2])).all(1)
        v = np.unique(tri[inside])
        assert not done[v].any(), 'a vertex is used by two pictures'
        done[v] = True
        out[v] = ((uv[v] * 2048 - src[:2]) * dst[2] / src[2] + dst[:2]) / SIZE
    assert done[np.unique(tri)].all()
    return out


# --- The picture -----------------------------------------------------------------------------------

def blur(a, s):
    """Gaussian blur of a float image (wraps round: near enough inside a cell)."""
    fy, fx = np.fft.fftfreq(a.shape[0])[:, None], np.fft.rfftfreq(a.shape[1])[None]
    k = np.exp(-2 * (np.pi * s) ** 2 * (fx ** 2 + fy ** 2))
    return np.fft.irfft2(np.fft.rfft2(a, axes=(0, 1)) * (k[..., None] if a.ndim == 3 else k), a.shape[:2], axes=(0, 1))


def heights(n):
    """How high the surface is, from its normal map (0..1 RGB, +Y up): the slopes added up (Poisson, by FFT)."""
    xy = n[..., :2] * 2 - 1
    xy = xy - xy.mean((0, 1))
    gx, gy = -xy[..., 0], xy[..., 1]  # rows go down
    fy, fx = np.fft.fftfreq(n.shape[0])[:, None], np.fft.rfftfreq(n.shape[1])[None]
    d = (2 * np.pi) ** 2 * (fx ** 2 + fy ** 2)
    d[0, 0] = 1
    h = np.fft.irfft2(-2j * np.pi * (fx * np.fft.rfft2(gx) + fy * np.fft.rfft2(gy)) / d, n.shape[:2])
    return h


def slopes(h, strength):
    """A normal map from heights."""
    gy, gx = np.gradient(h)
    n = np.stack([-gx * strength, gy * strength, np.ones_like(h)], -1)
    return n / np.linalg.norm(n, axis=-1, keepdims=True) * 0.5 + 0.5


def folds(n, scales, amount):
    """Darker down in the folds and seams, lighter on their ridges."""
    h, out = heights(n), 1.0
    for s in scales:
        d = h - blur(h, s)
        out = out + amount * np.clip(d / (d.std() + 1e-6), -2.5, 1.6) * (1.0 if s < 10 else 0.7)
    return np.clip(out, 0.35, 1.45)[..., None]


def weave(size, rng):
    """Cloth close up: threads, a ripstop grid, and a little unevenness. Heights."""
    y, x = np.mgrid[0:size, 0:size]
    threads = 0.5 * np.sin((x + y) * np.pi / 2) + 0.35 * rng.standard_normal((size, size))
    grid = np.maximum((x % 14 < 1.5), (y % 14 < 1.5)) * 1.1
    return threads * 0.5 + grid


def gear_picture():
    """Webbing, plain nylon, a pouch with its flap and buckle, and hard plastic: colour, heights, roughness."""
    rng = np.random.default_rng(3)
    k = 4  # drawn larger, then shrunk
    h = Image.new('L', (512 * k, 512 * k), 90)
    d = ImageDraw.Draw(h)
    c = Image.new('RGB', (512 * k, 512 * k), (92, 86, 62))
    e = ImageDraw.Draw(c)

    def box(at, x0, y0, x1, y1, height, colour, r=4):
        q = [(at[0] - 1536 + x0) * k, (at[1] - 1536 + y0) * k, (at[0] - 1536 + x1) * k - 1, (at[1] - 1536 + y1) * k - 1]
        d.rounded_rectangle(q, r * k, height)
        e.rounded_rectangle(q, r * k, colour)

    def stitches(at, x0, y0, x1, y1):
        ox, oy = at[0] - 1536, at[1] - 1536
        steps = int(max(abs(x1 - x0), abs(y1 - y0)) / 5)
        for i in range(steps):
            a, b = i / steps, (i + 0.6) / steps
            q = [((ox + x0 + (x1 - x0) * t) * k, (oy + y0 + (y1 - y0) * t) * k) for t in (a, b)]
            d.line(q, 60, k)
            e.line(q, (128, 120, 92), k)

    box(WEB, 0, 0, 256, 256, 80, (84, 82, 58), 0)
    for row in range(6):  # rows of webbing, sewn down every so often
        y = 8 + row * 42
        box(WEB, 0, y, 256, y + 25, 165, (104, 98, 70), 1)
        for x in range(12, 256, 47):
            box(WEB, x, y - 1, x + 5, y + 26, 100, (80, 76, 54), 1)
        stitches(WEB, 0, y + 3, 256, y + 3)
        stitches(WEB, 0, y + 22, 256, y + 22)
    box(CLOTH, 0, 0, 256, 256, 110, (88, 86, 60), 0)
    for a in ((10, 10, 246, 10), (10, 246, 246, 246), (10, 10, 10, 246), (246, 10, 246, 246), (10, 16, 246, 16)):
        stitches(CLOTH, *a)
    box(POUCH, 0, 0, 256, 256, 90, (98, 90, 63), 0)
    box(POUCH, 6, 4, 250, 112, 165, (108, 100, 71), 14)  # the flap
    stitches(POUCH, 16, 102, 240, 102)
    stitches(POUCH, 14, 12, 14, 100)
    stitches(POUCH, 242, 12, 242, 100)
    box(POUCH, 108, 0, 148, 256, 195, (78, 73, 52), 2)  # its strap and buckle
    stitches(POUCH, 112, 0, 112, 256)
    stitches(POUCH, 144, 0, 144, 256)
    box(POUCH, 98, 120, 158, 160, 235, (34, 34, 32), 7)
    box(POUCH, 112, 130, 144, 150, 150, (22, 22, 21), 3)
    box(HARD, 0, 0, 256, 256, 120, (46, 47, 42), 0)
    box(HARD, 20, 16, 236, 240, 190, (56, 57, 50), 40)
    for y in (70, 110, 150, 190):
        box(HARD, 52, y, 204, y + 14, 120, (36, 37, 33), 6)

    h = np.asarray(h.resize((512, 512), Image.LANCZOS)).astype(float) / 255
    c = np.asarray(c.resize((512, 512), Image.LANCZOS)).astype(float) / 255
    hard = np.zeros((512, 512))
    hard[256:, 256:] = 1
    buckle = (c.max(-1) < 0.19) * 1.0
    cloth = 1 - np.maximum(hard, buckle)
    h = blur(h, 0.7) + cloth * weave(512, rng) * 0.018
    grime = blur(rng.standard_normal((512, 512)), 22)
    grime = grime / grime.std()
    h2 = h - blur(h, 6)
    c = c * np.clip(1 + 0.09 * grime + 2.2 * h2, 0.45, 1.6)[..., None]
    c = c * (1 + (rng.standard_normal((512, 512, 1)) * 0.035) * cloth[..., None])
    # Dust in the low parts, wear on the edges.
    c = c + np.clip(h2, 0, 0.1)[..., None] * np.array([0.9, 0.85, 0.7]) * 0.5
    return np.clip(c, 0, 1), slopes(h, 5.5), 0.9 - 0.4 * hard - 0.45 * buckle


def pictures(colour, rough, normal):
    """The three source pictures (2048 px) → colour, normal and occlusion/roughness/metal, rearranged and sharpened."""
    rng = np.random.default_rng(7)
    C, N, R = np.zeros((SIZE, SIZE, 3)), np.tile([0.5, 0.5, 1.0], (SIZE, SIZE, 1)), np.full((SIZE, SIZE), 0.85)

    def cut(img, src, size):
        x, y, s = src
        return np.asarray(img.crop((x, y, x + s, y + s)).resize((size, size), Image.LANCZOS)).astype(float) / 255

    for name, (src, (x, y, size)) in CELLS.items():
        at = np.s_[y:y + size, x:x + size]
        if name == 'gear':
            C[at], N[at], R[at] = gear_picture()
            continue
        c, n, r = cut(colour, src, size), cut(normal, src, size), cut(rough, src, size)[..., 1]
        if name in ('jacket', 'trousers'):
            # The camouflage was drawn small: crisp edges to its patches again.
            c = c + 1.6 * (c - blur(c, 3.5))
            w = weave(size, rng)
            n = n + (slopes(w, 0.16) - [0.5, 0.5, 1]) * [1, 1, 0]
            n[..., :2] = (n[..., :2] - 0.5) * 1.25 + 0.5
            dirt = blur(rng.standard_normal((size, size)), 40)
            c = c * folds(n, (5, 18), 0.13) * (1 + 0.05 * (dirt / dirt.std()) + 0.045 * (w - w.mean()))[..., None]
            c = np.clip(c, 0, 1) ** 0.86 * 1.12  # it's a very dark print
            r = np.full_like(r, 0.92)
        elif name != 'skin':
            c = c * folds(n, (3, 9), 0.09)
        if name == 'boots':
            c, r = c * [0.66, 0.54, 0.40], r * 0.85
        if name == 'helmet':
            c, r = c * [0.66, 0.64, 0.52], np.clip(r, 0.5, 0.75)
        if name == 'gloves':
            c = c * [0.52, 0.47, 0.38]
        if name == 'mask':
            c = c * [0.85, 0.82, 0.72]
        if name == 'goggles':  # the lens was bright yellow: smoked, and it shines
            lens = np.clip((c[..., :2].min(-1) - c[..., 2] - 0.12) * 8, 0, 1)
            c = c * (1 - lens[..., None]) * 0.7 + lens[..., None] * np.array([0.055, 0.045, 0.03])
            r = r * (1 - lens) + 0.12 * lens
        C[at], N[at], R[at] = c, n, r
    N[..., :2] = np.clip(N[..., :2], 0, 1)
    to = lambda a: Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype('uint8'), 'RGB')
    return to(C), to(N), to(np.stack([np.ones_like(R), R, np.zeros_like(R)], -1)).resize((1024, 1024), Image.LANCZOS)


# --- Shapes ----------------------------------------------------------------------------------------

def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


class Shape:
    """Vertices, triangles and which joints they follow. `skin(p)` gives {joint: weight}."""

    def __init__(self):
        self.p, self.uv, self.t, self.w, self.n = [], [], [], [], 0

    def add(self, p, uv, t, skin):
        self.p.append(p); self.uv.append(uv); self.t.append(np.asarray(t) + self.n); self.w.append(skin(p))
        self.n += len(p)

    def grid(self, P, cell, skin, times=(1, 1), whole=False):
        """A sheet of points [rows, columns, 3]; the picture is mirrored back and forth `times` across it. Faces out: columns → rows turn left."""
        r, c = P.shape[:2]
        wave = lambda x: 1 - abs((x % 2) - 1)
        v, u = np.meshgrid(wave(np.linspace(0, times[1], r)), wave(np.linspace(0, times[0], c)), indexing='ij')
        uv = (np.stack([u, v], -1) * 248 + 4 + cell) / SIZE
        i = np.arange(r * c).reshape(r, c)
        a, b, d, e = i[:-1, :-1].ravel(), i[:-1, 1:].ravel(), i[1:, :-1].ravel(), i[1:, 1:].ravel()
        self.add(P.reshape(-1, 3), uv.reshape(-1, 2), np.vstack([np.c_[a, d, b], np.c_[b, d, e]]), skin)

    def box(self, middle, size, skin, cells, turn=np.eye(3), round_=0.02, n=5, taper=0.0):
        """A box with rounded edges. `cells`: the pictures of its front, and of the other sides. `taper`: narrower at the top."""
        half = np.array(size) / 2
        g = np.concatenate([[-1], np.linspace(-1, 1, n) * (1 - 0.0), [1]])
        g = np.unique(g)
        for axis in range(3):
            for s in (-1, 1):
                a, b = np.meshgrid(g, g, indexing='ij')
                q = np.zeros(a.shape + (3,))
                q[..., axis] = s
                # Seen from outside: `across` to the right, `up` upwards.
                across, up = {0: (2, 1), 1: (0, 2), 2: (0, 1)}[axis]
                flip = s if axis != 0 else -s
                if axis == 1:
                    flip = -s
                q[..., across], q[..., up] = b * flip * (1 if axis != 1 else -1), -a
                p = q * half
                r = min(round_, half.min() * 0.95)
                core = np.clip(p, -(half - r), half - r)
                d = p - core
                # Points on the flat part keep to the face; the ones round the edge go on the rounding.
                length = np.linalg.norm(d, axis=-1, keepdims=True)
                p = core + d / np.maximum(length, 1e-9) * r
                p[..., 0] *= 1 - taper * (p[..., 1] / half[1] * 0.5 + 0.5)
                self.grid((p @ turn.T + middle), cells[0] if axis == 2 and s == 1 else cells[1], skin)


def ring_shape(pts, centre, ys, columns, lo=None):
    """How far out the clothes come round an upright axis: [height, angle] (angle 0 = front, on to his left)."""
    x, y, z = pts[:, 0] - centre[0], pts[:, 1], pts[:, 2] - centre[1]
    ang, r = np.arctan2(x, z), np.hypot(x, z)
    out = np.zeros((len(ys), columns))
    for i, h in enumerate(ys):
        near = abs(y - h) < 0.014
        for j in range(columns):
            a = j / columns * 2 * np.pi
            k = near & (abs(np.angle(np.exp(1j * (ang - a)))) < 1.3 * np.pi / columns)
            out[i, j] = np.percentile(r[k], 90) if k.any() else np.nan
    for j in range(columns):  # nothing there: as above and below it
        bad = np.isnan(out[:, j])
        if bad.any():
            out[bad, j] = np.interp(ys[bad], ys[~bad], out[~bad, j]) if (~bad).any() else np.nanmean(out)
    # Kit is stiffer than cloth: it doesn't follow every fold.
    for _ in range(3):
        out = np.maximum(out, 0.5 * out + 0.25 * (np.roll(out, 1, 1) + np.roll(out, -1, 1)))
        up, down = np.vstack([out[:1], out[:-1]]), np.vstack([out[1:], out[-1:]])
        out = 0.5 * out + 0.25 * (up + down)
        out = 0.6 * out + 0.2 * (np.roll(out, 1, 1) + np.roll(out, -1, 1))
    return out


class Round:
    """The surface round an axis, to fit things to."""

    def __init__(self, pts, centre, lo, hi, columns=48):
        self.c, self.ys, self.n = centre, np.arange(lo, hi, 0.02), columns
        self.r = ring_shape(pts, centre, self.ys, columns)

    def at(self, a, y, off=0.0):
        """Points at angles `a` and heights `y`, `off` outside the clothes."""
        a, y = np.broadcast_arrays(np.asarray(a, float), np.asarray(y, float))
        u, v = (a / (2 * np.pi) * self.n) % self.n, np.clip((y - self.ys[0]) / 0.02, 0, len(self.ys) - 1.001)
        i, j = np.floor(u).astype(int), np.floor(v).astype(int)
        fu, fv, k = u - i, v - j, (i + 1) % self.n
        i = i % self.n
        r = (self.r[j, i] * (1 - fu) + self.r[j, k] * fu) * (1 - fv) + (self.r[j + 1, i] * (1 - fu) + self.r[j + 1, k] * fu) * fv + off
        return np.stack([self.c[0] + np.sin(a) * r, y, self.c[1] + np.cos(a) * r], -1)

    def band(self, shape, lo, hi, thick, cell, skin, times, top=None, columns=None):
        """All the way round, between two heights (`top(angle)` instead of `hi`), with rolled edges."""
        a = np.linspace(0, 2 * np.pi, (columns or self.n) + 1)
        rows = [(0, 0.001), (0, thick * 0.8), (0.03, thick), *[(t, thick) for t in np.linspace(0.1, 0.9, 7)], (0.97, thick), (1, thick * 0.8), (1, 0.001)]
        up = top(a) if top else np.full_like(a, hi)
        P = np.stack([self.at(a, up + (lo - up) * t, o) for t, o in rows])
        shape.grid(P, cell, skin, times)

    def pad(self, shape, angle, y, wide, high, deep, cell, skin, base=0.0, n=9, times=(1, 1), sharp=6):
        """A pouch or a plate lying on the clothes: `wide` × `high`, standing out `deep` beyond `base`."""
        t = np.sign(np.linspace(-1, 1, n)) * abs(np.linspace(-1, 1, n)) ** 0.6
        r = np.linalg.norm(self.at(angle, y) - [self.c[0], y, self.c[1]])
        v, u = np.meshgrid(-t, t, indexing='ij')
        out = (1 - abs(u) ** sharp) ** 0.5 * (1 - abs(v) ** sharp) ** 0.5
        shape.grid(self.at(angle + u * wide / 2 / r, y + v * high / 2, base + deep * out), cell, skin, times)


def over_shoulder(shape, pts, x, wide, thick, cell, front, back, skin, lift=0.0):
    """A strap from the chest over the shoulder and down the back."""
    y0, z0 = 1.34, -0.035
    k = abs(pts[:, 0] - x) < wide * 0.7
    ang, r = np.arctan2(pts[k, 1] - y0, pts[k, 2] - z0), np.hypot(pts[k, 1] - y0, pts[k, 2] - z0)
    a = np.linspace(front, back, 22)
    out = np.array([np.percentile(r[abs(ang - np.angle(np.exp(1j * t))) < 0.16], 92) if (abs(ang - np.angle(np.exp(1j * t))) < 0.16).any() else np.nan for t in a])
    bad = np.isnan(out)
    out[bad] = np.interp(a[bad], a[~bad], out[~bad])
    for _ in range(4):
        out = np.maximum(out, np.convolve(np.pad(out, 1, 'edge'), [0.25, 0.5, 0.25], 'valid'))
        out[1:-1] = 0.5 * out[1:-1] + 0.25 * (out[:-2] + out[2:])
    across = [(-0.5, 0), (-0.5, 0.8), (-0.4, 1), (0, 1.05), (0.4, 1), (0.5, 0.8), (0.5, 0)]
    P = np.stack([np.stack([np.full_like(a, x + s * wide), y0 + np.sin(a) * (out + lift + thick * h), z0 + np.cos(a) * (out + lift + thick * h)], -1) for s, h in across], 1)
    shape.grid(P, cell, skin, (1, 5))


def trunk(p):
    """Joints for things on the body: as the jacket under them."""
    y = p[:, 1]
    spine, chest = step(1.0, 1.12, y), step(1.15, 1.31, y)
    return {'hips': 1 - spine, 'spine': spine * (1 - chest), 'chest': chest}


def on(name):
    return lambda p: {name: np.ones(len(p))}


def leg(side):
    def skin(p):
        thigh = 1 - step(0.80, 0.97, p[:, 1])
        knee = 1 - step(0.42, 0.58, p[:, 1])
        return {'hips': 1 - thigh, 'thigh' + side: thigh * (1 - knee), 'shin' + side: thigh * knee}
    return skin


def turned(x=0.0, y=0.0, z=0.0):
    cx, sx, cy, sy, cz, sz = np.cos(x), np.sin(x), np.cos(y), np.sin(y), np.cos(z), np.sin(z)
    return np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]) @ np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]]) @ np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])


def samples(p, tri, per=40):
    w = np.random.default_rng(1).dirichlet([1, 1, 1], per)
    return np.vstack([(p[tri] * k[None, :, None]).sum(1) for k in w])


def kit(jacket, trousers):
    """The gear he always wears, and the backpack (its own mesh: it comes off in a car). Both take surface samples of the clothes."""
    body = jacket[(abs(jacket[:, 0]) < 0.215) & ~((jacket[:, 1] > 1.30) & (abs(jacket[:, 0]) > 0.185))]
    torso = Round(body, (0, -0.03), 0.92, 1.46)
    worn, pack = Shape(), Shape()
    deg = np.pi / 180

    # Vest: high in front and behind, cut away under the arms.
    top = lambda a: 1.285 + 0.125 * step(0.62, 0.86, abs(np.cos(a)))
    torso.band(worn, 1.06, 1.42, 0.017, WEB, trunk, (12, 2), top, 72)
    torso.pad(worn, 0, 1.27, 0.25, 0.27, 0.016, WEB, trunk, 0.016, 13, (2, 2), 10)
    for x in (0.105, -0.105):
        over_shoulder(worn, jacket, x, 0.058, 0.013, CLOTH, 0.15, np.pi - 0.15, on('chest'), 0.002)
    # Three magazine pouches, a radio, a first-aid pouch, and an admin pouch on the chest.
    for a in (-33, 0, 33):
        torso.pad(worn, a * deg, 1.145, 0.082, 0.150, 0.042, POUCH, trunk, 0.024)
    torso.pad(worn, 0.0, 1.325, 0.150, 0.085, 0.018, POUCH, trunk, 0.030)
    torso.pad(worn, 78 * deg, 1.16, 0.095, 0.150, 0.050, POUCH, trunk, 0.014)
    torso.pad(worn, -78 * deg, 1.16, 0.105, 0.130, 0.055, POUCH, trunk, 0.014)
    radio = torso.at(41 * deg, 1.33, 0.040)
    worn.box(radio, (0.052, 0.115, 0.034), on('chest'), (HARD, HARD), turned(y=41 * deg), 0.008)
    worn.box(radio + [0.012, 0.13, -0.004], (0.010, 0.17, 0.010), on('chest'), (HARD, HARD), turned(z=-0.06), 0.005, 3)

    # Belt over the jacket's hem, with its buckle and pouches.
    torso.band(worn, 0.965, 1.012, 0.012, CLOTH, on('hips'), (16, 1), columns=60)
    torso.pad(worn, 0, 0.988, 0.070, 0.056, 0.012, HARD, on('hips'), 0.012, 7)
    for a, w, h, d in ((62, 0.10, 0.12, 0.052), (105, 0.09, 0.13, 0.05), (-120, 0.10, 0.11, 0.05), (180, 0.16, 0.12, 0.06)):
        torso.pad(worn, a * deg, 0.968, w, h, d, POUCH, on('hips'), 0.010)

    # Legs: knee pads with their straps, and the holster on the right thigh.
    for side, s in (('L', 1), ('R', -1)):
        k = trousers[(trousers[:, 0] * s > 0.0) & (trousers[:, 1] < 0.86)]
        limb = Round(k, (0.105 * s, -0.01), 0.36, 0.84, 32)
        for y in (0.455, 0.555):
            limb.band(worn, y, y + 0.026, 0.007, CLOTH, leg(side), (8, 1), columns=32)
        limb.pad(worn, 4 * deg * s, 0.515, 0.150, 0.190, 0.030, HARD, leg(side), 0.006, 11, sharp=4)
        if side == 'R':
            for y in (0.665, 0.765):
                limb.band(worn, y, y + 0.032, 0.007, CLOTH, leg(side), (8, 1), columns=32)
            a = -88 * deg
            limb.pad(worn, a, 0.725, 0.120, 0.190, 0.014, CLOTH, on('thighR'), 0.006)
            at = limb.at(a, 0.715, 0.034)
            worn.box(at, (0.070, 0.180, 0.036), on('thighR'), (HARD, HARD), turned(y=a), 0.012, taper=-0.25)
            worn.box(at + limb.at(a, 0.8, 0) - limb.at(a, 0.8, 0) + [0, 0.115, 0.028], (0.026, 0.085, 0.030), on('thighR'), (HARD, HARD), turned(y=a, x=0) @ turned(z=-0.28), 0.010, 4)
        else:
            limb.pad(worn, 85 * deg, 0.735, 0.130, 0.150, 0.042, POUCH, on('thighL'), 0.004)

    # The pack: main bag, lid, front and side pockets, bedroll on top, and its straps.
    back = torso.at(180 * deg, 1.25, 0.0)[2]
    lean = turned(x=-0.05)
    b = on('chest')
    r = turned(y=np.pi)
    z = back - 0.118
    pack.box([0, 1.245, z], (0.315, 0.420, 0.175), b, (WEB, CLOTH), r @ lean, 0.045, 9, 0.10)
    pack.box([0, 1.445, z - 0.004], (0.300, 0.075, 0.195), b, (CLOTH, CLOTH), r @ lean, 0.035, 7)
    pack.box([0, 1.180, z - 0.115], (0.235, 0.215, 0.080), b, (POUCH, CLOTH), r @ lean, 0.028, 7)
    pack.box([0, 1.365, z - 0.105], (0.200, 0.095, 0.055), b, (POUCH, CLOTH), r @ lean, 0.020, 6)
    for s in (1, -1):
        pack.box([0.180 * s, 1.170, z + 0.005], (0.110, 0.225, 0.075), b, (POUCH, CLOTH), turned(y=s * np.pi / 2), 0.028, 6)
        pack.box([0.095 * s, 1.300, z - 0.092], (0.024, 0.330, 0.016), b, (CLOTH, CLOTH), r @ lean, 0.006, 4)
        pack.box([0.088 * s, 1.018, z - 0.030], (0.028, 0.070, 0.150), b, (CLOTH, CLOTH), r, 0.010, 4)
        over_shoulder(pack, jacket, 0.128 * s, 0.050, 0.014, WEB, -0.55, np.pi - 0.35, on('chest'), 0.014)
    # Bedroll: a roll across the bottom.
    a, x = np.linspace(0, 2 * np.pi, 21), np.array([-0.205, -0.205, -0.200, -0.12, -0.115, -0.10, -0.095, 0, 0.095, 0.10, 0.115, 0.12, 0.200, 0.205, 0.205])
    q = np.array([0.0, 0.040, 0.056, 0.060, 0.053, 0.053, 0.060, 0.061, 0.060, 0.053, 0.053, 0.060, 0.056, 0.040, 0.0])
    P = np.stack([np.stack([np.full_like(a, i), 0.992 + np.cos(a) * k, z - 0.028 + np.sin(a) * k], -1) for i, k in zip(x, q)])
    pack.grid(P, CLOTH, b, (3, 3))
    return worn, pack


def normals(p, tri):
    """Smooth normals, sharp where a sheet ends; the same for vertices in the same place on a rounded box."""
    f = np.cross(p[tri[:, 1]] - p[tri[:, 0]], p[tri[:, 2]] - p[tri[:, 0]])
    _, same = np.unique(np.round(p, 4), axis=0, return_inverse=True)
    n = np.zeros((same.max() + 1, 3))
    for k in range(3):
        np.add.at(n, same.ravel()[tri[:, k]], f)
    n = n[same.ravel()]
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def shade(p, n, tri, rays=140, cell=0.012):
    """How much of the sky each vertex sees (0..1): what's nearest in each of many directions, on a grid."""
    pts = np.vstack([samples(p, tri, 14), p])
    rng = np.random.default_rng(5)
    i = np.arange(rays) + 0.5
    phi, z = np.pi * (1 + 5 ** 0.5) * i, 1 - 2 * i / rays
    dirs = np.stack([np.cos(phi) * np.sqrt(1 - z * z), z, np.sin(phi) * np.sqrt(1 - z * z)], 1)
    seen, total = np.zeros(len(p)), np.zeros(len(p))
    start = p + n * 0.012
    for d in dirs:
        u = np.cross(d, [0, 1, 0] if abs(d[1]) < 0.9 else [1, 0, 0])
        u /= np.linalg.norm(u)
        v = np.cross(d, u)
        off = rng.random(2) * cell
        key = lambda q: (np.floor((q @ u + 1.5 + off[0]) / cell).astype(int), np.floor((q @ v + 2.5 + off[1]) / cell).astype(int))
        far = np.full((int(4 / cell), int(6 / cell)), -9.0)
        np.maximum.at(far, key(pts), pts @ d)
        w = np.maximum(0, n @ d) * (1.0 if d[1] > -0.2 else 0.5)
        seen += w * (far[key(start)] < start @ d + 0.02)
        total += w
    return seen / np.maximum(total, 1e-6)
