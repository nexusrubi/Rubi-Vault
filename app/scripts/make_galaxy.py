"""Renders the graph's galaxy and black hole from individual particles (needs numpy + pillow).

The app spins these layers on the GPU, so the particle count costs nothing at runtime.
    python3 scripts/make_galaxy.py
"""
import os
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(__file__), '..', 'assets', 'galaxy')
rng = np.random.default_rng(7)
TOTAL = 0


def hexes(*cs):
    return np.array([[int(c[i:i + 2], 16) / 255 for i in (1, 3, 5)] for c in cs])


def splat(size, x, y, col, amp, sigma, chunk=4000):
    """Adds soft round particles (unit coords, -1..1) to a float RGB canvas."""
    global TOTAL
    TOTAL += len(x)
    img = np.zeros((size * size, 3))
    px, py = (x + 1) * size / 2, (y + 1) * size / 2
    for lo, hi in ((0, .8), (.8, 1.6), (1.6, 3.2), (3.2, 99)):
        m = (sigma >= lo) & (sigma < hi)
        if not m.any():
            continue
        k = int(np.ceil(min(sigma[m].max(), 30) * 3))
        oy, ox = np.mgrid[-k:k + 1, -k:k + 1]
        ox, oy = ox.ravel(), oy.ravel()
        idx = np.flatnonzero(m)
        for s in range(0, len(idx), chunk):
            j = idx[s:s + chunk]
            ix, iy = np.floor(px[j]).astype(int), np.floor(py[j]).astype(int)
            X, Y = ix[:, None] + ox, iy[:, None] + oy
            g = np.exp(-((X + .5 - px[j][:, None]) ** 2 + (Y + .5 - py[j][:, None]) ** 2) / (2 * sigma[j][:, None] ** 2)) * amp[j][:, None]
            ok = (X >= 0) & (X < size) & (Y >= 0) & (Y < size) & (g > 1e-4)
            f = (Y * size + X)[ok]
            who = np.broadcast_to(np.arange(len(j))[:, None], X.shape)[ok]
            for c in range(3):
                img[:, c] += np.bincount(f, g[ok] * col[j][who, c], size * size)
    return img.reshape(size, size, 3)


def save(name, light, exposure=1.0):
    """Tone-maps light to a transparent PNG: brightness becomes alpha."""
    v = 1 - np.exp(-light * exposure)
    a = v.max(axis=2)
    rgb = np.where(a[..., None] > 0, v / np.maximum(a[..., None], 1e-6), 0)
    out = np.dstack([rgb, a])
    im = Image.fromarray((out * 255 + .5).clip(0, 255).astype(np.uint8), 'RGBA')
    im.save(os.path.join(OUT, name), optimize=True)


# ---------------------------------------------------------------- Milky Way
S = 1400
PITCH = 3.1


def arm_angle(arm, r):
    return arm * np.pi / 2 + PITCH * np.log(r / .08)


def arms(n, width, lo=.13, hi=.97, power=.8):
    r = lo + (hi - lo) * rng.random(n) ** power
    arm = rng.integers(0, 4, n)
    a = arm_angle(arm, r) + rng.normal(0, 1, n) * width * (.7 + .5 * r) * np.where(arm % 2, 1.25, 1)
    r = r + rng.normal(0, .012, n)
    return r, a


def dust(r, a):
    """How much light the dark lanes on the inner edge of each arm let through."""
    d = np.zeros_like(r)
    for k in range(4):
        off = a - arm_angle(k, np.maximum(r, .05)) + .30 + .07 * np.sin(r * 38 + k) + .05 * np.sin(r * 91 + 2 * k)
        off = (off + np.pi) % (2 * np.pi) - np.pi
        d = np.maximum(d, np.exp(-(off / .13) ** 2))
    return 1 - .82 * d * np.clip((r - .12) / .1, 0, 1)


