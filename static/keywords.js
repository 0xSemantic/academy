/* Clickable code keywords: every known keyword/built-in/method in a code block opens a teaching card. */
(function () {
  const E = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  let KW = null, IDX = {}, loading = null;
  const LN = { python: "Python", go: "Go", javascript: "JavaScript", sql: "SQL" };
  const PY_KW = new Set("False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case".split(" "));
  const GO_KW = new Set("break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false".split(" "));
  const JS_KW = new Set("await break case catch class const continue default delete do else export extends finally for function if import in instanceof let new of return static super switch this throw try typeof var void while yield async null undefined true false".split(" "));
  const SQL_KW = new Set("select from where and or not in is null like between order by group having limit offset as on join inner left right full outer cross union all intersect except insert into values update set delete create table index primary key foreign references unique check default with recursive case when then else end distinct exists over partition asc desc begin commit rollback returning conflict do nothing explain query plan".split(" "));
  const RESERVED = { python: PY_KW, go: GO_KW, javascript: JS_KW, sql: SQL_KW };

  /* one JSON file per language, fetched the first time a code block in that language appears */
  const LOADING = {};
  function loadLang(lg) {
    if (!LN[lg]) return Promise.resolve([]);
    if (!LOADING[lg]) LOADING[lg] = fetch(`data/keywords/${lg}.json`).then((r) => (r.ok ? r.json() : [])).catch(() => []).then((list) => {
      KW = KW || {}; KW[lg] = list; const m = (IDX[lg] = new Map());
      list.forEach((e, i) => { e._lang = lg; e._i = i; [e.term, ...(e.aliases || [])].forEach((t) => { const k = lg === "sql" ? t.toLowerCase() : t; if (!m.has(k)) m.set(k, []); m.get(k).push(e); }); });
      return list;
    });
    return LOADING[lg];
  }
  function load(langs) {
    langs = langs || Object.keys(LN);
    return Promise.all(langs.map(loadLang)).then(() => KW);
  }
  window.loadKeywords = load;
  const find = (lang, term, method) => {
    const m = IDX[lang]; if (!m) return null; const all = m.get(lang === "sql" ? term.toLowerCase() : term); if (!all) return null;
    const pick = all.filter((e) => (method ? e.kind === "method" || e.kind === "function" || e.kind === "type" : e.kind !== "method"));
    return pick.length ? pick : method ? null : null;
  };

  /* tokenizer: strings, comments, numbers, words, multi-char operators */
  const TOK = /("""[\s\S]*?"""|'''[\s\S]*?'''|`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|#[^\n]*|\/\/[^\n]*|--[^\n]*|\/\*[\s\S]*?\*\/|\b\d[\d_]*(?:\.\d+)?\b|[A-Za-z_$][\w$]*|:=|===|!==|\?\.|\?\?|\.\.\.|\*\*|\/\/|=>|<-|\|\||&&|[\s\S])/g;
  function highlight(code, lang) {
    const res = RESERVED[lang] || new Set(); let out = "", prev = "", used = new Map();
    const isComment = (t) => (lang === "python" && t[0] === "#") || ((lang === "go" || lang === "javascript") && (t.startsWith("//") || t.startsWith("/*"))) || (lang === "sql" && t.startsWith("--"));
    for (const m of code.matchAll(TOK)) {
      const t = m[0];
      if (/^("|'|`)/.test(t)) { out += `<span class="sy-s">${E(t)}</span>`; prev = t; continue; }
      if (isComment(t)) { out += `<span class="sy-c">${E(t)}</span>`; continue; }
      if (/^\d/.test(t)) { out += `<span class="sy-n">${E(t)}</span>`; prev = t; continue; }
      if (/^[A-Za-z_$]/.test(t) || [":=", "===", "!==", "?.", "??", "...", "**", "//", "=>", "<-"].includes(t)) {
        const method = prev === "." || prev === "?.";
        const hit = find(lang, t, method) || (!method && find(lang, t, true) && lang === "sql" ? find(lang, t, true) : null);
        const reserved = res.has(lang === "sql" ? t.toLowerCase() : t);
        if (hit) { used.set(hit[0].term + "|" + (hit[0].applies_to || ""), hit[0]); out += `<span class="kw ${reserved ? "sy-k" : "sy-b"}" data-kw="${lang}|${hit[0]._i}" title="Click: what ${E(t)} does and how">${E(t)}</span>`; }
        else if (reserved) out += `<span class="sy-k">${E(t)}</span>`;
        else out += E(t);
        prev = t; continue;
      }
      if (!/\s/.test(t)) prev = t;
      out += E(t);
    }
    return { html: out, used: [...used.values()] };
  }

  function decorate(root) {
    if (!KW) return;
    root.querySelectorAll(".cb:not([data-kwd])").forEach((box) => {
      box.dataset.kwd = "1";
      const lang = (box.querySelector(".cblang")?.textContent || "").trim().toLowerCase();
      const code = box.querySelector("pre code"); if (!code) return;
      if (!IDX[lang]) { if (LN[lang]) { delete box.dataset.kwd; } return; }
      const { html, used } = highlight(code.textContent, lang); code.innerHTML = html;
      if (used.length) {
        const row = document.createElement("div"); row.className = "kwrow";
        row.innerHTML = `<span class="small muted">Keywords in this code (click to learn):</span> ${used.map((e) => `<button class="kwchip" data-kw="${lang}|${e._i}">${E(e.term)}</button>`).join("")}`;
        box.querySelector(".cbout").before(row);
      }
    });
  }
  const langsIn = (root) => [...new Set([...root.querySelectorAll(".cb:not([data-kwd]) .cblang")].map((x) => x.textContent.trim().toLowerCase()).filter((l) => LN[l]))];
  window.decorateKeywords = (root = document) => load(langsIn(root)).then(() => decorate(root));
  window.kwLoadLang = loadLang;
  new MutationObserver(() => { if (document.querySelector(".cb:not([data-kwd])")) decorateKeywords(); }).observe(document.body, { childList: true, subtree: true });

  function card(e) {
    const eq = Object.entries(e.equivalents || {}).map(([l, v]) => `<tr><td><b>${E(LN[l] || l)}</b></td><td><code>${E(v)}</code></td></tr>`).join("");
    return `<div class="kwcard"><div class="row"><span class="kwterm">${E(e.term)}</span><span class="tag">${E(LN[e._lang])}</span><span class="tag">${E(e.kind)}</span>${e.applies_to ? `<span class="tag">on ${E(e.applies_to)}</span>` : ""}<span class="tag">Level ${e.level}</span><span class="spacer"></span><button class="btn ghost" data-kwx>Close (Esc)</button></div>
      <p class="kwsum">${E(e.summary)}</p>
      ${e.syntax ? `<div class="small muted">Syntax</div><pre class="runpre">${E(e.syntax)}</pre>` : ""}
      <div class="callout key"><div class="ch">⚙️ How it works</div><p>${E(e.how_it_works)}</p></div>
      <div class="callout example"><div class="ch">⏱️ Cost</div><p>${E(e.complexity)}</p></div>
      <div class="small muted">Example (run it, edit it${e._lang === "python" ? ", step through it" : ""})</div>${codeBlock(e.example, e._lang)}
      ${e.output ? `<div class="small muted">Prints</div><pre class="runpre">${E(e.output)}</pre>` : ""}
      ${eq ? `<div class="small muted" style="margin-top:10px">Same idea in the other languages</div><table class="data">${eq}</table>` : ""}
      ${(e.pitfalls || []).length ? `<div class="callout warn"><div class="ch">⚠️ Watch out</div>${e.pitfalls.map((p) => `<p>• ${E(p)}</p>`).join("")}</div>` : ""}</div>`;
  }
  window.kwCard = card;
  function openCard(e) {
    document.querySelectorAll(".kwmodal").forEach((x) => x.remove());
    const m = document.createElement("div"); m.className = "modal kwmodal"; m.innerHTML = `<div class="mbox" style="width:min(820px,96vw)">${card(e)}</div>`;
    document.body.appendChild(m);
    const close = () => { m.remove(); document.removeEventListener("keydown", k); };
    const k = (ev) => { if (ev.key === "Escape") close(); };
    document.addEventListener("keydown", k); m.onclick = (ev) => { if (ev.target === m || ev.target.closest("[data-kwx]")) close(); };
  }
  document.addEventListener("click", (ev) => {
    const t = ev.target.closest("[data-kw]"); if (!t || !KW) return;
    const [lg, i] = t.dataset.kw.split("|"); const e = KW[lg] && KW[lg][+i]; if (e) openCard(e);
  });

  /* reference page */
  window.keywordsView = async function (app) {
    await load();
    let lang = sessionStorage.getItem("tg-kwlang") || prefLang(); if (!KW[lang] || !KW[lang].length) lang = Object.keys(KW).find((l) => KW[l].length) || "python";
    let q = sessionStorage.getItem("tg-kwq") || "";
    const total = Object.values(KW).reduce((a, l) => a + l.length, 0);
    const draw = () => {
      const list = (KW[lang] || []).filter((e) => !q || (e.term + " " + e.summary + " " + (e.applies_to || "")).toLowerCase().includes(q.toLowerCase()));
      const kinds = [...new Set(list.map((e) => e.kind))].sort();
      app.innerHTML = `<h1>Code Keywords</h1><p class="sub">${total} keywords, built-ins and methods across Python, Go, JavaScript and SQL. What each does, how it works inside, what it costs, the same thing in the other languages, and the traps. Every one is also clickable inside any code block on this site.</p>
        <div class="row"><div class="ctabbar">${Object.keys(LN).map((l) => `<button class="ctab ${l === lang ? "on" : ""}" data-kl="${l}">${LN[l]} <span class="muted small">${(KW[l] || []).length}</span></button>`).join("")}</div><span class="spacer"></span>
        <input id="kwq" class="callin" style="max-width:320px" placeholder="Search, e.g. enumerate, defer, reduce, JOIN" value="${E(q)}"><button class="btn" id="kwrand">🎲 Random</button></div>
        ${!list.length ? `<div class="result mid" style="margin-top:14px">${(KW[lang] || []).length ? "No match." : "This language's reference is not available yet."}</div>` : ""}
        ${kinds.map((k) => `<h2>${E(k)}</h2><div class="kwgrid">${list.filter((e) => e.kind === k).map((e) => `<button class="kwitem" data-kw="${lang}|${e._i}"><b>${E(e.term)}</b>${e.applies_to ? ` <span class="muted small">on ${E(e.applies_to)}</span>` : ""}<span>${E(e.summary)}</span></button>`).join("")}</div>`).join("")}`;
      app.querySelectorAll("[data-kl]").forEach((b) => (b.onclick = () => { lang = b.dataset.kl; sessionStorage.setItem("tg-kwlang", lang); draw(); }));
      const inp = app.querySelector("#kwq"); inp.oninput = () => { q = inp.value; sessionStorage.setItem("tg-kwq", q); const pos = inp.selectionStart; draw(); const n = app.querySelector("#kwq"); n.focus(); n.selectionStart = n.selectionEnd = pos; };
      app.querySelector("#kwrand").onclick = () => { const l = KW[lang] || []; if (l.length) openCard(l[Math.floor(Math.random() * l.length)]); };
    };
    draw();
  };
})();
