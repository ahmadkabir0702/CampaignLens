"""
Placeholder artwork for the demo brand's creatives: one image per creative,
drawn from simple shapes in the brand's colours. Not photographs, and not
based on any real ad.

    python3 scripts/demo/images.py
"""
import math, os, random
from PIL import Image, ImageDraw, ImageFont, ImageFilter

OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'public', 'img', 'demo')
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
MANGO, MANGO_D, LIME, LIME_D, CREAM, INK, SKY, SAND, CORAL, TEAL = (
    (250, 176, 44), (232, 122, 28), (156, 204, 62), (72, 150, 70), (255, 246, 226), (28, 38, 46),
    (120, 196, 232), (240, 214, 160), (240, 110, 96), (38, 150, 160))

def font(size): return ImageFont.truetype(FONT, size)

def gradient(w, h, top, bottom):
    im = Image.new('RGB', (w, h)); px = im.load()
    for y in range(h):
        t = y / (h - 1)
        c = tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3))
        for x in range(w): px[x, y] = c
    return im

def can(im, cx, cy, h, colour, dark, label='SOLARA', tilt=0, sub='MANGO FIZZ'):
    w = int(h * 0.44)
    layer = Image.new('RGBA', (w + 40, h + 40), (0, 0, 0, 0)); d = ImageDraw.Draw(layer)
    x0, y0 = 20, 20
    d.rounded_rectangle([x0, y0, x0 + w, y0 + h], radius=int(w * 0.2), fill=colour)
    d.rounded_rectangle([x0, y0, x0 + w, y0 + int(h * 0.09)], radius=int(w * 0.2), fill=(214, 220, 226))
    d.rounded_rectangle([x0, y0 + h - int(h * 0.07), x0 + w, y0 + h], radius=int(w * 0.2), fill=(214, 220, 226))
    d.rectangle([x0 + int(w * 0.72), y0 + int(h * 0.09), x0 + w - int(w * 0.08), y0 + h - int(h * 0.07)], fill=dark)
    d.ellipse([x0 + int(w * 0.18), y0 + int(h * 0.2), x0 + int(w * 0.66), y0 + int(h * 0.2) + int(w * 0.48)], fill=CREAM)
    f = font(max(10, int(w * 0.17))); tw = d.textlength(label, font=f)
    d.text((x0 + (w * 0.84 - tw) / 2, y0 + int(h * 0.52)), label, font=f, fill=INK)
    f2 = font(max(7, int(w * 0.085))); tw = d.textlength(sub, font=f2)
    d.text((x0 + (w * 0.84 - tw) / 2, y0 + int(h * 0.62)), sub, font=f2, fill=INK)
    if tilt: layer = layer.rotate(tilt, resample=Image.BICUBIC, expand=True)
    im.paste(layer, (int(cx - layer.width / 2), int(cy - layer.height / 2)), layer)

def person(d, cx, cy, s, shirt, skin=(196, 140, 104), hair=INK):
    d.rounded_rectangle([cx - s * 0.9, cy + s * 0.75, cx + s * 0.9, cy + s * 3.4], radius=int(s * 0.55), fill=shirt)
    d.ellipse([cx - s * 0.62, cy - s * 0.62, cx + s * 0.62, cy + s * 0.62], fill=skin)
    d.pieslice([cx - s * 0.68, cy - s * 0.78, cx + s * 0.68, cy + s * 0.5], 180, 360, fill=hair)

def badge(d, x, y, text, size, fill, ink=INK, pad=18):
    f = font(size); tw = d.textlength(text, font=f)
    d.rounded_rectangle([x, y, x + tw + pad * 2, y + size + pad * 1.4], radius=int(size * 0.5), fill=fill)
    d.text((x + pad, y + pad * 0.55), text, font=f, fill=ink)

def bubbles(d, w, h, rnd, n, colour):
    for _ in range(n):
        r = rnd.randint(6, 26); x = rnd.randint(0, w); y = rnd.randint(0, h)
        d.ellipse([x - r, y - r, x + r, y + r], outline=colour, width=3)

