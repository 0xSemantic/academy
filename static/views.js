/* Semantic Academy views: landing, dashboard, transcript, domains, courses, lessons, hubs, progress.
   Loaded after app.js (shares its helpers: $, app, api, esc, md, pct, fmt, ago, LV, LVC, CAT, TYPE, ring, heatmap,
   lineChart, barsChart, hbar, bindTips, lessonList, markTerms, seenIn, startRun, shuffle, unlockAll, scoreColor). */

/* ---------- small shared helpers ---------- */
const GRADE = (p) => (p == null ? "–" : p >= 85 ? "A" : p >= 70 ? "B" : p >= 55 ? "C" : p >= 40 ? "D" : "F");
const courseScore = (s) => (s.lessons_read || s.attempted ? Math.round(100 * (0.75 * (s.count ? s.mastered / s.count : 0) + 0.25 * (s.lessons ? s.lessons_read / s.lessons : 0))) : null);
const topLevel = (s) => Math.max(...[1, 2, 3, 4, 5].filter((L) => s.levels[L].unlocked));
const levelReached = (s) => { let r = 0; for (let L = 1; L <= 5; L++) if (s.levels[L].mastered > 0) r = L; return r; };
const kindLabel = (c) => (c.kind === "case" ? "Interview case study" : c.kind === "school" ? "School" : c.kind === "core" ? "Foundation" : c.num ? `Course ${c.num}` : "Course");
const caseTitle = (c) => `Interview case study: ${c.company}, ${c.role}`;
const cTitle = (c) => (c.kind === "case" ? caseTitle(c) : c.title);
function enrol(id, on = true) {
  const e = Object.assign({}, LocalAPI.kvGet("enrolled", {}));
  if (on && !e[id]) e[id] = Date.now() / 1000; if (!on) delete e[id];
  return LocalAPI.kvSet("enrolled", e);
}
function trackVisit(sid, info) {
  LocalAPI.kvSet("last", Object.assign({}, info, { series: sid, ts: Date.now() / 1000 }));
  if (!LocalAPI.kvGet("enrolled", {})[sid]) enrol(sid);
}
async function progressMap() { const list = await api("/api/series"); return Object.fromEntries(list.map((s) => [s.id, s])); }
const bar = (v, color) => `<span class="bar"><i style="width:${Math.round(Math.max(0, Math.min(1, v || 0)) * 100)}%;background:${color || scoreColor(v)}"></i></span>`;

function courseCard(c, p, opts = {}) {
  const segs = [1, 2, 3, 4, 5].map((L) => { const l = p.levels[L]; const w = l.total ? (l.mastered / l.total) * 100 : 0; return `<div title="L${L} ${LV[L]}: ${l.mastered}/${l.total} mastered"><i style="width:${w}%;background:${LVC[L]}"></i></div>`; }).join("");
  const started = p.lessons_read || p.attempted;
  return `<a class="card ccard" href="#/course/${c.id}">
    <div class="row kicker"><span>${esc(opts.kicker || kindLabel(c))}</span><span class="spacer"></span>${started ? `<span class="tag good">${pct(p.lessons ? p.lessons_read / p.lessons : 0)} studied</span>` : `<span class="tag">${c.lessons.length} lessons</span>`}</div>
    <div class="co">${esc(c.kind === "case" ? `${c.company}, ${c.role}` : c.title)}</div>
    <div class="role">${esc((c.description || "").slice(0, 170))}${(c.description || "").length > 170 ? "…" : ""}</div>
    <div class="lvbar" aria-hidden="true">${segs}</div>
    <div class="meta"><span>${p.lessons_read}/${p.lessons} lessons · ${p.mastered}/${p.count} mastered</span><span>${p.last ? ago(p.last) : started ? "started" : `${Math.round(c.minutes / 60) || 1} h of reading`}</span></div></a>`;
}

