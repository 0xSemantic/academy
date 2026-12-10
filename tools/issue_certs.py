#!/usr/bin/env python3
"""Issue Semantic Academy certificates from Google Form claims. No server: a GitHub Action runs this on a schedule.

Commands (the workflow runs fetch + grade in one job without secrets in reach of submitted code,
then issue + email in a second job that never executes submitted code):
  fetch  --out rows.json            CSV (RESPONSES_CSV_URL or --csv) -> new claims, WITHOUT names or emails
  grade  --rows rows.json --out verdicts.json
                                    runs submitted code/sql answers (sandboxed via SANDBOX_CMD in CI)
  issue  --verdicts verdicts.json   re-checks every claim, mints IDs, signs with CERT_SIGNING_KEY, updates
                                    docs/certs/registry.json and docs/certs/rejected.json; writes NEW_CERTS_FILE
  email  --new new.json             optional: emails newly issued certificates (SMTP_USER / SMTP_PASS)
  run    --csv responses.csv        all of the above in one process (local testing)

The CSV columns are: Timestamp, name, email, optin, course, payload.
payload = {"v":1,"course","kind":"course"|"domain","questions":[{"id","answer"}],"started","finished","claim"[,"certs"]}
No email address is ever written to the repository."""
import argparse, base64, csv, hashlib, io, json, os, re, secrets, sys, time, unicodedata, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(ROOT, "docs")
REGISTRY = os.path.join(DOCS, "certs", "registry.json")
REJECTED = os.path.join(DOCS, "certs", "rejected.json")
SITE = os.environ.get("SITE_URL", "https://0xsemantic.github.io/academy/")
PASS_MARK = 70
EXAM_SIZE = 30
MIN_POOL = 10
MIN_SECONDS = 120
GRACE_SECONDS = 600
CLAIM_BUDGET = 120   # seconds of code execution per claim
RUN_BUDGET = 900     # seconds of grading per workflow run
CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
CLAIM_RE = re.compile(r"^[0-9a-f]{32}$")


# ------------------------------------------------------------------ io
def load_json(p, default):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return default


def save_json(p, obj):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
        f.write("\n")
    os.replace(tmp, p)


def read_csv(path=None):
    if path:
        with open(path, encoding="utf-8-sig", newline="") as f:
            text = f.read()
    else:
        url = os.environ.get("RESPONSES_CSV_URL", "").strip()
        if not url:
            sys.exit("RESPONSES_CSV_URL is not set (and no --csv given)")
        req = urllib.request.Request(url, headers={"User-Agent": "semantic-academy-issuer"})
        text = urllib.request.urlopen(req, timeout=60).read().decode("utf-8-sig")
    rows = []
    for r in csv.DictReader(io.StringIO(text)):
        rows.append({(k or "").strip().lower(): (v or "") for k, v in r.items()})
    return rows


def sha256(s):
    return hashlib.sha256(s.encode("utf-8")).hexdigest()


def parse_payload(raw):
    try:
        p = json.loads(raw)
        return p if isinstance(p, dict) else None
    except Exception:
        return None


# ------------------------------------------------------------------ exam rules (mirror static/certs.js)
def exam_eligible_q(q):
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


def allocate(avail, n):
    """Questions per level (3, 4, 5): round robin, one at a time, starting at level 3."""
    counts = [0, 0, 0]
    while sum(counts) < n:
        moved = False
        for i in range(3):
            if sum(counts) < n and counts[i] < avail[i]:
                counts[i] += 1
                moved = True
        if not moved:
            break
    return counts


def grade_letter(score):
    return "A" if score >= 85 else "B" if score >= 70 else "C" if score >= 55 else "D" if score >= 40 else "F"


def round_half_up(x):
    return int(x + 0.5)


_banks = {}


def bank(cid):
    if cid not in _banks:
        p = os.path.join(DOCS, "data", "series", cid + ".json")
        _banks[cid] = load_json(p, None) if re.fullmatch(r"[\w-]+", cid or "") else None
    return _banks[cid]


