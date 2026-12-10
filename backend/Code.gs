/**
 * Semantic Academy backend: Google Apps Script bound to a Google Sheet.
 *
 * What it does
 *   - Email sign-in with a 6-digit code (no passwords). Codes are sent from the Google account that deploys this.
 *   - A "Users" tab in this spreadsheet: one row per learner (email, name, dates, progress stats, newsletter opt-in).
 *   - Progress sync: each learner's progress is a JSON file in a Drive folder owned by this account.
 *   - setup() creates the certificate claim Google Form, links its responses to this spreadsheet, and prints the
 *     values the website needs (static/config.js) and the URL for the GitHub secret RESPONSES_CSV_URL.
 *   - GET ?action=responses&key=... returns the Form responses as CSV for the certificate workflow (secret key).
 *
 * Setup: see backend/SETUP.md. Never paste the script properties (SECRET, RESPONSES_KEY) anywhere public.
 */

const SITE = "https://0xsemantic.github.io/academy/";
// The existing certificate Form (owned by the account that runs this script). Empty = create a new Form.
const EXISTING_FORM_ID = "1732oOMwsMm8cZeIj77Xi4jqjF1fmJswAnyj4a_68waI";
const USERS = "Users";
const USER_HEADERS = ["id", "email", "name", "created", "last_seen", "sign_ins", "lessons_studied", "questions_answered", "xp", "courses_enrolled", "newsletter"];
const CODE_TTL_S = 15 * 60;          // a sign-in code lives 15 minutes
const TOKEN_TTL_MS = 90 * 864e5;     // a session lasts 90 days
const MAX_CODES_PER_HOUR = 5;        // per email address
const MAX_TRIES = 5;                 // wrong code attempts before a new code is needed
const MAX_PROGRESS_BYTES = 5 * 1024 * 1024;

/* ------------------------------------------------------------------ setup (run once from the editor) */
function setup() {
  const P = PropertiesService.getScriptProperties();
  if (!P.getProperty("SECRET")) P.setProperty("SECRET", Utilities.getUuid() + Utilities.getUuid());
  if (!P.getProperty("RESPONSES_KEY")) P.setProperty("RESPONSES_KEY", Utilities.getUuid().replace(/-/g, ""));
  usersSheet_();
  if (!P.getProperty("FOLDER_ID")) P.setProperty("FOLDER_ID", DriveApp.createFolder("Semantic Academy progress").getId());

  let form;
  if (!P.getProperty("FORM_ID") && EXISTING_FORM_ID) {
    form = FormApp.openById(EXISTING_FORM_ID); // fails clearly if this account cannot edit the Form
    const titles = form.getItems().map((it) => it.getTitle().trim().toLowerCase());
    ["name", "email", "optin", "course", "payload"].forEach((t) => { if (titles.indexOf(t) < 0) throw new Error("The Form is missing the question titled '" + t + "'."); });
    P.setProperty("FORM_ID", form.getId());
  }
  if (P.getProperty("FORM_ID")) form = form || FormApp.openById(P.getProperty("FORM_ID"));
  else {
    form = FormApp.create("Semantic Academy certificate claims");
    form.setDescription("Submitted automatically by the Semantic Academy website when a learner claims a certificate.");
    form.setCollectEmail(false);
    form.setAcceptingResponses(true);
    // Titles must stay exactly these: the certificate workflow reads the CSV columns by name.
    form.addTextItem().setTitle("name");
    form.addTextItem().setTitle("email");
    form.addTextItem().setTitle("optin");
    form.addTextItem().setTitle("course");
    form.addParagraphTextItem().setTitle("payload");
    form.setDestination(FormApp.DestinationType.SPREADSHEET, SpreadsheetApp.getActiveSpreadsheet().getId());
    P.setProperty("FORM_ID", form.getId());
  }
  // make sure it accepts responses and sends them to THIS spreadsheet
  form.setAcceptingResponses(true);
  if (form.getDestinationId() !== SpreadsheetApp.getActiveSpreadsheet().getId()) {
    try { form.removeDestination(); } catch (e) {}
    form.setDestination(FormApp.DestinationType.SPREADSHEET, SpreadsheetApp.getActiveSpreadsheet().getId());
  }
  // entry ids come from a prefilled link
  const resp = form.createResponse();
  form.getItems().forEach((it) => {
    const r = it.getType() === FormApp.ItemType.PARAGRAPH_TEXT ? it.asParagraphTextItem().createResponse("x") : it.asTextItem().createResponse("x");
    resp.withItemResponse(r);
  });
  const ids = (resp.toPrefilledUrl().match(/entry\.\d+/g) || []);
  const names = form.getItems().map((it) => it.getTitle().trim().toLowerCase());
  const entries = {}; names.forEach((n, i) => (entries[n] = ids[i]));
  const formAction = form.getPublishedUrl().replace(/\/viewform.*$/, "/formResponse");
  const out = {
    formEditUrl: form.getEditUrl(),
    ownerAccount: Session.getEffectiveUser().getEmail(),
    spreadsheet: SpreadsheetApp.getActiveSpreadsheet().getUrl(),
    configJs: { formAction: formAction, entries: entries, authUrl: "<paste the Web app URL after Deploy>" },
    responsesCsvUrl: "<Web app URL>?action=responses&key=" + P.getProperty("RESPONSES_KEY"),
  };
  Logger.log(JSON.stringify(out, null, 2));
  return out;
}

