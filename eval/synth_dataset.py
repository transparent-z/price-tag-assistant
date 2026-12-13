"""Build the synthetic tag set: promotion types the real photos do not cover, printed on the
three real tag layouts, plus a font check (the real tags' own text re-printed in the synthetic font).
Usage: python synth_dataset.py <real_dir> <out_dir>
Writes <out_dir>/clear/*.jpg, <out_dir>/glare_mild/*.jpg, <out_dir>/blur_mild/*.jpg,
<out_dir>/fontcheck/<condition>/*.jpg and <out_dir>/answers_synth.csv
"""
import sys, csv, pathlib, random
import numpy as np
import cv2
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from synth_tag import make
import degrade

SINGLE = [("蜂蜜檸檬愛玉凍", 450, "g"), ("無糖綠茶", 600, "ml"), ("黑糖珍珠鮮奶茶", 330, "ml"),
          ("海鹽蘇打餅乾", 120, "g"), ("厚切洋芋片-原味", 130, "g"), ("冷壓椰子水", 330, "ml"),
          ("全麥吐司", 380, "g"), ("香辣牛肉風味麵", 95, "g")]
MULTI = [("鮮採蘋果汁/100%", "果汁/單一果汁", "富士蘋果/維生素C"), ("高纖燕麥飲/無糖", "穀物/燕麥奶", "燕麥/膳食纖維"),
         ("每日綜合堅果/原味", "堅果/綜合堅果", "腰果/杏仁/核桃"), ("濃醇鮮奶茶/大杯", "奶茶/鮮奶茶", "錫蘭紅茶/鮮乳")]

def unit_text(price, size, unit):
    u = "ml" if unit == "ml" else "g"
    return f"{price / size * 100:.2f}元/100{u}"

def gt_unit(unit):
    return "mL" if unit == "ml" else "g"