def catalog():
    return load_json(os.path.join(DOCS, "data", "catalog.json"), {"courses": {}, "domains": []})


def check_structure(p, cat):
    """Everything that does not need code execution. Returns (questions_by_id, error)."""
    cid = p.get("course")
    c = cat["courses"].get(cid)
    b = bank(cid) if c else None
    if not c or not b:
        return None, "unknown course"
    qs = p.get("questions")
    if not isinstance(qs, list):
        return None, "no questions"
    by_id = {q["id"]: q for q in b["questions"]}
    pool = [q for q in b["questions"] if exam_eligible_q(q)]
    n = min(EXAM_SIZE, len(pool))
    if len(pool) < MIN_POOL:
        return None, "course has no certification exam"
    ids = [x.get("id") if isinstance(x, dict) else None for x in qs]
    if len(ids) != n:
        return None, f"wrong number of questions ({len(ids)}, expected {n})"
    if len(set(ids)) != len(ids):
        return None, "repeated questions"
    chosen = []
    for i in ids:
        q = by_id.get(i)
        if not q:
            return None, "question outside the course"
        if not exam_eligible_q(q):
            return None, "question outside levels 3 to 5 or not auto-graded"
        chosen.append(q)
    avail = [sum(1 for q in pool if int(q["level"]) == L) for L in (3, 4, 5)]
    want = allocate(avail, n)
    got = [sum(1 for q in chosen if int(q["level"]) == L) for L in (3, 4, 5)]
    if got != want:
        return None, "question mix does not match the exam rules"
    try:
        started, finished = int(p.get("started")), int(p.get("finished"))
    except Exception:
        return None, "bad timing"
    secs = (finished - started) / 1000
    limit = round(sum(int(q.get("time_limit") or 120) for q in chosen) * 0.8)
    if secs < MIN_SECONDS:
        return None, "finished impossibly fast"
    if secs > limit + GRACE_SECONDS:
        return None, "over the time limit"
    return {q["id"]: q for q in chosen}, None


def score_answers(p, chosen, code_scores):
    total = 0.0
    for item in p["questions"]:
        q = chosen[item["id"]]
        a = item.get("answer")
        t = q["type"]
        if t == "mcq":
            total += 1.0 if isinstance(a, int) and not isinstance(a, bool) and a == int(q["answer"]) else 0.0
        elif t == "multi":
            if not isinstance(a, list) or not all(isinstance(x, int) for x in a):
                continue
            picked, ans = set(a), set(q["answer"])
            total += max(0.0, (len(picked & ans) - len(picked - ans)) / len(ans))
        else:
            total += float(code_scores.get(q["id"], 0.0))
    return round_half_up(100 * total / len(chosen))


def clean_name(s):
    s = unicodedata.normalize("NFC", str(s or ""))
    s = "".join(ch for ch in s if unicodedata.category(ch)[0] != "C")
    s = re.sub(r"\s+", " ", s).strip()
    return s[:80]


# ------------------------------------------------------------------ steps
def known_hashes():
    reg = load_json(REGISTRY, [])
    rej = load_json(REJECTED, [])
    return {e["claim_hash"] for e in reg} | {e["claim_hash"] for e in rej}


def cmd_fetch(args):
    rows = read_csv(args.csv)
    known = known_hashes()
    out = []
    for r in rows:
        p = parse_payload(r.get("payload", ""))
        if not p or not CLAIM_RE.match(str(p.get("claim", ""))):
            continue
        h = sha256(p["claim"])
        if h in known:
            continue
        out.append({"claim_hash": h, "payload": p})  # names and emails deliberately left out
    save_json(args.out, out)
    print(f"fetch: {len(rows)} rows, {len(out)} new claims")


