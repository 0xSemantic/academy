/* Semantic Academy front end. Vanilla JS, hash router. All data is static JSON; progress lives in IndexedDB via localapi.js. */
const $ = (s, el = document) => el.querySelector(s);
const app = $("#app");
const LV = ["", "Warm-up", "Core", "Practitioner", "Senior", "Boss"];
const LVC = ["", "var(--l1)", "var(--l2)", "var(--l3)", "var(--l4)", "var(--l5)"];
const TYPE = { mcq: "choice", multi: "multi", code: "code", sql: "sql", open: "spoken" };
const CAT = { coding: "Coding", technical: "Technical", system_design: "System design", debugging: "Debugging", security: "Security", ai_ml: "AI / ML",
  behavioral: "Behavioral", situational: "Situational", culture: "Culture", communication: "Communication", negotiation: "Negotiation",
  company: "Company", estimation: "Estimation", reasoning: "Reasoning", abbreviations: "Abbreviations", career: "Career",
  questions_to_ask: "Questions to ask", written: "Written" };
let timerHandle = null;

const api = (path, body) => window.LocalAPI.call(path, body);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmt = (s) => { s = Math.max(0, Math.round(s)); const m = Math.floor(s / 60); return `${m}:${String(s % 60).padStart(2, "0")}`; };
const pct = (x) => (x == null ? "–" : Math.round(x * 100) + "%");
const ago = (ts) => { if (!ts) return "never"; const d = (Date.now() / 1000 - ts) / 86400; return d < 1 ? "today" : d < 2 ? "yesterday" : Math.floor(d) + " days ago"; };
const unlockAll = () => localStorage.getItem("tg-unlock") === "1";
const scoreColor = (s) => (s == null ? "var(--dim)" : s >= 0.7 ? "var(--accent2)" : s >= 0.4 ? "var(--warn)" : "var(--bad)");

