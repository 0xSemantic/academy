/* Python runner worker (Pyodide). Ports exec_python, PY_HARNESS (run_python) and TRACER (trace_python) from runner.py. */
"use strict";
const PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v0.29.5/full/";

const HELPERS = String.raw`
import sys, io, json, ast, traceback, linecache, contextlib, types
_dumps = json.dumps
_loads = json.loads

def _register(name, code):
    linecache.cache[name] = (len(code), None, code.splitlines(True), name)

def _fmt_exc(e, skip=1, limit=None):
    tb = e.__traceback__
    for _ in range(skip):
        if tb is not None:
            tb = tb.tb_next
    return "".join(traceback.format_exception(type(e), e, tb, limit=limit))

class _Std:
    """No stdin (input() raises EOFError, like a subprocess with no input) and a fixed argv."""
    def __enter__(self):
        self.saved = (sys.stdin, sys.argv)
        sys.stdin = io.StringIO("")
        return self
    def __exit__(self, *a):
        sys.stdin, sys.argv = self.saved
        sys.settrace(None)
        return False

_NOTES = (
    ("can't start new thread", "Note: threads cannot start in the in-browser Python (WebAssembly has no threads here). Run this example locally to see the threads interleave."),
    ("does not support processes", "Note: the in-browser Python cannot start processes. Run this example locally."),
)

def _note(text):
    for k, v in _NOTES:
        if k in text:
            return text + "\n" + v + "\n"
    return text

class _Main:
    """Run user code in a real __main__ module so pickle and dataclasses can find its classes and functions."""
    def __init__(self, filename):
        self.mod = types.ModuleType("__main__")
        self.mod.__file__ = filename
    def __enter__(self):
        self.saved = sys.modules.get("__main__")
        sys.modules["__main__"] = self.mod
        return self.mod.__dict__
    def __exit__(self, *a):
        if self.saved is not None:
            sys.modules["__main__"] = self.saved
        return False

def tg_exec(code):
    _register("main.py", code)
    out, err = io.StringIO(), io.StringIO()
    rc = 0
    with _Std(), _Main("main.py") as g:
        sys.argv = ["main.py"]
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                exec(compile(code, "main.py", "exec"), g)
            except SystemExit as e:
                if e.code is None:
                    rc = 0
                elif isinstance(e.code, int):
                    rc = e.code
                else:
                    err.write(str(e.code) + "\n"); rc = 1
            except BaseException as e:
                err.write(_note(_fmt_exc(e, 1))); rc = 1
    return _dumps({"stdout": out.getvalue()[-20000:], "stderr": err.getvalue()[-6000:], "code": rc})

def _short(v):
    r = repr(v)
    return r if len(r) <= 300 else r[:300] + "..."

def tg_test(code, tests_json):
    tests = _loads(tests_json)
    _register("solution.py", code)
    results = []
    ns = {}
    buf = io.StringIO()
    with _Std():
        sys.argv = ["solution.py"]
        try:
            with contextlib.redirect_stdout(buf):
                exec(compile(code, "solution.py", "exec"), ns)
        except BaseException as e:
            return _dumps({"fatal": _fmt_exc(e, 1, 3), "stdout": buf.getvalue()[-3000:]})
        for t in tests:
            out = io.StringIO(); rec = {"test": t, "ok": False}
            try:
                tree = ast.parse(t)
                node = tree.body[0] if len(tree.body) == 1 else None
                with contextlib.redirect_stdout(out):
                    if isinstance(node, ast.Assert) and isinstance(node.test, ast.Compare) and len(node.test.ops) == 1 and isinstance(node.test.ops[0], ast.Eq):
                        g = dict(ns)
                        got = eval(compile(ast.Expression(node.test.left), "test", "eval"), g)
                        exp = eval(compile(ast.Expression(node.test.comparators[0]), "test", "eval"), g)
                        rec.update(call=ast.unparse(node.test.left), got=_short(got), expected=_short(exp), ok=bool(got == exp))
                        if not rec["ok"]: rec["error"] = "returned " + _short(got) + ", expected " + _short(exp)
                    else:
                        exec(t, dict(ns)); rec["ok"] = True
            except AssertionError as e:
                rec["error"] = "AssertionError " + str(e)
            except BaseException as e:
                rec["error"] = type(e).__name__ + ": " + str(e)
            if out.getvalue(): rec["stdout"] = out.getvalue()[-1500:]
            results.append(rec)
    return _dumps({"results": results, "stdout": buf.getvalue()[-3000:]})

def tg_trace(code):
    steps = []; out = io.StringIO(); MAX = 600
    def snap(v, depth=0):
        if isinstance(v, (int, float, bool, type(None))):
            if isinstance(v, float) and v != v: return "nan"
            if isinstance(v, float) and v in (float("inf"), float("-inf")): return repr(v)
            if isinstance(v, int) and not isinstance(v, bool) and abs(v) > 2 ** 53: return repr(v)
            return v
        if isinstance(v, str): return v if len(v) < 120 else v[:120] + "..."
        if depth > 2: return repr(v)[:80]
        if isinstance(v, (list, tuple)): return [snap(x, depth + 1) for x in list(v)[:40]] + (["..."] if len(v) > 40 else [])
        if isinstance(v, (set, frozenset)): return {"set": [snap(x, depth + 1) for x in list(v)[:40]]}
        if isinstance(v, dict): return {str(k)[:40]: snap(x, depth + 1) for k, x in list(v.items())[:40]}
        return repr(v)[:120]
    def tracer(frame, event, arg):
        if frame.f_code.co_filename != "<user>": return tracer
        if len(steps) >= MAX: raise RuntimeError("Stopped after 600 steps (loop too long for the visualiser; try a smaller input)")
        if event in ("line", "return", "exception"):
            loc = {k: snap(v) for k, v in frame.f_locals.items() if not k.startswith("__") and not isinstance(v, (types.ModuleType, types.FunctionType, type))}
            st = {"line": frame.f_lineno, "func": frame.f_code.co_name, "event": event, "locals": loc, "stdout": out.getvalue()[-2000:]}
            if event == "return": st["ret"] = snap(arg)
            if event == "exception": st["exc"] = repr(arg[1])[:200]
            depth = 0; f = frame
            while f and f.f_code.co_filename == "<user>": depth += 1; f = f.f_back
            st["depth"] = depth; steps.append(st)
        return tracer
    err = None
    with _Std(), _Main("<user>") as g:
        try:
            c = compile(code, "<user>", "exec")
            with contextlib.redirect_stdout(out):
                sys.settrace(tracer)
                try: exec(c, g)
                finally: sys.settrace(None)
        except BaseException as e:
            err = type(e).__name__ + ": " + str(e)
    return _dumps({"steps": steps, "stdout": out.getvalue()[-5000:], "error": err}, default=repr)
`;

