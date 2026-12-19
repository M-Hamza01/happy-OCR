"""Synthetic generator imitating the NUST AMS captcha (bold muted rotated glyphs,
pastel curves, dark wavy lines over the text, speckle). Output: RGB uint8 64x200."""
import os, random, math
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import matplotlib

CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
W, H = 200, 64          # model input
BW, BH = 240, 80        # base render size
_mpl = os.path.join(os.path.dirname(matplotlib.__file__), "mpl-data/fonts/ttf/DejaVuSans-Bold.ttf")
FONTS = [_mpl] + [f"C:/Windows/Fonts/{n}" for n in
                  ("verdanab.ttf", "arialbd.ttf", "tahomabd.ttf", "trebucbd.ttf", "segoeuib.ttf")]
FONTS = [f for f in FONTS if os.path.exists(f)]
BGS = [(244, 247, 238), (238, 246, 232), (250, 244, 232), (246, 232, 240), (240, 244, 250),
       (252, 252, 250), (232, 244, 236), (248, 238, 228)]
DARK = [(80, 30, 40), (20, 50, 110), (70, 75, 40), (40, 70, 50), (70, 70, 100), (90, 40, 90),
        (60, 40, 30), (30, 30, 60), (30, 90, 100), (100, 60, 30), (50, 50, 50), (110, 30, 30)]


def jit(c, d=18):
    return tuple(max(0, min(255, v + random.randint(-d, d))) for v in c)


def pastel():
    return tuple(random.randint(150, 235) for _ in range(3))


def bezier(p, n=60):
    out = []
    for i in range(n + 1):
        t = i / n
        a = (1 - t) ** 3; b = 3 * t * (1 - t) ** 2; c = 3 * t * t * (1 - t); d = t ** 3
        out.append((a * p[0][0] + b * p[1][0] + c * p[2][0] + d * p[3][0],
                    a * p[0][1] + b * p[1][1] + c * p[2][1] + d * p[3][1]))
    return out


def rnd_curve(wide):
    if wide:  # spans the whole image, wavy
        x0, x3 = random.randint(-20, 20), BW + random.randint(-20, 20)
        ys = [random.randint(15, BH - 10) for _ in range(4)]
        p = [(x0, ys[0]), (BW * .33 + random.randint(-30, 30), ys[1] + random.randint(-25, 25)),
             (BW * .66 + random.randint(-30, 30), ys[2] + random.randint(-25, 25)), (x3, ys[3])]
    else:
        p = [(random.randint(-20, BW + 20), random.randint(-10, BH + 10)) for _ in range(4)]
    return bezier(p)


def render(text=None):
    if text is None:
        text = "".join(random.choice(CHARS) for _ in range(6))
    bg = jit(random.choice(BGS), 6)
    img = Image.new("RGB", (BW, BH), bg)
    d = ImageDraw.Draw(img)

    # pale clutter: curves, straight lines, rings
    for _ in range(random.randint(8, 16)):
        c = pastel()
        d.line(rnd_curve(False), fill=c, width=random.choice((1, 1, 2)))
    for _ in range(random.randint(2, 6)):
        c = pastel()
        d.line([(random.randint(0, BW), random.randint(0, BH)), (random.randint(0, BW), random.randint(0, BH))],
               fill=c, width=1)
    for _ in range(random.randint(0, 3)):
        x, y = random.randint(0, BW), random.randint(0, BH)
        rx, ry = random.randint(10, 50), random.randint(8, 25)
        d.ellipse([x - rx, y - ry, x + rx, y + ry], outline=pastel(), width=1)

    # glyphs
    font_path = random.choice(FONTS)
    size = random.randint(40, 54)
    font = ImageFont.truetype(font_path, size)
    n = len(text)
    adv = random.uniform(0.092, 0.125) * BW   # real text covers only ~60% of the width
    x0 = random.uniform(0.02, 0.09) * BW
    for i, ch in enumerate(text):
        layer = Image.new("RGBA", (size * 2, size * 2), (0, 0, 0, 0))
        ld = ImageDraw.Draw(layer)
        col = jit(random.choice(DARK), 14)
        ld.text((size, size), ch, font=font, fill=col + (255,), anchor="mm")
        layer = layer.rotate(random.uniform(-32, 32), resample=Image.BICUBIC)
        sc = random.uniform(0.85, 1.1)
        layer = layer.resize((int(layer.width * sc), int(layer.height * random.uniform(0.85, 1.1))), Image.BICUBIC)
        cx = x0 + adv * (i + .5) + random.uniform(-adv * .15, adv * .15)
        cy = BH / 2 + random.uniform(-9, 9) + 4
        img.paste(layer, (int(cx - layer.width / 2), int(cy - layer.height / 2)), layer)

    # dark wavy lines over the text
    d = ImageDraw.Draw(img)
    for _ in range(random.randint(2, 4)):
        d.line(rnd_curve(True), fill=jit(random.choice(DARK), 20), width=random.choice((2, 2, 3, 3)))
    for _ in range(random.randint(0, 3)):
        c = jit(random.choice(DARK), 20)
        x, y = random.randint(0, BW), random.randint(0, BH)
        d.line([(x, y), (x + random.randint(-15, 15), y + random.randint(-15, 15))], fill=c, width=2)

    # speckle
    px = img.load()
    for _ in range(random.randint(250, 600)):
        x, y = random.randrange(BW), random.randrange(BH)
        px[x, y] = random.choice((jit(random.choice(DARK), 30), pastel(), (60, 60, 90)))

    # the live captcha looks low-res/pixelated: random resample path down to model size
    if random.random() < .5:
        img = img.resize((BW // 2, BH // 2), Image.BILINEAR)
    img = img.resize((W, H), random.choice((Image.BILINEAR, Image.LANCZOS, Image.BICUBIC)))
    if random.random() < .3:
        img = img.filter(ImageFilter.GaussianBlur(random.uniform(.2, .7)))
    return np.asarray(img), text


if __name__ == "__main__":
    ims = [render()[0] for _ in range(12)]
    sheet = np.concatenate([np.concatenate(ims[i * 3:i * 3 + 3], 1) for i in range(4)], 0)
    Image.fromarray(sheet).resize((sheet.shape[1] * 2, sheet.shape[0] * 2)).save("sheet.png")
