# -*- coding: utf-8 -*-
"""
Fetch missing client resources from the 8827wan CDN.

1. Build the missing list from 1_01.92_version.json: an entry is missing when
   <hash>.<ext> exists in none of the local resource roots.
2. For missing entries, first try the transplant_plan.json "theirs" hash,
   then fall back to probing the CDN with our own hash.
3. Downloads land in server/data/client_patch_extra/resource/assets/ named by
   OUR hash. Validate non-empty + magic bytes (PNG/JPG) + JSON parse.
4. Write fetch_report.json with per-category statistics.
"""
import json
import os
import sys
import time
import urllib.request
import urllib.error
from concurrent.futures import ThreadPoolExecutor, as_completed

BASE = r"D:\AI_project\kimi\bwxx"
VERSION_JSON = os.path.join(BASE, r"霸王雄心_1.01.92\assets\game\resource\1_01.92_version.json")
PLAN_JSON = os.path.join(BASE, r"default-workspace\build\transplant_plan.json")
THEIR_VERSION_JSON = os.path.join(BASE, r"default-workspace\build\_their_version.json")
OUT_DIR = os.path.join(BASE, r"server\data\client_patch_extra\resource\assets")
REPORT_JSON = os.path.join(BASE, r"server\data\client_patch_extra\fetch_report.json")

LOCAL_ROOTS = [
    os.path.join(BASE, r"霸王雄心_1.01.92\assets\game\resource"),
] + [
    os.path.join(BASE, r"霸王雄心_1.01.92\assets\game\resource", d)
    for d in ("assets", "config", "unpack", "channelres")
] + [
    os.path.join(BASE, r"default-workspace\server\data\client_patch\resource"),
] + [
    os.path.join(BASE, r"default-workspace\server\data\client_patch\resource", d)
    for d in ("assets", "config")
]

CDN = "https://sanguobwcdn.h5gamecdn.club/sanguobw/gujian/resource/assets/"
HEADERS = {
    "Referer": "https://sanguobwcdn.h5gamecdn.club/",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
}
TIMEOUT = 15
WORKERS = 12

PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
JPG_MAGIC = b"\xff\xd8\xff"


def local_exists(filename):
    return any(os.path.isfile(os.path.join(root, filename)) for root in LOCAL_ROOTS)


def validate(filename, data):
    if not data:
        return "empty"
    ext = filename.rsplit(".", 1)[-1].lower()
    if ext == "png":
        if not data.startswith(PNG_MAGIC):
            return "bad_png_magic"
        # CDN sometimes returns webp despite .png name; accept webp too
        return None
    if ext in ("jpg", "jpeg"):
        if not data.startswith(JPG_MAGIC):
            return "bad_jpg_magic"
        return None
    if ext == "json":
        try:
            json.loads(data.decode("utf-8"))
        except Exception:
            return "bad_json"
        return None
    return None


def fetch(url):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
        return resp.status, resp.read()


def fetch_one(task):
    """task: dict with logical, ours, theirs (maybe None). Returns result dict."""
    ours = task["ours"]
    out_path = os.path.join(OUT_DIR, ours)
    if os.path.isfile(out_path) and os.path.getsize(out_path) > 0:
        result = {**task, "status": "already_downloaded"}
        if task.get("substitute"):
            result["status"] = "hit_substitute"
            result["substitute_logical"] = task["substitute"]["logical"]
            result["substitute_tier"] = task["substitute"].get("tier")
            result["remote"] = task["substitute"]["file"]
        return result

    candidates = []
    if task.get("theirs") and task["theirs"] != ours:
        candidates.append(("plan", task["theirs"]))
    candidates.append(("direct", ours))
    if task.get("substitute"):
        candidates.append(("substitute", task["substitute"]["file"]))

    last_err = None
    saw_404 = False
    for via, remote in candidates:
        url = CDN + remote
        try:
            status, data = fetch(url)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                saw_404 = True
                continue
            last_err = "http_%d" % e.code
            continue
        except Exception as e:
            last_err = "%s: %s" % (type(e).__name__, e)
            continue
        bad = validate(ours, data)
        if bad:
            return {**task, "status": "invalid_" + bad, "via": via, "remote": remote}
        with open(out_path, "wb") as f:
            f.write(data)
        result = {**task, "status": "hit_" + via, "via": via, "remote": remote,
                  "size": len(data)}
        if via == "substitute":
            result["substitute_logical"] = task["substitute"]["logical"]
            result["substitute_tier"] = task["substitute"].get("tier")
        return result
    if saw_404 and last_err is None:
        return {**task, "status": "not_found_404"}
    return {**task, "status": "failed", "error": last_err, "saw_404": saw_404}


