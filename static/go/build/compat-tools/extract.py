import json, glob, re, hashlib, os, sys
BANKS = "/home/semantic/Documents/All Me/resume/December 2026/training-ground/banks"
FENCE = re.compile(r'```(?:go|golang)[^\n]*\n(.*?)```', re.S)
def h(code): return hashlib.sha1(code.strip().encode()).hexdigest()[:12]
items = []; seen = set()
for f in sorted(glob.glob(BANKS + "/*.json")):
    bank = os.path.basename(f)[:-5]; b = json.load(open(f))
    for q in b.get("questions", []):
        g = (q.get("langs") or {}).get("go")
        if g is None and q.get("language") == "go": g = q
        if g and g.get("solution") and g.get("harness"):
            items.append({"id": q["id"], "kind": "question", "bank": bank, "code": g["solution"], "harness": g["harness"]})
    def walk(o, base):
        if isinstance(o, str):
            n = 0
            for m in FENCE.finditer(o):
                c = m.group(1)
                if "func main(" in c:
                    n += 1
                    sid = f"{base}#{n}"
                    items.append({"id": sid, "kind": "snippet", "bank": bank, "hash": h(c), "code": c})
        elif isinstance(o, dict):
            for k, v in o.items(): walk(v, base + ("." + k if k not in ("body",) else ""))
        elif isinstance(o, list):
            for v in o: walk(v, base)
    for l in b.get("lessons", []): walk(l, l["id"])
    for q in b.get("questions", []):
        for k in ("prompt", "explanation", "guide", "alternatives", "pitfall"):
            if k in q: walk(q[k], q["id"] + "." + k)
ids = [i["id"] for i in items]
dups = {x for x in ids if ids.count(x) > 1}
print(len(items), sum(i["kind"] == "question" for i in items), sum(i["kind"] == "snippet" for i in items), "dups", list(dups)[:10])
json.dump(items, open("corpus.json", "w"))
