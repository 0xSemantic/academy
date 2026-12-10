/* Semantic Academy certificates: exams, claims, certificate pages and verification. No server.
   Flow: pass the exam -> claim (a Google Form POST from a hidden iframe) -> a GitHub Action re-grades the claim,
   signs it with Ed25519 and adds it to certs/registry.json -> anyone can verify it here with WebCrypto.
   Loaded after views.js; shares its helpers. Exam rules mirror tools/issue_certs.py exactly. */
const CERT = { SIZE: 30, MIN_POOL: 10, PASS: 70, LESSONS: 0.6, ATTEMPTED: 0.5, MIN_SECS: 120 };
const SITE_ROOT = () => location.origin + location.pathname.replace(/index\.html$/, "");
const verifyUrl = (id) => `${SITE_ROOT()}#/verify/${id}`;
const certUrl = (id) => `${SITE_ROOT()}#/cert/${id}`;
const halfUp = (x) => Math.floor(x + 0.5);

function examEligibleQ(q) {
  if (![3, 4, 5].includes(+q.level)) return false;
  if (["mcq", "multi", "sql"].includes(q.type)) return true;
  if (q.type === "code") return q.langs ? !!(q.langs.python || q.langs.javascript) : ["python", "javascript"].includes(q.language || "python");
  return false;
}
function allocate(avail, n) {
  const c = [0, 0, 0];
  while (c[0] + c[1] + c[2] < n) { let moved = false; for (let i = 0; i < 3; i++) if (c[0] + c[1] + c[2] < n && c[i] < avail[i]) { c[i]++; moved = true; } if (!moved) break; }
  return c;
}
async function eligibility(cid) {
  const cat = await LocalAPI.catalog(); const c = cat.courses[cid];
  const p = (await api("/api/series")).find((x) => x.id === cid);
  const lessons = p.lessons ? p.lessons_read / p.lessons : 1, attempted = p.count ? p.attempted / p.count : 0;
  const hasExam = (c.exam_pool || 0) >= CERT.MIN_POOL;
  return { c, p, lessons, attempted, hasExam, ok: hasExam && lessons >= CERT.LESSONS && attempted >= CERT.ATTEMPTED, n: Math.min(CERT.SIZE, c.exam_pool || 0) };
}
const eligHtml = (e) => `<div class="elig">
  <div><span>Lessons studied</span>${bar(e.lessons / CERT.LESSONS, e.lessons >= CERT.LESSONS ? "var(--accent2)" : "var(--s1)")}<b>${pct(e.lessons)} <small class="muted">of ${pct(CERT.LESSONS)}</small></b></div>
  <div><span>Questions attempted</span>${bar(e.attempted / CERT.ATTEMPTED, e.attempted >= CERT.ATTEMPTED ? "var(--accent2)" : "var(--s1)")}<b>${pct(e.attempted)} <small class="muted">of ${pct(CERT.ATTEMPTED)}</small></b></div></div>`;

/* ---------- local claim records ---------- */
const claims = () => LocalAPI.kvGet("claims", []);
const saveClaims = (xs) => LocalAPI.kvSet("claims", xs);
const randHex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
async function sha256hex(s) { const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join(""); }
let regCache = null;
async function registry(fresh) {
  if (!regCache || fresh) regCache = Promise.all(["registry", "rejected"].map((f) => fetch(`certs/${f}.json?t=${fresh ? Date.now() : ""}`, { cache: fresh ? "no-store" : "default" }).then((r) => (r.ok ? r.json() : [])).catch(() => [])))
    .then(([reg, rej]) => ({ reg: Array.isArray(reg) ? reg : [], rej: Array.isArray(rej) ? rej : [] }));
  return regCache;
}
/* match local claim tokens against the public registry (claim_hash = sha256(token)) */
async function checkStatus(fresh = true) {
  const { reg, rej } = await registry(fresh); const xs = claims().map((x) => Object.assign({}, x)); let changed = false;
  for (const x of xs) {
    if (x.id) continue;
    const h = await sha256hex(x.claim);
    const hit = reg.find((e) => e.claim_hash === h);
    if (hit) { x.id = hit.id; x.status = "issued"; changed = true; continue; }
    const no = rej.find((e) => e.claim_hash === h);
    if (no && x.status !== "rejected") { x.status = "rejected"; x.reason = no.reason; changed = true; }
  }
  if (changed) await saveClaims(xs);
  return xs;
}

/* ---------- exam ---------- */
const examKey = (cid) => "sa-exam-" + cid;
const getExam = (cid) => { try { return JSON.parse(localStorage.getItem(examKey(cid))); } catch { return null; } };
const setExam = (cid, x) => (x ? localStorage.setItem(examKey(cid), JSON.stringify(x)) : localStorage.removeItem(examKey(cid)));

