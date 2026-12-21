"""Renders the graph's galaxy and starfield from individual particles (needs numpy + pillow).

The galaxy is drawn in five stages, from a loose cloud to a finished spiral. The app shows the stage
that fits the number of notes. Arm shape (PITCH) must match armAngle in src/look.ts.
    python3 scripts/make_galaxy.py
"""
import os
import subprocess
import sys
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
S = 1100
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


WARM = hexes('#fff1d6', '#ffdcae', '#ffc88a', '#ffb070')
COOL = hexes('#ffffff', '#dfe8ff', '#b9ccff', '#93b0ff', '#f3f0ff')
PINK = hexes('#ff7fb0', '#ff9cc4', '#ff6a94')
GAS = hexes('#5b74c9', '#7a68c4', '#b0628f', '#8a7a9e')


def pick(p, n):
    return p[rng.integers(0, len(p), n)]


def mix(r, n):
    t = np.clip((r - .12) / .3, 0, 1)[:, None]
    return pick(WARM, n) * (1 - t) + pick(COOL, n) * t


def galaxy(name, f):
    """One stage of the galaxy's life. f = 0: a loose cloud with a few stars; f = 1: a finished spiral."""
    global rng
    rng = np.random.default_rng(7)  # same stars in every stage, so the app can fade between them
    acc = np.zeros((S, S, 3))
    mess = (1 - f) ** 1.3
    many = lambda n: int(n * (.07 + .93 * f ** 1.2))

    def layer(r, a, col, amp, sigma, stir=1.0):
        nonlocal acc
        amp = amp * (1 - (1 - dust(r, a)) * f) * np.clip((1.0 - r) / .12, 0, 1)
        x, y = np.cos(a) * r, np.sin(a) * r
        # Unfinished arms are blown about by slow swirls and are fuzzier.
        m = mess * stir
        dx = .13 * np.sin(5 * y + 1.3) + .08 * np.sin(11 * x + 7 * y) + .04 * np.sin(23 * y - 9 * x + 2)
        dy = .13 * np.sin(6 * x + .4) + .08 * np.sin(9 * y - 8 * x + 1) + .04 * np.sin(21 * x + 12 * y)
        x = x + m * (dx + rng.normal(0, .035, len(x)))
        y = y + m * (dy + rng.normal(0, .035, len(x)))
        acc += splat(S, x, y, col, amp * np.clip((1 - np.hypot(x, y)) / .06, 0, 1), sigma * S / 1400)

    n = many(60000)   # unresolved glow
    r, a = arms(n, .30); layer(r, a, mix(r, n), .018 * (1.15 - r), 3 + rng.random(n) * 3)
    n = many(130000)  # fine stars in the arms
    r, a = arms(n, .17); layer(r, a, mix(r, n), .10 + .30 * rng.random(n) ** 3, .5 + .35 * rng.random(n))
    n = many(40000)   # stars between the arms
    r = .1 + .88 * rng.random(n) ** .75; a = rng.random(n) * 2 * np.pi
    layer(r, a, mix(r, n), .05 + .22 * rng.random(n) ** 3, .5 + .25 * rng.random(n))
    n = many(1500)    # bright young stars
    r, a = arms(n, .12, .2); layer(r, a, pick(COOL, n), .8 + 1.8 * rng.random(n), .8 + .7 * rng.random(n))
    c = 130; n = int(9000 * (.35 + .65 * f))  # pink star-forming clouds
    cr, ca = arms(c, .07, .24, .92); k = rng.integers(0, c, n); spread = (.004 + .012 * rng.random(c))[k] * (1 + 2.2 * mess)
    x = np.cos(ca[k]) * cr[k] + rng.normal(0, 1, n) * spread; y = np.sin(ca[k]) * cr[k] + rng.normal(0, 1, n) * spread
    layer(np.hypot(x, y), np.arctan2(y, x), pick(PINK, n), .05 + .12 * rng.random(n), .8 + 1.5 * rng.random(n))
    n = many(45000)   # central bulge: the core lights up as matter falls in
    r = np.abs(rng.normal(0, .10, n)) * (1 + .5 * mess); a = rng.random(n) * 2 * np.pi
    layer(r, a, pick(WARM, n), .015 + .07 * rng.random(n) ** 2, .6 + 1.2 * rng.random(n), .25)
    if mess > .01:    # gas that has not turned into stars yet
        n = 9000
        r, a = arms(n, .42, .06, .9, .9)
        clump = .5 + .5 * np.sin(9 * r + 3 * a) * np.sin(4 * a - 13 * r)
        layer(r, a, pick(GAS, n), .030 * mess * clump ** 2, 9 + 15 * rng.random(n), 1.2)
    save(name, acc, 2.1)


STAGES = 5
if len(sys.argv) > 1:  # child process: draw one stage
    i = int(sys.argv[1])
    galaxy(f'galaxy{i}.png', i / (STAGES - 1))
    print(f'stage {i}: {TOTAL:,} particles')
    sys.exit()
jobs = [subprocess.Popen([sys.executable, __file__, str(i)]) for i in range(STAGES)]
if any([j.wait() for j in jobs]):
    sys.exit(1)

# ---------------------------------------------------------------- Background stars
W, H = 900, 1800
n = 5200
big = np.zeros((H, H, 3))
x = rng.random(n) * 2 - 1; y = rng.random(n) * 2 - 1
big = splat(H, x, y, pick(np.vstack([COOL, WARM[:2]]), n), .10 + 1.3 * rng.random(n) ** 9, .45 + .55 * rng.random(n) ** 5)
save('stars.png', big[:, (H - W) // 2:(H + W) // 2], 1.3)
print(f'starfield: {TOTAL:,} particles')
