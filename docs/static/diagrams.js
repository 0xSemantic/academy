/* Diagram renderer for lessons. A lesson writes a fenced block:
   ```diagram
   {"type": "flow", ...}
   ```
   and renderDiagram(spec) returns an SVG/HTML string. Types: flow, sequence, array, grid, tree, stack, cycle, timeline.
   Spec reference: WRITING_GUIDE.md, section VISUALS. */
(function () {
  const E = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const KIND = {
    actor: { fill: "#e8f0fb", stroke: "#2f6db5", icon: "👤" },
    client: { fill: "#e8f0fb", stroke: "#2f6db5", icon: "💻" },
    service: { fill: "#e6f4ec", stroke: "#2f8a5f", icon: "⚙️" },
    db: { fill: "#f0e9fa", stroke: "#7a4fc4", icon: "🗄️" },
    queue: { fill: "#fbf0dc", stroke: "#c27a00", icon: "📬" },
    cache: { fill: "#fbe8e6", stroke: "#c8553d", icon: "⚡" },
    external: { fill: "#f5eddb", stroke: "#7a6a45", icon: "🌐", dash: true },
    attacker: { fill: "#fbe4e4", stroke: "#c23b41", icon: "🕵️" },
    decision: { fill: "#f8f1d4", stroke: "#b8860b", icon: "" },
    note: { fill: "#fbf1d6", stroke: "#a9800f", icon: "📝" },
    model: { fill: "#ebebfb", stroke: "#5b5bd6", icon: "🧠" },
    default: { fill: "#f5eddb", stroke: "#a8956a", icon: "" },
  };
  const wrap = (t, n = 18) => {
    const words = String(t ?? "").split(/\s+/); const lines = []; let cur = "";
    for (const w of words) { if ((cur + " " + w).trim().length > n && cur) { lines.push(cur); cur = w; } else cur = (cur + " " + w).trim(); }
    if (cur) lines.push(cur); return lines.length ? lines : [""];
  };
  const textLines = (lines, x, y, cls = "dg-t", lh = 15) => lines.map((l, i) => `<text x="${x}" y="${y + (i - (lines.length - 1) / 2) * lh + 4}" class="${cls}" text-anchor="middle">${E(l)}</text>`).join("");
  const arrowDefs = (id) => `<defs><marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#7a6a45"/></marker>
    <marker id="${id}r" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#c23b41"/></marker></defs>`;
  let uid = 0;
  const DARK_MAP = {"#e8f0fb": "#1d2b3f", "#e6f4ec": "#1b2f27", "#f0e9fa": "#2a2238", "#fbf0dc": "#2f2616", "#fbe8e6": "#2c1f22", "#f5eddb": "#1c2430", "#fbe4e4": "#331a1c", "#f8f1d4": "#2a2a1a", "#fbf1d6": "#2b2614", "#ebebfb": "#232338", "#fffdf7": "#0d1117", "#dff2e7": "#1b3a2e", "#fbeab5": "#3a2f0b", "#e6d9b8": "#2a3441", "#cbb98b": "#3b4a5c", "#2f6db5": "#58a6ff", "#2f8a5f": "#3fb68b", "#7a4fc4": "#a371f7", "#c27a00": "#f59f00", "#c8553d": "#f78166", "#7a6a45": "#8b98a8", "#c23b41": "#f2545b", "#b8860b": "#e3b341", "#5b5bd6": "#8c8cf7", "#a8956a": "#4a5a6e", "#8a7650": "#6e7c8f", "#d9a21b": "#f0b429"};
  const themed = (svg) => (document.documentElement.dataset.theme === "dark" ? svg.replace(/#[0-9a-f]{6}\b/gi, (c) => DARK_MAP[c.toLowerCase()] || c) : svg);
  const frame = (svg, w, h, caption) => `<figure class="dg"><svg viewBox="0 0 ${w} ${h}" width="100%" style="max-width:${Math.max(w, 320)}px">${themed(svg)}</svg>${caption ? `<figcaption>${E(caption)}</figcaption>` : ""}</figure>`;

  function nodeShape(n, x, y, w, h) {
    const k = KIND[n.kind] || KIND.default; const lines = wrap(n.label, Math.max(10, Math.floor(w / 8)));
    let shape;
    if (n.kind === "db") shape = `<path d="M${x - w / 2},${y - h / 2 + 7} a${w / 2},7 0 0,0 ${w},0 a${w / 2},7 0 0,0 ${-w},0 v${h - 14} a${w / 2},7 0 0,0 ${w},0 v${-(h - 14)}" fill="${k.fill}" stroke="${k.stroke}" stroke-width="1.6"/>`;
    else if (n.kind === "decision") shape = `<polygon points="${x},${y - h / 2 - 6} ${x + w / 2 + 6},${y} ${x},${y + h / 2 + 6} ${x - w / 2 - 6},${y}" fill="${k.fill}" stroke="${k.stroke}" stroke-width="1.6"/>`;
    else if (n.kind === "queue") shape = `<rect x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="8" fill="${k.fill}" stroke="${k.stroke}" stroke-width="1.6"/>${[0.2, 0.35].map((f) => `<line x1="${x + w / 2 - w * f}" x2="${x + w / 2 - w * f}" y1="${y - h / 2 + 4}" y2="${y + h / 2 - 4}" stroke="${k.stroke}" opacity=".35"/>`).join("")}`;
    else shape = `<rect x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="${n.kind === "actor" || n.kind === "client" ? 18 : 9}" fill="${k.fill}" stroke="${k.stroke}" stroke-width="1.6" ${k.dash ? 'stroke-dasharray="5 4"' : ""}/>`;
    const icon = n.icon ?? k.icon;
    const sub = n.sub ? `<text x="${x}" y="${y + h / 2 - 7}" class="dg-s" text-anchor="middle">${E(n.sub)}</text>` : "";
    return `${shape}${icon ? `<text x="${x - w / 2 + 12}" y="${y - h / 2 + 15}" font-size="11">${icon}</text>` : ""}${textLines(lines, x, n.sub ? y - 5 : y)}${sub}`;
  }

  function flow(s) {
    const id = "a" + uid++, nodes = s.nodes || [], edges = s.edges || [], lr = (s.dir || "LR") === "LR";
    const by = Object.fromEntries(nodes.map((n) => [n.id, n]));
    // ranks: longest path from sources, ignoring back edges
    const out = {}; edges.forEach((e) => (out[e.from] = out[e.from] || []).push(e.to));
    const rank = {}; const state = {};
    const back = new Set();
    const dfs = (u) => { state[u] = 1; for (const v of out[u] || []) { if (state[v] === 1) back.add(u + ">" + v); else if (!state[v]) dfs(v); } state[u] = 2; };
    nodes.forEach((n) => { if (!state[n.id]) dfs(n.id); });
    nodes.forEach((n) => (rank[n.id] = n.rank ?? 0));
    for (let it = 0; it < nodes.length; it++) edges.forEach((e) => { if (!back.has(e.from + ">" + e.to) && by[e.from] && by[e.to] && by[e.to].rank == null) rank[e.to] = Math.max(rank[e.to], rank[e.from] + 1); });
    const cols = {}; nodes.forEach((n) => (cols[rank[n.id]] = cols[rank[n.id]] || []).push(n));
    const R = Math.max(...Object.keys(cols).map(Number), 0) + 1, maxIn = Math.max(...Object.values(cols).map((c) => c.length));
    const hasLbl = edges.some((e) => e.label), NW = s.node_width || 150, NH = 54, GX = lr ? (hasLbl ? 150 : 90) : 34, GY = lr ? 30 : (hasLbl ? 90 : 70);
    const W = lr ? R * NW + (R - 1) * GX + 40 : maxIn * NW + (maxIn - 1) * GX + 40;
    const H = lr ? maxIn * NH + (maxIn - 1) * GY + 40 : R * NH + (R - 1) * GY + 40;
    const pos = {};
    Object.entries(cols).forEach(([r, list]) => {
      list.forEach((n, i) => {
        const off = (maxIn - list.length) / 2;
        if (lr) pos[n.id] = { x: 20 + NW / 2 + r * (NW + GX), y: 20 + NH / 2 + (i + off) * (NH + GY) };
        else pos[n.id] = { x: 20 + NW / 2 + (i + off) * (NW + GX), y: 20 + NH / 2 + r * (NH + GY) };
      });
    });
    let es = "";
    edges.forEach((e, i) => {
      const a = pos[e.from], b = pos[e.to]; if (!a || !b) return;
      const red = e.style === "attack" || e.style === "bad";
      let x1, y1, x2, y2, d;
      if (lr) { const dir = b.x >= a.x ? 1 : -1; x1 = a.x + dir * NW / 2; y1 = a.y; x2 = b.x - dir * NW / 2; y2 = b.y; }
      else { const dir = b.y >= a.y ? 1 : -1; x1 = a.x; y1 = a.y + dir * NH / 2; x2 = b.x; y2 = b.y - dir * NH / 2; }
      if (back.has(e.from + ">" + e.to) || (lr ? b.x === a.x : b.y === a.y)) {
        const bend = lr ? -(NH / 2 + 30) : NW / 2 + 40;
        d = lr ? `M${a.x},${a.y - NH / 2} C${a.x},${a.y + bend} ${b.x},${b.y + bend} ${b.x},${b.y - NH / 2}` : `M${a.x + NW / 2},${a.y} C${a.x + bend},${a.y} ${b.x + bend},${b.y} ${b.x + NW / 2},${b.y}`;
      } else {
        const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
        d = lr ? `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}` : `M${x1},${y1} C${x1},${my} ${x2},${my} ${x2},${y2}`;
      }
      es += `<path d="${d}" fill="none" stroke="${red ? "#c23b41" : "#8a7650"}" stroke-width="1.6" ${e.dashed ? 'stroke-dasharray="5 4"' : ""} marker-end="url(#${id}${red ? "r" : ""})" ${e.both ? `marker-start="url(#${id})"` : ""}/>`;
      if (e.label) {
        const lx = (x1 + x2) / 2, ly = (y1 + y2) / 2 - (lr ? 8 : 0); const ls = wrap(e.label, 22); const tw = Math.max(...ls.map((l) => l.length)) * 6.4 + 10;
        es += `<rect x="${lx - tw / 2}" y="${ly - 8 * ls.length - 2}" width="${tw}" height="${ls.length * 14 + 4}" rx="4" fill="#fffdf7" opacity=".92"/>${textLines(ls, lx, ly - 4 * (ls.length - 1) - 2, "dg-e", 14)}`;
        if (e.step != null) es += `<circle cx="${lx - tw / 2 - 9}" cy="${ly - 4}" r="8" fill="#d9a21b"/><text x="${lx - tw / 2 - 9}" y="${ly}" class="dg-n" text-anchor="middle">${E(e.step)}</text>`;
      }
    });
    const ns = nodes.map((n) => nodeShape(n, pos[n.id].x, pos[n.id].y, NW, NH)).join("");
    const groups = (s.groups || []).map((g) => {
      const ps = g.nodes.map((k) => pos[k]).filter(Boolean); if (!ps.length) return "";
      const x0 = Math.min(...ps.map((p) => p.x)) - NW / 2 - 12, x1 = Math.max(...ps.map((p) => p.x)) + NW / 2 + 12, y0 = Math.min(...ps.map((p) => p.y)) - NH / 2 - 22, y1 = Math.max(...ps.map((p) => p.y)) + NH / 2 + 10;
      return `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" rx="12" fill="none" stroke="${g.style === "trust" ? "#c23b41" : "#cbb98b"}" stroke-dasharray="6 5"/><text x="${x0 + 10}" y="${y0 + 14}" class="dg-g">${E(g.label)}</text>`;
    }).join("");
    const pad = (s.groups || []).length ? 24 : 0;
    return frame(`${arrowDefs(id)}<g transform="translate(${pad / 2},${pad})">${groups}${es}${ns}</g>`, W + pad, H + pad + 10, s.caption);
  }

  function sequence(s) {
    const id = "a" + uid++, A = s.actors || [], steps = s.steps || [];
    const CW = Math.max(130, Math.min(190, 760 / Math.max(1, A.length))), TOP = 50, SH = 46;
    const W = A.length * CW + 20, H = TOP + steps.length * SH + 40;
    const cx = (a) => 10 + CW / 2 + A.indexOf(a) * CW;
    let g = arrowDefs(id);
    A.forEach((a) => {
      const k = KIND[(s.kinds || {})[a]] || KIND.service; const x = cx(a);
      g += `<line x1="${x}" x2="${x}" y1="${TOP}" y2="${H - 12}" stroke="#e6d9b8" stroke-dasharray="4 4"/><rect x="${x - CW / 2 + 10}" y="8" width="${CW - 20}" height="34" rx="8" fill="${k.fill}" stroke="${k.stroke}"/>${textLines(wrap(a, 18), x, 25)}`;
    });
    let num = 0;
    steps.forEach((st, i) => {
      const y = TOP + 26 + i * SH, red = st.style === "attack" || st.style === "bad";
      if (st.note) { const x = st.over ? cx(st.over) : W / 2; const ls = wrap(st.note, 34); const tw = Math.min(W - 20, Math.max(...ls.map((l) => l.length)) * 6.6 + 16);
        g += `<rect x="${x - tw / 2}" y="${y - 14}" width="${tw}" height="${ls.length * 14 + 10}" rx="6" fill="#fbf1d6" stroke="#a9800f"/>${textLines(ls, x, y - 2 + 7 * (ls.length - 1), "dg-e", 14)}`; return; }
      const x1 = cx(st.from), x2 = cx(st.to);
      if (st.from === st.to) g += `<path d="M${x1},${y - 6} h32 v14 h-30" fill="none" stroke="#8a7650" stroke-width="1.5" marker-end="url(#${id})"/><text x="${x1 + 38}" y="${y + 4}" class="dg-e">${E(st.label)}</text>`;
      else g += `<line x1="${x1}" x2="${x2 + (x2 > x1 ? -3 : 3)}" y1="${y}" y2="${y}" stroke="${red ? "#c23b41" : "#8a7650"}" stroke-width="1.6" ${st.dashed ? 'stroke-dasharray="5 4"' : ""} marker-end="url(#${id}${red ? "r" : ""})"/>
        <text x="${(x1 + x2) / 2}" y="${y - 7}" class="dg-e" text-anchor="middle">${E(st.label)}</text>`;
      g += `<circle cx="${Math.min(x1, x2) - 14}" cy="${y}" r="8" fill="#d9a21b"/><text x="${Math.min(x1, x2) - 14}" y="${y + 4}" class="dg-n" text-anchor="middle">${++num}</text>`;
    });
    return frame(g, W + 10, H, s.caption);
  }

  function array(s) {
    const cells = s.cells || [], n = cells.length, CW = Math.max(34, Math.min(64, 640 / Math.max(1, n))), CH = 40;
    const ps = s.pointers || [], above = ps.filter((p) => !p.below), below = ps.filter((p) => p.below);
    const top = above.length ? 46 : 14, W = n * CW + 40, H = top + CH + 24 + (below.length ? 40 : 0) + 6;
    const hl = new Set(s.highlight || []), dim = new Set(s.dim || []);
    let g = "";
    if (s.window) { const [a, b] = s.window; g += `<rect x="${20 + a * CW - 4}" y="${top - 4}" width="${(b - a + 1) * CW + 8}" height="${CH + 8}" rx="8" fill="none" stroke="#d9a21b" stroke-width="2" stroke-dasharray="6 4"/>`; if (s.window_label) g += `<text x="${20 + ((a + b + 1) / 2) * CW}" y="${top + CH + 36 + (below.length ? 38 : 0)}" class="dg-e" text-anchor="middle" fill="#d9a21b">${E(s.window_label)}</text>`; }
    cells.forEach((c, i) => {
      const x = 20 + i * CW;
      g += `<rect x="${x + 1}" y="${top}" width="${CW - 2}" height="${CH}" rx="6" fill="${hl.has(i) ? "#dff2e7" : "#fffdf7"}" stroke="${hl.has(i) ? "#2f8a5f" : "#cbb98b"}" opacity="${dim.has(i) ? 0.35 : 1}"/>
        <text x="${x + CW / 2}" y="${top + CH / 2 + 5}" class="dg-v" text-anchor="middle" opacity="${dim.has(i) ? 0.4 : 1}">${E(c)}</text>
        ${s.indices === false ? "" : `<text x="${x + CW / 2}" y="${top + CH + 15}" class="dg-s" text-anchor="middle">${i}</text>`}`;
    });
    const ptr = (p, up) => { const x = 20 + p.i * CW + CW / 2; const col = p.color || (up ? "#2f6db5" : "#c8553d");
      return up ? `<text x="${x}" y="${top - 26}" class="dg-p" text-anchor="middle" fill="${col}">${E(p.label)}</text><path d="M${x},${top - 20} v12" stroke="${col}" stroke-width="2"/><path d="M${x - 5},${top - 12} L${x},${top - 5} L${x + 5},${top - 12}" fill="${col}"/>`
        : `<path d="M${x},${top + CH + 34} v-12" stroke="${col}" stroke-width="2"/><path d="M${x - 5},${top + CH + 26} L${x},${top + CH + 19} L${x + 5},${top + CH + 26}" fill="${col}"/><text x="${x}" y="${top + CH + 48}" class="dg-p" text-anchor="middle" fill="${col}">${E(p.label)}</text>`; };
    g += above.map((p) => ptr(p, true)).join("") + below.map((p) => ptr(p, false)).join("");
    return frame(g, W, H + (s.window_label ? 18 : 0), s.caption);
  }

  function grid(s) {
    const rows = s.rows || [], rl = s.row_labels, cl = s.col_labels, nC = Math.max(...rows.map((r) => r.length), 1);
    const CW = Math.max(36, Math.min(70, 620 / nC)), CH = 32, LX = rl ? 70 : 10, LY = cl ? 28 : 8;
    const hl = new Set((s.highlight || []).map(([r, c]) => r + "," + c)), path = new Set((s.path || []).map(([r, c]) => r + "," + c));
    let g = "";
    if (cl) cl.forEach((c, j) => (g += `<text x="${LX + j * CW + CW / 2}" y="${LY - 10}" class="dg-s" text-anchor="middle">${E(c)}</text>`));
    rows.forEach((r, i) => {
      if (rl) g += `<text x="${LX - 8}" y="${LY + i * CH + CH / 2 + 4}" class="dg-s" text-anchor="end">${E(rl[i])}</text>`;
      r.forEach((v, j) => { const k = i + "," + j; const on = hl.has(k), p = path.has(k);
        g += `<rect x="${LX + j * CW + 1}" y="${LY + i * CH + 1}" width="${CW - 2}" height="${CH - 2}" rx="4" fill="${on ? "#fbeab5" : p ? "#dff2e7" : "#fffdf7"}" stroke="${on ? "#d9a21b" : p ? "#2f8a5f" : "#e6d9b8"}"/><text x="${LX + j * CW + CW / 2}" y="${LY + i * CH + CH / 2 + 4}" class="dg-v" text-anchor="middle" style="font-size:12.5px">${E(v)}</text>`; });
    });
    return frame(g, LX + nC * CW + 10, LY + rows.length * CH + 10, s.caption);
  }

  function tree(s) {
    const id = "a" + uid++, NW = s.node_width || 86, NH = 34, GY = 56; let leaf = 0, depth = 0;
    const lay = (n, d) => { depth = Math.max(depth, d); n._d = d; const ch = n.children || [];
      if (!ch.length) { n._x = leaf++; } else { ch.forEach((c) => lay(c, d + 1)); n._x = (ch[0]._x + ch[ch.length - 1]._x) / 2; } };
    if (!s.root) return ""; lay(s.root, 0);
    const GX = NW + 16, W = Math.max(1, leaf) * GX + 20, H = (depth + 1) * (NH + GY) - GY + 30;
    const X = (n) => 10 + GX / 2 + n._x * GX, Y = (n) => 14 + NH / 2 + n._d * (NH + GY);
    let e = "", ns = "";
    const walk = (n) => { (n.children || []).forEach((c) => { e += `<path d="M${X(n)},${Y(n) + NH / 2} C${X(n)},${Y(n) + NH / 2 + GY / 2} ${X(c)},${Y(c) - NH / 2 - GY / 2} ${X(c)},${Y(c) - NH / 2}" fill="none" stroke="${c.edge_style === "bad" ? "#c23b41" : "#8a7650"}" stroke-width="1.5"/>${c.edge ? `<text x="${(X(n) + X(c)) / 2 + 4}" y="${(Y(n) + Y(c)) / 2}" class="dg-e">${E(c.edge)}</text>` : ""}`; walk(c); });
      const hl = n.highlight; ns += `<rect x="${X(n) - NW / 2}" y="${Y(n) - NH / 2}" width="${NW}" height="${NH}" rx="${s.round === false ? 6 : NH / 2}" fill="${hl ? "#dff2e7" : "#f5eddb"}" stroke="${hl ? "#2f8a5f" : "#a8956a"}" stroke-width="1.6"/>${textLines(wrap(n.label, Math.floor(NW / 7.5)), X(n), Y(n), "dg-t", 13)}`; };
    walk(s.root);
    return frame(`${arrowDefs(id)}${e}${ns}`, W, H, s.caption);
  }

  function stack(s) {
    const L = s.layers || [], W = 560, LH = 46;
    const cols = ["#e8f0fb", "#e6f4ec", "#f0e9fa", "#fbf0dc", "#fbe8e6", "#ebebfb", "#f5eddb"];
    const st = ["#2f6db5", "#2f8a5f", "#7a4fc4", "#c27a00", "#c8553d", "#5b5bd6", "#a8956a"];
    const g = L.map((l, i) => `<rect x="10" y="${10 + i * (LH + 6)}" width="${W - 20}" height="${LH}" rx="8" fill="${cols[i % 7]}" stroke="${l.highlight ? "#d9a21b" : st[i % 7]}" stroke-width="${l.highlight ? 2.5 : 1.4}"/>
      <text x="26" y="${10 + i * (LH + 6) + (l.sub ? 20 : 28)}" class="dg-t" style="font-weight:700">${E(l.label)}</text>${l.sub ? `<text x="26" y="${10 + i * (LH + 6) + 37}" class="dg-s">${E(l.sub)}</text>` : ""}
      ${l.right ? `<text x="${W - 26}" y="${10 + i * (LH + 6) + 28}" class="dg-s" text-anchor="end">${E(l.right)}</text>` : ""}`).join("");
    return frame(g, W, 14 + L.length * (LH + 6), s.caption);
  }

  function cycle(s) {
    const id = "a" + uid++, it = s.items || [], n = it.length, R = Math.max(110, n * 26), C = R + 90, CY = R + 50;
    let g = arrowDefs(id);
    const P = (i) => [C + R * Math.cos((2 * Math.PI * i) / n - Math.PI / 2), CY + R * Math.sin((2 * Math.PI * i) / n - Math.PI / 2)];
    it.forEach((_, i) => { const [x1, y1] = P(i), [x2, y2] = P((i + 1) % n); const mx = (x1 + x2) / 2, my = (y1 + y2) / 2; const k = 0.18;
      const cx = mx + (mx - C) * k, cy = my + (my - CY) * k; g += `<path d="M${x1 + (x2 - x1) * 0.28},${y1 + (y2 - y1) * 0.28} Q${cx},${cy} ${x1 + (x2 - x1) * 0.72},${y1 + (y2 - y1) * 0.72}" fill="none" stroke="#8a7650" stroke-width="1.6" marker-end="url(#${id})"/>`; });
    it.forEach((t, i) => { const [x, y] = P(i); const ls = wrap(t, 16); g += `<rect x="${x - 66}" y="${y - 12 - ls.length * 7}" width="132" height="${ls.length * 15 + 16}" rx="10" fill="#f5eddb" stroke="#2f8a5f"/><circle cx="${x - 66}" cy="${y - 12 - ls.length * 7}" r="10" fill="#d9a21b"/><text x="${x - 66}" y="${y - 8 - ls.length * 7}" class="dg-n" text-anchor="middle">${i + 1}</text>${textLines(ls, x, y - 4)}`; });
    if (s.center) g += textLines(wrap(s.center, 16), C, CY, "dg-c", 17);
    return frame(g, 2 * C, 2 * R + 110, s.caption);
  }

  function timeline(s) {
    const ev = s.events || [], n = ev.length, GW = 150, W = n * GW + 40, Y = 90;
    let g = `<line x1="20" x2="${W - 20}" y1="${Y}" y2="${Y}" stroke="#a8956a" stroke-width="2"/>`;
    ev.forEach((e, i) => { const x = 20 + GW / 2 + i * GW, up = i % 2 === 0, col = e.style === "bad" ? "#c23b41" : e.style === "good" ? "#2f8a5f" : "#2f6db5";
      const ls = wrap(e.label, 20);
      g += `<circle cx="${x}" cy="${Y}" r="7" fill="${col}"/><text x="${x}" y="${up ? Y - 52 - ls.length * 7 : Y + 26}" class="dg-p" text-anchor="middle" fill="${col}">${E(e.t)}</text>${textLines(ls, x, up ? Y - 30 - (ls.length - 1) * 7 : Y + 48 + (ls.length - 1) * 7, "dg-e", 14)}`; });
    return frame(g, W, 180, s.caption);
  }

  const R = { flow, graph: flow, sequence, array, grid, tree, stack, layers: stack, cycle, timeline };
  window.renderDiagram = function (src) {
    let s; try { s = typeof src === "string" ? JSON.parse(src) : src; } catch (e) { return `<pre class="dg-err">Diagram JSON error: ${E(e.message)}</pre>`; }
    const f = R[s.type]; if (!f) return `<pre class="dg-err">Unknown diagram type: ${E(s.type)}</pre>`;
    try { return f(s); } catch (e) { return `<pre class="dg-err">Diagram error: ${E(e.message)}</pre>`; }
  };
  window.DIAGRAM_TYPES = Object.keys(R);
})();
