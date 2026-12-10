/* Semantic Academy: Go code runner that works entirely in the browser.
   Go source is interpreted by yaegi (github.com/traefik/yaegi) compiled to WebAssembly, inside a Web Worker.
   Classic script. Exposes:

     window.GoRunner = {
       ready(): Promise<void>                       download + start the runtime (lazy; called by run/test too)
       run(code, opts?): Promise<{stdout, stderr, code}>     full program: package main + func main
       test(code, harness, opts?): Promise<{stdout, stderr, code}>
                                                    user code (package main, no main) + harness (package main with
                                                    main printing PASS/FAIL lines), two files of one package, like
                                                    training-ground/runner.py run_go
       compat(): Promise<{snippets, questions}>     ids that are known not to match `go run` (compat.json)
       knownIssue(id): Promise<string|null>          reason text for a lesson snippet id or question id, or null
       onProgress: null | function({phase, loaded, total, message})   optional progress hook
       showProgress: true                           set false to hide the built-in progress bar
       timeoutMs: 10000                             per-program time limit
     }

   opts: {onOutput(fd, text)} streams stdout (fd 1) and stderr (fd 2) while the program runs.
   Exit codes: 0 ok, 1 compile error / os.Exit(1), 2 panic, n for os.Exit(n), -1 timeout or runtime failure.
   A program that exceeds the time limit has its worker terminated; a fresh one is created on the next call. */