def main():
    with open(VERSION_JSON, encoding="utf-8") as f:
        version = json.load(f)
    with open(PLAN_JSON, encoding="utf-8") as f:
        plan = {e["logical"]: e for e in json.load(f)}
    with open(THEIR_VERSION_JSON, encoding="utf-8") as f:
        their_version = json.load(f)

    # Basename index over every their-side manifest we have, for substitute
    # lookups when the exact logical name does not exist on their CDN.
    basename_index = {}
    for mp in (THEIR_VERSION_JSON,
               os.path.join(BASE, r"default-workspace\build\_gujian_1_01.134_version.json"),
               os.path.join(BASE, r"default-workspace\build\_fanyou_version.json")):
        if not os.path.isfile(mp):
            continue
        with open(mp, encoding="utf-8") as f:
            m = json.load(f)
        for logical, h in m.items():
            b = logical.rsplit("/", 1)[-1]
            ext = logical.rsplit(".", 1)[-1].lower() if "." in logical else "bin"
            basename_index.setdefault(b, {})[logical] = "%s.%s" % (h, ext)

    def pick_substitute(logical):
        b = logical.rsplit("/", 1)[-1]
        cands = basename_index.get(b)
        if not cands:
            return None
        # map objects: prefer map 101's tiles as placeholder, else lowest id
        if logical.startswith("map/Objects/"):
            for mapid in sorted({l.split("/")[2] for l in cands}):
                l = "map/Objects/%s/%s" % (mapid, b)
                if l in cands:
                    return {"logical": l, "file": cands[l]}
        # otherwise: closest logical path by sequence similarity
        import difflib
        best = max(sorted(cands),
                   key=lambda l: difflib.SequenceMatcher(None, logical, l).ratio())
        return {"logical": best, "file": cands[best]}

    import difflib
    import re

    # flat logical -> hash-file view of the union of their manifests
    their_files = {}
    for b, entries in basename_index.items():
        for logical, f in entries.items():
            their_files.setdefault(logical, f)

    # group their logicals by first-two-dir for fast donor lookup
    dir_index = {}
    for l, f in their_files.items():
        dir_index.setdefault("/".join(l.split("/")[:2]), []).append((l, f))

    def nums(s):
        return [int(x) for x in re.findall(r"\d+", s)]

    def nearest_in_dirs(logical, dirs, need_siblings=None):
        """Nearest-ID donor among their logicals living in one of `dirs`.
        need_siblings: suffix set the donor stem must complete (keeps model
        ske/tex triples consistent)."""
        b = logical.split("/")[-1]
        ext = b.rsplit(".", 1)[-1]
        tnums = nums(b)
        best = None
        best_key = None
        for d in dirs:
            for l, f in dir_index.get(d, []):
                lb = l.split("/")[-1]
                if lb.rsplit(".", 1)[-1] != ext:
                    continue
                if need_siblings:
                    stem = re.sub(r"_(ske|tex)\.(json|png)$", "", lb)
                    if not all(d + "/" + stem + s in their_files
                               for s in need_siblings):
                        continue
                lnums = nums(lb)
                numdiff = sum(abs(a - c) for a, c in
                              zip(tnums + [0] * len(lnums), lnums + [0] * len(tnums)))
                key = (numdiff, -difflib.SequenceMatcher(None, b, lb).ratio(), lb)
                if best_key is None or key < best_key:
                    best, best_key = (l, f), key
        if best is None:
            return None
        # keep the target's own suffix so a model triple comes from one donor
        if need_siblings:
            m = re.search(r"_(ske|tex)\.(json|png)$", b)
            if m:
                d = "/".join(best[0].split("/")[:2])
                stem = re.sub(r"_(ske|tex)\.(json|png)$", "", best[0].split("/")[-1])
                donor = d + "/" + stem + m.group(0)
                if donor in their_files:
                    return {"logical": donor, "file": their_files[donor]}
        return {"logical": best[0], "file": best[1]}

    def pick_substitute_v2(logical):
        parts = logical.split("/")
        top, sub = parts[0], "/".join(parts[:2])
        if sub in dir_index:
            dirs = {sub}
        else:
            # same-dir missing -> closest dir name under the same top dir
            pool = [d for d in dir_index if d.split("/")[0] == top]
            if not pool:
                return None
            best_dir = max(pool, key=lambda d: difflib.SequenceMatcher(None, sub, d).ratio())
            dirs = {best_dir}
        if top == "model":
            return nearest_in_dirs(logical, dirs,
                                   need_siblings=("_ske.json", "_tex.json", "_tex.png"))
        return nearest_in_dirs(logical, dirs)

    os.makedirs(OUT_DIR, exist_ok=True)

    missing = []
    for logical, h in version.items():
        ext = logical.rsplit(".", 1)[-1].lower() if "." in logical else "bin"
        ours = "%s.%s" % (h, ext)
        if local_exists(ours):
            continue
        entry = plan.get(logical)
        theirs = entry["theirs"] if entry else None
        their_hash = their_version.get(logical)
        if theirs is None and their_hash:
            theirs = "%s.%s" % (their_hash, ext)
        substitute = None
        if not theirs:
            substitute = pick_substitute(logical)
            if substitute:
                substitute["tier"] = "basename"
            else:
                substitute = pick_substitute_v2(logical)
                if substitute:
                    substitute["tier"] = "nearest"
        missing.append({
            "logical": logical,
            "ours": ours,
            "theirs": theirs,
            "substitute": substitute,
            "in_plan": entry is not None or their_hash is not None,
        })

    print("total entries: %d, missing: %d" % (len(version), len(missing)))
    by_dir = {}
    for m in missing:
        d = m["logical"].split("/", 1)[0]
        by_dir[d] = by_dir.get(d, 0) + 1
    print("missing by top dir:", json.dumps(by_dir, ensure_ascii=False, sort_keys=True))

    results = []
    t0 = time.time()
    done = 0
    with ThreadPoolExecutor(max_workers=WORKERS) as ex:
        futs = [ex.submit(fetch_one, m) for m in missing]
        for fut in as_completed(futs):
            results.append(fut.result())
            done += 1
            if done % 100 == 0:
                print("progress %d/%d (%.0fs)" % (done, len(missing), time.time() - t0))

    # stats
    def cat(logical):
        return logical.split("/", 1)[0]

    stats = {}
    for r in results:
        stats[r["status"]] = stats.get(r["status"], 0) + 1
    per_dir = {}
    for r in results:
        d = cat(r["logical"])
        pd = per_dir.setdefault(d, {})
        pd[r["status"]] = pd.get(r["status"], 0) + 1
    hits = sum(v for k, v in stats.items()
               if k.startswith("hit_") or k == "already_downloaded")

    report = {
        "total_entries": len(version),
        "missing_total": len(missing),
        "downloaded_hits": hits,
        "hit_rate": round(hits / len(missing), 4) if missing else 1.0,
        "stats": stats,
        "per_top_dir": per_dir,
        "in_plan_count": sum(1 for m in missing if m["in_plan"]),
        "substitutes": [
            {"logical": r["logical"], "ours": r["ours"],
             "substitute_logical": r["substitute_logical"],
             "tier": r.get("substitute_tier")}
            for r in results if r["status"] == "hit_substitute"
        ],
        "failures": [r for r in results
                     if not (r["status"].startswith("hit_")
                             or r["status"] == "already_downloaded")],
    }
    os.makedirs(os.path.dirname(REPORT_JSON), exist_ok=True)
    with open(REPORT_JSON, "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=1)
    print("done in %.0fs" % (time.time() - t0))
    print("stats:", json.dumps(stats, sort_keys=True))
    print("hits: %d/%d" % (hits, len(missing)))
    print("report:", REPORT_JSON)


if __name__ == "__main__":
    main()
