/* Semantic Academy: in-browser code runners (Python via Pyodide, JavaScript, SQLite via sql.js, Go via window.GoRunner).
   Classic script. Exposes window.Runners. Result shapes match training-ground/runner.py so the existing UI renders them unchanged.
   Every language runs in a Web Worker that is created lazily and terminated on timeout. */
(function () {
  "use strict";
  if (window.Runners) return;

  const SRC = (document.currentScript && document.currentScript.src) || new URL("static/runners.js", location.href).href;
  const BASE = SRC.replace(/[^/]*$/, ""); // .../static/
  const LIMITS = { python: 10000, javascript: 5000, sql: 10000, go: 60000 };
  const LOAD_LIMIT = 180000; // runtime download + start, not counted in the execution limit

  /* ---------------- status ---------------- */
  const listeners = [];
  const statusNow = {};
  function emit(lang, msg) {
    if (statusNow[lang] === msg) return;
    statusNow[lang] = msg;
    for (const cb of listeners.slice()) { try { cb(lang, msg); } catch (e) { /* listener errors are not ours */ } }
  }

  /* ---------------- worker host ----------------
     One worker per language (or a fresh one per job when keepWarm is false). Jobs are serialised.
     Worker protocol (worker -> page):
       {type:"status", msg}           runtime is downloading / loading packages (msg null when done)
       {type:"started", id}           execution begins now: the time limit starts here
       {type:"result", id, result, dead?}  finished; dead means the worker cannot be reused
       {type:"fail", id, error, dead?}     the runtime could not start or crashed */
  function Host(lang, file, keepWarm) {
    this.lang = lang; this.file = file; this.keepWarm = keepWarm;
    this.worker = null; this.queue = Promise.resolve(); this.seq = 0; this.job = null;
  }
  Host.prototype.kill = function () {
    if (this.worker) { try { this.worker.terminate(); } catch (e) { /* already gone */ } }
    this.worker = null; emit(this.lang, null);
  };
  Host.prototype.spawn = function () {
    const w = new Worker(BASE + "workers/" + this.file);
    w.onmessage = (ev) => this.onMessage(w, ev.data || {});
    w.onerror = (ev) => {
      if (ev && ev.preventDefault) ev.preventDefault();
      if (w !== this.worker) return;
      this.kill();
      if (this.job) this.job.finish(this.job.fail("The " + this.lang + " runner crashed" + (ev && ev.message ? ": " + ev.message : "") + ". Run again to restart it."));
    };
    w.onmessageerror = () => { };
    this.worker = w;
    return w;
  };
  Host.prototype.onMessage = function (w, m) {
    if (w !== this.worker) return;
    const job = this.job;
    if (m.type === "status") { emit(this.lang, m.msg || null); return; }
    if (!job || m.id !== job.id) return;
    if (m.type === "started") { emit(this.lang, null); job.start(); return; }
    if (m.type === "result" || m.type === "fail") {
      if (m.dead || !this.keepWarm) this.kill(); else emit(this.lang, null);
      job.finish(m.type === "result" ? m.result : job.fail(m.error || "The runner failed to start."));
    }
  };
  /* msg: payload for the worker; limitMs: execution limit; fail(text): builds the language's error result shape;
     timeout(): builds the timeout result. */
  Host.prototype.call = function (msg, limitMs, fail, timeout) {
    const run = () => new Promise((resolve) => {
      const id = ++this.seq;
      let timer = null, done = false;
      const job = {
        id, fail,
        finish: (r) => { if (done) return; done = true; clearTimeout(timer); this.job = null; resolve(r); },
        start: () => { clearTimeout(timer); timer = setTimeout(() => { this.kill(); job.finish(timeout()); }, limitMs); },
      };
      this.job = job;
      try {
        const w = this.worker || this.spawn();
        timer = setTimeout(() => { this.kill(); job.finish(fail("Could not start the " + this.lang + " runtime in time. Check your connection and run again.")); }, LOAD_LIMIT);
        w.postMessage(Object.assign({ id }, msg));
      } catch (e) {
        this.kill();
        job.finish(fail("Could not start the " + this.lang + " runner: " + (e && e.message || e)));
      }
    });
    const p = this.queue.then(run, run);
    this.queue = p.then(() => { }, () => { });
    return p;
  };

  const hosts = {
    python: new Host("python", "py.worker.js", true),
    javascript: new Host("javascript", "js.worker.js", false),
    sql: new Host("sql", "sql.worker.js", true),
  };
  const secs = (ms) => Math.round(ms / 1000);

  /* ---------------- Python ---------------- */
  function pyExec(code) {
    const L = LIMITS.python;
    return hosts.python.call({ kind: "exec", code: String(code) }, L,
      (t) => ({ stdout: "", stderr: t, code: -1 }),
      () => ({ stdout: "", stderr: `Timed out after ${secs(L)}s`, code: -1 }));
  }
  function pyTest(code, tests) {
    const L = LIMITS.python; tests = tests || [];
    return hosts.python.call({ kind: "test", code: String(code), tests: JSON.stringify(tests) }, L,
      (t) => ({ passed: 0, total: tests.length, results: [], error: t }),
      () => ({ passed: 0, total: tests.length, results: [], error: `Timed out after ${secs(L)}s (infinite loop or too slow?)` }))
      .then((d) => {
        if (!d || d.passed !== undefined) return d;
        if (d.fatal !== undefined) return { passed: 0, total: tests.length, results: [], error: d.fatal, stdout: d.stdout };
        const r = d.results || [];
        return { passed: r.filter((x) => x.ok).length, total: r.length, results: r, stdout: d.stdout || null };
      });
  }
  function pyTrace(code) {
    const L = LIMITS.python;
    return hosts.python.call({ kind: "trace", code: String(code) }, L,
      (t) => ({ steps: [], stdout: "", error: t }),
      () => ({ steps: [], error: `Timed out after ${secs(L)}s` }));
  }

  /* ---------------- JavaScript ---------------- */
  function jsExec(code) {
    const L = LIMITS.javascript;
    return hosts.javascript.call({ kind: "exec", code: String(code) }, L,
      (t) => ({ stdout: "", stderr: t, code: -1 }),
      () => ({ stdout: "", stderr: `Timed out after ${secs(L)}s`, code: -1 }));
  }
  function jsTest(code, tests) {
    const L = LIMITS.javascript; tests = tests || [];
    return hosts.javascript.call({ kind: "test", code: String(code), tests }, L,
      (t) => ({ passed: 0, total: tests.length, results: [], error: t }),
      () => ({ passed: 0, total: tests.length, results: [], error: `Timed out after ${secs(L)}s (infinite loop?)` }))
      .then((d) => {
        if (!d || d.passed !== undefined) return d;
        if (d.fatal !== undefined) return { passed: 0, total: tests.length, results: [], error: d.fatal, stdout: d.stdout };
        const r = d.results || [];
        return { passed: r.filter((x) => x.ok).length, total: r.length, results: r, stdout: d.stdout || null };
      });
  }

  /* ---------------- SQL ---------------- */
  function sqlExec(script, schema) {
    const L = LIMITS.sql;
    return hosts.sql.call({ kind: "exec", code: String(script), schema: schema || "" }, L,
      (t) => ({ results: [], error: t }),
      () => ({ results: [], error: `Timed out after ${secs(L)}s (a query that never ends? Check recursive CTEs for a stop condition)` }));
  }
  function sqlTest(query, schema, expected, ordered) {
    const L = LIMITS.sql;
    return hosts.sql.call({ kind: "test", code: String(query), schema: schema || "", expected: expected || [], ordered: ordered !== false }, L,
      (t) => ({ passed: 0, total: 1, results: [], error: t }),
      () => ({ passed: 0, total: 1, results: [], error: `Timed out after ${secs(L)}s (a query that never ends? Check recursive CTEs for a stop condition)` }));
  }

  /* ---------------- Go (delegates to window.GoRunner from static/go/gorunner.js) ---------------- */
  const GO_EXEC_MSG = "The in-browser Go runner is not available yet. Read the code and the expected output in the lesson; the Python and JavaScript versions run here.";
  const GO_TEST_MSG = "The in-browser Go runner is not available yet. Read the reference solution and the tests; the Python and JavaScript versions of this question run here.";
  let goScript = null;
  function loadGo() {
    if (window.GoRunner) return Promise.resolve(window.GoRunner);
    if (!goScript) {
      goScript = new Promise((resolve) => {
        const s = document.createElement("script");
        s.src = BASE + "go/gorunner.js"; s.async = true;
        s.onload = () => resolve(window.GoRunner || null);
        s.onerror = () => resolve(null);
        (document.head || document.documentElement).appendChild(s);
      });
    }
    return goScript.then((g) => g || window.GoRunner || null);
  }
  async function goReady() {
    const G = await loadGo();
    if (!G || (typeof G.run !== "function" && typeof G.test !== "function")) return null;
    if (typeof G.ready === "function") {
      emit("go", "Loading the Go runner (first run downloads the toolchain)...");
      try { await G.ready(); } finally { emit("go", null); }
    }
    return G;
  }
  function withLimit(p, ms, onTimeout) {
    let t;
    return Promise.race([p, new Promise((res) => { t = setTimeout(() => res(onTimeout()), ms); })]).finally(() => clearTimeout(t));
  }
  const normOut = (r) => ({ stdout: String((r && r.stdout) || ""), stderr: String((r && r.stderr) || ""), code: r && typeof r.code === "number" ? r.code : 0 });
  async function goExec(code) {
    code = String(code);
    if (!code.includes("func main(")) {
      return { stdout: "", stderr: "Go programs need `package main` and `func main()` to run. Add a main that calls your function and prints the result.", code: 1 };
    }
    try {
      const G = await goReady();
      if (!G || typeof G.run !== "function") return { stdout: "", stderr: GO_EXEC_MSG, code: -1, unavailable: true };
      const L = LIMITS.go;
      const r = await withLimit(Promise.resolve(G.run(code)), L, () => ({ stdout: "", stderr: `Timed out after ${secs(L)}s`, code: -1 }));
      const o = normOut(r);
      return { stdout: o.stdout.slice(-20000), stderr: o.stderr.slice(-6000), code: o.code };
    } catch (e) {
      return { stdout: "", stderr: GO_EXEC_MSG + (e && e.message ? " (" + e.message + ")" : ""), code: -1, unavailable: true };
    }
  }
  /* Fallback when GoRunner has run() but no test(): merge solution + harness into one package main program. */
  function mergeGo(code, harness) {
    const imports = new Set();
    const strip = (src) => {
      src = src.replace(/^\s*package\s+\w+\s*;?\s*$/m, "");
      src = src.replace(/^\s*import\s*\(([\s\S]*?)\)\s*$/gm, (_, body) => {
        body.split("\n").map((l) => l.replace(/\/\/.*$/, "").trim()).filter(Boolean).forEach((l) => imports.add(l)); return "";
      });
      src = src.replace(/^\s*import\s+((?:[\w.]+\s+)?"[^"]+")\s*;?\s*$/gm, (_, spec) => { imports.add(spec.trim()); return ""; });
      return src;
    };
    const a = strip(code), b = strip(harness);
    return "package main\n\n" + (imports.size ? "import (\n\t" + [...imports].join("\n\t") + "\n)\n\n" : "") + a + "\n\n" + b + "\n";
  }
  async function goTest(code, harness) {
    let r;
    try {
      const G = await goReady();
      if (!G) return { passed: 0, total: 0, results: [], error: GO_TEST_MSG, unavailable: true };
      const L = LIMITS.go;
      const p = typeof G.test === "function" ? G.test(String(code), String(harness || "")) : G.run(mergeGo(String(code), String(harness || "")));
      r = normOut(await withLimit(Promise.resolve(p), L, () => ({ stdout: "", stderr: `Timed out after ${secs(L)}s`, code: -1, timedOut: true })));
      if (r.stderr === `Timed out after ${secs(L)}s` && !r.stdout) return { passed: 0, total: 0, results: [], error: r.stderr };
    } catch (e) {
      return { passed: 0, total: 0, results: [], error: GO_TEST_MSG + (e && e.message ? " (" + e.message + ")" : ""), unavailable: true };
    }
    const res = [];
    for (const line of r.stdout.split(/\r?\n/)) {
      const m = line.trim().match(/^(PASS|FAIL)\s+(.*)$/);
      if (m) res.push({ test: m[2].split(":")[0], ok: m[1] === "PASS", error: m[1] === "FAIL" ? m[2] : null });
    }
    if (!res.length) return { passed: 0, total: 0, results: [], error: (r.stderr || r.stdout).slice(-2000) || "No PASS/FAIL output" };
    return { passed: res.filter((x) => x.ok).length, total: res.length, results: res, stderr: r.stderr.slice(-1500) };
  }

  /* ---------------- public API ---------------- */
  const LANG_KEYS = ["starter", "solution", "tests", "harness"];
  function variant(q, lang) {
    if (!q || !q.langs) return q;
    const keys = Object.keys(q.langs);
    lang = lang && Object.prototype.hasOwnProperty.call(q.langs, lang) ? lang : keys[0];
    const v = Object.assign({}, q);
    v.language = lang; delete v.langs;
    for (const k of LANG_KEYS) delete v[k];
    return Object.assign(v, q.langs[lang]);
  }
  const normLang = (l) => {
    l = String(l || "").toLowerCase();
    return l === "js" || l === "node" ? "javascript" : l === "py" || l === "python3" ? "python" : l === "golang" ? "go" : l === "sqlite" ? "sql" : l;
  };

  window.Runners = {
    exec(lang, code, opts) {
      opts = opts || {};
      switch (normLang(lang)) {
        case "python": return pyExec(code);
        case "javascript": return jsExec(code);
        case "go": return goExec(code);
        case "sql": return sqlExec(code, opts.schema);
        default: return Promise.resolve({ stdout: "", stderr: "This language does not run in the browser: " + lang, code: -1 });
      }
    },
    runQuestion(q, code, lang) {
      q = variant(q, lang);
      const t = q && q.type;
      const language = normLang(q && q.language || "python");
      if (t === "code" && language === "javascript") return jsTest(code, q.tests);
      if (t === "code" && language === "python") return pyTest(code, q.tests);
      if (t === "code" && language === "go") return goTest(code, q.harness);
      if (t === "sql") return sqlTest(code, q.schema, q.expected, q.ordered !== undefined ? q.ordered : true);
      return Promise.reject(new Error("not runnable"));
    },
    trace(code) { return pyTrace(code); },
    onStatus(cb) {
      if (typeof cb !== "function") return () => { };
      listeners.push(cb);
      return () => { const i = listeners.indexOf(cb); if (i >= 0) listeners.splice(i, 1); };
    },
    preload(lang) {
      lang = normLang(lang);
      if (lang === "go") return goReady().then((g) => !!g, () => false);
      const h = hosts[lang];
      if (!h) return Promise.resolve(false);
      return h.call({ kind: "preload" }, 1000, () => false, () => false).then((r) => r === true, () => false);
    },
    variant,
    limits: Object.assign({}, LIMITS),
    base: BASE,
  };
})();