def make(key, look, square=False):
    rnd = random.Random(key)
    w, h = (800, 800) if square else (540, 960)
    lime = any(k in key for k in ('zero', 'ice', 'gym', 'pool', 'logo', 'price', 'meal'))
    col, dark, sub = (LIME, LIME_D, 'LIME ZERO') if lime else (MANGO, MANGO_D, 'MANGO FIZZ')
    bg = {
        'beach': (SKY, SAND), 'pool': (SKY, TEAL), 'scene': ((255, 200, 120), (236, 132, 60)), 'street': ((206, 214, 222), (148, 160, 172)),
        'fridge': ((224, 234, 240), (176, 196, 208)), 'books': ((246, 232, 210), (220, 190, 150)), 'kitchen': ((250, 240, 224), (232, 206, 170)),
        'logo': (LIME_D, (46, 110, 56)), 'offer': (CORAL, (206, 70, 70)), 'dance': ((120, 70, 190), (60, 40, 120)), 'event': ((250, 226, 150), (240, 180, 70)),
        'gym': ((60, 72, 84), (30, 38, 46)), 'lineup': ((255, 220, 70), (250, 190, 40)), 'guide': (CREAM, (250, 226, 180)), 'meal': ((250, 240, 224), (240, 200, 130)),
    }.get(look, ((255, 232, 150), col) if not lime else ((226, 244, 190), col))
    im = gradient(w, h, *bg); d = ImageDraw.Draw(im, 'RGBA')
    cx = w // 2
    if look in ('beach', 'pool'):
        d.ellipse([w * 0.66, h * 0.08, w * 0.9, h * 0.08 + w * 0.24], fill=(255, 226, 120))
        for i in range(3): d.arc([-60, h * (0.5 + i * 0.05), w + 60, h * (0.62 + i * 0.05)], 180, 360, fill=(255, 255, 255, 150), width=6)
        d.rounded_rectangle([cx - w * 0.3, h * 0.66, cx + w * 0.3, h * 0.86], radius=24, fill=(240, 90, 80))
        for i, x in enumerate((-0.16, 0, 0.16)): can(im, cx + w * x, h * 0.62, int(h * 0.2), col, dark, sub=sub, tilt=(-8, 0, 8)[i])
    elif look in ('face', 'talk', 'kitchen', 'gym', 'street', 'books', 'haul', 'dance', 'event'):
        shirt = {'dance': (255, 210, 70), 'gym': LIME, 'street': CORAL}.get(look, TEAL)
        person(d, cx - (w * 0.08 if look != 'face' else 0), h * 0.34, w * 0.17, shirt, hair=(60, 40, 30) if rnd.random() < 0.5 else INK)
        if look == 'event': person(d, cx + w * 0.3, h * 0.42, w * 0.11, CORAL)
        if look == 'dance':
            for a in range(0, 360, 30): d.line([cx, h * 0.3, cx + math.cos(math.radians(a)) * w, h * 0.3 + math.sin(math.radians(a)) * w], fill=(255, 255, 255, 26), width=10)
            can(im, cx - w * 0.3, h * 0.5, int(h * 0.17), col, dark, sub=sub, tilt=18); can(im, cx + w * 0.26, h * 0.46, int(h * 0.17), col, dark, sub=sub, tilt=-16)
        else:
            can(im, cx + w * 0.24, h * 0.6, int(h * (0.2 if look != 'haul' else 0.1)), col, dark, sub=sub, tilt=-10)
        if look == 'books':
            for i in range(4): d.rounded_rectangle([w * 0.08, h * (0.8 + i * 0.035), w * 0.6, h * (0.83 + i * 0.035)], radius=6, fill=[(90, 120, 200), CORAL, TEAL, (230, 190, 70)][i])
        if look == 'talk': badge(d, w * 0.08, h * 0.08, 'ZERO SUGAR?', int(w * 0.07), CREAM)
    elif look in ('lineup', 'guide'):
        for i, (c, dk, s) in enumerate(((MANGO, MANGO_D, 'MANGO FIZZ'), (LIME, LIME_D, 'LIME ZERO'), (CORAL, (200, 70, 70), 'BERRY POP'))):
            can(im, w * (0.25 + i * 0.25), h * 0.56, int(h * 0.5), c, dk, sub=s)
        if look == 'guide': badge(d, w * 0.1, h * 0.08, 'WHICH SOLARA ARE YOU?', int(w * 0.045), INK, ink=CREAM)
    elif look == 'logo':
        d.ellipse([cx - w * 0.26, h * 0.3, cx + w * 0.26, h * 0.3 + w * 0.52], fill=(255, 226, 120))
        f = font(int(w * 0.16)); tw = d.textlength('SOLARA', font=f); d.text((cx - tw / 2, h * 0.68), 'SOLARA', font=f, fill=CREAM)
    elif look in ('offer', 'meal'):
        for i in range(3): can(im, cx + (i - 1) * w * 0.2, h * (0.62 if not square else 0.6), int(h * 0.3), col, dark, sub=sub, tilt=(i - 1) * 6)
        badge(d, w * 0.08, h * 0.1, 'Rs. 150' if look == 'offer' else 'COMBO Rs. 690', int(w * 0.11 if look == 'offer' else w * 0.07), (255, 226, 120))
        if look == 'offer': badge(d, w * 0.08, h * 0.25, 'THIS WEEK ONLY', int(w * 0.05), INK, ink=CREAM)
    elif look in ('pour', 'splash', 'lolly', 'recipe'):
        bubbles(d, w, h, rnd, 34, (255, 255, 255, 170))
        if look == 'recipe':
            d.rounded_rectangle([cx - w * 0.2, h * 0.5, cx + w * 0.2, h * 0.86], radius=30, fill=(255, 255, 255, 120), outline=(255, 255, 255), width=5)
            d.rectangle([cx - w * 0.18, h * 0.62, cx + w * 0.18, h * 0.84], fill=(250, 190, 60, 220))
        if look == 'lolly':
            for i in (-1, 1):
                d.rounded_rectangle([cx + i * w * 0.14 - w * 0.07, h * 0.36, cx + i * w * 0.14 + w * 0.07, h * 0.62], radius=40, fill=(252, 190, 60))
                d.rectangle([cx + i * w * 0.14 - 8, h * 0.62, cx + i * w * 0.14 + 8, h * 0.74], fill=(222, 196, 150))
        can(im, cx + (w * 0.2 if look in ('recipe', 'lolly') else 0), h * (0.3 if look == 'recipe' else 0.5), int(h * (0.24 if look in ('recipe', 'lolly') else 0.46)), col, dark, sub=sub, tilt=(-28 if look in ('pour', 'recipe') else 0))
    elif look == 'box':
        d.rounded_rectangle([cx - w * 0.34, h * 0.52, cx + w * 0.34, h * 0.86], radius=18, fill=(222, 170, 110))
        d.polygon([(cx - w * 0.34, h * 0.52), (cx, h * 0.42), (cx + w * 0.34, h * 0.52)], fill=(200, 146, 90))
        can(im, cx - w * 0.1, h * 0.5, int(h * 0.22), col, dark, sub=sub, tilt=8); can(im, cx + w * 0.1, h * 0.5, int(h * 0.22), LIME, LIME_D, sub='LIME ZERO', tilt=-8)
    elif look == 'fridge':
        d.rounded_rectangle([w * 0.14, h * 0.12, w * 0.86, h * 0.9], radius=26, fill=(245, 248, 250), outline=(190, 204, 214), width=6)
        for y in (0.38, 0.62): d.line([w * 0.14, h * y, w * 0.86, h * y], fill=(190, 204, 214), width=6)
        can(im, cx, h * 0.5, int(h * 0.18), col, dark, sub=sub)
    else:  # can, scene and anything else
        if look == 'scene':
            d.ellipse([cx - w * 0.2, h * 0.14, cx + w * 0.2, h * 0.14 + w * 0.4], fill=(255, 236, 170))
            for i in range(5): d.ellipse([w * (0.05 + i * 0.2) - 70, h * 0.74, w * (0.05 + i * 0.2) + 70, h * 0.74 + 150], fill=(70, 130, 60))
        bubbles(d, w, h, rnd, 16, (255, 255, 255, 150))
        can(im, cx, h * 0.52, int(h * (0.3 if look == 'scene' else 0.5)), col, dark, sub=sub, tilt=(0 if look == 'scene' else -6))
    im = im.filter(ImageFilter.SMOOTH)
    im.save(os.path.join(OUT, key + '.jpg'), quality=82, optimize=True)

if __name__ == '__main__':
    import json, subprocess
    data = json.loads(subprocess.check_output(['node', '-e', "const d=require('./scripts/demo/data');console.log(JSON.stringify(d.CREATIVES.map(c=>[c.key.toLowerCase(),c.look,c.ct!=='Video'])))"], cwd=os.path.join(os.path.dirname(__file__), '..', '..')))
    os.makedirs(OUT, exist_ok=True)
    for key, look, square in data: make(key, look, square)
    print(len(data), 'images')
