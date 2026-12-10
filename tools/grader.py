"""Server-side grading for certification exams (used by issue_certs.py in the GitHub Action).

Ported from the private training app's runner.py so it gives the same results as the browser runners:
Python tests via an assert harness, JavaScript via node's vm (with a realm-independent deepEqual, like the
browser worker), SQL via sqlite3. Untrusted code always runs in a subprocess with a timeout. In CI, set
SANDBOX_CMD (for example "sudo -n unshare --net -- setpriv --reuid=65534 --regid=65534 --clear-groups --")
so submitted code runs as nobody with no network and cannot read the workspace or any secret."""
import json, os, shlex, shutil, sqlite3, subprocess, sys, tempfile

NODE = shutil.which("node") or "node"
SANDBOX = shlex.split(os.environ.get("SANDBOX_CMD", ""))
CLEAN_ENV = {"PATH": "/usr/local/bin:/usr/bin:/bin", "LANG": "C.UTF-8", "HOME": "/tmp"}

PY_HARNESS = r'''
import sys, json, traceback, io, ast, contextlib
__results = []
__ns = {}
__buf = io.StringIO()
def __short(v):
    r = repr(v)
    return r if len(r) <= 300 else r[:300] + "..."
try:
    with contextlib.redirect_stdout(__buf):
        exec(compile(open(sys.argv[1]).read(), "solution.py", "exec"), __ns)
except Exception:
    print(json.dumps({"fatal": traceback.format_exc(limit=3).replace(sys.argv[1], "solution.py"), "stdout": __buf.getvalue()[-3000:]})); sys.exit(0)
for t in json.load(open(sys.argv[2])):
    out = io.StringIO(); rec = {"test": t, "ok": False}
    try:
        tree = ast.parse(t)
        node = tree.body[0] if len(tree.body) == 1 else None
        with contextlib.redirect_stdout(out):
            if isinstance(node, ast.Assert) and isinstance(node.test, ast.Compare) and len(node.test.ops) == 1 and isinstance(node.test.ops[0], ast.Eq):
                g = dict(__ns)
                got = eval(compile(ast.Expression(node.test.left), "test", "eval"), g)
                exp = eval(compile(ast.Expression(node.test.comparators[0]), "test", "eval"), g)
                rec.update(call=ast.unparse(node.test.left), got=__short(got), expected=__short(exp), ok=(got == exp))
            else:
                exec(t, dict(__ns)); rec["ok"] = True
    except AssertionError as e:
        rec["error"] = "AssertionError " + str(e)
    except Exception as e:
        rec["error"] = type(e).__name__ + ": " + str(e)
    __results.append(rec)
print(json.dumps({"results": __results}))
'''

JS_HARNESS = r'''
const fs = require("fs"), vm = require("vm");
const code = fs.readFileSync(process.argv[2], "utf8"), tests = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
const tag = (x) => Object.prototype.toString.call(x);
function deepEqual(a, b, seen = new Map()) {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (seen.get(a) === b) return true; seen.set(a, b);
  const ta = tag(a), tb = tag(b); if (ta !== tb) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (ta === "[object Date]") return Object.is(a.getTime(), b.getTime());
  if (ta === "[object RegExp]") return String(a) === String(b);
  if (ta === "[object Map]") { if (a.size !== b.size) return false; for (const [k, v] of a) { if (!b.has(k) || !deepEqual(v, b.get(k), seen)) return false; } return true; }
  if (ta === "[object Set]") { if (a.size !== b.size) return false; outer: for (const v of a) { if (b.has(v)) continue; for (const w of b) if (deepEqual(v, w, seen)) continue outer; return false; } return true; }
  if (Array.isArray(a)) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i], seen)) return false; return true; }
  const ka = Object.keys(a), kb = Object.keys(b); if (ka.length !== kb.length) return false;
  for (const k of ka) { if (!Object.prototype.hasOwnProperty.call(b, k) || !deepEqual(a[k], b[k], seen)) return false; }
  return true;
}
let buf = "";
const ctx = { console: { log: (...a) => { buf += a.join(" ") + "\n"; } }, structuredClone, Map, Set, Math, JSON, Array, Object, Number, String, Date, Promise, BigInt, Symbol, Error, TypeError, RangeError };
vm.createContext(ctx);
const splitArgs = (t) => { const m = t.trim().match(/^expect\(([\s\S]*)\)\s*;?$/); if (!m) return null; const s = m[1]; let d = 0, q = null;
  for (let i = 0; i < s.length; i++) { const c = s[i]; if (q) { if (c === "\\") i++; else if (c === q) q = null; continue; }
    if (c === "'" || c === '"' || c === "`") q = c; else if ("([{".includes(c)) d++; else if (")]}".includes(c)) d--; else if (c === "," && d === 0) return [s.slice(0, i).trim(), s.slice(i + 1).trim()]; } return null; };
try { vm.runInContext(code, ctx, { filename: "solution.js", timeout: 5000 }); }
catch (e) { console.log(JSON.stringify({ fatal: String(e && e.message || e) })); process.exit(0); }
const results = [];
for (const t of tests) {
  const rec = { test: t, ok: false }; const parts = splitArgs(t);
  try {
    if (parts) { const got = vm.runInContext("(" + parts[0] + ")", ctx, { timeout: 5000 }), exp = vm.runInContext("(" + parts[1] + ")", ctx, { timeout: 5000 }); rec.ok = deepEqual(got, exp); }
    else { const r = vm.runInContext(t, ctx, { timeout: 5000 }); rec.ok = r !== false; }
  } catch (e) { rec.error = String(e && e.message || e); }
  results.push(rec);
}
console.log(JSON.stringify({ results }));
'''