/* ---------- tiny markdown ---------- */
function md(src) {
  src = String(src ?? "");
  const blocks = [];
  if (window.codeTabs) src = src.replace(/(?:```(?:python|go|golang|javascript|js)[^\n]*\n[\s\S]*?```[ \t]*\n?(?:[ \t]*\n)*){2,}/g, (grp) => {
    const items = [...grp.matchAll(/```([\w]+)[^\n]*\n([\s\S]*?)```/g)].map((m) => ({ lang: m[1], code: m[2].replace(/\n$/, "") }));
    const ls = items.map((x) => normLang(x.lang));
    if (new Set(ls).size !== ls.length) return grp;
    blocks.push(codeTabs(items)); return `\n\u0000${blocks.length - 1}\u0000\n`; });
  src = src.replace(/```([\w+-]*)[^\n]*\n?([\s\S]*?)```/g, (_, lang, code) => {
    code = code.replace(/\n$/, "");
    if (lang === "diagram") blocks.push(window.renderDiagram ? renderDiagram(code) : `<pre>${esc(code)}</pre>`);
    else if (lang === "svg") blocks.push(`<figure class="dg">${code.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/\son\w+=/gi, " data-x=")}</figure>`);
    else if (window.codeBlock && /^(python|go|golang|sql|sqlite|javascript|js)$/i.test(lang)) blocks.push(codeBlock(code, lang));
    else if (window.codeBlock && /^(py|pgsql|postgres|postgresql|mysql|psql)$/i.test(lang)) blocks.push(codeBlock(code, /^py$/i.test(lang) ? "python" : "sql", { display: lang.toLowerCase() }));
    else blocks.push(`<pre><code class="lang-${esc(lang)}">${esc(code)}</code></pre>`);
    return `\u0000${blocks.length - 1}\u0000`; });
  const inline = (t) => esc(t)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<i>$2</i>")
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener" style="color:var(--info)">$1</a>');
  const out = []; let list = null; let table = []; let quote = null;
  const CALL = { "key idea": ["💡", "key"], "analogy": ["🧩", "analogy"], "example": ["🔎", "example"], "watch out": ["⚠️", "warn"], "warning": ["⚠️", "warn"],
    "interview tip": ["🎤", "tip"], "think": ["🤔", "think"], "remember": ["📌", "key"], "try it": ["🧪", "example"], "in plain english": ["🗣️", "analogy"], "real world": ["🌍", "world"], "without it": ["🚫", "warn"], "effect": ["📈", "example"], "better option": ["✅", "key"], "do it": ["🛠️", "doit"] };
  const flushQuote = () => { if (!quote) return; const txt = quote.join("\n"); const m = txt.match(/^\s*(?:\*\*)?([A-Za-z ]{3,20}?)(?:\*\*)?\s*:\s*(?:\*\*)?/);
    const k = m && CALL[m[1].trim().toLowerCase()]; const body = k ? txt.slice(m[0].length) : txt;
    out.push(`<div class="callout ${k ? k[1] : ""}">${k ? `<div class="ch">${k[0]} ${esc(m[1].trim())}</div>` : ""}${body.split(/\n/).map((l) => `<p>${inline(l)}</p>`).join("")}</div>`); quote = null; };
  const flushList = () => { if (list) { out.push(`<${list.t}>${list.items.map((i) => `<li>${inline(i)}</li>`).join("")}</${list.t}>`); list = null; } };
  const flushTable = () => {
    if (!table.length) return;
    const rows = table.filter((r) => !/^\s*\|?\s*:?-{2,}/.test(r)).map((r) => r.trim().replace(/^\||\|$/g, "").split("|"));
    out.push(`<table class="md">${rows.map((r, i) => `<tr>${r.map((c) => `<${i ? "td" : "th"}>${inline(c.trim())}</${i ? "td" : "th"}>`).join("")}</tr>`).join("")}</table>`);
    table = [];
  };
  for (const line of src.split("\n")) {
    const b = line.match(/^\u0000(\d+)\u0000$/);
    if (b) { flushList(); flushTable(); flushQuote(); out.push(blocks[+b[1]]); continue; }
    const qm = line.match(/^\s*>\s?(.*)/);
    if (qm) { flushList(); flushTable(); (quote = quote || []).push(qm[1]); continue; } else flushQuote();
    if (/^\s*\|.*\|\s*$/.test(line)) { flushList(); table.push(line); continue; } else flushTable();
    let m;
    if ((m = line.match(/^\s*[-*]\s+(.*)/))) { if (!list || list.t !== "ul") { flushList(); list = { t: "ul", items: [] }; } list.items.push(m[1]); continue; }
    if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) { if (!list || list.t !== "ol") { flushList(); list = { t: "ol", items: [] }; } list.items.push(m[1]); continue; }
    flushList();
    if ((m = line.match(/^(#{1,4})\s+(.*)/))) { out.push(`<h${m[1].length + 2}>${inline(m[2])}</h${m[1].length + 2}>`); continue; }
    if (line.trim() === "") { out.push(""); continue; }
    out.push(`<p>${inline(line)}</p>`);
  }
  flushList(); flushTable(); flushQuote();
  return out.join("\n").replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[+i]);
}

/* ---------- run queue (level runs, review, mock) ---------- */
const Q = {
  get() { try { return JSON.parse(sessionStorage.getItem("tg-queue")); } catch { return null; } },
  set(q) { sessionStorage.setItem("tg-queue", JSON.stringify(q)); },
  clear() { sessionStorage.removeItem("tg-queue"); },
};
async function startRun(items, mode, label, opts = {}) {
  if (!items.length) return alertBox("Nothing to practise here yet.");
  const s = await api("/api/session", { mode, series: opts.series || null });
  Q.set({ items, i: 0, mode, label, session: s.id, results: [], deadline: opts.totalSecs ? Date.now() + opts.totalSecs * 1000 : null });
  location.hash = `#/q/${items[0].series}/${items[0].qid}`;
}
function alertBox(msg) { const d = document.createElement("div"); d.className = "toast"; d.setAttribute("role", "alert"); d.textContent = msg; document.body.appendChild(d); setTimeout(() => d.remove(), 4000); }

/* ---------- router ---------- */
const NAVGROUP = { "": "home", dashboard: "dashboard", transcript: "progress", domains: "domains", domain: "domains", course: "domains", series: "domains", lesson: "domains", school: "domains", q: "practice",
  practice: "practice", review: "practice", mock: "practice", summary: "practice", library: "library", glossary: "library", keywords: "library", playground: "library", term: "library", progress: "progress", stats: "progress", exam: "domains", "claim-domain": "domains", cert: "progress", verify: "progress" };
async function route() {
  clearInterval(timerHandle); document.onkeydown = null; window.onkeydown = null;
  const h = location.hash.slice(1) || "/";
  const grp = NAVGROUP[h.split("/")[1] || ""] || "";
  document.querySelectorAll("[data-nav]").forEach((a) => { const on = a.dataset.nav === grp; a.classList.toggle("on", on); if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  document.body.dataset.page = h.split("/")[1] || "home";
  closeDrawer && closeDrawer();
  app.innerHTML = '<div class="loading">Loading…</div>';
  try {
    let m;
    if (h === "/") return await landingView();
    if (h === "/dashboard") return await dashboardView();
    if (h === "/transcript") return await transcriptView();
    if (h === "/domains") return await domainsView();
    if ((m = h.match(/^\/domain\/([\w-]+)/))) return await domainView(m[1]);
    if ((m = h.match(/^\/(?:course|series)\/([\w-]+)/))) return await courseView(m[1]);
    if ((m = h.match(/^\/q\/([\w-]+)\/([\w-]+)/))) return await questionView(m[1], m[2]);
    if ((m = h.match(/^\/lesson\/([\w-]+)\/([\w-]+)/))) return await lessonView(m[1], m[2]);
    if (h === "/school") return await courseView("school");
    if ((m = h.match(/^\/exam\/([\w-]+)/))) return await examView(m[1]);
    if ((m = h.match(/^\/claim-domain\/([\w-]+)/))) return await claimDomainView(m[1]);
    if ((m = h.match(/^\/cert\/([\w-]+)/))) return await certView(m[1]);
    if ((m = h.match(/^\/verify(?:\/([\w-]+))?/))) return await verifyView(m[1]);
    if (h === "/academy") { location.replace("#/domain/appsec"); return; }
    if (h === "/dojo") { location.replace("#/domain/software"); return; }
    if (h === "/series") { location.replace("#/domains"); return; }
    if ((m = h.match(/^\/term\/(\d+)/))) return await termView(+m[1]);
    if (h.startsWith("/glossary")) return await glossaryView(h.split("/")[2] || "browse");
    if (h === "/practice") return await practiceView();
    if (h === "/library") return await libraryView();
    if (h === "/review") return await reviewView();
    if (h === "/playground") return playgroundView(app);
    if (h === "/keywords") return await keywordsView(app);
    if (h === "/progress" || h === "/stats") return await progressView();
    if (h === "/mock") return await mockView();
    if (h === "/summary") return summaryView();
    app.innerHTML = `<h1>Page not found</h1><p class="sub">That address does not match a page. <a class="link" href="#/">Go home</a> or <a class="link" href="#/domains">browse the domains</a>.</p>`;
  } catch (e) {
    console.warn(e);
    app.innerHTML = `<div class="result bad"><b>Something went wrong:</b> ${esc(e.message)}<p class="muted">Check your connection and reload the page. Your progress is safe in this browser.</p><a class="btn" href="#/">Home</a></div>`;
  } finally { refreshReviewBadge(); if (window.bindPending) bindPending(app); if (window.shellAfterRoute) shellAfterRoute(); if (h !== window.__lastHash) { window.__lastHash = h; window.scrollTo(0, 0); } }
}
async function refreshReviewBadge() {
  try { const r = await api("/api/review"); document.querySelectorAll(".nav-review").forEach((b) => { b.textContent = r.length; b.classList.toggle("hidden", !r.length); }); } catch {}
}

/* ---------- dashboard (home) ---------- */
const HEAT_DARK = ["#1c2430", "#0e4429", "#006d32", "#26a641", "#39d353"], HEAT_LIGHT = ["#efe5cc", "#ecd590", "#d9ac3f", "#b07d0a", "#6e4a05"];
const heatPal = () => (document.documentElement.dataset.theme === "dark" ? HEAT_DARK : HEAT_LIGHT);
const tip = (() => { const t = document.createElement("div"); t.className = "tip hidden"; document.body.appendChild(t); return t; })();
function bindTips(root) {
  root.querySelectorAll("[data-tip]").forEach((el) => {
    el.onmousemove = (e) => { tip.innerHTML = el.dataset.tip; tip.classList.remove("hidden"); const w = tip.offsetWidth; tip.style.left = Math.min(e.clientX + 14, innerWidth - w - 10) + "px"; tip.style.top = e.clientY + 14 + "px"; };
    el.onmouseleave = () => tip.classList.add("hidden");
  });
}
function ring(v, size, stroke, color, inner) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, off = c * (1 - Math.max(0, Math.min(1, v)));
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--panel2)" stroke-width="${stroke}"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${off}" transform="rotate(-90 ${size / 2} ${size / 2})" style="transition:stroke-dashoffset 1s"/>
    ${inner || ""}</svg>`;
}
function heatmap(heat) {
  const cell = 13, gap = 3, weeks = Math.ceil(heat.length / 7);
  const first = new Date(heat[0].d + "T00:00"); const pad = (first.getDay() + 6) % 7; // Monday-first rows
  const cells = [...Array(pad).fill(null), ...heat];
  const lvl = (x) => { const a = x.n + 3 * (x.lessons || 0); return a === 0 ? 0 : a < 5 ? 1 : a < 12 ? 2 : a < 25 ? 3 : 4; };
  let svg = "", months = "";
  cells.forEach((x, i) => {
    const w = Math.floor(i / 7), d = i % 7;
    if (!x) return;
    const dt = new Date(x.d + "T00:00");
    if (dt.getDate() <= 7 && d === 0) months += `<text x="${28 + w * (cell + gap)}" y="10" class="ax">${dt.toLocaleString("en", { month: "short" })}</text>`;
    svg += `<rect x="${28 + w * (cell + gap)}" y="${16 + d * (cell + gap)}" width="${cell}" height="${cell}" rx="3" fill="${heatPal()[lvl(x)]}" data-tip="<b>${dt.toLocaleDateString("en", { weekday: "short", month: "short", day: "numeric" })}</b><br>${x.n} questions${x.lessons ? ` · ${x.lessons} lessons` : ""}${x.n ? `<br>${x.mins} min · avg ${pct(x.avg)}` : ""}"/>`;
  });
  const lab = ["Mon", "", "Wed", "", "Fri", "", ""].map((t, i) => t ? `<text x="0" y="${26 + i * (cell + gap)}" class="ax">${t}</text>` : "").join("");
  const W = 28 + Math.ceil(cells.length / 7) * (cell + gap);
  return `<svg viewBox="0 0 ${W} ${16 + 7 * (cell + gap)}" width="100%" style="max-width:${W * 1.25}px">${months}${lab}${svg}</svg>
    <div class="row small muted" style="justify-content:flex-end;gap:4px">Less ${heatPal().map((c) => `<span style="width:11px;height:11px;border-radius:3px;background:${c};display:inline-block"></span>`).join("")} More</div>`;
}
function lineChart(points, opts = {}) {
  const W = 560, H = 170, L = 34, R = 10, T = 12, B = 24;
  const xs = (i) => L + (i * (W - L - R)) / (points.length - 1), ys = (v) => T + (1 - v) * (H - T - B);
  const grid = [0, 0.5, 0.7, 1].map((g) => `<line x1="${L}" x2="${W - R}" y1="${ys(g)}" y2="${ys(g)}" class="${g === 0.7 ? "goal" : "grid"}"/><text x="${L - 6}" y="${ys(g) + 4}" class="ax" text-anchor="end">${g * 100}%</text>`).join("");
  let path = "", area = "", started = false, lastX = null;
  points.forEach((p, i) => { if (p.avg == null) return; path += `${started ? "L" : "M"}${xs(i)},${ys(p.avg)} `; if (!started) area = `M${xs(i)},${ys(0)} `; area += `L${xs(i)},${ys(p.avg)} `; started = true; lastX = xs(i); });
  if (started) area += `L${lastX},${ys(0)} Z`;
  const hits = points.map((p, i) => `<rect x="${xs(i) - (W - L - R) / points.length / 2}" y="${T}" width="${(W - L - R) / points.length}" height="${H - T - B}" fill="transparent" class="hit" data-i="${i}" data-tip="<b>${new Date(p.d + "T00:00").toLocaleDateString("en", { month: "short", day: "numeric" })}</b><br>${p.avg == null ? "no practice in last 7 days" : `7-day accuracy ${pct(p.avg)}<br>${p.n} answers in window`}"/>`).join("");
  const xl = [0, 14, 29].map((i) => `<text x="${xs(i)}" y="${H - 6}" class="ax" text-anchor="${i === 0 ? "start" : i === 29 ? "end" : "middle"}">${new Date(points[i].d + "T00:00").toLocaleDateString("en", { month: "short", day: "numeric" })}</text>`).join("");
  const last = [...points].reverse().find((p) => p.avg != null);
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" class="chart">${grid}<text x="${W - R}" y="${ys(0.7) - 5}" class="ax" text-anchor="end">mastery line</text>
    ${started ? `<path d="${area}" fill="var(--accent2)" opacity=".12"/><path d="${path}" fill="none" stroke="var(--accent2)" stroke-width="2" stroke-linejoin="round"/>` : `<text x="${W / 2}" y="${H / 2}" class="ax" text-anchor="middle">Answer a few questions to start your trend line</text>`}
    ${last ? `<circle cx="${xs(points.lastIndexOf(last))}" cy="${ys(last.avg)}" r="4.5" fill="var(--accent2)" stroke="var(--panel)" stroke-width="2"/>` : ""}
    <line class="xhair hidden" y1="${T}" y2="${H - B}" stroke="var(--muted)" stroke-dasharray="3 3"/>${xl}${hits}</svg>`;
}
function barsChart(days) {
  const W = 560, H = 150, L = 30, R = 6, T = 10, B = 22, n = days.length;
  const max = Math.max(30, ...days.map((d) => d.mins));
  const bw = (W - L - R) / n, ys = (v) => T + (1 - v / max) * (H - T - B);
  const bars = days.map((d, i) => {
    const x = L + i * bw + 2, h = (H - B) - ys(d.mins), w = bw - 4;
    const y = ys(d.mins), r = Math.min(4, h, w / 2);
    const p = h > 0 ? `M${x},${H - B} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${H - B} Z` : "";
    return `${p ? `<path d="${p}" fill="var(--info)"/>` : ""}<rect x="${L + i * bw}" y="${T}" width="${bw}" height="${H - T - B}" fill="transparent" data-tip="<b>${new Date(d.d + "T00:00").toLocaleDateString("en", { weekday: "short", month: "short", day: "numeric" })}</b><br>${d.mins} min · ${d.n} questions${d.lessons ? ` · ${d.lessons} lessons` : ""}"/>
      ${i % 2 === 0 || n < 10 ? `<text x="${L + i * bw + bw / 2}" y="${H - 6}" class="ax" text-anchor="middle">${new Date(d.d + "T00:00").toLocaleDateString("en", { weekday: "narrow" })}</text>` : ""}`;
  }).join("");
  const g = [0, max / 2, max].map((v) => `<line x1="${L}" x2="${W - R}" y1="${ys(v)}" y2="${ys(v)}" class="grid"/><text x="${L - 6}" y="${ys(v) + 4}" class="ax" text-anchor="end">${Math.round(v)}</text>`).join("");
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" class="chart">${g}${bars}</svg>`;
}
function hbar(label, v, sub, href) {
  return `<${href ? `a href="${href}"` : "div"} class="hb" data-tip="<b>${esc(label)}</b><br>${sub}"><span class="hbl">${esc(label)}</span><span class="bar"><i style="width:${Math.round((v || 0) * 100)}%;background:${scoreColor(v)}"></i></span><span class="hbv">${pct(v)}</span></${href ? "a" : "div"}>`;
}
function lessonList(sid, lessons) {
  return lessons.map((l) => `<a class="qrow lrow" href="#/lesson/${sid}/${l.id}"><span class="st ${l.done ? "ok" : ""}">${l.done ? "✓" : "📖"}</span>
    <span class="p"><b>${esc(l.title)}</b> <span class="muted small">· ${CAT[l.category] || esc(l.category)}</span></span>
    <span class="ty">${l.terms} terms</span><span class="t">${l.minutes} min</span><span class="t">${(l.practice || []).length} q</span></a>`).join("");
}
/* ---------- glossary ---------- */
async function glossaryView(mode) {
  const g = await api("/api/glossary");
  if (!g.length) { app.innerHTML = `<h1>Glossary</h1><div class="result mid">The glossary is still being written. Refresh in a little while.</div>`; return; }
  const key = (e) => e.abbr + "|" + e.full;
  const cats = [...new Set(g.map((e) => e.category))].sort();
  let cat = sessionStorage.getItem("tg-gcat") || "";
  const pool = () => g.filter((e) => !cat || e.category === cat);
  const known = g.filter((e) => e.progress && e.progress.known).length;
  const head = `<h1>Glossary</h1><p class="sub">${g.length} terms · ${known} known. Interviewers and job posts use these constantly; know the expansion and what it means in practice.</p>
    <div class="row"><a class="btn ${mode === "browse" ? "primary" : ""}" href="#/glossary">Browse</a><a class="btn ${mode === "cards" ? "primary" : ""}" href="#/glossary/cards">Flashcards</a><a class="btn ${mode === "quiz" ? "primary" : ""}" href="#/glossary/quiz">Quiz</a><span class="spacer"></span>
    <select id="gcat" style="padding:7px;background:var(--panel2);color:var(--text);border:1px solid var(--line);border-radius:8px"><option value="">All categories</option>${cats.map((c) => `<option ${c === cat ? "selected" : ""}>${c}</option>`).join("")}</select></div>`;
  const bindCat = () => { $("#gcat").onchange = (e) => { cat = e.target.value; sessionStorage.setItem("tg-gcat", cat); glossaryView(mode); }; };
  const mark = (e, ok) => api("/api/glossary", { term: key(e), correct: ok });
  if (mode === "browse") {
    app.innerHTML = head + `<input id="gq" placeholder="Search (e.g. RLS, idempotency, vesting)…" style="width:100%;margin:16px 0;padding:11px 14px;background:var(--panel);color:var(--text);border:1px solid var(--line);border-radius:10px;font-size:15px"><div id="gl"></div>`;
    bindCat();
    const draw = () => {
      const q = $("#gq").value.toLowerCase();
      const xs = pool().filter((e) => !q || (e.abbr + " " + e.full + " " + e.meaning).toLowerCase().includes(q)).slice(0, 300);
      $("#gl").innerHTML = `<table class="data">${xs.map((e) => `<tr><td style="width:18%"><b>${esc(e.abbr)}</b>${e.progress && e.progress.known ? ' <span class="pass">✓</span>' : ""}</td><td><b>${esc(e.full)}</b><br>${esc(e.meaning)}${e.why ? `<br><span class="muted small">Interview: ${esc(e.why)}</span>` : ""}${e.example ? `<br><span class="muted small">e.g. ${esc(e.example)}</span>` : ""}${seenIn(e)}</td><td class="muted small" style="width:14%">${esc(e.category)}</td></tr>`).join("")}</table>`;
    };
    $("#gq").oninput = draw; draw(); $("#gq").focus(); return;
  }
  // weakest first: unknown, then least correct
  const order = shuffle(pool()).sort((a, b) => ((a.progress?.known || 0) - (b.progress?.known || 0)));
  let i = 0, right = 0, total = 0;
  if (mode === "cards") {
    const show = () => {
      const e = order[i % order.length]; let flipped = false;
      app.innerHTML = head + `<div class="flash" id="fc"><div class="big">${esc(e.abbr)}</div><div class="muted small">${esc(e.category)} · click or press Space to flip</div></div>
        <div class="row" style="justify-content:center;margin-top:14px"><button class="btn" id="no">✗ Didn't know <kbd>1</kbd></button><button class="btn good" id="yes">✓ Knew it <kbd>2</kbd></button></div>
        <p class="muted small" style="text-align:center">${i + 1} of ${order.length} · session ${right}/${total}</p>`;
      bindCat();
      const flip = () => { if (flipped) return; flipped = true; $("#fc").innerHTML = `<div class="big">${esc(e.abbr)}</div><h2 style="margin:6px 0">${esc(e.full)}</h2><p>${esc(e.meaning)}</p>${e.why ? `<p class="muted">Interview: ${esc(e.why)}</p>` : ""}${e.example ? `<p class="muted small">e.g. ${esc(e.example)}</p>` : ""}${seenIn(e)}`; };
      const ans = async (ok) => { flip(); total++; right += ok; await mark(e, ok); i++; setTimeout(show, ok ? 150 : 900); };
      $("#fc").onclick = flip; $("#yes").onclick = () => ans(1); $("#no").onclick = () => ans(0);
      document.onkeydown = (k) => { if (k.key === " ") { k.preventDefault(); flip(); } if (k.key === "1") ans(0); if (k.key === "2") ans(1); };
    };
    return show();
  }
  // quiz: alternate abbr->full and meaning->abbr
  const ask = () => {
    const e = order[i % order.length]; const reverse = i % 2 === 1;
    const same = shuffle(g.filter((x) => x !== e && x.category === e.category && x.full !== e.full));
    const others = (same.length >= 3 ? same : shuffle(g.filter((x) => x !== e))).slice(0, 3);
    const opts = shuffle([e, ...others]);
    app.innerHTML = head + `<div class="prompt" style="margin-top:16px">${reverse ? `<p class="muted small">Which term matches this meaning?</p><p style="font-size:17px">${esc(e.meaning)}</p>` : `<p class="muted small">What does this stand for?</p><div class="big">${esc(e.abbr)}</div>`}</div>
      <div class="opts">${opts.map((o, j) => `<div class="opt" data-j="${j}"><span class="k">${j + 1}</span><div>${reverse ? `<b>${esc(o.abbr)}</b> · ${esc(o.full)}` : esc(o.full)}</div></div>`).join("")}</div>
      <div id="qr"></div><p class="muted small">Score this session: ${right}/${total}</p>`;
    bindCat();
    let done = false;
    const pick = async (j) => {
      if (done) return; done = true; const ok = opts[j] === e; total++; right += ok;
      app.querySelectorAll(".opt").forEach((x, k) => { if (opts[k] === e) x.classList.add("right"); else if (k === j) x.classList.add("wrong"); });
      await mark(e, ok);
      $("#qr").innerHTML = `<div class="result ${ok ? "good" : "bad"}"><b>${esc(e.abbr)}: ${esc(e.full)}</b><p>${esc(e.meaning)}</p>${e.why ? `<p class="muted">Interview: ${esc(e.why)}</p>` : ""}<div class="row"><span class="spacer"></span><button class="btn primary" id="gn">Next <kbd>Enter</kbd></button></div></div>`;
      $("#gn").onclick = () => { i++; ask(); };
    };
    app.querySelectorAll(".opt").forEach((x) => x.onclick = () => pick(+x.dataset.j));
    document.onkeydown = (k) => { const n = parseInt(k.key); if (n >= 1 && n <= 4) pick(n - 1); if (k.key === "Enter" && done) { i++; ask(); } };
  };
  ask();
}

const shuffle = (a) => a.map((x) => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map((p) => p[1]);
/* ---------- question ---------- */
async function questionView(sid, qid) {
  const s = await api(`/api/series/${sid}`);
  const q = s.questions.find((x) => x.id === qid);
  if (!q) throw new Error("Question not found");
  const run = Q.get();
  const inRun = run && run.items[run.i] && run.items[run.i].series === sid && run.items[run.i].qid === qid;
  const mock = inRun && run.mode === "mock";
  trackVisit(sid, { type: "q", id: qid, title: q.topic, course: s.course.title });
  const baseDraft = `tg-draft-${sid}-${qid}`;
  let cur = null;
  const setLang = (l) => { cur = l; Object.assign(q, { language: l, starter: q.langs[l].starter, tests: q.langs[l].tests, hidden_tests: q.langs[l].hidden_tests }); };
  if (q.langs) setLang(q.langs[prefLang()] ? prefLang() : Object.keys(q.langs)[0]);
  const dk = () => (q.langs ? `${baseDraft}-${cur}` : baseDraft);
  const isPy = () => q.type === "code" && (q.language || "python") === "python", isJs = () => q.language === "javascript";
  let hinted = false, submitted = false, selected = q.type === "multi" ? new Set() : null;
  const t0 = Date.now(); let paused = 0, pauseStart = null;
  const elapsed = () => (Date.now() - t0 - paused - (pauseStart ? Date.now() - pauseStart : 0)) / 1000;

  let answerHtml = "";
  if (q.type === "mcq" || q.type === "multi") {
    answerHtml = `<div class="opts">${q.options.map((o, i) => `<div class="opt" data-i="${i}"><span class="k">${i + 1}</span><div>${md(o).replace(/^<p>|<\/p>$/g, "")}</div></div>`).join("")}</div>
      ${q.type === "multi" ? `<p class="muted small">Select all that apply (${q.pick} correct). Wrong picks cost points.</p>` : ""}`;
  } else if (q.type === "code" || q.type === "sql") {
    const lang = q.type === "sql" ? "SQLite" : LNAME[q.language || "python"];
    const ex = q.type === "code" ? `<div class="box" id="exbox" ${q.tests ? "" : 'style="display:none"'}><h4>Example tests (<span id="hidn">${q.hidden_tests || 0}</span> more hidden)</h4><pre id="extests">${esc((q.tests || []).join("\n"))}</pre></div>` : "";
    const tabs = q.langs ? `<div class="ctabbar qtabs">${Object.keys(q.langs).map((l) => `<button class="ctab qtab ${l === cur ? "on" : ""}" data-ql="${l}">${LNAME[l] || l}</button>`).join("")}<span class="muted small" style="margin-left:10px;align-self:center">Same problem in every language. Pick one; your draft is kept per language.</span></div>` : "";
    const schema = q.type === "sql" ? `<div class="box"><h4>Schema and data</h4><pre>${esc(q.schema.replace(/;\s*/g, ";\n"))}</pre></div>` : "";
    answerHtml = `${tabs}${ex}${schema}<div class="row small muted" style="margin-bottom:6px"><span id="langlbl">${lang}</span><span class="spacer"></span><span><kbd>Tab</kbd> indent · <kbd>Ctrl</kbd>+<kbd>Enter</kbd> run</span></div>
      <textarea class="code" id="code" spellcheck="false">${esc(localStorage.getItem(dk()) ?? q.starter ?? "")}</textarea>
      <div class="row" style="margin-top:8px"><button class="btn" id="run">▶ Run tests</button>${q.type === "code" ? `<button class="btn" id="step" ${isPy() ? "" : 'style="display:none"'}>👣 Step through</button>` : ""}<button class="btn ghost" id="reset">Reset to starter</button><span class="spacer"></span><button class="btn ghost" id="toplay">⧉ Open in Playground</button></div>
      ${q.type === "code" ? `<div class="row" id="callrow" style="margin-top:8px;${q.language === "go" ? "display:none" : ""}"><input id="callin" class="callin" placeholder="Try your own call, e.g. ${esc(firstCall(q.language, q.tests) || "solve(...)")}" spellcheck="false"><button class="btn" id="callrun">Run my call</button></div>${q.language === "go" || q.langs?.go ? `<div class="muted small" id="gonote" style="margin-top:6px;${q.language === "go" ? "" : "display:none"}">Go: "Run tests" compiles and runs the hidden harness. To experiment freely, open the Playground and add a func main.</div>` : ""}` : ""}
      ${q.type === "sql" ? `<div class="muted small" style="margin-top:6px">Tip: "Run tests" shows your rows next to the expected rows. Use the Playground to explore the data freely.</div>` : ""}
      <div id="runout"></div>`;
  } else {
    answerHtml = `<p class="muted small">Answer as you would say it in the interview. Aim for a clear structure: point, evidence from your real work, result. ${q.rubric_count} things a strong answer covers.</p>
      <textarea class="ans" id="ans" placeholder="Type your answer…">${esc(localStorage.getItem(dk()) ?? "")}</textarea><div class="muted small" id="wc"></div>`;
  }

  app.innerHTML = `
    <div class="qtop">
      <a class="muted" href="#/course/${sid}">← ${esc(s.course.title)}</a>
      <span class="lv tag" style="color:${LVC[q.level]};border-color:${LVC[q.level]}">L${q.level} ${LV[q.level]}</span>
      <span class="tag">${esc(q.topic)}</span><span class="tag">${TYPE[q.type]}</span>
      ${inRun ? `<span class="muted small">${esc(run.label)} · ${run.i + 1} / ${run.items.length}</span>` : ""}
      <span class="spacer"></span>
      ${mock ? "" : `<button class="btn ghost" id="pause">Pause</button>`}
      <div class="timer" id="timer">${fmt(q.time_limit)}</div>
    </div>
    <div class="tbar"><i id="tbar" style="width:100%"></i></div>
    ${mock && run.deadline ? `<p class="muted small" id="mockclock"></p>` : ""}
    <div class="prompt">${md(q.prompt)}</div>
    ${answerHtml}
    <div class="row" style="margin-top:16px">
      ${mock ? "" : `<button class="btn ghost" id="hint" title="Shows the guide, caps this attempt at 50%">Hint (caps score at 50%)</button><button class="btn ghost" id="qnote" title="Write a note to your future self about this question">Note to self</button>`}
      <span class="spacer"></span>
      ${inRun ? `<button class="btn ghost" id="skip">Skip</button>` : ""}
      <button class="btn primary" id="submit">Submit <kbd>Ctrl</kbd>+<kbd>S</kbd></button>
    </div>
    <div id="hintbox"></div><div id="notebox"></div><div id="result"></div><div id="learn"></div>`;
  if ($("#qnote")) $("#qnote").onclick = () => noteForm($("#notebox"), { series: sid, qid, label: q.topic });

  // timer
  const tEl = $("#timer"), bar = $("#tbar");
  const tick = () => {
    const e = elapsed(), left = q.time_limit - e;
    tEl.textContent = left >= 0 ? fmt(left) : "+" + fmt(-left);
    tEl.className = "timer" + (left < 0 ? " over" : left < q.time_limit * 0.25 ? " warn" : "");
    bar.style.width = Math.max(0, (left / q.time_limit) * 100) + "%";
    bar.style.background = left < q.time_limit * 0.25 ? "var(--warn)" : "var(--accent2)";
    const mc = $("#mockclock");
    if (mc && run.deadline) { const l = (run.deadline - Date.now()) / 1000; mc.textContent = `Interview clock: ${l >= 0 ? fmt(l) + " left" : "over by " + fmt(-l)}`; }
  };
  tick(); timerHandle = setInterval(() => { if (!submitted) tick(); }, 500);
  const pb = $("#pause");
  if (pb) pb.onclick = () => {
    if (pauseStart) { paused += Date.now() - pauseStart; pauseStart = null; pb.textContent = "Pause"; $(".prompt").style.filter = ""; }
    else { pauseStart = Date.now(); pb.textContent = "Resume"; $(".prompt").style.filter = "blur(6px)"; }
  };

  // inputs
  if (q.type === "mcq" || q.type === "multi") {
    const opts = [...app.querySelectorAll(".opt")];
    const pick = (i) => {
      if (submitted) return;
      if (q.type === "mcq") { selected = i; opts.forEach((o, j) => o.classList.toggle("sel", j === i)); }
      else { selected.has(i) ? selected.delete(i) : selected.add(i); opts.forEach((o, j) => o.classList.toggle("sel", selected.has(j))); }
    };
    opts.forEach((o) => o.onclick = () => pick(+o.dataset.i));
    document.onkeydown = (e) => {
      if (e.target.tagName === "TEXTAREA") return;
      const n = parseInt(e.key); if (n >= 1 && n <= q.options.length) pick(n - 1);
      if (e.key === "Enter" && !submitted) submit(); else if (e.key === "Enter" && submitted) next();
    };
  } else {
    const ta = $("#code") || $("#ans");
    ta.focus();
    const save = () => localStorage.setItem(dk(), ta.value);
    ta.oninput = () => { save(); if ($("#wc")) $("#wc").textContent = (ta.value.match(/\w+/g) || []).length + " words"; };
    ta.oninput();
    ta.onkeydown = (e) => {
      if (e.key === "Tab" && ta.id === "code") {
        e.preventDefault(); const st = ta.selectionStart, en = ta.selectionEnd, ins = q.language === "go" ? "\t" : "    ";
        ta.value = ta.value.slice(0, st) + ins + ta.value.slice(en); ta.selectionStart = ta.selectionEnd = st + ins.length; save();
      }
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && ta.id === "code") { e.preventDefault(); runCode(); }
    };
    document.onkeydown = (e) => { if (e.key === "Enter" && submitted && e.target.tagName !== "TEXTAREA") next(); };
    if ($("#reset")) $("#reset").onclick = () => { ta.value = q.starter || ""; save(); };
    app.querySelectorAll(".qtab").forEach((b) => b.onclick = () => {
      save(); setLang(b.dataset.ql); localStorage.setItem("tg-lang", cur);
      app.querySelectorAll(".qtab").forEach((x) => x.classList.toggle("on", x === b));
      ta.value = localStorage.getItem(dk()) ?? q.starter ?? ""; $("#langlbl").textContent = LNAME[cur];
      $("#exbox").style.display = q.tests ? "" : "none"; $("#extests").textContent = (q.tests || []).join("\n"); $("#hidn").textContent = q.hidden_tests || 0;
      $("#step").style.display = isPy() ? "" : "none"; $("#callrow").style.display = cur === "go" ? "none" : "";
      if ($("#gonote")) $("#gonote").style.display = cur === "go" ? "" : "none";
      $("#callin").value = ""; $("#callin").placeholder = "Try your own call, e.g. " + (firstCall(cur, q.tests) || "solve(...)"); $("#runout").innerHTML = ""; ta.focus(); });
    if ($("#run")) $("#run").onclick = runCode;
    const fullCall = () => withCall(q.language, ta.value, ($("#callin") && $("#callin").value.trim()) || firstCall(q.language, q.tests) || "None");
    if ($("#callrun")) { $("#callrun").onclick = async () => { $("#runout").innerHTML = `<div class="runout muted">Running…</div>`; $("#runout").innerHTML = `<div class="runout">${await runSnippet(q.language || "python", fullCall())}</div>`; }; $("#callin").onkeydown = (e) => { if (e.key === "Enter") $("#callrun").click(); }; }
    if ($("#step")) $("#step").onclick = () => openTrace(fullCall(), "your code");
    if ($("#toplay")) $("#toplay").onclick = () => { sessionStorage.setItem("tg-play", JSON.stringify({ lang: q.type === "sql" ? "sql" : q.language || "python", code: q.type === "sql" || q.language === "go" ? ta.value : fullCall(), schema: q.schema || "" })); window.open("#/playground", "_blank"); };
  }
  window.onkeydown = (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); if (!submitted) submit(); } };

  async function runCode() {
    const out = $("#runout"); out.innerHTML = `<div class="runout muted">Running…</div>`;
    try { const r = await api("/api/run", { series: sid, qid, code: $("#code").value, language: q.langs ? cur : undefined }); out.innerHTML = runHtml(r, true); }
    catch (e) { out.innerHTML = `<div class="runout fail">${esc(e.message)}</div>`; }
  }
  if ($("#hint")) $("#hint").onclick = async () => {
    if (hinted) return; hinted = true; const h = await api(`/api/hint/${sid}/${qid}`);
    $("#hintbox").innerHTML = `<div class="box guide"><h4>Hint (score capped at 50%)</h4>${md(h.guide)}</div>`; $("#hint").disabled = true;
  };
  if ($("#skip")) $("#skip").onclick = () => next(true);
  $("#submit").onclick = () => { if (!submitted) submit(); };

  async function submit() {
    let response;
    if (q.type === "mcq") { if (selected == null) return alertBox("Pick an option first (keys 1 to 4)."); response = selected; }
    else if (q.type === "multi") { if (!selected.size) return alertBox("Pick at least one option."); response = [...selected].sort(); }
    else response = ($("#code") || $("#ans")).value;
    if (q.type === "open" && (response.match(/\w+/g) || []).length < 15) return alertBox("Give it a real attempt first (at least a few sentences). That is how this works.");
    submitted = true; clearInterval(timerHandle);
    $("#submit").disabled = true; $("#submit").textContent = "Grading…";
    const spent = elapsed();
    const r = await api("/api/submit", { series: sid, qid, response, time_spent: spent, hinted, session: inRun ? run.session : null, mode: inRun ? run.mode : "practice", language: q.langs ? cur : undefined });
    if (q.type !== "open") localStorage.removeItem(dk());
    showResult(r, spent);
  }

  function showResult(r, spent) {
    $("#submit").textContent = "Submitted";
    if (q.type === "mcq" || q.type === "multi") {
      const ans = Array.isArray(r.answer) ? r.answer : [r.answer];
      app.querySelectorAll(".opt").forEach((o, j) => {
        if (ans.includes(j)) o.classList.add("right"); else if (o.classList.contains("sel")) o.classList.add("wrong");
        if (r.option_notes && r.option_notes[j]) o.querySelector("div").insertAdjacentHTML("beforeend", `<div class="onote">${ans.includes(j) ? "✓ " : "✗ "}${md(r.option_notes[j]).replace(/^<p>|<\/p>$/g, "")}</div>`);
      });
    }
    const over = spent > q.time_limit;
    const timeLine = `<span class="muted small">Time ${fmt(spent)} of ${fmt(q.time_limit)}${over ? ' · <span class="fail">overtime (-20%)</span>' : ""}${r.hint_penalty ? " · hint used (max 50%)" : ""}</span>`;
    let html;
    if (r.needs_self_score) {
      html = `<div class="result mid"><div class="row"><b>Grade yourself honestly</b><span class="spacer"></span>${timeLine}</div>
        <p class="muted small">Tick only what your answer clearly covered. Compare with the model answer below. Be strict: honest scores make your review queue and dashboard useful.</p>
        <div class="chips">${r.keywords.map((k) => `<span class="${r.keywords_hit.includes(k) ? "hit" : ""}">${esc(k)}</span>`).join("")} <span class="muted small">${r.words} words</span></div>
        <div class="rubric">${r.rubric.map((x, i) => `<label><input type="checkbox" value="${i}"> ${md(x).replace(/^<p>|<\/p>$/g, "")}</label>`).join("")}</div>
        <div class="row"><button class="btn good" id="selfsave">Save my score</button><span id="selfres"></span></div>
        <div class="box model"><h4>Model answer</h4>${md(r.model_answer)}</div>
        ${altHtml(r.alternatives)}
        <div class="box"><h4>Why this matters</h4>${md(r.explanation)}</div>
        <div class="box guide"><h4>How to get better at this</h4>${md(r.guide)}</div>
        ${r.pitfall ? `<div class="box pit"><h4>Common trap</h4>${md(r.pitfall)}</div>` : ""}
        <div class="row" style="margin-top:12px"><span class="spacer"></span><button class="btn primary" id="next" disabled>Next →</button></div></div>`;
    } else {
      const s = r.score ?? 0, cls = s >= 0.7 ? "good" : s >= 0.4 ? "mid" : "bad";
      const verdict = r.ungraded ? "Not graded" : r.correct ? (over ? "Correct, but too slow" : "Correct") : s > 0 ? "Partly right" : "Not quite";
      html = `<div class="result ${r.ungraded ? "mid" : cls}"><div class="row">${r.ungraded ? "" : `<span class="score" style="color:${scoreColor(s)}">${pct(s)}</span>`}<b>${verdict}</b><span class="spacer"></span>${timeLine}</div>
        ${r.ungraded ? `<p class="muted">This language cannot run in your browser yet, so this attempt is not scored. Compare your code with the reference solution below.</p>` : ""}
        ${r.run ? runHtml(r.run) : ""}
        <div class="box"><h4>Explanation</h4>${md(r.explanation)}</div>
        ${!r.correct ? `<div class="box guide"><h4>Guide: what to fix and study</h4>${md(r.guide)}</div>` : ""}
        ${r.pitfall ? `<div class="box pit"><h4>Common trap</h4>${md(r.pitfall)}</div>` : ""}
        ${altHtml(r.alternatives)}
        ${r.solution ? `<details ${r.correct ? "" : "open"}><summary class="muted" style="cursor:pointer;margin:10px 0">Reference solution${r.solutions_by_lang ? " in every language" : ""} (run it, edit it, step through it)</summary>${
          r.solutions_by_lang ? codeTabs(Object.entries(r.solutions_by_lang).map(([l, code]) => ({ lang: l, code: l === "go" ? code : withCall(l, code, firstCall(l, l === cur ? q.tests : (q.langs[l].tests || [])) || "None") })))
          : codeBlock(q.type === "sql" || q.language === "go" ? r.solution : withCall(q.language || "python", r.solution, firstCall(q.language || "python", q.tests) || "None"), q.type === "sql" ? "sql" : q.language || "python", { schema: q.schema || "" })}</details>` : ""}
        <div class="row" style="margin-top:12px">${!r.correct && (q.type === "code" || q.type === "sql") ? `<button class="btn" id="retry">Try again</button>` : ""}<span class="spacer"></span><button class="btn primary" id="next">${inRun && run.i + 1 >= run.items.length ? "Finish" : "Next →"} <kbd>Enter</kbd></button></div></div>`;
      if (inRun && !r.ungraded) { run.results.push({ series: sid, qid, score: s, topic: q.topic, level: q.level, type: q.type, spent, limit: q.time_limit }); Q.set(run); }
    }
    $("#result").innerHTML = html;
    learnPanel(sid, qid, q, r).then((h) => { const el = $("#learn"); if (el) el.innerHTML = h; }).catch((e) => console.warn(e));
    $("#result").scrollIntoView({ behavior: "smooth", block: "start" });
    if ($("#next")) $("#next").onclick = () => next();
    if ($("#retry")) $("#retry").onclick = () => route();
    if ($("#selfsave")) $("#selfsave").onclick = async () => {
      const ticks = [...app.querySelectorAll(".rubric input:checked")].map((x) => +x.value);
      const res = await api("/api/selfscore", { attempt_id: r.attempt_id, ticks });
      $("#selfres").innerHTML = `<b style="color:${scoreColor(res.score)}">${pct(res.score)}</b>`;
      $("#selfsave").disabled = true; $("#next").disabled = false; localStorage.removeItem(dk());
      if (inRun) { run.results.push({ series: sid, qid, score: res.score, topic: q.topic, level: q.level, type: q.type, spent, limit: q.time_limit }); Q.set(run); }
    };
  }

  function next(skipped) {
    document.onkeydown = null; window.onkeydown = null;
    const r = Q.get();
    if (!(r && inRun)) { location.hash = `#/course/${sid}`; return; }
    if (skipped) { r.results.push({ series: sid, qid, score: 0, topic: q.topic, level: q.level, type: q.type, skipped: true, spent: elapsed(), limit: q.time_limit }); }
    r.i += 1; Q.set(r);
    if (r.i >= r.items.length) { api("/api/session", { id: r.session, finish: true }); location.hash = "#/summary"; }
    else location.hash = `#/q/${r.items[r.i].series}/${r.items[r.i].qid}`;
  }
}

