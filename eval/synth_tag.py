"""Make new price-tag photos from a real one: erase chosen text regions and print new text there.
The real photo keeps its paper, lighting, banner, barcode, plastic cover and perspective.
Usage: python synth_tag.py <real_dir> <out_dir>
"""
import sys, pathlib, json
import numpy as np
import cv2
from PIL import Image, ImageDraw, ImageFont, ImageFilter

FONTS = "/usr/share/fonts/opentype/noto/NotoSansCJK-{}.ttc"
TC = 3   # index of Traditional Chinese in the .ttc

def font(weight, size):
    return ImageFont.truetype(FONTS.format(weight), size, index=TC)

# Text regions of each real photo (pixels of the original 1477x1108 photo):
# box = (left, top, right, bottom) of the text to replace; align: where new text anchors.
TEMPLATES = {
    "139188_0": {   # yellow tag with red 促銷價 banner
        "banner_l":   dict(box=(330, 245, 600, 316), weight="Bold", align="left", fill="light"),
        "banner_r":   dict(box=(850, 245, 1112, 316), weight="Bold", align="left", fill="light"),
        "product":    dict(box=(268, 400, 950, 512), weight="Medium", align="left"),
        "size":       dict(box=(262, 528, 365, 574), weight="Regular", align="left"),
        "unit_price": dict(box=(262, 585, 512, 636), weight="Regular", align="left"),
        "extra":      dict(box=(262, 650, 700, 700), weight="Bold", align="left", blank=True, colour=(25, 25, 25)),
        "price":      dict(box=(812, 632, 1142, 826), weight="Black", align="right"),
    },
    "139187_0": {   # white tag with red banner and red promotion lines
        "banner":     dict(box=(525, 146, 968, 254), weight="Black", align="left", fill="light"),
        "product":    dict(box=(170, 284, 1205, 373), weight="Medium", align="left", pad=2, fill="bg", text_box=(170, 296, 1205, 373)),
        "product2":   dict(box=(172, 393, 625, 472), weight="Medium", align="left"),
        "spec":       dict(box=(170, 488, 936, 534), weight="Regular", align="left"),
        "promo1":     dict(box=(190, 648, 480, 720), weight="Bold", align="left"),
        "promo2":     dict(box=(190, 726, 593, 796), weight="Bold", align="left"),
        "avg_label":  dict(box=(880, 661, 1147, 715), weight="Bold", align="left"),
        "price":      dict(box=(922, 724, 1152, 912), weight="Black", align="right"),
    },
    "139195_0": {   # plain white tag, black price
        "product":    dict(box=(340, 403, 1003, 478), weight="Medium", align="left"),
        "size":       dict(box=(330, 520, 505, 557), weight="Regular", align="left"),
        "unit_price": dict(box=(330, 566, 583, 607), weight="Regular", align="left"),
        "extra":      dict(box=(705, 512, 1140, 560), weight="Bold", align="left", blank=True, colour=(30, 30, 30)),
        "price":      dict(box=(698, 603, 1147, 790), weight="Black", align="right", pad=4, grow=11),
    },
}