/* ------------------------------------------------------------------ HTTP */
function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.action === "responses") {
    const key = PropertiesService.getScriptProperties().getProperty("RESPONSES_KEY");
    if (!key || p.key !== key) return text_("forbidden", ContentService.MimeType.TEXT);
    return text_(responsesCsv_(), ContentService.MimeType.CSV);
  }
  return json_({ ok: true, service: "semantic-academy", time: new Date().toISOString() });
}

function doPost(e) {
  let body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || "{}"); } catch (err) { return json_({ ok: false, error: "bad_json" }); }
  try {
    switch (body.action) {
      case "request_code": return json_(requestCode_(body));
      case "verify_code": return json_(verifyCode_(body));
      case "me": return json_(me_(body));
      case "save_progress": return json_(saveProgress_(body));
      case "load_progress": return json_(loadProgress_(body));
      case "update_profile": return json_(updateProfile_(body));
      case "delete_me": return json_(deleteMe_(body));
      default: return json_({ ok: false, error: "unknown_action" });
    }
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err).slice(0, 200) });
  }
}

/* ------------------------------------------------------------------ actions */
function requestCode_(b) {
  const email = cleanEmail_(b.email);
  if (!email) return { ok: false, error: "That email address does not look right." };
  const cache = CacheService.getScriptCache();
  const rlKey = "rl:" + email, n = +(cache.get(rlKey) || 0);
  if (n >= MAX_CODES_PER_HOUR) return { ok: false, error: "Too many codes requested. Try again in an hour." };
  if (MailApp.getRemainingDailyQuota() < 1) return { ok: false, error: "Sign-in emails are paused for today. Please try again tomorrow." };
  const code = String(Math.floor(100000 + Math.random() * 900000));
  cache.put("code:" + email, JSON.stringify({ h: hash_(email + ":" + code), t: 0, name: String(b.name || "").slice(0, 80), news: !!b.newsletter }), CODE_TTL_S);
  cache.put(rlKey, String(n + 1), 3600);
  MailApp.sendEmail({
    to: email,
    name: "Semantic Academy",
    subject: "Your Semantic Academy sign-in code: " + code,
    htmlBody: '<div style="font-family:Arial,sans-serif;max-width:480px">' +
      "<p>Your sign-in code is</p><p style=\"font-size:30px;font-weight:700;letter-spacing:6px;margin:8px 0\">" + code + "</p>" +
      "<p>It expires in 15 minutes. If you did not ask for it, ignore this email.</p>" +
      '<p style="color:#777">Semantic Academy · <a href="' + SITE + '">' + SITE + "</a></p></div>",
  });
  return { ok: true };
}

function verifyCode_(b) {
  const email = cleanEmail_(b.email), code = String(b.code || "").replace(/\D/g, "");
  if (!email || code.length !== 6) return { ok: false, error: "Enter the 6-digit code from the email." };
  const cache = CacheService.getScriptCache(), key = "code:" + email;
  const raw = cache.get(key);
  if (!raw) return { ok: false, error: "That code has expired. Ask for a new one." };
  const rec = JSON.parse(raw);
  if (rec.t >= MAX_TRIES) { cache.remove(key); return { ok: false, error: "Too many wrong tries. Ask for a new code." }; }
  if (rec.h !== hash_(email + ":" + code)) { rec.t++; cache.put(key, JSON.stringify(rec), CODE_TTL_S); return { ok: false, error: "That code is not right." }; }
  cache.remove(key);
  const user = withLock_(() => {
    const now = new Date().toISOString();
    let u = findUser_(email);
    if (!u) {
      const id = Utilities.getUuid().slice(0, 12);
      usersSheet_().appendRow([id, email, rec.name || "", now, now, 1, 0, 0, 0, 0, rec.news ? "yes" : "no"]);
      u = findUser_(email);
    } else {
      setCells_(u.row, { last_seen: now, sign_ins: (+u.sign_ins || 0) + 1, name: rec.name || u.name, newsletter: rec.news ? "yes" : u.newsletter });
      u = findUser_(email);
    }
    return u;
  });
  return { ok: true, token: makeToken_(user.id, email), user: publicUser_(user) };
}

function me_(b) { const u = auth_(b); return { ok: true, user: publicUser_(u) }; }