/* ---------- landing (marketing page, no app shell) ---------- */
const TOPICS = ["Python", "Go", "JavaScript", "SQL", "LLM apps", "RAG", "AI agents", "Evals", "System design", "Distributed systems", "Kubernetes", "Cloud IAM", "OWASP Top 10", "API security", "Mobile security", "Smart contracts", "Linux", "Networking", "Pentesting", "Personal brand", "Public speaking", "Content strategy", "Freelancing", "Storytelling", "3D and motion", "Interviews", "Negotiation"];
const TRY_Q = {
  q: "A single client is flooding your API. Which HTTP status should your rate limiter return?",
  opts: [["403 Forbidden", "403 means the client is not allowed at all, no matter how slowly it asks. Rate limiting is about pace, not permission."],
         ["429 Too Many Requests", "Correct. 429 tells the client to slow down, and a Retry-After header tells it when to try again. Well-behaved clients back off automatically."],
         ["503 Service Unavailable", "503 says your whole service is down or overloaded for everyone. It blames the server, not the noisy client."],
         ["400 Bad Request", "400 means the request itself is malformed. These requests are fine; there are just too many of them."]],
  right: 1,
};
async function landingView() {
  const cat = await LocalAPI.catalog();
  const T = cat.totals; const started = LocalAPI.state.attempts.length || LocalAPI.state.lessons.length;
  const startHref = started ? "#/dashboard" : "#/domains";
  const doms = cat.domains;
  const nC = (d) => d.courses.length + d.case_studies.length;
  const hrs = (c) => Math.max(1, Math.round((+c.minutes || 0) / 60));
  const pathPanel = (d) => {
    const ids = [...d.courses, ...d.case_studies].filter((id) => cat.courses[id]);
    const shown = ids.slice(0, 7);
    return `<div class="x-ph"><span class="x-pi" style="--dc:${d.color}">${d.icon}</span><div><h3>${esc(d.title)}</h3><p>${esc(d.blurb)}</p></div></div>
      <div class="x-pm"><span><b>${nC(d)}</b> ${nC(d) === 1 ? "course" : "courses"}</span><span><b>${d.lessons}</b> lessons</span><span><b>${d.questions.toLocaleString()}</b> questions</span></div>
      <ol class="x-pl">${shown.map((id, i) => { const c = cat.courses[id]; return `<li><a href="#/course/${id}"><span class="n">${String(i + 1).padStart(2, "0")}</span><span class="t">${esc(cTitle(c))}${i === 0 ? ' <em class="x-start">Start here</em>' : ""}</span><span class="m">${(c.lessons || []).length} lessons · ~${hrs(c)} h</span><span class="g" aria-hidden="true">→</span></a></li>`; }).join("")}</ol>
      ${ids.length > shown.length ? `<a class="x-more" href="#/domain/${d.id}">See all ${ids.length} in ${esc(d.title)} →</a>` : `<a class="x-more" href="#/domain/${d.id}">Open ${esc(d.title)} →</a>`}`;
  };
  app.innerHTML = `<div class="lp x-lp">
  <header class="lp-nav"><div class="wrap">
    <a class="brand" href="#/"><span class="mark crestmark">${saCrest()}</span><span class="bname">Semantic Academy</span></a>
    <nav class="links" aria-label="Sections">
      <button data-go="paths">Paths</button><button data-go="inside">How it works</button><button data-go="try">Try it</button><button data-go="certs">Certificates</button><button data-go="faq">FAQ</button>
    </nav>
    <button class="iconbtn themebtn" type="button" data-theme-toggle aria-label="Switch light or dark mode" title="Light or dark mode"></button>
    <span id="acct-top"></span>
    <a class="btn glass hide-sm" href="#/verify">Verify</a>
    <a class="btn grad" href="${startHref}">${started ? "Open dashboard" : "Start free"}</a>
  </div></header>

  <section class="x-hero"><div class="wrap">
    <div class="x-copy">
      <span class="x-eyebrow"><i></i> Free and open · no account needed to start</span>
      <h1 class="big">Learn to <em class="serif gold">build, secure</em> and <em class="serif ul">sell<svg viewBox="0 0 200 14" preserveAspectRatio="none" aria-hidden="true"><path d="M2 10 C 50 2, 120 2, 198 8" fill="none" stroke-width="4" stroke-linecap="round"/></svg></em> in the AI era.</h1>
      <p class="x-lead">Courses that start at zero and climb to senior level. Read a lesson, run the code, answer graded questions, and earn a certificate anyone can verify.</p>
      <div class="x-cta"><a class="btn grad big" href="${startHref}">${started ? "Continue learning →" : "Start learning free →"}</a><button class="btn glass big" data-go="paths">Choose a path</button></div>
      <dl class="x-stats">
        <div><dt data-count="${T.courses}">${T.courses}</dt><dd>courses</dd></div>
        <div><dt data-count="${T.lessons}">${T.lessons.toLocaleString()}</dt><dd>lessons</dd></div>
        <div><dt data-count="${T.questions}">${T.questions.toLocaleString()}</dt><dd>graded questions</dd></div>
        <div><dt>$0</dt><dd>forever</dd></div>
      </dl>
    </div>
    <div class="x-win" aria-hidden="true">
      <div class="x-wbar"><i></i><i></i><i></i><span>Lesson 7 · System Design from Zero</span></div>
      <div class="x-wbody">
        <div class="x-wtitle"><span class="x-lv">L2 Core</span><b>Rate limiting with a token bucket</b></div>
        <svg class="x-dia" viewBox="0 0 420 112">
          <rect x="4" y="14" width="96" height="40" rx="9" class="xb1"/><text x="52" y="39">Client</text>
          <rect x="162" y="14" width="104" height="40" rx="9" class="xb2"/><text x="214" y="39">Limiter</text>
          <rect x="320" y="14" width="96" height="40" rx="9" class="xb3"/><text x="368" y="39">API</text>
          <path d="M100 34 H158" class="ln"/><path d="M152 29 L158 34 L152 39" class="ln"/><path d="M266 34 H316" class="ln"/><path d="M310 29 L316 34 L310 39" class="ln"/>
          <path d="M214 54 V78 H52 V60" class="ln bad"/><path d="M47 65 L52 59 L57 65" class="ln bad solid"/><text x="133" y="98" class="sm">over the limit: 429 + Retry-After</text>
        </svg>
        <pre class="x-code"><span class="k">def</span> <span class="f">allow</span>(self):
    self.refill()
    <span class="k">if</span> self.tokens &gt;= <span class="n">1</span>:
        self.tokens -= <span class="n">1</span>
        <span class="k">return</span> <span class="n">True</span>
    <span class="k">return</span> <span class="n">False</span>  <span class="c"># send 429</span></pre>
        <div class="x-run"><span class="rb">▶ Run</span><span class="ok">✓ 3 of 3 tests passed</span><span class="xp">+25 XP</span></div>
      </div>
      <div class="x-badge"><span class="seal crestseal">${saCrest(true)}</span><div><b>Certificate earned</b><small>Signed · verifiable by QR</small></div></div>
    </div>
  </div></section>

  <div class="x-langs"><div class="wrap"><span>Code runs right in the page:</span><b>Python</b><b>Go</b><b>JavaScript</b><b>SQL</b><span class="x-dot">·</span><span>Diagrams, step-through debugger and instant grading built in</span></div></div>

  <section class="x-s" id="lp-paths"><div class="wrap">
    <div class="x-head reveal"><span class="eyebrow2">Choose your path</span><h2>${doms.length} domains. One place to <em class="serif gold">start</em>.</h2><p>Pick a direction. Every domain opens with a course that assumes nothing, then climbs.</p></div>
    <div class="x-paths reveal">
      <div class="x-tabs" role="tablist" aria-label="Domains">${doms.map((d, i) => `<button role="tab" aria-selected="${i === 0}" data-dom="${i}" style="--dc:${d.color}"><span class="x-ti">${d.icon}</span><span class="x-tt">${esc(d.title)}</span><span class="x-tc">${nC(d)}</span></button>`).join("")}</div>
      <div class="x-panel" id="x-panel" role="tabpanel">${pathPanel(doms[0])}</div>
    </div>
  </div></section>

  <section class="x-s x-alt" id="lp-inside"><div class="wrap">
    <div class="x-head reveal"><span class="eyebrow2">Inside every lesson</span><h2>See it. Run it. <em class="serif gold">Prove it.</em></h2><p>Not videos you forget. Each lesson moves you from picture to practice to proof.</p></div>
    <div class="x-three">
      <article class="x-card reveal"><div class="x-vis">
        <svg viewBox="0 0 220 110" class="x-mini"><rect x="10" y="40" width="54" height="30" rx="7" class="xb1"/><rect x="84" y="12" width="54" height="30" rx="7" class="xb2"/><rect x="84" y="68" width="54" height="30" rx="7" class="xb2"/><rect x="158" y="40" width="54" height="30" rx="7" class="xb3"/><path d="M64 55 L84 27 M64 55 L84 83 M138 27 L158 55 M138 83 L158 55" class="ln"/></svg>
      </div><span class="x-step">01</span><h3>See it</h3><p>Every idea is drawn: flows, sequences and architectures, with analogies and real-world examples.</p></article>
      <article class="x-card reveal"><div class="x-vis"><pre class="x-code sm"><span class="k">for</span> i, x <span class="k">in</span> <span class="f">enumerate</span>(xs):
    total += x
<span class="c"># ▶ Run · Step through</span></pre></div><span class="x-step">02</span><h3>Run it</h3><p>Edit and run Python, Go, JavaScript and SQL in the page. Step through line by line and click any keyword.</p></article>
      <article class="x-card reveal"><div class="x-vis"><div class="x-q"><span class="o">A. 403 Forbidden</span><span class="o ok">B. 429 Too Many Requests ✓</span><span class="o">C. 503 Unavailable</span></div></div><span class="x-step">03</span><h3>Prove it</h3><p>Graded questions across five levels, from Warm-up to Boss. Wrong answers explain the trap, then come back for review.</p></article>
    </div>
    <ul class="x-feats reveal">
      <li><b>${T.terms} glossary terms</b><span>underlined where you meet them</span></li>
      <li><b>Spaced review</b><span>missed questions return until they stick</span></li>
      <li><b>Private by design</b><span>progress stays in your browser</span></li>
      <li><b>Signed certificates</b><span>checked by QR in one click</span></li>
    </ul>
  </div></section>

  <section class="s inkband" id="lp-try"><div class="wrap"><div class="tryit reveal">
    <div><span class="eyebrow2">Try it now</span><h2>See how a question <span class="gtext">teaches you</span>.</h2><p class="muted" style="font-size:16px">Pick an answer. Right or wrong, you get the reasoning behind every option. That is how all ${T.questions.toLocaleString()} questions work.</p>
      <a class="btn grad" href="${startHref}" style="margin-top:14px">Practise for real →</a></div>
    <div class="quiz" id="tryq"><div class="qh"><span class="lvl">L2</span><span>System Design · multiple choice</span></div>
      <p class="qq">${esc(TRY_Q.q)}</p>
      ${TRY_Q.opts.map((o, i) => `<button class="opt" data-i="${i}"><span class="L">${"ABCD"[i]}</span>${esc(o[0])}</button>`).join("")}
      <div id="trywhy"></div></div>
  </div></div></section>


  <section class="x-s" id="lp-plan"><div class="wrap">
    <div class="x-head reveal"><span class="eyebrow2">A 12-week plan</span><h2>A path, not a pile of videos.</h2><p>About an hour a day, one domain at a time.</p></div>
    <ol class="x-time reveal">
      <li style="--jc:var(--l1)"><span class="wk">Weeks 1 to 4</span><h3>Foundations</h3><p>Start a domain's first course. Clear Levels 1 and 2. Run and edit every example.</p></li>
      <li style="--jc:var(--l3)"><span class="wk">Weeks 5 to 8</span><h3>Depth</h3><p>Levels 3 and 4: real trade-offs. Daily review, mock interviews, one project.</p></li>
      <li style="--jc:var(--l5)"><span class="wk">Weeks 9 to 12</span><h3>Proof</h3><p>Boss level and the course exam. Claim and share your certificate.</p></li>
    </ol>
  </div></section>

  <section class="s" id="lp-certs"><div class="wrap"><div class="certshow">
    <div class="reveal"><span class="eyebrow2">Certificates</span><h2 style="font-size:clamp(28px,3.4vw,42px);margin:0 0 12px">Proof that <span class="gtext">checks out</span>.</h2>
      <p class="muted" style="font-size:16px;margin:0">Pass a course exam and claim a certificate. It is free, like everything else.</p>
      <ul class="checks"><li>30 senior-level questions, 70% to pass, with code graded by real tests</li><li>Signed with Ed25519, so a forged or edited certificate fails verification</li><li>A QR code and link that recruiters can check in one click</li></ul>
      <div class="row"><a class="btn grad" href="#/domains">Find your course</a><a class="btn glass" href="#/verify">Verify a certificate</a></div></div>
    <div class="reveal"><div class="certmock" aria-hidden="true"><span class="ct">Semantic Academy · Certificate of completion</span><h4>System Design from Zero</h4><span class="muted" style="color:#6b5a2e">Software Engineering · Course 8</span><div class="cn">Your Name</div>
      <div class="cf"><div>Score 86% · Exam passed<br>Signed · ID SA-XXXX-XXXX</div><div class="qr"></div></div></div></div>
  </div></div></section>

  <section class="x-s" id="lp-faq"><div class="wrap x-faqwrap">
    <div class="x-head left reveal"><span class="eyebrow2">FAQ</span><h2>Questions, answered.</h2><p>Still unsure? Open any lesson. There is nothing to sign up for.</p><a class="btn grad" href="${startHref}" style="margin-top:8px">Start learning free →</a></div>
    <div class="faq">
      <details><summary>Do I need an account?</summary><p>Not to start. Open any lesson right away.${window.Account && Account.on() ? " Sign in with your email (free, no password) to save progress to your account and continue on any device." : ""}</p></details>${window.Account && Account.on() ? `<details><summary>What do you store if I sign in?</summary><p>Your email, the name you give, and your learning progress, so your account works across devices. Nothing is sold or shared. You can delete your account and its saved progress any time from <b>Progress</b>.</p></details>` : ""}
      <details><summary>Where is my progress saved?</summary><p>In your browser (IndexedDB), on this device only. Nobody else can see it. Clearing site data erases it, so export a backup now and then.</p></details>
      <details><summary>How do I move to another device?</summary><p>Open <b>Progress</b> and choose <b>Export progress</b> to download a small JSON file, then choose <b>Import progress</b> on the other device. Imports merge with what is already there.</p></details>
      <details><summary>Does the code really run?</summary><p>Yes, inside your browser: Python (Pyodide), Go, JavaScript and SQL (SQLite via sql.js). The first Python, Go or SQL run downloads its runtime once, which takes a few seconds.</p></details>
      <details><summary>I am a complete beginner. Where do I start?</summary><p>Start with <a class="link" href="#/course/dojo_1_foundations">Coding Dojo 1</a> if you are new to code, or the first course of any domain. Every course begins at zero.</p></details>
      <details><summary>Is it really free?</summary><p>Yes. Everything is open, including the reference solutions, so you can learn from them after you try.</p></details>
    </div>
  </div></section>

  <div class="wrap"><div class="finalcta reveal"><span class="ct">Semantic Academy · An invitation</span><span class="seal big crestseal">${saCrest(true)}</span><h2>Your next skill starts <em class="serif gold">today</em>.</h2><p>${T.lessons.toLocaleString()} lessons and ${T.questions.toLocaleString()} questions, free and open. No account needed.</p>
    <a class="btn grad big" href="${startHref}">${started ? "Continue learning →" : "Start learning free →"}</a></div></div>

  <footer class="lp-foot"><div class="wrap">
    <div class="cols">
      <div><a class="brand" href="#/" style="margin:0 0 12px"><span class="mark crestmark">${saCrest()}</span><span class="bname">Semantic Academy</span></a><p style="max-width:320px;margin:0">Free, open courses in AI, software and security engineering, marketing, media and careers.</p></div>
      <div><h5>Learn</h5>${doms.slice(0, 4).map((d) => `<a href="#/domain/${d.id}">${esc(d.title)}</a>`).join("")}</div>
      <div><h5>More</h5>${doms.slice(4).map((d) => `<a href="#/domain/${d.id}">${esc(d.title)}</a>`).join("")}<a href="#/glossary">Glossary</a><a href="#/playground">Playground</a></div>
      <div><h5>Academy</h5><a href="#/dashboard">Dashboard</a><a href="#/verify">Verify a certificate</a><a href="https://github.com/0xSemantic" target="_blank" rel="noopener">GitHub</a><a href="https://www.youtube.com/@0xSemantic" target="_blank" rel="noopener">YouTube</a></div>
    </div>
    <div class="base"><span>Built by <a href="https://github.com/0xSemantic" target="_blank" rel="noopener" style="display:inline">0xSemantic</a>. Free forever.</span><span>Your progress stays in your browser.</span></div>
  </div></footer></div>`;

  app.querySelectorAll("[data-go]").forEach((b) => (b.onclick = () => { const el = document.getElementById("lp-" + b.dataset.go); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); }));
  const tabs = [...app.querySelectorAll(".x-tabs [data-dom]")], panel = $("#x-panel");
  const pick = (i) => { tabs.forEach((t, j) => t.setAttribute("aria-selected", String(j === i))); panel.innerHTML = pathPanel(doms[i]); panel.classList.remove("swap"); void panel.offsetWidth; panel.classList.add("swap"); };
  tabs.forEach((t, i) => { t.onclick = () => pick(i); t.onkeydown = (e) => { if (e.key === "ArrowDown" || e.key === "ArrowRight") { e.preventDefault(); const n = (i + 1) % tabs.length; tabs[n].focus(); pick(n); } if (e.key === "ArrowUp" || e.key === "ArrowLeft") { e.preventDefault(); const n = (i - 1 + tabs.length) % tabs.length; tabs[n].focus(); pick(n); } }; });
  const why = $("#trywhy");
  app.querySelectorAll("#tryq .opt").forEach((b) => (b.onclick = () => {
    const i = +b.dataset.i;
    app.querySelectorAll("#tryq .opt").forEach((o) => { o.disabled = true; const j = +o.dataset.i; if (j === TRY_Q.right) o.classList.add("right"); else if (j === i) o.classList.add("wrong"); });
    why.innerHTML = `<div class="why"><b>${i === TRY_Q.right ? "✓ Nice." : "✗ Not quite."}</b> ${esc(TRY_Q.opts[i][1])}${i === TRY_Q.right ? "" : `<br><br><b>The answer:</b> ${esc(TRY_Q.opts[TRY_Q.right][1])}`}<br><button class="btn ghost" id="tryagain" style="margin-top:10px;padding:6px 12px">Try again</button></div>`;
    $("#tryagain").onclick = () => { app.querySelectorAll("#tryq .opt").forEach((o) => { o.disabled = false; o.classList.remove("right", "wrong"); }); why.innerHTML = ""; };
  }));
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return; e.target.classList.add("in"); io.unobserve(e.target);
    e.target.querySelectorAll("[data-count]").forEach((c) => { const end = +c.dataset.count, t0 = performance.now(); const tick = (t) => { const p = Math.min(1, (t - t0) / 1200); c.textContent = Math.round(end * (1 - Math.pow(1 - p, 3))).toLocaleString(); if (p < 1) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
  }), { threshold: 0.12 });
  app.querySelectorAll(".reveal").forEach((el) => io.observe(el));
  window.scrollTo(0, 0);
}
function domainCard(d) {
  return `<a class="card dcard" href="#/domain/${d.id}" style="--dc:${d.color}">
    <div class="row"><span class="dicon" aria-hidden="true">${d.icon}</span><span class="co">${esc(d.title)}</span></div>
    <div class="role">${esc(d.blurb)}</div>
    <div class="meta"><span>${d.courses.length + d.case_studies.length} ${d.case_studies.length ? "courses and case studies" : d.courses.length === 1 ? "course" : "courses"}${d.planned.length ? ` · ${d.planned.length} coming` : ""}</span><span>${d.lessons} lessons · ${d.questions.toLocaleString()} questions</span></div></a>`;
}