def erase(img, box, pad=10, fill="inpaint", grow=5):
    """Replace the old text with the paper behind it.
    Morphological closing (max then min filter) bigger than the strokes removes text that is
    darker than the paper, which gives the paper colour and lighting behind every letter."""
    l, t, r, b = box
    t0, b0, l0, r0 = t - pad, b + pad, l - pad, r + pad
    region = img[t0:b0, l0:r0].copy()
    k = max(15, int((b - t) * 0.8)) | 1
    op = cv2.MORPH_OPEN if fill == "light" else cv2.MORPH_CLOSE
    bg = cv2.morphologyEx(region, op, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
    bg = cv2.GaussianBlur(bg, (0, 0), k / 3)
    lum = lambda im: im.astype(np.float32) @ np.array([0.114, 0.587, 0.299], np.float32)
    darker = lum(bg) - lum(region)
    colour_diff = np.abs(region.astype(np.int16) - bg.astype(np.int16)).max(axis=2)
    if fill == "light":
        mask = ((-darker > 25) | (colour_diff > 60)).astype(np.uint8)
    else:
        mask = ((darker > 10) | (colour_diff > 35)).astype(np.uint8)
    inner = np.zeros_like(mask)
    inner[pad:-pad, pad:-pad] = 1                       # only inside the text box (+ a little)
    mask = cv2.dilate(mask * inner, np.ones((5, 5), np.uint8))
    ink = region[mask > 0]
    if len(ink):
        il = lum(ink[None])[0]
        pick = il >= np.percentile(il, 75) if fill == "light" else il <= np.percentile(il, 25)
        colour = np.median(ink[pick], axis=0)
    else:
        colour = np.array([30, 30, 30])
    if fill == "bg":   # next to a coloured banner: never treat the banner as text
        red = (region[..., 2].astype(np.int16) - region[..., 1].astype(np.int16)) > 60
        mask[red] = 0
    mask = cv2.dilate(mask, np.ones((grow, grow), np.uint8))
    if fill == "bg":   # paper estimate from the closing, so the banner colour cannot bleed in
        # closing takes the brightest nearby values: scale it down to the real paper level
        # and give it the same grain as the photo
        paper = (mask == 0) & ~red & (inner > 0)
        ratio = np.median(region[paper], axis=0) / np.maximum(np.median(bg[paper], axis=0), 1)
        grain = np.std(region[paper].astype(np.float32) - bg[paper].astype(np.float32) * ratio, axis=0)
        fillv = bg.astype(np.float32) * ratio + np.random.default_rng(0).normal(0, 1, bg.shape) * grain * 0.8
        soft = cv2.GaussianBlur(mask.astype(np.float32), (0, 0), 4)[..., None]
        soft = np.maximum(soft, (mask[..., None] > 0) * 1.0)
        region = (np.clip(fillv, 0, 255) * soft + region.astype(np.float32) * (1 - soft)).astype(np.uint8)
    else:              # fill from the surrounding paper so the patch follows the real lighting
        region = cv2.inpaint(region, mask * 255, 9, cv2.INPAINT_TELEA)
    region = cv2.GaussianBlur(region, (0, 0), 0.8) * (mask[..., None] > 0) + region * (mask[..., None] == 0)
    region = region.astype(np.uint8)
    img[t0:b0, l0:r0] = region
    return tuple(int(c) for c in colour[::-1])   # BGR -> RGB

def draw_text(img, box, text, weight, align, rgb):
    l, t, r, b = box
    h = b - t
    # fit the glyph height to the box, then shrink if the text is wider than the box
    size = int(h * 1.12)
    while size > 8:
        f = font(weight, size)
        x0, y0, x1, y1 = f.getbbox(text)
        if (y1 - y0) <= h and (x1 - x0) <= (r - l) * 1.02:
            break
        size -= 2
    layer = Image.new("L", (img.shape[1], img.shape[0]), 0)
    d = ImageDraw.Draw(layer)
    x0, y0, x1, y1 = f.getbbox(text)
    x = l - x0 if align == "left" else r - x1
    y = t + (h - (y1 - y0)) // 2 - y0
    d.text((x, y), text, font=f, fill=255)
    layer = layer.filter(ImageFilter.GaussianBlur(1.1))           # camera softness
    a = np.asarray(layer, np.float32)[..., None] / 255
    colour = np.array(rgb[::-1], np.float32)                      # RGB -> BGR
    img[:] = (img.astype(np.float32) * (1 - a) + colour * a).astype(np.uint8)

def make(real_dir, photo, fields):
    img = cv2.imread(str(pathlib.Path(real_dir) / f"{photo}.jpg"))
    tpl = TEMPLATES[photo]
    colours = {k: tpl[k]["colour"] if tpl[k].get("blank") else
               erase(img, tpl[k]["box"], tpl[k].get("pad", 10), tpl[k].get("fill", "inpaint"), tpl[k].get("grow", 5)) for k in fields}
    for k, text in fields.items():
        draw_text(img, tpl[k].get("text_box", tpl[k]["box"]), text, tpl[k]["weight"], tpl[k]["align"], colours[k])
    rng = np.random.default_rng(len(json.dumps(fields, ensure_ascii=False)))
    noise = rng.normal(0, 2.5, img.shape)
    img = np.clip(img.astype(np.float32) + noise, 0, 255).astype(np.uint8)
    return img