async function buildExam(cid) {
  const b = await LocalAPI.bank(cid); const pool = b.questions.filter(examEligibleQ);
  const n = Math.min(CERT.SIZE, pool.length);
  const byL = [3, 4, 5].map((L) => pool.filter((q) => +q.level === L));
  const want = allocate(byL.map((x) => x.length), n);
  const ids = [];
  byL.forEach((qs, i) => {
    const code = shuffle(qs.filter((q) => q.type === "code" || q.type === "sql")), other = shuffle(qs.filter((q) => q.type === "mcq" || q.type === "multi"));
    const k = want[i], nc = Math.min(2, code.length, k);
    const pick = [...code.slice(0, nc), ...other.slice(0, k - nc)];
    pick.push(...code.slice(nc, nc + (k - pick.length)));
    ids.push(...shuffle(pick).map((q) => q.id));
  });
  const limit = Math.round(ids.reduce((a, id) => a + (+pool.find((q) => q.id === id).time_limit || 120), 0) * 0.8);
  return { course: cid, ids, answers: {}, langs: {}, i: 0, started: Date.now(), limit, deadline: Date.now() + limit * 1000 };
}

async function examView(cid) {
  const e = await eligibility(cid); const c = e.c; const cat = await LocalAPI.catalog();
  const d = cat.domains.find((x) => x.id === c.domain) || {};
  const ex = getExam(cid);
  if (ex && !ex.finished) return examRun(cid);
  const last = (LocalAPI.kvGet("exams", []) || []).filter((x) => x.course === cid).slice(-1)[0];
  app.innerHTML = `<div class="crumbs"><a href="#/domain/${d.id}">${esc(d.title || "")}</a> › <a href="#/course/${cid}">${esc(cTitle(c))}</a> › Certification exam</div>
    <section class="chero" style="--dc:${d.color}"><p class="eyebrow">Certification exam · ${esc(c.code)}</p><h1>${esc(cTitle(c))}</h1>
    ${!e.hasExam ? `<p class="sub">This course does not have enough auto-graded senior questions for a certification exam yet.</p>` : `
      <ul class="rules"><li><b>${e.n} questions</b> drawn at random from levels 3 to 5: multiple choice and code or SQL with real tests.</li>
      <li>One sitting with one clock. You get 80% of the usual time for these questions. No hints, and no lesson links until you submit.</li>
      <li>Pass mark <b>${CERT.PASS}%</b>. Pass it to claim a signed certificate that anyone can verify.</li>
      <li>Your answers are saved as you go, so a reload does not lose them. The clock keeps running.</li></ul>
      ${eligHtml(e)}
      <div class="row" style="margin-top:14px">${e.ok ? `<button class="btn primary big" id="start">Start the exam</button>` : `<span class="muted">To unlock the exam, study at least ${pct(CERT.LESSONS)} of the lessons and attempt at least ${pct(CERT.ATTEMPTED)} of the questions.</span><a class="btn" href="#/course/${cid}">Back to the course</a>`}</div>`}
    ${last ? `<p class="muted small" style="margin-top:12px">Last attempt: ${last.score}% (${last.passed ? "passed" : "not passed"}) ${ago(last.ts / 1000)}.</p>` : ""}</section>`;
  if ($("#start")) $("#start").onclick = async () => { setExam(cid, await buildExam(cid)); route(); };
}

