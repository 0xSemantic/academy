/* Semantic Academy app shell: sidebar navigation, breadcrumb and header chips.
   Loaded after app.js and before views.js. The landing page (#/) hides the shell and renders its own nav. */

const ICONS = {
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
  school: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5"/>',
  brief: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
  repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  book: '<path d="M4 4h6a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4z"/><path d="M20 4h-6a3 3 0 0 0-3 3"/><path d="M20 4v14h-7"/>',
  abc: '<path d="M4 19l4-14 4 14M5.5 14h5"/><path d="M15 5v14h3a3 3 0 0 0 0-6h-3m0 0h2.5a2.5 2.5 0 0 0 0-5H15"/>',
  cards: '<rect x="3" y="6" width="14" height="14" rx="2"/><path d="M7 2h12a2 2 0 0 1 2 2v12"/>',
  code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/>',
  play: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M10 9l5 3-5 3z"/>',
  chart: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>',
  scroll: '<path d="M6 3h11a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7"/><path d="M6 3a2 2 0 0 0-2 2v2h4V5a2 2 0 0 0-2-2zM9 8h6M9 12h6M9 16h4"/>',
  award: '<circle cx="12" cy="9" r="6"/><path d="M8.5 14L7 22l5-3 5 3-1.5-8"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  down: '<path d="M12 4v12M7 11l5 5 5-5M4 20h16"/>',
  up: '<path d="M12 20V8M7 13l5-5 5 5M4 4h16"/>',
};
const icon = (k, s = 18) => `<svg class="ic" viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[k] || ""}</svg>`;

/* route -> [breadcrumb label, sidebar key] */
const CRUMB = { dashboard: "Dashboard", domains: "Explore courses", domain: "Courses", course: "Course", series: "Course", lesson: "Lesson", q: "Practice question",
  practice: "Practice", review: "Review queue", mock: "Mock interview", summary: "Session summary", library: "Library", glossary: "Glossary", term: "Glossary",
  keywords: "Code keywords", playground: "Playground", progress: "Progress", stats: "Progress", transcript: "Transcript", exam: "Exam", "claim-domain": "Certificate claim",
  cert: "Certificate", verify: "Verify a certificate", school: "School" };

function sideLink(href, ic, label, key, extra = "") {
  return `<a href="${href}" data-side="${key}">${icon(ic)}<span>${label}</span>${extra}</a>`;
}

async function renderShell() {
  const nav = document.getElementById("side-nav");
  let domains = [];
  try { domains = (await LocalAPI.catalog()).domains || []; } catch (e) { console.warn(e); }
  nav.innerHTML = `
    <div class="sh">Learn</div>
    ${sideLink("#/dashboard", "dashboard", "Dashboard", "dashboard")}
    ${sideLink("#/domains", "compass", "Explore courses", "domains")}
    ${sideLink("#/course/school", "school", "School", "course/school")}
    ${sideLink("#/domain/career", "brief", "Interview case studies", "domain/career")}
    <div class="sh">Domains</div>
    ${domains.map((d) => `<a href="#/domain/${d.id}" data-side="domain/${d.id}" class="dlink2"><i class="dot" style="background:${d.color}"></i><span>${esc(d.title)}</span></a>`).join("")}
    <div class="sh">Practice</div>
    ${sideLink("#/practice", "target", "Practice hub", "practice")}
    ${sideLink("#/review", "repeat", "Review queue", "review", '<b class="pill nav-review hidden"></b>')}
    ${sideLink("#/mock", "mic", "Mock interview", "mock")}
    <div class="sh">Library</div>
    ${sideLink("#/glossary", "abc", "Glossary", "glossary")}
    ${sideLink("#/glossary/cards", "cards", "Flashcards", "glossary/cards")}
    ${sideLink("#/keywords", "code", "Code keywords", "keywords")}
    ${sideLink("#/playground", "play", "Playground", "playground")}
    <div class="sh">You</div>
    ${sideLink("#/progress", "chart", "Progress and notes", "progress")}
    ${sideLink("#/transcript", "scroll", "Transcript", "transcript")}
    ${sideLink("#/verify", "shield", "Verify a certificate", "verify")}`;
  document.getElementById("side-foot").innerHTML = `
    <div id="acct-slot"></div>
    <div class="rankcard" id="rankcard"></div>
    <div class="row" style="gap:6px"><button class="sidebtn" id="d-export">${icon("down", 16)}Export</button><label class="sidebtn" for="d-import">${icon("up", 16)}Import</label></div>`;
  const side = document.getElementById("side"), scrim = document.getElementById("scrim"), menu = document.getElementById("menu");
  menu.onclick = () => { side.classList.add("open"); scrim.classList.remove("hidden"); menu.setAttribute("aria-expanded", "true"); };
  scrim.onclick = closeDrawer;
  document.getElementById("side-close").onclick = closeDrawer;
  document.getElementById("d-export").onclick = () => { closeDrawer(); exportProgress(); };
  document.getElementById("d-import").onchange = (e) => { closeDrawer(); location.hash = "#/progress"; setTimeout(() => importProgress(e.target.files[0], document.getElementById("impmsg") || app), 300); };
}

