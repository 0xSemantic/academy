/* Semantic Academy accounts: optional email sign-in (6-digit code) against the Apps Script backend in backend/Code.gs.
   Off until ACADEMY_CONFIG.authUrl is set. Keys use the "acct-" prefix so they are never included in progress exports. */
(function () {
  const cfg = () => window.ACADEMY_CONFIG || {};
  const on = () => !!cfg().authUrl;
  const TK = "acct-token", UK = "acct-user", NK = "acct-nudged", SK = "acct-synced";
  const get = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  const set = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const E = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  async function call(action, data) {
    const r = await fetch(cfg().authUrl, { method: "POST", body: JSON.stringify(Object.assign({ action }, data || {})) });
    const j = await r.json();
    if (!j.ok && j.error === "signed_out") { signOutLocal(); }
    return j;
  }
  const user = () => get(UK, null);
  const token = () => get(TK, null);
  const signedIn = () => !!(token() && user());
  function signOutLocal() { set(TK, null); set(UK, null); paint(); }

  /* ---------------- sync ---------------- */
  async function stats() {
    const D = await api("/api/dashboard");
    return { lessons: D.totals ? D.totals.lessons : 0, answers: D.totals ? D.totals.attempts : 0, xp: D.xp || 0, enrolled: Object.keys(D.enrolled || {}).length };
  }
  let pushing = null;
  async function push() {
    if (!on() || !signedIn()) return;
    if (pushing) return pushing;
    pushing = (async () => {
      try {
        const data = await LocalAPI.exportData();
        const j = await call("save_progress", { token: token(), data: JSON.stringify(data), stats: await stats() });
        if (j.ok) set(SK, Date.now());
        paint();
        return j;
      } catch (e) { return { ok: false }; } finally { pushing = null; }
    })();
    return pushing;
  }
  async function pull() {
    if (!on() || !signedIn()) return;
    try {
      const j = await call("load_progress", { token: token() });
      if (j.ok && j.data) { await LocalAPI.importData(JSON.parse(j.data), "merge"); }
    } catch (e) {}
  }
  let dirty = false;
  function markDirty() { dirty = true; }
  setInterval(() => { if (dirty && signedIn()) { dirty = false; push(); } }, 4 * 60 * 1000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && dirty && signedIn()) { dirty = false; push(); } });
  window.addEventListener("hashchange", markDirty);

  /* ---------------- modal ---------------- */
  function modal(html) {
    close();
    const m = document.createElement("div");
    m.className = "acct-modal"; m.id = "acct-modal";
    m.innerHTML = `<div class="acct-card" role="dialog" aria-modal="true" aria-labelledby="acct-h"><button class="acct-x" aria-label="Close" data-acct-close>×</button>${html}</div>`;
    m.addEventListener("click", (e) => { if (e.target === m || e.target.closest("[data-acct-close]")) close(); });
    document.body.appendChild(m);
    const f = m.querySelector("input"); if (f) setTimeout(() => f.focus(), 30);
    return m;
  }
  function close() { const m = document.getElementById("acct-modal"); if (m) m.remove(); }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });

  function openSignIn(reason) {
    if (!on()) return;
    const m = modal(`<span class="acct-seal crestseal">${saCrest(true)}</span>
      <h2 id="acct-h">${E(reason || "Save your progress")}</h2>
      <p class="acct-sub">Sign in with your email. We send a 6-digit code, no password needed. Your progress then follows you to any device.</p>
      <form id="acct-f1" novalidate>
        <label for="acct-email">Email</label><input id="acct-email" class="field" type="email" autocomplete="email" required maxlength="120" placeholder="you@example.com">
        <label for="acct-name">Name <span class="muted">(optional)</span></label><input id="acct-name" class="field" autocomplete="name" maxlength="80">
        <label class="check"><input type="checkbox" id="acct-news"> Email me when new courses come out</label>
        <button class="btn grad acct-go" type="submit">Email me a code</button><p class="acct-msg" id="acct-m1"></p>
      </form>
      <p class="acct-fine">We store your email, name and learning progress to run your account. Nothing is sold or shared. You can delete your account any time from Progress.</p>`);
    m.querySelector("#acct-f1").onsubmit = async (ev) => {
      ev.preventDefault();
      const email = m.querySelector("#acct-email").value.trim(), name = m.querySelector("#acct-name").value.trim(), news = m.querySelector("#acct-news").checked;
      const msg = m.querySelector("#acct-m1"), btn = m.querySelector(".acct-go");
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { msg.textContent = "That email address does not look right."; return; }
      btn.disabled = true; msg.textContent = "Sending…";
      try {
        const j = await call("request_code", { email, name, newsletter: news });
        if (!j.ok) { msg.textContent = j.error || "Could not send the code."; btn.disabled = false; return; }
        codeStep(email);
      } catch (e) { msg.textContent = "Network problem. Try again."; btn.disabled = false; }
    };
  }
  function codeStep(email) {
    const m = modal(`<span class="acct-seal crestseal">${saCrest(true)}</span>
      <h2 id="acct-h">Check your email</h2>
      <p class="acct-sub">We sent a 6-digit code to <b>${E(email)}</b>. It expires in 15 minutes. Check spam if it is not there in a minute.</p>
      <form id="acct-f2" novalidate>
        <label for="acct-code">Code</label><input id="acct-code" class="field acct-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required>
        <button class="btn grad acct-go" type="submit">Sign in</button><p class="acct-msg" id="acct-m2"></p>
      </form>
      <p class="acct-fine"><button class="linkbtn" id="acct-back">Use a different email</button></p>`);
    m.querySelector("#acct-back").onclick = () => openSignIn();
    m.querySelector("#acct-f2").onsubmit = async (ev) => {
      ev.preventDefault();
      const code = m.querySelector("#acct-code").value.replace(/\D/g, ""), msg = m.querySelector("#acct-m2"), btn = m.querySelector(".acct-go");
      if (code.length !== 6) { msg.textContent = "Enter all 6 digits."; return; }
      btn.disabled = true; msg.textContent = "Checking…";
      try {
        const j = await call("verify_code", { email, code });
        if (!j.ok) { msg.textContent = j.error || "That did not work."; btn.disabled = false; return; }
        set(TK, j.token); set(UK, j.user);
        msg.textContent = "Signed in. Syncing your progress…";
        await pull(); await push();
        close(); paint();
        if (typeof route === "function") route();
        toast(`Signed in as ${j.user.email}. Progress is saved to your account.`);
      } catch (e) { msg.textContent = "Network problem. Try again."; btn.disabled = false; }
    };
  }
  function toast(t) { const d = document.createElement("div"); d.className = "toast"; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 4200); }

  async function signOut() { await push(); signOutLocal(); toast("Signed out. Your progress stays on this device too."); }
  async function deleteAccount() {
    if (!signedIn()) return;
    if (!confirm("Delete your account and the progress saved online? Progress on this device stays.")) return;
    const j = await call("delete_me", { token: token() });
    if (j.ok) { signOutLocal(); toast("Your account was deleted."); if (typeof route === "function") route(); }
    else toast(j.error || "Could not delete the account.");
  }

  /* ---------------- UI ---------------- */
  function paint() {
    const slot = document.getElementById("acct-slot");
    const top = document.getElementById("acct-top");
    if (!on()) { if (slot) slot.innerHTML = ""; if (top) top.innerHTML = ""; return; }
    const u = user();
    if (slot) slot.innerHTML = signedIn()
      ? `<div class="acct-me"><span class="acct-av">${E((u.name || u.email || "?").trim()[0].toUpperCase())}</span><div class="acct-who"><b>${E(u.name || u.email.split("@")[0])}</b><small>${E(u.email)}</small></div><button class="sidebtn acct-out" data-acct-out title="Sign out">Sign out</button></div><small class="acct-sync">${get(SK, 0) ? "Synced " + ago_(get(SK, 0)) : "Not synced yet"}</small>`
      : `<button class="btn grad acct-cta" data-acct-in>Sign in to save progress</button>`;
    if (top) top.innerHTML = signedIn() ? "" : `<button class="btn glass acct-topbtn" data-acct-in>Sign in</button>`;
  }
  const ago_ = (t) => { const s = (Date.now() - t) / 1000; return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`; };

  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-acct-in]")) { e.preventDefault(); openSignIn(); }
    else if (e.target.closest("[data-acct-out]")) { e.preventDefault(); signOut(); }
    else if (e.target.closest("[data-acct-delete]")) { e.preventDefault(); deleteAccount(); }
    else if (e.target.closest("[data-acct-sync]")) { e.preventDefault(); push().then((j) => toast(j && j.ok ? "Progress synced." : "Sync failed. Try again later.")); }
  });

  /* nudge: ask once at each milestone of activity, never more than once per milestone */
  const MILESTONES = [3, 12, 40];
  function nudge() {
    if (!on() || signedIn()) return;
    const S = LocalAPI.state, n = (S.lessons ? S.lessons.length : 0) + Math.floor((S.attempts ? S.attempts.length : 0) / 3);
    const done = get(NK, 0), next = MILESTONES.find((x) => x > done);
    if (next && n >= next) { set(NK, next); setTimeout(() => openSignIn(next === 3 ? "Nice start. Keep this progress safe." : "You have built real progress. Save it to your account."), 600); }
  }

  window.Account = { on, signedIn, user, openSignIn, push, pull, paint, nudge, markDirty, deleteAccount };
  // first load in a session: refresh profile and merge cloud progress
  if (typeof LocalAPI !== "undefined") LocalAPI.ready.then(async () => {
    paint();
    if (on() && signedIn() && !sessionStorage.getItem("acct-pulled")) {
      sessionStorage.setItem("acct-pulled", "1");
      const j = await call("me", { token: token() }).catch(() => null);
      if (j && j.ok) { set(UK, j.user); await pull(); paint(); if (typeof route === "function") route(); }
    }
  });
})();
