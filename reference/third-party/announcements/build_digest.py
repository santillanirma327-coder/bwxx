# -*- coding: utf-8 -*-
"""Build digest: dedup update announcements by target date, keep longest body; include all unique guides."""
import re, os, json, glob
from collections import defaultdict

BASE = r"D:\AI_project\kimi\bwxx\analysis\announcements"
idx = json.load(open(os.path.join(BASE, "index_all.json"), encoding="utf-8"))

def body_of(file):
    text = open(os.path.join(BASE, file), encoding="utf-8").read()
    return text.split("---", 1)[1] if "---" in text else text

# off-topic SEO junk from 9game BFS
OFFTOPIC = ["类似霸王雄心", "电脑版", "下载教程", "手机游戏有哪些", "手游排行榜"]

updates = defaultdict(list)  # key: target update date string
others = []
for r in idx:
    t = r["title"]
    if any(k in t for k in OFFTOPIC):
        continue
    m = re.search(r"(\d{1,2})月(\d{1,2})[日号]", t)
    is_update = bool(re.search(r"更新|维护|停服更新", t)) and m
    if is_update:
        # year: from publish date
        y = r["date"][:4]
        key = f"{y}-{int(m.group(1)):02d}-{int(m.group(2)):02d}"
        updates[key].append(r)
    else:
        others.append(r)

lines = []
lines.append("# ======== 更新公告（按更新日期去重，取最长版本） ========\n")
chosen = []
for key in sorted(updates):
    group = updates[key]
    best = max(group, key=lambda r: len(body_of(r["file"])))
    chosen.append((key, best, [g["source"] for g in group]))
    body = body_of(best["file"])
    lines.append(f"\n\n########## 更新日期 {key} | 来源文件 {best['file']} | 同更新多源: {sorted(set(g['source'] for g in group))} ##########")
    lines.append(f"标题: {best['title']}")
    lines.append(body.strip())

lines.append("\n\n# ======== 非更新类文章（攻略/活动/FAQ/其他，全部保留） ========\n")
for r in sorted(others, key=lambda r: r["date"]):
    body = body_of(r["file"])
    lines.append(f"\n\n########## {r['date'][:10]} [{r['source']}] {r['title']} | {r['file']} ##########")
    lines.append(body.strip())

out = os.path.join(BASE, "digest_all.txt")
open(out, "w", encoding="utf-8").write("\n".join(lines))
print(f"updates={len(updates)} others={len(others)}")
print(f"digest size: {os.path.getsize(out)} bytes")
for key, best, srcs in chosen:
    print(key, best["file"], len(body_of(best["file"])), srcs)
