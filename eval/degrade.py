"""Simulate photos taken by older adults: glare, hand-shake blur, tilt, dim light.
Usage: python degrade.py <input_dir> <output_dir>
Writes <output_dir>/<condition>/<photo>.jpg for every condition below.
"""
import sys, pathlib
import numpy as np
import cv2

def glare(img, strength, seed, peak=1.0):
    """Soft white highlight like store lights reflecting off the plastic shelf cover."""
    h, w = img.shape[:2]
    rng = np.random.default_rng(seed)
    cx = int(w * rng.uniform(0.45, 0.75))          # over the price / promo area
    cy = int(h * rng.uniform(0.35, 0.65))
    ax, ay = int(w * 0.16 * strength), int(h * 0.10 * strength)
    mask = np.zeros((h, w), np.uint8)
    cv2.ellipse(mask, (cx, cy), (ax, ay), rng.uniform(-30, 30), 0, 360, 255, -1)
    k = max(3, int(min(ax, ay) * 1.6) | 1)
    mask = cv2.GaussianBlur(mask, (k, k), 0)
    white = np.full_like(img, 255)
    alpha = (cv2.merge([mask] * 3).astype(np.float32) * peak).astype(np.uint16)
    return (img.astype(np.uint16) * (255 - alpha) // 255 + white.astype(np.uint16) * alpha // 255).astype(np.uint8)

def shake(img, length, seed):
    """Motion blur along a random direction (unsteady hands)."""
    rng = np.random.default_rng(seed)
    k = np.zeros((length, length), np.float32)
    k[length // 2, :] = 1
    rot = cv2.getRotationMatrix2D((length / 2 - 0.5, length / 2 - 0.5), rng.uniform(0, 180), 1)
    k = cv2.warpAffine(k, rot, (length, length))
    return cv2.filter2D(img, -1, k / k.sum())

def tilt(img, amount):
    """Phone not held parallel to the tag (perspective distortion)."""
    h, w = img.shape[:2]
    d = amount * w
    src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    dst = np.float32([[d, d * 0.4], [w - d * 0.2, 0], [w, h], [d * 0.6, h - d * 0.3]])
    return cv2.warpPerspective(img, cv2.getPerspectiveTransform(src, dst), (w, h), borderValue=(40, 40, 40))

def dim(img, seed):
    """Dark corner of the store: lower exposure plus sensor noise."""
    rng = np.random.default_rng(seed)
    lut = np.array([255 * (i / 255) ** 2.2 * 0.45 for i in range(256)], np.uint8)
    out = cv2.LUT(img, lut)
    noise = rng.normal(0, 12, img.shape).astype(np.int16)
    return np.clip(out.astype(np.int16) + noise, 0, 255).astype(np.uint8)

CONDITIONS = {
    "glare_mild":   lambda im, s: glare(im, 1.2, s, 0.8),
    "glare_strong": lambda im, s: glare(im, 2.0, s, 1.0),
    "blur_mild":    lambda im, s: shake(im, 9, s),
    "blur_strong":  lambda im, s: shake(im, 19, s),
    "tilt":         lambda im, s: tilt(im, 0.12),
    "dim":          lambda im, s: dim(im, s),
}

if __name__ == "__main__":
    src, dst = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
    photos = sorted(src.glob("*.jpg"))
    for name, fn in CONDITIONS.items():
        (dst / name).mkdir(parents=True, exist_ok=True)
        for i, p in enumerate(photos):
            img = cv2.imread(str(p))
            cv2.imwrite(str(dst / name / p.name), fn(img, i), [cv2.IMWRITE_JPEG_QUALITY, 92])
    print(f"{len(photos)} photos x {len(CONDITIONS)} conditions -> {dst}")
