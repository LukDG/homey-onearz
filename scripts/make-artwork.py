#!/usr/bin/env python3
"""Generates the app/driver artwork (PNG), album-art covers and icons (SVG). Requires Pillow + numpy.
Run from the app folder:  python3 scripts/make-artwork.py
All artwork is drawn from scratch: a generic soundbar, no manufacturer logo, name or product photo."""
import math, os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

SS = 3  # supersampling factor
ROOT = os.path.join(os.path.dirname(__file__), '..')
AMBER = (255, 158, 38)


def font(size):
    for name in ['DejaVuSansMono-Bold.ttf', 'consolab.ttf', 'Consolas Bold.ttf', 'courbd.ttf', 'Menlo.ttc',
                 '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf', 'C:/Windows/Fonts/consolab.ttf']:
        try:
            return ImageFont.truetype(name, int(size))
        except OSError:
            continue
    return ImageFont.load_default()


def gradient(w, h, c1, c2, mode='diag'):
    xs = np.linspace(0, 1, w)[None, :]
    ys = np.linspace(0, 1, h)[:, None]
    t = (xs * 0.55 + ys * 0.45) if mode == 'diag' else (ys + 0 * xs)
    c1, c2 = np.array(c1, float), np.array(c2, float)
    arr = (c1 * (1 - t[..., None]) + c2 * t[..., None]).astype('uint8')
    return Image.fromarray(arr, 'RGB')


def blank(size):
    return Image.new('RGBA', size, (255, 255, 255, 0))


def soft_shadow(base, box, radius, offset, blur, alpha, color=(10, 8, 6)):
    layer = Image.new('L', base.size, 0)
    x0, y0, x1, y1 = box
    ImageDraw.Draw(layer).rounded_rectangle(
        (x0 + offset[0], y0 + offset[1], x1 + offset[0], y1 + offset[1]), radius, fill=alpha)
    layer = layer.filter(ImageFilter.GaussianBlur(blur))
    base.paste(Image.new('RGB', base.size, color), (0, 0), layer)


def lcd(base, box, text):
    """Amber LED text display with a soft glow."""
    x0, y0, x1, y1 = box
    d = ImageDraw.Draw(base)
    d.rounded_rectangle(box, (y1 - y0) * 0.18, fill=(14, 12, 10))
    f = font((y1 - y0) * 0.62)
    tw = d.textlength(text, font=f)
    tx, ty = (x0 + x1 - tw) / 2, y0 + (y1 - y0) * 0.17
    glow = blank(base.size)
    ImageDraw.Draw(glow).text((tx, ty), text, font=f, fill=AMBER + (200,))
    base.alpha_composite(glow.filter(ImageFilter.GaussianBlur((y1 - y0) * 0.08)))
    ImageDraw.Draw(base).text((tx, ty), text, font=f, fill=(255, 196, 110))