function altHtml(al) {
  if (!al || !al.length) return "";
  return `<div class="box alt"><h4>Other ways to solve this (${al.length})</h4>${al.map((a) => `<details><summary><b>${esc(a.title)}</b></summary>${md(a.approach)}${a.code ? codeBlock(a.code, /^\s*(SELECT|WITH|CREATE|INSERT)/i.test(a.code) ? "sql" : /package main|func \w+\(/.test(a.code) && !/def /.test(a.code) ? "go" : "python") : ""}${a.tradeoffs ? `<p class="muted small"><b>Trade-offs:</b> ${esc(a.tradeoffs)}</p>` : ""}</details>`).join("")}</div>`;
}
function runHtml(r, preview) {
  if (r.error) return `<div class="runout fail">${esc(r.error)}</div>`;
  const lines = (r.results || []).map((x) => x.call ? `<span class="${x.ok ? "pass" : "fail"}">${x.ok ? "✓" : "✗"}</span> <b>${esc(x.call)}</b>\n    expected <span class="pass">${esc(x.expected)}</span>${x.ok ? "" : `   got <span class="fail">${esc(x.got)}</span>`}${x.stdout ? `\n    printed: ${esc(x.stdout.trim())}` : ""}`
    : `<span class="${x.ok ? "pass" : "fail"}">${x.ok ? "✓" : "✗"}</span> ${esc(x.test)}${x.ok ? "" : `\n    <span class="fail">${esc(x.error || "")}</span>`}${x.stdout ? `\n    printed: ${esc(x.stdout.trim())}` : ""}`).join("\n");
  const rows = r.rows ? `\n\nYour rows:\n${esc(r.rows.map((x) => JSON.stringify(x)).join("\n"))}` : "";
  return `<div class="runout"><b class="${r.passed === r.total ? "pass" : "fail"}">${r.passed}/${r.total} tests passed</b>${preview ? ' <span class="muted">(practice run, not graded)</span>' : ""}\n${lines}${rows}${r.stdout ? `\n\nstdout:\n${esc(r.stdout)}` : ""}</div>`;
}

/* ---------- summary after a run ---------- */
function summaryView() {
  const r = Q.get();
  if (!r) { location.hash = "#/"; return; }
  const res = r.results; const avg = res.length ? res.reduce((a, x) => a + (x.score || 0), 0) / res.length : 0;
  const weak = {}; res.filter((x) => (x.score ?? 0) < 0.7).forEach((x) => weak[x.topic] = (weak[x.topic] || 0) + 1);
  const total = res.reduce((a, x) => a + x.spent, 0), limit = res.reduce((a, x) => a + x.limit, 0);
  const verdict = avg >= 0.85 ? "Interview-ready on this set. Move up a level." : avg >= 0.7 ? "Solid. Clean up the weak topics and go again." : avg >= 0.5 ? "Getting there. Review the guides, then retry the misses." : "Rough round. Read the guides and the linked lessons, then retry tomorrow. This is exactly what practice is for.";
  app.innerHTML = `<h1>${esc(r.label)}: done</h1>
    <div class="kpis"><div class="kpi"><div class="v" style="color:${scoreColor(avg)}">${pct(avg)}</div><div class="l">Score</div></div>
    <div class="kpi"><div class="v">${res.filter((x) => (x.score ?? 0) >= 0.7).length}/${res.length}</div><div class="l">Strong answers</div></div>
    <div class="kpi"><div class="v">${fmt(total)}</div><div class="l">Time used (of ${fmt(limit)})</div></div>
    <div class="kpi"><div class="v">${res.filter((x) => x.spent > x.limit).length}</div><div class="l">Overtime</div></div>
    <div class="kpi"><div class="v">${res.filter((x) => x.skipped).length}</div><div class="l">Skipped</div></div></div>
    <div class="result ${avg >= 0.7 ? "good" : avg >= 0.5 ? "mid" : "bad"}"><b>${verdict}</b>
    ${Object.keys(weak).length ? `<p class="muted">Weak topics this run: ${Object.entries(weak).map(([t, n]) => `<span class="tag">${esc(t)} ×${n}</span>`).join("")}</p>` : ""}</div>
    <h2>Questions</h2><table class="data"><tr><th>Question</th><th>Topic</th><th>Level</th><th>Score</th><th>Time</th></tr>
    ${res.map((x) => `<tr><td><a href="#/q/${x.series}/${x.qid}" style="color:var(--info)">${x.qid}</a></td><td>${esc(x.topic)}</td><td>L${x.level}</td><td style="color:${scoreColor(x.score)}">${x.skipped ? "skipped" : pct(x.score)}</td><td>${fmt(x.spent)} / ${fmt(x.limit)}</td></tr>`).join("")}</table>
    <div class="row" style="margin-top:18px"><a class="btn" href="#/dashboard">Dashboard</a><a class="btn primary" href="#/review">Review misses</a></div>`;
  Q.clear();
}

/* ---------- review ---------- */
async function reviewView() {
  const items = await api("/api/review");
  app.innerHTML = `<h1>Review queue</h1><p class="sub">Questions whose last attempt scored under 70%. Clear them by answering again until they stick.</p>
    ${items.length ? `<div class="row"><button class="btn primary" id="go">Review ${Math.min(items.length, 10)} now</button></div>
    <table class="data" style="margin-top:14px"><tr><th>Series</th><th>Topic</th><th>Level</th><th>Last score</th><th>When</th></tr>
    ${items.map((q) => `<tr><td>${esc(q.series_title)}</td><td><a href="#/q/${q.series}/${q.id}" style="color:var(--info)">${esc(q.topic)}</a></td><td>L${q.level}</td><td style="color:${scoreColor(q.last_score)}">${pct(q.last_score)}</td><td>${ago(q.last_ts)}</td></tr>`).join("")}</table>`
    : `<div class="result good">Nothing to review. Go earn some mistakes.</div>`}`;
  if ($("#go")) $("#go").onclick = () => startRun(items.slice(0, 10).map((q) => ({ series: q.series, qid: q.id })), "review", "Review");
}

/* ---------- mock interview ---------- */
async function mockView() {
  const cat = await LocalAPI.catalog();
  const enrolled = Object.keys(LocalAPI.kvGet("enrolled", {})).filter((id) => cat.courses[id]);
  const opt = (c) => `<option value="${c.id}">${esc(c.kind === "case" ? "Case study: " + c.title : c.title)}</option>`;
  const byDomain = cat.domains.map((d) => `<optgroup label="${esc(d.title)}">${[...d.courses, ...d.case_studies].map((id) => opt(cat.courses[id])).join("")}</optgroup>`).join("");
  app.innerHTML = `<h1>Mock interview</h1><p class="sub">No pause, no hints, one clock. Questions come from levels you have unlocked (or every level if "Unlock all levels" is on), mixed like a real interview loop: knowledge, hands-on and spoken answers.</p>
    <div class="card" style="max-width:640px"><label class="muted small" for="ms">Course</label>
    <select id="ms" class="field">
    <option value="*">Mixed: ${enrolled.length ? "your enrolled courses" : "a few random courses"}</option>${byDomain}</select>
    <label class="muted small">Length</label>
    <div class="row" style="margin:6px 0 16px">${[5, 8, 12].map((n) => `<label class="tag chip-radio"><input type="radio" name="mn" value="${n}" ${n === 8 ? "checked" : ""}> ${n} questions</label>`).join("")}</div>
    <button class="btn primary" id="mgo">Start interview</button></div>`;
  $("#mgo").onclick = async () => {
    const sel = $("#ms").value, n = +document.querySelector('input[name="mn"]:checked').value;
    $("#mgo").disabled = true; $("#mgo").textContent = "Picking questions…";
    const ids = sel === "*" ? shuffle(enrolled.length ? enrolled : Object.keys(cat.courses)).slice(0, 4) : [sel];
    let pool = [];
    for (const id of ids) {
      const s = await api(`/api/series/${id}`);
      pool.push(...s.questions.filter((q) => unlockAll() || s.levels[q.level].unlocked).map((q) => ({ series: id, qid: q.id, t: q.time_limit, type: q.type })));
    }
    const byType = (ty) => shuffle(pool.filter((p) => ty.includes(p.type)));
    const mix = [...byType(["mcq", "multi"]).slice(0, Math.ceil(n * 0.35)), ...byType(["code", "sql"]).slice(0, Math.ceil(n * 0.25)), ...byType(["open"]).slice(0, Math.ceil(n * 0.4))];
    const pick = shuffle(mix).slice(0, n);
    startRun(pick, "mock", sel === "*" ? "Mixed mock interview" : `${cat.courses[sel].title}: mock interview`, { totalSecs: pick.reduce((a, p) => a + p.t, 0), series: sel });
  };
}

/* ---------- boot: see views.js (it loads last and starts the router) ---------- */

/* ---------- glossary terms inside lessons: underline first use, hover for meaning, click for the card ---------- */
function markTerms(root, terms) {
  if (!root || !terms.length) return;
  const byKey = new Map(); const pats = [];
  terms.forEach((t, i) => { [t.abbr, t.full].filter((x) => x && x.length >= 2).forEach((x) => { byKey.set(x.toLowerCase(), i); pats.push(x); }); });
  pats.sort((a, b) => b.length - a.length);
  const re = new RegExp("(?<![\\w/-])(" + pats.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")(?![\\w/-])", "gi");
  const done = new Set();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => n.parentElement.closest("pre, code, .cb, figure, svg, a, .gl, h1, .kwrow") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) {
    const txt = n.nodeValue; re.lastIndex = 0; let m, last = 0, frag = null;
    while ((m = re.exec(txt))) {
      const i = byKey.get(m[1].toLowerCase()); const t = terms[i];
      const exactCase = m[1] === t.abbr || m[1].toLowerCase() === (t.full || "").toLowerCase();
      if (i == null || done.has(i) || !exactCase) continue;
      done.add(i); frag = frag || document.createDocumentFragment();
      frag.append(txt.slice(last, m.index));
      const sp = document.createElement("span"); sp.className = "gl"; sp.dataset.gi = i; sp.textContent = m[1];
      sp.dataset.tip = `<b>${esc(t.abbr)}</b>${t.full && t.full !== t.abbr ? " = " + esc(t.full) : ""}<br>${esc(t.meaning)}`;
      frag.append(sp); last = m.index + m[1].length;
    }
    if (frag) { frag.append(txt.slice(last)); n.replaceWith(frag); }
  }
  bindTips && bindTips(root);
  const open = (t) => {
    const m = document.createElement("div"); m.className = "modal"; m.innerHTML = `<div class="mbox" style="width:min(720px,96vw)"><div class="row"><span class="kwterm" style="color:var(--accent)">${esc(t.abbr)}</span><span class="tag">${esc(t.category || "")}</span><span class="spacer"></span><button class="btn ghost" data-x>Close (Esc)</button></div>
      ${t.full && t.full !== t.abbr ? `<p class="kwsum"><b>${esc(t.full)}</b></p>` : ""}<p>${esc(t.meaning)}</p>
      ${t.why ? `<div class="callout tip"><div class="ch">🎤 Why interviewers care</div><p>${esc(t.why)}</p></div>` : ""}
      ${t.example ? `<div class="callout example"><div class="ch">🔎 In a sentence</div><p>${esc(t.example)}</p></div>` : ""}
      ${(t.seen_in || []).length ? `<div class="small muted">Where else you meet it</div><ul>${t.seen_in.map((x) => `<li><a href="#/lesson/${x.series}/${x.lid}" style="color:var(--info)">${esc(x.where)}: ${esc(x.title)}</a></li>`).join("")}</ul>` : ""}</div>`;
    document.body.appendChild(m); const close = () => { m.remove(); document.removeEventListener("keydown", k); }; const k = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", k); m.onclick = (e) => { if (e.target === m || e.target.closest("[data-x]") || e.target.closest("a")) close(); };
  };
  document.querySelectorAll(".gl, .termcard").forEach((el) => (el.onclick = (e) => { if (e.target.closest("a")) return; open(terms[+el.dataset.gi]); }));
}

function seenIn(e) {
  const xs = e.seen_in || [];
  return xs.length ? `<div class="seenin">📍 Seen in: ${xs.slice(0, 4).map((x) => `<a href="#/lesson/${x.series}/${x.lid}">${esc(x.where)}: ${esc(x.title)}</a>`).join(" · ")}${xs.length > 4 ? ` <span>+${xs.length - 4} more</span>` : ""}</div>` : "";
}