(function () {
  "use strict";
  if (window.GoRunner) return;

  const SRC = (document.currentScript && document.currentScript.src) || new URL("static/go/gorunner.js", location.href).href;
  const BASE = SRC.replace(/[^/]*$/, ""); // .../static/go/
  const WASM_URL = BASE + "yaegi.wasm";
  const WASM_BYTES = 21856986; // uncompressed size, used for progress when the server sends gzip (update in BUILD.md step 4)

  let modulePromise = null; // Promise<WebAssembly.Module>, kept for the page lifetime so workers restart fast
  let worker = null, workerReady = null, seq = 0;
  const pending = new Map(); // id -> {resolve, timer, stdout, stderr, onOutput}
  let queue = Promise.resolve();
  let compatPromise = null;

  /* ---------------- progress ---------------- */
  let bar = null, barTimer = null;
  function progress(p) {
    if (typeof GoRunner.onProgress === "function") { try { GoRunner.onProgress(p); } catch (e) { /* ignore */ } }
    try { window.dispatchEvent(new CustomEvent("gorunner:progress", { detail: p })); } catch (e) { /* old browsers */ }
    if (!GoRunner.showProgress || !document.body) return;
    if (p.phase === "ready" || p.phase === "error") {
      clearTimeout(barTimer); barTimer = null;
      if (bar) { bar.remove(); bar = null; }
      return;
    }
    if (!bar && !barTimer) barTimer = setTimeout(makeBar, 400); // only for slow loads
    if (bar) renderBar(p);
    lastP = p;
  }
  let lastP = null;
  function makeBar() {
    barTimer = null;
    if (bar || !document.body) return;
    bar = document.createElement("div");
    bar.setAttribute("role", "status");
    bar.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:99999;background:#1d2330;color:#e8ecf3;font:13px/1.4 system-ui,sans-serif;" +
      "padding:10px 14px;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.25);min-width:240px";
    bar.innerHTML = '<div class="gr-msg">Loading the Go runner...</div><div style="margin-top:6px;height:6px;background:#3a4256;border-radius:3px;overflow:hidden">' +
      '<div class="gr-fill" style="height:100%;width:0;background:#2f9e8f;transition:width .15s"></div></div>';
    document.body.appendChild(bar);
    if (lastP) renderBar(lastP);
  }
  function renderBar(p) {
    const msg = bar.querySelector(".gr-msg"), fill = bar.querySelector(".gr-fill");
    msg.textContent = p.message || "Loading the Go runner...";
    const f = p.total ? Math.min(1, p.loaded / p.total) : (p.phase === "download" ? 0.05 : 1);
    fill.style.width = Math.round(f * 100) + "%";
  }
  const mb = (n) => (n / 1048576).toFixed(1) + " MB";

  /* ---------------- loading ---------------- */
  async function fetchWasm() {
    progress({ phase: "download", loaded: 0, total: 0, message: "Downloading the Go runner..." });
    const res = await fetch(WASM_URL);
    if (!res.ok) throw new Error("could not download the Go runner (" + res.status + ")");
    const len = +res.headers.get("content-length") || 0;
    const encoded = !!res.headers.get("content-encoding");
    const total = encoded || !len ? WASM_BYTES : len;
    if (!res.body || !res.body.getReader) {
      const buf = await res.arrayBuffer();
      return buf;
    }
    const reader = res.body.getReader();
    const chunks = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.length;
      progress({ phase: "download", loaded, total, message: "Downloading the Go runner: " + mb(loaded) + " of " + mb(Math.max(total, loaded)) });
    }
    const bytes = new Uint8Array(loaded);
    let off = 0;
    for (const c of chunks) { bytes.set(c, off); off += c.length; }
    return bytes.buffer;
  }
  function loadModule() {
    if (!modulePromise) {
      modulePromise = (async () => {
        const buf = await fetchWasm();
        progress({ phase: "compile", loaded: 1, total: 1, message: "Preparing the Go runner..." });
        return WebAssembly.compile(buf);
      })();
      modulePromise.catch(() => { modulePromise = null; });
    }
    return modulePromise;
  }

  function onMessage(w, e) {
    const m = e.data || {};
    if (m.type === "out") {
      const j = pending.get(m.id);
      if (!j) return;
      if (m.fd === 1) j.stdout += m.text; else j.stderr += m.text;
      if (j.onOutput) { try { j.onOutput(m.fd, m.text); } catch (err) { /* ignore */ } }
    } else if (m.type === "result") {
      finish(m.id, { stdout: m.stdout, stderr: m.stderr, code: m.code });
    } else if (m.type === "dead") {
      if (worker === w) dropWorker();
      const note = "The Go runtime stopped (a panic inside a goroutine ends the whole program). It restarts on the next run.\n";
      if (m.id != null && pending.has(m.id)) {
        finish(m.id, { stdout: m.stdout || "", stderr: (m.stderr || "") + (m.stderr && !m.stderr.endsWith("\n") ? "\n" : "") + note, code: 2 });
      }
      // A goroutine left over from an earlier program crashed the runtime: fail whatever was sent to this worker.
      for (const id of Array.from(pending.keys())) {
        const j = pending.get(id);
        if (j.worker === w) finish(id, { stdout: j.stdout, stderr: j.stderr + (m.stderr || "") + note, code: 2 });
      }
    }
  }
  function finish(id, r) {
    const j = pending.get(id);
    if (!j) return;
    pending.delete(id);
    clearTimeout(j.timer);
    j.resolve(r);
  }
  function dropWorker() {
    if (worker) { try { worker.terminate(); } catch (e) { /* ignore */ } }
    worker = null; workerReady = null;
  }

  function ensureWorker() {
    if (workerReady) return workerReady;
    workerReady = (async () => {
      const mod = await loadModule();
      progress({ phase: "start", loaded: 1, total: 1, message: "Starting the Go runner..." });
      const w = new Worker(BASE + "goworker.js");
      worker = w;
      await new Promise((resolve, reject) => {
        w.onmessage = (e) => {
          const m = e.data || {};
          if (m.type === "ready") { w.onmessage = (ev) => onMessage(w, ev); resolve(); }
          else if (m.type === "fail") reject(new Error(m.error));
        };
        w.onerror = (e) => reject(new Error((e && e.message) || "Go worker failed to start"));
        w.postMessage({ type: "init", module: mod, wasmExecUrl: BASE + "wasm_exec.js" });
      });
      w.onerror = () => {
        if (worker === w) dropWorker();
        for (const id of Array.from(pending.keys())) {
          const j = pending.get(id);
          finish(id, { stdout: j.stdout, stderr: j.stderr + "The Go runner stopped unexpectedly.\n", code: -1 });
        }
      };
      progress({ phase: "ready", loaded: 1, total: 1, message: "Go runner ready" });
    })();
    workerReady.catch((err) => {
      progress({ phase: "error", loaded: 0, total: 0, message: String(err && err.message || err) });
      dropWorker();
    });
    return workerReady;
  }

  function exec(mode, code, harness, opts) {
    const job = queue.then(async () => {
      await ensureWorker();
      const w = worker;
      const id = ++seq;
      const ms = GoRunner.timeoutMs || 10000;
      return new Promise((resolve) => {
        const j = { resolve, worker: w, stdout: "", stderr: "", onOutput: opts && opts.onOutput };
        j.timer = setTimeout(() => {
          if (worker === w) dropWorker(); // kill the runaway program; the next call starts a fresh worker
          finish(id, {
            stdout: j.stdout,
            stderr: j.stderr + (j.stderr && !j.stderr.endsWith("\n") ? "\n" : "") +
              "Timed out after " + Math.round(ms / 1000) + "s: the program was stopped (infinite loop, deadlock or a goroutine that never finishes?)\n",
            code: -1,
          });
        }, ms);
        pending.set(id, j);
        w.postMessage({ type: "run", id, mode, code: String(code), harness: String(harness || "") });
      });
    });
    queue = job.catch(() => {});
    return job.catch((err) => ({ stdout: "", stderr: "The Go runner could not start: " + (err && err.message ? err.message : String(err)) + "\n", code: -1 }));
  }

  const GoRunner = {
    onProgress: null,
    showProgress: true,
    timeoutMs: 10000,
    ready() { return ensureWorker(); },
    run(code, opts) { return exec("run", code, "", opts); },
    test(code, harness, opts) { return exec("test", code, harness, opts); },
    compat() {
      if (!compatPromise) {
        compatPromise = fetch(BASE + "compat.json").then((r) => (r.ok ? r.json() : { snippets: [], questions: [] }))
          .catch(() => ({ snippets: [], questions: [] }));
      }
      return compatPromise;
    },
    async knownIssue(id) {
      const c = await GoRunner.compat();
      const hit = (c.snippets || []).concat(c.questions || []).find((x) => x.id === id);
      return hit ? (hit.reason || "This example runs best in the official Go toolchain.") : null;
    },
  };
  window.GoRunner = GoRunner;
})();
