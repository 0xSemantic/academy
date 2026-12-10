"""Verify YouTube picks for Semantic Academy. Usage: python3 tools/verify_videos.py videos/<bank>.json [--fix]
File format: {"<lesson id>": [{"id": "<11-char video id or playlist id>", "kind": "video"|"playlist", "title", "channel", "minutes", "why"}]}
Checks every entry really exists (YouTube oEmbed), records the real title and channel, and the real length
(video lengthSeconds from the watch page; playlist video count). Rules: single videos up to 25 minutes
(MAX_MIN); anything longer must be split into a playlist of short parts instead. --fix rewrites title,
channel and minutes from YouTube and drops entries that do not exist or break the rules."""
import json, re, sys, time, urllib.request, urllib.parse
MAX_MIN = 25
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) academy-verifier", "Accept-Language": "en"}
def get(u):
    for _ in range(3):
        try: return urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=20).read().decode("utf-8", "ignore")
        except Exception as e: err = e; time.sleep(1)
    raise err
def oembed(url):
    try: return json.loads(get("https://www.youtube.com/oembed?format=json&url=" + urllib.parse.quote(url, safe="")))
    except Exception: return None
def check(v):
    kind = v.get("kind", "video")
    if kind == "playlist":
        url = "https://www.youtube.com/playlist?list=" + v["id"]
        o = oembed(url)
        if not o: return None, "playlist not found"
        page = get(url)
        m = re.search(r'"numVideosText":\{"runs":\[\{"text":"([\d,]+)"', page) or re.search(r'"videoCountText":\{"runs":\[\{"text":"([\d,]+)"', page) or re.search(r'([\d,]+) videos', page)
        n = int(m.group(1).replace(",", "")) if m else None
        return {"title": o["title"], "channel": o.get("author_name", ""), "videos": n}, None
    if not re.fullmatch(r"[\w-]{11}", v["id"]): return None, "bad video id"
    url = "https://www.youtube.com/watch?v=" + v["id"]
    o = oembed(url)
    if not o: return None, "video not found or not embeddable"
    m = re.search(r'"lengthSeconds":"(\d+)"', get(url))
    mins = round(int(m.group(1)) / 60, 1) if m else None
    if mins is not None and mins > MAX_MIN: return {"title": o["title"], "channel": o.get("author_name", ""), "minutes": mins}, f"too long ({mins} min > {MAX_MIN})"
    return {"title": o["title"], "channel": o.get("author_name", ""), "minutes": mins}, None
def main():
    path, fix = sys.argv[1], "--fix" in sys.argv
    data = json.load(open(path)); bad = 0; total = 0
    for lid, vids in data.items():
        keep = []
        for v in vids:
            total += 1
            real, err = check(v)
            if err:
                bad += 1; print(f"FAIL {lid} {v.get('id')}: {err} | claimed '{v.get('title')}'" + (f" | real '{real['title']}' by {real['channel']}" if real else ""))
                continue
            if fix: v.update({k: real[k] for k in real if real[k] is not None})
            keep.append(v)
        if fix: data[lid] = keep
    if fix: json.dump(data, open(path, "w"), indent=1, ensure_ascii=False)
    print(f"{path}: {total - bad}/{total} verified" + (" (fixed file written)" if fix else ""))
main()