/* ---------- dashboard ---------- */
async function dashboardView() {
  const [D, cat, P] = await Promise.all([api("/api/dashboard"), LocalAPI.catalog(), progressMap()]);
  const goal = +(localStorage.getItem("tg-goal") || 15), wgoal = +(LocalAPI.kvGet("weekly_goal", 75));
  const todayN = D.today.n + 3 * D.today.lessons, gp = Math.min(1, todayN / goal);
  const hr = new Date().getHours(), greet = hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening";
  const xpSpan = D.next_rank ? D.next_rank.xp - D.rank_floor : 1, xpIn = D.xp - D.rank_floor;
  // this week, Monday first
  const mon = new Date(); mon.setHours(0, 0, 0, 0); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
  const week = [...Array(7)].map((_, i) => { const d = new Date(mon); d.setDate(d.getDate() + i); const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; const v = D.days[k] || {}; return { d: k, reps: (v.n || 0) + 3 * (v.lessons || 0), n: v.n || 0, lessons: v.lessons || 0, future: d > new Date() }; });
  const wreps = week.reduce((a, x) => a + x.reps, 0), wp = Math.min(1, wreps / wgoal);
  const enrolled = Object.entries(D.enrolled).sort((a, b) => b[1] - a[1]).map(([k]) => k).filter((k) => cat.courses[k]);
  const last = D.last && cat.courses[D.last.series] ? D.last : null;
  const nextSteps = [];
  if (D.next_lesson) nextSteps.push(`<a class="step" href="#/lesson/${D.next_lesson.series}/${D.next_lesson.id}"><span class="si">📖</span><span><b>Study next:</b> ${esc(D.next_lesson.title)}<br><span class="muted small">${esc(D.next_lesson.company)} · ${D.next_lesson.minutes || 10} min · +25 XP</span></span></a>`);
  if (D.review_due) nextSteps.push(`<a class="step" href="#/review"><span class="si">🔁</span><span><b>Clear ${D.review_due} review${D.review_due > 1 ? "s" : ""}</b><br><span class="muted small">Missed questions come back until they stick</span></span></a>`);
  D.weak.slice(0, 2).forEach((w) => cat.courses[w.series] && nextSteps.push(`<a class="step" href="#/course/${w.series}"><span class="si">🎯</span><span><b>Weak spot:</b> ${esc(w.topic)} (${pct(w.avg)})<br><span class="muted small">${esc(cat.courses[w.series].title)} · ${w.n} attempts · read its lesson, then retry</span></span></a>`));
  if (!enrolled.length) nextSteps.push(`<a class="step" href="#/domains"><span class="si">🧭</span><span><b>Pick your first course</b><br><span class="muted small">Seven domains, each from zero to professional</span></span></a>`);
  const got = D.achievements.filter((a) => a.got).length;
  const notes = (await api("/api/coach")).filter((n) => !n.done);

  // per-domain progress (two measures: lessons studied, questions mastered)
  const dom = cat.domains.map((d) => {
    const ids = [...d.courses, ...d.case_studies]; const ps = ids.map((id) => P[id]).filter(Boolean);
    const L = ps.reduce((a, p) => a + p.lessons, 0), R = ps.reduce((a, p) => a + p.lessons_read, 0), Q = ps.reduce((a, p) => a + p.count, 0), M = ps.reduce((a, p) => a + p.mastered, 0);
    return { d, L, R, Q, M };
  });
  const domRows = dom.map(({ d, L, R, Q, M }) => `<a class="drow" href="#/domain/${d.id}">
      <span class="drl"><span aria-hidden="true">${d.icon}</span> ${esc(d.title)}</span>
      <span class="drb"><span class="mbar" data-tip="<b>${esc(d.title)}</b><br>Lessons studied: ${R} of ${L} (${pct(L ? R / L : 0)})"><i style="width:${L ? (R / L) * 100 : 0}%;background:var(--s1)"></i></span>
        <span class="mbar" data-tip="<b>${esc(d.title)}</b><br>Questions mastered: ${M} of ${Q} (${pct(Q ? M / Q : 0)})"><i style="width:${Q ? (M / Q) * 100 : 0}%;background:var(--s2)"></i></span></span>
      <span class="drv">${pct(L ? R / L : 0)}<br>${pct(Q ? M / Q : 0)}</span></a>`).join("");

  const headline = D.readiness >= 0.8 ? "You are job ready in what you studied. Keep the edge sharp." : D.readiness >= 0.5 ? "Halfway there. Keep stacking reps." : D.totals.attempts || D.totals.lessons ? "Building momentum. Every rep counts." : "Your training starts today.";
  const resume = last ? (last.type === "q" ? `#/q/${last.series}/${last.id}` : `#/lesson/${last.series}/${last.id}`) : D.next_lesson ? `#/lesson/${D.next_lesson.series}/${D.next_lesson.id}` : "#/domains";
  app.innerHTML = `
  <div class="dashhead"><div><p class="muted" style="margin:0">${greet} 👋</p><h1>Dashboard</h1></div><span class="spacer"></span>
    <a class="btn" href="#/domains">Explore courses</a><a class="btn primary" href="${resume}">${last || D.next_lesson ? "Resume learning →" : "Pick a course →"}</a></div>

  <div class="welcome">
    <div>
      <span class="tag">🏅 ${esc(D.rank)}</span>
      <h2>${headline}</h2>
      <p class="muted small">${D.xp.toLocaleString()} XP${D.next_rank ? ` · ${(D.next_rank.xp - D.xp).toLocaleString()} XP to <b>${esc(D.next_rank.title)}</b>` : " · top rank"}</p>
      <div class="xpbar" style="max-width:420px;margin-top:10px"><i style="width:${Math.min(100, (xpIn / xpSpan) * 100)}%"></i></div>
      <div class="comp" style="max-width:420px;margin-top:14px">${[["Mastery", D.components.mastery], ["Lessons", D.components.lessons], ["Accuracy", D.components.accuracy], ["Glossary", D.components.glossary]].map(([k, v]) => `<div><span>${k}</span>${bar(v)}<b>${pct(v)}</b></div>`).join("")}</div>
    </div>
    <div data-tip="<b>Overall readiness</b> = 50% questions mastered + 20% lessons studied + 20% recent accuracy + 10% glossary, across the whole academy">
      ${ring(D.readiness, 160, 13, scoreColor(D.readiness), `<text x="80" y="79" text-anchor="middle" class="ringv">${Math.round(D.readiness * 100)}%</text><text x="80" y="101" text-anchor="middle" class="ax">readiness</text>`)}
    </div>
  </div>

  <div class="statgrid">
    <div class="stat"><span class="si2" style="background:rgba(245,159,0,.14)">🔥</span><div><b>${D.streak}</b><span>day streak · best ${D.best_streak}</span></div></div>
    <div class="stat"><span class="si2" style="background:rgba(63,182,139,.14)">✅</span><div><b>${D.totals.mastered.toLocaleString()}</b><span>of ${D.totals.questions.toLocaleString()} questions mastered</span></div></div>
    <div class="stat"><span class="si2" style="background:rgba(88,166,255,.14)">📖</span><div><b>${D.totals.lessons}</b><span>lessons studied</span></div></div>
    <div class="stat"><span class="si2" style="background:rgba(163,113,247,.16)">⏱️</span><div><b>${D.totals.hours}h</b><span>practised · ${D.totals.terms}/${D.totals.terms_total} terms known</span></div></div>
  </div>

  <div class="dcols">
    <div>
      <section class="panel"><h3>Continue where you left off</h3>
        ${last ? `<a class="step" href="${last.type === "q" ? `#/q/${last.series}/${last.id}` : `#/lesson/${last.series}/${last.id}`}"><span class="si">${last.type === "q" ? "✍️" : "📖"}</span><span><b>${esc(last.title || "")}</b><br><span class="muted small">${esc(cat.courses[last.series].title)} · ${ago(last.ts)}</span></span></a>` : `<p class="muted">Nothing yet. Open any lesson and it will show up here.</p>`}
        ${D.next_lesson && !(last && last.type === "lesson" && last.id === D.next_lesson.id) ? `<a class="step" style="margin-top:8px" href="#/lesson/${D.next_lesson.series}/${D.next_lesson.id}"><span class="si">➡️</span><span><b>Next lesson:</b> ${esc(D.next_lesson.title)}<br><span class="muted small">${esc(D.next_lesson.company)} · ${D.next_lesson.minutes || 10} min</span></span></a>` : ""}
      </section>

      <section class="panel"><div class="row"><h3>Your courses</h3><span class="spacer"></span><a class="muted small" href="#/transcript">Transcript →</a></div>
        ${enrolled.length ? `<div class="grid">${enrolled.map((id) => courseCard(cat.courses[id], P[id])).join("")}</div>` : `<p class="muted">You are not enrolled in anything yet. A course is added here when you open one of its lessons, or when you press Enrol on its page. <a class="link" href="#/domains">Browse the courses</a>.</p>`}
      </section>

      <section class="panel"><div class="row"><h3>Progress by domain</h3><span class="spacer"></span>
          <span class="legend"><span><i style="background:var(--s1)"></i>Lessons studied</span><span><i style="background:var(--s2)"></i>Questions mastered</span></span></div>
        <div class="drows">${domRows}</div></section>

      <section class="panel"><div class="row"><h3>Activity</h3><span class="spacer"></span><span class="muted small">last 16 weeks · questions + lessons per day</span></div>${heatmap(D.heat)}</section>
      <section class="panel"><div class="row"><h3>Accuracy trend</h3><span class="spacer"></span><span class="muted small">7-day rolling, last 30 days</span></div>${lineChart(D.trend)}</section>
      <section class="panel"><div class="row"><h3>Minutes practised</h3><span class="spacer"></span><span class="muted small">last 14 days</span></div>${barsChart(D.heat.slice(-14))}</section>
      <section class="panel"><div class="row"><h3>Skill profile</h3><span class="spacer"></span><span class="muted small">average score by category, weakest first</span></div>
        ${D.categories.length ? D.categories.map((c) => hbar(CAT[c.category] || c.category, c.avg, `${c.n} answers · avg ${pct(c.avg)}`)).join("") : `<p class="muted">Answer questions across categories to see where you are strong.</p>`}</section>
      <section class="panel"><div class="row"><h3>Readiness by course</h3><span class="spacer"></span><a class="muted small" href="#/transcript">transcript →</a></div>
        ${D.series.filter((s) => s.attempts || s.lessons_read).slice(0, 12).map((s) => hbar(s.kind === "case" ? s.company : s.title, s.readiness, `${esc(s.title)}<br>${s.mastered}/${s.count} mastered · ${s.lessons_read}/${s.lessons} lessons · up to L${s.top_level}`, `#/course/${s.id}`)).join("") || `<p class="muted">Readiness appears for each course you start.</p>`}</section>
    </div>

    <div>
      <section class="panel"><h3>Next best actions</h3><div class="steps">${nextSteps.slice(0, 4).join("") || `<p class="muted">All clear. Pick something new in Explore courses.</p>`}</div></section>
      <section class="panel">
        <div class="row"><h3>Today</h3><span class="spacer"></span><label class="muted small">Goal <select id="goal" class="sel">${[10, 15, 20, 30, 50].map((g) => `<option ${g === goal ? "selected" : ""}>${g}</option>`).join("")}</select></label></div>
        <div class="today">${ring(gp, 96, 10, gp >= 1 ? "var(--accent2)" : "var(--accent)", `<text x="48" y="51" text-anchor="middle" class="ringv" style="font-size:19px">${todayN}/${goal}</text><text x="48" y="68" text-anchor="middle" class="ax">reps</text>`)}
          <div><p style="margin:0 0 6px"><b>${gp >= 1 ? "Goal done. Anything extra is a bonus." : `${goal - todayN} reps to today's goal.`}</b></p><p class="muted small" style="margin:0">${D.today.n} questions · ${D.today.lessons} lessons (3 reps each) · ${D.today.mins} min</p></div></div>
      </section>
      <section class="panel">
        <div class="row"><h3>This week</h3><span class="spacer"></span><label class="muted small">Goal <select id="wgoal" class="sel">${[30, 50, 75, 100, 150, 250].map((g) => `<option ${g === wgoal ? "selected" : ""}>${g}</option>`).join("")}</select></label></div>
        <div class="today">${ring(wp, 96, 10, wp >= 1 ? "var(--accent2)" : "var(--info)", `<text x="48" y="51" text-anchor="middle" class="ringv" style="font-size:19px">${wreps}</text><text x="48" y="68" text-anchor="middle" class="ax">of ${wgoal}</text>`)}
          <div class="weekbars" role="img" aria-label="Reps per day this week">${week.map((x) => { const mx = Math.max(10, ...week.map((y) => y.reps)); return `<div class="wb" data-tip="<b>${new Date(x.d + "T00:00").toLocaleDateString("en", { weekday: "long" })}</b><br>${x.reps} reps · ${x.n} questions · ${x.lessons} lessons"><span><i style="height:${(x.reps / mx) * 100}%"></i></span><small>${new Date(x.d + "T00:00").toLocaleDateString("en", { weekday: "narrow" })}</small></div>`; }).join("")}</div></div>
      </section>
      <div id="mycerts"></div>
      ${notes.length ? `<section class="panel notes"><h3>Notes to self</h3><ul>${notes.map(noteItem).join("")}</ul></section>` : ""}
      <section class="panel"><div class="row"><h3>Achievements</h3><span class="spacer"></span><span class="muted small">${got}/${D.achievements.length}</span></div>
        <div class="ach">${D.achievements.map((a) => `<div class="badge ${a.got ? "got" : ""}" data-tip="<b>${esc(a.title)}</b><br>${esc(a.desc)}${a.got ? "<br>✓ unlocked" : ""}"><span>${a.got ? "🏆" : "🔒"}</span><b>${esc(a.title)}</b><small>${esc(a.desc)}</small></div>`).join("")}</div></section>
    </div>
  </div>`;
  myCertsPanel().then((h) => { const el = $("#mycerts"); if (el) { el.innerHTML = h; bindPending(el); } }).catch((e) => console.warn(e));
  $("#goal").onchange = (e) => { localStorage.setItem("tg-goal", e.target.value); route(); };
  $("#wgoal").onchange = async (e) => { await LocalAPI.kvSet("weekly_goal", +e.target.value); route(); };
  bindNotes(app);
  bindTips(app);
  const svg = app.querySelector(".chart"), xh = svg && svg.querySelector(".xhair");
  if (xh) svg.querySelectorAll(".hit").forEach((h) => { h.addEventListener("mouseenter", () => { const x = +h.getAttribute("x") + +h.getAttribute("width") / 2; xh.setAttribute("x1", x); xh.setAttribute("x2", x); xh.classList.remove("hidden"); }); h.addEventListener("mouseleave", () => xh.classList.add("hidden")); });
}

/* ---------- notes to self ---------- */
function noteItem(n) {
  const where = n.qid ? `<a class="link small" href="#/q/${n.series}/${n.qid}">question</a>` : n.lid ? `<a class="link small" href="#/lesson/${n.series}/${n.lid}">lesson</a>` : "";
  return `<li>${md(n.note).replace(/^<p>|<\/p>$/g, "")} ${where} <span class="muted small">${ago(n.ts)}</span><button class="x" data-done="${n.id}">done</button><button class="x" data-del="${n.id}">delete</button></li>`;
}
function bindNotes(root) {
  root.querySelectorAll("[data-done]").forEach((x) => (x.onclick = async () => { await api("/api/coach", { id: +x.dataset.done, done: 1 }); route(); }));
  root.querySelectorAll("[data-del]").forEach((x) => (x.onclick = async () => { await api("/api/coach", { id: +x.dataset.del, delete: 1 }); route(); }));
}
function noteForm(box, ctx) {
  if (box.innerHTML) { box.innerHTML = ""; return; }
  box.innerHTML = `<div class="panel" style="margin-top:12px"><label class="muted small" for="nt">Note to self${ctx.label ? ` about "${esc(ctx.label)}"` : ""} (shows on your dashboard until you mark it done)</label>
    <textarea id="nt" class="ans" style="min-height:90px;margin-top:6px" placeholder="e.g. revisit sliding window; I keep forgetting to shrink the left edge"></textarea>
    <div class="row" style="margin-top:8px"><button class="btn primary" id="ntsave">Save note</button><span id="ntmsg" class="muted small"></span></div></div>`;
  $("#nt", box).focus();
  $("#ntsave", box).onclick = async () => { const v = $("#nt", box).value.trim(); if (!v) return; await api("/api/coach", { note: v, series: ctx.series, qid: ctx.qid, lid: ctx.lid }); box.innerHTML = `<p class="pass small">Saved to your notes.</p>`; };
}

/* ---------- transcript ---------- */
async function transcriptView() {
  const [cat, P] = await Promise.all([LocalAPI.catalog(), progressMap()]);
  const showAll = sessionStorage.getItem("sa-tr-all") === "1";
  const rows = Object.values(cat.courses).filter((c) => showAll || P[c.id].lessons_read || P[c.id].attempted)
    .sort((a, b) => (a.domain + a.id).localeCompare(b.domain + b.id));
  const dt = (id) => cat.domains.find((d) => d.id === id) || { title: id, icon: "" };
  const scores = rows.map((c) => courseScore(P[c.id])).filter((x) => x != null);
  const avg = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
  app.innerHTML = `<div class="row"><h1>Transcript</h1><span class="spacer"></span><button class="btn" id="trall">${showAll ? "Show started only" : "Show every course"}</button><button class="btn" onclick="window.print()">Print</button></div>
    <p class="sub">Course score = 75% questions mastered (70% or better) + 25% lessons studied. Grades: A at 85 or above, B at 70, C at 55, D at 40, F below 40.</p>
    <div class="kpis kpis4"><div class="kpi"><div class="v">${rows.filter((c) => P[c.id].lessons_read || P[c.id].attempted).length}</div><div class="l">Courses started</div></div>
      <div class="kpi"><div class="v">${avg == null ? "–" : avg}</div><div class="l">Average score</div></div>
      <div class="kpi"><div class="v">${GRADE(avg)}</div><div class="l">Overall grade</div></div>
      <div class="kpi"><div class="v">${rows.filter((c) => (courseScore(P[c.id]) || 0) >= 85).length}</div><div class="l">A grades</div></div></div>
    ${rows.length ? `<div class="tablewrap"><table class="data transcript"><tr><th>Course</th><th>Domain</th><th>Lessons</th><th>Mastery</th><th>Level</th><th>Score</th><th>Grade</th></tr>
    ${rows.map((c) => { const p = P[c.id]; const sc = courseScore(p); return `<tr><td><a class="link" href="#/course/${c.id}">${esc(cTitle(c))}</a></td><td class="muted">${esc(dt(c.domain).title)}</td>
      <td>${p.lessons_read}/${p.lessons} <span class="muted small">${pct(p.lessons ? p.lessons_read / p.lessons : 0)}</span></td><td>${pct(p.count ? p.mastered / p.count : 0)} <span class="muted small">${p.mastered}/${p.count}</span></td>
      <td>${levelReached(p) ? "L" + levelReached(p) + " " + LV[levelReached(p)] : "–"}</td><td>${sc == null ? "–" : sc}</td><td><b class="grade g${GRADE(sc)}">${GRADE(sc)}</b></td></tr>`; }).join("")}</table></div>`
    : `<div class="result mid">No courses started yet. Your transcript fills in as you study lessons and answer questions. <a class="link" href="#/domains">Browse the domains</a>.</div>`}`;
  $("#trall").onclick = () => { sessionStorage.setItem("sa-tr-all", showAll ? "0" : "1"); route(); };
}

/* ---------- domains ---------- */
async function domainsView() {
  const cat = await LocalAPI.catalog();
  app.innerHTML = `<h1>Domains</h1><p class="sub">Each domain is a set of courses that take you from zero to professional. Courses teach first, then test you from Warm-up to Boss.</p>
    <div class="dgrid3">${cat.domains.map(domainCard).join("")}</div>`;
}
async function domainView(id) {
  const [cat, P] = await Promise.all([LocalAPI.catalog(), progressMap()]);
  const d = cat.domains.find((x) => x.id === id); if (!d) throw new Error("Domain not found");
  app.innerHTML = `<div class="crumbs"><a href="#/domains">Domains</a> › ${esc(d.title)}</div>
    <div class="dhead" style="--dc:${d.color}"><span class="dicon big" aria-hidden="true">${d.icon}</span><div><h1>${esc(d.title)}</h1><p class="sub" style="margin:0">${esc(d.blurb)}</p>
    <p class="muted small" style="margin:6px 0 0">${d.lessons} lessons · ${d.questions.toLocaleString()} questions</p></div></div>
    ${d.courses.length ? `<h2>Courses</h2><div class="grid">${d.courses.map((cid) => courseCard(cat.courses[cid], P[cid])).join("")}</div>` : ""}
    ${d.planned.length ? `<div class="panel muted" style="margin-top:14px">${d.planned.length} more course${d.planned.length > 1 ? "s are" : " is"} being written for this domain and will appear here when ready.</div>` : ""}
    ${d.case_studies.length ? `<h2>Interview case studies</h2><p class="sub">Real job postings turned into full interview preparation: what the company does, what they test, and 100 practice questions each.</p>
      <div class="grid">${d.case_studies.map((cid) => courseCard(cat.courses[cid], P[cid], { kicker: "Interview case study" })).join("")}</div>` : ""}`;
}

/* ---------- course ---------- */
async function courseView(id) {
  const [s, cat] = await Promise.all([api(`/api/series/${id}`), LocalAPI.catalog()]);
  const c = s.course; const d = cat.domains.find((x) => x.id === c.domain) || cat.domains[0];
  const lessons = s.lessons; const ua = unlockAll();
  const enrolled = !!LocalAPI.kvGet("enrolled", {})[id];
  const mastered = s.questions.filter((q) => q.best != null && q.best >= 0.7).length;
  const read = lessons.filter((l) => l.done).length;
  const p = { count: s.questions.length, mastered, lessons: lessons.length, lessons_read: read, attempted: s.questions.filter((q) => q.attempts).length, levels: s.levels };
  const sc = courseScore(p);
  const nextL = lessons.find((l) => !l.done);
  const nextLevel = [1, 2, 3, 4, 5].find((L) => (s.levels[L].unlocked || ua) && s.levels[L].mastered < s.levels[L].total) || 1;
  let tab = sessionStorage.getItem("sa-ctab-" + id) || (lessons.length ? "syllabus" : "practice");
  const cats = [...new Set(s.questions.map((q) => q.category).filter(Boolean))];
  let filter = sessionStorage.getItem("tg-cat-" + id) || "";

  const syllabus = () => {
    if (!lessons.length) return `<p class="muted">This course has practice questions only.</p>`;
    if (id === "school" || lessons.every((l) => l.module)) {
      const mods = []; for (const l of lessons) { const k = l.module || "Lessons"; let m = mods.find((x) => x.k === k); if (!m) mods.push((m = { k, ls: [] })); m.ls.push(l); }
      return mods.map((m, i) => `<section class="level"><header><span class="lv" style="background:var(--accent)">${i + 1}</span><b>${esc(m.k)}</b><span class="muted small">${m.ls.filter((l) => l.done).length}/${m.ls.length} studied · ${m.ls.reduce((a, l) => a + (l.minutes || 0), 0)} min</span></header>${lessonList(id, m.ls)}</section>`).join("");
    }
    return [1, 2, 3, 4, 5].map((L) => { const ls = lessons.filter((l) => l.level === L); if (!ls.length) return "";
      return `<section class="level"><header><span class="lv" style="background:${LVC[L]}">L${L}</span><b>${LV[L]}</b><span class="muted small">${ls.filter((l) => l.done).length}/${ls.length} studied · ${ls.reduce((a, l) => a + (l.minutes || 0), 0)} min</span></header>${lessonList(id, ls)}</section>`; }).join("");
  };
  const practice = () => {
    const lv = [1, 2, 3, 4, 5].map((L) => {
      const l = s.levels[L]; const locked = !l.unlocked && !ua;
      const qs = s.questions.filter((q) => q.level === L && (!filter || q.category === filter));
      const rows = qs.map((q) => {
        const st = q.best == null ? "" : q.best >= 0.7 ? "ok" : q.best >= 0.4 ? "mid" : "bad";
        const first = q.prompt.replace(/```[\s\S]*?```/g, "[code]").replace(/[#*`>|]/g, "").split("\n").find((x) => x.trim()) || "";
        return `<a class="qrow" href="#/q/${id}/${q.id}" data-q="${q.id}"><span class="st ${st}">${q.best == null ? "" : st === "ok" ? "✓" : Math.round(q.best * 100)}</span>
          <span class="p"><span class="muted small">${CAT[q.category] || esc(q.topic)}</span> · ${esc(first.slice(0, 140))}</span>
          <span class="ty">${TYPE[q.type]}${q.langs ? " · py/go/js" : q.language === "go" ? " · go" : q.language === "javascript" ? " · js" : q.type === "code" ? " · py" : ""}</span><span class="t">${fmt(q.time_limit)}</span><span class="t">${q.attempts ? q.attempts + "×" : ""}</span></a>`;
      }).join("");
      return `<section class="level ${locked ? "locked" : ""}"><header><span class="lv" style="background:${LVC[L]}">L${L}</span><b>${LV[L]}</b>
        <span class="muted small">${l.mastered}/${l.total} mastered${l.avg != null ? " · avg " + pct(l.avg) : ""}</span><span class="spacer"></span>
        ${locked ? `<span class="muted small">🔒 Try 75% of L${L - 1} with a 60% average to unlock</span>` : `<button class="btn ${l.mastered < l.total ? "primary" : ""}" data-run="${L}">${l.attempted ? "Continue level" : "Start level"}</button>`}</header>
        <div class="${locked ? "lockedrows" : ""}">${rows || '<p class="muted small" style="padding:8px 16px">No questions in this filter.</p>'}</div></section>`;
    }).join("");
    return `<div class="row"><label class="toggle"><input type="checkbox" id="unlock-all" ${ua ? "checked" : ""}> Unlock all levels</label><span class="spacer"></span><button class="btn" id="mock-this">Mock interview: 8 questions</button></div>
      ${cats.length > 1 ? `<div class="chips catf" style="margin-top:14px"><button class="${filter ? "" : "hit"}" data-c="">All categories</button>${cats.map((k) => `<button class="${filter === k ? "hit" : ""}" data-c="${k}">${CAT[k] || k} ${s.questions.filter((q) => q.category === k).length}</button>`).join("")}</div>` : ""}${lv}`;
  };
  const render = () => {
    app.innerHTML = `<div class="crumbs"><a href="#/domains">Domains</a> › <a href="#/domain/${d.id}">${esc(d.title)}</a>${c.kind === "case" ? " › Interview case studies" : ""}</div>
      <section class="chero" style="--dc:${d.color}">
        <p class="eyebrow">${esc(kindLabel(c))}${c.kind === "case" ? "" : ` · ${esc(d.title)}`}</p>
        <h1>${esc(c.kind === "case" ? `${c.company}, ${c.role}` : c.title)}</h1>
        <p class="sub">${esc(c.description)}</p>
        <div class="kpis kpis4">
          <div class="kpi"><div class="v">${read}<small class="muted">/${lessons.length}</small></div><div class="l">Lessons studied</div></div>
          <div class="kpi"><div class="v">${mastered}<small class="muted">/${s.questions.length}</small></div><div class="l">Questions mastered</div></div>
          <div class="kpi"><div class="v">${levelReached(p) ? "L" + levelReached(p) : "–"}</div><div class="l">Level reached</div></div>
          <div class="kpi"><div class="v">${GRADE(sc)}</div><div class="l">Grade${sc != null ? ` (${sc})` : ""}</div></div>
        </div>
        <div class="row">
          ${nextL ? `<a class="btn primary" href="#/lesson/${id}/${nextL.id}">${read ? "Continue" : "Start"}: ${esc(nextL.title.slice(0, 60))}${nextL.title.length > 60 ? "…" : ""}</a>` : `<button class="btn primary" data-run="${nextLevel}">Practise level ${nextLevel}</button>`}
          <button class="btn" id="enrol">${enrolled ? "✓ Enrolled" : "Enrol"}</button>
          <span class="muted small">${Math.round(c.minutes / 6) / 10} h of lessons · ${s.questions.length} questions${c.videos ? ` · ${c.videos} optional videos` : ""}</span>
        </div>
      </section>
      <div id="certblock"></div>
      <div class="tabs" role="tablist"><button role="tab" class="tab ${tab === "syllabus" ? "on" : ""}" data-tab="syllabus" aria-selected="${tab === "syllabus"}">Syllabus</button><button role="tab" class="tab ${tab === "practice" ? "on" : ""}" data-tab="practice" aria-selected="${tab === "practice"}">Practice by level</button></div>
      <div id="tabbody">${tab === "syllabus" ? syllabus() : practice()}</div>
      ${c.related && c.related.length ? `<h2>Related courses</h2><div class="grid">${c.related.filter((r) => cat.courses[r]).map((r) => relCard(cat.courses[r])).join("")}</div>` : ""}`;
    courseCertBlock(id).then((h) => { const el = $("#certblock"); if (el) { el.innerHTML = h; bindPending(el); } }).catch((e) => console.warn(e));
    app.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => { tab = b.dataset.tab; sessionStorage.setItem("sa-ctab-" + id, tab); render(); }));
    $("#enrol").onclick = async () => { await enrol(id, !LocalAPI.kvGet("enrolled", {})[id]); route(); };
    app.querySelectorAll(".catf [data-c]").forEach((x) => (x.onclick = () => { filter = x.dataset.c; sessionStorage.setItem("tg-cat-" + id, filter); render(); }));
    app.querySelectorAll("[data-run]").forEach((b) => (b.onclick = () => {
      const L = +b.dataset.run; const qs = s.questions.filter((q) => q.level === L && (!filter || q.category === filter || tab !== "practice"));
      const todo = qs.filter((q) => q.best == null || q.best < 0.7);
      enrol(id); startRun((todo.length ? todo : qs).map((q) => ({ series: id, qid: q.id })), "level", `${c.title} · L${L} ${LV[L]}${filter && tab === "practice" ? " · " + (CAT[filter] || filter) : ""}`, { series: id });
    }));
    const ul = $("#unlock-all"); if (ul) ul.onchange = (e) => { localStorage.setItem("tg-unlock", e.target.checked ? "1" : "0"); route(); };
    const mk = $("#mock-this"); if (mk) mk.onclick = () => {
      const pick = shuffle(s.questions.filter((q) => ua || s.levels[q.level].unlocked)).slice(0, 8);
      startRun(pick.map((q) => ({ series: id, qid: q.id })), "mock", `${c.title}: mock interview`, { series: id, totalSecs: pick.reduce((a, q) => a + q.time_limit, 0) });
    };
  };
  render();
}
function relCard(c) {
  return `<a class="card ccard" href="#/course/${c.id}"><div class="row kicker"><span>${esc(kindLabel(c))}</span></div><div class="co">${esc(c.kind === "case" ? `${c.company}, ${c.role}` : c.title)}</div><div class="meta"><span>${c.lessons.length} lessons · ${c.count} questions</span></div></a>`;
}

