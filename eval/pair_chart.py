"""Chart for the two-photo glare experiment.
Usage: python pair_chart.py res_dir/pair_results.json out.png
"""
import sys, json
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

TEXT, TEXT2, GRID = "#191919", "#666666", "#e6e6e6"
COLORS = {"one photo": "#257de0", "retake, no merge": "#f47230", "retake + merge": "#00b894"}
NAMES = {"one photo": "One photo", "retake, no merge": "Retake, no merge", "retake + merge": "Retake + merge (v18)"}
data = json.load(open(sys.argv[1], encoding="utf-8"))["table"]
levels = ["mild", "strong"]

plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 13})
fig, ax = plt.subplots(figsize=(8, 4.8), dpi=200)
w, gap = 0.26, 0.03
for i, proto in enumerate(COLORS):
    xs, ys = [], []
    for k, level in enumerate(levels):
        row = next(r for r in data if r["glare"] == level and r["protocol"] == proto)
        xs.append(k + (i - 1) * (w + gap))
        ys.append(int(row["answered"].split("/")[0]))
    ax.bar(xs, ys, w, color=COLORS[proto], label=NAMES[proto], zorder=3)
    for x, y in zip(xs, ys):
        ax.text(x, y + 0.15, str(y), ha="center", va="bottom", color=TEXT, fontsize=12)
ax.set_xticks(range(len(levels)), ["Mild glare", "Strong glare"], color=TEXT)
ax.set_ylim(0, 9.6)
ax.set_yticks(range(0, 10, 3))
ax.set_ylabel("Tags answered correctly (of 9)", color=TEXT2)
ax.tick_params(colors=TEXT2, length=0)
ax.grid(axis="y", color=GRID, zorder=0)
for s in ax.spines.values():
    s.set_visible(False)
ax.legend(frameon=False, loc="lower left", bbox_to_anchor=(0, 1.0), ncol=3, labelcolor=TEXT, fontsize=11)
ax.set_title("Two photos of the same tag from different angles", loc="left", color=TEXT, fontsize=14, pad=36)
wrong = sum(r["wrong"] for r in data)
fig.text(0.01, 0.01, "Wrong prices: 0 in every setting." if wrong == 0 else f"Wrong prices: {wrong}",
         color=TEXT2, fontsize=11)
fig.tight_layout(rect=(0, 0.04, 1, 1))
fig.savefig(sys.argv[2])
print("wrote", sys.argv[2], "wrong =", wrong)
