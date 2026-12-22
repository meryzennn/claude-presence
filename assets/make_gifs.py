"""Draws the pixel-art terminal: five card animations and the extension icon.
Needs: pip install numpy pillow

Everything is drawn on a 32x32 grid and scaled up with hard edges.
"""
import math
import pathlib
import numpy as np
from PIL import Image

GRID, SCALE, FPS, SECONDS = 32, 16, 10, 4
COUNT = FPS * SECONDS
OUT = pathlib.Path(__file__).parent

COLOURS = {
    '_': '0d0b16',                                              # background
    'E': '6d5ae0', 'e': '4a3ca3', 'T': '8b7bf2',                # window edge, title bar
    'S': '171329', 's': '1f1a38',                               # screen, scanlines
    'C': '4df3ff', 'c': '1c7f8f', 'd': '14404f',                # prompt: bright, dim, off
    'P': 'ff70b8', 'p': '8a3a66', 'Y': 'ffd24a', 'y': '8a6d22', 'G': '56e39f',
    'W': 'f2edff', 'w': '8f87b5',
}
INDEX = {ch: i for i, ch in enumerate(COLOURS)}
PALETTE = [int(h[i:i + 2], 16) for h in COLOURS.values() for i in (0, 2, 4)]

CHEVRON = ['XX....', '.XX...', '..XX..', '...XX.', '..XX..', '.XX...', 'XX....']
Z = ['XXXX', '..X.', '.X..', 'XXXX']
CHECK = ['......X', '.....XX', 'X...XX.', 'XX.XX..', '.XXX...', '..X....']


class Canvas:
    def __init__(self):
        self.px = np.zeros((GRID, GRID), np.uint8)

    def rect(self, x, y, w, h, ch):
        self.px[max(0, y):max(0, y + h), max(0, x):max(0, x + w)] = INDEX[ch]

    def sprite(self, x, y, rows, ch):
        for j, row in enumerate(rows):
            for i, cell in enumerate(row):
                if cell == 'X':
                    self.rect(x + i, y + j, 1, 1, ch)


def window(c, y=0, lights='PYG', edge='E', bar='T', shade='e'):
    """The terminal window: 28x24, with stepped corners."""
    c.rect(3, 4 + y, 26, 24, edge)
    c.rect(2, 5 + y, 28, 22, edge)
    c.rect(3, 5 + y, 26, 4, bar)
    c.rect(3, 26 + y, 26, 1, shade)
    for i, ch in enumerate(lights):
        c.rect(5 + i * 3, 6 + y, 2, 2, ch)
    c.rect(4, 9 + y, 24, 17, 'S')
    for row in range(10, 26, 2):
        c.rect(4, row + y, 24, 1, 's')


def chat(c, i):
    """A calm prompt with a blinking cursor."""
    window(c)
    c.sprite(7, 14, CHEVRON, 'C')
    if i % 10 < 6:
        c.rect(15, 19, 8, 2, 'P')


def thinking(c, i):
    """Three dots take turns to hop."""
    window(c)
    c.sprite(6, 14, CHEVRON, 'C')
    for n, ch in enumerate('PYC'):
        phase = (i - n * 2) % 10
        lift = [0, 2, 3, 2, 0, 0, 0, 0, 0, 0][phase]
        c.rect(14 + n * 4, 18 - lift, 3, 3, ch)


LINES = [(0, [('C', 6), ('P', 8)]), (3, [('Y', 5), ('W', 9)]), (3, [('G', 10)]), (6, [('P', 4), ('C', 8)]),
         (3, [('W', 7), ('Y', 4)]), (0, [('G', 5), ('C', 10)]), (3, [('P', 9)]), (0, [('Y', 8), ('W', 5)])]


def working(c, i):
    """Code types itself and scrolls up, one line every five frames."""
    window(c, lights='PYG' if i % 4 < 2 else 'pyG')
    line, step = divmod(i, 5)
    for row in range(5):
        n = line - 4 + row
        indent, parts = LINES[n % len(LINES)]
        x, left = 6 + indent, (step + 1) * 4 if row == 4 else 99
        for ch, width in parts:
            w = min(width, left)
            if w > 0:
                c.rect(x, 11 + row * 3, w, 2, ch)
                end = x + w
            left -= w
            x += width + 1
        if row == 4:
            c.rect(min(end + 1, 26), 11 + row * 3, 2, 2, 'W')


def waiting(c, i):
    """Done: a tick appears, then the cursor asks for you."""
    on = i % 10 < 5
    window(c, edge='G' if on else 'E')
    c.sprite(6, 12, CHECK, 'G')
    c.rect(15, 13, 10, 2, 'W')
    c.rect(15, 16, 6, 2, 'w')
    c.sprite(6, 19, CHEVRON[1:6], 'C')
    if on:
        c.rect(13, 20, 4, 4, 'Y')


def idle(c, i):
    """Screen dimmed, cursor breathing slowly."""
    window(c, y=1, lights='ppp', edge='e', bar='e', shade='e')
    c.sprite(7, 16, CHEVRON, 'c')
    level = math.sin(math.tau * i / COUNT)
    c.rect(15, 21, 6, 2, 'c' if level > .3 else 'd')
    for start in (0, 20):
        age = (i - start) % COUNT
        if age < 28:
            c.sprite(20 + age // 9 + (age // 5) % 2, 17 - age // 3, Z, 'w' if 4 < age < 23 else 'e')


def save_icon():
    """The extension icon: just the prompt, large enough to read at 32px."""
    c = Canvas()
    c.rect(1, 0, 30, 32, 'E')
    c.rect(0, 1, 32, 30, 'E')
    c.rect(1, 1, 30, 5, 'T')
    c.rect(1, 30, 30, 1, 'e')
    for n, ch in enumerate('PYG'):
        c.rect(3 + n * 4, 2, 3, 3, ch)
    c.rect(2, 6, 28, 24, 'S')
    for row in range(7, 30, 2):
        c.rect(2, row, 28, 1, 's')
    for row in range(13):  # a thick chevron
        c.rect(5 + min(row, 12 - row), 11 + row, 4, 1, 'C')
    c.rect(17, 21, 10, 3, 'P')
    px = np.asarray(to_image(c.px).convert('RGBA')).copy()
    for y in (0, 31):  # cut the four corner pixels away
        for x in (0, 31):
            px[y * SCALE:(y + 1) * SCALE, x * SCALE:(x + 1) * SCALE, 3] = 0
    Image.fromarray(px).save(OUT.parent / 'icon.png')


def frame(draw, i):
    c = Canvas()
    draw(c, i)
    return c.px


def to_image(px, scale=SCALE):
    image = Image.fromarray(np.kron(px, np.ones((scale, scale), np.uint8)), 'P')
    image.putpalette(PALETTE)
    return image


def save(draw):
    frames = [to_image(frame(draw, i)) for i in range(COUNT)]
    path = OUT / f'{draw.__name__}.gif'
    frames[0].save(path, save_all=True, append_images=frames[1:], duration=1000 // FPS, loop=0, disposal=1)
    print(f'{path.name}: {path.stat().st_size // 1024} KB')


if __name__ == '__main__':
    for scene in (chat, thinking, working, waiting, idle):
        save(scene)
    save_icon()
