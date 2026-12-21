"""Draws the pixel-art card animations and the extension icon.
Needs: pip install numpy pillow

Everything is drawn on a 32x32 grid and scaled up with hard edges. HEAD and
BODY are the left half of the shape; the right half is mirrored.
"""
import math
import pathlib
import numpy as np
from PIL import Image

GRID, SCALE, FPS, SECONDS = 32, 18, 10, 4
COUNT = FPS * SECONDS
OUT = pathlib.Path(__file__).parent

COLOURS = {
    '_': '0f0d18', '=': '1e1a30',                               # background, floor shadow
    'F': '8f7ff0', 'D': '6656c4', 'L': 'c9c0ff', 'K': '2a2050',  # fur, mouth
    'P': 'ff6fb5', 'M': 'd8428f', 'V': '1a1533',                # pink, visor
    'C': '45f0ff', 'c': '1f8797',                               # LED, dimmed LED
    'Y': 'ffce3a', 'O': 'd8921a',                               # hoodie
    'W': 'f4ecff', 'w': '8d86ad',                               # mug, steam
    'B': 'b07a4a', 'b': '8a5a32', 'n': '5f3c20',                # cardboard box
}
INDEX = {ch: i for i, ch in enumerate(COLOURS)}
PALETTE = [int(h[i:i + 2], 16) for h in COLOURS.values() for i in (0, 2, 4)]

HEAD = [
    '.F.......',
    '.FF......',
    '.FPF.....',
    '.FPFFFFFF',
    'FFFFFFFFL',
    'PPPPPPPPP',
    'PVVVVVVVV',
    'PVVVVVVVV',
    'PVVVVVVVV',
    'MMMMMMMMM',
    'FFFFFLLLP',
    '.FFFFLLLK',
]
BODY = [
    '.OOOOO',
    'YYYYYY',
    'YYYYYY',
    'YYYYYY',
    'YYYYYY',
]
Z = ['CCCC', '..C.', '.C..', 'CCCC']
X = 7  # left edge of the head


def mirror(rows):
    return [r + r[::-1] for r in rows]


def wave(t, turns=1, shift=0.0):
    return math.sin(math.tau * (t * turns + shift))


class Canvas:
    def __init__(self):
        self.px = np.zeros((GRID, GRID), np.uint8)

    def dot(self, x, y, ch):
        if 0 <= x < GRID and 0 <= y < GRID:
            self.px[y, x] = INDEX[ch]

    def rect(self, x, y, w, h, ch):
        self.px[max(0, y):max(0, y + h), max(0, x):max(0, x + w)] = INDEX[ch]

    def sprite(self, x, y, rows, only=None):
        for j, row in enumerate(rows):
            for i, ch in enumerate(row):
                if ch != '.':
                    self.dot(x + i, y + j, only or ch)


def tail(c, sway, side=1):
    """Curls up beside the body; sway is -1, 0 or 1."""
    base = 21 if side > 0 else 10
    for step, (out, up) in enumerate([(0, 0), (1, 0), (2, 0), (3, 1), (3, 2), (3, 3), (3, 4), (3, 5)]):
        lean = sway if step > 4 else 0
        c.rect(base + side * (out + lean), 25 - up, 2, 1, 'L' if step > 5 else 'D')


def body(c, legs=(0, 0)):
    c.rect(9, 28, 14, 1, '=')
    c.sprite(10, 20, mirror(BODY))
    c.rect(21, 21, 1, 4, 'O')
    for x, lift in zip((11, 18), legs):
        c.rect(x, 25, 3, 3 - lift, 'F')
        c.rect(x, 27 - lift, 3, 1, 'L')


def head(c, y, eyes, ears=0):
    c.sprite(X, y, mirror(HEAD))
    if ears:  # one ear flicks flat
        c.dot(X + 16, y, '_')
        c.dot(X + 17, y + 1, 'F')
    eyes(c, X, y + 6)


def eyes_open(dx=0, shut=False):
    def draw(c, x, y):
        for ex in (4, 12):
            c.rect(x + ex + dx, y + (1 if shut else 0), 2, 1 if shut else 3, 'C')
    return draw


def eyes_happy(c, x, y):
    for ex in (4, 12):
        c.rect(x + ex, y, 2, 1, 'C')
        c.dot(x + ex - 1, y + 1, 'C')
        c.dot(x + ex + 2, y + 1, 'C')


def eyes_asleep(c, x, y):
    for ex in (4, 12):
        c.rect(x + ex, y + 2, 2, 1, 'c')
        c.dot(x + ex - 1, y + 1, 'c')
        c.dot(x + ex + 2, y + 1, 'c')


