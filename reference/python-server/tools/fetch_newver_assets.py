# -*- coding: utf-8 -*-
"""
Fetch resources that only exist in newer hot-update manifests (e.g. 1_01.221)
but not in our 1_01.92_version.json. The client requests these by LOGICAL path
(/resource/icon/item/1100040007.png), so web.py needs logical -> hash mapping.

Outputs:
  server/data/client_patch_newver/resource/assets/<their_hash>.<ext>
  server/data/client_patch_newver/logical_map.json   (logical -> their hash)

Also upgrades last round's tier=nearest substitutes in client_patch_extra to
the real file when the logical name exists in the newer manifest, and updates
client_patch_extra/fetch_report.json accordingly.

Polite crawling: <=4 workers, >=0.5s between request starts.
"""
import json
import os
import threading
import time
import urllib.request
import urllib.error
from concurrent.futures import ThreadPoolExecutor, as_completed

BASE = r"D:\AI_project\kimi\bwxx"
VERSION_JSON = os.path.join(BASE, r"霸王雄心_1.01.92\assets\game\resource\1_01.92_version.json")
NEWER_MANIFESTS = [
    os.path.join(BASE, r"default-workspace\build\_their_version.json"),          # gujian 1_01.221
    os.path.join(BASE, r"default-workspace\build\_fanyou_version.json"),         # fanyou 1_01.221
    os.path.join(BASE, r"default-workspace\build\_gujian_1_01.134_version.json"),
]
OUT_DIR = os.path.join(BASE, r"server\data\client_patch_newver\resource\assets")
MAP_JSON = os.path.join(BASE, r"server\data\client_patch_newver\logical_map.json")
EXTRA_DIR = os.path.join(BASE, r"server\data\client_patch_extra\resource\assets")
EXTRA_REPORT = os.path.join(BASE, r"server\data\client_patch_extra\fetch_report.json")

CDN = "https://sanguobwcdn.h5gamecdn.club/sanguobw/gujian/resource/assets/"
HEADERS = {
    "Referer": "https://sanguobwcdn.h5gamecdn.club/",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
}
TIMEOUT = 15
WORKERS = 4
MIN_INTERVAL = 0.5

PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
JPG_MAGIC = b"\xff\xd8\xff"

_rate_lock = threading.Lock()
_last_start = [0.0]


def paced_fetch(url):
    with _rate_lock:
        wait = MIN_INTERVAL - (time.time() - _last_start[0])
        if wait > 0:
            time.sleep(wait)
        _last_start[0] = time.time()
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
        return resp.read()


def validate(filename, data):
    if not data:
        return "empty"
    ext = filename.rsplit(".", 1)[-1].lower()
    if ext == "png" and not data.startswith(PNG_MAGIC):
        return "bad_png_magic"
    if ext in ("jpg", "jpeg") and not data.startswith(JPG_MAGIC):
        return "bad_jpg_magic"
    if ext == "json":
        try:
            json.loads(data.decode("utf-8"))
        except Exception:
            return "bad_json"
    return None


def ext_of(logical):
    return logical.rsplit(".", 1)[-1].lower() if "." in logical else "bin"


def download(logical, their_hash, out_dir):
    """Returns (status, filename, size)."""
    fname = "%s.%s" % (their_hash, ext_of(logical))
    out_path = os.path.join(out_dir, fname)
    if os.path.isfile(out_path) and os.path.getsize(out_path) > 0:
        return "already", fname, os.path.getsize(out_path)
    try:
        data = paced_fetch(CDN + fname)
    except urllib.error.HTTPError as e:
        return "http_%d" % e.code, fname, 0
    except Exception as e:
        return "%s: %s" % (type(e).__name__, e), fname, 0
    bad = validate(fname, data)
    if bad:
        return "invalid_" + bad, fname, 0
    with open(out_path, "wb") as f:
        f.write(data)
    return "ok", fname, len(data)


def main():
    with open(VERSION_JSON, encoding="utf-8") as f:
        ours = json.load(f)

    # union of newer manifests, first manifest wins on conflicts
    newer = {}
    for mp in NEWER_MANIFESTS:
        if not os.path.isfile(mp):
            continue
        with open(mp, encoding="utf-8") as f:
            for k, v in json.load(f).items():
                newer.setdefault(k, v)

    new_only = {l: h for l, h in newer.items() if l not in ours}
    print("newer manifest entries: %d, not in our manifest: %d"
          % (len(newer), len(new_only)))

    os.makedirs(OUT_DIR, exist_ok=True)

    # ---- 1. fetch new-only logicals ----
    results = {}
    t0 = time.time()
    items = sorted(new_only.items())
    with ThreadPoolExecutor(max_workers=WORKERS) as ex:
        futs = {ex.submit(download, l, h, OUT_DIR): l for l, h in items}
        done = 0
        for fut in as_completed(futs):
            l = futs[fut]
            results[l] = fut.result()
            done += 1
            if done % 50 == 0:
                print("progress %d/%d (%.0fs)" % (done, len(items), time.time() - t0))

    ok = {l: new_only[l] for l, (st, _, _) in results.items() if st in ("ok", "already")}
    failed = {l: st for l, (st, _, _) in results.items() if st not in ("ok", "already")}
    with open(MAP_JSON, "w", encoding="utf-8") as f:
        json.dump(ok, f, ensure_ascii=False, indent=1, sort_keys=True)
    print("new-only fetch: ok=%d failed=%d -> %s" % (len(ok), len(failed), MAP_JSON))
    if failed:
        from collections import Counter
        print("fail kinds:", Counter(failed.values()))

    # ---- 2. upgrade nearest-tier substitutes that have a real file now ----
    upgraded = 0
    if os.path.isfile(EXTRA_REPORT):
        with open(EXTRA_REPORT, encoding="utf-8") as f:
            report = json.load(f)
        subs = report.get("substitutes", [])
        with open(VERSION_JSON, encoding="utf-8") as f:
            our_ver = json.load(f)
        for s in subs:
            if s.get("tier") == "nearest" and s["logical"] in newer:
                h = newer[s["logical"]]
                st, fname, size = download(s["logical"], h, EXTRA_DIR)
                if st in ("ok", "already"):
                    # real file must land under OUR hash name
                    our_fname = "%s.%s" % (our_ver[s["logical"]], ext_of(s["logical"]))
                    src = os.path.join(EXTRA_DIR, fname)
                    dst = os.path.join(EXTRA_DIR, our_fname)
                    if fname != our_fname:
                        with open(src, "rb") as fi:
                            data = fi.read()
                        with open(dst, "wb") as fo:
                            fo.write(data)
                        os.remove(src)
                    s["tier"] = "real_newver"
                    s["substitute_logical"] = s["logical"]
                    upgraded += 1
        report["upgraded_to_real_newver"] = upgraded
        with open(EXTRA_REPORT, "w", encoding="utf-8") as f:
            json.dump(report, f, ensure_ascii=False, indent=1)
        print("nearest substitutes upgraded to real files: %d" % upgraded)

    print("done in %.0fs" % (time.time() - t0))


if __name__ == "__main__":
    main()
