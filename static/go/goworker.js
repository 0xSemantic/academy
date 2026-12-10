/* Semantic Academy Go runner: Web Worker side.
   Runs yaegi (a Go interpreter) compiled to WebAssembly. The page (gorunner.js) owns this worker and
   terminates it when a program runs too long.

   page -> worker
     {type:"init", module: WebAssembly.Module, wasmExecUrl}
     {type:"run", id, mode: "run"|"test", code, harness}
   worker -> page
     {type:"ready", version}
     {type:"out", id, fd: 1|2, text}              streamed output (batched)
     {type:"result", id, stdout, stderr, code}
     {type:"dead", id, stdout, stderr}           the Go runtime exited (fatal error): do not reuse this worker
     {type:"fail", error}                         the runtime could not start
*/
"use strict";

const CAP = 1 << 20; // 1 MiB per stream per run
let job = null; // {id, out: ["", "", ""], size: [0,0,0], trunc: [false,false,false], pend: ["","",""], last: 0}
let dead = false;
let exitPromise = null;
let crashLog = "";

function tidy(s, exited) {
  s = s.split("./src/main.").join("main.").split("src/main/").join("");
  if (exited) s = s.replace(/^[^\s]+\.go:\d+:\d+: panic: [^\n]*\(\.\.\.\)\n?/gm, "");
  return s;
}

// A fatal Go error prints the runtime's goroutine dump (interpreter internals): keep only the panic lines.
function crashText(s) {
  const k = s.search(/^goroutine \d+ \[/m);
  return (k >= 0 ? s.slice(0, k) : s).replace(/\n+$/, "\n");
}

function flush(force) {
  if (!job) return;
  const now = Date.now();
  if (!force && now - job.last < 50 && job.pend[1].length + job.pend[2].length < 16384) return;
  job.last = now;
  for (const fd of [1, 2]) {
    if (job.pend[fd]) {
      postMessage({ type: "out", id: job.id, fd, text: job.pend[fd] });
      job.pend[fd] = "";
    }
  }
}

function capture(fd, text) {
  if (!job) { if (crashLog.length < 65536) crashLog += text; return; }
  if (fd !== 1 && fd !== 2) fd = 2;
  if (job.trunc[fd]) return;
  const room = CAP - job.size[fd];
  if (text.length > room) { text = text.slice(0, room) + "\n... output truncated at 1 MiB\n"; job.trunc[fd] = true; }
  job.size[fd] += text.length;
  job.out[fd] += text;
  job.pend[fd] += text;
  flush(false);
}

function installFs() {
  const decoders = { 1: new TextDecoder("utf-8"), 2: new TextDecoder("utf-8") };
  const fs = globalThis.fs;
  fs.writeSync = function (fd, buf) {
    const d = decoders[fd] || decoders[2];
    capture(fd, d.decode(buf, { stream: true }));
    return buf.length;
  };
}

async function init(msg) {
  importScripts(msg.wasmExecUrl);
  installFs();
  const go = new Go();
  go.argv = ["academy"];
  go.env = {};
  go.exit = () => {};
  const inst = await WebAssembly.instantiate(msg.module, go.importObject);
  exitPromise = go.run(inst).then(() => {
    dead = true;
    if (job) {
      flush(true);
      postMessage({ type: "dead", id: job.id, stdout: job.out[1], stderr: crashText(tidy(job.out[2], false)) });
      job = null;
    } else {
      postMessage({ type: "dead", id: null, stdout: "", stderr: crashLog });
    }
  });
  // main() registers globalThis.__goRunner before blocking in select{}.
  for (let i = 0; i < 200 && !globalThis.__goRunner; i++) await new Promise((r) => setTimeout(r, 5));
  if (!globalThis.__goRunner) throw new Error("Go runner did not start");
  postMessage({ type: "ready", version: globalThis.__goRunner.version });
}

async function run(msg) {
  job = { id: msg.id, out: ["", "", ""], size: [0, 0, 0], trunc: [false, false, false], pend: ["", "", ""], last: 0 };
  let r;
  try {
    r = await globalThis.__goRunner.exec(msg.mode, String(msg.code), String(msg.harness || ""));
  } catch (e) {
    // Usually the Go runtime itself exited (a panic in a goroutine is fatal). Let the exit handler report it.
    await Promise.race([exitPromise, new Promise((res) => setTimeout(res, 200))]);
    if (dead) return;
    r = { code: 2, msg: "internal error: " + (e && e.message ? e.message : String(e)), exited: false };
  }
  if (!job || job.id !== msg.id || dead) return; // the runtime died; "dead" was already posted
  flush(true);
  let stderr = tidy(job.out[2], r.exited);
  if (r.msg) stderr += (stderr && !stderr.endsWith("\n") ? "\n" : "") + r.msg + "\n";
  postMessage({ type: "result", id: msg.id, stdout: job.out[1], stderr, code: r.code | 0 });
  job = null;
}

self.onmessage = (e) => {
  const msg = e.data || {};
  if (msg.type === "init") {
    init(msg).catch((err) => postMessage({ type: "fail", error: String(err && err.message ? err.message : err) }));
  } else if (msg.type === "run") {
    if (dead) { postMessage({ type: "dead", id: msg.id, stdout: "", stderr: "The Go runtime stopped." }); return; }
    run(msg);
  }
};
