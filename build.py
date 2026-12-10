#!/usr/bin/env python3
"""Build Semantic Academy, a fully static site, into docs/ (GitHub Pages serves /docs on main).

Usage:  python3 build.py            (stdlib only)
Reads:  catalog.json, ../training-ground/banks/*.json (or public_overrides/<bank>.json when present),
        ../training-ground/glossary.json, ../training-ground/keywords/*.json, videos/<bank>.json, static/
Writes: docs/index.html, docs/static/*, docs/data/{catalog,glossary,resources}.json,
        docs/data/series/<id>.json, docs/data/keywords/<lang>.json
docs/static/go/ (the Go runner, built separately) is never deleted by this script."""
import json, math, os, re, shutil, sys, time
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.abspath(__file__))
TG = os.path.normpath(os.path.join(ROOT, "..", "training-ground"))
BANKS = os.path.join(TG, "banks")
OVR = os.path.join(ROOT, "public_overrides")
VIDEOS = os.path.join(ROOT, "videos")
STATIC = os.path.join(ROOT, "static")
DOCS = os.path.join(ROOT, "docs")
DATA = os.path.join(DOCS, "data")
LANGS = ("python", "go", "javascript", "sql")


def load(p):
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def dump(obj, p):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, p)
    return os.path.getsize(p)


def warn(*a):
    print("WARN:", *a, file=sys.stderr)


# ---------------------------------------------------------------- banks
def load_bank(bid):
    """public_overrides/<id>.json wins over the private bank. Returns (bank, source) or (None, None)."""
    for src, p in (("override", os.path.join(OVR, bid + ".json")), ("bank", os.path.join(BANKS, bid + ".json"))):
        if os.path.exists(p):
            try:
                b = load(p)
            except Exception as e:
                warn(f"{bid}: cannot parse {src} ({e}); skipping this source")
                continue
            if not isinstance(b, dict) or not b.get("questions"):
                warn(f"{bid}: {src} has no questions yet; skipping this source")
                continue
            return b, src
    return None, None


def short_title(b, kind):
    role = b.get("role") or b.get("title") or b["id"]
    if kind == "case":
        return f"{b.get('company', '').strip()}, {role.strip()}"
    m = re.match(r"^(?:Track|Course|Module)\s*\d+\s*:\s*(.*)$", role)
    if m:
        return m.group(1).strip()
    return (b.get("title") or role).strip()


def course_number(b):
    m = re.match(r"^(?:Track|Course|Module)\s*(\d+)", b.get("role") or "")
    return int(m.group(1)) if m else None


# ---------------------------------------------------------------- certificate codes and exam pool
DOMAIN_CODE = {"ai": "AI", "software": "SE", "appsec": "AS", "security": "CY", "presence": "PM", "media": "MD", "career": "CR"}


def exam_eligible_q(q):
    """Same rule as certs.js examPool() and tools/issue_certs.py: levels 3 to 5, auto-graded, runnable in the browser."""
    if int(q.get("level", 1)) not in (3, 4, 5):
        return False
    t = q.get("type")
    if t in ("mcq", "multi", "sql"):
        return True
    if t == "code":
        if q.get("langs"):
            return any(k in q["langs"] for k in ("python", "javascript"))
        return q.get("language", "python") in ("python", "javascript")
    return False


def course_codes(cat):
    """Short, stable certificate codes: position in the catalog's own list (planned courses included), so codes never shift."""
    codes, used = {}, set()
    for d in cat["domains"]:
        pre = DOMAIN_CODE.get(d["id"], d["id"][:2].upper())
        for i, cid in enumerate(d.get("courses", []), 1):
            codes.setdefault(cid, []).append((d["id"], f"{pre}{i}"))
        for i, cid in enumerate(d.get("case_studies", []), 1):
            codes.setdefault(cid, []).append((d["id"], f"IV{i}"))
    return codes


# ---------------------------------------------------------------- glossary terms (port of server.py)
def strip_code(text):
    return re.sub(r"```[\s\S]*?```", " ", text or "")


