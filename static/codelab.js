/* Code lab: runnable code blocks, step-through visualiser, playground. Code runs in your browser (Web Workers). */
(function () {
  const E = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const REG = []; // code registry
  const post = (u, b) => window.LocalAPI.call(u, b).catch((e) => ({ stdout: "", stderr: String(e && e.message || e), code: -1, error: String(e && e.message || e), steps: [] }));
  const normLang = (l) => { l = (l || "").toLowerCase(); return l === "py" || l === "python3" ? "python" : l === "golang" ? "go" : l === "sqlite" ? "sql" : l === "js" || l === "node" ? "javascript" : l; };
  window.normLang = normLang;
  const LNAME = { python: "Python", go: "Go", javascript: "JavaScript", sql: "SQL" };
  window.LNAME = LNAME;
  window.prefLang = () => localStorage.getItem("tg-lang") || "python";
  /* docs-style tabs: one example, several languages; the chosen language is remembered and applied everywhere */
  window.codeTabs = function (items) {
    const pref = prefLang(); const langs = items.map((x) => normLang(x.lang)); const on = langs.includes(pref) ? pref : langs[0];
    return `<div class="ctabs"><div class="ctabbar">${langs.map((l) => `<button class="ctab ${l === on ? "on" : ""}" data-lang="${l}">${LNAME[l] || l}</button>`).join("")}</div>
      ${items.map((x, i) => `<div class="cpane ${langs[i] === on ? "" : "hidden"}" data-lang="${langs[i]}">${codeBlock(x.code, x.lang, x.opts || {})}</div>`).join("")}</div>`;
  };
  window.applyLangPref = function (lang, root = document) {
    root.querySelectorAll(".ctabs").forEach((t) => { if (!t.querySelector(`.cpane[data-lang="${lang}"]`)) return;
      t.querySelectorAll(".ctab").forEach((b) => b.classList.toggle("on", b.dataset.lang === lang));
      t.querySelectorAll(".cpane").forEach((p) => p.classList.toggle("hidden", p.dataset.lang !== lang)); });
  };

  const esc2 = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  window.codeBlock = function (code, lang, opts = {}) {
    lang = normLang(lang); const i = REG.push({ code, lang, schema: opts.schema || "" }) - 1;
    const runnable = !opts.display && (lang === "python" || lang === "sql" || lang === "javascript" || (lang === "go" && /func main\(/.test(code)));
    const goHint = lang === "go" && !/func main\(/.test(code);
    return `<div class="cb" data-cb="${i}"><div class="cbbar"><span class="cblang">${E(lang || "code")}</span><span class="spacer"></span>
      ${runnable ? `<button class="cbtn" data-act="run">▶ Run</button>` : ""}${lang === "python" && !opts.display ? `<button class="cbtn" data-act="step">👣 Step through</button>` : ""}
      ${lang && !opts.display ? `<button class="cbtn" data-act="edit">✎ Edit</button><button class="cbtn" data-act="play">⧉ Playground</button>` : ""}${opts.display ? `<span class="muted small">${opts.display === "py" ? "snippet (read only)" : esc2(opts.display) + " (read only: runs on that database, not SQLite)"}</span>` : ""}${goHint ? `<span class="muted small" title="Add package main and func main() to run it">snippet</span>` : ""}</div>
      <pre><code>${E(code)}</code></pre><div class="cbout"></div></div>`;
  };

  function outHtml(r, lang) {
    if (lang === "sql") {
      let h = (r.results || []).filter((x) => x.columns).map((x) => `<div class="small muted">${E(x.sql)}</div><table class="data sqlres"><tr>${x.columns.map((c) => `<th>${E(c)}</th>`).join("")}</tr>${x.rows.map((rw) => `<tr>${rw.map((v) => `<td>${v === null ? '<span class="muted">NULL</span>' : E(v)}</td>`).join("")}</tr>`).join("")}</table><div class="small muted">${x.rows.length} row(s)</div>`).join("");
      if (!h && !r.error) h = `<div class="muted small">Statements ran. Add a SELECT to see rows.</div>`;
      return h + (r.error ? `<pre class="fail">${E(r.error)}</pre>` : "");
    }
    if (r.unavailable) return `<div class="callout warn"><div class="ch">Go runner not available</div><p>${E(r.stderr || r.error || "")}</p></div>`;
    return `${r.stdout ? `<div class="small muted">Output</div><pre class="runpre">${E(r.stdout)}</pre>` : ""}${r.stderr ? `<div class="small muted">Errors</div><pre class="runpre fail">${E(r.stderr)}</pre>` : ""}${!r.stdout && !r.stderr ? `<div class="muted small">Ran with no output. Add print(...) to see values.</div>` : ""}`;
  }
  window.runSnippet = async function (lang, code, schema) {
    if (lang === "sql") return outHtml(await post("/api/exec", { language: "sql", code, schema }), "sql");
    return outHtml(await post("/api/exec", { language: lang === "js" ? "javascript" : lang, code }), lang);
  };

  document.addEventListener("click", async (ev) => {
    const sw = ev.target.closest("[data-swap]");
    if (sw) { const lg = sw.dataset.swap; localStorage.setItem("tg-lang", lg); applyLangPref(lg); const pane = sw.closest(".ctabs").querySelector(`.cpane[data-lang="${lg}"]`); pane && pane.querySelector('[data-act="run"]')?.click(); return; }
    const tab = ev.target.closest(".ctab");
    if (tab) { localStorage.setItem("tg-lang", tab.dataset.lang); applyLangPref(tab.dataset.lang); return; }
    const b = ev.target.closest(".cbtn"); if (!b) return;
    const box = b.closest(".cb"), reg = REG[+box.dataset.cb], act = b.dataset.act, out = box.querySelector(".cbout");
    const cur = () => (box.querySelector("textarea") ? box.querySelector("textarea").value : reg.code);
    if (act === "edit") {
      if (box.querySelector("textarea")) return;
      const pre = box.querySelector("pre"); const ta = document.createElement("textarea"); ta.className = "code cbedit"; ta.spellcheck = false; ta.value = reg.code;
      ta.style.minHeight = Math.min(520, Math.max(120, reg.code.split("\n").length * 21 + 30)) + "px"; pre.replaceWith(ta); ta.focus();
      ta.onkeydown = (e) => { if (e.key === "Tab") { e.preventDefault(); const s = ta.selectionStart; ta.value = ta.value.slice(0, s) + (reg.lang === "go" ? "\t" : "    ") + ta.value.slice(ta.selectionEnd); ta.selectionStart = ta.selectionEnd = s + (reg.lang === "go" ? 1 : 4); } if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); box.querySelector('[data-act="run"]')?.click(); } };
      if (!box.querySelector('[data-act="run"]') && reg.lang) { const r = document.createElement("button"); r.className = "cbtn"; r.dataset.act = "run"; r.textContent = "▶ Run"; b.before(r); }
      return;
    }
    if (act === "run") {
      out.innerHTML = `<div class="muted small">Running…</div>`; out.innerHTML = await runSnippet(reg.lang, cur(), reg.schema);
      const tabs = box.closest(".ctabs");
      if (out.querySelector(".callout.warn") && tabs) { const alt = [...tabs.querySelectorAll(".ctab")].find((t) => t.dataset.lang !== reg.lang); if (alt) out.querySelector(".callout.warn").insertAdjacentHTML("beforeend", `<p><button class="btn" data-swap="${alt.dataset.lang}">Run the ${LNAME[alt.dataset.lang] || alt.dataset.lang} version instead</button></p>`); }
      return;
    }
    if (act === "step") return openTrace(cur());
    if (act === "play") { sessionStorage.setItem("tg-play", JSON.stringify({ lang: reg.lang, code: cur(), schema: reg.schema })); window.open("#/playground", "_blank"); }
  });

  /* runtime download status (Pyodide, sql.js, Go) */
  let toast = null;
  const showStatus = (lang, msg) => {
    if (!toast) { toast = document.createElement("div"); toast.className = "rtoast hidden"; toast.setAttribute("role", "status"); document.body.appendChild(toast); }
    toast.textContent = msg || ""; toast.classList.toggle("hidden", !msg);
  };
  const hook = () => { if (window.Runners && window.Runners.onStatus) window.Runners.onStatus(showStatus); else setTimeout(hook, 300); };
  hook();

  /* default call from the first test, and a runnable "code + call" for each language */
  window.firstCall = function (lang, tests) {
    const t = (tests || [])[0] || "";
    if (lang === "javascript") { const m = t.match(/^expect\(([\s\S]*)\)\s*;?$/); if (!m) return ""; let d = 0, q = null; const x = m[1];
      for (let i = 0; i < x.length; i++) { const c = x[i]; if (q) { if (c === "\\") i++; else if (c === q) q = null; continue; } if ("'\"`".includes(c)) q = c; else if ("([{".includes(c)) d++; else if (")]}".includes(c)) d--; else if (c === "," && !d) return x.slice(0, i).trim(); } return ""; }
    return t.replace(/^assert\s+/, "").split(" == ")[0];
  };
  window.withCall = (lang, code, call) => lang === "javascript" ? `${code}\n\n// your call\nconsole.log(${call});\n` : `${code}\n\n# your call\nprint(repr(${call}))\n`;

  /* ---------- step-through visualiser ---------- */
  window.openTrace = async function (code, title) {
    const m = document.createElement("div"); m.className = "modal"; m.innerHTML = `<div class="mbox"><div class="row"><b>👣 Step through${title ? ": " + E(title) : ""}</b><span class="spacer"></span><button class="btn ghost" data-x>Close (Esc)</button></div><div class="muted">Tracing…</div></div>`;
    document.body.appendChild(m);
    const close = () => { m.remove(); document.removeEventListener("keydown", key); };
    m.querySelector("[data-x]").onclick = close; m.onclick = (e) => { if (e.target === m) close(); };
    const r = await post("/api/trace", { code });
    const lines = code.split("\n"), steps = (r.steps || []).filter((s) => s.event !== "call");
    let i = 0;
    const IDX = /^(i|j|k|l|r|lo|hi|left|right|mid|start|end|slow|fast|p|q|idx|low|high|head|tail|write|read)$/;
    const varHtml = (v, locals) => {
      if (Array.isArray(v) && v.length && v.length <= 30 && v.every((x) => typeof x !== "object" || x === null)) {
        const ptr = Object.entries(locals || {}).filter(([k, x]) => IDX.test(k) && Number.isInteger(x) && x >= 0 && x < v.length).map(([k, x], n) => ({ i: x, label: k, below: n % 2 === 1 }));
        return renderDiagram({ type: "array", cells: v.map((x) => (x === null ? "None" : typeof x === "string" ? JSON.stringify(x) : String(x))), pointers: ptr, highlight: ptr.map((p) => p.i) }); }
      if (v && typeof v === "object" && !Array.isArray(v) && !v.set) return `<table class="data small">${Object.entries(v).map(([k, x]) => `<tr><td>${E(k)}</td><td><code>${E(JSON.stringify(x))}</code></td></tr>`).join("")}</table>`;
      return `<code>${E(JSON.stringify(v && v.set ? v.set : v))}</code>${v && v.set ? ' <span class="muted small">(set)</span>' : ""}`;
    };
    const draw = () => {
      const s = steps[i] || {}; const prev = steps[i - 1] || {};
      const changed = (k) => JSON.stringify((prev.locals || {})[k]) !== JSON.stringify((s.locals || {})[k]) && prev.func === s.func;
      m.querySelector(".mbox").innerHTML = `<div class="row"><b>👣 Step through${title ? ": " + E(title) : ""}</b><span class="spacer"></span><span class="muted small">← → or A D to step · Esc to close</span><button class="btn ghost" data-x>Close</button></div>
        ${r.error ? `<div class="result bad small" style="margin:8px 0">${E(r.error)}</div>` : ""}
        ${steps.length ? `<div class="row" style="margin:10px 0"><button class="btn" data-a="first">⏮</button><button class="btn" data-a="prev">◀ Back</button><input type="range" min="0" max="${steps.length - 1}" value="${i}" style="flex:1" data-a="slide"><button class="btn primary" data-a="next">Next ▶</button><button class="btn" data-a="last">⏭</button><span class="small muted">step ${i + 1}/${steps.length}</span></div>
        <div class="trace"><div class="tcode">${lines.map((l, n) => `<div class="tl ${n + 1 === s.line ? "on" : ""} ${n + 1 === prev.line && n + 1 !== s.line ? "was" : ""}"><span class="ln">${n + 1}</span><span>${E(l) || " "}</span></div>`).join("")}</div>
        <div class="tvars"><div class="small muted">In function <b>${E(s.func === "<module>" ? "top level" : s.func + "()")}</b> · call depth ${s.depth || 1}${s.event === "return" ? ` · <b class="pass">returning ${E(JSON.stringify(s.ret))}</b>` : ""}${s.event === "exception" ? ` · <b class="fail">raised ${E(s.exc)}</b>` : ""}</div>
          ${Object.keys(s.locals || {}).length ? Object.entries(s.locals).map(([k, v]) => `<div class="tvar ${changed(k) ? "chg" : ""}"><div class="tvk">${E(k)}${changed(k) ? ' <span class="small" style="color:var(--accent)">changed</span>' : ""}</div>${varHtml(v, s.locals)}</div>`).join("") : '<div class="muted small" style="margin-top:8px">No variables yet.</div>'}
          ${s.stdout ? `<div class="small muted" style="margin-top:10px">Printed so far</div><pre class="runpre">${E(s.stdout)}</pre>` : ""}</div></div>
        <p class="muted small">The highlighted line is about to run. Faded green is the line that just ran. Watch which variables change each step; that is the algorithm thinking.</p>`
        : `<p class="muted">No steps recorded. Make sure the code calls your function, for example <code>print(solve([1, 2, 3]))</code>.</p>`}`;
      m.querySelector("[data-x]").onclick = close;
      m.querySelectorAll("[data-a]").forEach((b) => { const a = b.dataset.a; if (a === "slide") b.oninput = () => { i = +b.value; draw(); }; else b.onclick = () => { i = a === "first" ? 0 : a === "last" ? steps.length - 1 : Math.max(0, Math.min(steps.length - 1, i + (a === "next" ? 1 : -1))); draw(); }; });
    };
    const key = (e) => { if (e.key === "Escape") close(); if (e.key === "ArrowRight" || e.key === "d") { i = Math.min(steps.length - 1, i + 1); draw(); } if (e.key === "ArrowLeft" || e.key === "a") { i = Math.max(0, i - 1); draw(); } };
    document.addEventListener("keydown", key);
    draw();
  };

  /* ---------- playground ---------- */
  const STARTER = {
    python: `# Python playground. Run it, edit it, step through it.\ndef two_sum(nums, target):\n    seen = {}\n    for i, x in enumerate(nums):\n        if target - x in seen:\n            return [seen[target - x], i]\n        seen[x] = i\n    return []\n\nprint(two_sum([2, 7, 11, 15], 9))\n`,
    go: `package main\n\nimport "fmt"\n\nfunc twoSum(nums []int, target int) []int {\n\tseen := map[int]int{}\n\tfor i, x := range nums {\n\t\tif j, ok := seen[target-x]; ok {\n\t\t\treturn []int{j, i}\n\t\t}\n\t\tseen[x] = i\n\t}\n\treturn nil\n}\n\nfunc main() {\n\tfmt.Println(twoSum([]int{2, 7, 11, 15}, 9))\n}\n`,
    javascript: `// JavaScript playground (runs in your browser). console.log shows output.\nfunction twoSum(nums, target) {\n  const seen = new Map();\n  for (let i = 0; i < nums.length; i++) {\n    if (seen.has(target - nums[i])) return [seen.get(target - nums[i]), i];\n    seen.set(nums[i], i);\n  }\n  return [];\n}\n\nconsole.log(twoSum([2, 7, 11, 15], 9));\n`,
    sql: `-- SQLite playground: create tables, insert rows, query.\nCREATE TABLE orders(id INTEGER PRIMARY KEY, customer TEXT, amount REAL, created TEXT);\nINSERT INTO orders(customer, amount, created) VALUES\n ('ada', 120, '2026-12-01'), ('ada', 80, '2026-12-03'), ('bola', 300, '2026-12-02');\n\nSELECT customer, COUNT(*) AS n, SUM(amount) AS total,\n       SUM(SUM(amount)) OVER (ORDER BY customer) AS running\nFROM orders GROUP BY customer ORDER BY customer;\n`,
  };
  window.playgroundView = function (app) {
    let st = {}; try { st = JSON.parse(sessionStorage.getItem("tg-play") || "{}"); } catch {}
    let lang = st.lang && STARTER[normLang(st.lang)] ? normLang(st.lang) : localStorage.getItem("tg-pl-lang") || "python";
    const key = () => "tg-pl-" + lang;
    const initial = st.code || localStorage.getItem(key()) || STARTER[lang]; const schema = st.schema || "";
    sessionStorage.removeItem("tg-play");
    app.innerHTML = `<h1>Playground</h1><p class="sub">Try anything. Run code, change one thing, run again: that is how understanding is built. Everything runs in your browser; Python can be stepped through line by line. The first Python or SQL run downloads its runtime, so give it a few seconds.</p>
      <div class="row"><div class="seg">${["python", "go", "javascript", "sql"].map((l) => `<button class="btn ${l === lang ? "primary" : ""}" data-l="${l}">${l === "sql" ? "SQL (SQLite)" : LNAME[l]}</button>`).join("")}</div><span class="spacer"></span>
      <button class="btn" id="pl-reset">Reset example</button>${lang === "python" ? `<button class="btn" id="pl-step">👣 Step through</button>` : ""}<button class="btn primary" id="pl-run">▶ Run <kbd>Ctrl</kbd>+<kbd>Enter</kbd></button></div>
      ${schema ? `<details style="margin-top:10px"><summary class="muted">Question schema is loaded first</summary><pre>${E(schema)}</pre></details>` : ""}
      <textarea class="code" id="pl" spellcheck="false" autocapitalize="off" autocomplete="off" style="min-height:420px;margin-top:12px">${E(initial)}</textarea><div id="plout" style="margin-top:12px"></div>`;
    const ta = app.querySelector("#pl");
    ta.oninput = () => localStorage.setItem(key(), ta.value);
    const run = async () => { app.querySelector("#plout").innerHTML = `<div class="muted">Running…</div>`; app.querySelector("#plout").innerHTML = await runSnippet(lang, ta.value, schema); };
    ta.onkeydown = (e) => { if (e.key === "Tab") { e.preventDefault(); const s = ta.selectionStart; const ins = lang === "go" ? "\t" : "    "; ta.value = ta.value.slice(0, s) + ins + ta.value.slice(ta.selectionEnd); ta.selectionStart = ta.selectionEnd = s + ins.length; } if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); } };
    app.querySelector("#pl-run").onclick = run;
    if (app.querySelector("#pl-step")) app.querySelector("#pl-step").onclick = () => openTrace(ta.value);
    app.querySelector("#pl-reset").onclick = () => { ta.value = STARTER[lang]; localStorage.setItem(key(), ta.value); };
    app.querySelectorAll("[data-l]").forEach((b) => b.onclick = () => { localStorage.setItem("tg-pl-lang", b.dataset.l); playgroundView(app); });
  };
})();
