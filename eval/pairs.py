"""Simulate taking the same price tag twice from slightly different angles.
Shot A: glare at one spot. Shot B: small viewpoint change (homography) + glare at another spot.
Usage: python pairs.py <real_dir> <out_dir>
Writes <out_dir>/<level>/<photo>_A.jpg and _B.jpg for level in mild, strong.
"""
import sys, pathlib
import numpy as np
import cv2

def glare_at(img, cx, cy, strength, peak, angle):
    h, w = img.shape[:2]
    ax, ay = int(w * 0.16 * strength), int(h * 0.10 * strength)
    mask = np.zeros((h, w), np.uint8)
    cv2.ellipse(mask, (int(cx), int(cy)), (ax, ay), angle, 0, 360, 255, -1)
    k = max(3, int(min(ax, ay) * 1.6) | 1)
    mask = cv2.GaussianBlur(mask, (k, k), 0)
    a = cv2.merge([mask] * 3).astype(np.float32) / 255 * peak
    return (img.astype(np.float32) * (1 - a) + 255 * a).astype(np.uint8)

def move_camera(img, rng):
    """Small change of viewpoint: each corner moves by up to 5 % of the image size."""
    h, w = img.shape[:2]
    src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    jitter = rng.uniform(-0.05, 0.05, (4, 2)) * [w, h]
    dst = (src + jitter).astype(np.float32)
    H = cv2.getPerspectiveTransform(src, dst)
    return cv2.warpPerspective(img, H, (w, h), borderValue=(40, 40, 40))

LEVELS = {"mild": (1.2, 0.8), "strong": (2.0, 1.0)}

if __name__ == "__main__":
    src, dst = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
    for level, (strength, peak) in LEVELS.items():
        (dst / level).mkdir(parents=True, exist_ok=True)
        for i, p in enumerate(sorted(src.glob("*.jpg"))):
            rng = np.random.default_rng(1000 + i)
            img = cv2.imread(str(p))
            h, w = img.shape[:2]
            ax_ = rng.uniform(0.45, 0.70) * w            # glare in shot A, over the price / promo area
            ay_ = rng.uniform(0.35, 0.65) * h
            # in shot B the reflection has moved: 25-35 % of the width sideways
            shift = rng.uniform(0.25, 0.35) * w * (-1 if ax_ > 0.5 * w else 1)
            bx_ = float(np.clip(ax_ + shift, 0.2 * w, 0.8 * w))
            by_ = float(np.clip(ay_ + rng.uniform(-0.1, 0.1) * h, 0.3 * h, 0.7 * h))
            ang = rng.uniform(-30, 30)
            a = glare_at(img, ax_, ay_, strength, peak, ang)
            b = glare_at(move_camera(img, rng), bx_, by_, strength, peak, ang + rng.uniform(-15, 15))
            cv2.imwrite(str(dst / level / f"{p.stem}_A.jpg"), a, [cv2.IMWRITE_JPEG_QUALITY, 92])
            cv2.imwrite(str(dst / level / f"{p.stem}_B.jpg"), b, [cv2.IMWRITE_JPEG_QUALITY, 92])
    print("pairs written to", dst)