async function examRun(cid) {
  const ex = getExam(cid); const b = await LocalAPI.bank(cid); const c = (await LocalAPI.catalog()).courses[cid];
  const qs = ex.ids.map((id) => b.questions.find((q) => q.id === id));
  const show = () => {
    const i = ex.i, q = qs[i], a = ex.answers[q.id];
    const langs = q.langs ? ["python", "javascript"].filter((l) => q.langs[l]) : null;
    const lang = q.type === "sql" ? "sql" : langs ? ex.langs[q.id] || (langs.includes(prefLang()) ? prefLang() : langs[0]) : q.language || "python";
    const starter = q.type === "sql" ? q.starter || "" : langs ? q.langs[lang].starter || "" : q.starter || "";
    const tests = q.langs ? (q.langs[lang] || {}).tests : q.tests;
    let body = "";
    if (q.type === "mcq" || q.type === "multi") body = `<div class="opts">${q.options.map((o, j) => `<div class="opt ${(q.type === "mcq" ? a === j : (a || []).includes(j)) ? "sel" : ""}" data-j="${j}" role="button" tabindex="0"><span class="k">${j + 1}</span><div>${md(o).replace(/^<p>|<\/p>$/g, "")}</div></div>`).join("")}</div>${q.type === "multi" ? `<p class="muted small">Select all that apply (${q.answer.length} correct). Wrong picks cost points.</p>` : ""}`;
    else body = `${langs ? `<div class="ctabbar qtabs">${langs.map((l) => `<button class="ctab ${l === lang ? "on" : ""}" data-el="${l}">${LNAME[l]}</button>`).join("")}</div>` : ""}
      ${q.type === "sql" ? `<div class="box"><h4>Schema and data</h4><pre>${esc(q.schema.replace(/;\s*/g, ";\n"))}</pre></div>` : tests ? `<div class="box"><h4>Example tests</h4><pre>${esc(tests.slice(0, 2).join("\n"))}</pre></div>` : ""}
      <textarea class="code" id="ecode" spellcheck="false" autocapitalize="off">${esc(a && a.l === lang ? a.c : starter)}</textarea>
      <div class="row" style="margin-top:8px"><button class="btn" id="erun">▶ Run tests</button><span class="muted small">Running does not submit. Your latest code is what counts.</span></div><div id="eout"></div>`;
    const answered = (q2) => { const x = ex.answers[q2.id]; return x != null && !(Array.isArray(x) && !x.length) && !(typeof x === "object" && !Array.isArray(x) && !String(x.c || "").trim()); };
    app.innerHTML = `<div class="qtop"><b>${esc(c.code)} certification exam</b><span class="muted small">Question ${i + 1} of ${qs.length} · L${q.level}</span><span class="spacer"></span><div class="timer" id="etimer"></div></div>
      <div class="tbar"><i id="etbar" style="width:100%"></i></div>
      <div class="palette">${qs.map((q2, k) => `<button class="pq ${k === i ? "on" : ""} ${answered(q2) ? "done" : ""}" data-k="${k}" aria-label="Question ${k + 1}">${k + 1}</button>`).join("")}</div>
      <div class="prompt">${md(q.prompt)}</div>${body}
      <div class="row" style="margin-top:16px"><button class="btn" id="eprev" ${i ? "" : "disabled"}>← Previous</button><span class="spacer"></span>
        <button class="btn ghost" id="esub">Submit exam</button>${i + 1 < qs.length ? `<button class="btn primary" id="enext">Next →</button>` : ""}</div>`;
    const save = () => setExam(cid, ex);
    app.querySelectorAll(".opt").forEach((o) => (o.onclick = () => { const j = +o.dataset.j; if (q.type === "mcq") ex.answers[q.id] = j; else { const s = new Set(ex.answers[q.id] || []); s.has(j) ? s.delete(j) : s.add(j); ex.answers[q.id] = [...s].sort((x, y) => x - y); } save(); show(); }));
    const ta = $("#ecode");
    if (ta) {
      ta.oninput = () => { ex.answers[q.id] = { l: lang, c: ta.value }; save(); };
      ta.onkeydown = (ev) => { if (ev.key === "Tab") { ev.preventDefault(); const s = ta.selectionStart; ta.value = ta.value.slice(0, s) + "    " + ta.value.slice(ta.selectionEnd); ta.selectionStart = ta.selectionEnd = s + 4; ta.oninput(); } };
      app.querySelectorAll("[data-el]").forEach((t) => (t.onclick = () => { ex.langs[q.id] = t.dataset.el; save(); show(); }));
      $("#erun").onclick = async () => { $("#eout").innerHTML = `<div class="runout muted">Running…</div>`; const r = await Runners.runQuestion(q, ta.value, lang).catch((er) => ({ error: String(er.message || er) })); $("#eout").innerHTML = runHtml(r, true); };
    }
    app.querySelectorAll(".pq").forEach((p) => (p.onclick = () => { ex.i = +p.dataset.k; save(); show(); }));
    $("#eprev").onclick = () => { ex.i--; save(); show(); };
    if ($("#enext")) $("#enext").onclick = () => { ex.i++; save(); show(); };
    $("#esub").onclick = () => { const left = qs.filter((q2) => !answered(q2)).length; if (!left || confirm(`${left} question${left > 1 ? "s are" : " is"} unanswered. Submit anyway?`)) finish(); };
    window.scrollTo(0, 0);
  };
  const tick = () => {
    const left = (ex.deadline - Date.now()) / 1000, el = $("#etimer"); if (!el) return;
    el.textContent = fmt(Math.max(0, left)); el.className = "timer" + (left < ex.limit * 0.15 ? " warn" : "");
    $("#etbar").style.width = Math.max(0, (left / ex.limit) * 100) + "%";
    if (left <= 0) finish(true);
  };
  let finishing = false;
  async function finish(timeUp) {
    if (finishing) return; finishing = true; clearInterval(timerHandle);
    ex.finished = Math.min(Date.now(), ex.deadline); setExam(cid, ex);
    app.innerHTML = `<div class="loading">${timeUp ? "Time is up. " : ""}Grading your exam (code runs in your browser)…</div>`;
    let total = 0; const per = [];
    for (const q of qs) {
      const a = ex.answers[q.id]; let f = 0;
      if (q.type === "mcq") f = a === +q.answer ? 1 : 0;
      else if (q.type === "multi") { const p = new Set(a || []), s = new Set(q.answer); f = Math.max(0, ([...p].filter((x) => s.has(x)).length - [...p].filter((x) => !s.has(x)).length) / s.size); }
      else if (a && String(a.c || "").trim()) { const r = await Runners.runQuestion(q, a.c, q.type === "sql" ? undefined : a.l).catch(() => ({ passed: 0, total: 1 })); f = r.total ? r.passed / r.total : 0; }
      total += f; per.push({ id: q.id, f });
    }
    const score = halfUp((100 * total) / qs.length), passed = score >= CERT.PASS;
    const payloadQs = qs.map((q) => { const a = ex.answers[q.id]; return { id: q.id, answer: q.type === "mcq" ? (a ?? null) : q.type === "multi" ? a || [] : a ? { l: q.type === "sql" ? "sql" : a.l, c: a.c } : null }; });
    const rec = { course: cid, score, passed, ts: Date.now(), started: ex.started, finished: ex.finished, questions: payloadQs, per };
    const all = LocalAPI.kvGet("exams", []); all.push(rec); await LocalAPI.kvSet("exams", all.slice(-40));
    setExam(cid, null);
    examResult(cid, rec);
  }
  timerHandle = setInterval(tick, 500); show(); tick();
}

