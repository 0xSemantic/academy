/* SQL runner worker (SQLite via sql.js). Ports exec_sql (+ _split_sql) and run_sql (+ _norm) from runner.py. */
"use strict";
const SQLJS_URL = "https://cdn.jsdelivr.net/npm/sql.js@1.13.0/dist/";
let SQL = null, loading = null;
const post = (m) => self.postMessage(m);

function ensureSql() {
  if (SQL) return Promise.resolve(SQL);
  if (!loading) {
    loading = (async () => {
      post({ type: "status", msg: "Loading SQLite (first run downloads about 1 MB)..." });
      importScripts(SQLJS_URL + "sql-wasm.js");
      SQL = await self.initSqlJs({ locateFile: (f) => SQLJS_URL + f });
      return SQL;
    })();
    loading.catch(() => { loading = null; });
  }
  return loading;
}

/* Same splitting rule as runner._split_sql: split on ; outside single or double quotes. */
function splitSql(script) {
  const parts = []; let cur = "", q = null;
  for (const ch of script) {
    if (q) { cur += ch; if (ch === q) q = null; }
    else if (ch === "'" || ch === '"') { q = ch; cur += ch; }
    else if (ch === ";") { parts.push(cur); cur = ""; }
    else cur += ch;
  }
  parts.push(cur);
  return parts;
}

/* Python sqlite3 exception names, so error text reads like the local app's. */
function pyErr(e) {
  const msg = String(e && e.message || e);
  let name = "OperationalError";
  if (/constraint failed|UNIQUE|NOT NULL|FOREIGN KEY|CHECK constraint/i.test(msg)) name = "IntegrityError";
  else if (/datatype mismatch/i.test(msg)) name = "IntegrityError";
  else if (/one statement at a time|Incorrect number of bindings/i.test(msg)) name = "ProgrammingError";
  return name + ": " + msg;
}

const cell = (v) => (v instanceof Uint8Array ? "x'" + Array.from(v, (b) => b.toString(16).padStart(2, "0")).join("") + "'" : v);
function totalChanges(db) {
  try { return db.exec("SELECT total_changes()")[0].values[0][0]; } catch (e) { return 0; }
}

function execSql(script, schema) {
  const db = new SQL.Database();
  const out = [];
  try {
    if (schema) db.exec(schema);
    const stmts = splitSql(script).map((x) => x.trim()).filter(Boolean);
    for (const st of stmts) {
      let s;
      try { s = db.prepare(st); }
      catch (e) {
        if (/Nothing to prepare/i.test(String(e && e.message))) { out.push({ sql: st.slice(0, 200), changed: totalChanges(db) }); continue; }
        throw e;
      }
      try {
        const cols = s.getColumnNames();
        if (cols.length) {
          const rows = [];
          while (rows.length < 200 && s.step()) rows.push(s.get().map(cell));
          out.push({ sql: st.slice(0, 200), columns: cols, rows });
        } else {
          while (s.step()) { /* run to completion */ }
          out.push({ sql: st.slice(0, 200), changed: totalChanges(db) });
        }
      } finally { s.free(); }
    }
    return { results: out };
  } catch (e) {
    return { results: out, error: pyErr(e) };
  } finally { db.close(); }
}

/* runner._norm: floats rounded to 4 places. */
const norm = (v) => (typeof v === "number" && !Number.isInteger(v) && isFinite(v) ? Number(v.toFixed(4)) : v);
/* Python repr of a list of rows, for the "got ... expected ..." message. */
function pyRepr(v) {
  if (v === null || v === undefined) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : v > 0 ? "inf" : v < 0 ? "-inf" : "nan";
  if (typeof v === "string") {
    const q = v.includes("'") && !v.includes('"') ? '"' : "'";
    return q + v.replace(/\\/g, "\\\\").replace(new RegExp(q, "g"), "\\" + q).replace(/\n/g, "\\n").replace(/\t/g, "\\t").replace(/\r/g, "\\r") + q;
  }
  if (Array.isArray(v)) return "[" + v.map(pyRepr).join(", ") + "]";
  return String(v);
}

function runSql(query, schema, expected, ordered) {
  const db = new SQL.Database();
  let rows;
  try {
    db.exec(schema || "");
    let n = 0;
    for (const st of db.iterateStatements(query)) { void st; if (++n > 1) throw new Error("You can only execute one statement at a time."); }
    rows = [];
    if (n) {
      const s = db.prepare(query);
      try { while (s.step()) rows.push(s.get().map((x) => norm(cell(x)))); } finally { s.free(); }
    }
  } catch (e) {
    db.close();
    return { passed: 0, total: 1, results: [], error: pyErr(e) };
  }
  db.close();
  const exp = (expected || []).map((r) => (Array.isArray(r) ? r : [r]).map(norm));
  let ok;
  if (ordered) ok = rows.length === exp.length && rows.every((r, i) => r.length === exp[i].length && r.every((x, j) => x === exp[i][j] || (x === null && exp[i][j] === null)));
  else {
    const a = rows.map((r) => JSON.stringify(r)).sort(), b = exp.map((r) => JSON.stringify(r)).sort();
    ok = a.length === b.length && a.every((x, i) => x === b[i]);
  }
  return {
    passed: ok ? 1 : 0, total: 1,
    results: [{ test: "result rows match", ok, error: ok ? null : `got ${pyRepr(rows.slice(0, 8))}${rows.length > 8 ? " ..." : ""} expected ${pyRepr(exp.slice(0, 8))}` }],
    rows: rows.slice(0, 20),
  };
}

self.onmessage = async (ev) => {
  const m = ev.data || {};
  try {
    await ensureSql();
    post({ type: "status", msg: null });
    post({ type: "started", id: m.id });
    let result;
    if (m.kind === "preload") result = true;
    else if (m.kind === "test") result = runSql(String(m.code || ""), m.schema || "", m.expected || [], m.ordered !== false);
    else result = execSql(String(m.code || ""), m.schema || "");
    post({ type: "result", id: m.id, result });
  } catch (e) {
    const text = SQL ? "The SQL runner failed: " + String(e && e.message || e) : "Could not load SQLite (" + String(e && e.message || e).slice(0, 300) + "). Check your connection and run again.";
    post({ type: "fail", id: m.id, error: text, dead: !SQL });
  }
};
