// Open a URL in headless Chrome (remote debugging), wait for document.title == "done", print #o text.
const { spawn } = require("child_process");
const url = process.argv[2];
const chrome = spawn("google-chrome", ["--headless=new", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=9333",
  "--user-data-dir=" + require("os").tmpdir() + "/gorunner-cdp-profile", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    try { target = (await (await fetch("http://127.0.0.1:9333/json")).json()).find((t) => t.type === "page"); } catch (e) {}
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0; const waiters = {};
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && waiters[m.id]) { waiters[m.id](m); delete waiters[m.id]; } else if (m.method === "Runtime.consoleAPICalled") console.log("console:", m.params.args.map((a) => a.value).join(" ")); };
  const call = (method, params = {}) => new Promise((r) => { const i = ++id; waiters[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  await call("Runtime.enable");
  await call("Page.navigate", { url });
  const t0 = Date.now();
  for (;;) {
    await sleep(500);
    const r = await call("Runtime.evaluate", { expression: "document.title + '\\n' + (document.getElementById('o')||{}).textContent" });
    const v = r.result && r.result.result && r.result.result.value || "";
    if (v.startsWith("done") || Date.now() - t0 > 120000) { console.log(v); break; }
  }
  ws.close(); chrome.kill(); process.exit(0);
})();
