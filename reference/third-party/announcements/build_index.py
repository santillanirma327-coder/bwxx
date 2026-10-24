# -*- coding: utf-8 -*-
"""Build combined index of all articles: date, title, source, file."""
import re, os, json, glob

BASE = r"D:\AI_project\kimi\bwxx\analysis\announcements"
rows = []
for src in ["zixia", "mengw", "aotian", "9game"]:
    for path in glob.glob(os.path.join(BASE, src, "*.md")):
        text = open(path, encoding="utf-8").read()
        title = text.splitlines()[0].lstrip("# ").strip()
        md = re.search(r"日期:\s*([\d\-: ]+)", text)
        date = md.group(1).strip() if md else ""
        mlink = re.search(r"链接:\s*(\S+)", text)
        rows.append({"source": src, "date": date, "title": title,
                     "file": os.path.relpath(path, BASE),
                     "url": mlink.group(1) if mlink else ""})

rows.sort(key=lambda r: r["date"])
with open(os.path.join(BASE, "index_all.json"), "w", encoding="utf-8") as f:
    json.dump(rows, f, ensure_ascii=False, indent=1)
with open(os.path.join(BASE, "index_all.txt"), "w", encoding="utf-8") as f:
    for r in rows:
        f.write(f"{r['date'][:16]}  [{r['source']:6}]  {r['title']}  -> {r['file']}\n")
print(f"{len(rows)} articles indexed")
from collections import Counter
print(Counter(r["source"] for r in rows))
