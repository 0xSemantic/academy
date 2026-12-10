// Drives static/go/goworker.js under Node by emulating the worker globals.
// usage: node nodetest/run.js <wasm> <corpus.json> <native.json> [N sample] [ids...]
const fs = require("fs"), path = require("path");
const STATIC = "/home/semantic/Documents/All Me/resume/December 2026/academy/static/go/";
const [wasmPath, corpusPath, nativePath, nArg, ...ids] = process.argv.slice(2);
let handler = null;
globalThis.self = globalThis;
globalThis.importScripts = (u) => require(u);
globalThis.postMessage = (m) => handler && handler(m);
require(path.join(STATIC, "goworker.js"));
function send(msg) { self.onmessage({ data: msg }); }
function waitFor(pred) { return new Promise((res) => { handler = (m) => { if (pred(m)) res(m); }; }); }
(async () => {
  const t0 = Date.now();
  const mod = await WebAssembly.compile(fs.readFileSync(wasmPath));
  const ready = waitFor((m) => m.type === "ready" || m.type === "fail");
  send({ type: "init", module: mod, wasmExecUrl: path.join(STATIC, "wasm_exec.js") });
  console.log("init:", JSON.stringify(await ready), Date.now() - t0, "ms");
  let id = 0;
  async function exec(mode, code, harness) {
    const my = ++id;
    const p = waitFor((m) => (m.type === "result" || m.type === "dead") && m.id === my);
    send({ type: "run", id: my, mode, code, harness });
    return p;
  }
  const demo = await exec("run", 'package main\nimport ("fmt";"os";"slices";"maps")\nfunc main(){ m := map[string]int{"b":1,"a":2}; fmt.Println("hi", min(3, 1), slices.Sorted(maps.Keys(m))); for i := range 2 { fmt.Print(i) }; fmt.Fprintln(os.Stderr, "\\nto stderr"); println("builtin"); os.Exit(3) }\n');
  console.log("demo:", JSON.stringify(demo));
  const panicR = await exec("run", "package main\nfunc main(){ var a []int; _ = a[3] }\n");
  console.log("panic:", JSON.stringify(panicR));
  const compileR = await exec("run", "package main\nfunc main(){ x := undefinedThing }\n");
  console.log("compile error:", JSON.stringify(compileR));
  const sleepR = await exec("run", 'package main\nimport ("fmt";"time";"sync")\nfunc main(){ var wg sync.WaitGroup; for i := 0; i < 3; i++ { wg.Add(1); go func(i int){ defer wg.Done(); time.Sleep(10*time.Millisecond); fmt.Println("g", i >= 0) }(i) }; wg.Wait(); fmt.Println("done") }\n');
  console.log("goroutines+sleep:", JSON.stringify(sleepR));
  const corpus = JSON.parse(fs.readFileSync(corpusPath)), native = JSON.parse(fs.readFileSync(nativePath));
  let items = corpus;
  const all = nArg === "all";
  // Programs that hang under yaegi natively would block this single-threaded test: skip them (counted as failures).
  const hang = new Set(JSON.parse(fs.readFileSync("results.json")).filter((x) => /timeout/.test(x.Why)).map((x) => x.ID));
  if (all) items = corpus.filter((x) => !hang.has(x.id));
  else if (ids.length) items = corpus.filter((x) => ids.includes(x.id));
  else { const n = +nArg || 50; const step = Math.max(1, Math.floor(corpus.length / n)); items = corpus.filter((_, i) => i % step === 0).slice(0, n); }
  let ok = 0, times = [], out = [];
  for (const it of items) {
    const t = Date.now();
    const r = it.kind === "question" ? await exec("test", it.code, it.harness) : await exec("run", it.code);
    times.push(Date.now() - t);
    const nat = native[it.id].a, natB = native[it.id].b;
    let pass;
    if (it.kind === "question") {
      const lines = r.stdout.split("\n").filter((l) => /^\s*(PASS|FAIL)\s/.test(l));
      const nl = nat.stdout.split("\n").filter((l) => /^\s*(PASS|FAIL)\s/.test(l));
      pass = lines.length > 0 && lines.length === nl.length && lines.every((l) => /^\s*PASS/.test(l));
    } else if (nat.code !== 0) pass = r.code !== 0;
    else pass = r.code === 0 && (nat.stdout !== natB.stdout || r.stdout === nat.stdout);
    out.push({ id: it.id, kind: it.kind, bank: it.bank, hash: it.hash || null, ok: !!pass, ms: Date.now() - t, stdout: r.stdout.slice(0, 4000), stderr: r.stderr.slice(0, 2000), code: r.code });
    if (pass) ok++; else if (!all) console.log("MISMATCH", it.id, JSON.stringify(r).slice(0, 300));
  }
  if (all) {
    for (const h of hang) { const it = corpus.find((x) => x.id === h); out.push({ id: h, kind: it.kind, bank: it.bank, hash: it.hash || null, ok: false, stderr: "timeout (runs over 10 s under the interpreter)", code: -1 }); }
    fs.writeFileSync("wasm_results.json", JSON.stringify(out));
  }
  times.sort((a, b) => a - b);
  console.log(`wasm sample: ${ok}/${items.length} match; median ${times[times.length >> 1]} ms, max ${times[times.length - 1]} ms`);
  process.exit(0);
})();