def _run(cmd, files, timeout):
    d = tempfile.mkdtemp(prefix="grade-")
    try:
        os.chmod(d, 0o755)
        paths = []
        for name, content in files:
            p = os.path.join(d, name)
            with open(p, "w", encoding="utf-8") as f:
                f.write(content)
            os.chmod(p, 0o644)
            paths.append(p)
        full = SANDBOX + [x.format(*paths) for x in cmd]
        try:
            p = subprocess.run(full, capture_output=True, text=True, timeout=timeout, cwd=d, env=CLEAN_ENV)
        except subprocess.TimeoutExpired:
            return None, "timeout"
        lines = p.stdout.strip().splitlines()
        try:
            return json.loads(lines[-1]), None
        except Exception:
            return None, (p.stderr or p.stdout)[-500:]
    finally:
        shutil.rmtree(d, ignore_errors=True)


def run_python(code, tests, timeout=10):
    data, err = _run([sys.executable, "-I", "{0}", "{1}", "{2}"], [("h.py", PY_HARNESS), ("solution.py", code), ("tests.json", json.dumps(tests))], timeout)
    if not data or "fatal" in data:
        return 0, len(tests)
    r = data.get("results") or []
    return sum(1 for x in r if x.get("ok") is True), len(tests)


def run_js(code, tests, timeout=10):
    data, err = _run([NODE, "{0}", "{1}", "{2}"], [("harness.js", JS_HARNESS), ("solution.js", code), ("tests.json", json.dumps(tests))], timeout)
    if not data or "fatal" in data:
        return 0, len(tests)
    r = data.get("results") or []
    return sum(1 for x in r if x.get("ok") is True), len(tests)


def _norm(v):
    return round(v, 4) if isinstance(v, float) else v


def run_sql(query, schema, expected, ordered=True):
    """SQLite in-process is safe enough: an in-memory database, no extensions, no ATTACH of files, a progress-based time limit."""
    con = sqlite3.connect(":memory:")
    try:
        con.enable_load_extension(False)
    except Exception:
        pass
    import time
    deadline = time.time() + 10
    con.set_progress_handler(lambda: 1 if time.time() > deadline else 0, 10000)
    con.set_authorizer(lambda action, *a: sqlite3.SQLITE_DENY if action in (sqlite3.SQLITE_ATTACH, sqlite3.SQLITE_DETACH) else sqlite3.SQLITE_OK)
    try:
        con.executescript(schema)
        rows = [list(map(_norm, r)) for r in con.execute(query).fetchall()]
    except Exception:
        return 0, 1
    finally:
        try:
            con.close()
        except Exception:
            pass
    exp = [list(map(_norm, r)) for r in expected]
    ok = rows == exp if ordered else sorted(map(json.dumps, rows)) == sorted(map(json.dumps, exp))
    return int(ok), 1


def grade_code(q, answer):
    """Fraction of tests passed for a code or sql question. answer = {"l": lang, "c": code}."""
    if not isinstance(answer, dict):
        return 0.0
    code = str(answer.get("c") or "")[:60000]
    if not code.strip():
        return 0.0
    if q["type"] == "sql":
        p, t = run_sql(code, q.get("schema", ""), q.get("expected", []), q.get("ordered", True))
        return p / t if t else 0.0
    lang = answer.get("l")
    if q.get("langs"):
        if lang not in q["langs"] or lang not in ("python", "javascript"):
            return 0.0
        tests = q["langs"][lang].get("tests") or []
    else:
        lang = q.get("language", "python")
        if answer.get("l") not in (None, lang):
            return 0.0
        tests = q.get("tests") or []
    if not tests:
        return 0.0
    p, t = (run_python if lang == "python" else run_js)(code, tests)
    return p / t if t else 0.0