let pyodide = null, helpers = null, loading = null, jspi = false;
const post = (m) => self.postMessage(m);

function ensurePy() {
  if (helpers) return Promise.resolve();
  if (!loading) {
    loading = (async () => {
      post({ type: "status", msg: "Loading Python runtime (first run downloads about 10 MB)..." });
      importScripts(PYODIDE_URL + "pyodide.js");
      pyodide = await self.loadPyodide({ indexURL: PYODIDE_URL, stdout: () => { }, stderr: () => { } });
      const d = pyodide.globals.get("dict");
      helpers = d(); d.destroy();
      pyodide.runPython(HELPERS, { globals: helpers });
      try { jspi = typeof WebAssembly.Suspending === "function" && typeof helpers.get("tg_exec").callPromising === "function"; } catch (e) { jspi = false; }
    })();
    loading.catch(() => { loading = null; });
  }
  return loading;
}

/* Stdlib pieces Pyodide ships as separate packages that loadPackagesFromImports does not map from the import name. */
const EXTRA = [[/\b(hashlib|hmac)\b/, "hashlib"], [/\bzoneinfo\b/, "tzdata"], [/\bssl\b/, "ssl"], [/\blzma\b/, "lzma"]];
async function loadImports(src) {
  let loaded = false;
  const extra = EXTRA.filter(([re, pkg]) => re.test(src) && !pyodide.loadedPackages[pkg]).map(([, pkg]) => pkg);
  if (extra.length) {
    loaded = true;
    post({ type: "status", msg: "Loading Python packages: " + extra.join(", ") + "..." });
    try { await pyodide.loadPackage(extra, { messageCallback: () => { }, errorCallback: () => { } }); } catch (e) { /* surfaces as an error when the code runs */ }
  }
  try {
    await pyodide.loadPackagesFromImports(src, {
      messageCallback: (t) => {
        if (/^Loading /.test(t)) { loaded = true; post({ type: "status", msg: "Loading Python packages: " + t.replace(/^Loading /, "").slice(0, 120) + "..." }); }
      },
      errorCallback: () => { },
    });
  } catch (e) { /* syntax errors and missing packages surface when the code runs */ }
  if (loaded) post({ type: "status", msg: null });
}

function isFatal(e) {
  return !!(e && (e.pyodide_fatal_error || /fatal error|Maximum call stack|memory access out of bounds|unreachable/i.test(String(e.message || e))));
}

self.onmessage = async (ev) => {
  const m = ev.data || {};
  try {
    await ensurePy();
    post({ type: "status", msg: null });
    if (m.kind === "preload") { post({ type: "started", id: m.id }); post({ type: "result", id: m.id, result: true }); return; }
    let src = m.code || "";
    if (m.kind === "test") { try { src += "\n" + JSON.parse(m.tests || "[]").join("\n"); } catch (e) { /* ignore */ } }
    await loadImports(m.code || "");
    if (m.kind === "test") await loadImports(src);
    post({ type: "started", id: m.id });
    const name = { exec: "tg_exec", test: "tg_test", trace: "tg_trace" }[m.kind];
    if (!name) throw new Error("unknown job " + m.kind);
    const fn = helpers.get(name);
    const args = m.kind === "test" ? [m.code, m.tests || "[]"] : [m.code];
    let out;
    try {
      // With JS Promise Integration (current Chrome), callPromising lets asyncio.run() and other blocking calls work.
      out = jspi && m.kind !== "trace" ? await fn.callPromising(...args) : fn(...args);
    } finally { fn.destroy(); }
    post({ type: "result", id: m.id, result: JSON.parse(out) });
  } catch (e) {
    const dead = !helpers || isFatal(e);
    const text = !helpers
      ? "Could not load the Python runtime (" + String(e && e.message || e).slice(0, 300) + "). Check your connection and run again."
      : "The Python runtime crashed (" + String(e && e.message || e).split("\n").slice(-3).join(" ").slice(0, 400) + "). It restarts on the next run.";
    post({ type: "fail", id: m.id, error: text, dead });
    if (dead) { try { self.close(); } catch (x) { /* closing */ } }
  }
};