/* ---------- lesson ---------- */
const ytSrc = (v) => (v.kind === "playlist" ? `https://www.youtube-nocookie.com/embed/videoseries?list=${encodeURIComponent(v.id)}` : `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.id)}`);
const ytUrl = (v) => (v.kind === "playlist" ? `https://www.youtube.com/playlist?list=${encodeURIComponent(v.id)}` : `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`);
const vlen = (v) => (v.kind === "playlist" ? `playlist${v.videos ? ` · ${v.videos} videos` : ""}${v.minutes ? ` · about ${v.minutes} min` : ""}` : v.minutes ? `${v.minutes} min` : "video");
async function lessonView(sid, lid) {
  const l = await api(`/api/lesson/${sid}/${lid}`);
  const cat = await LocalAPI.catalog(); const c = l.course; const d = cat.domains.find((x) => x.id === c.domain) || {};
  trackVisit(sid, { type: "lesson", id: lid, title: l.title, course: c.title });
  const vids = l.videos || [];
  app.innerHTML = `<div class="crumbs"><a href="#/domain/${d.id}">${esc(d.title || "")}</a> › <a href="#/course/${sid}">${esc(c.kind === "case" ? c.company : c.title)}</a> › Lesson ${l.index + 1} of ${l.total}</div>
    <div class="row"><span class="tag" style="color:${LVC[l.level]};border-color:${LVC[l.level]}">L${l.level} ${LV[l.level]}</span><span class="tag">${CAT[l.category] || esc(l.category || "")}</span><span class="muted small">${l.minutes || 10} min read</span>${l.done ? `<span class="tag good">✓ studied</span>` : ""}</div>
    ${l.module ? `<p class="muted small" style="margin:14px 0 0">${esc(l.module)}</p>` : ""}
    <h1 class="ltitle">${esc(l.title)}</h1>
    <article class="prompt lesson">${md(l.body)}</article>
    ${(l.key_terms || []).length ? `<h2>Key terms</h2><div class="tablewrap"><table class="data">${l.key_terms.map((t) => `<tr><td style="width:28%"><b>${esc(t.term)}</b></td><td>${md(t.meaning).replace(/^<p>|<\/p>$/g, "")}</td></tr>`).join("")}</table></div>` : ""}
    ${(l.terms || []).length ? `<h2>Terms in this lesson <span class="muted small">(${l.terms.length}, also in the Glossary)</span></h2><div class="termgrid">${l.terms.map((t, i) => `<div class="termcard" data-gi="${i}" tabindex="0" role="button"><div><b class="gabbr">${esc(t.abbr)}</b>${t.full && t.full !== t.abbr ? ` <span class="muted">${esc(t.full)}</span>` : ""}</div><div class="small">${esc(t.meaning)}</div>${t.seen_in.length ? `<div class="small muted" style="margin-top:6px">Also in: ${t.seen_in.slice(0, 3).map((x) => `<a href="#/lesson/${x.series}/${x.lid}" style="color:var(--info)">${esc(x.where)}: ${esc(x.title)}</a>`).join(" · ")}</div>` : ""}</div>`).join("")}</div>` : ""}
    ${(l.takeaways || []).length ? `<div class="coach"><h3>Takeaways</h3><ul>${l.takeaways.map((t) => `<li>${md(t).replace(/^<p>|<\/p>$/g, "")}</li>`).join("")}</ul></div>` : ""}
    ${vids.length ? `<h2>Watch (optional)</h2><p class="sub">Free videos that explain the same ideas another way. The lesson above is complete without them.</p>
      <div class="vgrid">${vids.map((v) => `<figure class="video"><div class="vframe"><iframe loading="lazy" src="${ytSrc(v)}" title="${esc(v.title || "YouTube video")}" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" referrerpolicy="strict-origin-when-cross-origin"></iframe></div>
        <figcaption><b>${esc(v.title || "")}</b><br><span class="muted small">${esc(v.channel || "")} · ${vlen(v)}</span>${v.why ? `<br><span class="small">${esc(v.why)}</span>` : ""}</figcaption></figure>`).join("")}</div>` : ""}
    <div class="lessonbar">
      <button class="btn ${l.done ? "" : "good"}" id="done">${l.done ? "✓ Studied (undo)" : "Mark as studied"}</button>
      ${(l.practice || []).length ? `<button class="btn primary" id="prac">Practise this lesson (${l.practice.length} questions)</button>` : ""}
      <button class="btn ghost" id="lnote">Note to self</button>
    </div>
    <div id="notebox"></div>
    <nav class="prevnext" aria-label="Lesson navigation">
      ${l.prev ? `<a class="pn" href="#/lesson/${sid}/${l.prev}"><small>← Previous</small><b>${esc(l.prev_title)}</b></a>` : `<a class="pn" href="#/course/${sid}"><small>← Course</small><b>${esc(c.title)}</b></a>`}
      ${l.next ? `<a class="pn next" href="#/lesson/${sid}/${l.next}"><small>Next →</small><b>${esc(l.next_title)}</b></a>` : `<a class="pn next" href="#/course/${sid}"><small>Course complete? →</small><b>Back to the syllabus</b></a>`}
    </nav>
    ${(l.related || []).length ? `<h2>Related lessons</h2><div class="rel">${l.related.map((x) => `<a class="lchip" href="#/lesson/${x.series}/${x.lid}">📖 <span><b>${esc(x.title)}</b><small>${esc(x.where)} · L${x.level} · ${x.minutes || 10} min</small></span></a>`).join("")}</div>` : ""}`;
  markTerms($("article.lesson"), l.terms || []);
  // "Do it" assignments: tick when done, stored locally
  const doit = LocalAPI.kvGet("doit", {});
  app.querySelectorAll(".callout.doit").forEach((el, n) => {
    const k = `${sid}|${lid}|${n}`;
    el.insertAdjacentHTML("beforeend", `<label class="doitcheck"><input type="checkbox" ${doit[k] ? "checked" : ""}> I did this</label>`);
    el.classList.toggle("done", !!doit[k]);
    el.querySelector("input").onchange = async (e) => { const m = Object.assign({}, LocalAPI.kvGet("doit", {})); if (e.target.checked) m[k] = Date.now() / 1000; else delete m[k]; el.classList.toggle("done", e.target.checked); await LocalAPI.kvSet("doit", m); };
  });
  app.querySelectorAll(".termcard").forEach((el) => (el.onkeydown = (e) => { if (e.key === "Enter") el.click(); }));
  $("#done").onclick = async () => { await api("/api/lesson_done", { series: sid, lid, done: !l.done }); route(); };
  $("#lnote").onclick = () => noteForm($("#notebox"), { series: sid, lid, label: l.title });
  if ($("#prac")) $("#prac").onclick = async () => {
    if (!l.done) await api("/api/lesson_done", { series: sid, lid, done: true });
    startRun(l.practice.map((q) => ({ series: sid, qid: q })), "lesson", `Lesson: ${l.title}`, { series: sid });
  };
  window.scrollTo(0, 0);
}

