"""Bar chart: tags answered correctly out of 9 per photo condition.
v14 (original) vs v16 (improved); v16 is split into full answers and partial answers
(printed price only). Usage: python chart.py v14_results.json v16_results.json out.png
"""
import sys, json
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

LABELS = {"clear": "Clear", "glare_mild": "Glare\n(mild)", "glare_strong": "Glare\n(strong)",
          "blur_mild": "Shake blur\n(mild)", "blur_strong": "Shake blur\n(strong)", "tilt": "Tilted", "dim": "Dim light"}
TEXT, TEXT2, GRID, SURFACE = "#191919", "#666666", "#e6e6e6", "#ffffff"
BLUE, ORANGE, AQUA = "#257de0", "#f47230", "#00b894"

def load(p):
    out = {}
    for r in json.load(open(p, encoding="utf-8"))["summary"]:
        out[r["condition"]] = (int(r["correct"].split("/")[0]), int(r.get("partial", 0)), int(r["wrong"]))
    return out

a, b, out = sys.argv[1:4]
old, new = load(a), load(b)
conds = [c for c in LABELS if c in old and c in new]

plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 13})
fig, ax = plt.subplots(figsize=(12, 5.4), dpi=200)
w, gap = 0.36, 0.03
for k, c in enumerate(conds):
    x0, x1 = k - (w + gap) / 2, k + (w + gap) / 2
    full0 = old[c][0]
    ax.bar(x0, full0, w, color=BLUE, zorder=3, label="v14: full answer" if k == 0 else None)
    ax.text(x0, full0 + 0.15, str(full0), ha="center", va="bottom", color=TEXT, fontsize=12)
    full1, part1 = new[c][0], new[c][1]
    ax.bar(x1, full1, w, color=ORANGE, zorder=3, label="v18: full answer" if k == 0 else None)
    if part1:
        ax.bar(x1, part1, w, bottom=full1, color=AQUA, zorder=3, edgecolor=SURFACE, linewidth=2,
               label="v18: printed price only" if k == 0 else None)
    total = full1 + part1
    ax.text(x1, total + 0.15, f"{full1}+{part1}" if part1 else str(full1), ha="center", va="bottom", color=TEXT, fontsize=12)
ax.set_xticks(range(len(conds)), [LABELS[c] for c in conds], color=TEXT)
ax.set_ylim(0, 9.9)
ax.set_yticks(range(0, 10, 3))
ax.set_ylabel("Tags answered correctly (of 9)", color=TEXT2)
ax.tick_params(colors=TEXT2, length=0)
ax.grid(axis="y", color=GRID, zorder=0)
for s in ax.spines.values():
    s.set_visible(False)
# a legend entry for the partial segment even if no condition used it
if not any(new[c][1] for c in conds):
    ax.bar(0, 0, 0, color=AQUA, label="v18: printed price only")
ax.legend(frameon=False, loc="lower left", bbox_to_anchor=(0, 1.0), ncol=3, labelcolor=TEXT, fontsize=12)
ax.set_title("Same 9 real price tags, photographed clearly and with simulated older-adult problems",
             loc="left", color=TEXT, fontsize=14, pad=44)
wrong = sum(old[c][2] + new[c][2] for c in conds)
note = ("No wrong prices in either version: every tag not answered was rejected with a request to retake."
        if wrong == 0 else f"Wrong answers: {wrong} (see score files).")
fig.text(0.01, 0.01, note, color=TEXT2, fontsize=11)
fig.tight_layout(rect=(0, 0.04, 1, 1))
fig.savefig(out)
print("wrote", out, "wrong =", wrong)