def layer(r, a, col, amp, sigma, edges):
    amp = amp * dust(r, a) * np.clip((1.0 - r) / .12, 0, 1)
    for i, (lo, hi) in enumerate(edges):
        w = np.clip((r - lo) / .05, 0, 1) * np.clip((hi - r) / .05, 0, 1) if lo else np.clip((hi - r) / .05, 0, 1)
        m = w > 0
        acc[i] += splat(S, np.cos(a[m]) * r[m], np.sin(a[m]) * r[m], col[m], amp[m] * w[m], sigma[m])


EDGES = [(0, 1.05)]
acc = [np.zeros((S, S, 3)) for _ in EDGES]
WARM = hexes('#fff1d6', '#ffdcae', '#ffc88a', '#ffb070')
COOL = hexes('#ffffff', '#dfe8ff', '#b9ccff', '#93b0ff', '#f3f0ff')
PINK = hexes('#ff7fb0', '#ff9cc4', '#ff6a94')


def pick(p, n):
    return p[rng.integers(0, len(p), n)]


def mix(r, n):
    t = np.clip((r - .12) / .3, 0, 1)[:, None]
    return pick(WARM, n) * (1 - t) + pick(COOL, n) * t


n = 60000   # unresolved glow
r, a = arms(n, .30); layer(r, a, mix(r, n), .018 * (1.15 - r), 3 + rng.random(n) * 3, EDGES)
n = 130000  # fine stars in the arms
r, a = arms(n, .17); layer(r, a, mix(r, n), .10 + .30 * rng.random(n) ** 3, .45 + .35 * rng.random(n), EDGES)
n = 40000   # stars between the arms
r = .1 + .88 * rng.random(n) ** .75; a = rng.random(n) * 2 * np.pi
layer(r, a, mix(r, n), .05 + .22 * rng.random(n) ** 3, .45 + .25 * rng.random(n), EDGES)
n = 1500    # bright young stars
r, a = arms(n, .12, .2); layer(r, a, pick(COOL, n), .8 + 1.8 * rng.random(n), .8 + .7 * rng.random(n), EDGES)
c = 130     # pink star-forming clouds
cr, ca = arms(c, .07, .24, .92); k = rng.integers(0, c, 9000); spread = (.004 + .012 * rng.random(c))[k]
x = np.cos(ca[k]) * cr[k] + rng.normal(0, 1, 9000) * spread; y = np.sin(ca[k]) * cr[k] + rng.normal(0, 1, 9000) * spread
layer(np.hypot(x, y), np.arctan2(y, x), pick(PINK, 9000), .05 + .12 * rng.random(9000), .8 + 1.5 * rng.random(9000), EDGES)
n = 45000   # central bulge
r = np.abs(rng.normal(0, .10, n)); a = rng.random(n) * 2 * np.pi
layer(r, a, pick(WARM, n), .015 + .07 * rng.random(n) ** 2, .6 + 1.2 * rng.random(n), EDGES)
save('milkyway.png', acc[0], 1.25)

# ---------------------------------------------------------------- Black hole
# Units: the picture spans -6..6 shadow radii.
B, SPAN = 1100, 6.0
HOT = hexes('#ffffff', '#fff3dc', '#ffdca8', '#ffb868', '#ff8f3c', '#e8601c', '#a8380c')


def heat(r, lo=1.25, hi=5.2):
    t = np.clip((r - lo) / (hi - lo), 0, 1) ** .7 * (len(HOT) - 1)
    i = np.minimum(t.astype(int), len(HOT) - 2); f = (t - i)[:, None]
    return HOT[i] * (1 - f) + HOT[i + 1] * f