/* ---------- "Learn this" panel after every answer ---------- */
async function learnPanel(sid, qid, q, r) {
  const [cat, res, gl] = await Promise.all([LocalAPI.catalog(), LocalAPI.resources(), LocalAPI.glossary()]);
  const e = res.q[sid] && res.q[sid][qid]; if (!e) return "";
  const LI = cat.lesson_index;
  const lref = (n) => { const [s, id] = LI[n]; const c = cat.courses[s]; const t = c && c.lessons.find((x) => x[0] === id); return t ? { n, s, id, title: t[1], level: t[2], minutes: t[3], where: c.kind === "case" ? c.company : c.title } : null; };
  const chip = (x) => `<a class="lchip" href="#/lesson/${x.s}/${x.id}">📖 <span><b>${esc(x.title)}</b><small>${esc(x.where)} · L${x.level} · ${x.minutes || 10} min</small></span></a>`;
  const own = (e.p || []).map(lref).filter(Boolean), rel = (e.r || []).map(lref).filter(Boolean);
  let kwHtml = "";
  if (e.k && e.k.length && window.kwLoadLang) {
    const langs = [...new Set(e.k.map((x) => x[0]))]; const lists = {};
    for (const lg of langs) lists[lg] = await kwLoadLang(lg);
    const cur = q.langs ? q.language : null;
    const ks = e.k.filter((x) => !cur || x[0] === cur).filter((x) => lists[x[0]] && lists[x[0]][x[1]]);
    if (ks.length) kwHtml = `<div class="lsec"><h4>Keyword cards</h4><div class="chips">${ks.map(([lg, i]) => `<button class="kwchip" data-kw="${lg}|${i}">${esc(lists[lg][i].term)}${langs.length > 1 && !cur ? ` <small>${esc(LNAME[lg] || lg)}</small>` : ""}</button>`).join("")}</div></div>`;
  }
  const terms = (e.g || []).filter((i) => gl[i]);
  const vids = []; for (const x of [...own, ...rel]) for (const v of res.videos[String(x.n)] || []) if (vids.length < 3 && !vids.find((y) => y.id === v.id)) vids.push(v);
  if (!own.length && !rel.length && !terms.length && !kwHtml && !vids.length) return "";
  const good = r && (r.correct || (r.score != null && r.score >= 0.7));
  const html = `<section class="learn" aria-label="Learn this">
    <div class="row"><h3>📚 Learn this</h3><span class="muted small">${good ? "Lock it in: read around it once more." : "Fill the gap: one of these will make it click."}</span></div>
    ${own.length ? `<div class="lsec"><h4>Lessons that teach this</h4><div class="rel">${own.map(chip).join("")}</div></div>` : ""}
    ${rel.length ? `<div class="lsec"><h4>Related lessons in other courses</h4><div class="rel">${rel.map(chip).join("")}</div></div>` : ""}
    ${terms.length ? `<div class="lsec"><h4>Glossary terms</h4><div class="chips">${terms.map((i) => `<button class="termchip" data-term="${i}" title="${esc(gl[i].full)}">${esc(gl[i].abbr)}</button>`).join("")}</div></div>` : ""}
    ${kwHtml}
    ${vids.length ? `<div class="lsec"><h4>Optional videos</h4><div class="rel">${vids.map((v) => `<a class="lchip" href="${ytUrl(v)}" target="_blank" rel="noopener">▶ <span><b>${esc(v.title || "Video")}</b><small>${esc(v.channel || "")} · ${vlen(v)}</small></span></a>`).join("")}</div></div>` : ""}
  </section>`;
  return html;
}
async function openTerm(gi) {
  const t = (await api("/api/glossary"))[gi]; if (!t) return;
  const m = document.createElement("div"); m.className = "modal"; m.innerHTML = `<div class="mbox" role="dialog" aria-modal="true" style="width:min(720px,96vw)"><div class="row"><span class="kwterm" style="color:var(--accent)">${esc(t.abbr)}</span><span class="tag">${esc(t.category || "")}</span><span class="spacer"></span><button class="btn ghost" data-x>Close (Esc)</button></div>
    ${t.full && t.full !== t.abbr ? `<p class="kwsum"><b>${esc(t.full)}</b></p>` : ""}<p>${esc(t.meaning)}</p>
    ${t.why ? `<div class="callout tip"><div class="ch">🎤 Why it matters</div><p>${esc(t.why)}</p></div>` : ""}
    ${t.example ? `<div class="callout example"><div class="ch">🔎 In a sentence</div><p>${esc(t.example)}</p></div>` : ""}
    ${(t.seen_in || []).length ? `<div class="small muted">Lessons where you meet it</div><ul>${t.seen_in.slice(0, 8).map((x) => `<li><a href="#/lesson/${x.series}/${x.lid}" style="color:var(--info)">${esc(x.where)}: ${esc(x.title)}</a></li>`).join("")}</ul>` : ""}</div>`;
  document.body.appendChild(m); const close = () => { m.remove(); document.removeEventListener("keydown", k); }; const k = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", k); m.onclick = (e) => { if (e.target === m || e.target.closest("[data-x]") || e.target.closest("a")) close(); };
}
async function termView(gi) {
  const g = await api("/api/glossary"); const t = g[gi]; if (!t) throw new Error("Term not found");
  app.innerHTML = `<div class="crumbs"><a href="#/library">Library</a> › <a href="#/glossary">Glossary</a> › ${esc(t.abbr)}</div>
    <h1 class="gabbr">${esc(t.abbr)}</h1>${t.full && t.full !== t.abbr ? `<p class="kwsum"><b>${esc(t.full)}</b></p>` : ""}<p>${esc(t.meaning)}</p>
    ${t.why ? `<div class="callout tip"><div class="ch">🎤 Why it matters</div><p>${esc(t.why)}</p></div>` : ""}${t.example ? `<div class="callout example"><div class="ch">🔎 In a sentence</div><p>${esc(t.example)}</p></div>` : ""}${seenIn(t)}`;
}