async function examResult(cid, rec) {
  const [cat, res, b] = await Promise.all([LocalAPI.catalog(), LocalAPI.resources(), LocalAPI.bank(cid)]); const c = cat.courses[cid];
  const LI = cat.lesson_index;
  const weak = rec.per.filter((x) => x.f < 0.7);
  const lessonsFor = [...new Set(weak.flatMap((x) => ((res.q[cid] || {})[x.id] || {}).p || []))].slice(0, 8);
  app.innerHTML = `<h1>${esc(c.code)} exam: ${rec.score}%</h1>
    <div class="result ${rec.passed ? "good" : "bad"}"><b>${rec.passed ? `Passed. Grade ${GRADE(rec.score)}.` : `Not passed this time. The pass mark is ${CERT.PASS}%.`}</b>
      <p class="muted">${rec.per.filter((x) => x.f >= 0.999).length} of ${rec.per.length} fully correct · time used ${fmt((rec.finished - rec.started) / 1000)}</p></div>
    ${rec.passed ? `<div id="claim"></div>` : `<p><a class="btn primary" href="#/exam/${cid}">Try again later</a> <a class="btn" href="#/course/${cid}">Back to the course</a></p>`}
    <h2>Your answers</h2><div class="tablewrap"><table class="data"><tr><th>#</th><th>Question</th><th>Level</th><th>Score</th></tr>
    ${rec.per.map((x, k) => { const q = b.questions.find((y) => y.id === x.id); return `<tr><td>${k + 1}</td><td><a class="link" href="#/q/${cid}/${x.id}">${esc(q.topic)}</a></td><td>L${q.level}</td><td style="color:${scoreColor(x.f)}">${pct(x.f)}</td></tr>`; }).join("")}</table></div>
    ${lessonsFor.length ? `<section class="learn"><h3>📚 Learn this</h3><p class="muted small">Lessons behind the questions you missed.</p><div class="rel">${lessonsFor.map((n) => { const [s, id] = LI[n]; const t = cat.courses[s].lessons.find((x) => x[0] === id); return `<a class="lchip" href="#/lesson/${s}/${id}">📖 <span><b>${esc(t[1])}</b><small>L${t[2]} · ${t[3]} min</small></span></a>`; }).join("")}</div></section>` : ""}`;
  if (rec.passed) claimForm($("#claim"), { kind: "course", course: cid, rec, title: cTitle(c) });
}

/* ---------- claim form (Google Form POST through a hidden iframe) ---------- */
function claimForm(box, ctx) {
  const cfg = window.ACADEMY_CONFIG || {}; const on = !!(cfg.formAction && cfg.entries && cfg.entries.payload);
  const prevName = LocalAPI.kvGet("cert_name", "");
  box.innerHTML = `<section class="panel claim"><h3>Claim your certificate</h3>
    <form id="cf" novalidate>
      <label for="cf-name">Full name, exactly as it should be printed <b class="req">*</b></label>
      <input id="cf-name" class="field" required maxlength="80" autocomplete="name" value="${esc(prevName)}">
      <label for="cf-email">Email (optional, only used to send you the certificate)</label>
      <input id="cf-email" class="field" type="email" maxlength="120" autocomplete="email" value="${esc(window.Account && Account.signedIn() ? Account.user().email : "")}">
      <label class="check"><input type="checkbox" id="cf-optin"> Email me news and new courses from Semantic Academy</label>
      <label class="check"><input type="checkbox" id="cf-consent" required> Show my name, course, grade and date on a public verification page <b class="req">*</b></label>
      <p class="muted small">Privacy: email addresses are never published and never stored in the public registry. Only your name, the course, the grade and the date appear on your certificate and its verification page.</p>
      <div class="row"><button class="btn primary" type="submit">Claim certificate</button><span id="cf-msg" class="small"></span></div>
    </form></section>`;
  $("#cf", box).onsubmit = async (ev) => {
    ev.preventDefault();
    const name = $("#cf-name", box).value.trim().replace(/\s+/g, " "), email = $("#cf-email", box).value.trim();
    const msg = $("#cf-msg", box);
    if (!name) { msg.innerHTML = `<span class="fail">Please enter your name.</span>`; return; }
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { msg.innerHTML = `<span class="fail">That email address does not look right.</span>`; return; }
    if (!$("#cf-consent", box).checked) { msg.innerHTML = `<span class="fail">The public verification page needs your consent; without it a certificate cannot be verified.</span>`; return; }
    const claim = randHex(16);
    const payload = ctx.kind === "course"
      ? { v: 1, course: ctx.course, kind: "course", questions: ctx.rec.questions, started: ctx.rec.started, finished: ctx.rec.finished, claim }
      : { v: 1, course: ctx.course, kind: "domain", questions: [], started: Date.now(), finished: Date.now(), claim, certs: ctx.tokens };
    const entry = { claim, course: ctx.course, kind: ctx.kind, title: ctx.title, ts: Date.now(), status: "pending", sent: false };
    await LocalAPI.kvSet("cert_name", name);
    await saveClaims([...claims(), entry]);
    if (on) {
      postForm(cfg, { name, email, optin: $("#cf-optin", box).checked ? "yes" : "no", course: ctx.course, payload: JSON.stringify(payload) });
      entry.sent = true; await saveClaims(claims().map((x) => (x.claim === claim ? Object.assign(x, { sent: true }) : x)));
    } else await saveClaims(claims().map((x) => (x.claim === claim ? Object.assign(x, { payload, name }) : x)));
    box.innerHTML = pendingHtml(Object.assign(entry, { sent: on }));
    bindPending(box);
  };
}
function postForm(cfg, fields) {
  let ifr = document.getElementById("cf-sink");
  if (!ifr) { ifr = document.createElement("iframe"); ifr.name = ifr.id = "cf-sink"; ifr.title = "claim submission"; ifr.hidden = true; document.body.appendChild(ifr); }
  const f = document.createElement("form"); f.method = "POST"; f.action = cfg.formAction; f.target = "cf-sink"; f.hidden = true;
  for (const [k, v] of Object.entries(fields)) { const id = cfg.entries[k]; if (!id) continue; const i = document.createElement("input"); i.type = "hidden"; i.name = id; i.value = v; f.appendChild(i); }
  document.body.appendChild(f); f.submit(); setTimeout(() => f.remove(), 2000);
}
const pendingHtml = (x) => `<section class="panel claim pending"><h3>${x.sent ? "Certificate pending, usually ready within an hour" : "Claim saved on this device"}</h3>
  <p class="muted">${x.sent ? "Your answers were sent for independent re-grading. When they check out, your certificate is signed and listed in the public registry." : "Certificate issuing is not switched on for this site yet. Your claim is kept in this browser; come back later and send it from your dashboard."}</p>
  <div class="row"><button class="btn primary" data-check>Check status</button><a class="btn" href="#/dashboard">Dashboard</a><span class="small" data-status></span></div></section>`;