def eyes_dots(i):
    """Three loading dots chase each other across the visor."""
    def draw(c, x, y):
        for n in range(3):
            up = (i // 2 - n) % 5 == 0
            c.rect(x + 4 + n * 4, y + (0 if up else 1), 2, 2, 'C' if up else 'c')
    return draw


def eyes_code(i):
    """Two lines of code stream across the visor."""
    lanes = ['PPP..CCCCC...YYY....', '', 'CCCC...PP..CCCCC....']
    def draw(c, x, y):
        for row, lane in enumerate(lanes):
            for k in range(16):
                ch = lane[(k + i) % len(lane)] if lane else '.'
                if ch != '.':
                    c.dot(x + 1 + k, y + row, ch)
    return draw


def chat(c, i, t):
    """Enjoys a hot drink and takes a sip."""
    sipping = 20 <= i < 30
    tail(c, round(wave(t, 2)), side=-1)
    body(c)
    head(c, 8 + (1 if i % 20 < 10 else 0) * (not sipping), eyes_happy if sipping else eyes_open(shut=i in (8, 36)))
    lift = 3 if sipping else {19: 1, 30: 1}.get(i, 0)
    y = 21 - lift
    c.rect(17, y, 5, 4, 'W')
    c.rect(17, y, 5, 1, 'n')
    c.rect(22, y + 1, 1, 2, 'W')
    c.rect(16, y + 1, 1, 2, 'F')
    c.rect(21, y + 2, 2, 2, 'F')
    if not sipping:
        for n in range(2):
            age = (i // 2 + n * 5) % 10
            if age < 6:
                c.dot(25 + n * 2 + age % 2, 21 - age, 'w')


def thinking(c, i, t):
    """Ponders while pixels orbit the ears."""
    tail(c, round(wave(t, 2)))
    body(c)
    behind, front = [], []
    for n, ch in enumerate('CPY'):
        a = math.tau * (t + n / 3)
        spot = (round(15.5 + 11 * math.cos(a)), round(6 + 3 * math.sin(a)), ch)
        (front if math.sin(a) > 0 else behind).append(spot)
    for x, y, ch in behind:
        c.rect(x, y, 1, 1, ch)
    head(c, 9, eyes_dots(i))
    for x, y, ch in front:
        c.rect(x, y, 2, 2, ch)
    c.rect(18, 21, 3, 2, 'F')  # paw on chin


def working(c, i, t):
    """Taps away between two hologram panels."""
    beat = i % 4
    tail(c, round(wave(t, 2)))
    body(c)
    head(c, 8 + (1 if beat in (1, 3) else 0), eyes_code(i))
    for side in (0, 1):  # panels
        x, y = (1, 13) if side == 0 else (26, 11)
        c.rect(x, y, 5, 7, 'c')
        c.rect(x + 1, y + 1, 3, 5, 'V')
        for k in range(3):
            width = [3, 1, 2, 2][(k + i // 5 + side) % 4]
            c.rect(x + 1, y + 1 + k * 2, width, 1, 'PC'[side])
    c.rect(7, 23, 18, 2, 'C')
    for k in range(6):
        c.rect(8 + k * 3, 23, 1, 1, 'P' if (k * 5 + i // 2) % 7 == 0 else 'V')
    c.rect(11, 21 - (beat == 0), 3, 2, 'F')
    c.rect(18, 21 - (beat == 2), 3, 2, 'F')


def waiting(c, i, t):
    """Your turn: waves a paw and taps a foot."""
    tail(c, round(wave(t, 2)), side=-1)
    body(c, legs=(1 if i % 10 < 3 else 0, 0))
    look = -1 if 4 <= i < 12 else 1 if 24 <= i < 32 else 0
    head(c, 8, eyes_open(look, shut=i in (14, 15, 34)), ears=i in (20, 21))
    swing = 1 if i % 6 < 3 else 0
    c.rect(22, 20, 2, 3, 'Y')
    c.rect(23 + swing, 18, 2, 3, 'Y')
    c.rect(24 + swing, 15, 3, 3, 'F')
    c.dot(25 + swing, 16, 'P')
    if i % 20 < 14:
        hop = 1 if i % 20 in (0, 1) else 0
        c.rect(15, 1 - hop, 2, 4, 'Y')
        c.rect(15, 6 - hop, 2, 1, 'Y')


def idle(c, i, t):
    """Naps in a cardboard box."""
    inhale = 10 <= i < 30
    c.rect(3, 29, 26, 1, '=')
    c.rect(5, 19, 22, 2, 'n')
    head(c, 10 if inhale else 11, eyes_asleep)
    c.rect(5, 21, 22, 8, 'B')
    c.rect(5, 21, 22, 1, 'b')
    c.rect(25, 22, 2, 7, 'b')
    c.rect(2, 20, 4, 2, 'b')
    c.rect(26, 20, 4, 2, 'b')
    c.rect(14, 22, 4, 3, 'b')
    c.rect(9, 20, 3, 2, 'F')
    c.rect(20, 20, 3, 2, 'F')
    for start in (0, 20):
        age = (i - start) % COUNT
        if age < 30:
            c.sprite(23 + age // 8 + (age // 5) % 2, 9 - age // 4, Z,
                     'c' if age < 3 or age > 25 else None)


def frame(draw, i):
    c = Canvas()
    draw(c, i, i / COUNT)
    return c.px


def to_image(px, scale):
    image = Image.fromarray(np.kron(px, np.ones((scale, scale), np.uint8)), 'P')
    image.putpalette(PALETTE)
    return image


def save(name, draw):
    frames = [to_image(frame(draw, i), SCALE) for i in range(COUNT)]
    path = OUT / f'{name}.gif'
    frames[0].save(path, save_all=True, append_images=frames[1:], duration=1000 // FPS, loop=0, disposal=1)
    print(f'{path.name}: {COUNT} frames, {frames[0].size[0]}px, {path.stat().st_size // 1024} KB')


def save_icon():
    c = Canvas()
    head(c, 4, eyes_open())
    face = to_image(c.px[1:19, 6:26], 22).convert('RGBA')
    icon = Image.new('RGBA', (512, 512), '#' + COLOURS['_'])
    icon.paste(face, ((512 - face.width) // 2, (512 - face.height) // 2 + 11))
    px = np.asarray(icon).copy()
    for step, cut in enumerate((3, 2, 1)):  # stepped corners, to match the pixels
        y, w = step * 22, cut * 22
        for rows in (slice(y, y + 22), slice(512 - y - 22, 512 - y)):
            px[rows, :w, 3] = 0
            px[rows, 512 - w:, 3] = 0
    Image.fromarray(px).save(OUT.parent / 'icon.png')


if __name__ == '__main__':
    for scene in (chat, thinking, working, waiting, idle):
        save(scene.__name__, scene)
    save_icon()