/* ---------- hubs ---------- */
async function practiceView() {
  const [rv, cat, P] = await Promise.all([api("/api/review"), LocalAPI.catalog(), progressMap()]);
  const enrolled = Object.keys(LocalAPI.kvGet("enrolled", {})).filter((id) => cat.courses[id]);
  app.innerHTML = `<h1>Practice</h1><p class="sub">Questions are timed like the real thing. Every answer is explained, and a "Learn this" panel links the lessons behind it.</p>
    <div class="grid">
      <a class="card hub" href="#/review"><span class="hi">🔁</span><div class="co">Review queue <span class="pill ${rv.length ? "" : "hidden"}">${rv.length}</span></div><div class="role">Questions whose last attempt scored under 70% come back here until they stick.</div></a>
      <a class="card hub" href="#/mock"><span class="hi">🎤</span><div class="co">Mock interview</div><div class="role">No pause, no hints, one clock. A mixed set from the levels you have unlocked.</div></a>
      <a class="card hub" href="#/glossary/quiz"><span class="hi">🔤</span><div class="co">Glossary quiz</div><div class="role">Quick-fire: what does this abbreviation stand for, and which term matches this meaning?</div></a>
    </div>
    <h2>Practise a level</h2>
    ${enrolled.length ? `<div class="tablewrap"><table class="data"><tr><th>Course</th><th>Highest unlocked</th><th>Mastered</th><th></th></tr>${enrolled.map((id) => { const p = P[id]; const L = topLevel(p); return `<tr><td><a class="link" href="#/course/${id}">${esc(cTitle(cat.courses[id]))}</a></td><td>L${L} ${LV[L]}</td><td>${p.mastered}/${p.count}</td><td><a class="btn" href="#/course/${id}" data-ptab="${id}">Practise</a></td></tr>`; }).join("")}</table></div>`
      : `<p class="muted">Enrol in a course to see its levels here. <a class="link" href="#/domains">Browse the domains</a>.</p>`}`;
  app.querySelectorAll("[data-ptab]").forEach((a) => (a.onclick = () => sessionStorage.setItem("sa-ctab-" + a.dataset.ptab, "practice")));
}
async function libraryView() {
  const cat = await LocalAPI.catalog();
  app.innerHTML = `<h1>Library</h1><p class="sub">Reference material you can open any time: every term, every code keyword, and a place to run code.</p>
    <div class="grid">
      <a class="card hub" href="#/glossary"><span class="hi">📖</span><div class="co">Glossary</div><div class="role">${cat.totals.terms} terms and abbreviations, each with what it means, why it matters, and the lessons where you meet it.</div></a>
      <a class="card hub" href="#/glossary/cards"><span class="hi">🃏</span><div class="co">Flashcards</div><div class="role">Flip through the glossary, weakest first. Mark what you knew.</div></a>
      <a class="card hub" href="#/keywords"><span class="hi">🔑</span><div class="co">Code keywords</div><div class="role">${cat.totals.keywords} keywords, built-ins and methods in Python, Go, JavaScript and SQL, with runnable examples.</div></a>
      <a class="card hub" href="#/playground"><span class="hi">🧪</span><div class="co">Playground</div><div class="role">Run Python, JavaScript and SQL in your browser. Step through Python line by line.</div></a>
      <a class="card hub" href="#/course/school"><span class="hi">🎓</span><div class="co">School</div><div class="role">How to win any interview: the full curriculum, module by module.</div></a>
    </div>`;
}