function bindPending(root) {
  root.querySelectorAll("[data-check]").forEach((b) => (b.onclick = async () => {
    const out = b.parentElement.querySelector("[data-status]"); out.textContent = "Checking…";
    const xs = await checkStatus(true); const done = xs.filter((x) => x.id);
    const last = xs[xs.length - 1];
    out.innerHTML = last && last.id ? `<b class="pass">Your certificate is ready:</b> <a class="link" href="#/cert/${last.id}">${last.id}</a>` : last && last.status === "rejected" ? `<span class="fail">Not issued: ${esc(last.reason || "the claim did not pass the checks")}.</span>` : `Still pending. ${done.length ? `You have ${done.length} issued certificate${done.length > 1 ? "s" : ""}.` : ""}`;
  }));
  root.querySelectorAll("[data-resend]").forEach((b) => (b.onclick = async () => {
    const cfg = window.ACADEMY_CONFIG || {}; const x = claims().find((y) => y.claim === b.dataset.resend);
    if (!cfg.formAction || !x || !x.payload) return alertBox("Certificate issuing is not switched on yet.");
    postForm(cfg, { name: x.name, email: "", optin: "no", course: x.course, payload: JSON.stringify(x.payload) });
    await saveClaims(claims().map((y) => (y.claim === x.claim ? Object.assign(y, { sent: true }) : y))); route();
  }));
}