# accretion disk, seen from above; the app tilts and spins it
n = 170000
r = 1.45 + 4.3 * rng.random(n) ** 1.9
a = rng.random(n) * 2 * np.pi
swirl = a - 5.5 * np.log(r)
band = .5 + .22 * np.sin(r * 19) + .16 * np.sin(r * 47 + 1) + .22 * np.sin(2 * swirl) + .14 * np.sin(5 * swirl + r * 6)
amp = np.clip(band, .06, 1.3) * np.clip((r - 1.45) / .12, 0, 1) * np.clip((5.75 - r) / 2.2, 0, 1) ** 1.4 * (.06 + .34 * rng.random(n) ** 3) * (2.6 / r) ** 1.1
disk = splat(B, r * np.cos(a) / SPAN, r * np.sin(a) / SPAN, heat(r), amp, .5 + .6 * rng.random(n))
n = 2200    # bright knots drawn out along their orbit
r0 = 1.6 + 3.4 * rng.random(n) ** 1.4; a0 = rng.random(n) * 2 * np.pi
t = np.tile(np.linspace(0, 1, 16), n); r = np.repeat(r0, 16) * (1 + .02 * t); a = np.repeat(a0, 16) + t * np.repeat(.10 + .18 * rng.random(n), 16)
disk += splat(B, r * np.cos(a) / SPAN, r * np.sin(a) / SPAN, heat(r), .30 * (1 - t) ** 2 * np.clip((5.2 - r) / 2, 0, 1), np.full(len(t), .75))
save('disk.png', disk, 3.2)

# extra light on the side of the disk turning towards us (Doppler beaming): does not spin
n = 50000
r = 1.45 + 3.6 * rng.random(n) ** 1.7; a = np.pi + rng.normal(0, .75, n)
beamed = splat(B, r * np.cos(a) / SPAN, r * np.sin(a) / SPAN, heat(r * .85), .16 * rng.random(n) ** 2 * np.clip((5 - r) / 2.4, 0, 1), .6 + 1.2 * rng.random(n))
save('beam.png', beamed, 2.2)

# light bent over and under the shadow, plus the photon ring: does not spin
n = 80000
a = rng.random(n) * 2 * np.pi
top = np.clip(-np.sin(a), 0, 1); low = np.clip(np.sin(a), 0, 1)
thick = .16 + .62 * top ** 1.3 + .22 * low
u = rng.random(n) ** 1.8
r = 1.12 + u * thick
streak = .55 + .3 * np.sin(u * 26) + .15 * np.sin(u * 61 + 2)
beam = 1 - .55 * np.cos(a)            # brighter on the side turning towards us
amp = streak * (1 - u) ** .8 * beam * (.35 + .75 * top + .3 * low) * (.10 + .28 * rng.random(n) ** 2)
lens = splat(B, r * np.cos(a) / SPAN, r * np.sin(a) / SPAN, heat(1.25 + u * 2.6), amp, .5 + .6 * rng.random(n))
n = 26000
a = rng.random(n) * 2 * np.pi; r = 1.045 + rng.normal(0, .010, n)
lens += splat(B, r * np.cos(a) / SPAN, r * np.sin(a) / SPAN, np.tile(HOT[1], (n, 1)), (.20 + .22 * rng.random(n)) * (1 - .45 * np.cos(a)), np.full(n, .6))
n = 24000   # scattered glow
r = 1.1 + rng.exponential(1.0, n); a = rng.random(n) * 2 * np.pi
lens += splat(B, r * np.cos(a) / SPAN, r * np.sin(a) / SPAN, heat(1.8 + r * .6), .010 * np.clip((5.6 - r) / 3, 0, 1), 4 + 5 * rng.random(n))
save('lens.png', lens, 1.5)

# ---------------------------------------------------------------- Background stars
W, H = 900, 1800
n = 5200
big = np.zeros((H, H, 3))
x = rng.random(n) * 2 - 1; y = rng.random(n) * 2 - 1
big = splat(H, x, y, pick(np.vstack([COOL, WARM[:2]]), n), .10 + 1.3 * rng.random(n) ** 9, .45 + .55 * rng.random(n) ** 5)
save('stars.png', big[:, (H - W) // 2:(H + W) // 2], 1.3)
print(f'{TOTAL:,} particles')