/* ---------- progress: stats, transcript link, export / import ---------- */
async function progressView() {
  const [st, P, cat, notes] = await Promise.all([api("/api/stats"), progressMap(), LocalAPI.catalog(), api("/api/coach")]);
  const tb = (rows, cols) => `<div class="tablewrap"><table class="data"><tr>${cols.map((c) => `<th>${c[0]}</th>`).join("")}</tr>${rows.map((r) => `<tr>${cols.map((c) => `<td>${c[1](r)}</td>`).join("")}</tr>`).join("")}</table></div>`;
  const barCell = (v) => `<div class="row" style="flex-wrap:nowrap">${bar(v)}<span class="small">${pct(v)}</span></div>`;
  const started = Object.values(P).filter((s) => s.lessons_read || s.attempted);
  app.innerHTML = `<h1>Progress</h1><p class="sub">Where you are strong, where you lose points, and whether you are fast enough. Everything here is stored only in this browser.</p>
    <div class="kpis">
      <div class="kpi"><div class="v">${st.mastered}<small class="muted"> / ${st.total_questions.toLocaleString()}</small></div><div class="l">Mastered</div></div>
      <div class="kpi"><div class="v">${pct(st.avg)}</div><div class="l">Average score</div></div>
      <div class="kpi"><div class="v">${st.attempts || 0}</div><div class="l">Answers</div></div>
      <div class="kpi"><div class="v">${((st.secs || 0) / 3600).toFixed(1)}h</div><div class="l">Time practised</div></div>
      <div class="kpi"><div class="v">${st.lessons_read}<small class="muted"> / ${st.lessons_total}</small></div><div class="l">Lessons studied</div></div>
      <div class="kpi"><div class="v">${st.terms_known}<small class="muted"> / ${st.terms_total}</small></div><div class="l">Terms known</div></div>
      <div class="kpi"><div class="v">${st.streak}🔥</div><div class="l">Day streak</div></div>
    </div>
    <section class="panel backup"><div class="row"><h3>Your data</h3><span class="spacer"></span><a class="btn" href="#/transcript">Transcript</a></div>
      <p class="muted small">${window.Account && Account.on() ? (Account.signedIn() ? `Signed in as <b>${esc(Account.user().email)}</b>: progress is saved to your account and this browser. <button class="linkbtn" data-acct-sync>Sync now</button> · <button class="linkbtn" data-acct-delete>Delete my account</button><br>` : `<button class="linkbtn" data-acct-in>Sign in</button> to save progress to an account and use it on any device.<br>`) : "There is no account. "}${LocalAPI.persistent() ? "Progress is saved in this browser's storage." : "<b>This browser blocked storage, so progress lasts only while this tab is open.</b>"} Export a backup to move to another device, then import it there (imports merge).</p>
      <div class="row"><button class="btn primary" id="exp">⬇ Export progress</button><label class="btn" for="imp">⬆ Import progress</label><input type="file" id="imp" accept="application/json,.json" class="hidden"><span class="spacer"></span><button class="btn ghost" id="wipe">Erase all progress</button></div>
      <div id="impmsg"></div></section>
    ${notes.length ? `<section class="panel notes"><h3>Notes to self</h3><ul>${notes.map((n) => (n.done ? noteItem(n).replace("<li>", '<li class="donenote">') : noteItem(n))).join("")}</ul></section>` : ""}
    <div class="split">
      <div><h2>Weakest topics</h2>${st.topics.length ? tb(st.topics.slice(0, 15), [["Topic", (r) => esc(r.topic)], ["Answers", (r) => r.n], ["Average", (r) => barCell(r.avg)]]) : '<p class="muted">No answers yet.</p>'}</div>
      <div>${st.categories.length ? `<h2>By category</h2>${tb(st.categories, [["Category", (r) => CAT[r.category] || r.category], ["Answers", (r) => r.n], ["Average", (r) => barCell(r.avg)]])}` : ""}
      ${st.by_level.length ? `<h2>By level</h2>${tb(st.by_level, [["Level", (r) => `L${r.level} ${LV[r.level]}`], ["Answers", (r) => r.n], ["Average", (r) => barCell(r.avg)]])}` : ""}
      ${st.by_type.length ? `<h2>By type (pace = time used / time allowed)</h2>${tb(st.by_type, [["Type", (r) => TYPE[r.type]], ["Answers", (r) => r.n], ["Average", (r) => barCell(r.avg)], ["Pace", (r) => `<span style="color:${r.pace > 1 ? "var(--bad)" : "var(--text)"}">${r.pace ? r.pace.toFixed(2) + "×" : "–"}</span>`]])}` : ""}</div>
    </div>
    ${started.length ? `<h2>Courses started</h2>${tb(started, [["Course", (s) => `<a class="link" href="#/course/${s.id}">${esc(cTitle(cat.courses[s.id]))}</a>`], ["Mastered", (s) => `${s.mastered}/${s.count}`], ["Highest unlocked", (s) => "L" + topLevel(s)], ["Last", (s) => ago(s.last)]])}` : ""}
    ${st.daily.length ? `<h2>Daily</h2>${tb(st.daily, [["Day", (r) => r.d], ["Answers", (r) => r.n], ["Average", (r) => barCell(r.avg)], ["Minutes", (r) => Math.round((r.secs || 0) / 60)]])}` : ""}`;
  bindNotes(app);
  $("#exp").onclick = exportProgress;
  $("#imp").onchange = (e) => importProgress(e.target.files[0], $("#impmsg"));
  $("#wipe").onclick = async () => { if (!confirm("Erase all progress in this browser? Export a backup first if you might want it back.")) return; await LocalAPI.resetAll(); route(); };
}
async function exportProgress() {
  const data = await LocalAPI.exportData();
  const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `semantic-academy-progress-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
async function importProgress(file, out) {
  if (!file) return;
  try {
    const r = await LocalAPI.importData(JSON.parse(await file.text()), "merge");
    out.innerHTML = `<div class="result good">Imported: ${r.attempts} new answers, ${r.lessons} lessons in the file. <a class="link" href="#/dashboard">Open your dashboard</a>.</div>`;
  } catch (e) { out.innerHTML = `<div class="result bad">Import failed: ${esc(e.message)}</div>`; }
}

/* ---------- boot (sidebar and drawer live in shell.js) ---------- */
(function boot() {
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDrawer(); });
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-term]"); if (b) openTerm(+b.dataset.term); if (e.target.closest(".side-nav a")) closeDrawer(); });
  window.addEventListener("hashchange", route);
  LocalAPI.ready.then(async () => { await renderShell(); route(); });
})();