def scenarios(rng):
    out = []
    for k in range(4):
        name, size, unit = SINGLE[(k * 2) % len(SINGLE)]
        name2, size2, unit2 = SINGLE[(k * 2 + 1) % len(SINGLE)]
        P = rng.choice(range(25, 140))
        M = rng.choice(range(25, 120)); R = M + rng.choice([10, 12, 15, 20])
        fold = rng.choice([5, 6, 7])
        common = dict(product=name, size=f"{size}{unit}", unit_price=unit_text(P, size, unit))
        out += [
            ("Y_sale", "139188_0", dict(banner_l="促銷價", banner_r="促銷價", **common, price=str(P)),
             P, 2 * P, size, gt_unit(unit)),
            ("Y_member", "139188_0", dict(banner_l="會員價", banner_r="會員價", product=name, size=f"{size}{unit}",
             unit_price=unit_text(M, size, unit), extra=f"非會員價 {R}元", price=str(M)), R, 2 * R, size, gt_unit(unit)),
            ("Y_second", "139188_0", dict(banner_l="限時優惠", banner_r="限時優惠", **common, extra=f"第二件{fold}折", price=str(P)),
             P, round(P * (1 + fold / 10), 2), size, gt_unit(unit)),
            ("Y_bogo", "139188_0", dict(banner_l="買一送一", banner_r="買一送一", **common, extra="同品項買一送一", price=str(P)),
             P, P, size, gt_unit(unit)),
            ("Y_limit", "139188_0", dict(banner_l="促銷價", banner_r="促銷價", **common, extra="每人限購2件", price=str(P)),
             P, 2 * P, size, gt_unit(unit)),
            ("P_plain", "139195_0", dict(product=name2, size=f"{size2}{unit2}", unit_price=unit_text(P, size2, unit2), price=str(P)),
             P, 2 * P, size2, gt_unit(unit2)),
            ("P_member_black", "139195_0", dict(product=name2, size=f"{size2}{unit2}", unit_price=unit_text(M, size2, unit2),
             extra=f"會員價｜非會員 {R}元", price=str(M)), R, 2 * R, size2, gt_unit(unit2)),
        ]
        l1, l2, spec = MULTI[k]
        vol = rng.choice([400, 600, 950])
        Rb = rng.choice(range(10, 40)) * 2            # even, so averages are whole numbers
        Xb = Rb * 2 - rng.choice([4, 6, 8, 10])
        Rs = rng.choice(range(10, 25)) * 5            # multiple of 5: 0.8 R is whole
        Rg = rng.choice(range(15, 40)) * 2
        Rt = rng.choice(range(20, 60))
        base = dict(product=l1, product2=l2, spec=f"{spec} {vol}ml")
        out += [
            ("W_bundle", "139187_0", dict(banner="買多賺多", **base, promo1=f"單瓶{Rb}元", promo2=f"任二瓶{Xb}元",
             avg_label="平均一件", price=str(Xb // 2)), Rb, Xb, vol, "mL"),
            ("W_second", "139187_0", dict(banner="買多賺多", **base, promo1=f"單瓶{Rs}元", promo2="第二件6折",
             avg_label="平均一件", price=str(int(Rs * 0.8))), Rs, round(Rs * 1.6, 2), vol, "mL"),
            ("W_bogo", "139187_0", dict(banner="買一送一", **base, promo1=f"單瓶{Rg}元", promo2="買一送一",
             avg_label="平均一件", price=str(Rg // 2)), Rg, Rg, vol, "mL"),
            ("W_threshold", "139187_0", dict(banner="買多賺多", **base, promo1=f"單瓶{Rt}元", promo2="任三瓶9折",
             avg_label="三瓶平均", price=str(round(Rt * 0.9))), Rt, 2 * Rt, vol, "mL"),
        ]
    return out

FONTCHECK = [
    ("139188_0", dict(product="寒天冬瓜檸檬QQ", size="400g", unit_price="6.50元/100g", price="26")),
    ("139187_0", dict(product="每日C PLUS綜合果蔬/100%", product2="果/綜合果汁", spec="柳橙/蜜柑/莓果/葡萄/維生素A 800ml",
                      promo1="單瓶79元", promo2="任二瓶150元", price="75")),
    ("139195_0", dict(product="老媽拌麵-蒜香麻油", size="101g*3入", unit_price="42.58元/100g", price="129")),
]
REAL_ORDER = ["139187_0", "139188_0", "139189_0", "139192_0", "139193_0", "139194_0", "139195_0", "139196_0", "139197"]
CONDITIONS = ["glare_mild", "glare_strong", "blur_mild", "blur_strong", "tilt", "dim"]

if __name__ == "__main__":
    real, out = sys.argv[1], pathlib.Path(sys.argv[2])
    rng = random.Random(2026)
    rows = []
    for c in ["clear", "glare_mild", "blur_mild"]:
        (out / c).mkdir(parents=True, exist_ok=True)
    for n, (kind, photo, fields, c1, c2, size, unit) in enumerate(scenarios(rng)):
        pid = f"syn{n:03d}_{kind}"
        img = make(real, photo, fields)
        cv2.imwrite(str(out / "clear" / f"{pid}.jpg"), img, [cv2.IMWRITE_JPEG_QUALITY, 90])
        cv2.imwrite(str(out / "glare_mild" / f"{pid}.jpg"), degrade.CONDITIONS["glare_mild"](img, n), [cv2.IMWRITE_JPEG_QUALITY, 92])
        cv2.imwrite(str(out / "blur_mild" / f"{pid}.jpg"), degrade.CONDITIONS["blur_mild"](img, n), [cv2.IMWRITE_JPEG_QUALITY, 92])
        rows.append(dict(photo_id=pid, product=fields.get("product"), promo=kind, cost1=c1, cost2=c2, size=size, unit=unit,
                         note=" / ".join(f"{k}={v}" for k, v in fields.items())))
    # font check: the real tags' own text, re-printed in the synthetic font, under the same conditions
    for photo, fields in FONTCHECK:
        img = make(real, photo, fields)
        seed = REAL_ORDER.index(photo)
        (out / "fontcheck" / "clear").mkdir(parents=True, exist_ok=True)
        cv2.imwrite(str(out / "fontcheck" / "clear" / f"{photo}.jpg"), img, [cv2.IMWRITE_JPEG_QUALITY, 92])
        for c in CONDITIONS:
            (out / "fontcheck" / c).mkdir(parents=True, exist_ok=True)
            cv2.imwrite(str(out / "fontcheck" / c / f"{photo}.jpg"), degrade.CONDITIONS[c](img, seed), [cv2.IMWRITE_JPEG_QUALITY, 92])
    with open(out / "answers_synth.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    print(len(rows), "synthetic tags ->", out)