function updateProfile_(b) {
  const u = auth_(b);
  withLock_(() => setCells_(u.row, { name: String(b.name || u.name).slice(0, 80), newsletter: b.newsletter == null ? u.newsletter : b.newsletter ? "yes" : "no" }));
  return { ok: true, user: publicUser_(findUser_(u.email)) };
}

function saveProgress_(b) {
  const u = auth_(b);
  const data = typeof b.data === "string" ? b.data : JSON.stringify(b.data || {});
  if (data.length > MAX_PROGRESS_BYTES) return { ok: false, error: "Progress file is too large to sync." };
  const folder = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty("FOLDER_ID"));
  const name = u.id + ".json", it = folder.getFilesByName(name);
  if (it.hasNext()) it.next().setContent(data); else folder.createFile(name, data, "application/json");
  const s = b.stats || {};
  withLock_(() => setCells_(u.row, { last_seen: new Date().toISOString(), lessons_studied: +s.lessons || 0, questions_answered: +s.answers || 0, xp: +s.xp || 0, courses_enrolled: +s.enrolled || 0 }));
  return { ok: true, saved: new Date().toISOString() };
}

function loadProgress_(b) {
  const u = auth_(b);
  const folder = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty("FOLDER_ID"));
  const it = folder.getFilesByName(u.id + ".json");
  return { ok: true, data: it.hasNext() ? it.next().getBlob().getDataAsString() : null };
}

function deleteMe_(b) {
  const u = auth_(b);
  const folder = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty("FOLDER_ID"));
  const it = folder.getFilesByName(u.id + ".json"); while (it.hasNext()) it.next().setTrashed(true);
  withLock_(() => usersSheet_().deleteRow(u.row));
  return { ok: true };
}

/* ------------------------------------------------------------------ helpers */
function usersSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(USERS);
  if (!sh) { sh = ss.insertSheet(USERS, 0); sh.appendRow(USER_HEADERS); sh.setFrozenRows(1); sh.getRange(1, 1, 1, USER_HEADERS.length).setFontWeight("bold"); }
  return sh;
}
function findUser_(email) {
  const sh = usersSheet_(), vals = sh.getDataRange().getValues(), H = vals[0];
  const ei = H.indexOf("email");
  for (let r = 1; r < vals.length; r++) if (String(vals[r][ei]).toLowerCase() === email) {
    const o = { row: r + 1 }; H.forEach((h, i) => (o[h] = vals[r][i])); return o;
  }
  return null;
}
function setCells_(row, obj) {
  const sh = usersSheet_(), H = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  Object.keys(obj).forEach((k) => { const c = H.indexOf(k); if (c >= 0) sh.getRange(row, c + 1).setValue(obj[k]); });
}
function publicUser_(u) { return { id: u.id, email: u.email, name: u.name, created: u.created, newsletter: u.newsletter === "yes" }; }
function cleanEmail_(s) { s = String(s || "").trim().toLowerCase(); return /^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,24}$/.test(s) ? s : ""; }
function secret_() { return PropertiesService.getScriptProperties().getProperty("SECRET"); }
function hash_(s) { return b64_(Utilities.computeHmacSha256Signature(s, secret_())); }
function b64_(bytes) { return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, ""); }
function makeToken_(uid, email) {
  const body = b64_(Utilities.newBlob(JSON.stringify({ uid: uid, email: email, exp: Date.now() + TOKEN_TTL_MS })).getBytes());
  return body + "." + hash_(body);
}
function auth_(b) {
  const t = String(b.token || ""), i = t.lastIndexOf(".");
  if (i < 1 || hash_(t.slice(0, i)) !== t.slice(i + 1)) throw new Error("signed_out");
  const p = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(t.slice(0, i))).getDataAsString());
  if (!p.exp || p.exp < Date.now()) throw new Error("signed_out");
  const u = findUser_(p.email);
  if (!u || u.id !== p.uid) throw new Error("signed_out");
  return u;
}
function withLock_(fn) { const l = LockService.getScriptLock(); l.waitLock(20000); try { return fn(); } finally { l.releaseLock(); } }
function responsesCsv_() {
  const P = PropertiesService.getScriptProperties(), ss = SpreadsheetApp.getActiveSpreadsheet();
  const formId = P.getProperty("FORM_ID");
  let sh = null;
  ss.getSheets().forEach((s) => { const u = s.getFormUrl && s.getFormUrl(); if (u && formId && u.indexOf(formId) >= 0) sh = s; });
  if (!sh) ss.getSheets().forEach((s) => { if (!sh && s.getFormUrl && s.getFormUrl()) sh = s; });
  if (!sh) return "";
  return sh.getDataRange().getDisplayValues().map((row) => row.map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(",")).join("\n");
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function text_(s, mime) { return ContentService.createTextOutput(s).setMimeType(mime); }
