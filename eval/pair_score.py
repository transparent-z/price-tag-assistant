"""Score the two-photo glare experiment as a user would shoot:
take photo A; if the app answers, stop; if not, take photo B of the same tag.
  one photo        : result of A alone
  retake, no merge : A if answered, else B on its own
  retake + merge   : A if answered, else B merged with A (v17)
Usage: python pair_score.py answers.csv <res_dir>
"""
import sys, json, pathlib, re
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from score import load_answers, score

answers = load_answers(sys.argv[1])
res = pathlib.Path(sys.argv[2])
rows = lambda f: {re.sub(r"_(A|B)$", "", pathlib.Path(json.loads(l)["image"]).stem): json.loads(l)
                  for l in open(res / f, encoding="utf-8") if l.strip()}

def outcomes(table):
    return {s["photo"]: s["outcome"] for s in score(answers, list(table.values()))}

table, report = [], {}
for level in ["mild", "strong"]:
    A, B, P = rows(f"single_{level}_A.jsonl"), rows(f"single_{level}_B.jsonl"), rows(f"pair_{level}.jsonl")
    oa, ob, op = outcomes(A), outcomes(B), outcomes(P)
    protocols = {
        "one photo": oa,
        "retake, no merge": {k: oa[k] if oa[k] != "rejected" else ob[k] for k in oa},
        "retake + merge": {k: oa[k] if oa[k] != "rejected" else op[k] for k in oa},
    }
    merged = sum(1 for k in oa if oa[k] == "rejected" and (P[k].get("fusion") or {}).get("ok"))
    tried = sum(1 for k in oa if oa[k] == "rejected" and P[k].get("fusion"))
    for name, o in protocols.items():
        n = len(o)
        row = dict(glare=level, protocol=name, answered=f'{sum(v in ("correct", "partial") for v in o.values())}/{n}',
                   correct=sum(v == "correct" for v in o.values()), partial=sum(v == "partial" for v in o.values()),
                   wrong=sum(v == "wrong" for v in o.values()), rejected=sum(v == "rejected" for v in o.values()))
        table.append(row)
    report[level] = dict(merge_attempted=tried, merge_succeeded=merged,
                         fusion=[dict(photo=k, **(P[k].get("fusion") or {})) for k in sorted(P) if oa[k] == "rejected"])

# different tags: A of one tag, then B of another tag. The merge must refuse.
W = rows("pair_wrongpair.jsonl")
wo = outcomes(W)
refused = [k for k, r in W.items() if r.get("fusion") and not r["fusion"]["ok"]]
accepted_merges = [k for k, r in W.items() if (r.get("fusion") or {}).get("ok")]
report["different_tags"] = dict(merge_attempted=sum(1 for r in W.values() if r.get("fusion")),
                                merge_refused=len(refused), merge_accepted=accepted_merges,
                                wrong_answers=sum(v == "wrong" for v in wo.values()),
                                reasons=[(k, W[k]["fusion"]) for k in sorted(W) if W[k].get("fusion")])

keys = list(table[0])
print(" | ".join(keys))
for t in table:
    print(" | ".join(str(t[k]) for k in keys))
print(json.dumps(report, ensure_ascii=False, indent=1))
json.dump(dict(table=table, report=report), open(res / "pair_results.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
