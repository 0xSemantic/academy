"""Build static/go/compat.json from wasm_results.json (the browser path, run under Node).
Snippets whose `go run` output itself varies between runs (map order, timing) are re-checked natively
several times; if any native run matches the interpreter output they count as passing."""
import json, os, subprocess, tempfile, sys, re
OUT = "/home/semantic/Documents/All Me/resume/December 2026/academy/static/go/compat.json"
res = json.load(open("wasm_results.json"))
corpus = {x["id"]: x for x in json.load(open("corpus.json"))}
env = dict(os.environ, GOCACHE=os.path.abspath("gocache"), GOTOOLCHAIN="local")
def native_runs(code, n=8):
    outs = set()
    with tempfile.TemporaryDirectory(dir="tmp") as d:
        open(d + "/main.go", "w").write(code); open(d + "/go.mod", "w").write("module p\n\ngo 1.22\n")
        subprocess.run(["go", "build", "-o", "p", "."], cwd=d, env=env, capture_output=True)
        for _ in range(n):
            try: outs.add(subprocess.run(["./p"], cwd=d, capture_output=True, text=True, timeout=20).stdout)
            except subprocess.TimeoutExpired: pass
    return outs
REASONS = [
    (r'"os/exec"', "Runs an external command (os/exec), which a browser cannot do."),
    (r'"testing"', "Measures allocations with the testing package, which the in-browser interpreter does not provide."),
    (r'runtime\.Stack', "Inspects goroutine stacks, which the in-browser interpreter does not reproduce."),
    (r'cap\(', "Prints slice capacities; the interpreter grows slices differently from the Go compiler."),
]
BY_ID = {
    "pc-L12#2": "Counts goroutines with runtime.NumGoroutine; the interpreter runs extra goroutines of its own, so the numbers differ.",
    "wg-L14#1": "Inspects goroutine stacks (runtime.Stack), which the in-browser interpreter does not reproduce.",
    "wg-L03#1": "Shows the typed-nil-in-an-interface gotcha, which the interpreter does not reproduce (it reports nil).",
    "appsec_3_api-L12#1": "Uses a recursive map type (a map whose values are the same map type), which the interpreter cannot build.",
    "customerio-089": "Includes a performance test that compiled Go passes but the interpreter is too slow for.",
    "dojo_5_backend-019.prompt#1": "Deliberately deadlocks: Go reports 'all goroutines are asleep', the browser runner stops it at the time limit instead.",
}
DEFAULT = "This example runs best in the official Go toolchain: the in-browser interpreter gives a different result here."
fails = []
for r in res:
    if r["ok"]: continue
    it = corpus[r["id"]]
    if it["kind"] == "snippet" and r.get("code") == 0:
        if r["stdout"] in native_runs(it["code"]):
            r["ok"] = True; continue
    reason = DEFAULT
    if "timeout" in (r.get("stderr") or ""):
        reason = "Takes longer than the in-browser time limit (the interpreter is slower than compiled Go)."
    for pat, why in REASONS:
        if re.search(pat, it["code"]): reason = why; break
    reason = BY_ID.get(r["id"], reason)
    fails.append({"id": r["id"], "kind": it["kind"], "bank": it["bank"], "hash": it.get("hash"), "reason": reason})
for kind in ("question", "snippet"):
    tot = sum(1 for r in res if r["kind"] == kind); ok = sum(1 for r in res if r["kind"] == kind and r["ok"])
    print(f"{kind}: {ok}/{tot} ({100*ok/tot:.1f}%)")
doc = {
    "about": "Go examples that do not match `go run` in the in-browser runner (yaegi). Snippet ids are <lesson id>#<n>: the n-th ```go block containing func main( in that lesson body (1-based); for code in other lesson fields the id is <lesson id>.<field>#<n>, for question text <question id>.<field>#<n>. hash = first 12 hex of SHA-1 of the trimmed code. Question ids are the bank question ids (solution + harness via GoRunner.test).",
    "runner": "yaegi v0.16.3 + Semantic Academy patches",
    "totals": {k: {"pass": sum(1 for r in res if r["kind"] == k and r["ok"]), "total": sum(1 for r in res if r["kind"] == k)} for k in ("question", "snippet")},
    "snippets": [f for f in fails if f["kind"] == "snippet"],
    "questions": [f for f in fails if f["kind"] == "question"],
}
json.dump(doc, open(OUT, "w"), indent=1)
print("failing:", [f["id"] for f in fails])