/* ---------- certificate rendering (pure SVG, so it prints and exports to PNG) ---------- */
function shade(hex, f) { const n = parseInt(hex.slice(1), 16); const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f)); return "#" + c.map((v) => v.toString(16).padStart(2, "0")).join(""); }
function wrap(text, max) { const out = []; let cur = ""; for (const w of String(text).split(/\s+/)) { if ((cur + " " + w).trim().length > max && cur) { out.push(cur); cur = w; } else cur = (cur + " " + w).trim(); } if (cur) out.push(cur); return out; }
const longDate = (iso) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
function certInfo(e, cat) {
  if (e.kind === "domain") { const d = cat.domains.find((x) => x.id === e.course) || { title: e.course, color: "#7c5cff", code: "SA" }; return { code: d.code, color: d.color, title: `${d.title}: domain certificate`, domain: d.title, label: "DOMAIN", stats: `${d.courses.length} courses, ${d.lessons} lessons, ${d.questions.toLocaleString()} questions` }; }
  const c = cat.courses[e.course] || { title: e.course, code: e.course, domain: "", lessons: [], count: 0 }; const d = cat.domains.find((x) => x.id === c.domain) || { title: "", color: "#7c5cff" };
  return { code: c.code, color: d.color, title: cTitle(c), domain: c.kind === "case" ? "Interview case study" : d.title, label: "CERTIFIED", stats: `${c.lessons.length} lessons, ${c.count} questions` };
}
function certSVG(e, cat) {
  /* Gold band design (chosen 2026-12-10): light gold band, ink lettering, cream card. Light enough to print cleanly. */
  const I = certInfo(e, cat); const E = esc; const W = 1123, H = 794;
  const INK = "#1b1407", MUTED = "#6f5f3f", SOFT = "#5c4f36", GOLD = "#c99415", BRAND = "#9a6c06";
  const SERIF = "Fraunces, Georgia, 'Times New Roman', serif";
  const nameSize = e.name.length > 26 ? Math.max(30, Math.round(54 * 26 / e.name.length)) : 54;
  const t = wrap(I.title, 40).slice(0, 3);
  const qr = window.QR ? QR.svg(verifyUrl(e.id), { size: 96, margin: 0, fg: INK }).replace(/^<svg/, `<svg x="${W - 40 - 60 - 96}" y="${H - 40 - 60 - 96 - 22}"`) : "";
  const vu = verifyUrl(e.id).replace(/^https?:\/\//, "");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Inter, 'Segoe UI', Arial, sans-serif" role="img" aria-label="Certificate ${E(e.id)} for ${E(e.name)}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0.6" y2="1"><stop offset="0" stop-color="#f7e2a3"/><stop offset="1" stop-color="#e6bf62"/></linearGradient>
    <clipPath id="card"><rect x="40" y="40" width="${W - 80}" height="${H - 80}" rx="28"/></clipPath></defs>
  <rect width="${W}" height="${H}" fill="#ffffff"/>
  <rect x="40" y="40" width="${W - 80}" height="${H - 80}" rx="28" fill="#fdf9ef" stroke="${GOLD}" stroke-opacity=".45" stroke-width="1.5"/>
  <g clip-path="url(#card)"><rect x="40" y="40" width="380" height="${H - 80}" fill="url(#g)"/></g>
  <rect x="440" y="60" width="${W - 520}" height="${H - 120}" rx="16" fill="none" stroke="${GOLD}" stroke-width="1.5" stroke-opacity=".55"/>
  <polygon points="230,282 330,339.5 330,454.5 230,512 130,454.5 130,339.5" fill="#fdf3d2" fill-opacity=".55" stroke="${INK}" stroke-opacity=".55" stroke-width="2"/>
  <text x="230" y="${I.code.length > 4 ? 405 : 410}" text-anchor="middle" fill="${INK}" font-weight="800" font-size="${I.code.length > 4 ? 36 : 46}" font-family="${SERIF}">${E(I.code)}</text>
  <text x="230" y="440" text-anchor="middle" fill="${INK}" font-size="13" letter-spacing="2">${I.label}</text>
  <text x="230" y="560" text-anchor="middle" fill="${INK}" fill-opacity=".85" font-size="15" letter-spacing="3">${E(I.domain.toUpperCase())}</text>
  ${window.saCrest ? saCrest().replace('<svg class="crest"', '<svg x="474" y="92" width="48" height="48" style="color:#1b1407"') : ""}
  <text x="${window.saCrest ? 530 : 480}" y="125" fill="${BRAND}" font-weight="800" font-size="15" letter-spacing="2">SEMANTIC ACADEMY</text>
  <text x="480" y="200" fill="${MUTED}" font-size="15" letter-spacing="2">${e.kind === "domain" ? "DOMAIN CERTIFICATE AWARDED TO" : "CERTIFICATE OF COMPLETION AWARDED TO"}</text>
  <text x="480" y="${215 + Math.round(nameSize * 1.15)}" fill="${INK}" font-weight="800" font-size="${nameSize}" font-family="${SERIF}">${E(e.name)}</text>
  ${t.map((l, k) => `<text x="480" y="${350 + k * 34}" fill="${INK}" font-weight="600" font-size="26">${E(l)}</text>`).join("")}
  <text x="480" y="${350 + t.length * 34 + 10}" fill="${MUTED}" font-size="16">Grade ${E(e.grade)} (${e.score}%) · Issued ${E(longDate(e.date))} · ${E(I.stats)}</text>
  <text x="480" y="${H - 40 - 60 - 66}" fill="${SOFT}" font-size="14">Credential ID</text>
  <text x="480" y="${H - 40 - 60 - 42}" fill="${INK}" font-size="18" font-family="ui-monospace, Menlo, Consolas, monospace" font-weight="700">${E(e.id)}</text>
  <text x="480" y="${H - 40 - 60 - 18}" fill="${SOFT}" font-size="13">Verify at ${E(vu)}</text>
  ${qr}
  <text x="${W - 40 - 60}" y="${H - 40 - 60 - 4}" text-anchor="end" fill="${SOFT}" font-size="13">Signed by 0xSemantic</text>
</svg>`;
}

/* ---------- signature check ---------- */
const b64bytes = (s) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));
const canonical = (e) => JSON.stringify({ course: e.course, date: e.date, grade: e.grade, id: e.id, kind: e.kind, name: e.name, score: e.score });
async function verifyEntry(e) {
  const pub = window.ACADEMY_CERT_PUBKEY;
  if (!pub || !crypto.subtle) return "listed";
  try {
    const key = await crypto.subtle.importKey("raw", b64bytes(pub), { name: "Ed25519" }, false, ["verify"]);
    return (await crypto.subtle.verify({ name: "Ed25519" }, key, b64bytes(e.sig), new TextEncoder().encode(canonical(e)))) ? "valid" : "invalid";
  } catch (err) { return err && (err.name === "NotSupportedError" || /algorithm|support/i.test(err.message)) ? "listed" : "invalid"; }
}
const normId = (s) => String(s || "").trim().toUpperCase().replace(/\s+/g, "");

async function verifyView(id) {
  app.innerHTML = `<h1>Verify a certificate</h1><p class="sub">Every Semantic Academy certificate has an ID like <code>SA-AI4-7KQ3X9</code>. Enter it to check that it is genuine: the record is looked up in the public registry and its Ed25519 signature is checked here in your browser.</p>
    <form class="row" id="vf"><input id="vq" class="field" style="max-width:360px;margin:0" placeholder="SA-XXX-XXXXXX" value="${esc(id || "")}" autocapitalize="characters" spellcheck="false" aria-label="Certificate ID"><button class="btn primary" type="submit">Verify</button></form>
    <div id="vres" style="margin-top:18px"></div>`;
  $("#vf").onsubmit = (ev) => { ev.preventDefault(); const v = normId($("#vq").value); if (v) location.hash = "#/verify/" + v; };
  if (!id) return;
  const { reg } = await registry(true); const e = reg.find((x) => x.id === normId(id)); const out = $("#vres");
  if (!e) { out.innerHTML = `<div class="verdict bad"><b>NOT FOUND</b><p>No certificate with the ID <code>${esc(normId(id))}</code> is in the official registry. Check the spelling; IDs use the letters and digits shown on the certificate.</p></div>`; return; }
  const v = await verifyEntry(e); const cat = await LocalAPI.catalog(); const I = certInfo(e, cat);
  const facts = `<table class="data" style="margin-top:10px"><tr><td>Name</td><td><b>${esc(e.name)}</b></td></tr><tr><td>${e.kind === "domain" ? "Domain" : "Course"}</td><td>${esc(I.title)}</td></tr><tr><td>Grade</td><td>${esc(e.grade)} (${e.score}%)</td></tr><tr><td>Issued</td><td>${esc(longDate(e.date))}</td></tr><tr><td>ID</td><td><code>${esc(e.id)}</code></td></tr></table>`;
  out.innerHTML = v === "valid" ? `<div class="verdict good"><b>VALID</b><p>This certificate is genuine: it is in the official registry and its digital signature matches.</p>${facts}<p><a class="btn" href="#/cert/${e.id}">View the certificate</a></p></div>`
    : v === "invalid" ? `<div class="verdict bad"><b>INVALID SIGNATURE</b><p>A record with this ID exists, but its details do not match the issuer's signature. Treat this certificate as not genuine.</p></div>`
    : `<div class="verdict mid"><b>Listed in the official registry</b><p>This browser cannot check Ed25519 signatures, so only the registry listing was confirmed.</p>${facts}<p><a class="btn" href="#/cert/${e.id}">View the certificate</a></p></div>`;
}

async function certView(id) {
  const [{ reg }, cat] = await Promise.all([registry(false), LocalAPI.catalog()]);
  let e = reg.find((x) => x.id === normId(id));
  if (!e) e = (await registry(true)).reg.find((x) => x.id === normId(id));
  if (!e) { app.innerHTML = `<h1>Certificate not found</h1><p class="sub">No certificate <code>${esc(id)}</code> in the registry. <a class="link" href="#/verify">Verify a certificate</a></p>`; return; }
  const v = await verifyEntry(e); const I = certInfo(e, cat);
  const url = certUrl(e.id), [y, m] = e.date.split("-");
  const li = `https://www.linkedin.com/profile/add?startTask=CERTIFICATION_NAME&name=${encodeURIComponent(I.title)}&organizationName=${encodeURIComponent("Semantic Academy")}&issueYear=${y}&issueMonth=${+m}&certUrl=${encodeURIComponent(url)}&certId=${encodeURIComponent(e.id)}`;
  app.innerHTML = `<div class="row noprint"><a class="muted" href="#/verify/${e.id}">${v === "valid" ? "✓ Verified" : v === "invalid" ? "✗ Signature does not match" : "Listed in the registry"} · ${esc(e.id)}</a><span class="spacer"></span></div>
    <div class="certwrap" id="certsvg">${certSVG(e, cat)}</div>
    <div class="row certbar noprint">
      <button class="btn primary" id="png">⬇ Download PNG</button><button class="btn" onclick="window.print()">Print</button><button class="btn" id="copy">Copy link</button>
      <a class="btn" target="_blank" rel="noopener" href="https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}">Share on LinkedIn</a>
      <a class="btn" target="_blank" rel="noopener" href="${li}">Add to LinkedIn profile</a>
      <a class="btn" target="_blank" rel="noopener" href="https://x.com/intent/tweet?text=${encodeURIComponent(`I earned the ${I.title} certificate from Semantic Academy.`)}&url=${encodeURIComponent(url)}">Share on X</a>
    </div>`;
  $("#copy").onclick = async () => { try { await navigator.clipboard.writeText(url); $("#copy").textContent = "Link copied"; } catch { prompt("Copy this link", url); } };
  $("#png").onclick = () => downloadPNG(certSVG(e, cat), `${e.id}.png`);
}
function downloadPNG(svg, name) {
  const img = new Image(); const u = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  img.onload = () => {
    const c = document.createElement("canvas"); c.width = 1123 * 2; c.height = 794 * 2; const g = c.getContext("2d"); g.scale(2, 2); g.drawImage(img, 0, 0, 1123, 794); URL.revokeObjectURL(u);
    c.toBlob((b) => { const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }, "image/png");
  };
  img.src = u;
}

/* ---------- panels used by the dashboard, course and domain pages ---------- */
async function myCertsPanel() {
  const cat = await LocalAPI.catalog(); const xs = await checkStatus(false);
  const enrolled = Object.keys(LocalAPI.kvGet("enrolled", {})).filter((id) => cat.courses[id]);
  const elig = await Promise.all(enrolled.slice(0, 8).map(eligibility));
  const issued = xs.filter((x) => x.id), pending = xs.filter((x) => !x.id && x.status !== "rejected"), rejected = xs.filter((x) => x.status === "rejected");
  const domains = await domainClaimable();
  return `<section class="panel"><div class="row"><h3>My certificates</h3><span class="spacer"></span><a class="muted small" href="#/verify">Verify a certificate →</a></div>
    ${issued.length ? `<div class="rel">${issued.map((x) => `<a class="lchip" href="#/cert/${x.id}">🎓 <span><b>${esc(x.title || x.course)}</b><small>${esc(x.id)}</small></span></a>`).join("")}</div>` : `<p class="muted small" style="margin:0 0 8px">No certificates yet. Pass a course's certification exam (70% or better) to earn one.</p>`}
    ${pending.length ? `<div class="pend">${pending.map((x) => `<div class="row small"><span>⏳ ${esc(x.title || x.course)}: ${x.sent ? "pending, usually ready within an hour" : "saved here, not sent yet"}</span>${!x.sent ? `<button class="btn" data-resend="${x.claim}">Send claim</button>` : ""}</div>`).join("")}<div class="row" style="margin-top:6px"><button class="btn" data-check>Check status</button><span class="small" data-status></span></div></div>` : ""}
    ${rejected.length ? `<p class="small fail">${rejected.map((x) => `${esc(x.title || x.course)}: not issued (${esc(x.reason || "")})`).join("<br>")}</p>` : ""}
    ${domains.map((d) => `<div class="row" style="margin-top:8px"><span>🏅 Every ${esc(d.title)} course is certified.</span><a class="btn primary" href="#/claim-domain/${d.id}">Claim the domain certificate</a></div>`).join("")}
    ${elig.length ? `<h4 class="minih">Exam eligibility</h4><div class="eligs">${elig.map((e) => `<a class="eligrow" href="#/${e.ok ? "exam" : "course"}/${e.c.id}"><span>${esc(cTitle(e.c))}</span>${e.hasExam ? `${bar(Math.min(e.lessons / CERT.LESSONS, e.attempted / CERT.ATTEMPTED), e.ok ? "var(--accent2)" : "var(--s1)")}<b>${e.ok ? "Exam ready" : `${pct(e.lessons)} lessons · ${pct(e.attempted)} tried`}</b>` : `<span class="muted small">no exam</span><b></b>`}</a>`).join("")}</div>` : ""}
  </section>`;
}
async function domainClaimable() {
  const cat = await LocalAPI.catalog(); const { reg } = await registry(false); const xs = claims().filter((x) => x.id && x.kind === "course");
  const mine = new Set(xs.map((x) => x.course));
  const claimedDomains = new Set(claims().filter((x) => x.kind === "domain").map((x) => x.course));
  return cat.domains.filter((d) => d.courses.length && d.courses.every((c) => mine.has(c)) && !claimedDomains.has(d.id) && reg.length >= 0);
}
async function claimDomainView(did) {
  const cat = await LocalAPI.catalog(); const d = cat.domains.find((x) => x.id === did); if (!d) throw new Error("Domain not found");
  const xs = claims().filter((x) => x.id && x.kind === "course" && d.courses.includes(x.course));
  const have = new Set(xs.map((x) => x.course));
  app.innerHTML = `<div class="crumbs"><a href="#/domain/${d.id}">${esc(d.title)}</a> › Domain certificate</div><h1>${esc(d.title)}: domain certificate</h1>
    ${d.courses.every((c) => have.has(c)) ? `<p class="sub">You hold a certificate for every course in this domain. Claim the domain certificate; it is checked against your course certificates in the registry.</p><div id="claim"></div>`
      : `<p class="sub">Certify every course in this domain first: ${d.courses.filter((c) => !have.has(c)).map((c) => `<a class="link" href="#/course/${c}">${esc(cTitle(cat.courses[c]))}</a>`).join(", ")}.</p>`}`;
  if ($("#claim")) claimForm($("#claim"), { kind: "domain", course: d.id, tokens: d.courses.map((c) => xs.find((x) => x.course === c).claim), title: `${d.title}: domain certificate` });
}
async function courseCertBlock(cid) {
  const e = await eligibility(cid); if (!e.hasExam) return "";
  const xs = claims().filter((x) => x.course === cid); const got = xs.find((x) => x.id);
  return `<section class="panel certblock"><div class="row"><h3>🎓 Certification</h3><span class="spacer"></span>${got ? `<a class="btn good" href="#/cert/${got.id}">View your certificate</a>` : e.ok ? `<a class="btn primary" href="#/exam/${cid}">Take the exam</a>` : `<span class="muted small">Unlocks at ${pct(CERT.LESSONS)} lessons and ${pct(CERT.ATTEMPTED)} of questions tried</span>`}</div>
    <p class="muted small" style="margin:4px 0 8px">${e.n} questions from levels 3 to 5, one sitting, pass mark ${CERT.PASS}%. Passing earns a signed certificate anyone can verify.</p>${got ? "" : eligHtml(e)}
    ${xs.some((x) => !x.id && x.status !== "rejected") ? `<div class="row"><span class="small">⏳ Certificate pending</span><button class="btn" data-check>Check status</button><span class="small" data-status></span></div>` : ""}</section>`;
}
