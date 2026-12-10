/* Semantic Academy: the old /api/* server, re-implemented in the browser over IndexedDB.
   Content comes from static JSON in data/ (built by build.py). Progress lives only in this browser.
   window.LocalAPI.call(path, body) answers the same endpoints the original local server did, with the same shapes. */
(function () {
  const MASTERED = 0.7;
  const DATA = "data/";
  const DBNAME = "semantic-academy";
  const STORES = { attempts: "id", notes: "id", lessons: "k", glossary: "term", sessions: "id", kv: "k" };
  const S = { attempts: [], notes: [], lessons: [], glossary: [], sessions: [], kv: {} };
  let idb = null;

  /* ---------------- IndexedDB ---------------- */
  function openDB() {
    return new Promise((res) => {
      let req;
      try { req = indexedDB.open(DBNAME, 1); } catch (e) { return res(null); }
      req.onupgradeneeded = () => {
        const d = req.result;
        for (const [n, key] of Object.entries(STORES)) if (!d.objectStoreNames.contains(n)) d.createObjectStore(n, { keyPath: key, autoIncrement: n === "attempts" || n === "notes" });
      };
      req.onsuccess = () => res(req.result);
      req.onerror = () => res(null);
      req.onblocked = () => res(null);
    });
  }
  const tx = (store, mode, fn) => new Promise((res, rej) => {
    if (!idb) return res(null);
    const t = idb.transaction(store, mode); const st = t.objectStore(store); let out;
    const r = fn(st); if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
  const getAll = (store) => tx(store, "readonly", (st) => st.getAll());
  let memId = { attempts: 0, notes: 0 };
  async function put(store, obj) {
    if (!idb && (store === "attempts" || store === "notes") && obj.id == null) obj.id = ++memId[store];
    const id = await tx(store, "readwrite", (st) => st.put(obj));
    if (id != null && obj.id == null && STORES[store] === "id") obj.id = id;
    return obj;
  }
  const del = (store, key) => tx(store, "readwrite", (st) => st.delete(key));
  const clear = (store) => tx(store, "readwrite", (st) => st.clear());

  const ready = (async () => {
    idb = await openDB();
    if (!idb) { console.info("IndexedDB unavailable: progress is kept for this tab only."); return; }
    for (const n of Object.keys(STORES)) {
      const rows = (await getAll(n)) || [];
      if (n === "kv") rows.forEach((r) => (S.kv[r.k] = r.v)); else S[n] = rows;
    }
    S.attempts.sort((a, b) => a.ts - b.ts);
  })();

  /* ---------------- content (lazy, cached) ---------------- */
  const cache = new Map();
  const getJSON = (path) => {
    if (!cache.has(path)) cache.set(path, fetch(DATA + path).then((r) => { if (!r.ok) throw new Error(`Could not load ${path} (${r.status})`); return r.json(); }).catch((e) => { cache.delete(path); throw e; }));
    return cache.get(path);
  };
  const seriesLRU = [];
  async function bank(id) {
    const cat = await catalog();
    if (!cat.courses[id]) throw new Error("Course not found");
    const p = `series/${id}.json`;
    const i = seriesLRU.indexOf(p); if (i >= 0) seriesLRU.splice(i, 1); seriesLRU.push(p);
    while (seriesLRU.length > 6) cache.delete(seriesLRU.shift()); // keep memory bounded: 22 MB of content in total
    return getJSON(p);
  }
  const catalog = () => getJSON("catalog.json");
  const glossaryData = () => getJSON("glossary.json");
  const resources = () => getJSON("resources.json");
  async function findQ(series, qid) { const b = await bank(series); const q = b.questions.find((x) => x.id === qid); if (!q) throw new Error("Question not found"); return [b, q]; }
  function variant(q, lang) {
    if (!q.langs) return q;
    lang = q.langs[lang] ? lang : Object.keys(q.langs)[0];
    const v = Object.assign({}, q, { language: lang }); delete v.langs;
    for (const k of ["starter", "solution", "tests", "harness"]) delete v[k];
    return Object.assign(v, q.langs[lang]);
  }
  /* what the learner sees before answering: same as the original public_q (answers are in the data anyway; this keeps the UI honest) */
  const HIDDEN = new Set(["answer", "solution", "explanation", "guide", "pitfall", "model_answer", "harness", "expected", "rubric", "keywords", "option_notes", "alternatives"]);
  function publicQ(q) {
    const p = {}; for (const [k, v] of Object.entries(q)) if (!HIDDEN.has(k)) p[k] = v;
    p.level = +p.level; p.time_limit = +p.time_limit || 120;
    if (q.langs) {
      p.langs = {};
      for (const [lg, v] of Object.entries(q.langs)) { const pv = { starter: v.starter || "" }; if (v.tests && v.tests.length) { pv.tests = v.tests.slice(0, 2); pv.hidden_tests = Math.max(0, v.tests.length - 2); } p.langs[lg] = pv; }
      return p;
    }
    if (q.type === "code" && (q.language || "python") !== "go" && q.tests) { p.tests = q.tests.slice(0, 2); p.hidden_tests = Math.max(0, q.tests.length - 2); }
    if (q.type === "code" && q.language === "go") delete p.tests;
    if (q.type === "open") p.rubric_count = (q.rubric || []).length;
    if (q.type === "multi") p.pick = (q.answer || []).length;
    return p;
  }

  /* ---------------- progress helpers ---------------- */
  const now = () => Date.now() / 1000;
  const scored = () => S.attempts.filter((a) => a.score != null);
  function bestScores(series) {
    const m = new Map();
    for (const a of S.attempts) {
      if (a.score == null || (series && a.series !== series)) continue;
      const k = a.series + "|" + a.qid; const b = m.get(k);
      if (!b) m.set(k, { series: a.series, qid: a.qid, s: a.score, n: 1, last: a.ts, level: a.level });
      else { b.s = Math.max(b.s, a.score); b.n++; b.last = Math.max(b.last, a.ts); }
    }
    return m;
  }
  function levelState(course, best) {
    const levels = {};
    for (let L = 1; L <= 5; L++) {
      const tried = [...best.values()].filter((b) => b.series === course.id && +b.level === L).map((b) => b.s);
      levels[L] = { total: course.levels[L] || 0, attempted: tried.length, mastered: tried.filter((s) => s >= MASTERED).length, avg: tried.length ? Math.round((tried.reduce((a, b) => a + b, 0) / tried.length) * 1000) / 1000 : null };
    }
    const unlocked = { 1: true };
    for (let L = 2; L <= 5; L++) { const p = levels[L - 1]; unlocked[L] = unlocked[L - 1] && p.total > 0 && p.attempted >= Math.max(1, Math.floor(p.total * 0.75)) && (p.avg || 0) >= 0.6; }
    for (const L in levels) levels[L].unlocked = unlocked[L];
    return levels;
  }
  const lessonsDone = (series) => S.lessons.filter((l) => !series || l.series === series);
  const doneSet = (series) => new Set(lessonsDone(series).map((l) => l.lid));
  const dayKey = (ts) => { const d = new Date(ts * 1000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const KIND_ORDER = { school: -4, course: -3, core: -1, case: 0 };

  function courseSummary(c, best) {
    const lv = levelState(c, best); const read = doneSet(c.id);
    const last = S.attempts.filter((a) => a.series === c.id).reduce((m, a) => Math.max(m, a.ts), 0) || null;
    return { id: c.id, title: c.title, company: c.company, role: c.role, status: c.kind, kind: c.kind, description: c.description, domain: c.domain,
      count: c.count, levels: lv, last, mastered: Object.values(lv).reduce((a, v) => a + v.mastered, 0), attempted: Object.values(lv).reduce((a, v) => a + v.attempted, 0),
      lessons: c.lessons.length, lessons_read: c.lessons.filter((l) => read.has(l[0])).length };
  }

  /* ---------------- endpoints ---------------- */
  async function seriesList() {
    const cat = await catalog(); const best = bestScores();
    return Object.values(cat.courses).map((c) => courseSummary(c, best)).sort((a, b) => (KIND_ORDER[a.kind] ?? 3) - (KIND_ORDER[b.kind] ?? 3) || a.id.localeCompare(b.id));
  }
  async function seriesDetail(id) {
    const [cat, b] = await Promise.all([catalog(), bank(id)]); const c = cat.courses[id];
    const best = bestScores(id); const read = doneSet(id);
    const meta = {}; for (const [k, v] of Object.entries(b)) if (k !== "questions" && k !== "lessons") meta[k] = v;
    meta.status = c.kind; meta.course = c;
    meta.lessons = b.lessons.map((l) => ({ id: l.id, level: +l.level, title: l.title, category: l.category, minutes: l.minutes, module: l.module, practice: l.practice, done: read.has(l.id), terms: (l.key_terms || []).length, videos: (l.videos || []).length }));
    meta.questions = b.questions.map((q) => { const p = publicQ(q); const bs = best.get(id + "|" + q.id); p.best = bs ? bs.s : null; p.attempts = bs ? bs.n : 0; return p; });
    meta.levels = levelState(c, best);
    return meta;
  }
  async function lessonDetail(sid, lid) {
    const [cat, b, g] = await Promise.all([catalog(), bank(sid), glossaryData()]);
    const i = b.lessons.findIndex((x) => x.id === lid); if (i < 0) throw new Error("Lesson not found");
    const l = b.lessons[i]; const LI = cat.lesson_index;
    const ref = (n) => { const [s, id] = LI[n]; const c = cat.courses[s]; const t = c && c.lessons.find((x) => x[0] === id); return { series: s, lid: id, title: t ? t[1] : id, where: c ? (c.kind === "case" ? c.company : c.title) : s, level: t ? t[2] : 1, minutes: t ? t[3] : 0, kind: c && c.kind }; };
    const terms = (l.terms || []).map((n) => Object.assign({}, g[n], { gi: n, seen_in: (g[n].seen_in || []).filter((x) => x !== l.gi).slice(0, 6).map(ref) }));
    return Object.assign({}, l, { level: +l.level, series: sid, series_title: b.title, company: cat.courses[sid].title, course: cat.courses[sid], done: doneSet(sid).has(lid), terms,
      related: (l.related || []).map(ref), prev: i > 0 ? b.lessons[i - 1].id : null, next: i + 1 < b.lessons.length ? b.lessons[i + 1].id : null,
      prev_title: i > 0 ? b.lessons[i - 1].title : null, next_title: i + 1 < b.lessons.length ? b.lessons[i + 1].title : null, index: i, total: b.lessons.length });
  }
  async function glossaryList() {
    const [cat, g] = await Promise.all([catalog(), glossaryData()]); const prog = new Map(S.glossary.map((r) => [r.term, r]));
    const LI = cat.lesson_index;
    return g.map((e, i) => Object.assign({}, e, { gi: i, progress: prog.get(e.abbr + "|" + e.full) || null, seen_in: (e.seen_in || []).map((n) => { const [s, id] = LI[n]; const c = cat.courses[s]; const t = c && c.lessons.find((x) => x[0] === id); return { series: s, lid: id, title: t ? t[1] : id, where: c ? (c.kind === "case" ? c.company : c.title) : s }; }) }));
  }

  function grade(q, response, hinted, timedOut, run) {
    const t = q.type; const res = { type: t }; let raw;
    if (t === "mcq") { raw = +response === +q.answer ? 1 : 0; res.correct = raw === 1; res.answer = +q.answer; }
    else if (t === "multi") {
      const picked = new Set(response || []), ans = new Set(q.answer);
      raw = Math.max(0, ([...picked].filter((x) => ans.has(x)).length - [...picked].filter((x) => !ans.has(x)).length) / ans.size);
      res.correct = picked.size === ans.size && [...picked].every((x) => ans.has(x)); res.answer = q.answer;
    } else if (t === "code" || t === "sql") {
      raw = run.total ? run.passed / run.total : 0; Object.assign(res, { run, correct: raw === 1, solution: q.solution });
      if (run.unavailable) { raw = null; res.ungraded = true; }
    } else {
      const text = String(response || "").toLowerCase(); const kws = q.keywords || [];
      Object.assign(res, { rubric: q.rubric, model_answer: q.model_answer, keywords: kws, keywords_hit: kws.filter((k) => text.includes(String(k).toLowerCase())), words: (text.match(/\w+/g) || []).length, needs_self_score: true });
      raw = null;
    }
    let score = raw;
    if (score != null) { if (hinted) score = Math.min(score, 0.5); if (timedOut) score = Math.round(score * 0.8 * 1000) / 1000; }
    Object.assign(res, { option_notes: q.option_notes, alternatives: q.alternatives, raw_score: raw, score, explanation: q.explanation, guide: q.guide, pitfall: q.pitfall, hint_penalty: !!hinted, overtime_penalty: !!timedOut });
    return res;
  }
  async function runQ(q, code, lang) {
    if (!window.Runners) return { passed: 0, total: 0, results: [], error: "The code runners did not load. Check your connection and reload the page.", unavailable: true };
    try { return await window.Runners.runQuestion(q, code, lang); }
    catch (e) { return { passed: 0, total: 0, results: [], error: String(e && e.message || e) }; }
  }
  async function submit(d) {
    const [b, q0] = await findQ(d.series, d.qid);
    const timedOut = (d.time_spent || 0) > (+q0.time_limit || 120);
    const q = q0.langs ? variant(q0, d.language) : q0;
    let run = null;
    if (q.type === "code" || q.type === "sql") run = await runQ(q0, d.response || "", d.language);
    const res = grade(q, d.response, d.hinted, timedOut, run);
    if (q0.langs) { res.language = q.language; res.solutions_by_lang = Object.fromEntries(Object.entries(q0.langs).map(([lg, v]) => [lg, v.solution || ""])); }
    const a = { ts: now(), series: b.id, qid: q.id, level: +q.level, type: q.type, topic: q.topic, category: q.category || null, response: d.response, score: res.score, raw_score: res.raw_score,
      passed: run ? run.passed : null, total: run ? run.total : null, time_spent: d.time_spent, time_limit: +q.time_limit || 120, timed_out: timedOut ? 1 : 0, hinted: d.hinted ? 1 : 0, session: d.session || null, mode: d.mode || "practice", language: res.language || q.language || null };
    if (res.ungraded) a.ungraded = 1;
    await put("attempts", a); S.attempts.push(a);
    res.attempt_id = a.id;
    return res;
  }
  async function selfscore(d) {
    const a = S.attempts.find((x) => x.id === d.attempt_id); if (!a) throw new Error("Attempt not found");
    const [, q] = await findQ(a.series, a.qid);
    const ticks = [...new Set((d.ticks || []).map(Number))];
    const raw = ticks.length / (q.rubric || [1]).length; let score = raw;
    if (a.hinted) score = Math.min(score, 0.5); if (a.timed_out) score = Math.round(score * 0.8 * 1000) / 1000;
    Object.assign(a, { raw_score: raw, score, self_ticks: ticks }); await put("attempts", a);
    return { score, raw_score: raw };
  }

  function streakInfo(days) {
    const today = new Date(); let dd = today, streak = 0;
    if (!days.has(isoDay(dd))) dd = addDays(dd, -1);
    while (days.has(isoDay(dd))) { streak++; dd = addDays(dd, -1); }
    let best = 0, cur = 0, prev = null;
    for (const d of [...days].sort()) { const dt = new Date(d + "T00:00"); cur = prev && Math.round((dt - prev) / 86400000) === 1 ? cur + 1 : 1; best = Math.max(best, cur); prev = dt; }
    return { streak, best };
  }
  async function stats(series) {
    const cat = await catalog();
    const att = scored().filter((a) => !series || a.series === series);
    const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
    const group = (key, extra) => { const m = new Map(); for (const a of att) { const k = a[key]; if (k == null) continue; if (!m.has(k)) m.set(k, []); m.get(k).push(a); } return [...m.entries()].map(([k, xs]) => Object.assign({ [key]: k, n: xs.length, avg: avg(xs.map((x) => x.score)) }, extra ? extra(xs) : {})); };
    const best = bestScores(series);
    const days = new Set(S.attempts.map((a) => dayKey(a.ts)));
    const dm = new Map(); for (const a of S.attempts.filter((a) => a.score != null)) { const k = dayKey(a.ts); if (!dm.has(k)) dm.set(k, []); dm.get(k).push(a); }
    return {
      attempts: att.length, avg: avg(att.map((a) => a.score)), secs: att.reduce((s, a) => s + (a.time_spent || 0), 0), uniq: best.size,
      mastered: [...best.values()].filter((b) => b.s >= MASTERED).length,
      total_questions: Object.values(cat.courses).filter((c) => !series || c.id === series).reduce((s, c) => s + c.count, 0),
      categories: group("category").sort((a, b) => a.avg - b.avg),
      lessons_read: S.lessons.length, lessons_total: Object.values(cat.courses).reduce((s, c) => s + c.lessons.length, 0),
      terms_known: S.glossary.filter((g) => g.known).length, terms_total: cat.totals.terms,
      topics: group("topic").sort((a, b) => a.avg - b.avg).slice(0, 40), streak: streakInfo(days).streak,
      recent: S.attempts.filter((a) => !series || a.series === series).slice(-30).reverse(),
      by_level: group("level").sort((a, b) => a.level - b.level),
      by_type: group("type", (xs) => ({ pace: avg(xs.map((x) => (x.time_spent || 0) / (x.time_limit || 1))) })),
      daily: [...dm.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 30).map(([d, xs]) => ({ d, n: xs.length, avg: avg(xs.map((x) => x.score)), secs: xs.reduce((s, x) => s + (x.time_spent || 0), 0) })),
    };
  }

  const RANKS = [[0, "Newcomer"], [500, "Learner"], [1500, "Apprentice"], [3500, "Practitioner"], [7000, "Specialist"], [12000, "Expert"], [20000, "Master"], [32000, "Grandmaster"]];
  async function dashboard() {
    const cat = await catalog(); const best = bestScores();
    const att = scored(); const lp = S.lessons; const gk = S.glossary.filter((g) => g.known).length;
    const gcorrect = S.glossary.reduce((s, g) => s + (g.correct || 0), 0);
    const xp = Math.round(att.reduce((s, a) => s + (a.score || 0) * 10 * (a.level || 1), 0) + 25 * lp.length + 2 * gcorrect);
    let ri = 0; RANKS.forEach(([t], i) => { if (xp >= t) ri = i; });
    const nxt = RANKS[ri + 1] || null;
    const lpBy = {}; lp.forEach((l) => (lpBy[l.series] = (lpBy[l.series] || 0) + 1));
    const series = Object.values(cat.courses).map((c) => {
      const n = c.count, nl = c.lessons.length;
      const m = [...best.values()].filter((b) => b.series === c.id && b.s >= MASTERED).length;
      const all = att.filter((a) => a.series === c.id); const rec = all.slice(-20).map((a) => a.score);
      const lv = levelState(c, best);
      const r = 0.55 * (n ? m / n : 0) + 0.25 * (nl ? (lpBy[c.id] || 0) / nl : n ? m / n : 0) + 0.2 * (rec.length ? rec.reduce((a, b) => a + b, 0) / rec.length : 0);
      return { id: c.id, company: c.company, title: c.title, role: c.role, status: c.kind, kind: c.kind, domain: c.domain, readiness: Math.round(r * 1000) / 1000, mastered: m, count: n, lessons: nl,
        lessons_read: lpBy[c.id] || 0, attempts: all.length, top_level: Math.max(...[1, 2, 3, 4, 5].filter((L) => lv[L].unlocked)), last: all.length ? all[all.length - 1].ts : null };
    }).sort((a, b) => b.readiness - a.readiness);
    const tq = series.reduce((s, x) => s + x.count, 0), tm = series.reduce((s, x) => s + x.mastered, 0), tl = series.reduce((s, x) => s + x.lessons, 0);
    const recAll = att.slice(-50).map((a) => a.score);
    const comp = { mastery: tq ? tm / tq : 0, lessons: tl ? lp.length / tl : 0, accuracy: recAll.length ? recAll.reduce((a, b) => a + b, 0) / recAll.length : 0, glossary: cat.totals.terms ? gk / cat.totals.terms : 0 };
    const readiness = 0.5 * comp.mastery + 0.2 * comp.lessons + 0.2 * comp.accuracy + 0.1 * comp.glossary;
    const days = {};
    for (const a of att) { const d = (days[dayKey(a.ts)] = days[dayKey(a.ts)] || { n: 0, secs: 0, sum: 0, lessons: 0 }); d.n++; d.secs += a.time_spent || 0; d.sum += a.score || 0; }
    for (const l of lp) { const d = (days[dayKey(l.ts)] = days[dayKey(l.ts)] || { n: 0, secs: 0, sum: 0, lessons: 0 }); d.lessons++; }
    const today = new Date(); const heat = [];
    for (let i = 16 * 7 - 1; i >= 0; i--) { const d = isoDay(addDays(today, -i)); const v = days[d] || {}; heat.push({ d, n: v.n || 0, lessons: v.lessons || 0, mins: Math.round((v.secs || 0) / 60), avg: v.n ? Math.round((v.sum / v.n) * 1000) / 1000 : null }); }
    const { streak, best: bestStreak } = streakInfo(new Set(Object.keys(days)));
    const trend = [];
    for (let i = 29; i >= 0; i--) {
      const d = addDays(today, -i); d.setHours(0, 0, 0, 0);
      const win = att.filter((a) => { const ad = new Date(a.ts * 1000); ad.setHours(0, 0, 0, 0); const diff = Math.round((d - ad) / 86400000); return diff >= 0 && diff < 7; }).map((a) => a.score);
      trend.push({ d: isoDay(d), avg: win.length ? Math.round((win.reduce((a, b) => a + b, 0) / win.length) * 1000) / 1000 : null, n: win.length });
    }
    const tday = days[isoDay(today)] || {};
    const cats = {}; for (const a of att) { const k = a.category || "uncategorised"; const c = (cats[k] = cats[k] || { n: 0, sum: 0 }); c.n++; c.sum += a.score || 0; }
    const catl = Object.entries(cats).map(([k, v]) => ({ category: k, n: v.n, avg: Math.round((v.sum / v.n) * 1000) / 1000 })).sort((a, b) => a.avg - b.avg);
    const tops = {}; for (const a of att.slice(-300)) { const k = a.series + "\u0000" + a.topic; const t = (tops[k] = tops[k] || [0, 0]); t[0]++; t[1] += a.score || 0; }
    const weak = Object.entries(tops).filter(([, v]) => v[0] >= 2).map(([k, v]) => ({ series: k.split("\u0000")[0], topic: k.split("\u0000")[1], n: v[0], avg: Math.round((v[1] / v[0]) * 1000) / 1000 })).sort((a, b) => a.avg - b.avg).slice(0, 5);
    const review_due = reviewRows().length;
    // next lesson: the course you were last in, then enrolled courses, then the School
    const read = new Set(lp.map((l) => l.series + "|" + l.lid));
    const enrolled = Object.entries(S.kv.enrolled || {}).sort((a, b) => b[1] - a[1]).map(([k]) => k);
    const lastC = (S.kv.last || {}).series;
    let next_lesson = null;
    for (const sid of [lastC, ...enrolled, "school", "dojo_1_foundations", ...Object.keys(cat.courses)]) {
      const c = sid && cat.courses[sid]; if (!c) continue;
      const nl = c.lessons.find((l) => !read.has(sid + "|" + l[0]));
      if (nl) { next_lesson = { series: sid, company: c.title, id: nl[0], title: nl[1], minutes: nl[3] }; break; }
    }
    const A = []; const ach = (key, title, desc, got) => A.push({ key, title, desc, got: !!got });
    const nAtt = att.length, full = att.filter((a) => (a.score || 0) >= 0.999).length;
    ach("first", "First Rep", "Answer your first question", nAtt >= 1);
    ach("q50", "Fifty Reps", "Answer 50 questions", nAtt >= 50);
    ach("q250", "Iron Will", "Answer 250 questions", nAtt >= 250);
    ach("q1000", "Thousand Club", "Answer 1,000 questions", nAtt >= 1000);
    ach("lesson1", "Student", "Study your first lesson", lp.length >= 1);
    ach("lesson25", "Scholar", "Study 25 lessons", lp.length >= 25);
    ach("lesson100", "Professor", "Study 100 lessons", lp.length >= 100);
    ach("streak3", "Warming Up", "3-day streak", bestStreak >= 3);
    ach("streak7", "Unstoppable Week", "7-day streak", bestStreak >= 7);
    ach("streak30", "Habit Formed", "30-day streak", bestStreak >= 30);
    ach("perfect10", "Sharpshooter", "10 perfect scores", full >= 10);
    ach("code10", "Builder", "10 code or SQL questions at 100%", att.filter((a) => (a.type === "code" || a.type === "sql") && (a.score || 0) >= 0.999).length >= 10);
    ach("talk20", "Storyteller", "20 spoken answers scored 70%+", att.filter((a) => a.type === "open" && (a.score || 0) >= 0.7).length >= 20);
    ach("terms100", "Fluent", "Know 100 glossary terms", gk >= 100);
    ach("terms400", "Walking Dictionary", "Know 400 glossary terms", gk >= 400);
    ach("boss", "Boss Slayer", "Unlock Level 5 in any course", series.some((x) => x.top_level === 5));
    ach("ready", "Course Ready", "Reach 80% readiness in any course", series.some((x) => x.readiness >= 0.8));
    ach("allround", "All-Rounder", "Score 70%+ average in 10 categories", catl.filter((x) => x.n >= 3 && x.avg >= 0.7).length >= 10);
    ach("doit10", "Hands On", "Complete 10 Do it assignments", Object.keys(S.kv.doit || {}).length >= 10);
    return { xp, rank: RANKS[ri][1], rank_floor: RANKS[ri][0], next_rank: nxt && { title: nxt[1], xp: nxt[0] }, readiness: Math.round(readiness * 1000) / 1000, components: comp, series, heat, trend,
      streak, best_streak: bestStreak, today: { n: tday.n || 0, mins: Math.round((tday.secs || 0) / 60), lessons: tday.lessons || 0 }, days,
      categories: catl, weak, review_due, next_lesson, achievements: A, last: S.kv.last || null, enrolled: S.kv.enrolled || {},
      totals: { attempts: nAtt, lessons: lp.length, terms: gk, terms_total: cat.totals.terms, hours: Math.round((att.reduce((s, a) => s + (a.time_spent || 0), 0) / 3600) * 10) / 10, questions: tq, mastered: tm } };
  }
  function reviewRows() {
    const latest = new Map();
    for (const a of S.attempts) if (a.score != null) { const k = a.series + "|" + a.qid; const p = latest.get(k); if (!p || a.ts >= p.ts) latest.set(k, a); }
    return [...latest.values()].filter((a) => a.score < MASTERED).sort((a, b) => a.score - b.score || a.ts - b.ts).slice(0, 60);
  }
  async function review() {
    const cat = await catalog();
    return reviewRows().filter((a) => cat.courses[a.series]).map((a) => ({ series: a.series, series_title: cat.courses[a.series].title, last_score: a.score, last_ts: a.ts, id: a.qid, qid: a.qid, topic: a.topic, level: a.level, type: a.type, time_limit: a.time_limit }));
  }

  /* ---------------- router ---------------- */
  async function call(path, body) {
    await ready;
    const u = new URL(path, "http://x"); const p = u.pathname; let m;
    if (!body) {
      if (p === "/api/series") return seriesList();
      if ((m = p.match(/^\/api\/series\/([\w-]+)$/))) return seriesDetail(m[1]);
      if (p === "/api/stats") return stats(u.searchParams.get("series"));
      if (p === "/api/review") return review();
      if (p === "/api/dashboard") return dashboard();
      if ((m = p.match(/^\/api\/lesson\/([\w-]+)\/([\w-]+)$/))) return lessonDetail(m[1], m[2]);
      if (p === "/api/glossary") return glossaryList();
      if (p === "/api/coach") return [...S.notes].sort((a, b) => (a.done || 0) - (b.done || 0) || b.ts - a.ts).slice(0, 100);
      if ((m = p.match(/^\/api\/hint\/([\w-]+)\/([\w-]+)$/))) { const [, q] = await findQ(m[1], m[2]); return { guide: q.guide }; }
      if ((m = p.match(/^\/api\/history\/([\w-]+)\/([\w-]+)$/))) return S.attempts.filter((a) => a.series === m[1] && a.qid === m[2]).slice(-10).reverse();
      throw new Error("Not found: " + p);
    }
    const d = body;
    if (p === "/api/run") { const [, q] = await findQ(d.series, d.qid); return runQ(q, d.code || "", d.language); }
    if (p === "/api/submit") return submit(d);
    if (p === "/api/exec") {
      if (!window.Runners) return { stdout: "", stderr: "The code runners did not load. Check your connection and reload.", code: -1 };
      let schema = d.schema || "";
      if (d.language === "sql" && !schema && d.series && d.qid) { const [, q] = await findQ(d.series, d.qid); schema = q.schema || ""; }
      return window.Runners.exec(d.language === "js" ? "javascript" : d.language || "python", d.code || "", { schema });
    }
    if (p === "/api/trace") return window.Runners ? window.Runners.trace(d.code || "") : { steps: [], error: "The Python runner did not load." };
    if (p === "/api/selfscore") return selfscore(d);
    if (p === "/api/lesson_done") {
      const k = d.series + "|" + d.lid; const i = S.lessons.findIndex((l) => l.k === k);
      if (d.done !== false) { const r = { k, series: d.series, lid: d.lid, ts: now() }; if (i >= 0) S.lessons[i] = r; else S.lessons.push(r); await put("lessons", r); }
      else if (i >= 0) { S.lessons.splice(i, 1); await del("lessons", k); }
      return { ok: true };
    }
    if (p === "/api/glossary") {
      const ok = d.correct ? 1 : 0; let r = S.glossary.find((g) => g.term === d.term);
      if (!r) { r = { term: d.term, seen: 0, correct: 0, known: 0 }; S.glossary.push(r); }
      r.seen++; r.correct += ok; r.known = ok; r.ts = now(); await put("glossary", r); return { ok: true };
    }
    if (p === "/api/session") {
      const id = d.id || Math.random().toString(16).slice(2, 14);
      if (d.finish) {
        const xs = S.attempts.filter((a) => a.session === id && a.score != null); const s = S.sessions.find((x) => x.id === id);
        const r = { n: xs.length, score: xs.length ? xs.reduce((a, x) => a + x.score, 0) / xs.length : null };
        if (s) { Object.assign(s, r, { finished: now() }); await put("sessions", s); }
        return Object.assign({ id }, r);
      }
      if (!S.sessions.find((x) => x.id === id)) { const s = { id, ts: now(), mode: d.mode || "practice", series: d.series || null }; S.sessions.push(s); await put("sessions", s); }
      return { id };
    }
    if (p === "/api/coach") {
      if (d.delete) { const i = S.notes.findIndex((n) => n.id === d.id); if (i >= 0) S.notes.splice(i, 1); await del("notes", d.id); return { ok: true }; }
      if ("done" in d && d.id != null) { const n = S.notes.find((x) => x.id === d.id); if (n) { n.done = d.done ? 1 : 0; await put("notes", n); } return { ok: true }; }
      const n = { ts: now(), series: d.series || null, qid: d.qid || null, lid: d.lid || null, note: String(d.note || "").slice(0, 4000), done: 0 };
      await put("notes", n); S.notes.push(n); return { ok: true, id: n.id };
    }
    throw new Error("Not found: " + p);
  }

  /* ---------------- settings, export / import ---------------- */
  const kvGet = (k, dflt) => (k in S.kv ? S.kv[k] : dflt);
  async function kvSet(k, v) { S.kv[k] = v; await put("kv", { k, v }); }
  const LS_PREFIXES = ["tg-", "sa-"];
  async function exportData() {
    await ready;
    const ls = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (LS_PREFIXES.some((p) => k.startsWith(p))) ls[k] = localStorage.getItem(k); }
    return { app: "semantic-academy", version: 1, exported: new Date().toISOString(), attempts: S.attempts, notes: S.notes, lessons: S.lessons, glossary: S.glossary, sessions: S.sessions, kv: S.kv, local: ls };
  }
  async function importData(obj, mode = "merge") {
    await ready;
    if (!obj || obj.app !== "semantic-academy") throw new Error("This file is not a Semantic Academy progress export.");
    if (mode === "replace") { for (const n of Object.keys(STORES)) await clear(n); S.attempts = []; S.notes = []; S.lessons = []; S.glossary = []; S.sessions = []; S.kv = {}; }
    const sig = (a) => `${a.ts}|${a.series}|${a.qid}`;
    const have = new Set(S.attempts.map(sig)); let added = 0;
    for (const a of obj.attempts || []) { if (have.has(sig(a))) continue; const x = Object.assign({}, a); delete x.id; await put("attempts", x); S.attempts.push(x); added++; }
    S.attempts.sort((a, b) => a.ts - b.ts);
    const haveN = new Set(S.notes.map((n) => n.ts + n.note));
    for (const n of obj.notes || []) { if (haveN.has(n.ts + n.note)) continue; const x = Object.assign({}, n); delete x.id; await put("notes", x); S.notes.push(x); }
    for (const l of obj.lessons || []) { const i = S.lessons.findIndex((y) => y.k === l.k); if (i < 0) { S.lessons.push(l); await put("lessons", l); } }
    for (const g of obj.glossary || []) { const i = S.glossary.findIndex((y) => y.term === g.term); if (i < 0 || (g.ts || 0) > (S.glossary[i].ts || 0)) { if (i < 0) S.glossary.push(g); else S.glossary[i] = g; await put("glossary", g); } }
    for (const s of obj.sessions || []) if (!S.sessions.find((y) => y.id === s.id)) { S.sessions.push(s); await put("sessions", s); }
    for (const [k, v] of Object.entries(obj.kv || {})) {
      if (v && typeof v === "object" && !Array.isArray(v) && S.kv[k] && typeof S.kv[k] === "object") await kvSet(k, Object.assign({}, v, S.kv[k], k === "last" ? ((v.ts || 0) > (S.kv[k].ts || 0) ? v : S.kv[k]) : {}));
      else if (!(k in S.kv) || mode === "replace") await kvSet(k, v);
    }
    for (const [k, v] of Object.entries(obj.local || {})) if (mode === "replace" || localStorage.getItem(k) == null) localStorage.setItem(k, v);
    return { attempts: added, lessons: (obj.lessons || []).length };
  }
  async function resetAll() { await ready; for (const n of Object.keys(STORES)) await clear(n); Object.assign(S, { attempts: [], notes: [], lessons: [], glossary: [], sessions: [], kv: {} }); }

  window.LocalAPI = { call, ready, catalog, bank, glossary: glossaryData, resources, kvGet, kvSet, exportData, importData, resetAll, levelState, bestScores, publicQ, variant, state: S, persistent: () => !!idb, MASTERED };
})();