function closeDrawer() {
  const side = document.getElementById("side");
  if (!side) return;
  side.classList.remove("open");
  document.getElementById("scrim").classList.add("hidden");
  document.getElementById("menu").setAttribute("aria-expanded", "false");
}

/* called by route() after every page render */
async function shellAfterRoute() {
  if (window.Account) { Account.paint(); Account.markDirty(); setTimeout(() => Account.nudge(), 1500); }
  const h = location.hash.slice(1) || "/";
  const parts = h.split("/").filter(Boolean);
  const page = parts[0] || "home";
  // most specific sidebar match wins: "course/school", "domain/career", "glossary/cards", then the first segment
  const keys = [parts.slice(0, 2).join("/"), page];
  let hit = null;
  document.querySelectorAll("[data-side]").forEach((a) => a.classList.remove("on"));
  for (const k of keys) { hit = document.querySelector(`[data-side="${CSS.escape(k)}"]`); if (hit) break; }
  if (!hit && (page === "course" || page === "lesson" || page === "q" || page === "exam") && parts[1]) {
    // highlight the course's domain
    try { const cat = await LocalAPI.catalog(); const d = (cat.domains || []).find((x) => [...x.courses, ...x.case_studies].includes(parts[1])); if (d) hit = document.querySelector(`[data-side="domain/${d.id}"]`); } catch {}
  }
  if (hit) { hit.classList.add("on"); hit.setAttribute("aria-current", "page"); }
  document.querySelectorAll("[data-side]:not(.on)").forEach((a) => a.removeAttribute("aria-current"));
  // breadcrumb: page label, plus the page's own h1 when it has one
  const h1 = app.querySelector("h1");
  const label = CRUMB[page] || "";
  const title = h1 ? h1.textContent.trim() : "";
  document.getElementById("crumb").innerHTML = `<a href="#/dashboard" class="muted">Academy</a>${label ? `<span class="sep">/</span><span${title && title !== label ? ' class="muted"' : ""}>${esc(label)}</span>` : ""}${title && title !== label && title.length < 80 ? `<span class="sep">/</span><span class="cur">${esc(title)}</span>` : ""}`;
  if (page !== "home") refreshChips();
}

async function refreshChips() {
  try {
    const D = await api("/api/dashboard");
    document.getElementById("chips").innerHTML = `
      <span class="chip" title="Day streak (best ${D.best_streak})">🔥 <b>${D.streak}</b></span>
      <span class="chip" title="Experience points">⚡ <b>${D.xp.toLocaleString()}</b> XP</span>
      ${D.review_due ? `<a class="chip warn" href="#/review" title="Questions due for review">🔁 <b>${D.review_due}</b> due</a>` : ""}`;
    const span = D.next_rank ? D.next_rank.xp - D.rank_floor : 1, inn = D.xp - D.rank_floor;
    const rc = document.getElementById("rankcard");
    if (rc) rc.innerHTML = `<div class="row"><span class="rk">🏅 ${esc(D.rank)}</span><span class="spacer"></span><span class="muted small">${D.xp.toLocaleString()} XP</span></div>
      <div class="xpbar"><i style="width:${Math.min(100, (inn / span) * 100)}%"></i></div>
      <div class="muted small">${D.next_rank ? `${(D.next_rank.xp - D.xp).toLocaleString()} XP to ${esc(D.next_rank.title)}` : "Top rank reached"}</div>`;
  } catch (e) { console.warn(e); }
}

/* ---------- light / dark toggle ---------- */
const THEME_ICONS = {
  // shown icon = the mode you will switch TO
  dark: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
  light: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
};
function paintThemeButtons() {
  const cur = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  const next = cur === "dark" ? "light" : "dark";
  document.querySelectorAll("[data-theme-toggle]").forEach((b) => {
    b.innerHTML = THEME_ICONS[next];
    b.setAttribute("aria-label", `Switch to ${next} mode`);
    b.title = `Switch to ${next} mode`;
  });
}
function toggleTheme() {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  try { localStorage.setItem("sa-theme", next); } catch (e) {}
  window.applyTheme(next);
  paintThemeButtons();
  // diagrams pick their colours at render time, so redraw the current page
  if (typeof route === "function") route();
}
document.addEventListener("click", (e) => { if (e.target.closest("[data-theme-toggle]")) toggleTheme(); });
new MutationObserver(() => { if (document.querySelector("[data-theme-toggle]:empty")) paintThemeButtons(); }).observe(document.getElementById("app") || document.body, { childList: true, subtree: false });
document.addEventListener("DOMContentLoaded", paintThemeButtons);
paintThemeButtons();