class Terms:
    def __init__(self, gloss):
        self.g = gloss
        abbr = sorted({e["abbr"] for e in gloss if len(e["abbr"]) >= 2}, key=len, reverse=True)
        full = sorted({e["full"] for e in gloss if len(e["full"]) >= 6}, key=len, reverse=True)
        self.abbr = re.compile(r"(?<![\w/-])(" + "|".join(map(re.escape, abbr)) + r")(?![\w/-])") if abbr else None
        self.full = re.compile(r"(?<!\w)(" + "|".join(map(re.escape, full)) + r")(?!\w)", re.I) if full else None
        self.by_abbr, self.by_full = {}, {}
        for i, e in enumerate(gloss):
            self.by_abbr.setdefault(e["abbr"], i)
            self.by_full.setdefault(e["full"].lower(), i)

    def find(self, text):
        """Ordered unique glossary indices mentioned in text (code blocks ignored)."""
        t = strip_code(text)
        found = {}
        if self.abbr:
            for m in self.abbr.finditer(t):
                i = self.by_abbr.get(m.group(1))
                if i is not None:
                    found.setdefault(i, m.start())
        if self.full:
            for m in self.full.finditer(t):
                i = self.by_full.get(m.group(1).lower())
                if i is not None:
                    found.setdefault(i, m.start())
        return [i for i, _ in sorted(found.items(), key=lambda kv: kv[1])]


# ---------------------------------------------------------------- keyword tokenizer (port of keywords.js)
TOK = re.compile(r'("""[\s\S]*?"""|\'\'\'[\s\S]*?\'\'\'|`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\n])*"|\'(?:\\.|[^\'\\\n])*\'|#[^\n]*|//[^\n]*|--[^\n]*|/\*[\s\S]*?\*/|\b\d[\d_]*(?:\.\d+)?\b|[A-Za-z_$][\w$]*|:=|===|!==|\?\.|\?\?|\.\.\.|\*\*|//|=>|<-|\|\||&&|[\s\S])')
OPS = {":=", "===", "!==", "?.", "??", "...", "**", "//", "=>", "<-"}


class Keywords:
    def __init__(self, kw):
        self.kw = kw
        self.idx = {}
        for lg, lst in kw.items():
            m = self.idx[lg] = {}
            for i, e in enumerate(lst):
                for t in [e["term"]] + list(e.get("aliases") or []):
                    k = t.lower() if lg == "sql" else t
                    m.setdefault(k, []).append(i)

    def used(self, code, lang):
        """Keyword card indices used in a piece of code, roughly as keywords.js highlights them."""
        m = self.idx.get(lang)
        if not m or not code:
            return []
        out, prev = [], ""
        for t in (x.group(0) for x in TOK.finditer(code)):
            if t[0] in "\"'`":
                prev = t
                continue
            if (lang == "python" and t.startswith("#")) or (lang in ("go", "javascript") and (t.startswith("//") or t.startswith("/*"))) or (lang == "sql" and t.startswith("--")):
                continue
            if re.match(r"[A-Za-z_$]", t) or t in OPS:
                method = prev in (".", "?.")
                hits = m.get(t.lower() if lang == "sql" else t) or []
                lst = self.kw[lang]
                pick = [i for i in hits if (lst[i].get("kind") in ("method", "function", "type")) == method or (not method and lst[i].get("kind") != "method")]
                if pick and pick[0] not in out:
                    out.append(pick[0])
                prev = t
                continue
            if not t.isspace():
                prev = t
        return out


# ---------------------------------------------------------------- TF-IDF
STOP = set("""a about above after again against all also am an and any are as at be because been before being below between both but by
can could did do does doing done down during each else even every few for from further get gets got had has have having he her here hers him
his how i if in into is it its itself just let like make makes many may me might more most much must my need never new no nor not now of off
on once one only or other our ours out over own per same say says she should since so some such than that the their theirs them then there
these they this those through thus to too two under until up upon us use used uses using very via was way we well were what when where which
while who whom why will with within without would yet you your yours yourself first second next last right wrong answer question option
options because example examples level lesson lessons""".split())
WORD = re.compile(r"[a-z][a-z0-9+#]{2,}")


def tokens(text):
    return [w for w in WORD.findall((text or "").lower()) if w not in STOP]


def tfidf(docs, idf):
    vec = {}
    for w, c in Counter(docs).items():
        if w in idf:
            vec[w] = (1 + math.log(c)) * idf[w]
    n = math.sqrt(sum(v * v for v in vec.values())) or 1.0
    return {w: v / n for w, v in vec.items()}


def lesson_text(l):
    kt = " ".join((t.get("term", "") + " ") * 2 + t.get("meaning", "") for t in l.get("key_terms") or [])
    return ((l.get("title", "") + " ") * 3) + kt + " " + strip_code(l.get("body", ""))