def draw_soundbar(base, x, y, w, h, text='FM', shadow=True):
    """Long soundbar, front view: rounded ends, fine metal mesh, glossy centre panel with an amber display."""
    r = h / 2
    if shadow:
        soft_shadow(base, (x, y, x + w, y + h), r, (0, h * 0.35), h * 0.35, 150)
    mask = Image.new('L', base.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((x, y, x + w, y + h), r, fill=255)
    body = Image.new('RGBA', base.size, (0, 0, 0, 0))
    body.paste(gradient(int(w), int(h), (70, 72, 78), (18, 19, 22), 'v'), (int(x), int(y)))
    # mesh: small dots in a staggered grid
    mesh = blank(base.size)
    md = ImageDraw.Draw(mesh)
    step = max(4, h * 0.075)
    dot = step * 0.22
    j = 0
    yy = y + step / 2
    while yy < y + h:
        xx = x + (step / 2 if j % 2 else 0)
        while xx < x + w:
            md.ellipse((xx - dot, yy - dot, xx + dot, yy + dot), fill=(0, 0, 0, 120))
            xx += step
        yy += step * 0.87
        j += 1
    body.alpha_composite(mesh)
    # highlight along the top
    hl = blank(base.size)
    ImageDraw.Draw(hl).rounded_rectangle((x + r * 0.5, y + h * 0.06, x + w - r * 0.5, y + h * 0.20), h * 0.07, fill=(255, 255, 255, 46))
    body.alpha_composite(hl.filter(ImageFilter.GaussianBlur(h * 0.03)))
    base.paste(body, (0, 0), mask)
    d = ImageDraw.Draw(base)
    # bass ports at the ends
    for cx in (x + r * 0.55, x + w - r * 0.55):
        d.ellipse((cx - h * 0.12, y + h * 0.36, cx + h * 0.12, y + h * 0.64), fill=(8, 8, 10))
    # centre panel
    pw, ph = w * 0.17, h * 0.98
    px, py = x + (w - pw) / 2, y + (h - ph) / 2
    d.rounded_rectangle((px, py, px + pw, py + ph), h * 0.12, fill=(10, 10, 12))
    gl = blank(base.size)
    ImageDraw.Draw(gl).polygon([(px + pw * 0.05, py + ph * 0.05), (px + pw * 0.55, py + ph * 0.05), (px + pw * 0.35, py + ph * 0.45), (px + pw * 0.05, py + ph * 0.45)], fill=(255, 255, 255, 22))
    base.alpha_composite(gl)
    d = ImageDraw.Draw(base)
    # buttons on top of the panel
    for i in range(5):
        bx = px + pw * (0.22 + i * 0.14)
        d.rounded_rectangle((bx - h * 0.04, py + ph * 0.08, bx + h * 0.04, py + ph * 0.13), h * 0.01, fill=(70, 72, 78))
    lcd(base, (px + pw * 0.18, py + ph * 0.32, px + pw * 0.82, py + ph * 0.78), text)


def waves(base, cx, cy, r0, step, count, width, alpha, start, end):
    layer = blank(base.size)
    d = ImageDraw.Draw(layer)
    for i in range(count):
        r = r0 + i * step
        d.arc((cx - r, cy - r, cx + r, cy + r), start, end, fill=(255, 214, 160, max(0, alpha - i * 45)), width=width)
    base.alpha_composite(layer.filter(ImageFilter.GaussianBlur(width * 0.3)))


def app_image(W=1000, H=700):
    w, h = W * SS, H * SS
    base = gradient(w, h, (54, 34, 22), (186, 108, 46)).convert('RGBA')
    bokeh = blank((w, h))
    bd = ImageDraw.Draw(bokeh)
    for cx, cy, r, a in [(0.1, 0.18, 0.14, 34), (0.9, 0.25, 0.18, 28), (0.82, 0.08, 0.07, 30), (0.16, 0.9, 0.1, 22)]:
        bd.ellipse((cx * w - r * h, cy * h - r * h, cx * w + r * h, cy * h + r * h), fill=(255, 220, 170, a))
    base.alpha_composite(bokeh.filter(ImageFilter.GaussianBlur(h * 0.02)))
    d = ImageDraw.Draw(base)
    # TV on the wall
    tx0, ty0, tx1, ty1 = w * 0.22, h * 0.07, w * 0.78, h * 0.47
    soft_shadow(base, (tx0, ty0, tx1, ty1), h * 0.01, (0, h * 0.015), h * 0.02, 120)
    d = ImageDraw.Draw(base)
    d.rounded_rectangle((tx0, ty0, tx1, ty1), h * 0.012, fill=(16, 16, 18))
    screen = gradient(int(tx1 - tx0 - h * 0.02), int(ty1 - ty0 - h * 0.02), (30, 44, 66), (12, 16, 24))
    base.paste(screen, (int(tx0 + h * 0.01), int(ty0 + h * 0.01)))
    # sideboard
    d = ImageDraw.Draw(base)
    d.rectangle((0, h * 0.78, w, h), fill=(40, 24, 14))
    d.rectangle((w * 0.12, h * 0.70, w * 0.88, h * 0.80), fill=(120, 76, 42))
    d.rectangle((w * 0.12, h * 0.70, w * 0.88, h * 0.715), fill=(150, 98, 56))
    # soundbar
    bx, bw, bh = w * 0.14, w * 0.72, h * 0.085
    by = h * 0.70 - bh * 1.02
    draw_soundbar(base, bx, by, bw, bh, 'FM')
    waves(base, bx + bh * 0.2, by + bh / 2, bh * 0.9, bh * 0.55, 3, int(bh * 0.08), 190, 150, 210)
    waves(base, bx + bw - bh * 0.2, by + bh / 2, bh * 0.9, bh * 0.55, 3, int(bh * 0.08), 190, -30, 30)
    return base.convert('RGB')


def driver_image(S=1000):
    s = S * SS
    base = Image.new('RGBA', (s, s), (255, 255, 255, 255))
    bw, bh = s * 0.90, s * 0.12
    draw_soundbar(base, (s - bw) / 2, s * 0.44, bw, bh, 'WIFI')
    return base.convert('RGB')


COVER_COLORS = {
    'network': ((40, 70, 120), (10, 18, 36)),
    'radio': ((150, 80, 20), (30, 14, 6)),
    'bluetooth': ((20, 80, 160), (6, 16, 40)),
    'line_in': ((60, 110, 70), (10, 26, 14)),
    'line_in2': ((70, 120, 110), (10, 28, 26)),
    'optical': ((110, 50, 120), (24, 10, 30)),
}
COVER_TEXT = {'network': 'WIFI', 'radio': 'FM', 'bluetooth': 'BT', 'line_in': 'LINE', 'line_in2': 'LINE 2', 'optical': 'OPT'}


def cover(source, S=500):
    s = S * SS
    c1, c2 = COVER_COLORS[source]
    base = gradient(s, s, c1, c2).convert('RGBA')
    bw, bh = s * 1.3, s * 0.2
    draw_soundbar(base, (s - bw) / 2, s * 0.40, bw, bh, COVER_TEXT[source])
    return base.convert('RGB')


def save(img, path, size):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.resize(size, Image.LANCZOS).save(path, optimize=True)


app = app_image()
for name, size in {'small': (250, 175), 'large': (500, 350), 'xlarge': (1000, 700)}.items():
    save(app, os.path.join(ROOT, 'assets/images', name + '.png'), size)
drv = driver_image()
for name, px in {'small': 75, 'large': 500, 'xlarge': 1000}.items():
    save(drv, os.path.join(ROOT, 'drivers/speaker/assets/images', name + '.png'), (px, px))
for src in COVER_COLORS:
    save(cover(src), os.path.join(ROOT, 'assets/covers', src + '.png'), (500, 500))


def ui_font(size, bold=False):
    names = (['DejaVuSans-Bold.ttf', 'segoeuib.ttf', 'arialbd.ttf', 'C:/Windows/Fonts/segoeuib.ttf'] if bold
             else ['DejaVuSans.ttf', 'segoeui.ttf', 'arial.ttf', 'C:/Windows/Fonts/segoeui.ttf'])
    for name in names + ['/usr/share/fonts/truetype/dejavu/' + ('DejaVuSans-Bold.ttf' if bold else 'DejaVuSans.ttf')]:
        try:
            return ImageFont.truetype(name, int(size))
        except OSError:
            continue
    return ImageFont.load_default()


def widget_preview(dark, W=720, H=800):
    """Preview of the dashboard widget (widgets/remote/preview-*.png), drawn like the real widget."""
    k = 2
    w, h = W * k, H * k
    bg, fg, muted, chip = ((28, 28, 30), (242, 242, 247), (152, 152, 159), (44, 44, 46)) if dark \
        else ((255, 255, 255), (28, 28, 30), (138, 138, 142), (240, 240, 243))
    accent = (242, 154, 31)
    img = Image.new('RGBA', (w, h), bg + (255,))
    d = ImageDraw.Draw(img)
    u = w / 360  # widget pixels -> image pixels (widget is ~360 px wide)
    x0, y = 14 * u, 16 * u
    d.ellipse((x0, y + 4 * u, x0 + 8 * u, y + 12 * u), fill=(52, 199, 89))
    d.text((x0 + 14 * u, y - 1 * u), 'Garden', font=ui_font(15 * u, True), fill=fg)
    lw = 70 * u
    lcd(img, (w - x0 - lw, y - 3 * u, w - x0, y + 17 * u), 'TUNEIN')
    d = ImageDraw.Draw(img)
    y += 40 * u
    d.text((x0, y), 'Play Nostalgie', font=ui_font(16 * u, True), fill=fg)
    d.text((x0, y + 22 * u), 'TuneIn', font=ui_font(14 * u), fill=muted)
    y += 58 * u
    cx = x0
    f = ui_font(13 * u)
    for i, name in enumerate(['Network / streaming', 'FM radio', 'Bluetooth', 'Line in', 'Line in 2', 'Optical']):
        tw = d.textlength(name, font=f) + 20 * u
        if cx + tw > w - x0:
            cx, y = x0, y + 34 * u
        d.rounded_rectangle((cx, y, cx + tw, y + 28 * u), 10 * u, fill=accent if i == 0 else chip)
        d.text((cx + 10 * u, y + 6 * u), name, font=f, fill=(28, 28, 30) if i == 0 else fg)
        cx += tw + 6 * u
    y += 46 * u
    r = 20 * u
    for i in range(4):
        cxx = x0 + r + i * (2 * r + 8 * u) + (6 * u if i == 3 else 0)
        d.ellipse((cxx - r, y, cxx + r, y + 2 * r), fill=chip)
        c = (cxx, y + r)
        s = 7 * u
        if i == 0:
            d.rectangle((c[0] - s, c[1] - s, c[0] - s + 3 * u, c[1] + s), fill=fg)
            d.polygon([(c[0] + s, c[1] - s), (c[0] + s, c[1] + s), (c[0] - s + 3 * u, c[1])], fill=fg)
        elif i == 1:
            d.rectangle((c[0] - s, c[1] - s, c[0] - 2 * u, c[1] + s), fill=fg)
            d.rectangle((c[0] + 2 * u, c[1] - s, c[0] + s, c[1] + s), fill=fg)
        elif i == 2:
            d.polygon([(c[0] - s, c[1] - s), (c[0] - s, c[1] + s), (c[0] + s - 3 * u, c[1])], fill=fg)
            d.rectangle((c[0] + s - 3 * u, c[1] - s, c[0] + s, c[1] + s), fill=fg)
        else:
            d.polygon([(c[0] - s, c[1] - 3 * u), (c[0] - 3 * u, c[1] - 3 * u), (c[0] + 3 * u, c[1] - s),
                       (c[0] + 3 * u, c[1] + s), (c[0] - 3 * u, c[1] + 3 * u), (c[0] - s, c[1] + 3 * u)], fill=fg)
    sx0, sx1, sy = x0 + 4 * (2 * r + 8 * u) + 6 * u, w - x0, y + r
    d.rounded_rectangle((sx0, sy - 2 * u, sx1, sy + 2 * u), 2 * u, fill=chip)
    knob = sx0 + (sx1 - sx0) * 0.24
    d.rounded_rectangle((sx0, sy - 2 * u, knob, sy + 2 * u), 2 * u, fill=accent)
    d.ellipse((knob - 8 * u, sy - 8 * u, knob + 8 * u, sy + 8 * u), fill=accent)
    y += 2 * r + 16 * u
    d.line((x0, y, w - x0, y), fill=chip, width=max(1, int(u)))
    y += 12 * u
    d.text((x0, y), 'FAVOURITES', font=ui_font(12 * u), fill=muted)
    y += 22 * u
    cx = x0
    for i, name in enumerate(['Nostalgie Vlaanderen', 'Studio Brussel']):
        tw = d.textlength(name, font=f) + 20 * u
        d.rounded_rectangle((cx, y, cx + tw, y + 28 * u), 10 * u, fill=accent if i == 0 else chip)
        d.text((cx + 10 * u, y + 6 * u), name, font=f, fill=(28, 28, 30) if i == 0 else fg)
        cx += tw + 6 * u
    y += 38 * u
    d.rounded_rectangle((x0, y, w - x0, y + 32 * u), 10 * u, fill=chip)
    d.text((x0 + 10 * u, y + 8 * u), 'Search a station', font=f, fill=muted)
    y += 46 * u
    d.line((x0, y, w - x0, y), fill=chip, width=max(1, int(u)))
    y += 12 * u
    d.text((x0, y), 'PRESETS', font=ui_font(12 * u), fill=muted)
    y += 22 * u
    for n in range(1, 7):
        bx = x0 + (n - 1) * 46 * u
        d.rounded_rectangle((bx, y, bx + 40 * u, y + 30 * u), 10 * u, fill=chip)
        tw = d.textlength(str(n), font=f)
        d.text((bx + 20 * u - tw / 2, y + 7 * u), str(n), font=f, fill=fg)
    return img.convert('RGB').resize((W, H), Image.LANCZOS)


for mode in ('light', 'dark'):
    p = os.path.join(ROOT, 'widgets/remote', f'preview-{mode}.png')
    os.makedirs(os.path.dirname(p), exist_ok=True)
    widget_preview(mode == 'dark').save(p, optimize=True)

# --- icons (single colour, transparent background) ---
SOUNDBAR = '<rect x="4" y="27" width="56" height="12" rx="6"/><rect x="26" y="29.5" width="12" height="7" rx="1.5"/>'
ICONS = {
    'assets/icon.svg': f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><g fill="none" stroke="#000" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">{SOUNDBAR}<path d="M10 20q-4 -5 0 -10"/><path d="M54 20q4 -5 0 -10"/><path d="M18 47h28"/></g></svg>\n',
    'drivers/speaker/assets/icon.svg': f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><g fill="none" stroke="#000" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">{SOUNDBAR}<circle cx="11" cy="33" r="1.5"/><circle cx="53" cy="33" r="1.5"/></g></svg>\n',
    'assets/source.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M3 7h12v2H3zm0 4h12v2H3zm0 4h8v2H3zm14-6 4 4-4 4z"/></svg>\n',
    'assets/service.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-2 5 6 4-6 4Z"/></svg>\n',
    'assets/favorite.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 21l-1.5-1.3C5.4 15.1 2 12.1 2 8.4 2 5.4 4.4 3 7.4 3c1.7 0 3.4.8 4.6 2.1C13.2 3.8 14.9 3 16.6 3 19.6 3 22 5.4 22 8.4c0 3.7-3.4 6.7-8.5 11.3Z"/></svg>\n',
    'assets/preset.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 3l2.6 5.6 6.1.6-4.6 4.1 1.3 6L12 16.3 6.6 19.3l1.3-6L3.3 9.2l6.1-.6Z"/></svg>\n',
}
for rel, svg in ICONS.items():
    p = os.path.join(ROOT, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    open(p, 'w').write(svg)
print('artwork written')
