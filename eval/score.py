"""Score app output (jsonl from run_app.js) against answers.csv.
Usage: python score.py answers.csv <label>=<results.jsonl> [...]
Each photo is one of: correct (both prices right), wrong (accepted but a price is wrong),
or rejected (the app asked the user to retake / check the tag).
"""
import sys, csv, json, pathlib, statistics, re

UNIT = {"mL": "mL", "g": "g", "sheet": "sheet", "piece": "piece"}

def load_answers(path):
    with open(path, encoding="utf-8") as f:
        return {r["photo_id"]: r for r in csv.DictReader(f)}

def close(a, b):
    return a is not None and b not in (None, "") and abs(float(a) - float(b)) < 0.01

def score(answers, rows):
    out = []
    for r in rows:
        pid = re.sub(r"_(A|B)$", "", pathlib.Path(r["image"]).stem)   # pair photos: <id>_A / <id>_B
        gt = answers[pid]
        p1 = close(r["cost1"], gt["cost1"]) if r["accepted"] else False
        p2 = close(r["cost2"], gt["cost2"]) if r["accepted"] else False
        size_shown = r["accepted"] and r["size"] not in ("", None)
        size_ok = size_shown and close(r["size"], gt["size"]) and r["unit"] == gt["unit"]
        size_wrong = size_shown and not size_ok
        partial = r.get("partial", False)
        if not r["accepted"]:
            outcome = "rejected"
        elif partial:   # only the printed price was claimed: judge the price of one item
            outcome = "partial" if p1 else "wrong"
            p2 = False
        else:
            outcome = "correct" if p1 and p2 else "wrong"
        out.append(dict(photo=pid, outcome=outcome, price1=p1, price2=p2, size=size_ok, size_wrong=size_wrong, seconds=r["seconds"], status=r["status"],
                        got=f'{r["cost1"]}/{r["cost2"]} {r["size"]}{r["unit"] or ""}' if r["accepted"] else "-",
                        want=f'{gt["cost1"]}/{gt["cost2"]} {gt["size"]}{gt["unit"]}'))
    return out

def summary(label, s):
    n = len(s)
    pct = lambda k: 100 * sum(x[k] for x in s) / n
    cnt = lambda o: sum(x["outcome"] == o for x in s)
    return dict(condition=label, n=n,
                correct=f'{cnt("correct")}/{n}', partial=cnt("partial"), wrong=cnt("wrong"), rejected=cnt("rejected"),
                coverage=f'{n - cnt("rejected")}/{n}',
                size_ok=sum(x["size"] for x in s), size_wrong=sum(x["size_wrong"] for x in s),
                mean_s=round(statistics.mean(x["seconds"] for x in s), 1),
                max_s=round(max(x["seconds"] for x in s), 1))

if __name__ == "__main__":
    answers = load_answers(sys.argv[1])
    table, details = [], []
    for arg in sys.argv[2:]:
        label, path = arg.split("=", 1)
        rows = [json.loads(l) for l in open(path, encoding="utf-8") if l.strip()]
        s = score(answers, rows)
        table.append(summary(label, s))
        details += [dict(condition=label, **x) for x in s]
    keys = list(table[0])
    print(" | ".join(keys))
    for t in table:
        print(" | ".join(str(t[k]) for k in keys))
    print()
    for d in details:
        if d["outcome"] not in ("correct",):
            print(f'{d["condition"]:>13} {d["photo"]:>9} {d["outcome"]:>8} got {d["got"]:<18} want {d["want"]:<18} {d["status"][:60]}')
    json.dump(dict(summary=table, details=details), open("results.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