# ---------------------------------------------------------------- main
def main():
    t0 = time.time()
    cat = load(os.path.join(ROOT, "catalog.json"))
    gloss = load(os.path.join(TG, "glossary.json"))
    kw = {}
    for lg in LANGS:
        p = os.path.join(TG, "keywords", lg + ".json")
        kw[lg] = load(p) if os.path.exists(p) else []
    T = Terms(gloss)
    K = Keywords(kw)

    # which banks, which domains
    order, dom_of, kind_of = [], defaultdict(list), {}
    for d in cat["domains"]:
        for cid in d.get("courses", []):
            dom_of[cid].append(d["id"])
            if cid not in order:
                order.append(cid)
            kind_of.setdefault(cid, "course")
        for cid in d.get("case_studies", []):
            dom_of[cid].append(d["id"])
            if cid not in order:
                order.append(cid)
            kind_of[cid] = "case"
    banks, sources, missing = {}, {}, []
    for cid in order:
        b, src = load_bank(cid)
        if not b:
            missing.append(cid)
            continue
        b["questions"].sort(key=lambda q: (int(q.get("level", 1)), q["id"]))
        banks[cid], sources[cid] = b, src
    if not banks:
        sys.exit("No banks found; nothing to build.")

    # primary domain: prefer the domain whose other courses share this id's prefix
    def primary(cid):
        ds = dom_of[cid]
        if len(ds) == 1:
            return ds[0]
        pre = cid.split("_")[0]
        for d in cat["domains"]:
            if d["id"] in ds and sum(1 for x in d.get("courses", []) if x.split("_")[0] == pre) > 1:
                return d["id"]
        return ds[0]

    # global lesson table
    L = []  # (series, lesson)
    lint = {}
    for cid, b in banks.items():
        for l in b.get("lessons") or []:
            lint[(cid, l["id"])] = len(L)
            L.append((cid, l))

    # private-content check
    for cid, b in banks.items():
        if sources[cid] != "override" and re.search(r"\bLevi\b", json.dumps(b, ensure_ascii=False)):
            warn(f"{cid}: mentions 'Levi' and has no public_overrides/{cid}.json yet")

    # glossary term index (seen_in)
    lesson_terms = {}
    seen_in = defaultdict(list)
    for i, (cid, l) in enumerate(L):
        ts = T.find(l.get("body", ""))
        lesson_terms[i] = ts
        for g in T.find(l.get("body", "") + " " + " ".join(t.get("term", "") for t in l.get("key_terms") or [])):
            seen_in[g].append(i)

    # TF-IDF over lessons
    ltoks = [tokens(lesson_text(l)) for _, l in L]
    df = Counter()
    for ts in ltoks:
        df.update(set(ts))
    N = max(1, len(L))
    idf = {w: math.log((1 + N) / (1 + c)) + 1 for w, c in df.items() if c < N * 0.5}
    lvec = [tfidf(ts, idf) for ts in ltoks]
    post = defaultdict(list)
    for i, v in enumerate(lvec):
        for w, x in v.items():
            post[w].append((i, x))

    def nearest(vec, exclude_series=None, k=2, exclude=None, top_terms=40):
        sc = defaultdict(float)
        for w, x in sorted(vec.items(), key=lambda kv: -kv[1])[:top_terms]:
            for i, y in post.get(w, ()):
                sc[i] += x * y
        res = []
        for i, s in sorted(sc.items(), key=lambda kv: -kv[1]):
            if exclude is not None and i == exclude:
                continue
            if exclude_series and L[i][0] == exclude_series:
                continue
            res.append((i, s))
            if len(res) >= k:
                break
        return res

    lesson_related = {}
    course_sim = defaultdict(float)
    for i, v in enumerate(lvec):
        rel = nearest(v, exclude_series=L[i][0], k=4)
        lesson_related[i] = [j for j, s in rel if s > 0.05]
        for j, s in rel:
            course_sim[(L[i][0], L[j][0])] += s

    # videos
    videos = {}
    for cid in banks:
        p = os.path.join(VIDEOS, cid + ".json")
        if os.path.exists(p):
            try:
                v = load(p)
                videos[cid] = {k: [x for x in xs if isinstance(x, dict) and x.get("id")] for k, xs in v.items() if isinstance(xs, list)}
            except Exception as e:
                warn(f"videos/{cid}.json unreadable: {e}")

    # resources per question
    resources = {}
    for cid, b in banks.items():
        practice = defaultdict(list)
        for l in b.get("lessons") or []:
            for q in l.get("practice") or []:
                practice[q].append(lint[(cid, l["id"])])
        rq = {}
        for q in b["questions"]:
            text = (q.get("prompt") or "") + "\n" + (q.get("explanation") or "")
            rel = [j for j, s in nearest(tfidf(tokens(strip_code(text) + " " + (q.get("topic") or "") * 2), idf), exclude_series=cid, k=2) if s > 0.04]
            g = T.find(text)[:8]
            kws = []
            if q.get("type") in ("code", "sql"):
                variants = []
                if q.get("langs"):
                    variants = [(lg, v.get("solution", "")) for lg, v in q["langs"].items()]
                elif q["type"] == "sql":
                    variants = [("sql", q.get("solution", ""))]
                else:
                    variants = [(q.get("language", "python"), q.get("solution", ""))]
                for lg, code in variants:
                    lst = kw.get(lg) or []
                    used = K.used(code, lg)
                    # built-ins and methods first: they teach more than if/for
                    used.sort(key=lambda i: 1 if lst[i].get("kind") in ("keyword", "operator", "statement", "constant", "clause") else 0)
                    kws += [[lg, i] for i in used[:6]]
            entry = {"p": practice.get(q["id"], []), "r": rel, "g": g}
            if kws:
                entry["k"] = kws
            rq[q["id"]] = entry
        resources[cid] = rq
    vid_by_lint = {}
    for cid, vm in videos.items():
        for lid, xs in vm.items():
            if (cid, lid) in lint and xs:
                vid_by_lint[lint[(cid, lid)]] = xs

    # ------------------------------------------------ write
    os.makedirs(DOCS, exist_ok=True)
    if os.path.isdir(DATA):
        shutil.rmtree(DATA)
    os.makedirs(os.path.join(DATA, "series"))
    sizes = {}

    courses = {}
    for cid, b in banks.items():
        kind = kind_of[cid]
        if cid == "school":
            kind = "school"
        elif b.get("status") == "core" or cid == "core":
            kind = "core" if kind != "case" else kind
        lvls = {str(Lv): sum(1 for q in b["questions"] if int(q.get("level", 1)) == Lv) for Lv in range(1, 6)}
        types = Counter(q["type"] for q in b["questions"])
        rel = sorted(((o, s) for (a, o), s in course_sim.items() if a == cid and o in banks), key=lambda x: -x[1])
        # three related courses, then one related interview case study
        related = [o for o, _ in rel if kind_of.get(o) != "case"][:3] + [o for o, _ in rel if kind_of.get(o) == "case"][:1]
        ls = b.get("lessons") or []
        opts = course_codes(cat)[cid]
        code = next((c for dm, c in opts if dm == primary(cid)), opts[0][1])
        courses[cid] = {
            "id": cid, "code": code, "exam_pool": sum(1 for q in b["questions"] if exam_eligible_q(q)), "kind": kind, "title": short_title(b, kind), "full_title": b.get("title", ""),
            "company": b.get("company", ""), "role": b.get("role", ""), "num": course_number(b),
            "domains": dom_of[cid], "domain": primary(cid), "description": b.get("description", ""),
            "count": len(b["questions"]), "levels": lvls, "types": dict(types),
            "minutes": sum(int(l.get("minutes") or 0) for l in ls),
            "lessons": [[l["id"], l.get("title", ""), int(l.get("level") or 1), int(l.get("minutes") or 0), l.get("module") or ""] for l in ls],
            "lint0": lint[(cid, ls[0]["id"])] if ls else None,
            "related": related, "videos": sum(len(x) for x in videos.get(cid, {}).values()),
        }
        # series file
        out = {k: v for k, v in b.items() if k not in ("prep_file", "lessons", "questions", "status")}
        out["kind"] = kind
        out["display"] = courses[cid]["title"]
        out["domain"] = courses[cid]["domain"]
        out["lessons"] = []
        for l in ls:
            i = lint[(cid, l["id"])]
            x = dict(l)
            x["gi"] = i
            x["terms"] = lesson_terms[i]
            x["related"] = lesson_related[i]
            vs = videos.get(cid, {}).get(l["id"])
            if vs:
                x["videos"] = vs
            out["lessons"].append(x)
        out["questions"] = b["questions"]
        sizes[cid] = dump(out, os.path.join(DATA, "series", cid + ".json"))
        courses[cid]["bytes"] = sizes[cid]

    domains = []
    for d in cat["domains"]:
        cs = [c for c in d.get("courses", []) if c in banks]
        ss = [c for c in d.get("case_studies", []) if c in banks]
        allc = cs + ss
        domains.append({k: d.get(k) for k in ("id", "title", "icon", "color", "blurb")} | {"code": DOMAIN_CODE.get(d["id"], d["id"][:2].upper()),
            "courses": cs, "case_studies": ss,
            "planned": [c for c in d.get("courses", []) if c not in banks],
            "lessons": sum(len(courses[c]["lessons"]) for c in allc),
            "questions": sum(courses[c]["count"] for c in allc),
        })
    catalog = {
        "name": cat.get("name", "Semantic Academy"), "tagline": cat.get("tagline", ""), "built": time.strftime("%Y-%m-%d"),
        "domains": domains, "paths": cat.get("paths", []), "courses": courses,
        "lesson_index": [[cid, l["id"]] for cid, l in L],
        "totals": {"courses": len(banks), "lessons": len(L), "questions": sum(c["count"] for c in courses.values()),
                   "terms": len(gloss), "keywords": sum(len(v) for v in kw.values())},
    }
    sizes["catalog"] = dump(catalog, os.path.join(DATA, "catalog.json"))
    gl = [e | {"seen_in": seen_in.get(i, [])[:12]} for i, e in enumerate(gloss)]
    sizes["glossary"] = dump(gl, os.path.join(DATA, "glossary.json"))
    sizes["resources"] = dump({"q": resources, "videos": {str(k): v for k, v in vid_by_lint.items()}}, os.path.join(DATA, "resources.json"))
    for lg in LANGS:
        sizes["kw_" + lg] = dump(kw[lg], os.path.join(DATA, "keywords", lg + ".json"))

    # static assets (never delete docs/static/go, the Go runner may be dropped in directly)
    for dp, dirs, fs in os.walk(STATIC):
        dirs[:] = [d for d in dirs if d not in ("build", "__pycache__", "node_modules")]  # build sources stay out of the site
        rel = os.path.relpath(dp, STATIC)
        for f in fs:
            if f.endswith((".md", ".sh", ".go", ".mod", ".sum")):
                continue
            src = os.path.join(dp, f)
            dst = os.path.join(DOCS, f) if (rel == "." and f in ("index.html", "404.html")) else os.path.join(DOCS, "static", rel, f)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copy2(src, dst)
    # cache busting: static/x.css -> static/x.css?v=<content hash>, so phones never keep stale CSS/JS after a deploy
    import hashlib, re as _re
    for page in ("index.html", "404.html"):
        pp = os.path.join(DOCS, page)
        if not os.path.exists(pp):
            continue
        html = open(pp, encoding="utf-8").read()
        def _ver(m):
            fp = os.path.join(DOCS, m.group(2))
            if not os.path.exists(fp):
                return m.group(0)
            return f'{m.group(1)}="{m.group(2)}?v={hashlib.sha1(open(fp, "rb").read()).hexdigest()[:8]}"'
        html = _re.sub(r'(href|src)="(static/[^"?#]+\.(?:css|js|svg|png))"', _ver, html)
        open(pp, "w", encoding="utf-8").write(html)
    open(os.path.join(DOCS, ".nojekyll"), "w").close()
    # certificate registry: written only by tools/issue_certs.py; created empty if missing, never overwritten here
    os.makedirs(os.path.join(DOCS, "certs"), exist_ok=True)
    for f in ("registry.json", "rejected.json"):
        p = os.path.join(DOCS, "certs", f)
        if not os.path.exists(p):
            with open(p, "w") as fh:
                fh.write("[]\n")
    codes = [c["code"] for c in courses.values()]
    if len(codes) != len(set(codes)):
        warn("duplicate certificate codes: " + ", ".join(sorted({c for c in codes if codes.count(c) > 1})))

    total = sum(sizes.values())
    series_bytes = sum(v for k, v in sizes.items() if k in banks)
    print(f"Built {len(banks)} courses ({sum(1 for c in banks if sources[c] == 'override')} from public_overrides), "
          f"{len(L)} lessons, {catalog['totals']['questions']} questions in {time.time() - t0:.1f}s")
    print(f"  catalog {sizes['catalog'] / 1024:.0f} KB, glossary {sizes['glossary'] / 1024:.0f} KB, resources {sizes['resources'] / 1024:.0f} KB, "
          f"keywords {sum(v for k, v in sizes.items() if k.startswith('kw_')) / 1024:.0f} KB, series {series_bytes / 1048576:.1f} MB "
          f"(largest {max(v for k, v in sizes.items() if k in banks) / 1024:.0f} KB), data total {total / 1048576:.1f} MB")
    if missing:
        print(f"  not built yet (no bank): {', '.join(missing)}")
    if vid_by_lint:
        print(f"  videos attached to {len(vid_by_lint)} lessons")


if __name__ == "__main__":
    main()
