/* JavaScript runner worker. Ports exec_js and JS_HARNESS (run_js) from runner.py.
   A fresh worker is used for every run. User code is loaded as a classic script (importScripts of a Blob URL) so its
   top-level function/const/let/class declarations are global bindings that test expressions (indirect eval) can see. */
(function () {
  "use strict";
  const G = self;
  const _post = G.postMessage.bind(G);
  const _importScripts = G.importScripts.bind(G);
  const _setTimeout = G.setTimeout.bind(G), _clearTimeout = G.clearTimeout.bind(G);
  const _setInterval = G.setInterval.bind(G), _clearInterval = G.clearInterval.bind(G);
  const _Blob = Blob, _createObjectURL = URL.createObjectURL.bind(URL), _revoke = URL.revokeObjectURL.bind(URL);
  const _stringify = JSON.stringify, _Function = Function, _geval = (0, eval);
  const _getRandomValues = G.crypto && G.crypto.getRandomValues ? G.crypto.getRandomValues.bind(G.crypto) : null;
  const _toStr = Object.prototype.toString, _hasOwn = Object.prototype.hasOwnProperty;
  const _Worker = typeof G.Worker === "function" ? G.Worker : null;

  /* ---------------- util.inspect (Node style, compact = 3) ---------------- */
  const IDENT = /^[A-Za-z_$][\w$]*$/;
  function quote(s) {
    let q = "'";
    if (s.includes("'")) { if (!s.includes('"')) q = '"'; else if (!s.includes("`") && !s.includes("${")) q = "`"; }
    let out = q;
    for (const ch of s) {
      const c = ch.codePointAt(0);
      if (ch === q || ch === "\\") out += "\\" + ch;
      else if (ch === "\n") out += "\\n";
      else if (ch === "\t") out += "\\t";
      else if (ch === "\r") out += "\\r";
      else if (ch === "\b") out += "\\b";
      else if (ch === "\f") out += "\\f";
      else if (ch === "\v") out += "\\v";
      else if (c < 0x20 || c === 0x7f) out += "\\x" + c.toString(16).toUpperCase().padStart(2, "0");
      else out += ch;
    }
    return out + q;
  }
  function fnBase(v) {
    let src = "";
    try { src = Function.prototype.toString.call(v); } catch (e) { /* proxies */ }
    if (/^class\b/.test(src)) return "[class " + (v.name || "(anonymous)") + "]";
    const tag = _toStr.call(v);
    const kind = tag === "[object AsyncFunction]" ? "AsyncFunction" : tag === "[object GeneratorFunction]" ? "GeneratorFunction" : tag === "[object AsyncGeneratorFunction]" ? "AsyncGeneratorFunction" : "Function";
    return v.name ? `[${kind}: ${v.name}]` : `[${kind} (anonymous)]`;
  }
  function ctorName(v) {
    let p = v;
    while (p) {
      const d = Object.getOwnPropertyDescriptor(p, "constructor");
      if (d && typeof d.value === "function" && d.value.name) return d.value.name;
      p = Object.getPrototypeOf(p);
    }
    return null;
  }
  function errText(e, top) {
    const name = (e && e.name) || "Error", msg = e && e.message !== undefined ? String(e.message) : "";
    const head = msg ? name + ": " + msg : name;
    if (!top) return "[" + head + "]";
    const frames = cleanStack(e);
    return head + (frames ? "\n" + frames : "");
  }
  function isBelowBreakLength(ctx, output, start, base) {
    let total = output.length + start;
    if (total + output.length > ctx.breakLength) return false;
    for (const o of output) { total += o.length; if (total > ctx.breakLength) return false; }
    return base === "" || !base.includes("\n");
  }
  function groupArrayElements(ctx, output, value) {
    let totalLength = 0, maxLength = 0, outputLength = output.length;
    if (ctx.maxArrayLength < (value ? value.length : output.length) && outputLength > 0 && /^\.\.\. \d+ more item/.test(output[outputLength - 1])) outputLength--;
    const sep = 2, dataLen = new Array(outputLength);
    for (let i = 0; i < outputLength; i++) { const len = output[i].length; dataLen[i] = len; totalLength += len + sep; if (maxLength < len) maxLength = len; }
    const actualMax = maxLength + sep;
    if (actualMax * 3 + ctx.indentationLvl < ctx.breakLength && (totalLength / actualMax > 5 || maxLength <= 6)) {
      const averageBias = Math.sqrt(actualMax - totalLength / output.length);
      const biasedMax = Math.max(actualMax - 3 - averageBias, 1);
      const columns = Math.min(Math.round(Math.sqrt(2.5 * biasedMax * outputLength) / biasedMax), Math.floor((ctx.breakLength - ctx.indentationLvl) / actualMax), ctx.compact * 4, 15);
      if (columns <= 1) return output;
      const tmp = [], maxLineLength = [];
      for (let i = 0; i < columns; i++) {
        let lineLength = 0;
        for (let j = i; j < output.length; j += columns) if (dataLen[j] > lineLength) lineLength = dataLen[j];
        maxLineLength.push(lineLength + sep);
      }
      let padStart = true;
      if (value !== undefined) for (let i = 0; i < output.length; i++) if (typeof value[i] !== "number" && typeof value[i] !== "bigint") { padStart = false; break; }
      for (let i = 0; i < outputLength; i += columns) {
        const max = Math.min(i + columns, outputLength);
        let str = "", j = i;
        for (; j < max - 1; j++) { const s = output[j] + ", "; str += padStart ? s.padStart(maxLineLength[j - i]) : s.padEnd(maxLineLength[j - i]); }
        str += padStart ? output[j].padStart(maxLineLength[j - i] - sep) : output[j];
        tmp.push(str);
      }
      if (outputLength < output.length) tmp.push(output[outputLength]);
      output = tmp;
    }
    return output;
  }
  function reduceToSingleString(ctx, output, base, braces, isArray, recurseTimes, value) {
    const entries = output.length;
    if (isArray && entries > 6) output = groupArrayElements(ctx, output, value);
    if (ctx.currentDepth - recurseTimes < ctx.compact && entries === output.length) {
      const start = output.length + ctx.indentationLvl + braces[0].length + base.length + 10;
      if (isBelowBreakLength(ctx, output, start, base)) {
        const joined = output.join(", ");
        if (!joined.includes("\n")) return (base ? base + " " : "") + braces[0] + " " + joined + " " + braces[1];
      }
    }
    const ind = "\n" + " ".repeat(ctx.indentationLvl);
    return (base ? base + " " : "") + braces[0] + ind + "  " + output.join("," + ind + "  ") + ind + braces[1];
  }
  function fmtKey(k) { return typeof k === "symbol" ? "[" + k.toString() + "]" : IDENT.test(k) ? k : quote(k); }
  function formatValue(ctx, v, recurseTimes, top) {
    if (v === null) return "null";
    const t = typeof v;
    if (t === "string") return top ? v : quote(v);
    if (t === "number") return Object.is(v, -0) ? "-0" : String(v);
    if (t === "bigint") return String(v) + "n";
    if (t === "boolean" || t === "undefined") return String(v);
    if (t === "symbol") return v.toString();
    if (ctx.seen.includes(v)) return "[Circular *1]";
    if (t === "function") {
      const base = fnBase(v), keys = Object.keys(v);
      if (!keys.length) return base;
      return formatObjectLike(ctx, v, recurseTimes, base, ["{", "}"], keys.map((k) => [k, v[k]]), false);
    }
    return formatRaw(ctx, v, recurseTimes, top);
  }
  function formatProps(ctx, v, recurseTimes, keys) {
    const out = [];
    for (const k of keys) {
      const d = Object.getOwnPropertyDescriptor(v, k);
      if (!d) continue;
      let s;
      if (d.get || d.set) s = d.get && d.set ? "[Getter/Setter]" : d.get ? "[Getter]" : "[Setter]";
      else { ctx.indentationLvl += 2; s = formatValue(ctx, d.value, recurseTimes + 1, false); ctx.indentationLvl -= 2; }
      out.push(fmtKey(k) + ": " + s);
    }
    return out;
  }
  function ownKeys(v) {
    const ks = Object.keys(v);
    for (const s of Object.getOwnPropertySymbols(v)) { const d = Object.getOwnPropertyDescriptor(v, s); if (d && d.enumerable) ks.push(s); }
    return ks;
  }
  function formatObjectLike(ctx, v, recurseTimes, base, braces, pairs, isArray) {
    ctx.seen.push(v);
    ctx.currentDepth = recurseTimes;
    const out = [];
    for (const [k, x] of pairs) { ctx.indentationLvl += 2; out.push(fmtKey(k) + ": " + formatValue(ctx, x, recurseTimes + 1, false)); ctx.indentationLvl -= 2; }
    ctx.seen.pop();
    return reduceToSingleString(ctx, out, base, braces, isArray, recurseTimes, undefined);
  }
  function formatRaw(ctx, v, recurseTimes, top) {
    const tag = _toStr.call(v);
    const ctor = ctorName(v);
    const proto = Object.getPrototypeOf(v);
    const prefix = (fallback, size) => {
      const name = ctor || "[" + fallback + ": null prototype]";
      return size !== undefined ? `${name}(${size}) ` : name !== "Object" && name !== "Array" ? name + " " : "";
    };
    if (v instanceof Date || tag === "[object Date]") { const n = Date.prototype.getTime.call(v); return isNaN(n) ? "Invalid Date" : Date.prototype.toISOString.call(v); }
    if (v instanceof RegExp || tag === "[object RegExp]") return RegExp.prototype.toString.call(v);
    if (v instanceof Error || tag === "[object Error]") return errText(v, top);
    if (tag === "[object Promise]") return "Promise { <pending> }";
    if (tag === "[object WeakMap]" || tag === "[object WeakSet]") return (ctor || tag.slice(8, -1)) + " { <items unknown> }";
    if (G.Buffer && v instanceof G.Buffer) {
      const hex = []; for (let i = 0; i < Math.min(v.length, 50); i++) hex.push(v[i].toString(16).padStart(2, "0"));
      return "<Buffer" + (hex.length ? " " + hex.join(" ") : "") + (v.length > 50 ? ` ... ${v.length - 50} more bytes` : "") + ">";
    }
    if (v instanceof Number || v instanceof String || v instanceof Boolean) return `[${tag.slice(8, -1)}: ${formatValue(ctx, v.valueOf(), recurseTimes, false)}]`;
    const isArr = Array.isArray(v), isTyped = ArrayBuffer.isView(v) && !(v instanceof DataView);
    const isMap = v instanceof Map, isSet = v instanceof Set;
    let braces, base = "", items = [];
    const keys = ownKeys(v);
    if (isArr || isTyped) {
      const len = v.length;
      braces = [(isArr ? prefix("Array", ctor === "Array" ? undefined : len) : (ctor || tag.slice(8, -1)) + "(" + len + ") ") + "[", "]"];
      if (isArr && ctor === "Array") braces[0] = "[";
      if (!len && keys.filter((k) => !(typeof k === "string" && /^\d+$/.test(k))).length === 0) return braces[0] + "]";
      if (recurseTimes > ctx.depth) return "[" + (ctor || "Array") + "]";
    } else if (isMap || isSet) {
      braces = [prefix(isMap ? "Map" : "Set", v.size) + "{", "}"];
      if (!v.size && !keys.length) return braces[0] + "}";
      if (recurseTimes > ctx.depth) return "[" + (ctor || (isMap ? "Map" : "Set")) + "]";
    } else {
      braces = [proto === null ? "[Object: null prototype] {" : prefix("Object") + "{", "}"];
      if (tag === "[object Arguments]") braces[0] = "[Arguments] [", braces[1] = "]";
      if (!keys.length) return braces[0] + braces[1];
      if (recurseTimes > ctx.depth) return "[" + (ctor || "Object") + "]";
    }
    ctx.seen.push(v);
    ctx.currentDepth = recurseTimes;
    if (isArr || isTyped) {
      const len = v.length, shown = Math.min(len, ctx.maxArrayLength);
      ctx.indentationLvl += 2;
      for (let i = 0; i < shown; i++) {
        if (isArr && !_hasOwn.call(v, i)) {
          let j = i; while (j < shown && !_hasOwn.call(v, j)) j++;
          items.push(`<${j - i} empty item${j - i > 1 ? "s" : ""}>`); i = j - 1; continue;
        }
        items.push(formatValue(ctx, v[i], recurseTimes + 1, false));
      }
      ctx.indentationLvl -= 2;
      if (len > shown) items.push(`... ${len - shown} more item${len - shown > 1 ? "s" : ""}`);
      items = items.concat(formatProps(ctx, v, recurseTimes, keys.filter((k) => !(typeof k === "string" && /^\d+$/.test(k)))));
    } else if (isMap) {
      ctx.indentationLvl += 2;
      let n = 0;
      for (const [k, x] of v) {
        if (n++ >= ctx.maxArrayLength) { items.push(`... ${v.size - ctx.maxArrayLength} more item${v.size - ctx.maxArrayLength > 1 ? "s" : ""}`); break; }
        items.push(formatValue(ctx, k, recurseTimes + 1, false) + " => " + formatValue(ctx, x, recurseTimes + 1, false));
      }
      ctx.indentationLvl -= 2;
      items = items.concat(formatProps(ctx, v, recurseTimes, keys));
    } else if (isSet) {
      ctx.indentationLvl += 2;
      let n = 0;
      for (const x of v) {
        if (n++ >= ctx.maxArrayLength) { items.push(`... ${v.size - ctx.maxArrayLength} more item${v.size - ctx.maxArrayLength > 1 ? "s" : ""}`); break; }
        items.push(formatValue(ctx, x, recurseTimes + 1, false));
      }
      ctx.indentationLvl -= 2;
      items = items.concat(formatProps(ctx, v, recurseTimes, keys));
    } else {
      items = formatProps(ctx, v, recurseTimes, keys);
    }
    ctx.seen.pop();
    return reduceToSingleString(ctx, items, base, braces, isArr || isTyped, recurseTimes, isArr || isTyped ? v : undefined);
  }
  function inspect(v, opts) {
    opts = opts || {};
    const ctx = { depth: opts.depth === undefined ? 2 : opts.depth === null ? Infinity : opts.depth, breakLength: opts.breakLength || 80, compact: 3, maxArrayLength: 100, indentationLvl: 0, currentDepth: 0, seen: [] };
    try { return formatValue(ctx, v, 0, false); } catch (e) { try { return String(v); } catch (x) { return "[object]"; } }
  }
  function format(args, opts) {
    const a = Array.from(args);
    let out = "";
    if (typeof a[0] === "string" && a.length > 1 && a[0].includes("%")) {
      const f = a.shift();
      out = f.replace(/%([sdifjoOc%])/g, (m, c) => {
        if (c === "%") return "%";
        if (!a.length) return m;
        const x = a.shift();
        switch (c) {
          case "s": return typeof x === "string" ? x : typeof x === "bigint" ? x + "n" : typeof x === "object" && x !== null ? inspect(x, { depth: 1 }) : String(x);
          case "d": case "i": return typeof x === "bigint" ? x + "n" : typeof x === "object" ? "NaN" : String(c === "i" ? Math.trunc(Number(x)) : Number(x));
          case "f": return String(parseFloat(x));
          case "j": try { return _stringify(x); } catch (e) { return "[Circular]"; }
          case "c": return "";
          default: return inspect(x, Object.assign({}, opts, { depth: 4 }));
        }
      });
      if (a.length) out += " ";
    }
    return out + a.map((x) => (typeof x === "string" ? x : inspect(x, opts))).join(" ");
  }

  /* ---------------- deep strict equality (util.isDeepStrictEqual) ---------------- */
  /* Realm independent: types come from Array.isArray and Object.prototype.toString tags, never prototypes or instanceof,
     so values built in another realm compare by structure. Object.is for primitives (NaN equals NaN). */
  const TYPED = /^\[object (Int8|Uint8|Uint8Clamped|Int16|Uint16|Int32|Uint32|Float32|Float64|BigInt64|BigUint64)Array\]$/;
  function deepEqual(a, b, memo) {
    if (Object.is(a, b)) return true;
    if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
    const aa = Array.isArray(a), ab = Array.isArray(b);
    if (aa !== ab) return false;
    const ta = _toStr.call(a), tb = _toStr.call(b);
    if (!aa && ta !== tb) return false;
    memo = memo || [];
    for (const [x, y] of memo) if (x === a && y === b) return true;
    memo.push([a, b]);
    if (aa) {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i], memo)) return false;
      return true;
    }
    if (ta === "[object Date]") return Date.prototype.getTime.call(a) === Date.prototype.getTime.call(b);
    if (ta === "[object RegExp]") return String(a) === String(b);
    if (ta === "[object Number]" || ta === "[object String]" || ta === "[object Boolean]" || ta === "[object BigInt]") return Object.is(a.valueOf(), b.valueOf());
    if (TYPED.test(ta)) {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
      return true;
    }
    if (ta === "[object ArrayBuffer]" || ta === "[object DataView]") {
      const x = ta === "[object DataView]" ? new Uint8Array(a.buffer, a.byteOffset, a.byteLength) : new Uint8Array(a);
      const y = ta === "[object DataView]" ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : new Uint8Array(b);
      if (x.length !== y.length) return false;
      for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
      return true;
    }
    if (ta === "[object Map]") {
      if (a.size !== b.size) return false;
      for (const [k, v] of a) {
        if (typeof k !== "object" || k === null) { if (!b.has(k) || !deepEqual(v, b.get(k), memo)) return false; }
        else {
          let found = false;
          for (const [k2, v2] of b) if (typeof k2 === "object" && k2 !== null && deepEqual(k, k2, memo) && deepEqual(v, v2, memo)) { found = true; break; }
          if (!found) return false;
        }
      }
      return true;
    }
    if (ta === "[object Set]") {
      if (a.size !== b.size) return false;
      for (const v of a) {
        if (typeof v !== "object" || v === null) { if (!b.has(v)) return false; }
        else {
          let found = false;
          for (const v2 of b) if (typeof v2 === "object" && v2 !== null && deepEqual(v, v2, memo)) { found = true; break; }
          if (!found) return false;
        }
      }
      return true;
    }
    if (ta === "[object Error]" && (a.name !== b.name || a.message !== b.message)) return false;
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) {
      if (!_hasOwn.call(b, k)) return false;
      if (!deepEqual(a[k], b[k], memo)) return false;
    }
    return true;
  }

  /* ---------------- errors and stacks ---------------- */
  let FILE = "main.js", blobUrl = "";
  function cleanStack(e) {
    const st = e && typeof e.stack === "string" ? e.stack : "";
    const lines = st.split("\n").filter((l) => /^\s+at /.test(l));
    const out = [];
    for (let l of lines) {
      if (blobUrl) l = l.split(blobUrl).join(FILE);
      l = l.replace(/blob:[^\s)]+?(?=:\d+:\d+)/g, FILE);
      if (!l.includes(FILE) && !/<anonymous>|eval at/.test(l)) continue;
      if (/js\.worker\.js/.test(l)) continue;
      out.push(l.replace(/\(eval at [^)]*\), /, "(").replace(/eval at \S+ \([^)]*\), /, ""));
      if (out.length >= 5) break;
    }
    return out.join("\n");
  }
  function uncaught(e) {
    if (e instanceof Error || (e && typeof e === "object" && "message" in e && "name" in e)) return errText(e, true);
    return "Uncaught " + inspect(e);
  }

  /* ---------------- console, process, require shims ---------------- */
  let stdout = "", stderr = "", depth = 2, breakLength = 80;
  const LIMIT_OUT = 200000;
  const w1 = (s) => { if (stdout.length < LIMIT_OUT) stdout += s; };
  const w2 = (s) => { if (stderr.length < LIMIT_OUT) stderr += s; };
  let groupIndent = "";
  const line = (args) => {
    const s = format(args, { depth, breakLength });
    return (groupIndent ? s.split("\n").map((x) => groupIndent + x).join("\n") : s) + "\n";
  };
  const counts = new Map(), timers = new Map();
  const consoleShim = {
    log: (...a) => w1(line(a)), info: (...a) => w1(line(a)), debug: (...a) => w1(line(a)),
    warn: (...a) => w2(line(a)), error: (...a) => w2(line(a)), trace: (...a) => w2("Trace: " + line(a)),
    dir: (v, o) => w1(inspect(v, Object.assign({ depth, breakLength }, o || {})) + "\n"),
    table: (v) => w1(line([v])),
    assert: (c, ...a) => { if (!c) w2("Assertion failed" + (a.length ? ": " + line(a) : "\n")); },
    count: (l = "default") => { const n = (counts.get(l) || 0) + 1; counts.set(l, n); w1(groupIndent + l + ": " + n + "\n"); },
    countReset: (l = "default") => counts.delete(l),
    group: (...a) => { if (a.length) w1(line(a)); groupIndent += "  "; },
    groupCollapsed: (...a) => { if (a.length) w1(line(a)); groupIndent += "  "; },
    groupEnd: () => { groupIndent = groupIndent.slice(2); },
    time: (l = "default") => timers.set(l, performance.now()),
    timeEnd: (l = "default") => { const t = timers.get(l); if (t !== undefined) { w1(groupIndent + l + ": " + (performance.now() - t).toFixed(3) + "ms\n"); timers.delete(l); } },
    timeLog: (l = "default", ...a) => { const t = timers.get(l); if (t !== undefined) w1(groupIndent + l + ": " + (performance.now() - t).toFixed(3) + "ms" + (a.length ? " " + format(a, { depth, breakLength }) : "") + "\n"); },
  };

  class ExitSignal { constructor(code) { this.code = code; } }
  const t0 = performance.now();
  const processShim = {
    env: {}, argv: ["node", "main.js"], platform: "browser", version: "v22.0.0", versions: { node: "22.0.0" }, exitCode: undefined,
    stdout: { write: (s) => { w1(String(s)); return true; }, isTTY: false },
    stderr: { write: (s) => { w2(String(s)); return true; }, isTTY: false },
    exit: (c) => { throw new ExitSignal(c === undefined ? (processShim.exitCode || 0) : c); },
    nextTick: (fn, ...a) => queueMicrotask(() => fn(...a)),
    hrtime: Object.assign((prev) => { const ns = Math.round((performance.now() - t0) * 1e6); const s = Math.floor(ns / 1e9), n = ns % 1e9; return prev ? [s - prev[0], n - prev[1]] : [s, n]; }, { bigint: () => BigInt(Math.round((performance.now() - t0) * 1e6)) }),
    memoryUsage: () => ({ rss: 0, heapTotal: 0, heapUsed: 0, external: 0 }),
    cwd: () => "/", uptime: () => (performance.now() - t0) / 1000, on: () => processShim, once: () => processShim,
  };

  /* --- small Buffer (enough for hashing lessons) --- */
  const te = new TextEncoder(), td = new TextDecoder();
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  function toB64(u8, url) {
    let s = "";
    for (let i = 0; i < u8.length; i += 3) {
      const n = (u8[i] << 16) | ((u8[i + 1] || 0) << 8) | (u8[i + 2] || 0);
      s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < u8.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < u8.length ? B64[n & 63] : "=");
    }
    return url ? s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : s;
  }
  function fromB64(s) {
    s = String(s).replace(/-/g, "+").replace(/_/g, "/").replace(/[^A-Za-z0-9+/]/g, "");
    const out = [];
    for (let i = 0; i < s.length; i += 4) {
      const c = [0, 1, 2, 3].map((k) => (i + k < s.length ? B64.indexOf(s[i + k]) : -1));
      const n = (c[0] << 18) | (c[1] << 12) | ((c[2] < 0 ? 0 : c[2]) << 6) | (c[3] < 0 ? 0 : c[3]);
      out.push((n >> 16) & 255); if (c[2] >= 0) out.push((n >> 8) & 255); if (c[3] >= 0) out.push(n & 255);
    }
    return out;
  }
  class Buffer extends Uint8Array {
    static from(x, enc) {
      if (typeof x === "string") {
        enc = (enc || "utf8").toLowerCase();
        if (enc === "hex") { const a = []; for (let i = 0; i + 1 < x.length; i += 2) { const b = parseInt(x.substr(i, 2), 16); if (isNaN(b)) break; a.push(b); } return new Buffer(a); }
        if (enc === "base64" || enc === "base64url") return new Buffer(fromB64(x));
        if (enc === "latin1" || enc === "binary" || enc === "ascii") return new Buffer(Array.from(x, (c) => c.charCodeAt(0) & 255));
        return new Buffer(te.encode(x));
      }
      if (x instanceof ArrayBuffer) return new Buffer(new Uint8Array(x));
      if (ArrayBuffer.isView(x)) return new Buffer(new Uint8Array(x.buffer, x.byteOffset, x.byteLength));
      return new Buffer(Array.from(x || []));
    }
    static alloc(n, fill) { const b = new Buffer(n); if (fill !== undefined) b.fill(typeof fill === "string" ? fill.charCodeAt(0) : fill); return b; }
    static allocUnsafe(n) { return new Buffer(n); }
    static isBuffer(x) { return x instanceof Buffer; }
    static byteLength(s, enc) { return typeof s === "string" ? Buffer.from(s, enc).length : s.byteLength; }
    static concat(list, total) {
      const n = total !== undefined ? total : list.reduce((a, b) => a + b.length, 0);
      const out = new Buffer(n); let o = 0;
      for (const b of list) { if (o >= n) break; out.set(b.subarray(0, n - o), o); o += b.length; }
      return out;
    }
    static compare(a, b) { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return a.length === b.length ? 0 : a.length < b.length ? -1 : 1; }
    toString(enc, start, end) {
      const u = this.subarray(start || 0, end === undefined ? this.length : end);
      enc = (enc || "utf8").toLowerCase();
      if (enc === "hex") return Array.from(u, (b) => b.toString(16).padStart(2, "0")).join("");
      if (enc === "base64") return toB64(u, false);
      if (enc === "base64url") return toB64(u, true);
      if (enc === "latin1" || enc === "binary" || enc === "ascii") return Array.from(u, (b) => String.fromCharCode(b)).join("");
      return td.decode(u);
    }
    toJSON() { return { type: "Buffer", data: Array.from(this) }; }
    equals(o) { return Buffer.compare(this, o) === 0; }
    compare(o) { return Buffer.compare(this, o); }
    write(s, off) { const b = Buffer.from(s); this.set(b.subarray(0, this.length - (off || 0)), off || 0); return Math.min(b.length, this.length - (off || 0)); }
    slice(s, e) { return this.subarray(s, e); }
    subarray(s, e) { const u = Uint8Array.prototype.subarray.call(this, s, e); return new Buffer(u.buffer, u.byteOffset, u.length); }
    _dv() { return new DataView(this.buffer, this.byteOffset, this.byteLength); }
    readUInt8(o = 0) { return this._dv().getUint8(o); }
    readInt8(o = 0) { return this._dv().getInt8(o); }
    writeUInt8(v, o = 0) { this._dv().setUint8(o, v); return o + 1; }
    writeInt8(v, o = 0) { this._dv().setInt8(o, v); return o + 1; }
  }
  for (const [n, get, set, size] of [["UInt16", "getUint16", "setUint16", 2], ["Int16", "getInt16", "setInt16", 2], ["UInt32", "getUint32", "setUint32", 4], ["Int32", "getInt32", "setInt32", 4],
    ["BigUInt64", "getBigUint64", "setBigUint64", 8], ["BigInt64", "getBigInt64", "setBigInt64", 8], ["Float", "getFloat32", "setFloat32", 4], ["Double", "getFloat64", "setFloat64", 8]]) {
    for (const [suffix, little] of [["BE", false], ["LE", true]]) {
      Buffer.prototype["read" + n + suffix] = function (o = 0) { return this._dv()[get](o, little); };
      Buffer.prototype["write" + n + suffix] = function (v, o = 0) { this._dv()[set](o, v, little); return o + size; };
      if (n.startsWith("UInt")) {
        Buffer.prototype["readUint" + n.slice(4) + suffix] = Buffer.prototype["read" + n + suffix];
        Buffer.prototype["writeUint" + n.slice(4) + suffix] = Buffer.prototype["write" + n + suffix];
      }
    }
  }
  Object.defineProperty(Buffer, "name", { value: "Buffer" });

  /* --- sync hashes: sha1, sha256, sha224, sha512, sha384, md5 --- */
  const K256 = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  function padMsg(m, blockBytes, lenBytes, little) {
    const bitLen = m.length * 8, total = Math.ceil((m.length + 1 + lenBytes) / blockBytes) * blockBytes;
    const p = new Uint8Array(total); p.set(m); p[m.length] = 0x80;
    for (let i = 0; i < 8; i++) { const byte = Math.floor(bitLen / Math.pow(2, 8 * i)) & 255; if (little) p[m.length + (total - m.length) - 8 + i] = byte; else p[total - 1 - i] = byte; }
    return p;
  }
  function sha256(m, is224) {
    const H = is224 ? [0xc1059ed8, 0x367cd507, 0x3070dd17, 0xf70e5939, 0xffc00b31, 0x68581511, 0x64f98fa7, 0xbefa4fa4] : [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const p = padMsg(m, 64, 8), W = new Uint32Array(64);
    for (let o = 0; o < p.length; o += 64) {
      for (let i = 0; i < 16; i++) W[i] = (p[o + 4 * i] << 24) | (p[o + 4 * i + 1] << 16) | (p[o + 4 * i + 2] << 8) | p[o + 4 * i + 3];
      for (let i = 16; i < 64; i++) {
        const a = W[i - 15], b = W[i - 2];
        const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3), s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7)), ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K256[i] + W[i]) | 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10)), maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0; H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    const out = new Uint8Array(32); H.forEach((x, i) => { out[4 * i] = x >>> 24; out[4 * i + 1] = (x >>> 16) & 255; out[4 * i + 2] = (x >>> 8) & 255; out[4 * i + 3] = x & 255; });
    return is224 ? out.subarray(0, 28) : out;
  }
  function sha1(m) {
    const H = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0], p = padMsg(m, 64, 8), W = new Int32Array(80);
    for (let o = 0; o < p.length; o += 64) {
      for (let i = 0; i < 16; i++) W[i] = (p[o + 4 * i] << 24) | (p[o + 4 * i + 1] << 16) | (p[o + 4 * i + 2] << 8) | p[o + 4 * i + 3];
      for (let i = 16; i < 80; i++) { const x = W[i - 3] ^ W[i - 8] ^ W[i - 14] ^ W[i - 16]; W[i] = (x << 1) | (x >>> 31); }
      let [a, b, c, d, e] = H;
      for (let i = 0; i < 80; i++) {
        const f = i < 20 ? (b & c) | (~b & d) : i < 40 ? b ^ c ^ d : i < 60 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d;
        const k = i < 20 ? 0x5a827999 : i < 40 ? 0x6ed9eba1 : i < 60 ? 0x8f1bbcdc : 0xca62c1d6;
        const t = (((a << 5) | (a >>> 27)) + f + e + k + W[i]) | 0;
        e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = t;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0; H[4] = (H[4] + e) | 0;
    }
    const out = new Uint8Array(20); H.forEach((x, i) => { out[4 * i] = x >>> 24; out[4 * i + 1] = (x >>> 16) & 255; out[4 * i + 2] = (x >>> 8) & 255; out[4 * i + 3] = x & 255; });
    return out;
  }
  const K512 = ["428a2f98d728ae22", "7137449123ef65cd", "b5c0fbcfec4d3b2f", "e9b5dba58189dbbc", "3956c25bf348b538", "59f111f1b605d019", "923f82a4af194f9b", "ab1c5ed5da6d8118", "d807aa98a3030242", "12835b0145706fbe", "243185be4ee4b28c", "550c7dc3d5ffb4e2", "72be5d74f27b896f", "80deb1fe3b1696b1", "9bdc06a725c71235", "c19bf174cf692694", "e49b69c19ef14ad2", "efbe4786384f25e3", "0fc19dc68b8cd5b5", "240ca1cc77ac9c65", "2de92c6f592b0275", "4a7484aa6ea6e483", "5cb0a9dcbd41fbd4", "76f988da831153b5", "983e5152ee66dfab", "a831c66d2db43210", "b00327c898fb213f", "bf597fc7beef0ee4", "c6e00bf33da88fc2", "d5a79147930aa725", "06ca6351e003826f", "142929670a0e6e70", "27b70a8546d22ffc", "2e1b21385c26c926", "4d2c6dfc5ac42aed", "53380d139d95b3df", "650a73548baf63de", "766a0abb3c77b2a8", "81c2c92e47edaee6", "92722c851482353b", "a2bfe8a14cf10364", "a81a664bbc423001", "c24b8b70d0f89791", "c76c51a30654be30", "d192e819d6ef5218", "d69906245565a910", "f40e35855771202a", "106aa07032bbd1b8", "19a4c116b8d2d0c8", "1e376c085141ab53", "2748774cdf8eeb99", "34b0bcb5e19b48a8", "391c0cb3c5c95a63", "4ed8aa4ae3418acb", "5b9cca4f7763e373", "682e6ff3d6b2b8a3", "748f82ee5defb2fc", "78a5636f43172f60", "84c87814a1f0ab72", "8cc702081a6439ec", "90befffa23631e28", "a4506cebde82bde9", "bef9a3f7b2c67915", "c67178f2e372532b", "ca273eceea26619c", "d186b8c721c0c207", "eada7dd6cde0eb1e", "f57d4f7fee6ed178", "06f067aa72176fba", "0a637dc5a2c898a6", "113f9804bef90dae", "1b710b35131c471b", "28db77f523047d84", "32caab7b40c72493", "3c9ebe0a15c9bebc", "431d67c49c100d4c", "4cc5d4becb3e42b6", "597f299cfc657e2a", "5fcb6fab3ad6faec", "6c44198c4a475817"];
  let K512n = null;
  function sha512(m, is384) {
    const M = (1n << 64n) - 1n;
    if (!K512n) K512n = K512.map((h) => BigInt("0x" + h));
    const H = (is384 ? ["cbbb9d5dc1059ed8", "629a292a367cd507", "9159015a3070dd17", "152fecd8f70e5939", "67332667ffc00b31", "8eb44a8768581511", "db0c2e0d64f98fa7", "47b5481dbefa4fa4"] : ["6a09e667f3bcc908", "bb67ae8584caa73b", "3c6ef372fe94f82b", "a54ff53a5f1d36f1", "510e527fade682d1", "9b05688c2b3e6c1f", "1f83d9abfb41bd6b", "5be0cd19137e2179"]).map((h) => BigInt("0x" + h));
    const rot = (x, n) => ((x >> n) | (x << (64n - n))) & M;
    const p = padMsg(m, 128, 16), W = new Array(80);
    for (let o = 0; o < p.length; o += 128) {
      for (let i = 0; i < 16; i++) { let x = 0n; for (let k = 0; k < 8; k++) x = (x << 8n) | BigInt(p[o + 8 * i + k]); W[i] = x; }
      for (let i = 16; i < 80; i++) {
        const s0 = rot(W[i - 15], 1n) ^ rot(W[i - 15], 8n) ^ (W[i - 15] >> 7n), s1 = rot(W[i - 2], 19n) ^ rot(W[i - 2], 61n) ^ (W[i - 2] >> 6n);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) & M;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 80; i++) {
        const t1 = (h + (rot(e, 14n) ^ rot(e, 18n) ^ rot(e, 41n)) + ((e & f) ^ (~e & M & g)) + K512n[i] + W[i]) & M;
        const t2 = ((rot(a, 28n) ^ rot(a, 34n) ^ rot(a, 39n)) + ((a & b) ^ (a & c) ^ (b & c))) & M;
        h = g; g = f; f = e; e = (d + t1) & M; d = c; c = b; b = a; a = (t1 + t2) & M;
      }
      [a, b, c, d, e, f, g, h].forEach((x, i) => { H[i] = (H[i] + x) & M; });
    }
    const out = new Uint8Array(64);
    H.forEach((x, i) => { for (let k = 0; k < 8; k++) out[8 * i + k] = Number((x >> BigInt(56 - 8 * k)) & 255n); });
    return is384 ? out.subarray(0, 48) : out;
  }
  function md5(m) {
    const S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
    const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0);
    const H = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476], p = padMsg(m, 64, 8, true);
    for (let o = 0; o < p.length; o += 64) {
      const X = []; for (let i = 0; i < 16; i++) X[i] = p[o + 4 * i] | (p[o + 4 * i + 1] << 8) | (p[o + 4 * i + 2] << 16) | (p[o + 4 * i + 3] << 24);
      let [a, b, c, d] = H;
      for (let i = 0; i < 64; i++) {
        let f, g;
        if (i < 16) { f = (b & c) | (~b & d); g = i; } else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; } else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; } else { f = c ^ (b | ~d); g = (7 * i) % 16; }
        const t = d; d = c; c = b;
        const x = (a + f + K[i] + X[g]) | 0; b = (b + ((x << S[i]) | (x >>> (32 - S[i])))) | 0; a = t;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    }
    const out = new Uint8Array(16); H.forEach((x, i) => { for (let k = 0; k < 4; k++) out[4 * i + k] = (x >>> (8 * k)) & 255; });
    return out;
  }
  const HASHES = { sha256: [sha256, 64], sha224: [(m) => sha256(m, true), 64], sha1: [sha1, 64], sha512: [sha512, 128], sha384: [(m) => sha512(m, true), 128], md5: [md5, 64] };
  const algo = (name) => {
    const k = String(name).toLowerCase().replace(/-/g, "");
    if (!HASHES[k]) throw new Error("Digest method not supported in the browser runner: " + name);
    return HASHES[k];
  };
  const bytes = (x, enc) => (typeof x === "string" ? Buffer.from(x, enc) : x instanceof ArrayBuffer ? new Uint8Array(x) : ArrayBuffer.isView(x) ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : Buffer.from(String(x)));
  const concatU8 = (parts) => { const n = parts.reduce((a, b) => a + b.length, 0), o = new Uint8Array(n); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; };
  const finish = (u8, enc) => { const b = Buffer.from(u8); return enc ? b.toString(enc) : b; };
  function hmacRaw(name, key, msg) {
    const [h, bs] = algo(name);
    let k = bytes(key); if (k.length > bs) k = h(k);
    const kp = new Uint8Array(bs); kp.set(k);
    const ip = kp.map((x) => x ^ 0x36), op = kp.map((x) => x ^ 0x5c);
    return h(concatU8([op, h(concatU8([ip, msg]))]));
  }
  function makeHash(name, key) {
    algo(name);
    const parts = [];
    let done = false;
    const obj = {
      update(d, enc) { if (done) throw new Error("Digest already called"); parts.push(bytes(d, enc)); return obj; },
      digest(enc) { if (done) throw new Error("Digest already called"); done = true; const m = concatU8(parts); return finish(key === undefined ? algo(name)[0](m) : hmacRaw(name, key, m), enc); },
      copy() { const c = makeHash(name, key); parts.forEach((p) => c.update(p)); return c; },
    };
    return obj;
  }
  function pbkdf2Sync(pw, salt, iter, keylen, digest) {
    const P = bytes(pw), S = bytes(salt), [, bs] = algo(digest || "sha1"), hl = algo(digest || "sha1")[0](new Uint8Array(0)).length;
    void bs;
    const out = new Uint8Array(keylen);
    for (let blk = 1, off = 0; off < keylen; blk++, off += hl) {
      const ib = new Uint8Array([blk >>> 24, (blk >>> 16) & 255, (blk >>> 8) & 255, blk & 255]);
      let u = hmacRaw(digest || "sha1", P, concatU8([S, ib])); const t = Uint8Array.from(u);
      for (let i = 1; i < iter; i++) { u = hmacRaw(digest || "sha1", P, u); for (let j = 0; j < t.length; j++) t[j] ^= u[j]; }
      out.set(t.subarray(0, Math.min(hl, keylen - off)), off);
    }
    return Buffer.from(out);
  }
  const randomBytes = (n, cb) => { const b = Buffer.alloc(n); if (_getRandomValues) for (let i = 0; i < n; i += 65536) _getRandomValues(b.subarray(i, Math.min(n, i + 65536))); if (typeof cb === "function") { queueMicrotask(() => cb(null, b)); return undefined; } return b; };
  const cryptoMod = {
    createHash: (n) => makeHash(n),
    createHmac: (n, key) => makeHash(n, key),
    timingSafeEqual: (a, b) => {
      if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b)) throw new TypeError('The "buf1" and "buf2" arguments must be Buffer, TypedArray or DataView');
      const x = bytes(a), y = bytes(b);
      if (x.length !== y.length) { const e = new RangeError("Input buffers must have the same byte length"); e.code = "ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH"; throw e; }
      let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i]; return d === 0;
    },
    randomBytes,
    randomInt: (a, b) => { if (b === undefined) { b = a; a = 0; } const r = new Uint32Array(1); _getRandomValues && _getRandomValues(r); return a + (r[0] % (b - a)); },
    randomUUID: () => (G.crypto && G.crypto.randomUUID ? G.crypto.randomUUID() : "00000000-0000-4000-8000-000000000000"),
    pbkdf2Sync,
    pbkdf2: (pw, salt, it, len, dg, cb) => { try { const r = pbkdf2Sync(pw, salt, it, len, dg); queueMicrotask(() => cb(null, r)); } catch (e) { queueMicrotask(() => cb(e)); } },
    getHashes: () => Object.keys(HASHES),
    webcrypto: G.crypto, subtle: G.crypto && G.crypto.subtle,
    getRandomValues: (a) => (_getRandomValues ? _getRandomValues(a) : a),
  };
  const assertMod = (() => {
    class AssertionError extends Error { constructor(m) { super(m); this.name = "AssertionError"; this.code = "ERR_ASSERTION"; } }
    const fail = (m, d) => { throw m instanceof Error ? m : new AssertionError(m || d); };
    const ok = (v, m) => { if (!v) fail(m, "The expression evaluated to a falsy value:\n\n  assert.ok(" + inspect(v) + ")\n"); };
    return Object.assign(ok, {
      ok, AssertionError,
      equal: (a, b, m) => { if (!(a == b)) fail(m, `${inspect(a)} == ${inspect(b)}`); },
      notEqual: (a, b, m) => { if (a == b) fail(m, `${inspect(a)} != ${inspect(b)}`); },
      strictEqual: (a, b, m) => { if (!Object.is(a, b)) fail(m, `Expected values to be strictly equal:\n\n${inspect(a)} !== ${inspect(b)}\n`); },
      notStrictEqual: (a, b, m) => { if (Object.is(a, b)) fail(m, `Expected "actual" to be strictly unequal to: ${inspect(b)}`); },
      deepStrictEqual: (a, b, m) => { if (!deepEqual(a, b)) fail(m, `Expected values to be strictly deep-equal:\n${inspect(a)}\n\nshould equal\n\n${inspect(b)}`); },
      deepEqual: (a, b, m) => { if (!deepEqual(a, b)) fail(m, `Expected values to be loosely deep-equal:\n${inspect(a)}\n\nshould loosely deep-equal\n\n${inspect(b)}`); },
      notDeepStrictEqual: (a, b, m) => { if (deepEqual(a, b)) fail(m, "Expected \"actual\" not to be strictly deep-equal to: " + inspect(b)); },
      throws: (fn, exp, m) => { try { fn(); } catch (e) { if (exp instanceof RegExp && !exp.test(String(e && e.message || e))) fail(m, "The error message does not match"); if (typeof exp === "function" && exp.prototype !== undefined && !(e instanceof exp)) fail(m, "The error is not an instance of " + exp.name); return; } fail(typeof exp === "string" ? exp : m, "Missing expected exception."); },
      doesNotThrow: (fn, m) => { try { fn(); } catch (e) { fail(m, "Got unwanted exception.\nActual message: \"" + (e && e.message) + "\""); } },
      rejects: async (p, exp, m) => { try { await (typeof p === "function" ? p() : p); } catch (e) { return; } fail(m, "Missing expected rejection."); },
      match: (s, re, m) => { if (!re.test(s)) fail(m, `The input did not match the regular expression ${re}. Input:\n\n${inspect(s)}\n`); },
      fail: (m) => fail(m, "Failed"),
    });
  })();
  const utilMod = {
    inspect: (v, o) => inspect(v, Object.assign({ depth: 2 }, o || {})), format: (...a) => format(a, { depth: 2 }),
    isDeepStrictEqual: (a, b) => deepEqual(a, b),
    promisify: (fn) => (...a) => new Promise((res, rej) => fn(...a, (e, v) => (e ? rej(e) : res(v)))),
    types: { isPromise: (x) => _toStr.call(x) === "[object Promise]", isDate: (x) => x instanceof Date, isRegExp: (x) => x instanceof RegExp },
    TextEncoder, TextDecoder,
  };
  const eventsMod = (() => {
    class EventEmitter {
      constructor() { this._ev = new Map(); }
      on(n, f) { if (!this._ev.has(n)) this._ev.set(n, []); this._ev.get(n).push(f); return this; }
      addListener(n, f) { return this.on(n, f); }
      once(n, f) { const w = (...a) => { this.off(n, w); f.apply(this, a); }; w.listener = f; return this.on(n, w); }
      off(n, f) { const l = this._ev.get(n); if (l) { const i = l.findIndex((x) => x === f || x.listener === f); if (i >= 0) l.splice(i, 1); } return this; }
      removeListener(n, f) { return this.off(n, f); }
      removeAllListeners(n) { if (n === undefined) this._ev.clear(); else this._ev.delete(n); return this; }
      emit(n, ...a) { const l = this._ev.get(n); if (!l || !l.length) { if (n === "error") throw a[0] instanceof Error ? a[0] : new Error("Unhandled error. (" + inspect(a[0]) + ")"); return false; } for (const f of l.slice()) f.apply(this, a); return true; }
      listenerCount(n) { return (this._ev.get(n) || []).length; }
    }
    EventEmitter.EventEmitter = EventEmitter;
    return EventEmitter;
  })();
  const pathMod = (() => {
    const normalize = (p) => {
      const abs = p.startsWith("/"), parts = [];
      for (const s of p.split("/")) { if (!s || s === ".") continue; if (s === "..") { if (parts.length && parts[parts.length - 1] !== "..") parts.pop(); else if (!abs) parts.push(".."); } else parts.push(s); }
      const r = (abs ? "/" : "") + parts.join("/"); return r || (abs ? "/" : ".");
    };
    const m = {
      sep: "/", delimiter: ":", normalize,
      join: (...a) => normalize(a.filter((x) => x !== "").join("/") || "."),
      resolve: (...a) => { let r = ""; for (const p of a) r = p.startsWith("/") ? p : r + "/" + p; return normalize(r.startsWith("/") ? r : "/" + r); },
      basename: (p, ext) => { let b = p.replace(/\/+$/, "").split("/").pop(); if (ext && b.endsWith(ext)) b = b.slice(0, -ext.length); return b; },
      dirname: (p) => { const s = p.replace(/\/+$/, ""); const i = s.lastIndexOf("/"); return i < 0 ? "." : i === 0 ? "/" : s.slice(0, i); },
      extname: (p) => { const b = p.split("/").pop(); const i = b.lastIndexOf("."); return i <= 0 ? "" : b.slice(i); },
      isAbsolute: (p) => p.startsWith("/"),
      relative: (a, b) => { const x = m.resolve(a).split("/").filter(Boolean), y = m.resolve(b).split("/").filter(Boolean); let i = 0; while (i < x.length && x[i] === y[i]) i++; return [...Array(x.length - i).fill(".."), ...y.slice(i)].join("/"); },
    };
    m.posix = m; return m;
  })();
  const netMod = (() => {
    const V4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]\d|\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]\d|\d)){3}$/;
    const isIPv4 = (s) => typeof s === "string" && V4.test(s);
    const v6canon = (s) => {
      if (typeof s !== "string" || !s.includes(":") || /[\[\]\/\s@?#]/.test(s)) return null;
      const bare = s.split("%")[0];
      try { return new URL("http://[" + bare + "]/").hostname.slice(1, -1); } catch (e) { return null; }
    };
    const isIPv6 = (s) => v6canon(s) !== null;
    const isIP = (s) => (isIPv4(s) ? 4 : isIPv6(s) ? 6 : 0);
    const v4n = (s) => s.split(".").reduce((n, o) => n * 256n + BigInt(+o), 0n);
    const v6n = (s) => {
      let c = v6canon(s); if (c === null) return null;
      const m = c.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
      if (m) { const x = Number(v4n(m[2])); c = m[1] + (x >>> 16).toString(16) + ":" + (x & 65535).toString(16); }
      let [h, t] = c.split("::"); const hp = h ? h.split(":") : [], tp = t !== undefined ? (t ? t.split(":") : []) : [];
      const parts = t !== undefined ? [...hp, ...Array(8 - hp.length - tp.length).fill("0"), ...tp] : hp;
      return parts.reduce((n, x) => (n << 16n) + BigInt(parseInt(x || "0", 16)), 0n);
    };
    const MAPPED = 0xffffn << 32n;
    const toKey = (addr, type) => {
      const t = String(type || (isIPv6(addr) && !isIPv4(addr) ? "ipv6" : "ipv4")).toLowerCase();
      if (t === "ipv4") { if (!isIPv4(addr)) throw new TypeError("Invalid IPv4 address: " + addr); return { fam: 4, n: v4n(addr) }; }
      const n = v6n(addr); if (n === null) throw new TypeError("Invalid IPv6 address: " + addr);
      return { fam: 6, n };
    };
    class BlockList {
      constructor() { this._r = []; }
      addAddress(a, type) { const k = toKey(a, type); this._r.push({ fam: k.fam, lo: k.n, hi: k.n, text: `Address: IPv${k.fam} ${a}` }); }
      addRange(a, b, type) { const x = toKey(a, type), y = toKey(b, type); this._r.push({ fam: x.fam, lo: x.n, hi: y.n, text: `Range: IPv${x.fam} ${a}-${b}` }); }
      addSubnet(net, prefix, type) {
        const k = toKey(net, type), bits = BigInt(k.fam === 4 ? 32 : 128), p = BigInt(prefix);
        const mask = ((1n << bits) - 1n) ^ ((1n << (bits - p)) - 1n);
        this._r.push({ fam: k.fam, lo: k.n & mask, hi: (k.n & mask) | ((1n << (bits - p)) - 1n), text: `Subnet: IPv${k.fam} ${net}/${prefix}` });
      }
      check(addr, type) {
        let k; try { k = toKey(addr, type); } catch (e) { return false; }
        const cands = [k];
        if (k.fam === 6 && (k.n >> 32n) === 0xffffn) cands.push({ fam: 4, n: k.n & 0xffffffffn });
        if (k.fam === 4) cands.push({ fam: 6, n: MAPPED | k.n });
        return this._r.some((r) => cands.some((c) => c.fam === r.fam && c.n >= r.lo && c.n <= r.hi));
      }
      get rules() { return this._r.map((r) => r.text).reverse(); }
    }
    const unavailable = (name) => () => { throw new Error("net." + name + " is not available in the in-browser runner (no sockets here)"); };
    return { isIP, isIPv4, isIPv6, BlockList, createServer: unavailable("createServer"), connect: unavailable("connect"), createConnection: unavailable("createConnection"), Socket: unavailable("Socket") };
  })();
  const MODULES = { crypto: cryptoMod, util: utilMod, assert: assertMod, "assert/strict": assertMod, events: eventsMod, path: pathMod, buffer: { Buffer }, timers: {}, net: netMod };
  function requireShim(name) {
    const n = String(name).replace(/^node:/, "");
    if (n === "timers") return { setTimeout: G.setTimeout, setInterval: G.setInterval, clearTimeout: G.clearTimeout, clearInterval: G.clearInterval, setImmediate: G.setImmediate };
    if (_hasOwn.call(MODULES, n)) return MODULES[n];
    const e = new Error(`Cannot find module '${name}' (the in-browser runner has crypto, util, assert, events, path, net and buffer; network, files and processes are not available here)`);
    e.code = "MODULE_NOT_FOUND"; throw e;
  }

  /* ---------------- timers (tracked so exec waits for pending callbacks, like node) ---------------- */
  const pending = new Set();
  let onAsyncError = null;
  const guard = (fn, args) => { try { if (typeof fn === "function") fn(...args); } catch (e) { if (onAsyncError) onAsyncError(e); } };
  function setTimeoutShim(fn, ms, ...args) { const id = _setTimeout(() => { pending.delete(id); guard(fn, args); }, ms); pending.add(id); return id; }
  function setIntervalShim(fn, ms, ...args) { const id = _setInterval(() => guard(fn, args), Math.max(ms | 0, 1)); pending.add(id); return id; }
  function clearShim(id) { pending.delete(id); _clearTimeout(id); _clearInterval(id); }
  const setImmediateShim = (fn, ...args) => setTimeoutShim(fn, 0, ...args);

  /* Web Crypto with in-flight promises tracked, so exec waits for crypto.subtle results like node does. */
  let inflight = 0;
  const track = (p) => { if (p && typeof p.then === "function") { inflight++; p.then(() => inflight--, () => inflight--); } return p; };
  const realSubtle = G.crypto && G.crypto.subtle;
  const subtleShim = realSubtle ? new Proxy(realSubtle, {
    get(t, k) { const v = t[k]; return typeof v === "function" ? (...a) => track(v.apply(t, a)) : v; },
  }) : undefined;
  const cryptoGlobal = {
    getRandomValues: (a) => (_getRandomValues ? _getRandomValues(a) : a),
    randomUUID: () => (G.crypto && G.crypto.randomUUID ? G.crypto.randomUUID() : "00000000-0000-4000-8000-000000000000"),
    subtle: subtleShim,
  };
  cryptoMod.webcrypto = cryptoGlobal; cryptoMod.subtle = subtleShim;
  const randomUUIDReal = G.crypto && G.crypto.randomUUID ? G.crypto.randomUUID.bind(G.crypto) : null;
  cryptoGlobal.randomUUID = cryptoMod.randomUUID = () => (randomUUIDReal ? randomUUIDReal() : "00000000-0000-4000-8000-000000000000");

  /* ---------------- lock down the worker scope ---------------- */
  const BLOCK = ["fetch", "XMLHttpRequest", "WebSocket", "WebSocketStream", "EventSource", "WebTransport", "indexedDB", "caches", "importScripts",
    "Worker", "SharedWorker", "BroadcastChannel", "MessageChannel", "postMessage", "close", "cookieStore", "fetchLater", "Request", "Response",
    "FileReaderSync", "requestAnimationFrame", "onmessage", "storageManager", "IDBFactory", "CacheStorage", "Notification", "ServiceWorker"];
  function lock(name, value) {
    for (let p = G; p; p = Object.getPrototypeOf(p)) {
      try { const d = Object.getOwnPropertyDescriptor(p, name); if (d && d.configurable) delete p[name]; } catch (e) { /* not deletable */ }
    }
    try { Object.defineProperty(G, name, { value, writable: true, configurable: true, enumerable: false }); } catch (e) { /* not definable */ }
  }
  function install() {
    for (const n of BLOCK) lock(n, undefined);
    try {
      const nav = G.navigator;
      if (nav) for (const n of ["sendBeacon", "serviceWorker", "storage", "locks", "connection", "permissions"]) {
        for (let p = nav; p; p = Object.getPrototypeOf(p)) { try { const d = Object.getOwnPropertyDescriptor(p, n); if (d && d.configurable) delete p[n]; } catch (e) { /* skip */ } }
      }
    } catch (e) { /* navigator is optional */ }
    lock("console", consoleShim);
    lock("process", processShim);
    lock("require", requireShim);
    lock("Buffer", Buffer);
    lock("crypto", cryptoGlobal);
    lock("setTimeout", setTimeoutShim); lock("setInterval", setIntervalShim);
    lock("clearTimeout", clearShim); lock("clearInterval", clearShim);
    lock("setImmediate", setImmediateShim); lock("clearImmediate", clearShim);
    lock("global", G);
    lock("module", { exports: {} }); lock("exports", G.module.exports);
    lock("__filename", "/main.js"); lock("__dirname", "/");
  }

  /* ---------------- running ---------------- */
  // Lone surrogates print as U+FFFD, like node writing UTF-8 to a pipe.
  const wellFormed = (x) => (typeof x.toWellFormed === "function" ? x.toWellFormed() : x);
  const tick = () => new Promise((r) => _setTimeout(r, 0));
  class UserSyntaxError { constructor(text) { this.text = text; } }
  /* Line and column of a syntax error: a throwaway nested worker reports them in its error event. */
  function syntaxPos(code) {
    return new Promise((resolve) => {
      let w, url, t;
      const done = (v) => { clearTimeoutSafe(t); try { w && w.terminate(); } catch (e) { /* gone */ } try { url && _revoke(url); } catch (e) { /* gone */ } resolve(v); };
      const clearTimeoutSafe = (x) => { if (x) _clearTimeout(x); };
      try {
        url = _createObjectURL(new _Blob([code], { type: "text/javascript" }));
        w = new _Worker(url);
        w.onerror = (e) => { e.preventDefault(); done(e.lineno ? { line: e.lineno, col: e.colno } : null); };
        t = _setTimeout(() => done(null), 1500);
      } catch (e) { done(null); }
    });
  }
  async function loadUser(code) {
    let syn = null;
    try { new _Function(code); } catch (e) { if (e instanceof SyntaxError) syn = e; }
    if (!syn) {
      blobUrl = _createObjectURL(new _Blob([code + "\n//# sourceURL=" + FILE + "\n"], { type: "text/javascript" }));
      try { _importScripts(blobUrl); }
      catch (e) { if (e instanceof SyntaxError && /Failed to execute 'importScripts'/.test(e.message)) syn = e; else throw e; }
      finally { _revoke(blobUrl); }
    }
    if (!syn) return;
    const msg = "SyntaxError: " + String(syn.message).replace(/^Failed to execute 'importScripts' on 'WorkerGlobalScope': /, "");
    const pos = _Worker ? await syntaxPos(code) : null;
    if (!pos) throw new UserSyntaxError(msg);
    const src = code.split("\n")[pos.line - 1] || "";
    throw new UserSyntaxError(`${FILE}:${pos.line}\n${src}\n${" ".repeat(Math.max(0, pos.col - 1))}^\n\n${msg}`);
  }
  function splitArgs(t) {
    const m = t.trim().match(/^expect\(([\s\S]*)\)\s*;?$/); if (!m) return null;
    const s = m[1]; let d = 0, q = null;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) { if (c === "\\") i++; else if (c === q) q = null; continue; }
      if (c === "'" || c === '"' || c === "`") q = c; else if ("([{".includes(c)) d++; else if (")]}".includes(c)) d--; else if (c === "," && d === 0) return [s.slice(0, i).trim(), s.slice(i + 1).trim()];
    }
    return null;
  }
  const isThenable = (x) => x !== null && (typeof x === "object" || typeof x === "function") && typeof x.then === "function" && _toStr.call(x) === "[object Promise]";

  async function runExec(code) {
    FILE = "main.js"; depth = 2; breakLength = 80;
    let rc = 0, exited = false;
    const fatal = (e) => {
      if (exited) return;
      if (e instanceof ExitSignal) { rc = Number(e.code) || 0; exited = true; return; }
      if (e instanceof UserSyntaxError) { w2(e.text + "\n"); rc = 1; exited = true; return; }
      w2(uncaught(e) + "\n"); rc = 1; exited = true;
    };
    onAsyncError = fatal;
    G.addEventListener("unhandledrejection", (ev) => { ev.preventDefault(); fatal(ev.reason); });
    G.addEventListener("error", (ev) => { ev.preventDefault(); fatal(ev.error !== undefined ? ev.error : new Error(ev.message)); });
    try { await loadUser(code); } catch (e) { fatal(e); }
    for (let i = 0; i < 3 && !exited; i++) await tick();
    while (!exited && (pending.size || inflight > 0)) { await new Promise((r) => _setTimeout(r, 4)); }
    for (let i = 0; i < 2 && !exited; i++) await tick();
    if (!exited && processShim.exitCode) rc = Number(processShim.exitCode) || 0;
    return { stdout: wellFormed(stdout.slice(-20000)), stderr: wellFormed(stderr.slice(-6000)), code: rc };
  }

  async function runTests(code, tests) {
    FILE = "solution.js"; depth = 4; breakLength = 200;
    const fmt = (v) => { const s = inspect(v, { depth: 4, breakLength: 200 }); return s.length > 300 ? s.slice(0, 300) + "..." : s; };
    onAsyncError = () => { };
    G.addEventListener("unhandledrejection", (ev) => ev.preventDefault());
    G.addEventListener("error", (ev) => ev.preventDefault());
    try { await loadUser(code); }
    catch (e) {
      if (e instanceof UserSyntaxError) return { fatal: e.text, stdout };
      const text = e instanceof ExitSignal ? "process.exit(" + e.code + ") called while loading the solution" : (e && e.stack ? errText(e, true) : String(e));
      return { fatal: text.split("\n").slice(0, 4).join("\n"), stdout };
    }
    const pre = stdout; const results = [];
    for (const t of tests) {
      stdout = ""; stderr = "";
      const rec = { test: t, ok: false }; const parts = splitArgs(t);
      try {
        if (parts) {
          let got = _geval("(" + parts[0] + ")"), exp = _geval("(" + parts[1] + ")");
          if (isThenable(got)) got = await got;
          if (isThenable(exp)) exp = await exp;
          rec.call = parts[0]; rec.got = fmt(got); rec.expected = fmt(exp); rec.ok = deepEqual(got, exp);
          if (!rec.ok) rec.error = "returned " + rec.got + ", expected " + rec.expected;
        } else {
          let r = _geval(t);
          if (isThenable(r)) r = await r;
          rec.ok = r !== false; if (!rec.ok) rec.error = "test returned false";
        }
      } catch (e) {
        if (e instanceof ExitSignal) rec.error = "process.exit(" + e.code + ") called";
        else rec.error = (e && e.name ? e.name + ": " : "") + (e && e.message || String(e));
      }
      const printed = stdout + stderr;
      if (printed) rec.stdout = printed.slice(-1500);
      results.push(rec);
    }
    return { results, stdout: pre.slice(-3000) };
  }

  G.addEventListener("message", async (ev) => {
    const m = ev.data || {};
    if (m.kind === "preload") { _post({ type: "started", id: m.id }); _post({ type: "result", id: m.id, result: true }); return; }
    install();
    _post({ type: "started", id: m.id });
    let result;
    try {
      result = m.kind === "test" ? await runTests(String(m.code || ""), Array.isArray(m.tests) ? m.tests : []) : await runExec(String(m.code || ""));
    } catch (e) {
      result = m.kind === "test" ? { fatal: String(e && e.message || e), stdout } : { stdout, stderr: stderr + String(e && e.message || e), code: 1 };
    }
    try { _post({ type: "result", id: m.id, result, dead: true }); }
    catch (e) { _post({ type: "result", id: m.id, result: JSON.parse(_stringify(result, (k, v) => (typeof v === "bigint" ? String(v) : v))), dead: true }); }
  }, { once: true });
})();
