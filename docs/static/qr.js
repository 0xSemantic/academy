/* qr.js: a small, dependency-free QR code encoder (byte mode, UTF-8, versions 1 to 40).
   window.QR.matrix(text, ecl) -> boolean[][] (true = dark, no quiet zone)
   window.QR.svg(text, opts)   -> "<svg ...>" string drawn as one run-length path. */
(function () {
  "use strict";
  // Per-version tables (index = version, 0 unused), order L, M, Q, H.
  var ECC_PER_BLOCK = [
    [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    [0, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [0, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]];
  var NUM_BLOCKS = [
    [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    [0, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    [0, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]];
  var ECL_INDEX = { L: 0, M: 1, Q: 2, H: 3 };
  var FORMAT_BITS = [1, 0, 3, 2]; // L, M, Q, H as written in the format info

  // GF(256) with primitive polynomial 0x11d.
  var EXP = new Array(512), LOG = new Array(256);
  for (var i = 0, v = 1; i < 255; i++) { EXP[i] = v; LOG[v] = i; v <<= 1; if (v & 256) v ^= 0x11d; }
  for (i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  function mul(a, b) { return a && b ? EXP[LOG[a] + LOG[b]] : 0; }

  function rsGenerator(n) { // coefficients, highest degree first, leading 1 included
    var g = [1];
    for (var i = 0; i < n; i++) {
      var next = new Array(g.length + 1).fill(0);
      for (var j = 0; j < g.length; j++) { next[j] ^= g[j]; next[j + 1] ^= mul(g[j], EXP[i]); }
      g = next;
    }
    return g;
  }
  function rsRemainder(data, gen) {
    var rem = new Array(gen.length - 1).fill(0);
    data.forEach(function (b) {
      var f = b ^ rem.shift(); rem.push(0);
      for (var j = 0; j < rem.length; j++) rem[j] ^= mul(gen[j + 1], f);
    });
    return rem;
  }

  function rawModules(ver) { // modules available for data + ecc bits
    var r = (16 * ver + 128) * ver + 64;
    if (ver >= 2) { var n = Math.floor(ver / 7) + 2; r -= (25 * n - 10) * n - 55; if (ver >= 7) r -= 36; }
    return r;
  }
  function dataCodewords(ver, e) { return Math.floor(rawModules(ver) / 8) - ECC_PER_BLOCK[e][ver] * NUM_BLOCKS[e][ver]; }
  function alignPositions(ver) {
    if (ver === 1) return [];
    var n = Math.floor(ver / 7) + 2, size = ver * 4 + 17;
    var step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
    var out = [6];
    for (var p = size - 7; out.length < n; p -= step) out.splice(1, 0, p);
    return out;
  }
  function utf8(text) {
    if (typeof TextEncoder !== "undefined") return Array.from(new TextEncoder().encode(text));
    return unescape(encodeURIComponent(text)).split("").map(function (c) { return c.charCodeAt(0); });
  }

  // Build data codewords, add ECC per block, interleave.
  function codewords(bytes, ver, e) {
    var bits = [];
    function put(val, len) { for (var i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); }
    put(4, 4); put(bytes.length, ver < 10 ? 8 : 16);
    bytes.forEach(function (b) { put(b, 8); });
    var cap = dataCodewords(ver, e) * 8;
    put(0, Math.min(4, cap - bits.length));
    put(0, (8 - bits.length % 8) % 8);
    for (var pad = 0xEC; bits.length < cap; pad ^= 0xEC ^ 0x11) put(pad, 8);
    var data = [];
    for (var i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));

    var nb = NUM_BLOCKS[e][ver], ecLen = ECC_PER_BLOCK[e][ver], raw = Math.floor(rawModules(ver) / 8);
    var shortCount = nb - raw % nb, shortData = Math.floor(raw / nb) - ecLen, gen = rsGenerator(ecLen);
    var blocks = [], eccs = [], k = 0;
    for (i = 0; i < nb; i++) {
      var d = data.slice(k, k += shortData + (i < shortCount ? 0 : 1));
      blocks.push(d); eccs.push(rsRemainder(d, gen));
    }
    var out = [];
    for (i = 0; i <= shortData; i++) blocks.forEach(function (b) { if (i < b.length) out.push(b[i]); });
    for (i = 0; i < ecLen; i++) eccs.forEach(function (c) { out.push(c[i]); });
    return out;
  }

  var MASKS = [
    function (x, y) { return (x + y) % 2 === 0; },
    function (x, y) { return y % 2 === 0; },
    function (x, y) { return x % 3 === 0; },
    function (x, y) { return (x + y) % 3 === 0; },
    function (x, y) { return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; },
    function (x, y) { return (x * y) % 2 + (x * y) % 3 === 0; },
    function (x, y) { return ((x * y) % 2 + (x * y) % 3) % 2 === 0; },
    function (x, y) { return ((x + y) % 2 + (x * y) % 3) % 2 === 0; }];

  function penalty(m) {
    var n = m.length, score = 0, dark = 0, lines = [];
    for (var y = 0; y < n; y++) {
      lines.push(m[y]); lines.push(m.map(function (row) { return row[y]; }));
    }
    lines.forEach(function (line) {
      var s = line.map(Number).join(""), run = 1; // rule 1: runs of 5+ same colour
      for (var i = 1; i <= n; i++) {
        if (i < n && line[i] === line[i - 1]) run++;
        else { if (run >= 5) score += run - 2; run = 1; }
      }
      var re = /(?=(10111010000|00001011101))/g; // rule 3: finder-like patterns
      while (re.exec(s)) { score += 40; re.lastIndex++; }
    });
    for (y = 0; y < n; y++) for (var x = 0; x < n; x++) {
      if (m[y][x]) dark++;
      if (y < n - 1 && x < n - 1 && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) score += 3; // rule 2
    }
    return score + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10; // rule 4
  }

  function matrix(text, ecl) {
    var e = ECL_INDEX[(ecl || "M").toUpperCase()];
    if (e === undefined) throw new Error("ecl must be L, M, Q or H");
    var bytes = utf8(String(text)), ver = 1;
    while (ver <= 40 && 4 + (ver < 10 ? 8 : 16) + bytes.length * 8 > dataCodewords(ver, e) * 8) ver++;
    if (ver > 40) throw new Error("QR: text too long");
    var size = ver * 4 + 17, m = [], fn = [];
    for (var y = 0; y < size; y++) { m.push(new Array(size).fill(false)); fn.push(new Array(size).fill(false)); }
    function set(x, y, dark) { m[y][x] = !!dark; fn[y][x] = true; }

    for (var i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); } // timing
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(function (c) { // finders + separators
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var x = c[0] + dx, yy = c[1] + dy, d = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < size && yy >= 0 && yy < size) set(x, yy, d !== 2 && d !== 4);
      }
    });
    var al = alignPositions(ver), last = al.length - 1;
    al.forEach(function (ax, a) {
      al.forEach(function (ay, b) {
        if ((a === 0 && b === 0) || (a === 0 && b === last) || (a === last && b === 0)) return;
        for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++)
          set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      });
    });
    function drawFormat(mask) {
      var d = FORMAT_BITS[e] << 3 | mask, r = d;
      for (var i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
      var bits = ((d << 10) | r) ^ 0x5412, bit = function (i) { return (bits >>> i) & 1; };
      for (i = 0; i <= 5; i++) set(8, i, bit(i));
      set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
      for (i = 9; i < 15; i++) set(14 - i, 8, bit(i));
      for (i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
      for (i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
      set(8, size - 8, true); // dark module
    }
    drawFormat(0); // reserve the format areas before placing data
    if (ver >= 7) {
      var r = ver;
      for (i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1F25);
      var vbits = ver << 12 | r;
      for (i = 0; i < 18; i++) {
        var b = (vbits >>> i) & 1, p = size - 11 + i % 3, q = Math.floor(i / 3);
        set(p, q, b); set(q, p, b);
      }
    }
    // Zigzag data placement, two columns at a time, skipping the vertical timing column.
    var cw = codewords(bytes, ver, e), k = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) for (var j = 0; j < 2; j++) {
        var x = right - j, yy = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (!fn[yy][x] && k < cw.length * 8) { m[yy][x] = ((cw[k >>> 3] >>> (7 - (k & 7))) & 1) === 1; k++; }
      }
    }
    var best = null, bestScore = Infinity, base = m;
    MASKS.forEach(function (f, mask) {
      m = base.map(function (row, y) { return row.map(function (c, x) { return fn[y][x] ? c : c !== f(x, y); }); });
      drawFormat(mask);
      var s = penalty(m);
      if (s < bestScore) { bestScore = s; best = m; }
    });
    return best;
  }

  function svg(text, opts) {
    var o = opts || {}, size = o.size || 120, margin = o.margin == null ? 4 : o.margin;
    var m = matrix(text, o.ecl || "M"), n = m.length + margin * 2, d = "";
    m.forEach(function (row, y) {
      for (var x = 0; x < row.length; x++) {
        if (!row[x]) continue;
        var w = 1; while (x + w < row.length && row[x + w]) w++;
        d += "M" + (x + margin) + " " + (y + margin) + "h" + w + "v1h-" + w + "z";
        x += w - 1;
      }
    });
    var bg = o.bg || "transparent", fg = o.fg || "#0f172a";
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="0 0 ' + n + " " + n +
      '" shape-rendering="crispEdges">' + (bg !== "transparent" ? '<rect width="100%" height="100%" fill="' + bg + '"/>' : "") +
      '<path fill="' + fg + '" d="' + d + '"/></svg>';
  }

  window.QR = { matrix: matrix, svg: svg };
})();