def cmd_grade(args):
    from grader import grade_code
    rows = load_json(args.rows, [])
    cat = catalog()
    verdicts, t_run = {}, time.time()
    for r in rows:
        p = r["payload"]
        if p.get("kind") != "course":
            continue
        chosen, err = check_structure(p, cat)
        if err:
            continue
        if time.time() - t_run > RUN_BUDGET:
            print("grade: time budget used, the rest waits for the next run")
            break
        scores, t_claim = {}, time.time()
        for item in p["questions"]:
            q = chosen[item["id"]]
            if q["type"] in ("code", "sql"):
                # a claim that burns its budget (endless loops) scores 0 on the rest instead of blocking everyone
                scores[q["id"]] = round(grade_code(q, item.get("answer")), 4) if time.time() - t_claim < CLAIM_BUDGET else 0.0
        verdicts[r["claim_hash"]] = scores
    save_json(args.out, verdicts)
    print(f"grade: {len(verdicts)} claims graded")


def signer():
    raw = os.environ.get("CERT_SIGNING_KEY", "").strip()
    if not raw:
        sys.exit("CERT_SIGNING_KEY is not set")
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    return Ed25519PrivateKey.from_private_bytes(base64.b64decode(raw))


def canonical(entry):
    core = {k: entry[k] for k in ("id", "name", "course", "kind", "grade", "score", "date")}
    return json.dumps(core, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def mint_id(code, taken):
    while True:
        i = f"SA-{code}-" + "".join(secrets.choice(CROCKFORD) for _ in range(6))
        if i not in taken:
            return i


def cmd_issue(args):
    key = signer()
    verdicts = load_json(args.verdicts, {}) if args.verdicts else {}
    rows = read_csv(args.csv)
    cat = catalog()
    reg = load_json(REGISTRY, [])
    rej = load_json(REJECTED, [])
    issued_hashes = {e["claim_hash"] for e in reg}
    rejected_hashes = {e["claim_hash"] for e in rej}
    taken = {e["id"] for e in reg}
    seen = set()
    today = time.strftime("%Y-%m-%d", time.gmtime())
    new, n_rej = [], 0

    def reject(h, why):
        nonlocal n_rej
        if h not in rejected_hashes:
            rej.append({"claim_hash": h, "reason": why, "date": today})
            rejected_hashes.add(h)
            n_rej += 1
        print(f"  rejected {h[:10]}…: {why}")

    for r in rows:
        p = parse_payload(r.get("payload", ""))
        if not p or not CLAIM_RE.match(str(p.get("claim", ""))):
            continue  # not a claim at all: nothing to record
        h = sha256(p["claim"])
        if h in seen:
            n_rej += 1
            print(f"  rejected a row for {h[:10]}…: duplicate claim (the first row with this token counts)")
            continue
        seen.add(h)
        if h in issued_hashes or h in rejected_hashes:
            continue  # handled in an earlier run
        name = clean_name(r.get("name"))
        if not name:
            reject(h, "missing name")
            continue
        if p.get("v") != 1 or p.get("kind") not in ("course", "domain"):
            reject(h, "unsupported claim format")
            continue
        if p["kind"] == "course":
            chosen, err = check_structure(p, cat)
            if err:
                reject(h, err)
                continue
            if h not in verdicts:
                print(f"  skipped {h[:10]}…: not graded in this run (will retry)")
                seen.discard(h)
                continue
            score = score_answers(p, chosen, verdicts.get(h, {}))
            if score < PASS_MARK:
                reject(h, f"score {score} is under {PASS_MARK}")
                continue
            c = cat["courses"][p["course"]]
            code, course = c["code"], p["course"]
        else:
            d = next((x for x in cat["domains"] if x["id"] == p.get("course")), None)
            tokens = p.get("certs")
            if not d or not d.get("courses") or not isinstance(tokens, list):
                reject(h, "unknown domain")
                continue
            by_hash = {e["claim_hash"]: e for e in reg if e["kind"] == "course"}
            mine = [by_hash.get(sha256(str(t))) for t in tokens]
            if any(e is None for e in mine):
                reject(h, "a course certificate in this claim is not in the registry")
                continue
            have = {e["course"] for e in mine}
            if not set(d["courses"]) <= have:
                reject(h, "not every course in the domain is certified")
                continue
            score = round_half_up(sum(e["score"] for e in mine if e["course"] in d["courses"]) / len(d["courses"]))
            code, course = d["code"], d["id"]
        entry = {"id": mint_id(code, taken), "name": name, "course": course, "kind": p["kind"], "grade": grade_letter(score), "score": score, "date": today}
        entry["sig"] = base64.b64encode(key.sign(canonical(entry))).decode()
        entry["claim_hash"] = h
        taken.add(entry["id"])
        issued_hashes.add(h)
        reg.append(entry)
        new.append({"id": entry["id"], "claim_hash": h})
        print(f"  issued {entry['id']} ({course}, {score})")
    save_json(REGISTRY, reg)
    save_json(REJECTED, rej)
    if args.new_out:
        save_json(args.new_out, new)
    print(f"issue: {len(new)} issued, {n_rej} rejected, registry now {len(reg)}")


def cmd_email(args):
    user, pw = os.environ.get("SMTP_USER", ""), os.environ.get("SMTP_PASS", "")
    if not user or not pw:
        print("email: SMTP_USER / SMTP_PASS not set, skipping")
        return
    import smtplib, ssl
    from email.message import EmailMessage
    new = {x["claim_hash"]: x["id"] for x in load_json(args.new, [])}
    if not new:
        print("email: nothing new")
        return
    sent = 0
    with smtplib.SMTP_SSL(os.environ.get("SMTP_HOST", "smtp.gmail.com"), int(os.environ.get("SMTP_PORT", "465")), context=ssl.create_default_context()) as s:
        s.login(user, pw)
        for r in read_csv(args.csv):
            p = parse_payload(r.get("payload", ""))
            email = (r.get("email") or "").strip()
            if not p or not email or "@" not in email:
                continue
            cid = new.pop(sha256(str(p.get("claim", ""))), None)
            if not cid:
                continue
            m = EmailMessage()
            m["Subject"] = f"Your Semantic Academy certificate {cid}"
            m["From"] = f"Semantic Academy <{user}>"
            m["To"] = email
            m.set_content(f"Congratulations, {clean_name(r.get('name'))}.\n\nYour certificate is ready:\n{SITE}#/cert/{cid}\n\nAnyone can verify it at {SITE}#/verify/{cid}\n\nSemantic Academy\n")
            s.send_message(m)
            sent += 1
    print(f"email: sent {sent}")


def cmd_run(args):
    """Local end-to-end run: fetch + grade + issue in one process."""
    import tempfile
    d = tempfile.mkdtemp()
    rows, ver, new = os.path.join(d, "rows.json"), os.path.join(d, "verdicts.json"), args.new_out or os.path.join(d, "new.json")
    cmd_fetch(argparse.Namespace(csv=args.csv, out=rows))
    cmd_grade(argparse.Namespace(rows=rows, out=ver))
    cmd_issue(argparse.Namespace(csv=args.csv, verdicts=ver, new_out=new))


def main():
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("fetch"); a.add_argument("--csv"); a.add_argument("--out", required=True); a.set_defaults(fn=cmd_fetch)
    a = sub.add_parser("grade"); a.add_argument("--rows", required=True); a.add_argument("--out", required=True); a.set_defaults(fn=cmd_grade)
    a = sub.add_parser("issue"); a.add_argument("--csv"); a.add_argument("--verdicts"); a.add_argument("--new-out", dest="new_out", default=os.environ.get("NEW_CERTS_FILE")); a.set_defaults(fn=cmd_issue)
    a = sub.add_parser("email"); a.add_argument("--csv"); a.add_argument("--new", required=True); a.set_defaults(fn=cmd_email)
    a = sub.add_parser("run"); a.add_argument("--csv", required=True); a.add_argument("--new-out", dest="new_out"); a.set_defaults(fn=cmd_run)
    args = ap.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
