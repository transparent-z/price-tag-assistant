"""Synthetic tags: outcome per promotion type (clear + mild glare + mild blur together, 12 photos each).
Usage: python synth_chart.py synth_results.json out.png
"""
import sys, json, collections
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager

font_manager.fontManager.addfont("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc")
plt.rcParams.update({"font.family": ["Noto Sans CJK JP", "DejaVu Sans"], "font.size": 12})
TEXT, TEXT2, GRID, SURFACE = "#191919", "#666666", "#e6e6e6", "#ffffff"
OUTCOMES = [("correct", "Full answer, right", "#257de0"), ("partial", "1-item price only, right", "#00b894"),
            ("rejected", "Asked to retake / check", "#c8c8c8"), ("wrong", "Wrong", "#e34948")]
NAMES = {"Y_sale": "Sale price", "P_plain": "Plain price", "W_bundle": "Multi-buy (2 for X)",
         "Y_second": "2nd item % off (yellow)", "W_second": "2nd item % off (white)",
         "Y_bogo": "Buy 1 get 1 (yellow)", "W_bogo": "Buy 1 get 1 (white)", "W_threshold": "3 items 10% off",
         "Y_limit": "Purchase limit", "Y_member": "Member price", "P_member_black": "Member price, black digits"}
data = json.load(open(sys.argv[1], encoding="utf-8"))["per_type"]
tot = collections.defaultdict(collections.Counter)
for key, counts in data.items():
    kind, _ = key.split("|")
    tot[kind].update(counts)
kinds = [k for k in NAMES if k in tot]
fig, ax = plt.subplots(figsize=(10, 6.2), dpi=200)
for i, k in enumerate(kinds):
    left = 0
    for key, label, colour in OUTCOMES:
        v = tot[k][key]
        if v:
            ax.barh(i, v, left=left, color=colour, edgecolor=SURFACE, linewidth=2, height=0.62, zorder=3)
            if v >= 1:
                ax.text(left + v / 2, i, str(v), ha="center", va="center", fontsize=11,
                        color="#ffffff" if key in ("correct", "wrong") else TEXT)
        left += v
ax.set_yticks(range(len(kinds)), [NAMES[k] for k in kinds], color=TEXT)
ax.invert_yaxis()
ax.set_xlim(0, 12)
ax.set_xticks(range(0, 13, 3))
ax.set_xlabel("Synthetic tags (4 per type x clear, mild glare, mild blur)", color=TEXT2)
ax.tick_params(colors=TEXT2, length=0)
ax.grid(axis="x", color=GRID, zorder=0)
for s in ax.spines.values():
    s.set_visible(False)
for key, label, colour in OUTCOMES:
    ax.barh(0, 0, color=colour, label=label)
ax.legend(frameon=False, loc="lower left", bbox_to_anchor=(0, 1.0), ncol=2, labelcolor=TEXT, fontsize=11)
ax.set_title("Synthetic tags: promotion types not in the 9 real photos", loc="left", color=TEXT, fontsize=14, pad=52)
fig.tight_layout()
fig.savefig(sys.argv[2])
print("wrote", sys.argv[2])
