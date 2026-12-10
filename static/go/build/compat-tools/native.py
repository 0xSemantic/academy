import json, os, subprocess, tempfile, concurrent.futures as cf
items = json.load(open("corpus.json"))
env = dict(os.environ, GOFLAGS="-mod=mod", GOCACHE=os.path.abspath("gocache"), GOTOOLCHAIN="local")
def run(it, rep):
    with tempfile.TemporaryDirectory(dir="tmp") as d:
        if it["kind"] == "question":
            open(d+"/solution.go","w").write(it["code"]); open(d+"/harness.go","w").write(it["harness"])
        else: open(d+"/main.go","w").write(it["code"])
        open(d+"/go.mod","w").write("module practice\n\ngo 1.22\n")
        try:
            p = subprocess.run(["go","run","."],capture_output=True,text=True,timeout=20,cwd=d,env=env)
            return {"stdout":p.stdout,"stderr":p.stderr.replace(d+"/",""),"code":p.returncode}
        except subprocess.TimeoutExpired: return {"stdout":"","stderr":"TIMEOUT","code":-1}
os.makedirs("tmp",exist_ok=True)
def both(it): return it["id"], run(it,0), run(it,1)
out = {}
with cf.ThreadPoolExecutor(12) as ex:
    for i,a,b in ex.map(both, items): out[i] = {"a":a,"b":b}
json.dump(out, open("native.json","w"))
import collections
c = collections.Counter()
for it in items:
    r = out[it["id"]]; a=r["a"]
    c[(it["kind"], a["code"]==0, a["stdout"]==r["b"]["stdout"])] += 1
print(c)
