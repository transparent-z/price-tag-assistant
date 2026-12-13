"""Score the synthetic-tag experiment.
1) Font check: the same 3 real tags, original photo vs. text re-printed in the synthetic font,
   under the 7 photo conditions. If outcomes agree, the font/artifact gap matters little.
2) Synthetic tags: outcome per promotion type and photo condition, and every wrong answer.
Usage: python synth_score.py <answers.csv> <answers_synth.csv> <real_res_dir> <synth_res_dir>
"""
import sys, json, pathlib, collections
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from score import load_answers, score

real_ans, syn_ans = load_answers(sys.argv[1]), load_answers(sys.argv[2])
real_dir, syn_dir = pathlib.Path(sys.argv[3]), pathlib.Path(sys.argv[4])
def rows(p):
    return [json.loads(l) for l in open(p, encoding="utf-8") if l.strip()]

# ---- 1) font check
conds = ["clear", "glare_mild", "glare_strong", "blur_mild", "blur_strong", "tilt", "dim"]
check = ["139187_0", "139188_0", "139195_0"]
pairs, agree = [], 0
for c in conds:
    real = {s["photo"]: s["outcome"] for s in score(real_ans, rows(real_dir / f"{c}.jsonl"))}
    syn = {s["photo"]: s["outcome"] for s in score(real_ans, rows(syn_dir / f"font_{c}.jsonl"))}
    for p in check:
        pairs.append((c, p, real[p], syn[p]))
        agree += real[p] == syn[p]
print(f"FONT CHECK: same outcome in {agree}/{len(pairs)} (photo, condition) pairs")
for c, p, a, b in pairs:
    if a != b:
        print(f"  differs: {c:13} {p}  real={a:9} synthetic-font={b}")

# ---- 2) synthetic tags
table = collections.defaultdict(lambda: collections.Counter())
wrong = []
summary = {}
for c in ["clear", "glare_mild", "blur_mild"]:
    s = score(syn_ans, rows(syn_dir / f"syn_{c}.jsonl"))
    for x in s:
        kind = syn_ans[x["photo"]]["promo"]
        table[(kind, c)][x["outcome"]] += 1
        if x["outcome"] == "wrong" or x["size_wrong"]:
            wrong.append((c, x["photo"], x["outcome"], x["got"], x["want"], x["status"][:70]))
    n = len(s)
    summary[c] = dict(n=n, correct=sum(x["outcome"] == "correct" for x in s), partial=sum(x["outcome"] == "partial" for x in s),
                      wrong=sum(x["outcome"] == "wrong" for x in s), size_wrong=sum(x["size_wrong"] for x in s),
                      rejected=sum(x["outcome"] == "rejected" for x in s))
print("\nSYNTHETIC TAGS (4 per promotion type)")
print("condition | n | correct | partial | wrong | size_wrong | rejected")
for c, v in summary.items():
    print(c, "|", " | ".join(str(v[k]) for k in ["n", "correct", "partial", "wrong", "size_wrong", "rejected"]))
kinds = sorted({k for k, _ in table})
print("\nper promotion type: correct+partial / wrong / rejected   (clear | glare_mild | blur_mild)")
for k in kinds:
    cells = []
    for c in ["clear", "glare_mild", "blur_mild"]:
        t = table[(k, c)]
        cells.append(f'{t["correct"] + t["partial"]}/{t["wrong"]}/{t["rejected"]}')
    print(f"  {k:16} " + "   ".join(cells))
print("\nWRONG ANSWERS:")
for w in wrong:
    print("  ", *w)
json.dump(dict(font_check=dict(agree=agree, total=len(pairs), pairs=pairs), summary=summary,
               per_type={f"{k}|{c}": dict(v) for (k, c), v in table.items()}, wrong=wrong),
          open(syn_dir / "synth_results.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
